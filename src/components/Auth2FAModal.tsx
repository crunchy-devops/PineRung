import React, { useState } from 'react';
import { KeyRound, Loader2, Lock, ShieldCheck, X } from 'lucide-react';
import type { AuthUser, GitIdentityStatus } from '../shared/types.ts';

interface Auth2FAModalProps {
  hasUsers: boolean;
  onClose: () => void;
  onAuthenticated: (payload: {
    token: string;
    user: AuthUser;
    gitIdentity: GitIdentityStatus;
  }) => void;
  reasonMessage?: string | null;
}

export function Auth2FAModal({
  hasUsers,
  onClose,
  onAuthenticated,
  reasonMessage,
}: Auth2FAModalProps) {
  const [step, setStep] = useState<'credentials' | 'setup_totp' | 'verify_totp'>('credentials');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');

  const [pendingToken, setPendingToken] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [manualKey, setManualKey] = useState('');
  const [pendingEmail, setPendingEmail] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (!hasUsers) {
        const res = await fetch('/api/auth/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: name.trim(),
            email: email.trim(),
            password,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Échec de création du compte.');
        setPendingToken(data.pendingToken);
        setQrDataUrl(data.qrDataUrl);
        setManualKey(data.manualKey);
        setPendingEmail(data.user.email);
        setTotpCode('');
        setStep('setup_totp');
      } else {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email.trim(), password }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Identifiants invalides.');
        setPendingToken(data.pendingToken);
        setPendingEmail(data.email);
        setTotpCode('');
        setStep('verify_totp');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur d’authentification.');
    } finally {
      setLoading(false);
    }
  };

  const handleTotpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = step === 'setup_totp' ? '/api/auth/verify-setup' : '/api/auth/verify-2fa';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pendingToken, code: totpCode.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Code 2FA invalide.');
      onAuthenticated({
        token: data.token,
        user: data.user,
        gitIdentity: data.gitIdentity,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Vérification 2FA échouée.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-md bg-white dark:bg-[#141a1d] border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
            <ShieldCheck className="w-4 h-4 text-pine-600 dark:text-pine-400 shrink-0" />
            <span>
              {step === 'setup_totp'
                ? 'Activer la 2FA (TOTP)'
                : step === 'verify_totp'
                ? 'Vérification 2FA'
                : hasUsers
                ? 'Connexion 2FA PineRung'
                : 'Initialiser le compte 2FA'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {reasonMessage && step === 'credentials' && (
            <div className="text-xs text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-md px-3 py-2">
              {reasonMessage}
            </div>
          )}

          {step === 'credentials' ? (
            <form onSubmit={handleCredentialsSubmit} className="space-y-3.5">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {hasUsers
                  ? 'Votre identité vérifiée en 2FA est propagée automatiquement vers Git (commits, branches, PR et Change Graph).'
                  : 'Créez votre compte principal : son nom et son e-mail seront propagés automatiquement comme identité auteur Git en arrière-plan.'}
              </p>

              {!hasUsers && (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Nom complet (Git user.name)
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="ex. Claire Martin"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  E-mail (Git user.email)
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="vous@domaine.fr"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Mot de passe
                </label>
                <input
                  type="password"
                  required
                  minLength={hasUsers ? 1 : 8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={hasUsers ? '••••••••' : '8 caractères minimum'}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
                />
              </div>

              {error && (
                <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded px-3 py-2">
                  {error}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md disabled:opacity-50"
                >
                  {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Lock className="w-3.5 h-3.5" />}
                  <span>{hasUsers ? 'Continuer vers 2FA' : 'Configurer la 2FA'}</span>
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleTotpSubmit} className="space-y-4">
              {step === 'setup_totp' && qrDataUrl && (
                <div className="space-y-2.5 text-center">
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Scannez ce QR code avec votre application d’authentification (Authy, Google Authenticator, 1Password, Bitwarden) pour <strong>{pendingEmail}</strong>.
                  </p>
                  <div className="inline-flex p-2.5 bg-white border border-slate-200 rounded-lg">
                    <img
                      src={qrDataUrl}
                      alt="QR code TOTP 2FA PineRung"
                      className="w-40 h-40"
                    />
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 break-all">
                    Clé manuelle : <span className="font-semibold text-slate-900 dark:text-slate-100">{manualKey}</span>
                  </div>
                </div>
              )}

              {step === 'verify_totp' && (
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Saisissez le code à 6 chiffres généré pour <strong>{pendingEmail}</strong> afin d’ouvrir la session et synchroniser l’utilisateur Git en arrière-plan.
                </p>
              )}

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Code TOTP (6 chiffres)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoFocus
                  required
                  maxLength={7}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/[^\d\s]/g, ''))}
                  placeholder="123456"
                  className="w-full px-3 py-2 text-center text-base font-mono tracking-[0.25em] bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
                />
              </div>

              {error && (
                <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded px-3 py-2">
                  {error}
                </div>
              )}

              <div className="flex justify-between items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setStep('credentials');
                    setError(null);
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Retour
                </button>
                <button
                  type="submit"
                  disabled={loading || totpCode.replace(/\s+/g, '').length !== 6}
                  className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md disabled:opacity-50"
                >
                  {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                  <span>{step === 'setup_totp' ? 'Activer & propager vers Git' : 'Valider la 2FA'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
