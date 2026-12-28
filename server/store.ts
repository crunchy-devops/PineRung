import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  AgentIdentity,
  ChangeLayer,
  ChangeNode,
  DiagramDoc,
  DiagramType,
  GitCommit,
  MergeQueueBatch,
  OperationLogEntry,
  PRComment,
  PRStatus,
  PullRequest,
  SemanticConflict,
  ServerStateSnapshot,
  TrunkProtectionRules,
} from '../src/shared/types.ts';
import {
  buildDefaultTrunkRules,
  buildSeedAgentIdentities,
  detectStackSemanticConflicts,
  evaluateAndSignNodeGates,
  isAgentActor,
} from './agentTrust.ts';
import {
  addReviewCommentOnNode,
  addRevisionToNode,
  approveChangeNode,
  buildSeedChangeNodes,
  buildSeedConflictForUi03,
  computePatchId,
  createLayerNode,
  executeMergeQueueBatch,
  landVerifiedPrefix,
  resolveConflictOnNode,
  topologicalSort,
  verifyStackTopologically,
} from './changeGraph.ts';

function cloneNodes(nodes: ChangeNode[]): ChangeNode[] {
  return JSON.parse(JSON.stringify(nodes)) as ChangeNode[];
}

function buildSeedOpLog(nodes: ChangeNode[]): OperationLogEntry[] {
  return [
    {
      opId: 'op-seed0001',
      action: 'seed',
      description: 'Initialisation du workspace colocalisé (.jj / .git) et de la stack quotas.',
      actor: 'PineRung Engine',
      actorKind: 'agent',
      timestamp: new Date().toISOString(),
      canUndo: false,
      snapshotBefore: cloneNodes(nodes),
    },
  ];
}

const DATA_DIR = path.resolve(process.cwd(), '.pinerung-data');
const DATA_FILE = path.join(DATA_DIR, 'store.json');

export function makeSha(seed: string): string {
  return crypto
    .createHash('sha1')
    .update(`${seed}-${Date.now()}-${Math.random()}`)
    .digest('hex')
    .slice(0, 12);
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'diagram'
  );
}

