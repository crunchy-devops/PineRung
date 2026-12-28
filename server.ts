import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import http from 'http';
import path from 'path';
import { WebSocket, WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import type { CollaboratorPresence, DiagramType, PRStatus, WSMessage } from './src/shared/types.ts';
import {
  compilePromptPackFromUML,
  enrichRaciFromBPM,
  generateUMLFromPrompt,
  planMultiAgentStack,
  reviewPullRequestDiff,
  verifyChangeGraphCoherence,
} from './server/ai.ts';
import { store } from './server/store.ts';
import {
  beginFirstRunSetup,
  extractBearerToken,
  getActiveGitIdentity,
  getAuthStatus,
  loginPasswordStep,
  revokeSessionToken,
  verifyFirstRunTotp,
  verifyLoginTotp,
  verifySessionToken,
} from './server/auth.ts';
import type { AuthUser } from './src/shared/types.ts';

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  // Active WebSocket collaborators and optional verified 2FA session binding
  const clients = new Map<WebSocket, CollaboratorPresence>();
  const socketUsers = new Map<WebSocket, AuthUser>();

  const broadcast = (msg: WSMessage, exclude?: WebSocket) => {
    const raw = JSON.stringify(msg);
    for (const [socket] of clients.entries()) {
      if (socket !== exclude && socket.readyState === WebSocket.OPEN) {
        socket.send(raw);
      }
    }
  };

  const broadcastPresence = () => {
    const users = Array.from(clients.values());
    broadcast({ type: 'presence:state', users });
  };

  wss.on('connection', (ws) => {
    const clientId = `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const colors = ['#1e6b4f', '#2563eb', '#9333ea', '#c2410c', '#0f766e', '#b45309'];
    const initial: CollaboratorPresence = {
      clientId,
      name: 'Collaborator',
      color: colors[clients.size % colors.length],
      diagramId: '',
      branch: 'main',
      cursorLine: 1,
      lastActive: Date.now(),
    };
    clients.set(ws, initial);
    broadcastPresence();

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        const presence = clients.get(ws);
        if (!presence) return;

        if (msg.type === 'auth:bind') {
          const token = typeof msg.token === 'string' ? msg.token : undefined;
          const user = verifySessionToken(token);
          if (user) {
            socketUsers.set(ws, user);
            presence.name = user.gitIdentity;
            presence.lastActive = Date.now();
            broadcastPresence();
          } else {
            socketUsers.delete(ws);
          }
        } else if (msg.type === 'presence:join') {
          const bound = socketUsers.get(ws);
          presence.name = bound ? bound.gitIdentity : String(msg.name || presence.name).slice(0, 64);
          presence.diagramId = String(msg.diagramId || '');
          presence.branch = String(msg.branch || 'main');
          presence.cursorLine = Number(msg.cursorLine || 1);
          presence.lastActive = Date.now();
          broadcastPresence();
        } else if (msg.type === 'cursor:move') {
          presence.diagramId = String(msg.diagramId || presence.diagramId);
          presence.branch = String(msg.branch || presence.branch);
          presence.cursorLine = Math.max(1, Number(msg.cursorLine || 1));
          presence.lastActive = Date.now();
          broadcast(
            {
              type: 'cursor:moved',
              clientId: presence.clientId,
              diagramId: presence.diagramId,
              branch: presence.branch,
              cursorLine: presence.cursorLine,
              name: presence.name,
              color: presence.color,
            },
            ws
          );
        } else if (msg.type === 'doc:update') {
          const bound = socketUsers.get(ws);
          const diagramId = String(msg.diagramId || '');
          const branch = String(msg.branch || 'main');
          const source = String(msg.source ?? '');
          const updatedBy = bound ? bound.gitIdentity : String(msg.updatedBy || presence.name);
          const updated = store.updateBranchSource(diagramId, branch, source, updatedBy);
          if (updated) {
            broadcast(
              {
                type: 'doc:updated',
                diagramId,
                branch,
                source,
                updatedBy,
                version: updated.version,
                updatedAt: updated.updatedAt,
              },
              ws
            );
          }
        }
      } catch (err) {
        console.error('WS message error:', err);
      }
    });

    ws.on('close', () => {
      clients.delete(ws);
      socketUsers.delete(ws);
      broadcastPresence();
    });
  });

  // --- Auth 2FA (TOTP) & Background Git Identity Propagation ---
  const getRequestUser = (req: express.Request): AuthUser | null => {
    const token = extractBearerToken(req.header('authorization'));
    return verifySessionToken(token);
  };

  // Once a 2FA account is enrolled, require a valid Bearer session on protected mutations.
  const ensureAuthorized = (req: express.Request, res: express.Response): AuthUser | null => {
    const user = getRequestUser(req);
    if (user) return user;
    if (getAuthStatus().hasUsers) {
      res.status(401).json({ error: 'Session 2FA requise pour cette action Git.' });
      return null;
    }
    return null;
  };

  const resolveGitActor = (req: express.Request, fallback: string): string => {
    const user = getRequestUser(req);
    return user ? user.gitIdentity : fallback;
  };

  app.get('/api/auth/status', (_req, res) => {
    res.json(getAuthStatus());
  });

  app.get('/api/auth/me', (req, res) => {
    const user = getRequestUser(req);
    if (!user) {
      res.status(401).json({ error: 'Non authentifié.' });
      return;
    }
    res.json({ user, gitIdentity: getActiveGitIdentity() });
  });

  app.post('/api/auth/setup', async (req, res) => {
    try {
      const { name, email, password } = (req.body ?? {}) as {
        name?: string;
        email?: string;
        password?: string;
      };
      const result = await beginFirstRunSetup({
        name: String(name || ''),
        email: String(email || ''),
        password: String(password || ''),
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Échec de configuration 2FA.' });
    }
  });

  app.post('/api/auth/verify-setup', (req, res) => {
    try {
      const { pendingToken, code } = (req.body ?? {}) as { pendingToken?: string; code?: string };
      const result = verifyFirstRunTotp(String(pendingToken || ''), String(code || ''));
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Code 2FA invalide.' });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    try {
      const { email, password } = (req.body ?? {}) as { email?: string; password?: string };
      const result = loginPasswordStep(String(email || ''), String(password || ''));
      res.json(result);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Identifiants invalides.' });
    }
  });

  app.post('/api/auth/verify-2fa', (req, res) => {
    try {
      const { pendingToken, code } = (req.body ?? {}) as { pendingToken?: string; code?: string };
      const result = verifyLoginTotp(String(pendingToken || ''), String(code || ''));
      res.json(result);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Code 2FA incorrect.' });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractBearerToken(req.header('authorization'));
    revokeSessionToken(token);
    res.json({ ok: true });
  });

  // --- REST API Routes ---
  app.get('/api/state', (_req, res) => {
    res.json({ ...store.getSnapshot(), version: store.getVersion() });
  });

  app.post('/api/workspace/reset', (req, res) => {
    if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
    const { projectName } = (req.body ?? {}) as { projectName?: string };
    const safeName = typeof projectName === 'string' ? projectName.trim().slice(0, 80) : '';
    const nextState = store.resetToEmptyProject(safeName || 'Nouveau projet');
    broadcast({ type: 'workspace:reset', state: nextState });
    res.json(nextState);
  });

  app.post('/api/diagrams', (req, res) => {
    try {
      if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
      const { title, description, type, source, author, tags } = req.body as {
        title?: string;
        description?: string;
        type?: DiagramType;
        source?: string;
        author?: string;
        tags?: string[];
      };
      if (!title?.trim()) {
        res.status(400).json({ error: 'Diagram title is required.' });
        return;
      }
      const doc = store.createDiagram({
        title,
        description: description || '',
        type: type || 'sequence',
        source: source || '@startuml\n@enduml',
        author: resolveGitActor(req, author || 'Engineer'),
        tags,
      });
      broadcast({ type: 'doc:created', diagram: doc });
      res.status(201).json(doc);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create diagram.' });
    }
  });

  app.delete('/api/diagrams/:id', (req, res) => {
    if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
    const ok = store.deleteDiagram(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Diagram not found.' });
      return;
    }
    broadcast({ type: 'doc:deleted', diagramId: req.params.id });
    res.json({ ok: true });
  });

  app.put('/api/diagrams/:id/branches/:branch', (req, res) => {
    if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
    const { source, author } = req.body as { source?: string; author?: string };
    const effectiveAuthor = resolveGitActor(req, String(author || 'Engineer'));
    const result = store.updateBranchSource(
      req.params.id,
      decodeURIComponent(req.params.branch),
      String(source ?? ''),
      effectiveAuthor
    );
    if (!result) {
      res.status(404).json({ error: 'Diagram not found.' });
      return;
    }
    broadcast({
      type: 'doc:updated',
      diagramId: req.params.id,
      branch: decodeURIComponent(req.params.branch),
      source: String(source ?? ''),
      updatedBy: effectiveAuthor,
      version: result.version,
      updatedAt: result.updatedAt,
    });
    res.json(result);
  });

  app.post('/api/diagrams/:id/branches', (req, res) => {
    try {
      if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
      const { name, fromBranch, author } = req.body as { name?: string; fromBranch?: string; author?: string };
      const result = store.createBranch(
        req.params.id,
        name || '',
        fromBranch || 'main',
        resolveGitActor(req, author || 'Engineer')
      );
      if (!result) {
        res.status(404).json({ error: 'Diagram not found.' });
        return;
      }
      broadcast({ type: 'branch:created', diagramId: req.params.id, branch: result.branch });
      res.status(201).json(result.branch);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create branch.' });
    }
  });

  app.post('/api/diagrams/:id/commits', (req, res) => {
    try {
      if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
      const { branch, message, author, source } = req.body as {
        branch?: string;
        message?: string;
        author?: string;
        source?: string;
      };
      const result = store.createCommit(
        req.params.id,
        branch || 'main',
        message || 'Update diagram',
        resolveGitActor(req, author || 'Engineer'),
        String(source ?? '')
      );
      if (!result) {
        res.status(404).json({ error: 'Diagram not found.' });
        return;
      }
      broadcast({
        type: 'commit:created',
        diagramId: req.params.id,
        branch: branch || 'main',
        commit: result.commit,
        source: String(source ?? ''),
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create commit.' });
    }
  });

  // --- Pull Requests ---
  app.post('/api/prs', (req, res) => {
    try {
      if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
      const { diagramId, title, description, author, sourceBranch, targetBranch } = req.body as {
        diagramId: string;
        title: string;
        description?: string;
        author?: string;
        sourceBranch: string;
        targetBranch?: string;
      };
      const pr = store.createPR({
        diagramId,
        title,
        description: description || '',
        author: resolveGitActor(req, author || 'Engineer'),
        sourceBranch,
        targetBranch: targetBranch || 'main',
      });
      broadcast({ type: 'pr:updated', pr });
      res.status(201).json(pr);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create pull request.' });
    }
  });

  app.post('/api/prs/:id/comments', (req, res) => {
    if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
    const { author, body, lineNumber } = req.body as { author?: string; body?: string; lineNumber?: number | null };
    if (!body?.trim()) {
      res.status(400).json({ error: 'Comment body is required.' });
      return;
    }
    const pr = store.addPRComment(req.params.id, {
      author: resolveGitActor(req, author || 'Reviewer'),
      role: 'human',
      body: body.trim(),
      lineNumber: typeof lineNumber === 'number' ? lineNumber : null,
    });
    if (!pr) {
      res.status(404).json({ error: 'Pull request not found.' });
      return;
    }
    broadcast({ type: 'pr:updated', pr });
    res.json(pr);
  });

  app.post('/api/prs/:id/status', (req, res) => {
    if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
    const { status, reviewer } = req.body as { status?: PRStatus; reviewer?: string };
    const allowed: PRStatus[] = ['open', 'changes_requested', 'approved', 'closed'];
    if (!status || !allowed.includes(status)) {
      res.status(400).json({ error: 'Invalid PR status.' });
      return;
    }
    const pr = store.updatePRStatus(req.params.id, status, resolveGitActor(req, reviewer || 'Reviewer'));
    if (!pr) {
      res.status(404).json({ error: 'Pull request not found.' });
      return;
    }
    broadcast({ type: 'pr:updated', pr });
    res.json(pr);
  });

  app.post('/api/prs/:id/merge', (req, res) => {
    if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
    const { author } = req.body as { author?: string };
    const result = store.mergePR(req.params.id, resolveGitActor(req, author || 'Maintainer'));
    if (!result) {
      res.status(400).json({ error: 'Pull request cannot be merged or was not found.' });
      return;
    }
    broadcast({ type: 'pr:merged', pr: result.pr, diagram: result.diagram });
    res.json(result);
  });

  // --- AI Routes (Gemini Interactions API, Server-Side Only) ---
  app.post('/api/ai/generate-uml', async (req, res) => {
    try {
      const { prompt, currentSource, diagramType, mode } = req.body as {
        prompt?: string;
        currentSource?: string;
        diagramType?: string;
        mode?: 'create' | 'refine';
      };
      if (!prompt?.trim()) {
        res.status(400).json({ error: 'Prompt is required.' });
        return;
      }
      const result = await generateUMLFromPrompt({
        prompt: prompt.trim(),
        currentSource,
        diagramType,
        mode: mode === 'refine' ? 'refine' : 'create',
      });
      res.json(result);
    } catch (err) {
      console.error('AI generate-uml error:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'AI generation failed.' });
    }
  });

  app.post('/api/ai/review-pr/:id', async (req, res) => {
    try {
      const pr = store.getPR(req.params.id);
      if (!pr) {
        res.status(404).json({ error: 'Pull request not found.' });
        return;
      }
      const review = await reviewPullRequestDiff({
        title: pr.title,
        description: pr.description,
        baseSource: pr.baseSource,
        headSource: pr.headSource,
      });
      const updated = store.savePRAIReview(pr.id, review);
      if (updated) {
        broadcast({ type: 'pr:updated', pr: updated });
        res.json(updated);
        return;
      }
      res.json({ review });
    } catch (err) {
      console.error('AI review-pr error:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'AI review failed.' });
    }
  });

  app.post('/api/ai/compile-prompts', async (req, res) => {
    try {
      const { title, source } = req.body as { title?: string; source?: string };
      if (!source?.trim()) {
        res.status(400).json({ error: 'Diagram source is required.' });
        return;
      }
      const pack = await compilePromptPackFromUML({ title: title || 'Diagram', source });
      res.json(pack);
    } catch (err) {
      console.error('AI compile-prompts error:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Prompt pack compilation failed.' });
    }
  });

  app.post('/api/ai/enrich-raci', async (req, res) => {
    try {
      const { source, roles, tasks } = req.body as {
        source?: string;
        roles?: string[];
        tasks?: Array<{ index: number; label: string; ownerLane: string; kind: string }>;
      };
      if (!source?.trim() || !Array.isArray(roles) || !Array.isArray(tasks) || tasks.length === 0) {
        res.status(400).json({ error: 'Diagram source, roles, and tasks are required.' });
        return;
      }
      const result = await enrichRaciFromBPM({ source, roles, tasks });
      res.json(result);
    } catch (err) {
      console.error('AI enrich-raci error:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'RACI enrichment failed.' });
    }
  });

  // --- Greenfield Verified Change Graph, jj Op Log, Merge Queue & Zero-Trust Agent Routes ---
  app.get('/api/graph', (_req, res) => {
    res.json(store.getTrustBundle());
  });

  app.post('/api/graph/nodes/:id/revision', (req, res) => {
    try {
      const { headSource, note, author, authorKind } = req.body as {
        headSource?: string;
        note?: string;
        author?: string;
        authorKind?: 'human' | 'agent';
      };
      const actorName = String(author || 'Agent');
      const agent = store.checkAgentForbidden(actorName, authorKind);
      if (agent?.revoked) {
        res.status(403).json({ error: `Jeton révoqué pour ${agent.name} — écriture bloquée.` });
        return;
      }
      if (!agent && getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
      const effectiveAuthor = agent ? actorName : resolveGitActor(req, actorName);
      store.addChangeRevision(req.params.id, {
        headSource: String(headSource ?? ''),
        note: String(note || 'Mise à jour du contrat'),
        author: effectiveAuthor,
        authorKind: authorKind === 'agent' || Boolean(agent) ? 'agent' : 'human',
      });
      store.scanSemanticConflicts();
      const bundle = store.getTrustBundle();
      broadcast({ type: 'graph:updated', ...bundle });
      res.json(bundle);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Revision failed.' });
    }
  });

  app.post('/api/graph/nodes/:id/approve', (req, res) => {
    try {
      const { reviewer, reviewerKind } = (req.body ?? {}) as {
        reviewer?: string;
        reviewerKind?: 'human' | 'agent';
      };
      const actorName = String(reviewer || 'Reviewer');
      const forbiddenAgent = store.checkAgentForbidden(actorName, reviewerKind);
      if (forbiddenAgent) {
        const bundle = store.recordRbacDenial(forbiddenAgent.name, `approve ${req.params.id}`);
        broadcast({ type: 'graph:updated', ...bundle });
        res.status(403).json({
          error: `Politique Zero-Trust : l’agent ${forbiddenAgent.name} ne peut pas approuver de révision (auto-approbation interdite).`,
          ...bundle,
        });
        return;
      }
      if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
      store.approveNode(req.params.id, resolveGitActor(req, actorName));
      const bundle = store.getTrustBundle();
      broadcast({ type: 'graph:updated', ...bundle });
      res.json(bundle);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Approval failed.' });
    }
  });

  app.post('/api/graph/nodes/:id/comments', (req, res) => {
    try {
      if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
      const { author, body } = (req.body ?? {}) as { author?: string; body?: string };
      if (!body?.trim()) {
        res.status(400).json({ error: 'Le commentaire est requis.' });
        return;
      }
      store.addNodeComment(req.params.id, resolveGitActor(req, String(author || 'Reviewer')), body.trim());
      const bundle = store.getTrustBundle();
      broadcast({ type: 'graph:updated', ...bundle });
      res.json(bundle);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Comment failed.' });
    }
  });

  app.post('/api/graph/nodes/:id/conflicts/:conflictId/resolve', (req, res) => {
    try {
      if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
      const { strategy, actor } = req.body as {
        strategy?: 'ours' | 'theirs' | 'both';
        actor?: string;
      };
      if (strategy !== 'ours' && strategy !== 'theirs' && strategy !== 'both') {
        res.status(400).json({ error: 'Stratégie de résolution invalide (ours | theirs | both).' });
        return;
      }
      store.resolveNodeConflict(
        req.params.id,
        req.params.conflictId,
        strategy,
        resolveGitActor(req, String(actor || 'Collaborator'))
      );
      store.scanSemanticConflicts();
      const bundle = store.getTrustBundle();
      broadcast({ type: 'graph:updated', ...bundle });
      res.json(bundle);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Conflict resolution failed.' });
    }
  });

  app.post('/api/graph/ops/:opId/undo', (req, res) => {
    try {
      if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
      const { actor } = (req.body ?? {}) as { actor?: string };
      store.undoOperation(req.params.opId, resolveGitActor(req, String(actor || 'Collaborator')));
      store.scanSemanticConflicts();
      const bundle = store.getTrustBundle();
      broadcast({ type: 'graph:updated', ...bundle });
      res.json(bundle);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Undo failed.' });
    }
  });

  app.post('/api/graph/stacks/:stackId/reverify', (req, res) => {
    store.reverifyChangeStack(req.params.stackId);
    store.scanSemanticConflicts(req.params.stackId);
    const bundle = store.getTrustBundle();
    broadcast({ type: 'graph:updated', ...bundle });
    res.json(bundle);
  });

  app.post('/api/graph/stacks/:stackId/verify-gates', (req, res) => {
    const { actor } = (req.body ?? {}) as { actor?: string };
    const result = store.runStackGatesAndSign(req.params.stackId, actor || 'PineRung Gatekeeper');
    broadcast({ type: 'graph:updated', ...store.getTrustBundle() });
    res.json(result);
  });

  app.post('/api/graph/stacks/:stackId/semantic-check', (req, res) => {
    const result = store.scanSemanticConflicts(req.params.stackId);
    broadcast({ type: 'graph:updated', ...store.getTrustBundle() });
    res.json(result);
  });

  app.post('/api/webhooks/sonarqube', (req, res) => {
    const webhookSecret = process.env.SONARQUBE_WEBHOOK_SECRET?.trim();
    if (!webhookSecret) {
      res.status(503).json({
        error: 'Webhook SonarQube non configuré : définissez SONARQUBE_WEBHOOK_SECRET côté serveur.',
      });
      return;
    }

    const sigHeader = req.header('x-sonar-webhook-hmac-sha256') ?? '';
    const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody;
    if (!sigHeader || !rawBody || !/^[a-f0-9]{64}$/i.test(sigHeader.trim())) {
      res.status(401).json({ error: 'Signature X-Sonar-Webhook-HMAC-SHA256 manquante ou invalide.' });
      return;
    }

    const expectedHex = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawBody)
      .digest('hex');
    const providedBuf = Buffer.from(sigHeader.trim().toLowerCase(), 'hex');
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      res.status(401).json({ error: 'Signature HMAC SonarQube invalide.' });
      return;
    }

    const body = (req.body ?? {}) as {
      taskId?: unknown;
      project?: { key?: unknown; url?: unknown };
      branch?: { name?: unknown };
      qualityGate?: { status?: unknown };
      properties?: Record<string, unknown>;
    };

    const projectKey = typeof body.project?.key === 'string' ? body.project.key.trim().slice(0, 128) : '';
    const rawStatus = typeof body.qualityGate?.status === 'string' ? body.qualityGate.status.trim().toUpperCase() : '';
    if (!projectKey || (rawStatus !== 'OK' && rawStatus !== 'ERROR' && rawStatus !== 'WARN')) {
      res.status(400).json({ error: 'Payload SonarQube invalide (project.key et qualityGate.status requis).' });
      return;
    }

    const propChangeId =
      typeof body.properties?.['sonar.analysis.changeId'] === 'string'
        ? body.properties['sonar.analysis.changeId'].trim()
        : '';
    const branchChangeId = typeof body.branch?.name === 'string' ? body.branch.name.trim() : '';
    const changeId = (propChangeId || branchChangeId || '').slice(0, 48);
    if (!changeId || !/^[a-zA-Z0-9._-]+$/.test(changeId)) {
      res.status(400).json({
        error: 'Identifiant Change ID manquant (transmettez -Dsonar.analysis.changeId=CHG-...).',
      });
      return;
    }

    let safeDashboardUrl: string | undefined;
    if (typeof body.project?.url === 'string' && body.project.url.trim()) {
      try {
        const parsed = new URL(body.project.url.trim());
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          safeDashboardUrl = parsed.toString();
        }
      } catch {
        // Ignore malformed optional URL
      }
    }

    const taskId = typeof body.taskId === 'string' ? body.taskId.trim().slice(0, 64) : undefined;
    const outcome = store.applySonarQubeWebhookResult({
      changeId,
      projectKey,
      taskId,
      status: rawStatus,
      dashboardUrl: safeDashboardUrl,
    });
    if (!outcome) {
      res.status(404).json({ error: `Change ID introuvable : ${changeId}` });
      return;
    }

    broadcast({ type: 'graph:updated', ...store.getTrustBundle() });
    res.json(outcome);
  });

  app.post('/api/graph/agents/:agentId/toggle', (req, res) => {
    try {
      const { actor, actorKind } = (req.body ?? {}) as { actor?: string; actorKind?: string };
      const forbidden = store.checkAgentForbidden(String(actor || ''), actorKind);
      if (forbidden) {
        const bundle = store.recordRbacDenial(forbidden.name, 'modify agent token status');
        broadcast({ type: 'graph:updated', ...bundle });
        res.status(403).json({
          error: 'Politique Zero-Trust : un agent ne peut pas modifier les identités ou jetons.',
          ...bundle,
        });
        return;
      }
      if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
      const bundle = store.toggleAgentRevoked(
        req.params.agentId,
        resolveGitActor(req, String(actor || 'Maintainer'))
      );
      broadcast({ type: 'graph:updated', ...bundle });
      res.json(bundle);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Agent update failed.' });
    }
  });

  app.post('/api/graph/trunk-rules', (req, res) => {
    const { actor, actorKind, requireSignedProof, requireHumanApproval, blockSemanticConflicts } = (req.body ?? {}) as {
      actor?: string;
      actorKind?: string;
      requireSignedProof?: boolean;
      requireHumanApproval?: boolean;
      blockSemanticConflicts?: boolean;
    };
    const forbidden = store.checkAgentForbidden(String(actor || ''), actorKind);
    if (forbidden) {
      const bundle = store.recordRbacDenial(forbidden.name, 'edit trunk protection rules');
      broadcast({ type: 'graph:updated', ...bundle });
      res.status(403).json({
        error: `Politique Zero-Trust : l’agent ${forbidden.name} ne peut pas modifier la protection du tronc main.`,
        ...bundle,
      });
      return;
    }
    if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
    const bundle = store.updateTrunkRules(
      { requireSignedProof, requireHumanApproval, blockSemanticConflicts },
      resolveGitActor(req, String(actor || 'Maintainer'))
    );
    broadcast({ type: 'graph:updated', ...bundle });
    res.json(bundle);
  });

  app.post('/api/graph/stacks/:stackId/enqueue', (req, res) => {
    try {
      if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
      const { nodeIds, actor } = (req.body ?? {}) as { nodeIds?: string[]; actor?: string };
      const result = store.enqueueMergeBatch(
        req.params.stackId,
        nodeIds,
        resolveGitActor(req, actor || 'Collaborator')
      );
      const bundle = store.getTrustBundle();
      broadcast({ type: 'graph:updated', ...bundle });
      res.status(201).json({ batch: result.batch, ...bundle });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Enqueue failed.' });
    }
  });

  app.post('/api/graph/queue/:batchId/run', (req, res) => {
    try {
      if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
      const { simulateFailIndex, actor } = (req.body ?? {}) as {
        simulateFailIndex?: number;
        actor?: string;
      };
      const result = store.runMergeQueueBatch(
        req.params.batchId,
        typeof simulateFailIndex === 'number' ? simulateFailIndex : undefined,
        resolveGitActor(req, actor || 'Merge Queue Engine')
      );
      const bundle = store.getTrustBundle();
      broadcast({ type: 'graph:updated', ...bundle });
      res.json({
        batch: result.batch,
        mergedCount: result.mergedCount,
        ejectedCount: result.ejectedCount,
        rebasedCount: result.rebasedCount,
        preservedApprovals: result.preservedApprovals,
        ...bundle,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Merge queue execution failed.' });
    }
  });

  app.post('/api/graph/stacks/:stackId/land', (req, res) => {
    try {
      const { nodeId, actor, actorKind } = (req.body ?? {}) as {
        nodeId?: string;
        actor?: string;
        actorKind?: string;
      };
      const forbidden = store.checkAgentForbidden(String(actor || ''), actorKind);
      if (forbidden) {
        const bundle = store.recordRbacDenial(forbidden.name, `land stack ${req.params.stackId}`);
        broadcast({ type: 'graph:updated', ...bundle });
        res.status(403).json({
          error: `Politique Zero-Trust : l’agent ${forbidden.name} ne peut pas fusionner directement sur main.`,
          ...bundle,
        });
        return;
      }
      if (getAuthStatus().hasUsers && !ensureAuthorized(req, res)) return;
      const result = store.landChangePrefix(
        req.params.stackId,
        nodeId,
        resolveGitActor(req, actor || 'Maintainer')
      );
      const bundle = store.getTrustBundle();
      broadcast({ type: 'graph:updated', ...bundle });
      res.json({
        landedCount: result.landedCount,
        rebasedCount: result.rebasedCount,
        preservedApprovals: result.preservedApprovals,
        ...bundle,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Landing failed.' });
    }
  });

  app.post('/api/ai/plan-stack', async (req, res) => {
    try {
      const { featureGoal } = req.body as { featureGoal?: string };
      if (!featureGoal?.trim()) {
        res.status(400).json({ error: 'Feature description is required.' });
        return;
      }
      const plan = await planMultiAgentStack({ featureGoal: featureGoal.trim() });
      store.addChangeStack(
        plan.stackTitle,
        plan.nodes.map((n) => ({ ...n, authorKind: 'agent' as const }))
      );
      store.scanSemanticConflicts();
      const bundle = store.getTrustBundle();
      broadcast({ type: 'graph:updated', ...bundle });
      res.status(201).json({ stackTitle: plan.stackTitle, ...bundle });
    } catch (err) {
      console.error('AI plan-stack error:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Stack planning failed.' });
    }
  });

  app.post('/api/ai/verify-graph/:stackId', async (req, res) => {
    try {
      const nodes = store.getChangeNodes().filter((n) => n.stackId === req.params.stackId);
      if (nodes.length === 0) {
        res.status(404).json({ error: 'Stack not found.' });
        return;
      }
      const audit = await verifyChangeGraphCoherence({
        stackTitle: nodes[0].stackTitle,
        nodes: nodes.map((n) => ({
          changeId: n.changeId,
          layer: n.layer,
          title: n.title,
          parentIds: n.parentIds,
          headSource: n.headSource,
        })),
      });
      store.applyAIGraphVerification(audit.verdicts);
      const bundle = store.getTrustBundle();
      broadcast({ type: 'graph:updated', ...bundle });
      res.json({ summary: audit.summary, ...bundle });
    } catch (err) {
      console.error('AI verify-graph error:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Graph verification failed.' });
    }
  });

  // --- Frontend Serving ---
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`PineRung server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start PineRung server:', err);
  process.exit(1);
});
