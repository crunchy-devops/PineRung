export type DiagramType =
  | 'sequence'
  | 'class'
  | 'activity'
  | 'component'
  | 'er'
  | 'state'
  | 'mindmap';

export interface PromptDirective {
  id: string;
  target: string;
  role: 'system' | 'feature' | 'constraint' | 'test';
  text: string;
  line: number;
}

export interface GitCommit {
  sha: string;
  message: string;
  author: string;
  timestamp: string;
  parentSha: string | null;
  source: string;
}

export interface DiagramBranch {
  name: string;
  source: string;
  headSha: string;
  updatedAt: string;
  updatedBy: string;
}

export interface DiagramDoc {
  id: string;
  slug: string;
  title: string;
  description: string;
  type: DiagramType;
  tags: string[];
  defaultBranch: string;
  activeBranches: Record<string, DiagramBranch>;
  commits: GitCommit[];
  createdAt: string;
  updatedAt: string;
}

export type PRStatus = 'open' | 'changes_requested' | 'approved' | 'merged' | 'closed';

export interface PRComment {
  id: string;
  author: string;
  role: 'human' | 'ai';
  lineNumber: number | null;
  body: string;
  createdAt: string;
}

export interface PullRequest {
  id: string;
  number: number;
  diagramId: string;
  diagramTitle: string;
  title: string;
  description: string;
  author: string;
  sourceBranch: string;
  targetBranch: string;
  baseSource: string;
  headSource: string;
  status: PRStatus;
  approvals: string[];
  comments: PRComment[];
  aiSummary?: string;
  aiScore?: string;
  aiRisks?: string[];
  aiPromptSuggestions?: string[];
  createdAt: string;
  updatedAt: string;
  mergedAt?: string;
}

export interface CollaboratorPresence {
  clientId: string;
  name: string;
  color: string;
  diagramId: string;
  branch: string;
  cursorLine: number;
  lastActive: number;
}

export interface DiffLine {
  type: 'equal' | 'add' | 'remove';
  oldLine: number | null;
  newLine: number | null;
  content: string;
}

export interface DiagramSyntaxDiagnostic {
  line: number;
  severity: 'error' | 'warning';
  message: string;
}

export interface RenderResult {
  svg: string;
  width: number;
  height: number;
  type: DiagramType;
  title?: string;
  elementCount: number;
  prompts: PromptDirective[];
  diagnostics: DiagramSyntaxDiagnostic[];
}

export type ChangeLayer = 'spec' | 'schema' | 'backend' | 'frontend' | 'infra';

export type VerificationStatus = 'verified' | 'pending' | 'stale' | 'conflict';

export type ChangeNodeStatus = 'draft' | 'stacked' | 'ready' | 'landed';

export interface VerificationCheck {
  id: string;
  label: string;
  status: 'passed' | 'pending' | 'failed';
  detail: string;
}

export interface ChangeRevision {
  rev: number;
  contentHash: string;
  author: string;
  authorKind: 'human' | 'agent';
  note: string;
  headSource: string;
  timestamp: string;
}

export interface FirstClassConflict {
  id: string;
  symbol: string;
  upstreamChangeId: string;
  upstreamRev: number;
  summary: string;
  baseLine: string;
  upstreamLine: string;
  localLine: string;
  resolved: boolean;
  resolution?: 'ours' | 'theirs' | 'both';
}

export interface ChangeApproval {
  reviewer: string;
  rev: number;
  patchId: string;
  timestamp: string;
  preserved: boolean;
}

export interface ChangeReviewComment {
  id: string;
  author: string;
  rev: number;
  body: string;
  timestamp: string;
}

export interface MergeQueueNodeResult {
  nodeId: string;
  changeId: string;
  title: string;
  status: 'pending' | 'passed' | 'failed' | 'ejected';
  detail: string;
}