function buildInitialState(): ServerStateSnapshot {
  const now = Date.now();
  const iso = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();

  const authBase = `@startuml
title PineRung Prompt-to-PR Workflow
autonumber
' @prompt[system] Orchestrator: Coordinate UML diff checks and prompt extraction before PR merge.
' @prompt[feature] Prompt Engine: Parse @prompt annotations and attach specs to the PR description.

actor Engineer
participant "PineRung Studio" as Studio
participant "Go Git Server" as Git
participant "Prompt Reviewer" as AI
database "PostgreSQL" as DB

Engineer -> Studio : Edit PlantUML & @prompt specs
Studio -> Git : Push commit to branch
activate Git
Git -> DB : Store commit SHA & metadata
DB --> Git : Ack
deactivate Git

alt Open Pull Request
  Engineer -> Studio : Request vibe-coding review
  Studio -> Git : Create Pull Request
  Git -> AI : Analyze UML diff + prompts
  AI --> Git : Risk report & refinements
  Git --> Studio : Broadcast PR event (WS)
else Live Drafting
  Studio -> Studio : Sync cursor line via WebSocket
end

note over Engineer, DB : Merging updates the canonical prompt registry on main.
@enduml`;

  const authFeat = `@startuml
title PineRung Prompt-to-PR Workflow
autonumber
' @prompt[system] Orchestrator: Coordinate UML diff checks, policy validation, and prompt extraction before PR merge.
' @prompt[feature] Prompt Engine: Parse @prompt annotations and compile structured JSON task specs for vibe-coding.
' @prompt[constraint] Security: Require at least one peer approval and zero syntax errors before enabling merge.
' @prompt[test] Verification: Verify idempotent retry when WebSocket reconnects mid-review.

actor Engineer
participant "PineRung Studio" as Studio
participant "Go Git Server" as Git
participant "Policy Gate" as Gate
participant "Prompt Reviewer" as AI
database "PostgreSQL" as DB

Engineer -> Studio : Edit PlantUML & @prompt specs
Studio -> Git : Push commit to branch
activate Git
Git -> Gate : Validate syntax & approval rules
Gate --> Git : Checks passed
Git -> DB : Store commit SHA & metadata
DB --> Git : Ack
deactivate Git

alt Open Pull Request
  Engineer -> Studio : Request vibe-coding review
  Studio -> Git : Create Pull Request
  Git -> AI : Analyze UML diff + prompts
  AI --> Git : Risk report & refinements
  Git --> Studio : Broadcast PR event (WS)
else Live Drafting
  Studio -> Studio : Sync cursor line via WebSocket
end

note over Engineer, DB : Every approved UML change updates the canonical prompt pack.
@enduml`;

  const archBase = `@startuml
title PineRung Docker Stack
' @prompt[system] Compose: Wire Vite frontend, Go backend, and PostgreSQL on a private bridge network.
' @prompt[constraint] Networking: Expose only port 3000/8080 publicly; keep Postgres internal.

package "Frontend Container" {
  component "Vite React Studio" as Web
}

package "Backend Container" {
  component "Go API & WS Hub" as API
  component "Git PR Engine" as Git
}

package "Data Layer" {
  database "PostgreSQL 16" as PG
}

cloud "Gemini API" as Gemini

Web <--> API : REST + WebSocket
API --> Git : Branch & diff ops
API --> PG : Metadata & PRs
API ..> Gemini : Server-side AI review
@enduml`;

  const archFeat = `@startuml
title PineRung Docker Stack
' @prompt[system] Compose: Wire Vite frontend, Go backend, Redis presence cache, and PostgreSQL on a private bridge network.
' @prompt[constraint] Networking: Expose only reverse proxy ports publicly; isolate Postgres and Redis.
' @prompt[feature] Scaling: Use Redis pub/sub to fan out WebSocket cursor updates across Go API replicas.

package "Frontend Container" {
  component "Vite React Studio" as Web
}

package "Backend Container" {
  component "Go API & WS Hub" as API
  component "Git PR Engine" as Git
}

package "Data Layer" {
  database "PostgreSQL 16" as PG
  queue "Redis Pub/Sub" as Redis
}

cloud "Gemini API" as Gemini

Web <--> API : REST + WebSocket
API --> Git : Branch & diff ops
API --> PG : Metadata & PRs
API <--> Redis : Multi-node WS sync
API ..> Gemini : Server-side AI review
@enduml`;

  const erSource = `@startuml
title PineRung Metadata Schema
' @prompt[constraint] Database: Use UUID primary keys and index pull_requests(diagram_id, status).
' @prompt[feature] Migrations: Keep SQL schema idempotent for container boot initialization.

entity diagrams {
  * id : uuid
  --
  slug : varchar(120)
  title : varchar(200)
  diagram_type : varchar(32)
  default_branch : varchar(64)
  updated_at : timestamptz
}

entity commits {
  * sha : char(40)
  --
  diagram_id : uuid
  branch_name : varchar(80)
  author_name : varchar(100)
  message : text
  source_uml : text
}

entity pull_requests {
  * id : uuid
  --
  diagram_id : uuid
  pr_number : integer
  source_branch : varchar(80)
  target_branch : varchar(80)
  status : varchar(24)
}

entity prompts {
  * id : uuid
  --
  diagram_id : uuid
  role : varchar(24)
  target_node : varchar(120)
  instruction : text
}

diagrams ||--o{ commits : records
diagrams ||--o{ pull_requests : tracks
diagrams ||--o{ prompts : contains
@enduml`;

  const classSource = `@startuml
title PineRung Core Domain Model
' @prompt[system] Go Types: Generate structs with json tags and validation helpers matching these definitions.

interface GitRepository <<service>> {
  +commit(branch: string, uml: string): GitCommit
  +diff(base: string, head: string): DiffLine[]
  +merge(prId: UUID): MergeResult
}

class Diagram {
  +id: UUID
  +title: string
  +type: DiagramType
  +defaultBranch: string
  +extractPrompts(): PromptDirective[]
}

class PullRequest {
  +number: int
  +sourceBranch: string
  +targetBranch: string
  +status: PRStatus
  +approvals: string[]
  +addComment(body: string): void
}

GitRepository ..> Diagram : versions
Diagram "1" o-- "many" PullRequest : governs
@enduml`;

  const d1Sha1 = 'a19f4c2b8e01';
  const d1Sha2 = 'd84b2e71c5a9';
  const d2Sha1 = '7c3e91a04f12';
  const d2Sha2 = 'f2a8146bc903';
  const d3Sha1 = '5b0d2c88e71a';
  const d4Sha1 = '9e41a77f0c32';

  const diagrams: DiagramDoc[] = [
    {
      id: 'diag-prompt-pr-flow',
      slug: 'prompt-to-pr-workflow',
      title: 'Prompt-to-PR Workflow',
      description: 'End-to-end sequence showing how UML edits trigger git commits, AI diff review, and merge gates.',
      type: 'sequence',
      tags: ['workflow', 'git', 'ai-prompts'],
      defaultBranch: 'main',
      activeBranches: {
        main: {
          name: 'main',
          source: authBase,
          headSha: d1Sha1,
          updatedAt: iso(185),
          updatedBy: 'Elena Vance',
        },
        'feat/policy-gate': {
          name: 'feat/policy-gate',
          source: authFeat,
          headSha: d1Sha2,
          updatedAt: iso(34),
          updatedBy: 'Marcus Chen',
        },
      },
      commits: [
        {
          sha: d1Sha1,
          message: 'Initial prompt-to-PR sequence diagram',
          author: 'Elena Vance',
          timestamp: iso(185),
          parentSha: null,
          source: authBase,
        },
        {
          sha: d1Sha2,
          message: 'Add Policy Gate validation and retry test directive',
          author: 'Marcus Chen',
          timestamp: iso(34),
          parentSha: d1Sha1,
          source: authFeat,
        },
      ],
      createdAt: iso(185),
      updatedAt: iso(34),
    },
    {
      id: 'diag-docker-stack',
      slug: 'docker-compose-architecture',
      title: 'Docker Stack Topology',
      description: 'Containerized deployment architecture for Vite frontend, Go backend, and PostgreSQL metadata.',
      type: 'component',
      tags: ['docker', 'golang', 'postgres'],
      defaultBranch: 'main',
      activeBranches: {
        main: {
          name: 'main',
          source: archBase,
          headSha: d2Sha1,
          updatedAt: iso(420),
          updatedBy: 'David Park',
        },
        'feat/redis-fanout': {
          name: 'feat/redis-fanout',
          source: archFeat,
          headSha: d2Sha2,
          updatedAt: iso(92),
          updatedBy: 'Elena Vance',
        },
      },
      commits: [
        {
          sha: d2Sha1,
          message: 'Define Docker bridge topology for PineRung',
          author: 'David Park',
          timestamp: iso(420),
          parentSha: null,
          source: archBase,
        },
        {
          sha: d2Sha2,
          message: 'Add Redis pub/sub for multi-node WebSocket presence',
          author: 'Elena Vance',
          timestamp: iso(92),
          parentSha: d2Sha1,
          source: archFeat,
        },
      ],
      createdAt: iso(420),
      updatedAt: iso(92),
    },
    {
      id: 'diag-postgres-schema',
      slug: 'postgres-metadata-schema',
      title: 'PostgreSQL Metadata Schema',
      description: 'Relational ER model for diagrams, commits, pull requests, and extracted prompt directives.',
      type: 'er',
      tags: ['database', 'postgres', 'schema'],
      defaultBranch: 'main',
      activeBranches: {
        main: {
          name: 'main',
          source: erSource,
          headSha: d3Sha1,
          updatedAt: iso(720),
          updatedBy: 'Marcus Chen',
        },
      },
      commits: [
        {
          sha: d3Sha1,
          message: 'Add core ER schema with indexing constraints',
          author: 'Marcus Chen',
          timestamp: iso(720),
          parentSha: null,
          source: erSource,
        },
      ],
      createdAt: iso(720),
      updatedAt: iso(720),
    },
    {
      id: 'diag-domain-model',
      slug: 'core-domain-model',
      title: 'Core Domain Model',
      description: 'Class contracts mapped directly to Go backend structs and REST JSON payloads.',
      type: 'class',
      tags: ['domain', 'golang', 'contracts'],
      defaultBranch: 'main',
      activeBranches: {
        main: {
          name: 'main',
          source: classSource,
          headSha: d4Sha1,
          updatedAt: iso(980),
          updatedBy: 'David Park',
        },
      },
      commits: [
        {
          sha: d4Sha1,
          message: 'Define GitRepository and PullRequest contracts',
          author: 'David Park',
          timestamp: iso(980),
          parentSha: null,
          source: classSource,
        },
      ],
      createdAt: iso(980),
      updatedAt: iso(980),
    },
    buildBpmSampleDiagram(iso(12)),
  ];

  const pullRequests: PullRequest[] = [
    {
      id: 'pr-101',
      number: 14,
      diagramId: 'diag-prompt-pr-flow',
      diagramTitle: 'Prompt-to-PR Workflow',
      title: 'Enforce Policy Gate before persisting commits',
      description:
        'Adds a synchronous syntax and approval Policy Gate step between the Go Git server and PostgreSQL, plus a security constraint prompt and reconnect test directive.',
      author: 'Marcus Chen',
      sourceBranch: 'feat/policy-gate',
      targetBranch: 'main',
      baseSource: authBase,
      headSource: authFeat,
      status: 'open',
      approvals: [],
      comments: [
        {
          id: 'cmt-1',
          author: 'Elena Vance',
          role: 'human',
          lineNumber: 6,
          body: 'Good call adding the explicit merge constraint directive. Should we also note what HTTP code Policy Gate returns on failure?',
          createdAt: iso(21),
        },
      ],
      createdAt: iso(32),
      updatedAt: iso(21),
    },
    {
      id: 'pr-102',
      number: 15,
      diagramId: 'diag-docker-stack',
      diagramTitle: 'Docker Stack Topology',
      title: 'Add Redis pub/sub for horizontal WebSocket sync',
      description:
        'Introduces a Redis container in the Data Layer so multiple Go API replicas can share live cursor positions and diagram edits.',
      author: 'Elena Vance',
      sourceBranch: 'feat/redis-fanout',
      targetBranch: 'main',
      baseSource: archBase,
      headSource: archFeat,
      status: 'approved',
      approvals: ['David Park'],
      comments: [
        {
          id: 'cmt-2',
          author: 'David Park',
          role: 'human',
          lineNumber: 17,
          body: 'Clean isolation inside the Data Layer package. Approved to merge once compose profile is updated.',
          createdAt: iso(55),
        },
      ],
      createdAt: iso(88),
      updatedAt: iso(55),
    },
  ];

  const changeNodes = buildSeedChangeNodes();
  const semanticConflicts = detectStackSemanticConflicts(changeNodes);
  for (const node of changeNodes) {
    const evalRes = evaluateAndSignNodeGates(node, semanticConflicts);
    if (evalRes.passed && evalRes.signedProof) {
      node.signedProof = evalRes.signedProof;
      node.quarantineState = (node.approvals?.length ?? 0) > 0 ? 'human_reviewed' : 'ready_for_human';
      node.humanNotificationReady = true;
    } else {
      node.quarantineState = 'quarantined';
      node.humanNotificationReady = false;
    }
  }
  return {
    diagrams,
    pullRequests,
    changeNodes,
    opLog: buildSeedOpLog(changeNodes),
    mergeQueue: [],
    agentIdentities: buildSeedAgentIdentities(),
    semanticConflicts,
    trunkRules: buildDefaultTrunkRules(),
  };
}

