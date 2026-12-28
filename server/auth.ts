import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import QRCode from 'qrcode';
import type { AuthUser, GitIdentityStatus } from '../src/shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), '.pinerung-data');
const AUTH_FILE = path.join(DATA_DIR, 'auth.json');

// Session signing key from env or ephemeral in-memory random bytes (never hardcoded).
const SESSION_SECRET =
  process.env.PINERUNG_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const PENDING_2FA_TTL_MS = 5 * 60 * 1000; // 5 minutes
const TOTP_STEP_SEC = 30;
const TOTP_DIGITS = 6;
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

interface StoredUserRecord {
  id: string;
  name: string;
  email: string;
  passwordSalt: string;
  passwordHash: string;
  totpSecret: string;
  totpEnabled: boolean;
  createdAt: string;
  lastLoginAt: string;
}

interface AuthStoreData {
  users: StoredUserRecord[];
}

interface TokenPayload {
  jti: string;
  sub: string;
  email: string;
  name: string;
  stage: 'session' | 'totp_pending';
  exp: number;
}

function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function generateTotpCode(secretBase32: string, counter: number): string {
  const key = base32Decode(secretBase32);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

export function verifyTotpCode(secretBase32: string, candidate: string, nowMs = Date.now()): boolean {
  const code = candidate.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) return false;
  const currentCounter = Math.floor(nowMs / 1000 / TOTP_STEP_SEC);
  const candBuf = Buffer.from(code, 'utf8');
  for (let skew = -1; skew <= 1; skew++) {
    const expected = generateTotpCode(secretBase32, currentCounter + skew);
    const expBuf = Buffer.from(expected, 'utf8');
    if (expBuf.length === candBuf.length && crypto.timingSafeEqual(expBuf, candBuf)) {
      return true;
    }
  }
  return false;
}

function hashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex ?? crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password: string, salt: string, expectedHashHex: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function toBase64Url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function signToken(payload: TokenPayload): string {
  const body = toBase64Url(JSON.stringify(payload));
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

function verifyTokenRaw(token: string): TokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(body)
    .digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    if (revokedTokenIds.has(parsed.jti)) return null;
    return parsed;
  } catch {
    return null;
  }
}

const revokedTokenIds = new Set<string>();
let activeGitIdentity: GitIdentityStatus | null = null;

function sanitizeGitField(value: string, maxLen: number): string {
  return value.replace(/[\r\n<>]/g, '').trim().slice(0, maxLen);
}

function isValidEmail(email: string): boolean {
  return /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email) && !email.startsWith('-');
}

function toPublicUser(rec: StoredUserRecord): AuthUser {
  return {
    id: rec.id,
    name: rec.name,
    email: rec.email,
    gitIdentity: `${rec.name} <${rec.email}>`,
    totpEnabled: rec.totpEnabled,
    lastLoginAt: rec.lastLoginAt,
  };
}

