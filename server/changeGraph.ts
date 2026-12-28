import crypto from 'crypto';
import { computeLineDiff } from '../src/shared/diff.ts';
import type {
  ChangeApproval,
  ChangeLayer,
  ChangeNode,
  ChangeReviewComment,
  ChangeRevision,
  FirstClassConflict,
  MergeQueueBatch,
  MergeQueueNodeResult,
  VerificationCheck,
  VerificationStatus,
} from '../src/shared/types.ts';

export function hashContent(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 12);
}

/**
 * Semantic patch hash equivalent to `git patch-id`: hashes only normalized
 * added/removed diff lines so pure rebases preserve approvals.
 */
export function computePatchId(baseSource: string, headSource: string): string {
  const diff = computeLineDiff(baseSource, headSource);
  const signature = diff
    .filter((ln) => ln.type === 'add' || ln.type === 'remove')
    .map((ln) => `${ln.type === 'add' ? '+' : '-'}${ln.content.trim()}`)
    .join('\n');
  return hashContent(signature || 'empty-diff');
}

export function buildSeedConflictForUi03(): FirstClassConflict {
  return {
    id: 'cfl-quota-reset-at',
    symbol: 'reset_at',
    upstreamChangeId: 'CHG-QUOTA-01',
    upstreamRev: 2,
    summary:
      'Le contrat upstream expose reset_at (timestamptz), mais le composant UI 429 Retry Banner ne consomme que retry_after_sec.',
    baseLine: 'org_quotas { max_agent_runs_per_hour, current_runs }',
    upstreamLine: 'org_quotas { max_agent_runs_per_hour, current_runs, reset_at : timestamptz }',
    localLine: 'component "429 Retry Banner" as Banner (retry_after_sec sans reset_at)',
    resolved: false,
  };
}