function buildBpmSampleDiagram(timestamp: string): DiagramDoc {
  const bpmSource = `@startuml
title Processus Validation Commande (BPM)
' @prompt[feature] BPM: Générer la matrice RACI depuis les swimlanes et vérifier l'unicité de l'approbateur (A).
' @prompt[constraint] Gouvernance: Chaque décision métier doit désigner exactement un rôle Accountable (A).

|Client|
start
:Soumettre la commande; ' @raci R=Client, I=Commercial

|Commercial|
:Vérifier la conformité client; ' @raci R=Commercial, C=Finance
:Confirmer le délai au Client; ' @raci R=Commercial, I=Client

|Finance|
if (Crédit suffisant ?) then (oui)
  :Valider le paiement; ' @raci R/A=Finance, I=Commercial
else (non)
  :Demander un acompte au Client; ' @raci R=Finance, A=Direction, I=Client
endif

|Logistique|
:Préparer le colis; ' @raci R=Logistique, I=Commercial
:Expédier et notifier le Client; ' @raci R=Logistique, I=Client

|Direction|
:Approuver et clôturer le dossier; ' @raci R/A=Direction, I=Finance

stop
@enduml`;

  const sha = 'b9c42e10f8a2';
  return {
    id: 'diag-bpm-raci-order',
    slug: 'processus-validation-commande-bpm',
    title: 'Validation Commande (BPM)',
    description: 'Diagramme BPM avec swimlanes multi-rôles prêt pour la génération automatique du tableau RACI.',
    type: 'activity',
    tags: ['bpm', 'swimlanes', 'raci'],
    defaultBranch: 'main',
    activeBranches: {
      main: {
        name: 'main',
        source: bpmSource,
        headSha: sha,
        updatedAt: timestamp,
        updatedBy: 'Elena Vance',
      },
    },
    commits: [
      {
        sha,
        message: 'Add BPM swimlane diagram with @raci annotations',
        author: 'Elena Vance',
        timestamp,
        parentSha: null,
        source: bpmSource,
      },
    ],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

class PineRungStore {
  private state: ServerStateSnapshot;
  private version = 1;

  constructor() {
    this.state = this.load();
  }

  private load(): ServerStateSnapshot {
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as ServerStateSnapshot;
        if (Array.isArray(parsed.diagrams) && Array.isArray(parsed.pullRequests)) {
          let dirty = false;
          if (!parsed.initializedEmpty) {
            if (!parsed.diagrams.some((d) => d.id === 'diag-bpm-raci-order')) {
              parsed.diagrams.unshift(buildBpmSampleDiagram(new Date().toISOString()));
              dirty = true;
            }
            if (!Array.isArray(parsed.changeNodes) || parsed.changeNodes.length === 0) {
              parsed.changeNodes = buildSeedChangeNodes();
              dirty = true;
            } else {
              const uiNode = parsed.changeNodes.find((n) => n.id === 'cn-ui-03');
              if (uiNode && !Array.isArray(uiNode.conflicts)) {
                uiNode.conflicts = [buildSeedConflictForUi03()];
                uiNode.verificationStatus = 'conflict';
                if (!uiNode.checks.some((c) => c.id === 'conflicts')) {
                  uiNode.checks.splice(2, 0, {
                    id: 'conflicts',
                    label: 'Conflits de première classe',
                    status: 'failed',
                    detail: '1 conflit embarqué (reset_at). L’empilement reste non bloquant.',
                  });
                }
                dirty = true;
              }
            }
            if (!Array.isArray(parsed.opLog) || parsed.opLog.length === 0) {
              parsed.opLog = buildSeedOpLog(parsed.changeNodes);
              dirty = true;
            }
          } else {
            if (!Array.isArray(parsed.changeNodes)) {
              parsed.changeNodes = [];
              dirty = true;
            }
            if (!Array.isArray(parsed.opLog)) {
              parsed.opLog = [];
              dirty = true;
            }
          }
          if (!Array.isArray(parsed.mergeQueue)) {
            parsed.mergeQueue = [];
            dirty = true;
          }
          // Backfill patchId, approvals, reviewComments, and interdiff anchors on existing changeNodes
          const seedNodes = buildSeedChangeNodes();
          for (const node of parsed.changeNodes) {
            const seedMatch = seedNodes.find((s) => s.id === node.id);
            if (!node.patchId) {
              node.patchId = computePatchId(node.baseSource, node.headSource);
              dirty = true;
            }
            if (!Array.isArray(node.approvals)) {
              node.approvals = seedMatch?.approvals ?? [];
              dirty = true;
            }
            if (!Array.isArray(node.reviewComments)) {
              node.reviewComments = seedMatch?.reviewComments ?? [];
              dirty = true;
            }
            if (seedMatch?.lastReviewedSource && !node.lastReviewedSource) {
              node.lastReviewedRev = seedMatch.lastReviewedRev;
              node.lastReviewedSource = seedMatch.lastReviewedSource;
              dirty = true;
            }
          }
          if (!Array.isArray(parsed.agentIdentities) || parsed.agentIdentities.length === 0) {
            parsed.agentIdentities = buildSeedAgentIdentities();
            dirty = true;
          }
          if (!parsed.trunkRules) {
            parsed.trunkRules = buildDefaultTrunkRules();
            dirty = true;
          }
          if (!Array.isArray(parsed.semanticConflicts)) {
            parsed.semanticConflicts = detectStackSemanticConflicts(parsed.changeNodes);
            dirty = true;
          }
          // Backfill quarantine state & signed proof on existing nodes
          for (const node of parsed.changeNodes) {
            if (!node.quarantineState) {
              const evalRes = evaluateAndSignNodeGates(node, parsed.semanticConflicts);
              if (evalRes.passed && evalRes.signedProof) {
                node.signedProof = evalRes.signedProof;
                node.quarantineState = (node.approvals?.length ?? 0) > 0 ? 'human_reviewed' : 'ready_for_human';
                node.humanNotificationReady = true;
              } else {
                node.quarantineState = 'quarantined';
                node.humanNotificationReady = false;
              }
              dirty = true;
            }
          }
          if (dirty) this.save(parsed);
          return parsed;
        }
      }
    } catch {
      // Fall back to fresh seed state
    }
    const seed = buildInitialState();
    this.save(seed);
    return seed;
  }

  private save(state: ServerStateSnapshot = this.state): void {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), 'utf-8');
    } catch (err) {
      console.error('Failed to persist PineRung store:', err);
    }
  }

  getSnapshot(): ServerStateSnapshot {
    return this.state;
  }

  getVersion(): number {
    return this.version;
  }

  getDiagram(id: string): DiagramDoc | undefined {
    return this.state.diagrams.find((d) => d.id === id);
  }

  createDiagram(input: {
    title: string;
    description: string;
    type: DiagramType;
    source: string;
    author: string;
    tags?: string[];
  }): DiagramDoc {
    const id = `diag-${makeSha(input.title)}`;
    const sha = makeSha(`${id}-init`);
    const now = new Date().toISOString();
    const doc: DiagramDoc = {
      id,
      slug: slugify(input.title),
      title: input.title.trim() || 'Untitled Diagram',
      description: input.description.trim() || 'Collaborative PlantUML diagram with embedded AI prompt specs.',
      type: input.type,
      tags: input.tags?.length ? input.tags : [input.type],
      defaultBranch: 'main',
      activeBranches: {
        main: {
          name: 'main',
          source: input.source,
          headSha: sha,
          updatedAt: now,
          updatedBy: input.author,
        },
      },
      commits: [
        {
          sha,
          message: `Create ${input.title}`,
          author: input.author,
          timestamp: now,
          parentSha: null,
          source: input.source,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };
    this.state.diagrams.unshift(doc);
    this.version++;
    this.save();
    return doc;
  }

  updateBranchSource(diagramId: string, branchName: string, source: string, updatedBy: string): { diagram: DiagramDoc; version: number; updatedAt: string } | null {
    const d = this.getDiagram(diagramId);
    if (!d) return null;
    const now = new Date().toISOString();
    if (!d.activeBranches[branchName]) {
      const base = d.activeBranches[d.defaultBranch];
      d.activeBranches[branchName] = {
        name: branchName,
        source,
        headSha: base?.headSha ?? makeSha(branchName),
        updatedAt: now,
        updatedBy,
      };
    } else {
      d.activeBranches[branchName].source = source;
      d.activeBranches[branchName].updatedAt = now;
      d.activeBranches[branchName].updatedBy = updatedBy;
    }
    d.updatedAt = now;

    // Keep open PR head snapshots aligned when editing their source branch
    for (const pr of this.state.pullRequests) {
      if (pr.diagramId === diagramId && pr.sourceBranch === branchName && pr.status !== 'merged' && pr.status !== 'closed') {
        pr.headSource = source;
        pr.updatedAt = now;
      }
    }

    this.version++;
    this.save();
    return { diagram: d, version: this.version, updatedAt: now };
  }

  deleteDiagram(diagramId: string): boolean {
    const idx = this.state.diagrams.findIndex((d) => d.id === diagramId);
    if (idx === -1) return false;
    this.state.diagrams.splice(idx, 1);
    this.state.pullRequests = this.state.pullRequests.filter((p) => p.diagramId !== diagramId);
    this.version++;
    this.save();
    return true;
  }

  createBranch(diagramId: string, name: string, fromBranch: string, author: string) {
    const d = this.getDiagram(diagramId);
    if (!d) return null;
    const cleanName = name.trim().replace(/\s+/g, '-').toLowerCase();
    if (!cleanName) throw new Error('Branch name is required');
    if (d.activeBranches[cleanName]) throw new Error(`Branch "${cleanName}" already exists`);
    const base = d.activeBranches[fromBranch] ?? d.activeBranches[d.defaultBranch];
    const now = new Date().toISOString();
    const branch = {
      name: cleanName,
      source: base.source,
      headSha: base.headSha,
      updatedAt: now,
      updatedBy: author,
    };
    d.activeBranches[cleanName] = branch;
    d.updatedAt = now;
    this.version++;
    this.save();
    return { diagram: d, branch };
  }

  createCommit(diagramId: string, branchName: string, message: string, author: string, source: string): { diagram: DiagramDoc; commit: GitCommit } | null {
    const d = this.getDiagram(diagramId);
    if (!d) return null;
    const branch = d.activeBranches[branchName];
    if (!branch) throw new Error(`Branch "${branchName}" not found`);
    const now = new Date().toISOString();
    const sha = makeSha(`${diagramId}-${branchName}-${message}`);
    const commit: GitCommit = {
      sha,
      message: message.trim() || 'Update PlantUML diagram',
      author,
      timestamp: now,
      parentSha: branch.headSha,
      source,
    };
    branch.source = source;
    branch.headSha = sha;
    branch.updatedAt = now;
    branch.updatedBy = author;
    d.commits.unshift(commit);
    d.updatedAt = now;

    for (const pr of this.state.pullRequests) {
      if (pr.diagramId === diagramId && pr.sourceBranch === branchName && pr.status !== 'merged' && pr.status !== 'closed') {
        pr.headSource = source;
        pr.updatedAt = now;
      }
    }

    this.version++;
    this.save();
    return { diagram: d, commit };
  }

  createPR(input: {
    diagramId: string;
    title: string;
    description: string;
    author: string;
    sourceBranch: string;
    targetBranch: string;
  }): PullRequest {
    const d = this.getDiagram(input.diagramId);
    if (!d) throw new Error('Diagram not found');
    const src = d.activeBranches[input.sourceBranch];
    const tgt = d.activeBranches[input.targetBranch];
    if (!src || !tgt) throw new Error('Source or target branch not found');

    const maxNum = this.state.pullRequests.reduce((m, p) => Math.max(m, p.number), 15);
    const now = new Date().toISOString();
    const pr: PullRequest = {
      id: `pr-${makeSha(input.title)}`,
      number: maxNum + 1,
      diagramId: d.id,
      diagramTitle: d.title,
      title: input.title.trim() || `Merge ${input.sourceBranch} into ${input.targetBranch}`,
      description: input.description.trim(),
      author: input.author,
      sourceBranch: input.sourceBranch,
      targetBranch: input.targetBranch,
      baseSource: tgt.source,
      headSource: src.source,
      status: 'open',
      approvals: [],
      comments: [],
      createdAt: now,
      updatedAt: now,
    };
    this.state.pullRequests.unshift(pr);
    this.version++;
    this.save();
    return pr;
  }

  getPR(id: string): PullRequest | undefined {
    return this.state.pullRequests.find((p) => p.id === id);
  }

  addPRComment(prId: string, comment: Omit<PRComment, 'id' | 'createdAt'>): PullRequest | null {
    const pr = this.getPR(prId);
    if (!pr) return null;
    const now = new Date().toISOString();
    pr.comments.push({
      ...comment,
      id: `cmt-${makeSha(comment.body)}`,
      createdAt: now,
    });
    pr.updatedAt = now;
    this.save();
    return pr;
  }

  updatePRStatus(prId: string, status: PRStatus, reviewer: string): PullRequest | null {
    const pr = this.getPR(prId);
    if (!pr) return null;
    const now = new Date().toISOString();
    if (status === 'approved' && !pr.approvals.includes(reviewer)) {
      pr.approvals.push(reviewer);
    }
    if (status === 'changes_requested') {
      pr.approvals = pr.approvals.filter((a) => a !== reviewer);
    }
    pr.status = status;
    pr.updatedAt = now;
    this.save();
    return pr;
  }

  savePRAIReview(prId: string, review: { summary: string; score: string; risks: string[]; promptSuggestions: string[] }): PullRequest | null {
    const pr = this.getPR(prId);
    if (!pr) return null;
    const now = new Date().toISOString();
    pr.aiSummary = review.summary;
    pr.aiScore = review.score;
    pr.aiRisks = review.risks;
    pr.aiPromptSuggestions = review.promptSuggestions;
    pr.comments.push({
      id: `cmt-ai-${makeSha(review.summary)}`,
      author: 'PineRung Reviewer',
      role: 'ai',
      lineNumber: null,
      body: `${review.summary}${review.risks.length ? `\n\nKey checks:\n${review.risks.map((r) => `- ${r}`).join('\n')}` : ''}`,
      createdAt: now,
    });
    pr.updatedAt = now;
    this.save();
    return pr;
  }

  mergePR(prId: string, author: string): { pr: PullRequest; diagram: DiagramDoc } | null {
    const pr = this.getPR(prId);
    if (!pr) return null;
    if (pr.status === 'merged') return null;
    const d = this.getDiagram(pr.diagramId);
    if (!d) return null;
    const tgt = d.activeBranches[pr.targetBranch];
    if (!tgt) return null;

    const now = new Date().toISOString();
    const sha = makeSha(`merge-${pr.number}`);
    const mergeCommit: GitCommit = {
      sha,
      message: `Merge PR #${pr.number}: ${pr.title}`,
      author,
      timestamp: now,
      parentSha: tgt.headSha,
      source: pr.headSource,
    };
    tgt.source = pr.headSource;
    tgt.headSha = sha;
    tgt.updatedAt = now;
    tgt.updatedBy = author;
    d.commits.unshift(mergeCommit);
    d.updatedAt = now;
    pr.status = 'merged';
    pr.mergedAt = now;
    pr.updatedAt = now;
    this.version++;
    this.save();
    return { pr, diagram: d };
  }

  // --- Greenfield Verified Change Graph & jj Op Log Operations ---
  getChangeNodes(): ChangeNode[] {
    return this.state.changeNodes;
  }

  getOpLog(): OperationLogEntry[] {
    if (!Array.isArray(this.state.opLog)) {
      this.state.opLog = buildSeedOpLog(this.state.changeNodes);
    }
    return this.state.opLog;
  }

  private recordOp(
    action: OperationLogEntry['action'],
    description: string,
    actor: string,
    actorKind: 'human' | 'agent',
    snapshotBefore: ChangeNode[]
  ): OperationLogEntry {
    const entry: OperationLogEntry = {
      opId: `op-${makeSha(`${action}-${Date.now()}`).slice(0, 8)}`,
      action,
      description,
      actor,
      actorKind,
      timestamp: new Date().toISOString(),
      canUndo: true,
      snapshotBefore,
    };
    const current = this.getOpLog();
    this.state.opLog = [entry, ...current].slice(0, 40);
    return entry;
  }

  addChangeRevision(
    nodeId: string,
    payload: { headSource: string; note: string; author: string; authorKind: 'human' | 'agent' }
  ): { changeNodes: ChangeNode[]; opLog: OperationLogEntry[] } {
    const target = this.state.changeNodes.find((n) => n.id === nodeId);
    const snapshotBefore = cloneNodes(this.state.changeNodes);
    addRevisionToNode(this.state.changeNodes, nodeId, payload);
    this.recordOp(
      'revision',
      `Nouvelle révision r${target?.revision ?? '?'} sur ${target?.changeId ?? nodeId} : ${payload.note}`,
      payload.author,
      payload.authorKind,
      snapshotBefore
    );
    this.version++;
    this.save();
    return { changeNodes: this.state.changeNodes, opLog: this.getOpLog() };
  }

  resolveNodeConflict(
    nodeId: string,
    conflictId: string,
    strategy: 'ours' | 'theirs' | 'both',
    actor: string
  ): { changeNodes: ChangeNode[]; opLog: OperationLogEntry[] } {
    const target = this.state.changeNodes.find((n) => n.id === nodeId);
    const conflict = target?.conflicts?.find((c) => c.id === conflictId);
    const snapshotBefore = cloneNodes(this.state.changeNodes);
    resolveConflictOnNode(this.state.changeNodes, nodeId, conflictId, strategy, actor);
    const label =
      strategy === 'ours' ? 'garder courant' : strategy === 'theirs' ? 'garder upstream' : 'fusionner les deux';
    this.recordOp(
      'resolve_conflict',
      `Conflit "${conflict?.symbol ?? conflictId}" résolu sur ${target?.changeId ?? nodeId} (${label})`,
      actor,
      'human',
      snapshotBefore
    );
    this.version++;
    this.save();
    return { changeNodes: this.state.changeNodes, opLog: this.getOpLog() };
  }

  reverifyChangeStack(
    stackId?: string,
    actor = 'PineRung Engine'
  ): { changeNodes: ChangeNode[]; opLog: OperationLogEntry[] } {
    const snapshotBefore = cloneNodes(this.state.changeNodes);
    verifyStackTopologically(this.state.changeNodes, stackId);
    this.recordOp(
      'reverify',
      `Re-vérification topologique de la stack ${stackId ?? 'complète'}.`,
      actor,
      'agent',
      snapshotBefore
    );
    this.version++;
    this.save();
    return { changeNodes: this.state.changeNodes, opLog: this.getOpLog() };
  }

  applyAIGraphVerification(
    updates: Array<{ changeId: string; status: 'verified' | 'conflict' | 'pending'; note: string }>,
    actor = 'Audit IA'
  ): { changeNodes: ChangeNode[]; opLog: OperationLogEntry[] } {
    const snapshotBefore = cloneNodes(this.state.changeNodes);
    const now = new Date().toISOString();
    for (const upd of updates) {
      const node = this.state.changeNodes.find((n) => n.changeId === upd.changeId);
      if (!node || node.status === 'landed') continue;
      node.aiNote = upd.note;
      node.updatedAt = now;
      const checkStatus = upd.status === 'verified' ? 'passed' : upd.status === 'conflict' ? 'failed' : 'pending';
      const existing = node.checks.find((c) => c.id === 'ai-coherence');
      if (existing) {
        existing.status = checkStatus;
        existing.detail = upd.note;
      } else {
        node.checks.push({
          id: 'ai-coherence',
          label: 'Cohérence Inter-Couches (IA)',
          status: checkStatus,
          detail: upd.note,
        });
      }
      const hasUnresolvedConflict = (node.conflicts ?? []).some((c) => !c.resolved);
      if (upd.status === 'conflict' || hasUnresolvedConflict) {
        node.verificationStatus = 'conflict';
        node.status = 'stacked';
      } else if (upd.status === 'verified' && !node.checks.some((c) => c.status === 'failed')) {
        node.verificationStatus = 'verified';
        node.status = 'ready';
      }
    }
    this.recordOp(
      'ai_audit',
      `Audit de cohérence inter-couches IA appliqué sur ${updates.length} nœud(s).`,
      actor,
      'agent',
      snapshotBefore
    );
    this.version++;
    this.save();
    return { changeNodes: this.state.changeNodes, opLog: this.getOpLog() };
  }

  getMergeQueue(): MergeQueueBatch[] {
    if (!Array.isArray(this.state.mergeQueue)) {
      this.state.mergeQueue = [];
    }
    return this.state.mergeQueue;
  }

  getAgentIdentities(): AgentIdentity[] {
    if (!Array.isArray(this.state.agentIdentities) || this.state.agentIdentities.length === 0) {
      this.state.agentIdentities = buildSeedAgentIdentities();
    }
    return this.state.agentIdentities;
  }

  getTrunkRules(): TrunkProtectionRules {
    if (!this.state.trunkRules) {
      this.state.trunkRules = buildDefaultTrunkRules();
    }
    return this.state.trunkRules;
  }

  getSemanticConflicts(): SemanticConflict[] {
    if (!Array.isArray(this.state.semanticConflicts)) {
      this.state.semanticConflicts = detectStackSemanticConflicts(this.state.changeNodes);
    }
    return this.state.semanticConflicts;
  }

  getTrustBundle() {
    return {
      changeNodes: this.state.changeNodes,
      opLog: this.getOpLog(),
      mergeQueue: this.getMergeQueue(),
      agentIdentities: this.getAgentIdentities(),
      semanticConflicts: this.getSemanticConflicts(),
      trunkRules: this.getTrunkRules(),
    };
  }

  checkAgentForbidden(actor: string, actorKind?: string): AgentIdentity | null {
    return isAgentActor(actor, actorKind, this.getAgentIdentities());
  }

  recordRbacDenial(actor: string, actionLabel: string) {
    this.recordOp(
      'rbac_denied',
      `Refus Zero-Trust (403) : l’agent "${actor}" a tenté "${actionLabel}".`,
      actor,
      'agent',
      cloneNodes(this.state.changeNodes)
    );
    this.version++;
    this.save();
    return this.getTrustBundle();
  }

  toggleAgentRevoked(agentId: string, humanActor: string) {
    const ag = this.getAgentIdentities().find((a) => a.id === agentId);
    if (!ag) throw new Error('Identité agent introuvable.');
    ag.revoked = !ag.revoked;
    this.recordOp(
      'agent_policy',
      `${ag.name} ${ag.revoked ? 'révoqué' : 'réactivé'} (jeton ${ag.keyAlgorithm}).`,
      humanActor,
      'human',
      cloneNodes(this.state.changeNodes)
    );
    this.version++;
    this.save();
    return this.getTrustBundle();
  }

  updateTrunkRules(
    patch: Partial<Pick<TrunkProtectionRules, 'requireSignedProof' | 'requireHumanApproval' | 'blockSemanticConflicts'>>,
    humanActor: string
  ) {
    const rules = this.getTrunkRules();
    if (typeof patch.requireSignedProof === 'boolean') rules.requireSignedProof = patch.requireSignedProof;
    if (typeof patch.requireHumanApproval === 'boolean') rules.requireHumanApproval = patch.requireHumanApproval;
    if (typeof patch.blockSemanticConflicts === 'boolean') rules.blockSemanticConflicts = patch.blockSemanticConflicts;
    rules.updatedBy = humanActor;
    rules.updatedAt = new Date().toISOString();
    this.recordOp(
      'agent_policy',
      `Règles du tronc main mises à jour (preuve signée: ${rules.requireSignedProof ? 'oui' : 'non'}, humain: ${rules.requireHumanApproval ? 'oui' : 'non'}, sémantique: ${rules.blockSemanticConflicts ? 'oui' : 'non'}).`,
      humanActor,
      'human',
      cloneNodes(this.state.changeNodes)
    );
    this.version++;
    this.save();
    return this.getTrustBundle();
  }

  scanSemanticConflicts(stackId?: string) {
    this.state.semanticConflicts = detectStackSemanticConflicts(this.state.changeNodes);
    this.version++;
    this.save();
    const relevant = stackId
      ? this.state.semanticConflicts.filter((c) => c.stackId === stackId)
      : this.state.semanticConflicts;
    return { count: relevant.length, ...this.getTrustBundle() };
  }

  runStackGatesAndSign(stackId: string, actor = 'PineRung Gatekeeper') {
    const snapshotBefore = cloneNodes(this.state.changeNodes);
    const semConflicts = detectStackSemanticConflicts(this.state.changeNodes);
    this.state.semanticConflicts = semConflicts;

    let signedCount = 0;
    let quarantinedCount = 0;
    for (const node of this.state.changeNodes) {
      if (node.stackId !== stackId || node.status === 'landed') continue;
      const evalRes = evaluateAndSignNodeGates(node, semConflicts);
      if (evalRes.passed && evalRes.signedProof) {
        node.signedProof = evalRes.signedProof;
        node.quarantineState = (node.approvals?.some((a) => a.preserved)) ? 'human_reviewed' : 'ready_for_human';
        node.humanNotificationReady = true;
        signedCount++;
      } else {
        node.signedProof = undefined;
        node.quarantineState = 'quarantined';
        node.humanNotificationReady = false;
        quarantinedCount++;
      }
      node.updatedAt = new Date().toISOString();
    }

    this.recordOp(
      'verify_gates',
      `Portes déterministes exécutées (${stackId}) : ${signedCount} preuve(s) signée(s), ${quarantinedCount} en quarantaine.`,
      actor,
      'agent',
      snapshotBefore
    );
    this.version++;
    this.save();
    return { signedCount, quarantinedCount, ...this.getTrustBundle() };
  }

  applySonarQubeWebhookResult(payload: {
    changeId: string;
    projectKey: string;
    taskId?: string;
    status: 'OK' | 'ERROR' | 'WARN';
    dashboardUrl?: string;
  }) {
    const target = this.state.changeNodes.find(
      (n) => n.changeId.toLowerCase() === payload.changeId.toLowerCase()
    );
    if (!target) return null;

    const snapshotBefore = cloneNodes(this.state.changeNodes);
    const now = new Date().toISOString();
    target.externalStaticGate = {
      provider: 'sonarqube',
      status: payload.status,
      projectKey: payload.projectKey,
      taskId: payload.taskId,
      dashboardUrl: payload.dashboardUrl,
      receivedAt: now,
    };

    const semConflicts = detectStackSemanticConflicts(this.state.changeNodes);
    this.state.semanticConflicts = semConflicts;
    const evalRes = evaluateAndSignNodeGates(target, semConflicts);

    if (evalRes.passed && evalRes.signedProof) {
      target.signedProof = evalRes.signedProof;
      target.quarantineState = target.approvals?.some((a) => a.preserved)
        ? 'human_reviewed'
        : 'ready_for_human';
      target.humanNotificationReady = true;
    } else {
      target.signedProof = undefined;
      target.quarantineState = 'quarantined';
      target.humanNotificationReady = false;
    }
    target.updatedAt = now;

    this.recordOp(
      'verify_gates',
      `Webhook SonarQube (${payload.projectKey}) : Quality Gate ${payload.status} sur ${target.changeId} (${evalRes.passed ? 'preuve signée' : 'quarantaine maintenue'}).`,
      'SonarQube Webhook',
      'agent',
      snapshotBefore
    );
    this.version++;
    this.save();
    return {
      nodeId: target.id,
      changeId: target.changeId,
      quarantineState: target.quarantineState,
      signedProofId: target.signedProof?.proofId ?? null,
      qualityGateStatus: payload.status,
      ...this.getTrustBundle(),
    };
  }

  approveNode(
    nodeId: string,
    reviewer: string
  ): { changeNodes: ChangeNode[]; opLog: OperationLogEntry[]; mergeQueue: MergeQueueBatch[] } {
    const target = this.state.changeNodes.find((n) => n.id === nodeId);
    const snapshotBefore = cloneNodes(this.state.changeNodes);
    approveChangeNode(this.state.changeNodes, nodeId, reviewer);
    this.recordOp(
      'approve',
      `Approbation enregistrée sur ${target?.changeId ?? nodeId} (@r${target?.revision ?? '?'}, patch #${(target?.patchId ?? '').slice(0, 7)})`,
      reviewer,
      'human',
      snapshotBefore
    );
    this.version++;
    this.save();
    return {
      changeNodes: this.state.changeNodes,
      opLog: this.getOpLog(),
      mergeQueue: this.getMergeQueue(),
    };
  }

  addNodeComment(
    nodeId: string,
    author: string,
    body: string
  ): { changeNodes: ChangeNode[]; opLog: OperationLogEntry[]; mergeQueue: MergeQueueBatch[] } {
    addReviewCommentOnNode(this.state.changeNodes, nodeId, author, body);
    this.version++;
    this.save();
    return {
      changeNodes: this.state.changeNodes,
      opLog: this.getOpLog(),
      mergeQueue: this.getMergeQueue(),
    };
  }

  enqueueMergeBatch(
    stackId: string,
    nodeIds?: string[],
    actor = 'Collaborator'
  ): { batch: MergeQueueBatch; changeNodes: ChangeNode[]; opLog: OperationLogEntry[]; mergeQueue: MergeQueueBatch[] } {
    const stackNodes = this.state.changeNodes.filter((n) => n.stackId === stackId);
    if (stackNodes.length === 0) throw new Error('Stack introuvable.');
    const candidates = (
      Array.isArray(nodeIds) && nodeIds.length > 0
        ? stackNodes.filter((n) => nodeIds.includes(n.id))
        : stackNodes.filter((n) => n.status !== 'landed')
    );
    if (candidates.length === 0) {
      throw new Error('Aucun nœud non atterri à ajouter dans la file de fusion.');
    }
    const ordered = topologicalSort(candidates);
    const now = new Date().toISOString();
    const batch: MergeQueueBatch = {
      id: `mq-${makeSha(`${stackId}-${Date.now()}`).slice(0, 7)}`,
      stackId,
      stackTitle: stackNodes[0].stackTitle,
      nodeIds: ordered.map((n) => n.id),
      changeIds: ordered.map((n) => n.changeId),
      status: 'queued',
      results: ordered.map((n) => ({
        nodeId: n.id,
        changeId: n.changeId,
        title: n.title,
        status: 'pending',
        detail: 'En attente de validation atomique.',
      })),
      summary: `${ordered.length} maillon(s) en file comme une unité indivisible.`,
      actor,
      createdAt: now,
      updatedAt: now,
    };
    const snapshotBefore = cloneNodes(this.state.changeNodes);
    this.state.mergeQueue = [batch, ...this.getMergeQueue()].slice(0, 20);
    this.recordOp(
      'enqueue',
      `Lot ${batch.id} ajouté en file de fusion (${batch.changeIds.join(' → ')}).`,
      actor,
      'human',
      snapshotBefore
    );
    this.version++;
    this.save();
    return {
      batch,
      changeNodes: this.state.changeNodes,
      opLog: this.getOpLog(),
      mergeQueue: this.getMergeQueue(),
    };
  }

  runMergeQueueBatch(
    batchId: string,
    simulateFailIndex?: number,
    actor = 'Merge Queue Engine'
  ): {
    batch: MergeQueueBatch;
    mergedCount: number;
    ejectedCount: number;
    rebasedCount: number;
    preservedApprovals: number;
    changeNodes: ChangeNode[];
    opLog: OperationLogEntry[];
    mergeQueue: MergeQueueBatch[];
  } {
    const batch = this.getMergeQueue().find((b) => b.id === batchId);
    if (!batch) throw new Error('Lot introuvable dans la file de fusion.');
    const snapshotBefore = cloneNodes(this.state.changeNodes);
    const outcome = executeMergeQueueBatch(this.state.changeNodes, batch, { simulateFailIndex });
    this.recordOp(
      'merge_queue',
      `File ${batch.id} exécutée : ${outcome.mergedCount} fusionné(s), ${outcome.ejectedCount} éjecté(s), ${outcome.preservedApprovals} approbation(s) préservée(s).`,
      actor,
      'agent',
      snapshotBefore
    );
    this.version++;
    this.save();
    return {
      ...outcome,
      changeNodes: this.state.changeNodes,
      opLog: this.getOpLog(),
      mergeQueue: this.getMergeQueue(),
    };
  }

  landChangePrefix(
    stackId: string,
    nodeId?: string,
    actor = 'Maintainer'
  ): {
    landedCount: number;
    rebasedCount: number;
    preservedApprovals: number;
    changeNodes: ChangeNode[];
    opLog: OperationLogEntry[];
    mergeQueue: MergeQueueBatch[];
  } {
    const snapshotBefore = cloneNodes(this.state.changeNodes);
    const res = landVerifiedPrefix(this.state.changeNodes, stackId, nodeId);
    if (res.landedCount > 0) {
      this.recordOp(
        'land',
        `${res.landedCount} nœud(s) atterri(s) · ${res.rebasedCount} rebasé(s) atomiquement · ${res.preservedApprovals} approbation(s) préservée(s).`,
        actor,
        'human',
        snapshotBefore
      );
    }
    this.version++;
    this.save();
    return {
      landedCount: res.landedCount,
      rebasedCount: res.rebasedCount,
      preservedApprovals: res.preservedApprovals,
      changeNodes: res.nodes,
      opLog: this.getOpLog(),
      mergeQueue: this.getMergeQueue(),
    };
  }

  addChangeStack(
    stackTitle: string,
    specs: Array<{
      changeKey: string;
      title: string;
      intent: string;
      layer: ChangeLayer;
      author: string;
      authorKind: 'human' | 'agent';
      parentKeys: string[];
      headSource: string;
    }>
  ): { changeNodes: ChangeNode[]; opLog: OperationLogEntry[] } {
    const snapshotBefore = cloneNodes(this.state.changeNodes);
    const stackId = `stack-${makeSha(stackTitle).slice(0, 6)}`;
    const keyToId = new Map<string, string>();
    const defaultDiag = this.state.diagrams[0];
    const created: ChangeNode[] = [];

    for (const spec of specs) {
      const parentIds = spec.parentKeys
        .map((k) => keyToId.get(k))
        .filter((id): id is string => Boolean(id));
      const matchedDiagram =
        this.state.diagrams.find((d) =>
          spec.layer === 'schema'
            ? d.type === 'er'
            : spec.layer === 'backend'
            ? d.type === 'sequence'
            : spec.layer === 'spec'
            ? d.type === 'activity'
            : d.type === 'component'
        ) ?? defaultDiag;

      const node = createLayerNode({
        stackId,
        stackTitle,
        changeId: `CHG-${spec.changeKey.toUpperCase().slice(0, 12)}`,
        title: spec.title,
        intent: spec.intent,
        layer: spec.layer,
        author: spec.author,
        authorKind: spec.authorKind,
        diagramId: matchedDiagram?.id ?? '',
        diagramTitle: matchedDiagram?.title ?? 'Diagramme',
        parentIds,
        baseSource: '@startuml\n\' Baseline avant stack\n@enduml',
        headSource: spec.headSource,
        allNodes: [...this.state.changeNodes, ...created],
      });
      keyToId.set(spec.changeKey, node.id);
      created.push(node);
    }

    this.state.changeNodes = [...created, ...this.state.changeNodes];
    this.recordOp(
      'plan_stack',
      `Stack multi-agents créée : "${stackTitle}" (${created.length} nœuds).`,
      'Planner Agent',
      'agent',
      snapshotBefore
    );
    this.version++;
    this.save();
    return { changeNodes: this.state.changeNodes, opLog: this.getOpLog() };
  }

  undoOperation(
    opId: string,
    actor = 'Collaborator'
  ): { undoneOp: OperationLogEntry; changeNodes: ChangeNode[]; opLog: OperationLogEntry[] } {
    const entry = this.getOpLog().find((o) => o.opId === opId);
    if (!entry) throw new Error('Opération introuvable dans le journal.');
    if (!entry.canUndo) throw new Error('Cette opération initiale ne peut pas être annulée.');

    const snapshotBeforeUndo = cloneNodes(this.state.changeNodes);
    this.state.changeNodes = cloneNodes(entry.snapshotBefore);
    this.recordOp(
      'undo',
      `Retour arrière vers l’état avant ${entry.opId} (${entry.description})`,
      actor,
      'human',
      snapshotBeforeUndo
    );
    this.version++;
    this.save();
    return {
      undoneOp: entry,
      changeNodes: this.state.changeNodes,
      opLog: this.getOpLog(),
    };
  }
  resetToEmptyProject(projectName: string): ServerStateSnapshot {
    const cleanName = projectName.trim().slice(0, 80) || 'Nouveau projet';
    const nextState: ServerStateSnapshot = {
      projectName: cleanName,
      initializedEmpty: true,
      diagrams: [],
      pullRequests: [],
      changeNodes: [],
      opLog: [],
      mergeQueue: [],
      agentIdentities: buildSeedAgentIdentities(),
      semanticConflicts: [],
      trunkRules: buildDefaultTrunkRules(),
    };
    this.state = nextState;
    this.version++;
    this.save();
    return this.state;
  }
}

export const store = new PineRungStore();