export interface MergeQueueBatch {
  id: string;
  stackId: string;
  stackTitle: string;
  nodeIds: string[];
  changeIds: string[];
  status: 'queued' | 'merged' | 'partially_ejected' | 'ejected';
  results: MergeQueueNodeResult[];
  summary: string;
  actor: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentIdentity {
  id: string;
  name: string;
  keyAlgorithm: 'ed25519';
  keyFingerprint: string;
  publicKeyShort: string;
  scopes: string[];
  allowedWorkspace: string;
  canApproveSelf: boolean;
  canEditTrunkRules: boolean;
  canLand: boolean;
  revoked: boolean;
  createdAt: string;
}

export interface ProofGateResult {
  id: 'plantuml_syntax' | 'prompt_specs' | 'static_analysis' | 'contract_tests';
  label: string;
  status: 'passed' | 'failed';
  detail: string;
}

export interface SignedVerificationProof {
  proofId: string;
  changeId: string;
  rev: number;
  contentHash: string;
  patchId: string;
  gates: ProofGateResult[];
  signature: string;
  verifierId: string;
  signedAt: string;
}

export interface SemanticConflict {
  id: string;
  stackId: string;
  contractKind: 'schema_field' | 'api_payload' | 'endpoint';
  severity: 'error' | 'warning';
  sourceChangeId: string;
  targetChangeId: string;
  symbol: string;
  summary: string;
  remediation: string;
}

export interface TrunkProtectionRules {
  trunkName: string;
  requireSignedProof: boolean;
  requireHumanApproval: boolean;
  blockSemanticConflicts: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface OperationLogEntry {
  opId: string;
  action:
    | 'seed'
    | 'revision'
    | 'reverify'
    | 'ai_audit'
    | 'plan_stack'
    | 'resolve_conflict'
    | 'approve'
    | 'rebase'
    | 'enqueue'
    | 'merge_queue'
    | 'verify_gates'
    | 'agent_policy'
    | 'rbac_denied'
    | 'land'
    | 'undo';
  description: string;
  actor: string;
  actorKind: 'human' | 'agent';
  timestamp: string;
  canUndo: boolean;
  snapshotBefore: ChangeNode[];
}

export interface ChangeNode {
  id: string;
  changeId: string;
  stackId: string;
  stackTitle: string;
  title: string;
  intent: string;
  layer: ChangeLayer;
  author: string;
  authorKind: 'human' | 'agent';
  diagramId: string;
  diagramTitle: string;
  parentIds: string[];
  revision: number;
  contentHash: string;
  patchId?: string;
  baseSource: string;
  headSource: string;
  lastReviewedRev?: number;
  lastReviewedSource?: string;
  approvals?: ChangeApproval[];
  reviewComments?: ChangeReviewComment[];
  quarantineState?: 'quarantined' | 'ready_for_human' | 'human_reviewed';
  humanNotificationReady?: boolean;
  signedProof?: SignedVerificationProof;
  externalStaticGate?: {
    provider: 'sonarqube';
    status: 'OK' | 'ERROR' | 'WARN';
    projectKey: string;
    taskId?: string;
    dashboardUrl?: string;
    receivedAt: string;
  };
  status: ChangeNodeStatus;
  verificationStatus: VerificationStatus;
  checks: VerificationCheck[];
  conflicts?: FirstClassConflict[];
  aiNote?: string;
  revisions: ChangeRevision[];
  createdAt: string;
  updatedAt: string;
  rebasedFromMainAt?: string;
  landedAt?: string;
}

export interface ServerStateSnapshot {
  projectName?: string;
  initializedEmpty?: boolean;
  diagrams: DiagramDoc[];
  pullRequests: PullRequest[];
  changeNodes: ChangeNode[];
  opLog?: OperationLogEntry[];
  mergeQueue?: MergeQueueBatch[];
  agentIdentities?: AgentIdentity[];
  semanticConflicts?: SemanticConflict[];
  trunkRules?: TrunkProtectionRules;
}

export type WSMessage =
  | { type: 'presence:state'; users: CollaboratorPresence[] }
  | { type: 'presence:update'; user: CollaboratorPresence }
  | { type: 'workspace:reset'; state: ServerStateSnapshot }
  | { type: 'doc:updated'; diagramId: string; branch: string; source: string; updatedBy: string; version: number; updatedAt: string }
  | { type: 'doc:created'; diagram: DiagramDoc }
  | { type: 'doc:deleted'; diagramId: string }
  | { type: 'branch:created'; diagramId: string; branch: DiagramBranch }
  | { type: 'commit:created'; diagramId: string; branch: string; commit: GitCommit; source: string }
  | { type: 'pr:updated'; pr: PullRequest }
  | { type: 'pr:merged'; pr: PullRequest; diagram: DiagramDoc }
  | {
      type: 'graph:updated';
      changeNodes: ChangeNode[];
      opLog?: OperationLogEntry[];
      mergeQueue?: MergeQueueBatch[];
      agentIdentities?: AgentIdentity[];
      semanticConflicts?: SemanticConflict[];
      trunkRules?: TrunkProtectionRules;
    }
  | { type: 'cursor:moved'; clientId: string; diagramId: string; branch: string; cursorLine: number; name: string; color: string };

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  gitIdentity: string;
  totpEnabled: boolean;
  lastLoginAt: string;
}

export interface GitIdentityStatus {
  authorName: string;
  authorEmail: string;
  formatted: string;
  gitRepoDetected: boolean;
  gitConfigSynced: boolean;
  appliedAt: string;
}