export function buildSeedChangeNodes(): ChangeNode[] {
  const now = Date.now();
  const iso = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();

  const schemaBase = `@startuml
title PineRung Metadata Schema
entity diagrams {
  * id : uuid
  --
  slug : varchar(120)
  title : varchar(200)
}
@enduml`;

  const schemaHead = `@startuml
title PineRung Metadata Schema
' @prompt[constraint] Schema: Add tenant quotas table with unique org_id and atomic window counters.
entity diagrams {
  * id : uuid
  --
  slug : varchar(120)
  title : varchar(200)
  org_id : uuid
}

entity org_quotas {
  * org_id : uuid
  --
  max_diagrams : integer
  max_agent_runs_per_hour : integer
  current_runs : integer
  reset_at : timestamptz
}

org_quotas ||--o{ diagrams : limits
@enduml`;

  const apiBase = `@startuml
title Quota Guard API
participant "Client" as C
participant "Go API" as API
database "PostgreSQL" as DB
C -> API : POST /api/diagrams
API -> DB : INSERT diagram
DB --> API : 201 Created
@enduml`;

  const apiHead = `@startuml
title Quota Guard API
' @prompt[feature] Go API: Enforce org_quotas check atomically before running AI agents or creating diagrams.
' @prompt[test] Backend: Verify HTTP 429 QuotaExceeded payload returns retry_after_sec.
participant "Client" as C
participant "Go API" as API
participant "Quota Middleware" as QM
database "PostgreSQL" as DB
C -> API : POST /api/diagrams
API -> QM : Check org_quotas(org_id)
QM -> DB : SELECT max_agent_runs_per_hour, current_runs
alt Under quota
  DB --> QM : Allowed
  QM --> API : Pass
  API -> DB : INSERT diagram + increment current_runs
  DB --> API : 201 Created
else Quota exceeded
  DB --> QM : Limit reached
  API --> C : 429 QuotaExceeded (retry_after_sec)
end
@enduml`;

  const uiBase = `@startuml
title Quota Admin Panel
[Workspace Header] --> [New Diagram CTA]
@enduml`;

  const uiHead = `@startuml
title Quota Admin Panel
' @prompt[feature] Vite UI: Display real-time org quota consumption bar and actionable 429 retry banner.
package "Frontend Container" {
  component "Quota Meter Widget" as Meter
  component "New Diagram Modal" as Modal
  component "429 Retry Banner" as Banner
}
Meter --> Modal : disables when limit reached
Modal ..> Banner : renders on QuotaExceeded
@enduml`;

  const gateBase = `@startuml
title End-to-End Quota Flow
start
:User triggers agent run;
stop
@enduml`;

  const gateHead = `@startuml
title End-to-End Quota Flow
' @prompt[system] Integration: Confirm schema field org_id, API 429 response, and UI Quota Meter share identical contract keys.
|Client UI|
start
:Submit AI stack request;
:Handle 429 QuotaExceeded banner;

|Go API|
:Read org_quotas.current_runs;
if (Quota available?) then (yes)
  :Execute agent & commit ChangeNode;
else (no)
  :Return 429 + retry_after_sec;
endif

|PostgreSQL|
:Persist atomic counter update;
stop
@enduml`;

  const h1 = hashContent(schemaHead);
  const h2 = hashContent(apiHead);
  const h3 = hashContent(uiHead);
  const h4 = hashContent(gateHead);

  const schemaRev1Source = schemaBase.replace('title : varchar(200)\n}', 'title : varchar(200)\n  org_id : uuid\n}\n\nentity org_quotas {\n  * org_id : uuid\n  --\n  max_diagrams : integer\n}');
  const p1 = computePatchId(schemaBase, schemaHead);
  const p2 = computePatchId(apiBase, apiHead);
  const p3 = computePatchId(uiBase, uiHead);
  const p4 = computePatchId(gateBase, gateHead);

  return [
    {
      id: 'cn-schema-01',
      changeId: 'CHG-QUOTA-01',
      stackId: 'stack-quotas',
      stackTitle: 'Quotas multi-tenant & garde-fous IA',
      title: 'Ajouter la table org_quotas et org_id',
      intent: 'Poser le contrat PostgreSQL atomique avant la réécriture parallèle des couches API et UI.',
      layer: 'schema',
      author: 'Agent-Schema',
      authorKind: 'agent',
      diagramId: 'diag-postgres-schema',
      diagramTitle: 'PostgreSQL Metadata Schema',
      parentIds: [],
      revision: 2,
      contentHash: h1,
      patchId: p1,
      baseSource: schemaBase,
      headSource: schemaHead,
      lastReviewedRev: 1,
      lastReviewedSource: schemaRev1Source,
      approvals: [
        {
          reviewer: 'Elena Vance',
          rev: 1,
          patchId: computePatchId(schemaBase, schemaRev1Source),
          timestamp: iso(95),
          preserved: false,
        },
      ],
      reviewComments: [
        {
          id: 'rc-seed-1',
          author: 'Elena Vance',
          rev: 1,
          body: 'Bonne séparation org_quotas. Ajoutez reset_at pour le calcul précis du Retry-After.',
          timestamp: iso(95),
        },
      ],
      status: 'ready',
      verificationStatus: 'verified',
      checks: [
        { id: 'c1', label: 'Syntaxe PlantUML', status: 'passed', detail: 'Bloc @startuml/@enduml valide.' },
        { id: 'c2', label: 'Directives @prompt', status: 'passed', detail: '1 contrainte SQL attachée.' },
        { id: 'c3', label: 'Ancêtres vérifiés', status: 'passed', detail: 'Nœud racine du graphe.' },
      ],
      aiNote: 'Contrat de données stable. Index recommandé sur org_quotas(reset_at).',
      revisions: [
        {
          rev: 1,
          contentHash: hashContent(schemaRev1Source),
          author: 'Agent-Schema',
          authorKind: 'agent',
          note: 'Création initiale de org_quotas',
          headSource: schemaRev1Source,
          timestamp: iso(110),
        },
        {
          rev: 2,
          contentHash: h1,
          author: 'Agent-Schema',
          authorKind: 'agent',
          note: 'Ajout de max_agent_runs_per_hour et reset_at',
          headSource: schemaHead,
          timestamp: iso(42),
        },
      ],
      createdAt: iso(110),
      updatedAt: iso(42),
    },
    {
      id: 'cn-api-02',
      changeId: 'CHG-QUOTA-02',
      stackId: 'stack-quotas',
      stackTitle: 'Quotas multi-tenant & garde-fous IA',
      title: 'Middleware Go de contrôle quota HTTP 429',
      intent: 'Appliquer le contrôle atomique org_quotas avant chaque exécution d’agent ou création de diagramme.',
      layer: 'backend',
      author: 'Agent-Go-API',
      authorKind: 'agent',
      diagramId: 'diag-prompt-pr-flow',
      diagramTitle: 'Prompt-to-PR Workflow',
      parentIds: ['cn-schema-01'],
      revision: 1,
      contentHash: h2,
      patchId: p2,
      baseSource: apiBase,
      headSource: apiHead,
      lastReviewedRev: 1,
      lastReviewedSource: apiHead,
      approvals: [
        {
          reviewer: 'Marcus Chen',
          rev: 1,
          patchId: p2,
          timestamp: iso(30),
          preserved: true,
        },
      ],
      reviewComments: [
        {
          id: 'rc-seed-2',
          author: 'Marcus Chen',
          rev: 1,
          body: 'Payload HTTP 429 conforme. Cette approbation survivra au rebase automatique après le merge de CHG-QUOTA-01.',
          timestamp: iso(30),
        },
      ],
      status: 'stacked',
      verificationStatus: 'verified',
      checks: [
        { id: 'c1', label: 'Syntaxe PlantUML', status: 'passed', detail: 'Séquence et bloc alt/else valides.' },
        { id: 'c2', label: 'Directives @prompt', status: 'passed', detail: '2 directives (feature + test).' },
        { id: 'c3', label: 'Ancêtres vérifiés', status: 'passed', detail: 'Dépendance CHG-QUOTA-01 vérifiée.' },
      ],
      aiNote: 'Référence cohérente à org_quotas.current_runs et max_agent_runs_per_hour.',
      revisions: [
        {
          rev: 1,
          contentHash: h2,
          author: 'Agent-Go-API',
          authorKind: 'agent',
          note: 'Implémentation du middleware 429 QuotaExceeded',
          headSource: apiHead,
          timestamp: iso(35),
        },
      ],
      createdAt: iso(35),
      updatedAt: iso(35),
    },
    {
      id: 'cn-ui-03',
      changeId: 'CHG-QUOTA-03',
      stackId: 'stack-quotas',
      stackTitle: 'Quotas multi-tenant & garde-fous IA',
      title: 'Jauge de quota & bannière 429 dans Vite',
      intent: 'Développer en parallèle la couche UI consommant le contrat QuotaExceeded sans bloquer Agent-Go-API.',
      layer: 'frontend',
      author: 'Agent-Vite-UI',
      authorKind: 'agent',
      diagramId: 'diag-docker-stack',
      diagramTitle: 'Docker Stack Topology',
      parentIds: ['cn-schema-01'],
      revision: 1,
      contentHash: h3,
      patchId: p3,
      baseSource: uiBase,
      headSource: uiHead,
      approvals: [],
      reviewComments: [],
      status: 'stacked',
      verificationStatus: 'conflict',
      conflicts: [buildSeedConflictForUi03()],
      checks: [
        { id: 'c1', label: 'Syntaxe PlantUML', status: 'passed', detail: 'Composants valides.' },
        { id: 'c2', label: 'Directives @prompt', status: 'passed', detail: '1 directive UI présente.' },
        {
          id: 'conflicts',
          label: 'Conflits de première classe',
          status: 'failed',
          detail: '1 conflit embarqué (reset_at). L’empilement reste non bloquant.',
        },
        { id: 'c3', label: 'Cohérence Inter-Couches', status: 'pending', detail: 'Contrat upstream CHG-QUOTA-01 mis à jour (r2). Re-vérifier.' },
      ],
      aiNote: 'Conflit embarqué dans le commit (@) : CHG-QUOTA-04 peut rester empilé pendant que la collision sur reset_at est arbitrée.',
      revisions: [
        {
          rev: 1,
          contentHash: h3,
          author: 'Agent-Vite-UI',
          authorKind: 'agent',
          note: 'Ajout de Quota Meter Widget et 429 Retry Banner',
          headSource: uiHead,
          timestamp: iso(48),
        },
      ],
      createdAt: iso(48),
      updatedAt: iso(40),
    },
    {
      id: 'cn-gate-04',
      changeId: 'CHG-QUOTA-04',
      stackId: 'stack-quotas',
      stackTitle: 'Quotas multi-tenant & garde-fous IA',
      title: 'Barrière d’intégration bout-en-bout (BPM)',
      intent: 'Converger les couches parallèles Schema + Go API + Vite UI dans une vérification atomique avant atterrissage.',
      layer: 'spec',
      author: 'Elena Vance',
      authorKind: 'human',
      diagramId: 'diag-bpm-raci-order',
      diagramTitle: 'Validation Commande (BPM)',
      parentIds: ['cn-api-02', 'cn-ui-03'],
      revision: 1,
      contentHash: h4,
      patchId: p4,
      baseSource: gateBase,
      headSource: gateHead,
      approvals: [],
      reviewComments: [],
      status: 'stacked',
      verificationStatus: 'pending',
      checks: [
        { id: 'c1', label: 'Syntaxe PlantUML', status: 'passed', detail: 'Swimlanes BPM valides.' },
        { id: 'c2', label: 'Ancêtres vérifiés', status: 'pending', detail: 'Empilé sur CHG-QUOTA-03 (conflit de première classe non bloquant).' },
        { id: 'c3', label: 'Revue Humaine', status: 'pending', detail: 'Validation finale requise avant land atomique.' },
      ],
      revisions: [
        {
          rev: 1,
          contentHash: h4,
          author: 'Elena Vance',
          authorKind: 'human',
          note: 'Création de la porte d’intégration inter-couches',
          headSource: gateHead,
          timestamp: iso(25),
        },
      ],
      createdAt: iso(25),
      updatedAt: iso(25),
    },
  ];
}