function loadAuthData(): AuthStoreData {
  try {
    if (fs.existsSync(AUTH_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8')) as AuthStoreData;
      if (Array.isArray(parsed.users)) return parsed;
    }
  } catch (err) {
    console.error('Failed to read auth store:', err);
  }
  return { users: [] };
}

function saveAuthData(data: AuthStoreData): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(AUTH_FILE, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
}

export function propagateGitIdentity(user: Pick<AuthUser, 'name' | 'email'>): GitIdentityStatus {
  const safeName = sanitizeGitField(user.name, 80);
  const safeEmail = sanitizeGitField(user.email, 120);
  const now = new Date().toISOString();

  // Propagate to server process environment for any background git subprocesses
  process.env.GIT_AUTHOR_NAME = safeName;
  process.env.GIT_AUTHOR_EMAIL = safeEmail;
  process.env.GIT_COMMITTER_NAME = safeName;
  process.env.GIT_COMMITTER_EMAIL = safeEmail;

  const repoRoot = process.env.GIT_REPO_ROOT
    ? path.resolve(process.env.GIT_REPO_ROOT)
    : process.cwd();
  const gitRepoDetected = fs.existsSync(path.join(repoRoot, '.git'));
  let gitConfigSynced = false;

  if (
    gitRepoDetected &&
    safeName &&
    !safeName.startsWith('-') &&
    isValidEmail(safeEmail)
  ) {
    try {
      // Argument array only (no shell interpolation) to prevent command injection
      execFileSync('git', ['config', '--local', 'user.name', safeName], {
        cwd: repoRoot,
        stdio: 'ignore',
      });
      execFileSync('git', ['config', '--local', 'user.email', safeEmail], {
        cwd: repoRoot,
        stdio: 'ignore',
      });
      gitConfigSynced = true;
    } catch {
      gitConfigSynced = false;
    }
  }

  activeGitIdentity = {
    authorName: safeName,
    authorEmail: safeEmail,
    formatted: `${safeName} <${safeEmail}>`,
    gitRepoDetected,
    gitConfigSynced,
    appliedAt: now,
  };
  return activeGitIdentity;
}

export function getActiveGitIdentity(): GitIdentityStatus | null {
  return activeGitIdentity;
}

export function getAuthStatus() {
  const data = loadAuthData();
  const enabledUsers = data.users.filter((u) => u.totpEnabled);
  return {
    hasUsers: enabledUsers.length > 0,
    userCount: enabledUsers.length,
    gitIdentity: activeGitIdentity,
  };
}

export async function beginFirstRunSetup(input: {
  name: string;
  email: string;
  password: string;
}): Promise<{
  pendingToken: string;
  otpauthUrl: string;
  qrDataUrl: string;
  manualKey: string;
  user: { name: string; email: string };
}> {
  const data = loadAuthData();
  if (data.users.some((u) => u.totpEnabled)) {
    throw new Error('Un compte administrateur est déjà configuré. Utilisez la connexion 2FA.');
  }

  const name = sanitizeGitField(input.name, 80);
  const email = input.email.trim().toLowerCase();
  const password = input.password;

  if (!name || name.length < 2 || name.startsWith('-')) {
    throw new Error('Le nom complet est requis (2 caractères minimum, sans tiret initial).');
  }
  if (!isValidEmail(email)) {
    throw new Error('Adresse e-mail Git invalide.');
  }
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('Le mot de passe doit contenir au moins 8 caractères.');
  }

  const { salt, hash } = hashPassword(password);
  const totpSecret = base32Encode(crypto.randomBytes(20));
  const now = new Date().toISOString();
  const userId = `usr-${crypto.randomUUID().slice(0, 8)}`;

  const record: StoredUserRecord = {
    id: userId,
    name,
    email,
    passwordSalt: salt,
    passwordHash: hash,
    totpSecret,
    totpEnabled: false,
    createdAt: now,
    lastLoginAt: now,
  };

  // Replace any incomplete enrollment draft
  data.users = [record];
  saveAuthData(data);

  const label = encodeURIComponent(`PineRung:${email}`);
  const otpauthUrl = `otpauth://totp/${label}?secret=${totpSecret}&issuer=PineRung&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SEC}`;
  const svg = await QRCode.toString(otpauthUrl, {
    type: 'svg',
    margin: 1,
    width: 184,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  const qrDataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;

  const pendingToken = signToken({
    jti: crypto.randomUUID(),
    sub: record.id,
    email: record.email,
    name: record.name,
    stage: 'totp_pending',
    exp: Date.now() + PENDING_2FA_TTL_MS,
  });

  return {
    pendingToken,
    otpauthUrl,
    qrDataUrl,
    manualKey: totpSecret.match(/.{1,4}/g)?.join(' ') ?? totpSecret,
    user: { name: record.name, email: record.email },
  };
}

export function verifyFirstRunTotp(pendingToken: string, code: string): {
  token: string;
  user: AuthUser;
  gitIdentity: GitIdentityStatus;
} {
  const payload = verifyTokenRaw(pendingToken);
  if (!payload || payload.stage !== 'totp_pending') {
    throw new Error('Session d’activation 2FA expirée ou invalide.');
  }
  const data = loadAuthData();
  const record = data.users.find((u) => u.id === payload.sub);
  if (!record) {
    throw new Error('Compte introuvable.');
  }
  if (!verifyTotpCode(record.totpSecret, code)) {
    throw new Error('Code TOTP à 6 chiffres invalide.');
  }

  record.totpEnabled = true;
  record.lastLoginAt = new Date().toISOString();
  saveAuthData(data);
  revokedTokenIds.add(payload.jti);

  const pubUser = toPublicUser(record);
  const gitIdentity = propagateGitIdentity(pubUser);
  const token = signToken({
    jti: crypto.randomUUID(),
    sub: record.id,
    email: record.email,
    name: record.name,
    stage: 'session',
    exp: Date.now() + SESSION_TTL_MS,
  });
  return { token, user: pubUser, gitIdentity };
}

export function loginPasswordStep(email: string, password: string): {
  requires2FA: true;
  pendingToken: string;
  email: string;
} {
  const normEmail = email.trim().toLowerCase();
  const data = loadAuthData();
  const record = data.users.find((u) => u.email.toLowerCase() === normEmail && u.totpEnabled);
  if (!record || !verifyPassword(password, record.passwordSalt, record.passwordHash)) {
    throw new Error('Identifiants invalides.');
  }

  const pendingToken = signToken({
    jti: crypto.randomUUID(),
    sub: record.id,
    email: record.email,
    name: record.name,
    stage: 'totp_pending',
    exp: Date.now() + PENDING_2FA_TTL_MS,
  });

  return { requires2FA: true, pendingToken, email: record.email };
}

export function verifyLoginTotp(pendingToken: string, code: string): {
  token: string;
  user: AuthUser;
  gitIdentity: GitIdentityStatus;
} {
  const payload = verifyTokenRaw(pendingToken);
  if (!payload || payload.stage !== 'totp_pending') {
    throw new Error('Challenge 2FA expiré ou invalide.');
  }
  const data = loadAuthData();
  const record = data.users.find((u) => u.id === payload.sub && u.totpEnabled);
  if (!record) {
    throw new Error('Compte introuvable.');
  }
  if (!verifyTotpCode(record.totpSecret, code)) {
    throw new Error('Code 2FA à 6 chiffres incorrect.');
  }

  record.lastLoginAt = new Date().toISOString();
  saveAuthData(data);
  revokedTokenIds.add(payload.jti);

  const pubUser = toPublicUser(record);
  const gitIdentity = propagateGitIdentity(pubUser);
  const token = signToken({
    jti: crypto.randomUUID(),
    sub: record.id,
    email: record.email,
    name: record.name,
    stage: 'session',
    exp: Date.now() + SESSION_TTL_MS,
  });
  return { token, user: pubUser, gitIdentity };
}

export function verifySessionToken(token: string | undefined): AuthUser | null {
  if (!token) return null;
  const payload = verifyTokenRaw(token);
  if (!payload || payload.stage !== 'session') return null;
  const data = loadAuthData();
  const record = data.users.find((u) => u.id === payload.sub && u.totpEnabled);
  if (!record) return null;
  return toPublicUser(record);
}

export function revokeSessionToken(token: string | undefined): void {
  if (!token) return;
  const payload = verifyTokenRaw(token);
  if (payload) revokedTokenIds.add(payload.jti);
}

export function extractBearerToken(authHeader: string | undefined): string | undefined {
  if (!authHeader) return undefined;
  const m = authHeader.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : undefined;
}