export function getDescendantIds(nodes: ChangeNode[], rootId: string): Set<string> {
  const visited = new Set<string>();
  const queue = [rootId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const n of nodes) {
      if (n.parentIds.includes(cur) && !visited.has(n.id) && n.status !== 'landed') {
        visited.add(n.id);
        queue.push(n.id);
      }
    }
  }
  return visited;
}

export function topologicalSort(nodes: ChangeNode[]): ChangeNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const visited = new Set<string>();
  const ordered: ChangeNode[] = [];

  const visit = (n: ChangeNode) => {
    if (visited.has(n.id)) return;
    visited.add(n.id);
    for (const pid of n.parentIds) {
      const parent = byId.get(pid);
      if (parent) visit(parent);
    }
    ordered.push(n);
  };

  for (const n of nodes) visit(n);
  return ordered;
}

export function runDeterministicChecks(node: ChangeNode, allNodes: ChangeNode[]): {
  verificationStatus: VerificationStatus;
  checks: VerificationCheck[];
} {
  const byId = new Map(allNodes.map((n) => [n.id, n]));
  const src = node.headSource.trim();
  const hasStart = /@start(uml|mindmap)/i.test(src);
  const hasEnd = /@end(uml|mindmap)/i.test(src);
  const syntaxOk = hasStart && hasEnd;

  const promptMatches = src.match(/'\s*@prompt(?:\[[^\]]+\])?/gi) ?? [];
  const promptOk = promptMatches.length > 0;

  const parentStates = node.parentIds
    .map((pid) => byId.get(pid))
    .filter((p): p is ChangeNode => Boolean(p));

  const badParent = parentStates.find(
    (p) => p.status !== 'landed' && p.verificationStatus !== 'verified'
  );

  const unresolvedConflicts = (node.conflicts ?? []).filter((c) => !c.resolved);
  const allConflicts = node.conflicts ?? [];

  const checks: VerificationCheck[] = [
    {
      id: 'syntax',
      label: 'Syntaxe PlantUML',
      status: syntaxOk ? 'passed' : 'failed',
      detail: syntaxOk ? 'Balises @start/@end équilibrées.' : 'Balises @startuml / @enduml manquantes.',
    },
    {
      id: 'prompts',
      label: 'Directives @prompt',
      status: promptOk ? 'passed' : 'pending',
      detail: promptOk
        ? `${promptMatches.length} directive(s) IA liée(s) au changement.`
        : 'Ajoutez au moins une directive @prompt pour guider les agents.',
    },
    ...(allConflicts.length > 0
      ? [
          {
            id: 'conflicts',
            label: 'Conflits de première classe',
            status: (unresolvedConflicts.length > 0 ? 'failed' : 'passed') as 'failed' | 'passed',
            detail:
              unresolvedConflicts.length > 0
                ? `${unresolvedConflicts.length} conflit(s) embarqué(s) (${unresolvedConflicts.map((c) => c.symbol).join(', ')}). Résoudre sans bloquer l’empilement.`
                : `${allConflicts.length} conflit(s) résolu(s).`,
          },
        ]
      : []),
    {
      id: 'ancestors',
      label: 'Ancêtres vérifiés',
      status: !badParent ? 'passed' : badParent.verificationStatus === 'conflict' ? 'failed' : 'pending',
      detail: !badParent
        ? node.parentIds.length === 0
          ? 'Nœud racine du graphe.'
          : `${parentStates.length} dépendance(s) vérifiée(s).`
        : `Bloqué par ${badParent.changeId} (${badParent.verificationStatus}).`,
    },
  ];

  let verificationStatus: VerificationStatus = 'verified';
  if (unresolvedConflicts.length > 0 || checks.some((c) => c.status === 'failed')) {
    verificationStatus = 'conflict';
  } else if (badParent) {
    verificationStatus = badParent.verificationStatus === 'stale' ? 'stale' : 'pending';
  } else if (!promptOk) {
    verificationStatus = 'pending';
  }

  return { verificationStatus, checks };
}

function extractIdentifiers(source: string): Set<string> {
  const stop = new Set([
    'startuml', 'enduml', 'title', 'entity', 'component', 'package', 'participant',
    'actor', 'database', 'cloud', 'queue', 'class', 'interface', 'start', 'stop',
    'else', 'endif', 'note', 'over', 'prompt', 'feature', 'constraint', 'system',
    'test', 'integer', 'varchar', 'uuid', 'timestamptz', 'string', 'void', 'true',
    'false', 'when', 'then', 'from', 'with', 'into', 'this', 'that', 'return',
  ]);
  const tokens = source.match(/\b[a-zA-Z_][a-zA-Z0-9_]{3,}\b/g) ?? [];
  const out = new Set<string>();
  for (const t of tokens) {
    const lower = t.toLowerCase();
    if (!stop.has(lower)) out.add(t);
  }
  return out;
}

function findLineContaining(source: string, token: string): string {
  const line = source.split('\n').find((l) => l.includes(token));
  return (line ?? token).trim();
}

export function addRevisionToNode(
  nodes: ChangeNode[],
  nodeId: string,
  payload: { headSource: string; note: string; author: string; authorKind: 'human' | 'agent' }
): ChangeNode[] {
  const now = new Date().toISOString();
  const target = nodes.find((n) => n.id === nodeId);
  if (!target) throw new Error('ChangeNode introuvable.');
  if (target.status === 'landed') throw new Error('Un nœud déjà atterri est immuable.');

  const prevSource = target.headSource;
  const nextRev = target.revision + 1;
  const nextHash = hashContent(payload.headSource);
  const revEntry: ChangeRevision = {
    rev: nextRev,
    contentHash: nextHash,
    author: payload.author,
    authorKind: payload.authorKind,
    note: payload.note || `Révision ${nextRev}`,
    headSource: payload.headSource,
    timestamp: now,
  };

  target.headSource = payload.headSource;
  target.revision = nextRev;
  target.contentHash = nextHash;
  const nextPatchId = computePatchId(target.baseSource, payload.headSource);
  target.patchId = nextPatchId;
  // Preserve approvals only when semantic patch-id is unchanged
  if (Array.isArray(target.approvals)) {
    target.approvals = target.approvals.map((a) => ({
      ...a,
      preserved: a.patchId === nextPatchId,
    }));
  }
  target.revisions = [revEntry, ...target.revisions];
  target.updatedAt = now;
  // Zero-Trust: agent revisions enter quarantine until deterministic gates produce a signed proof
  if (payload.authorKind === 'agent') {
    target.quarantineState = 'quarantined';
    target.humanNotificationReady = false;
    target.signedProof = undefined;
  } else {
    target.quarantineState = 'ready_for_human';
    target.humanNotificationReady = true;
  }
  const res = runDeterministicChecks(target, nodes);
  target.verificationStatus = res.verificationStatus;
  target.checks = res.checks;
  target.status = target.verificationStatus === 'verified' ? 'ready' : 'stacked';

  // Detect removed/renamed contract symbols between prevSource and new headSource
  const prevIds = extractIdentifiers(prevSource);
  const nextIds = extractIdentifiers(payload.headSource);
  const removedSymbols = Array.from(prevIds).filter((sym) => !nextIds.has(sym));
  const addedSymbols = Array.from(nextIds).filter((sym) => !prevIds.has(sym));

  // Propagate topological staleness AND record first-class conflicts inside affected descendants (never halting the DAG)
  const descendants = getDescendantIds(nodes, nodeId);
  for (const n of nodes) {
    if (!descendants.has(n.id)) continue;
    const collisionSym = removedSymbols.find((sym) => n.headSource.includes(sym));
    const newConflicts: FirstClassConflict[] = [...(n.conflicts ?? [])];

    if (collisionSym) {
      const replacementHint = addedSymbols[0]
        ? findLineContaining(payload.headSource, addedSymbols[0])
        : '(supprimé en upstream)';
      const conflictId = `cfl-${target.changeId.toLowerCase()}-${collisionSym.toLowerCase()}`;
      const existingIdx = newConflicts.findIndex((c) => c.id === conflictId);
      const conflictObj: FirstClassConflict = {
        id: conflictId,
        symbol: collisionSym,
        upstreamChangeId: target.changeId,
        upstreamRev: nextRev,
        summary: `Le symbole "${collisionSym}" a été modifié ou retiré par ${target.changeId} (r${nextRev}), mais reste référencé ici.`,
        baseLine: findLineContaining(prevSource, collisionSym),
        upstreamLine: replacementHint,
        localLine: findLineContaining(n.headSource, collisionSym),
        resolved: false,
      };
      if (existingIdx >= 0) {
        newConflicts[existingIdx] = conflictObj;
      } else {
        newConflicts.unshift(conflictObj);
      }
      n.conflicts = newConflicts;
    }

    const hasUnresolved = (n.conflicts ?? []).some((c) => !c.resolved);
    n.updatedAt = now;
    n.status = 'stacked';
    const checkRes = runDeterministicChecks(n, nodes);
    n.checks = checkRes.checks.map((c) =>
      c.id === 'ancestors' || c.id === 'c3'
        ? {
            ...c,
            status: hasUnresolved ? 'failed' : 'pending',
            detail: `Contrat upstream ${target.changeId} modifié (r${nextRev}). ${
              collisionSym ? `Conflit embarqué sur "${collisionSym}".` : 'Re-vérifier la stack.'
            }`,
          }
        : c
    );
    n.verificationStatus = hasUnresolved ? 'conflict' : 'stale';
  }

  return nodes;
}

export function resolveConflictOnNode(
  nodes: ChangeNode[],
  nodeId: string,
  conflictId: string,
  strategy: 'ours' | 'theirs' | 'both',
  actor: string
): ChangeNode[] {
  const target = nodes.find((n) => n.id === nodeId);
  if (!target) throw new Error('ChangeNode introuvable.');
  if (target.status === 'landed') throw new Error('Un nœud déjà atterri est immuable.');
  const conflict = (target.conflicts ?? []).find((c) => c.id === conflictId);
  if (!conflict) throw new Error('Conflit introuvable.');

  const now = new Date().toISOString();
  conflict.resolved = true;
  conflict.resolution = strategy;

  const strategyLabel =
    strategy === 'ours'
      ? 'version courante conservée'
      : strategy === 'theirs'
      ? 'contrat upstream adopté'
      : 'fusion des deux contrats';

  // Working-copy-as-commit: every resolution immediately creates an immutable revision
  let nextSource = target.headSource;
  if (strategy === 'theirs' || strategy === 'both') {
    const marker = `' @conflict-resolved[${conflict.symbol}] (${strategy}): ${conflict.upstreamLine}`;
    if (!nextSource.includes(marker)) {
      if (/@end(uml|mindmap)/i.test(nextSource)) {
        nextSource = nextSource.replace(/(@end(?:uml|mindmap))/i, `${marker}\n$1`);
      } else {
        nextSource = `${nextSource}\n${marker}`;
      }
    }
  }

  const nextRev = target.revision + 1;
  const nextHash = hashContent(nextSource);
  const nextPatchId = computePatchId(target.baseSource, nextSource);
  target.headSource = nextSource;
  target.revision = nextRev;
  target.contentHash = nextHash;
  target.patchId = nextPatchId;
  if (Array.isArray(target.approvals)) {
    target.approvals = target.approvals.map((a) => ({
      ...a,
      preserved: a.patchId === nextPatchId,
    }));
  }
  target.revisions = [
    {
      rev: nextRev,
      contentHash: nextHash,
      author: actor,
      authorKind: 'human',
      note: `Conflit "${conflict.symbol}" résolu (${strategyLabel})`,
      headSource: nextSource,
      timestamp: now,
    },
    ...target.revisions,
  ];
  target.updatedAt = now;

  const res = runDeterministicChecks(target, nodes);
  target.verificationStatus = res.verificationStatus;
  target.checks = res.checks;
  target.status = target.verificationStatus === 'verified' ? 'ready' : 'stacked';

  // Re-evaluate downstream descendants so unblocked nodes reflect updated parent state
  const ordered = topologicalSort(nodes.filter((n) => n.stackId === target.stackId));
  for (const n of ordered) {
    if (n.id === target.id || n.status === 'landed') continue;
    if (n.parentIds.includes(target.id)) {
      const dr = runDeterministicChecks(n, nodes);
      n.checks = dr.checks;
      n.verificationStatus = dr.verificationStatus;
      n.status = dr.verificationStatus === 'verified' ? 'ready' : 'stacked';
      n.updatedAt = now;
    }
  }

  return nodes;
}

export function verifyStackTopologically(nodes: ChangeNode[], stackId?: string): ChangeNode[] {
  const targetNodes = stackId ? nodes.filter((n) => n.stackId === stackId) : nodes;
  const ordered = topologicalSort(targetNodes);
  const now = new Date().toISOString();

  for (const node of ordered) {
    if (node.status === 'landed') continue;
    const res = runDeterministicChecks(node, nodes);
    node.verificationStatus = res.verificationStatus;
    node.checks = res.checks;
    node.status = node.verificationStatus === 'verified' ? 'ready' : 'stacked';
    node.updatedAt = now;
  }
  return nodes;
}

export function approveChangeNode(
  nodes: ChangeNode[],
  nodeId: string,
  reviewer: string
): ChangeNode[] {
  const target = nodes.find((n) => n.id === nodeId);
  if (!target) throw new Error('ChangeNode introuvable.');
  const now = new Date().toISOString();
  const patchId = target.patchId ?? computePatchId(target.baseSource, target.headSource);
  target.patchId = patchId;
  target.lastReviewedRev = target.revision;
  target.lastReviewedSource = target.headSource;
  const list: ChangeApproval[] = [...(target.approvals ?? [])];
  const existingIdx = list.findIndex((a) => a.reviewer === reviewer);
  const approval: ChangeApproval = {
    reviewer,
    rev: target.revision,
    patchId,
    timestamp: now,
    preserved: true,
  };
  if (existingIdx >= 0) {
    list[existingIdx] = approval;
  } else {
    list.push(approval);
  }
  target.approvals = list;
  target.updatedAt = now;
  return nodes;
}

export function addReviewCommentOnNode(
  nodes: ChangeNode[],
  nodeId: string,
  author: string,
  body: string
): ChangeNode[] {
  const target = nodes.find((n) => n.id === nodeId);
  if (!target) throw new Error('ChangeNode introuvable.');
  const clean = body.trim();
  if (!clean) throw new Error('Commentaire vide.');
  const now = new Date().toISOString();
  const comment: ChangeReviewComment = {
    id: `rc-${hashContent(`${nodeId}-${Date.now()}-${clean}`).slice(0, 8)}`,
    author,
    rev: target.revision,
    body: clean,
    timestamp: now,
  };
  target.reviewComments = [...(target.reviewComments ?? []), comment];
  target.updatedAt = now;
  return nodes;
}

/**
 * Atomic server-side rebase: when lower nodes land into `main`, replay upper
 * nodes in memory and preserve approvals whose semantic patch-id did not change.
 */
export function rebaseStackDescendantsAfterLand(
  nodes: ChangeNode[],
  stackId: string,
  landedIds: Set<string>,
  now: string
): { rebasedCount: number; preservedApprovals: number } {
  let rebasedCount = 0;
  let preservedApprovals = 0;

  const stackNodes = topologicalSort(nodes.filter((n) => n.stackId === stackId));
  for (const n of stackNodes) {
    if (n.status === 'landed') continue;
    const hadLandedParent = n.parentIds.some((pid) => landedIds.has(pid));
    if (!hadLandedParent) continue;

    const currentPatchId = n.patchId ?? computePatchId(n.baseSource, n.headSource);
    n.patchId = currentPatchId;
    n.rebasedFromMainAt = now;
    n.updatedAt = now;

    let nodePreserved = 0;
    if (Array.isArray(n.approvals) && n.approvals.length > 0) {
      n.approvals = n.approvals.map((a) => {
        const keep = a.patchId === currentPatchId;
        if (keep) nodePreserved++;
        return { ...a, preserved: keep };
      });
    }
    preservedApprovals += nodePreserved;
    rebasedCount++;

    const res = runDeterministicChecks(n, nodes);
    n.checks = res.checks;
    n.verificationStatus = res.verificationStatus;
    n.status = n.verificationStatus === 'verified' ? 'ready' : 'stacked';
    if (nodePreserved > 0) {
      n.aiNote = `Rebasé atomiquement sur main — ${nodePreserved} approbation(s) préservée(s) (patch-id #${currentPatchId.slice(0, 7)} inchangé).`;
    }
  }

  return { rebasedCount, preservedApprovals };
}

export function landVerifiedPrefix(nodes: ChangeNode[], stackId: string, nodeId?: string): {
  landedCount: number;
  rebasedCount: number;
  preservedApprovals: number;
  nodes: ChangeNode[];
} {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const stackNodes = topologicalSort(nodes.filter((n) => n.stackId === stackId));
  const now = new Date().toISOString();

  const canLand = (n: ChangeNode): boolean => {
    if (n.status === 'landed') return true;
    if (n.verificationStatus !== 'verified') return false;
    return n.parentIds.every((pid) => {
      const p = byId.get(pid);
      return !p || p.status === 'landed' || canLand(p);
    });
  };

  let landedCount = 0;
  const landedIds = new Set<string>();
  if (nodeId) {
    const target = byId.get(nodeId);
    if (!target) throw new Error('Nœud introuvable.');
    if (!canLand(target)) {
      throw new Error('Impossible d’atterrir : ce nœud ou l’un de ses ancêtres n’est pas vérifié.');
    }
    const toLand = new Set<string>();
    const collect = (cur: ChangeNode) => {
      if (cur.status === 'landed' || toLand.has(cur.id)) return;
      toLand.add(cur.id);
      for (const pid of cur.parentIds) {
        const p = byId.get(pid);
        if (p) collect(p);
      }
    };
    collect(target);
    for (const n of stackNodes) {
      if (toLand.has(n.id)) {
        n.status = 'landed';
        n.landedAt = now;
        n.updatedAt = now;
        landedIds.add(n.id);
        landedCount++;
      }
    }
  } else {
    for (const n of stackNodes) {
      if (n.status !== 'landed' && canLand(n)) {
        n.status = 'landed';
        n.landedAt = now;
        n.updatedAt = now;
        landedIds.add(n.id);
        landedCount++;
      }
    }
  }

  const rebaseInfo =
    landedIds.size > 0
      ? rebaseStackDescendantsAfterLand(nodes, stackId, landedIds, now)
      : { rebasedCount: 0, preservedApprovals: 0 };

  return {
    landedCount,
    rebasedCount: rebaseInfo.rebasedCount,
    preservedApprovals: rebaseInfo.preservedApprovals,
    nodes,
  };
}

export function executeMergeQueueBatch(
  nodes: ChangeNode[],
  batch: MergeQueueBatch,
  options?: { simulateFailIndex?: number }
): {
  batch: MergeQueueBatch;
  mergedCount: number;
  ejectedCount: number;
  rebasedCount: number;
  preservedApprovals: number;
} {
  const now = new Date().toISOString();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const batchIdSet = new Set(batch.nodeIds);
  const ordered = topologicalSort(
    batch.nodeIds.map((id) => byId.get(id)).filter((n): n is ChangeNode => Boolean(n))
  );

  const failedIds = new Set<string>();
  const landedIds = new Set<string>();
  const results: MergeQueueNodeResult[] = [];

  ordered.forEach((node, idx) => {
    const failedAncestor = node.parentIds.find((pid) => failedIds.has(pid));
    if (failedAncestor) {
      failedIds.add(node.id);
      const anc = byId.get(failedAncestor);
      results.push({
        nodeId: node.id,
        changeId: node.changeId,
        title: node.title,
        status: 'ejected',
        detail: `Éjecté automatiquement : dépend de ${anc?.changeId ?? failedAncestor} (échec en amont).`,
      });
      return;
    }

    const simulatedFail =
      typeof options?.simulateFailIndex === 'number' && options.simulateFailIndex === idx;
    const hasConflict = (node.conflicts ?? []).some((c) => !c.resolved);
    const hasFailedCheck = node.checks.some((c) => c.status === 'failed');
    const unlandedExternalParent = node.parentIds.some((pid) => {
      if (batchIdSet.has(pid)) return false;
      const p = byId.get(pid);
      return p && p.status !== 'landed';
    });

    if (simulatedFail || hasConflict || hasFailedCheck || unlandedExternalParent) {
      failedIds.add(node.id);
      const reason = simulatedFail
        ? `Échec simulé aux tests d’intégration sur le maillon #${idx + 1}.`
        : hasConflict
        ? 'Conflit de première classe non résolu dans le commit.'
        : hasFailedCheck
        ? 'Contrôle déterministe en échec.'
        : 'Un parent hors file de fusion n’est pas encore atterri.';
      results.push({
        nodeId: node.id,
        changeId: node.changeId,
        title: node.title,
        status: 'failed',
        detail: `${reason} Retiré sans polluer main.`,
      });
      return;
    }

    // Node passed: land atomically into main
    if (node.status !== 'landed') {
      node.status = 'landed';
      node.landedAt = now;
      node.updatedAt = now;
      landedIds.add(node.id);
    }
    results.push({
      nodeId: node.id,
      changeId: node.changeId,
      title: node.title,
      status: 'passed',
      detail: 'Vérifié et fusionné atomiquement dans main.',
    });
  });

  const rebaseInfo =
    landedIds.size > 0
      ? rebaseStackDescendantsAfterLand(nodes, batch.stackId, landedIds, now)
      : { rebasedCount: 0, preservedApprovals: 0 };

  const mergedCount = results.filter((r) => r.status === 'passed').length;
  const ejectedCount = results.filter((r) => r.status === 'failed' || r.status === 'ejected').length;

  batch.results = results;
  batch.updatedAt = now;
  batch.status =
    ejectedCount === 0
      ? 'merged'
      : mergedCount === 0
      ? 'ejected'
      : 'partially_ejected';
  batch.summary =
    ejectedCount === 0
      ? `Lot fusionné atomiquement (${mergedCount}/${results.length} nœuds). Rebase serveur effectué (${rebaseInfo.rebasedCount} rebasé(s), ${rebaseInfo.preservedApprovals} approbation(s) préservée(s)).`
      : mergedCount === 0
      ? `Lot intégralement éjecté (${ejectedCount} nœud(s)) — le tronc commun main est resté intact.`
      : `${mergedCount} nœud(s) fusionné(s) atomiquement ; ${ejectedCount} nœud(s) (et leurs dépendants) éjecté(s) sans polluer main.`;

  return {
    batch,
    mergedCount,
    ejectedCount,
    rebasedCount: rebaseInfo.rebasedCount,
    preservedApprovals: rebaseInfo.preservedApprovals,
  };
}

export function createLayerNode(input: {
  stackId: string;
  stackTitle: string;
  changeId: string;
  title: string;
  intent: string;
  layer: ChangeLayer;
  author: string;
  authorKind: 'human' | 'agent';
  diagramId: string;
  diagramTitle: string;
  parentIds: string[];
  baseSource: string;
  headSource: string;
  allNodes: ChangeNode[];
}): ChangeNode {
  const now = new Date().toISOString();
  const contentHash = hashContent(input.headSource);
  const node: ChangeNode = {
    id: `cn-${contentHash}-${Math.random().toString(36).slice(2, 5)}`,
    changeId: input.changeId,
    stackId: input.stackId,
    stackTitle: input.stackTitle,
    title: input.title,
    intent: input.intent,
    layer: input.layer,
    author: input.author,
    authorKind: input.authorKind,
    diagramId: input.diagramId,
    diagramTitle: input.diagramTitle,
    parentIds: input.parentIds,
    revision: 1,
    contentHash,
    patchId: computePatchId(input.baseSource, input.headSource),
    baseSource: input.baseSource,
    headSource: input.headSource,
    approvals: [],
    reviewComments: [],
    status: 'stacked',
    quarantineState: input.authorKind === 'agent' ? 'quarantined' : 'ready_for_human',
    humanNotificationReady: input.authorKind !== 'agent',
    verificationStatus: 'pending',
    checks: [],
    revisions: [
      {
        rev: 1,
        contentHash,
        author: input.author,
        authorKind: input.authorKind,
        note: 'Création initiale du nœud',
        headSource: input.headSource,
        timestamp: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
  const checkRes = runDeterministicChecks(node, [...input.allNodes, node]);
  node.verificationStatus = checkRes.verificationStatus;
  node.checks = checkRes.checks;
  node.status = node.verificationStatus === 'verified' ? 'ready' : 'stacked';
  return node;
}
