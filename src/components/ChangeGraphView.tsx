import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  GitMerge,
  History,
  KeyRound,
  Layers,
  ListChecks,
  Loader2,
  Lock,
  MessageSquare,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  User,
  XCircle,
} from 'lucide-react';
import type {
  AgentIdentity,
  ChangeLayer,
  ChangeNode,
  MergeQueueBatch,
  OperationLogEntry,
  SemanticConflict,
  TrunkProtectionRules,
  VerificationStatus,
} from '../shared/types.ts';
import { computeLineDiff, diffStats } from '../shared/diff.ts';
import { renderPlantUML, type DiagramThemeKey } from '../lib/plantuml/index.ts';

interface TrustBundlePatch {
  agentIdentities?: AgentIdentity[];
  semanticConflicts?: SemanticConflict[];
  trunkRules?: TrunkProtectionRules;
}

interface ChangeGraphViewProps {
  changeNodes: ChangeNode[];
  opLog: OperationLogEntry[];
  mergeQueue: MergeQueueBatch[];
  agentIdentities: AgentIdentity[];
  semanticConflicts: SemanticConflict[];
  trunkRules: TrunkProtectionRules;
  currentUser: string;
  diagramTheme: DiagramThemeKey;
  onUpdateGraph: (
    nextNodes: ChangeNode[],
    nextOpLog?: OperationLogEntry[],
    nextMergeQueue?: MergeQueueBatch[],
    toastMsg?: string,
    trust?: TrustBundlePatch
  ) => void;
  onOpenDiagram: (diagramId: string) => void;
}

const LAYER_LABEL: Record<ChangeLayer, string> = {
  schema: 'Schema / DB',
  backend: 'Backend Go',
  frontend: 'Frontend Vite',
  spec: 'Intégration / BPM',
  infra: 'Infra / Docker',
};

const STATUS_META: Record<
  VerificationStatus,
  { label: string; textClass: string; borderClass: string }
> = {
  verified: {
    label: 'Vérifié',
    textClass: 'text-emerald-700 dark:text-emerald-400',
    borderClass: 'border-emerald-500/60',
  },
  pending: {
    label: 'En attente',
    textClass: 'text-slate-600 dark:text-slate-400',
    borderClass: 'border-slate-300 dark:border-slate-700',
  },
  stale: {
    label: 'Obsolète (upstream modifié)',
    textClass: 'text-amber-700 dark:text-amber-400',
    borderClass: 'border-amber-500/70',
  },
  conflict: {
    label: 'Conflit',
    textClass: 'text-rose-700 dark:text-rose-400',
    borderClass: 'border-rose-500/70',
  },
};

const OP_ACTION_LABEL: Record<OperationLogEntry['action'], string> = {
  seed: 'init',
  revision: 'revision @',
  reverify: 'reverify',
  ai_audit: 'audit-ia',
  plan_stack: 'plan-stack',
  resolve_conflict: 'resolve',
  approve: 'approve',
  rebase: 'rebase',
  enqueue: 'enqueue',
  merge_queue: 'merge-queue',
  verify_gates: 'verify-gates',
  agent_policy: 'policy',
  rbac_denied: '403-denied',
  land: 'land',
  undo: 'op undo',
};

const JJ_PARITY_COMMANDS = [
  { cmd: 'jj git init --colocate', note: '.jj à côté de .git (CI inchangée)' },
  { cmd: 'jj new', note: 'Nouveau commit de copie de travail @' },
  { cmd: 'jj status', note: 'Diff instantané sans git add / stash' },
  { cmd: 'jj op undo', note: 'Annuler la dernière mutation du graphe' },
];

export function ChangeGraphView({
  changeNodes,
  opLog,
  mergeQueue,
  agentIdentities,
  semanticConflicts,
  trunkRules,
  currentUser,
  diagramTheme,
  onUpdateGraph,
  onOpenDiagram,
}: ChangeGraphViewProps) {
  const stacks = useMemo(() => {
    const map = new Map<string, { id: string; title: string; nodes: ChangeNode[] }>();
    for (const n of changeNodes) {
      const existing = map.get(n.stackId);
      if (existing) {
        existing.nodes.push(n);
      } else {
        map.set(n.stackId, { id: n.stackId, title: n.stackTitle, nodes: [n] });
      }
    }
    return Array.from(map.values());
  }, [changeNodes]);

  const [activeStackId, setActiveStackId] = useState<string>(stacks[0]?.id ?? '');
  const activeStack = useMemo(
    () => stacks.find((s) => s.id === activeStackId) ?? stacks[0] ?? null,
    [stacks, activeStackId]
  );

  const [selectedNodeId, setSelectedNodeId] = useState<string>(
    activeStack?.nodes[0]?.id ?? ''
  );
  const selectedNode = useMemo(
    () =>
      activeStack?.nodes.find((n) => n.id === selectedNodeId) ??
      activeStack?.nodes[0] ??
      null,
    [activeStack, selectedNodeId]
  );

  const [canvasView, setCanvasView] = useState<'dag' | 'queue' | 'oplog' | 'trust'>('dag');
  const [inspectorTab, setInspectorTab] = useState<'diff' | 'interdiff' | 'review' | 'svg' | 'revisions'>('diff');
  const [planInput, setPlanInput] = useState('');
  const [commentInput, setCommentInput] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [auditSummary, setAuditSummary] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [rbacTestResult, setRbacTestResult] = useState<{ status: number; message: string } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const unresolvedConflictTotal = useMemo(
    () =>
      changeNodes.reduce(
        (sum, n) => sum + (n.conflicts?.filter((c) => !c.resolved).length ?? 0),
        0
      ),
    [changeNodes]
  );

  const quarantinedCount = useMemo(
    () => changeNodes.filter((n) => n.quarantineState === 'quarantined').length,
    [changeNodes]
  );

  const activeSemanticConflicts = useMemo(
    () =>
      activeStack
        ? semanticConflicts.filter((c) => c.stackId === activeStack.id)
        : semanticConflicts,
    [semanticConflicts, activeStack]
  );

  const trustAlertCount = quarantinedCount + semanticConflicts.length;

  const syncGraph = (
    data: {
      changeNodes: ChangeNode[];
      opLog?: OperationLogEntry[];
      mergeQueue?: MergeQueueBatch[];
      agentIdentities?: AgentIdentity[];
      semanticConflicts?: SemanticConflict[];
      trunkRules?: TrunkProtectionRules;
    },
    toastMsg?: string
  ) => {
    onUpdateGraph(data.changeNodes, data.opLog, data.mergeQueue, toastMsg, {
      agentIdentities: data.agentIdentities,
      semanticConflicts: data.semanticConflicts,
      trunkRules: data.trunkRules,
    });
  };

  // Inline new revision composer
  const [editingRev, setEditingRev] = useState(false);
  const [revNote, setRevNote] = useState('');
  const [revSource, setRevSource] = useState('');

  // Compute DAG levels for crisp parallel-lane layout
  const dagLayout = useMemo(() => {
    if (!activeStack) return { levels: [] as ChangeNode[][], positions: new Map<string, { x: number; y: number }>() };
    const byId = new Map(activeStack.nodes.map((n) => [n.id, n]));
    const depthCache = new Map<string, number>();

    const getDepth = (n: ChangeNode, guard = new Set<string>()): number => {
      if (depthCache.has(n.id)) return depthCache.get(n.id)!;
      if (guard.has(n.id)) return 0;
      guard.add(n.id);
      const validParents = n.parentIds.map((pid) => byId.get(pid)).filter((p): p is ChangeNode => Boolean(p));
      const d = validParents.length === 0 ? 0 : 1 + Math.max(...validParents.map((p) => getDepth(p, guard)));
      depthCache.set(n.id, d);
      return d;
    };

    const groups = new Map<number, ChangeNode[]>();
    for (const n of activeStack.nodes) {
      const d = getDepth(n);
      const list = groups.get(d) ?? [];
      list.push(n);
      groups.set(d, list);
    }

    const sortedLevels = Array.from(groups.keys()).sort((a, b) => a - b).map((k) => groups.get(k)!);
    const positions = new Map<string, { x: number; y: number }>();
    sortedLevels.forEach((levelNodes, lvlIdx) => {
      levelNodes.forEach((n, idx) => {
        positions.set(n.id, { x: lvlIdx, y: idx });
      });
    });

    return { levels: sortedLevels, positions };
  }, [activeStack]);

  const diffLines = useMemo(
    () => (selectedNode ? computeLineDiff(selectedNode.baseSource, selectedNode.headSource) : []),
    [selectedNode]
  );
  const stats = useMemo(() => diffStats(diffLines), [diffLines]);
  const interdiffLines = useMemo(() => {
    if (!selectedNode || !selectedNode.lastReviewedSource) return [];
    return computeLineDiff(selectedNode.lastReviewedSource, selectedNode.headSource);
  }, [selectedNode]);
  const interdiffStats = useMemo(() => diffStats(interdiffLines), [interdiffLines]);
  const previewSvg = useMemo(
    () => (selectedNode && inspectorTab === 'svg' ? renderPlantUML(selectedNode.headSource, diagramTheme) : null),
    [selectedNode, inspectorTab, diagramTheme]
  );

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setErrorMsg(null);
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de l’opération.');
    } finally {
      setBusy(null);
    }
  };

  const handlePlanStack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planInput.trim()) return;
    await runAction('plan', async () => {
      const res = await fetch('/api/ai/plan-stack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ featureGoal: planInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Échec de planification de la stack.');
      syncGraph(data, `Stack générée : ${data.stackTitle}`);
      const firstNew = (data.changeNodes as ChangeNode[])[0];
      if (firstNew) {
        setActiveStackId(firstNew.stackId);
        setSelectedNodeId(firstNew.id);
      }
      setPlanInput('');
      setAuditSummary(null);
    });
  };

  const handleReverify = async () => {
    if (!activeStack) return;
    await runAction('reverify', async () => {
      const res = await fetch(`/api/graph/stacks/${activeStack.id}/reverify`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Échec de re-vérification.');
      syncGraph(data, 'Stack re-vérifiée topologiquement.');
    });
  };

  const handleAIVerify = async () => {
    if (!activeStack) return;
    await runAction('ai-verify', async () => {
      const res = await fetch(`/api/ai/verify-graph/${activeStack.id}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Échec de l’audit IA.');
      setAuditSummary(data.summary);
      syncGraph(data, 'Audit de cohérence inter-couches terminé.');
    });
  };

  const handleLand = async (nodeId?: string) => {
    if (!activeStack) return;
    await runAction('land', async () => {
      const res = await fetch(`/api/graph/stacks/${activeStack.id}/land`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodeId, actor: currentUser }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Impossible d’atterrir cette stack.');
      syncGraph(
        data,
        data.landedCount > 0
          ? `${data.landedCount} atterri(s) · ${data.rebasedCount ?? 0} rebasé(s) · ${data.preservedApprovals ?? 0} approbation(s) préservée(s).`
          : 'Aucun nouveau nœud vérifié prêt à atterrir.'
      );
    });
  };

  const handleApproveNode = async (nodeId: string) => {
    await runAction(`approve-${nodeId}`, async () => {
      const res = await fetch(`/api/graph/nodes/${nodeId}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reviewer: currentUser }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Échec de l’approbation.');
      syncGraph(
        data,
        'Approbation ancrée au Change ID (préservée après rebase si patch-id inchangé).'
      );
    });
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedNode || !commentInput.trim()) return;
    await runAction('comment', async () => {
      const res = await fetch(`/api/graph/nodes/${selectedNode.id}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ author: currentUser, body: commentInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Impossible d’ajouter le commentaire.');
      setCommentInput('');
      syncGraph(data, 'Commentaire ancré au Change ID.');
    });
  };

  const handleEnqueueStack = async () => {
    if (!activeStack) return;
    await runAction('enqueue', async () => {
      const res = await fetch(`/api/graph/stacks/${activeStack.id}/enqueue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor: currentUser }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Impossible d’ajouter la stack à la file.');
      setCanvasView('queue');
      syncGraph(data, `Lot ${data.batch.id} ajouté à la Merge Queue.`);
    });
  };

  const handleRunQueueBatch = async (batchId: string, simulateFailIndex?: number) => {
    await runAction(`run-${batchId}`, async () => {
      const res = await fetch(`/api/graph/queue/${batchId}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ simulateFailIndex, actor: currentUser }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erreur lors de l’exécution de la file.');
      syncGraph(data, data.batch.summary);
    });
  };

  const handleResolveConflict = async (
    nodeId: string,
    conflictId: string,
    strategy: 'ours' | 'theirs' | 'both'
  ) => {
    await runAction(`resolve-${conflictId}`, async () => {
      const res = await fetch(`/api/graph/nodes/${nodeId}/conflicts/${conflictId}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strategy, actor: currentUser }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Impossible de résoudre le conflit.');
      syncGraph(data, 'Conflit résolu et enregistré en révision @.');
    });
  };

  const handleUndoOp = async (opId: string) => {
    await runAction(`undo-${opId}`, async () => {
      const res = await fetch(`/api/graph/ops/${opId}/undo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor: currentUser }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Retour arrière impossible.');
      syncGraph(data, `Retour arrière effectué avant ${opId}.`);
    });
  };

  const handleVerifyGates = async () => {
    if (!activeStack) return;
    await runAction('verify-gates', async () => {
      const res = await fetch(`/api/graph/stacks/${activeStack.id}/verify-gates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor: currentUser }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Échec de vérification des portes.');
      const signedCount = typeof data.signedCount === 'number' ? data.signedCount : 0;
      const qCount = typeof data.quarantinedCount === 'number' ? data.quarantinedCount : 0;
      syncGraph(
        data,
        `${signedCount} preuve(s) signée(s) · ${qCount} maillon(s) en quarantaine.`
      );
    });
  };

  const handleSemanticCheck = async () => {
    if (!activeStack) return;
    await runAction('semantic-check', async () => {
      const res = await fetch(`/api/graph/stacks/${activeStack.id}/semantic-check`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Échec de l’analyse sémantique.');
      const found = Array.isArray(data.semanticConflicts) ? data.semanticConflicts.length : 0;
      syncGraph(data, `Analyse de contrats terminée : ${found} conflit(s) sémantique(s).`);
    });
  };

  const handleToggleAgent = async (agentId: string) => {
    await runAction(`agent-${agentId}`, async () => {
      const res = await fetch(`/api/graph/agents/${agentId}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor: currentUser, actorKind: 'human' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Impossible de modifier l’agent.');
      syncGraph(data, 'Statut du jeton agent mis à jour.');
    });
  };

  const handleUpdateTrunkRule = async (
    patch: Partial<Pick<TrunkProtectionRules, 'requireSignedProof' | 'requireHumanApproval' | 'blockSemanticConflicts'>>
  ) => {
    await runAction('trunk-rules', async () => {
      const res = await fetch('/api/graph/trunk-rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...patch, actor: currentUser, actorKind: 'human' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Impossible de mettre à jour les règles du tronc.');
      syncGraph(data, 'Règles de protection du tronc main mises à jour.');
    });
  };

  const handleTestAgentBlock = async () => {
    const targetId = selectedNode?.id ?? 'cn-schema-01';
    setRbacTestResult(null);
    await runAction('test-403', async () => {
      const res = await fetch(`/api/graph/nodes/${targetId}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reviewer: 'Agent-Schema', reviewerKind: 'agent' }),
      });
      const data = await res.json();
      setRbacTestResult({
        status: res.status,
        message: data.error || 'Action autorisée de manière inattendue.',
      });
      const refreshed = await fetch('/api/graph');
      if (refreshed.ok) {
        const snap = await refreshed.json();
        syncGraph(snap);
      }
    });
  };

  const handleCopyCmd = (cmd: string) => {
    void navigator.clipboard?.writeText(cmd);
    setCopiedCmd(cmd);
    window.setTimeout(() => setCopiedCmd((cur) => (cur === cmd ? null : cur)), 1800);
  };

  const openRevEditor = () => {
    if (!selectedNode) return;
    setRevSource(selectedNode.headSource);
    setRevNote('');
    setEditingRev(true);
  };

  const submitRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedNode) return;
    await runAction('rev', async () => {
      const res = await fetch(`/api/graph/nodes/${selectedNode.id}/revision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          headSource: revSource,
          note: revNote.trim() || `Révision r${selectedNode.revision + 1}`,
          author: currentUser,
          authorKind: 'human',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Impossible de publier la révision.');
      setEditingRev(false);
      syncGraph(
        data,
        `Révision @ r${selectedNode.revision + 1} enregistrée — descendants mis à jour.`
      );
    });
  };

  const renderStatusIcon = (node: ChangeNode) => {
    if (node.status === 'landed') return <GitMerge className="w-3.5 h-3.5 text-pine-600 dark:text-pine-400" />;
    if (node.verificationStatus === 'verified') return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />;
    if (node.verificationStatus === 'stale') return <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />;
    if (node.verificationStatus === 'conflict') return <XCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />;
    return <Clock className="w-3.5 h-3.5 text-slate-500" />;
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-slate-50 dark:bg-[#0d1113] overflow-hidden">
      {/* Top Planner Strip */}
      <div className="shrink-0 bg-white dark:bg-[#111618] border-b border-slate-200 dark:border-slate-800 px-5 py-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Layers className="w-4 h-4 text-pine-600 dark:text-pine-400 shrink-0" />
            <h1 className="text-sm font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
              Graphe de changements vérifiés
            </h1>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 hidden sm:inline">|</span>
            <select
              aria-label="Stack active"
              value={activeStack?.id ?? ''}
              onChange={(e) => {
                setActiveStackId(e.target.value);
                setAuditSummary(null);
              }}
              className="text-xs font-medium bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md px-2.5 py-1 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-pine-600/30 max-w-[300px]"
            >
              {stacks.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} ({s.nodes.length} nœuds)
                </option>
              ))}
            </select>
          </div>

          {activeStack && (
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={busy !== null}
                onClick={handleReverify}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy === 'reverify' ? 'animate-spin' : ''}`} />
                <span>Re-vérifier</span>
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={handleAIVerify}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-pine-800 dark:text-pine-200 bg-pine-50 dark:bg-pine-900/40 border border-pine-200 dark:border-pine-800 rounded-md hover:bg-pine-100 dark:hover:bg-pine-900/60 transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                {busy === 'ai-verify' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                <span>Audit cohérence IA</span>
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => handleLand()}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <GitMerge className="w-3.5 h-3.5" />
                <span>Atterrir préfixe vérifié</span>
              </button>
            </div>
          )}
        </div>

        {/* AI Multi-Agent Stack Planner */}
        <form onSubmit={handlePlanStack} className="flex items-center gap-2">
          <Sparkles className="w-3.5 h-3.5 text-pine-600 dark:text-pine-400 shrink-0" />
          <input
            type="text"
            value={planInput}
            onChange={(e) => setPlanInput(e.target.value)}
            placeholder="Planifier une stack multi-agents (ex: Ajouter la journalisation d'audit RBAC sur Schema + API Go + UI Vite)..."
            className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
          />
          <button
            type="submit"
            disabled={busy !== null || !planInput.trim()}
            className="px-3 py-1.5 text-xs font-semibold text-pine-800 dark:text-pine-200 border border-pine-300 dark:border-pine-800 bg-pine-50/70 dark:bg-pine-900/30 hover:bg-pine-100 rounded-md disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {busy === 'plan' ? 'Planification...' : 'Générer Stack IA'}
          </button>
        </form>

        {errorMsg && (
          <div className="px-3 py-1.5 text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-md">
            {errorMsg}
          </div>
        )}
        {auditSummary && (
          <div className="px-3 py-1.5 text-xs text-pine-900 dark:text-pine-200 bg-pine-50/80 dark:bg-pine-950/40 border border-pine-200 dark:border-pine-800 rounded-md">
            {auditSummary}
          </div>
        )}
      </div>

        {/* Main Split: DAG Canvas / Op Log + Node Inspector */}
      <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-12 overflow-hidden">
        {/* DAG Graph Columns or Operation Log */}
        <div className="xl:col-span-7 min-h-0 overflow-auto p-6 border-b xl:border-b-0 xl:border-r border-slate-200 dark:border-slate-800 space-y-5">
          {/* Colocated Workspace Bar & View Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md shrink-0">
              <button
                type="button"
                onClick={() => setCanvasView('dag')}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  canvasView === 'dag'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Graphe DAG</span>
              </button>
              <button
                type="button"
                onClick={() => setCanvasView('queue')}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  canvasView === 'queue'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <ListChecks className="w-3.5 h-3.5" />
                <span className="tabular-nums">Merge Queue ({mergeQueue.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setCanvasView('oplog')}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  canvasView === 'oplog'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span className="tabular-nums">Op Log ({opLog.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setCanvasView('trust')}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  canvasView === 'trust'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <ShieldAlert className={`w-3.5 h-3.5 ${trustAlertCount > 0 ? 'text-amber-600 dark:text-amber-400' : ''}`} />
                <span className="tabular-nums">
                  Agents &amp; Sécurité{trustAlertCount > 0 ? ` (${trustAlertCount})` : ''}
                </span>
              </button>
            </div>

            <div className="text-[11.5px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-slate-700 dark:text-slate-300">.jj / .git</span>
              <span aria-hidden="true">·</span>
              <span>Change ID stable</span>
              <span aria-hidden="true">·</span>
              <span className={`font-mono tabular-nums ${unresolvedConflictTotal > 0 ? 'text-rose-700 dark:text-rose-400 font-semibold' : 'text-emerald-700 dark:text-emerald-400'}`}>
                {unresolvedConflictTotal} conflit(s) embarqué(s)
              </span>
            </div>
          </div>

          {canvasView === 'queue' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
                  Une stack ou un sous-ensemble entre dans la file comme une unité indivisible. Si un maillon échoue aux tests, lui et ses dépendants sont éjectés proprement sans polluer <code className="font-mono">main</code>.
                </p>
                {activeStack && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={handleEnqueueStack}
                    className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    <ListChecks className="w-3.5 h-3.5" />
                    <span>Enfiler la stack active</span>
                  </button>
                )}
              </div>

              {mergeQueue.length === 0 ? (
                <div className="border border-dashed border-slate-300 dark:border-slate-700 rounded-lg p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Aucun lot dans la file de fusion. Cliquez sur « Enfiler la stack active » pour regrouper les maillons non atterris.
                </div>
              ) : (
                <div className="space-y-3">
                  {mergeQueue.map((batch) => (
                    <div
                      key={batch.id}
                      className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#141a1d] p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-mono flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">{batch.id}</span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="font-sans font-medium text-slate-700 dark:text-slate-300">{batch.stackTitle}</span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span
                            className={`font-semibold ${
                              batch.status === 'merged'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : batch.status === 'partially_ejected'
                                ? 'text-amber-700 dark:text-amber-400'
                                : batch.status === 'ejected'
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {batch.status === 'merged'
                              ? 'Fusionné'
                              : batch.status === 'partially_ejected'
                              ? 'Éjection partielle'
                              : batch.status === 'ejected'
                              ? 'Éjecté'
                              : 'En attente'}
                          </span>
                        </div>

                        {batch.status === 'queued' && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() => handleRunQueueBatch(batch.id)}
                              className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded disabled:opacity-50 whitespace-nowrap"
                            >
                              <Play className="w-3 h-3" />
                              <span>Exécuter</span>
                            </button>
                            {batch.changeIds.length >= 2 && (
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() => handleRunQueueBatch(batch.id, Math.min(2, batch.changeIds.length - 1))}
                                className="px-2.5 py-1 text-xs font-medium text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 rounded hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
                              >
                                Simuler échec maillon #{Math.min(3, batch.changeIds.length)}
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="text-xs text-slate-600 dark:text-slate-300">{batch.summary}</div>

                      <div className="border border-slate-200 dark:border-slate-800 rounded-md divide-y divide-slate-100 dark:divide-slate-800">
                        {batch.results.map((r, i) => (
                          <div key={r.nodeId} className="px-3 py-2 flex items-start justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <div className="font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                                #{i + 1} · {r.changeId} · <span className="font-sans font-medium">{r.title}</span>
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{r.detail}</div>
                            </div>
                            <span
                              className={`shrink-0 font-mono text-[10.5px] font-semibold ${
                                r.status === 'passed'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : r.status === 'failed'
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : r.status === 'ejected'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-slate-500'
                              }`}
                            >
                              {r.status === 'passed'
                                ? 'MERGED'
                                : r.status === 'failed'
                                ? 'FAIL'
                                : r.status === 'ejected'
                                ? 'EJECTED'
                                : 'QUEUED'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : canvasView === 'oplog' ? (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Chaque mutation agent ou humaine capture un instantané complet du graphe avant exécution. Annulez n’importe quelle opération en un clic (<code className="font-mono">jj op undo</code>) sans casser l’historique Git.
              </p>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-[#141a1d]">
                {opLog.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">Aucune opération enregistrée.</div>
                ) : (
                  opLog.map((op) => (
                    <div key={op.opId} className="px-4 py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">{op.opId}</span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-pine-700 dark:text-pine-400 font-medium">{OP_ACTION_LABEL[op.action]}</span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 font-sans">
                            {op.actorKind === 'agent' ? (
                              <Bot className="w-3 h-3 text-pine-600 dark:text-pine-400" />
                            ) : (
                              <User className="w-3 h-3 text-slate-400" />
                            )}
                            <span>{op.actor}</span>
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-slate-400 tabular-nums">
                            {new Date(op.timestamp).toLocaleTimeString('fr-FR', {
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                            })}
                          </span>
                        </div>
                        <div className="text-xs text-slate-700 dark:text-slate-300 leading-snug">
                          {op.description}
                        </div>
                      </div>

                      {op.canUndo && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => handleUndoOp(op.opId)}
                          className="shrink-0 flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:border-amber-500 hover:text-amber-700 dark:hover:text-amber-300 transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Annuler</span>
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : canvasView === 'trust' ? (
            <div className="space-y-6">
              {/* Section 1: Trunk Protection Rules & Live RBAC 403 Test */}
              <section className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#141a1d] p-4 space-y-3.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <Lock className="w-4 h-4 text-pine-600 dark:text-pine-400 shrink-0" />
                      <span>Protection du tronc <code className="font-mono">{trunkRules.trunkName}</code></span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Les agents IA sont non fiables par défaut : aucune auto-approbation, aucune écriture sur les règles ni atterrissage direct.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={handleTestAgentBlock}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 rounded-md hover:bg-rose-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <ShieldOff className="w-3.5 h-3.5" />
                    <span>Tester blocage agent (403)</span>
                  </button>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                  {(
                    [
                      {
                        key: 'requireSignedProof',
                        label: 'Preuve signée HMAC obligatoire avant revue humaine',
                        value: trunkRules.requireSignedProof,
                      },
                      {
                        key: 'requireHumanApproval',
                        label: 'Approbation humaine obligatoire pour fusionner',
                        value: trunkRules.requireHumanApproval,
                      },
                      {
                        key: 'blockSemanticConflicts',
                        label: 'Bloquer les conflits sémantiques inter-couches',
                        value: trunkRules.blockSemanticConflicts,
                      },
                    ] as const
                  ).map((rule) => (
                    <label
                      key={rule.key}
                      className="flex items-center justify-between gap-3 py-2.5 text-xs cursor-pointer"
                    >
                      <span className="text-slate-800 dark:text-slate-200 font-medium">{rule.label}</span>
                      <input
                        type="checkbox"
                        checked={rule.value}
                        disabled={busy !== null}
                        onChange={(e) => void handleUpdateTrunkRule({ [rule.key]: e.target.checked })}
                        className="h-4 w-4 accent-pine-600 rounded border-slate-300 dark:border-slate-600 cursor-pointer"
                      />
                    </label>
                  ))}
                </div>

                {rbacTestResult && (
                  <div
                    className={`px-3 py-2 text-xs rounded-md border font-mono ${
                      rbacTestResult.status === 403
                        ? 'text-emerald-900 dark:text-emerald-200 bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800'
                        : 'text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800'
                    }`}
                  >
                    HTTP {rbacTestResult.status} · {rbacTestResult.message}
                  </div>
                )}
              </section>

              {/* Section 2: Cryptographic Agent Identities (Ed25519) */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <KeyRound className="w-4 h-4 text-pine-600 dark:text-pine-400 shrink-0" />
                    <span>Identités cryptographiques des agents (Ed25519)</span>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500">
                    {agentIdentities.filter((a) => !a.revoked).length}/{agentIdentities.length} actifs
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {agentIdentities.map((agent) => (
                    <div
                      key={agent.id}
                      className={`border rounded-lg bg-white dark:bg-[#141a1d] p-3.5 space-y-2 ${
                        agent.revoked
                          ? 'border-rose-300 dark:border-rose-900/70 opacity-80'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                            <Bot className="w-3.5 h-3.5 text-pine-600 dark:text-pine-400 shrink-0" />
                            <span className="truncate">{agent.name}</span>
                          </div>
                          <div className="mt-0.5 text-[10.5px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            {agent.keyAlgorithm.toUpperCase()} · {agent.keyFingerprint}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => handleToggleAgent(agent.id)}
                          className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                            agent.revoked
                              ? 'text-emerald-800 dark:text-emerald-200 border-emerald-300 dark:border-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                              : 'text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                          }`}
                        >
                          {agent.revoked ? 'Réactiver' : 'Révoquer'}
                        </button>
                      </div>

                      <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 truncate">
                        pub : {agent.publicKeyShort}
                      </div>

                      <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                        <span className="text-slate-500">workspace :</span>{' '}
                        <code className="font-mono text-[10.5px]">{agent.allowedWorkspace}</code>
                        <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                        <span className="text-slate-500">portées :</span>{' '}
                        <span className="font-mono text-[10.5px]">{agent.scopes.join(', ')}</span>
                      </div>

                      <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800/80 text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                        auto-approbation : non · tronc : non · atterrissage : non
                        {agent.revoked && (
                          <span className="text-rose-700 dark:text-rose-400 font-semibold ml-1.5">· révoqué</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Section 3: Cross-Layer Semantic Conflicts */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span className="tabular-nums">
                        Conflits sémantiques inter-couches ({activeSemanticConflicts.length})
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Détecte les ruptures de contrat (champs DB, payloads API, endpoints) sans aucun conflit textuel Git.
                    </p>
                  </div>
                  {activeStack && (
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={handleSemanticCheck}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                      >
                        Analyser contrats
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={handleVerifyGates}
                        className="px-2.5 py-1.5 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md disabled:opacity-50 whitespace-nowrap"
                      >
                        Exécuter portes &amp; signer
                      </button>
                    </div>
                  )}
                </div>

                {activeSemanticConflicts.length === 0 ? (
                  <div className="border border-dashed border-emerald-300 dark:border-emerald-900/70 rounded-lg p-5 text-center text-xs text-emerald-700 dark:text-emerald-400">
                    Aucun conflit sémantique détecté sur cette stack : contrats inter-couches alignés.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {activeSemanticConflicts.map((c) => (
                      <div
                        key={c.id}
                        className="border border-amber-300 dark:border-amber-900/70 rounded-lg bg-white dark:bg-[#141a1d] p-3.5 space-y-1.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {c.sourceChangeId} → {c.targetChangeId} · <span className="text-amber-700 dark:text-amber-400">{c.symbol}</span>
                          </span>
                          <span className="text-slate-500">
                            {c.contractKind} · {c.severity}
                          </span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 leading-snug">{c.summary}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                          Correction : {c.remediation}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          ) : !activeStack ? (
            <div className="h-48 flex items-center justify-center text-sm text-slate-500">
              Aucune stack active.
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Topologie DAG · révisions immuables · conflits non bloquants stockés dans les commits
                </span>
                <span className="font-mono tabular-nums">
                  {activeStack.nodes.filter((n) => n.status === 'landed').length}/{activeStack.nodes.length} atterris
                </span>
              </div>

              <div className="flex flex-col gap-5">
                {dagLayout.levels.map((levelNodes, lvlIdx) => (
                  <div key={lvlIdx} className="space-y-2">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-2">
                      <span className="font-mono tabular-nums">Niveau {lvlIdx}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {lvlIdx === 0
                          ? 'Contrat racine'
                          : levelNodes.length > 1
                          ? `${levelNodes.length} couches parallèles (multi-agents)`
                          : 'Convergence / Porte finale'}
                      </span>
                    </div>

                    <div
                      className={`grid gap-3 ${
                        levelNodes.length === 1
                          ? 'grid-cols-1 max-w-md'
                          : levelNodes.length === 2
                          ? 'grid-cols-1 md:grid-cols-2'
                          : 'grid-cols-1 md:grid-cols-3'
                      }`}
                    >
                      {levelNodes.map((node) => {
                        const isSelected = selectedNode?.id === node.id;
                        const sMeta = STATUS_META[node.verificationStatus];
                        const unresolvedCount =
                          node.conflicts?.filter((c) => !c.resolved).length ?? 0;
                        return (
                          <button
                            key={node.id}
                            type="button"
                            onClick={() => {
                              setSelectedNodeId(node.id);
                              setEditingRev(false);
                            }}
                            className={`text-left rounded-lg border p-3.5 transition-all bg-white dark:bg-[#141a1d] ${
                              isSelected
                                ? 'border-pine-600 ring-2 ring-pine-600/20'
                                : node.status === 'landed'
                                ? 'border-pine-200 dark:border-pine-900/70 opacity-85'
                                : sMeta.borderClass
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] mb-1.5">
                              <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                                {node.changeId} · @r{node.revision}
                              </span>
                              <span className={`inline-flex items-center gap-1 font-medium ${node.status === 'landed' ? 'text-pine-700 dark:text-pine-400' : sMeta.textClass}`}>
                                {renderStatusIcon(node)}
                                <span>
                                  {node.status === 'landed'
                                    ? 'Atterri'
                                    : unresolvedCount > 0
                                    ? `Conflits (${unresolvedCount})`
                                    : node.verificationStatus === 'stale'
                                    ? 'Obsolète'
                                    : sMeta.label}
                                </span>
                              </span>
                            </div>

                            <div className="text-[13.5px] font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                              {node.title}
                            </div>

                            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                              <span className="inline-flex items-center gap-1 truncate">
                                {node.authorKind === 'agent' ? (
                                  <Bot className="w-3.5 h-3.5 text-pine-600 dark:text-pine-400 shrink-0" />
                                ) : (
                                  <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                )}
                                <span className="truncate">{node.author}</span>
                              </span>
                              <span className="whitespace-nowrap">{LAYER_LABEL[node.layer]}</span>
                            </div>

                            <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-1 text-[10.5px] font-mono text-slate-500">
                              <span>
                                patch #{(node.patchId ?? node.contentHash).slice(0, 7)}
                                {(node.approvals?.filter((a) => a.preserved).length ?? 0) > 0 && (
                                  <span className="text-emerald-700 dark:text-emerald-400 ml-1.5">
                                    · ✓ {node.approvals!.filter((a) => a.preserved).length}
                                  </span>
                                )}
                                {node.quarantineState === 'quarantined' ? (
                                  <span className="text-amber-700 dark:text-amber-400 font-semibold ml-1.5">
                                    · Quarantaine
                                  </span>
                                ) : node.signedProof ? (
                                  <span className="text-emerald-700 dark:text-emerald-400 ml-1.5">
                                    · Preuve signée
                                  </span>
                                ) : null}
                                {(node.reviewComments?.length ?? 0) > 0 && (
                                  <span className="ml-1.5">· {node.reviewComments!.length} com.</span>
                                )}
                              </span>
                              <span>
                                {node.rebasedFromMainAt
                                  ? 'rebasé sur main'
                                  : node.parentIds.length === 0
                                  ? 'ROOT'
                                  : `dépend de ${node.parentIds
                                      .map((pid) => activeStack.nodes.find((x) => x.id === pid)?.changeId.replace('CHG-', '') ?? pid)
                                      .join(', ')}`}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {/* Colocated jj / git parity command strip */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Parité commandes colocalisées (<code className="font-mono">.jj</code> sur stockage <code className="font-mono">.git</code>)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {JJ_PARITY_COMMANDS.map((item) => (
                    <button
                      key={item.cmd}
                      type="button"
                      onClick={() => handleCopyCmd(item.cmd)}
                      className="text-left px-3 py-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#141a1d] hover:border-pine-500/60 transition-colors flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {item.cmd}
                        </div>
                        <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                          {item.note}
                        </div>
                      </div>
                      {copiedCmd === item.cmd ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Node Inspector */}
        <aside className="xl:col-span-5 min-h-0 overflow-y-auto bg-white dark:bg-[#111618] flex flex-col">
          {!selectedNode ? (
            <div className="flex-1 flex items-center justify-center p-6 text-sm text-slate-500">
              Sélectionnez un nœud du graphe pour inspecter son contrat et ses révisions.
            </div>
          ) : (
            <div className="p-5 space-y-5">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                    {selectedNode.changeId} · @r{selectedNode.revision} · patch #{(selectedNode.patchId ?? selectedNode.contentHash).slice(0, 7)}
                  </span>
                  <span>{LAYER_LABEL[selectedNode.layer]}</span>
                </div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 leading-snug">
                  {selectedNode.title}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {selectedNode.intent}
                </p>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onOpenDiagram(selectedNode.diagramId)}
                    className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    Ouvrir dans Studio
                  </button>
                  {selectedNode.status !== 'landed' && (
                    <>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => handleApproveNode(selectedNode.id)}
                        className="px-2.5 py-1 text-xs font-medium text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 rounded-md hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
                      >
                        Approuver
                      </button>
                      <button
                        type="button"
                        onClick={openRevEditor}
                        className="px-2.5 py-1 text-xs font-medium text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-md hover:bg-amber-50 dark:hover:bg-amber-950/40 whitespace-nowrap"
                      >
                        Nouvelle révision (r{selectedNode.revision + 1})
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => handleLand(selectedNode.id)}
                        className="px-2.5 py-1 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md disabled:opacity-50 whitespace-nowrap"
                      >
                        Atterrir ce nœud
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Verification Gates */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                {selectedNode.checks.map((chk) => (
                  <div key={chk.id} className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{chk.label}</div>
                      <div className="text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">{chk.detail}</div>
                    </div>
                    <span
                      className={`shrink-0 font-mono text-[11px] font-semibold ${
                        chk.status === 'passed'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : chk.status === 'failed'
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {chk.status === 'passed' ? 'OK' : chk.status === 'failed' ? 'FAIL' : 'WAIT'}
                    </span>
                  </div>
                ))}
              </div>

              {/* Signed Proof & Quarantine Panel */}
              <div
                className={`border rounded-lg p-3.5 space-y-2.5 text-xs ${
                  selectedNode.quarantineState === 'quarantined'
                    ? 'border-amber-300 dark:border-amber-900/70 bg-amber-50/40 dark:bg-amber-950/20'
                    : 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/30 dark:bg-emerald-950/15'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Preuve signée &amp; Quarantaine
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-mono text-[10.5px] font-semibold ${
                        selectedNode.quarantineState === 'quarantined'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {selectedNode.quarantineState === 'quarantined'
                        ? 'Quarantaine'
                        : selectedNode.quarantineState === 'human_reviewed'
                        ? 'Revu par humain'
                        : 'Prêt revue humaine'}
                    </span>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={handleVerifyGates}
                      className="px-2 py-0.5 text-[11px] font-medium text-pine-800 dark:text-pine-200 border border-pine-300 dark:border-pine-800 bg-white dark:bg-[#141a1d] rounded hover:bg-pine-50 disabled:opacity-50 whitespace-nowrap"
                    >
                      Vérifier &amp; signer
                    </button>
                  </div>
                </div>

                <div className="text-[11px] text-slate-600 dark:text-slate-300">
                  {selectedNode.humanNotificationReady
                    ? 'Notification humaine prête : portes déterministes vertes.'
                    : 'Notification humaine suspendue tant que la quarantaine n’est pas levée.'}
                </div>

                {selectedNode.signedProof && (
                  <div className="space-y-1.5 pt-1 border-t border-slate-200/70 dark:border-slate-800">
                    <div className="font-mono text-[10.5px] text-slate-600 dark:text-slate-400 truncate">
                      {selectedNode.signedProof.proofId} · sig #{selectedNode.signedProof.signature.slice(0, 14)} · r{selectedNode.signedProof.rev}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {selectedNode.signedProof.gates.map((g) => (
                        <div
                          key={g.id}
                          className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-white/80 dark:bg-[#141a1d] border border-slate-200/70 dark:border-slate-800 text-[10.5px]"
                        >
                          <span className="truncate text-slate-700 dark:text-slate-300">{g.label}</span>
                          <span
                            className={`font-mono font-semibold shrink-0 ${
                              g.status === 'passed'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-700 dark:text-rose-400'
                            }`}
                          >
                            {g.status === 'passed' ? 'OK' : 'FAIL'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* First-Class Conflicts (embedded in commit @, non-blocking for stacked descendants) */}
              {selectedNode.conflicts && selectedNode.conflicts.length > 0 && (
                <div className="space-y-2.5 border border-rose-200 dark:border-rose-900/70 rounded-lg p-3.5 bg-rose-50/40 dark:bg-rose-950/20">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-rose-900 dark:text-rose-200">
                      Conflits de première classe ({selectedNode.conflicts.filter((c) => !c.resolved).length} ouvert(s))
                    </div>
                    <span className="text-[10.5px] font-mono text-rose-700 dark:text-rose-400">
                      non bloquant
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {selectedNode.conflicts.map((cfl) => (
                      <div
                        key={cfl.id}
                        className="rounded-md border border-rose-200/80 dark:border-rose-900/60 bg-white dark:bg-[#141a1d] p-3 space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            symbole : {cfl.symbol}
                          </span>
                          <span className="text-slate-500">
                            {cfl.upstreamChangeId} · r{cfl.upstreamRev}
                          </span>
                        </div>
                        <p className="text-[11.5px] text-slate-600 dark:text-slate-300 leading-snug">
                          {cfl.summary}
                        </p>
                        <div className="rounded border border-slate-200 dark:border-slate-800 overflow-x-auto font-mono text-[10.5px] leading-[18px]">
                          <div className="px-2 py-0.5 text-slate-500 bg-slate-50 dark:bg-slate-900/60 whitespace-pre">
                            <span className="select-none mr-2 text-slate-400">base</span>{cfl.baseLine}
                          </div>
                          <div className="px-2 py-0.5 text-emerald-900 dark:text-emerald-200 bg-emerald-50/70 dark:bg-emerald-950/30 whitespace-pre">
                            <span className="select-none mr-2 opacity-70">upst</span>{cfl.upstreamLine}
                          </div>
                          <div className="px-2 py-0.5 text-amber-900 dark:text-amber-200 bg-amber-50/70 dark:bg-amber-950/30 whitespace-pre">
                            <span className="select-none mr-2 opacity-70">curr</span>{cfl.localLine}
                          </div>
                        </div>

                        {cfl.resolved ? (
                          <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                            Résolu ({cfl.resolution === 'ours' ? 'courant conservé' : cfl.resolution === 'theirs' ? 'upstream adopté' : 'les deux fusionnés'})
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() => handleResolveConflict(selectedNode.id, cfl.id, 'ours')}
                              className="px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                            >
                              Garder courant
                            </button>
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() => handleResolveConflict(selectedNode.id, cfl.id, 'theirs')}
                              className="px-2 py-1 text-[11px] font-medium text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 rounded hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
                            >
                              Garder upstream
                            </button>
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() => handleResolveConflict(selectedNode.id, cfl.id, 'both')}
                              className="px-2 py-1 text-[11px] font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded disabled:opacity-50 whitespace-nowrap"
                            >
                              Fusionner les deux
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {selectedNode.aiNote && (
                <div className="px-3.5 py-2.5 text-xs bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-700 dark:text-slate-300 leading-relaxed">
                  <strong className="text-slate-900 dark:text-slate-100">Note IA :</strong> {selectedNode.aiNote}
                </div>
              )}

              {/* Inline Revision Composer */}
              {editingRev && (
                <form onSubmit={submitRevision} className="space-y-2.5 p-3.5 bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded-lg">
                  <div className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                    Publier r{selectedNode.revision + 1} (les nœuds dépendants passeront automatiquement en « obsolète »)
                  </div>
                  <input
                    type="text"
                    value={revNote}
                    onChange={(e) => setRevNote(e.target.value)}
                    placeholder="Résumé de la modification (ex: Renommer org_id en tenant_id)"
                    className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md"
                  />
                  <textarea
                    rows={6}
                    value={revSource}
                    onChange={(e) => setRevSource(e.target.value)}
                    className="code-editor w-full px-2.5 py-2 text-[11.5px] font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingRev(false)}
                      className="px-2.5 py-1 text-xs text-slate-600 dark:text-slate-300"
                    >
                      Annuler
                    </button>
                    <button
                      type="submit"
                      disabled={busy === 'rev'}
                      className="px-3 py-1 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md disabled:opacity-50"
                    >
                      Publier révision
                    </button>
                  </div>
                </form>
              )}

              {/* Segmented Tabs */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 overflow-x-auto">
                  <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-900 rounded-md">
                    {(
                      [
                        { id: 'diff', label: `Diff (+${stats.additions}/-${stats.deletions})` },
                        {
                          id: 'interdiff',
                          label: selectedNode.lastReviewedRev
                            ? `Interdiff (r${selectedNode.lastReviewedRev}→@r${selectedNode.revision})`
                            : 'Interdiff',
                        },
                        {
                          id: 'review',
                          label: `Revue (${(selectedNode.approvals?.length ?? 0) + (selectedNode.reviewComments?.length ?? 0)})`,
                        },
                        { id: 'svg', label: 'SVG' },
                        { id: 'revisions', label: `Révisions (${selectedNode.revisions.length})` },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setInspectorTab(t.id)}
                        className={`px-2 py-1 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
                          inspectorTab === t.id
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                {inspectorTab === 'diff' && (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto font-mono text-[11.5px] leading-[20px]">
                    {diffLines.map((ln, idx) => (
                      <div
                        key={idx}
                        className={`flex min-w-max ${
                          ln.type === 'add'
                            ? 'bg-emerald-50/90 dark:bg-emerald-950/35 text-emerald-950 dark:text-emerald-200'
                            : ln.type === 'remove'
                            ? 'bg-rose-50/90 dark:bg-rose-950/35 text-rose-950 dark:text-rose-200'
                            : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <span className="w-6 shrink-0 text-center select-none opacity-65">
                          {ln.type === 'add' ? '+' : ln.type === 'remove' ? '-' : ' '}
                        </span>
                        <span className="pr-3 whitespace-pre">{ln.content || ' '}</span>
                      </div>
                    ))}
                  </div>
                )}

                {inspectorTab === 'interdiff' && (
                  <div className="space-y-2">
                    {!selectedNode.lastReviewedSource ? (
                      <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 text-xs text-slate-500 dark:text-slate-400">
                        Aucune relecture humaine enregistrée sur ce <code className="font-mono">Change ID</code>. Cliquez sur <strong>Approuver</strong> pour fixer un point de référence d’interdiff.
                      </div>
                    ) : interdiffStats.additions === 0 && interdiffStats.deletions === 0 ? (
                      <div className="border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/40 dark:bg-emerald-950/20 rounded-lg p-4 text-xs text-emerald-800 dark:text-emerald-200">
                        Aucun changement depuis la dernière relecture humaine (<code className="font-mono">r{selectedNode.lastReviewedRev}</code>, patch <code className="font-mono">#{(selectedNode.patchId ?? '').slice(0, 7)}</code>). Les approbations sont préservées.
                      </div>
                    ) : (
                      <>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                          Delta depuis la dernière revue humaine (r{selectedNode.lastReviewedRev} → @r{selectedNode.revision}) : +{interdiffStats.additions}/-{interdiffStats.deletions}
                        </div>
                        <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto font-mono text-[11.5px] leading-[20px]">
                          {interdiffLines.map((ln, idx) => (
                            <div
                              key={idx}
                              className={`flex min-w-max ${
                                ln.type === 'add'
                                  ? 'bg-emerald-50/90 dark:bg-emerald-950/35 text-emerald-950 dark:text-emerald-200'
                                  : ln.type === 'remove'
                                  ? 'bg-rose-50/90 dark:bg-rose-950/35 text-rose-950 dark:text-rose-200'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              <span className="w-6 shrink-0 text-center select-none opacity-65">
                                {ln.type === 'add' ? '+' : ln.type === 'remove' ? '-' : ' '}
                              </span>
                              <span className="pr-3 whitespace-pre">{ln.content || ' '}</span>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {inspectorTab === 'review' && (
                  <div className="space-y-3">
                    <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                      <div className="px-3.5 py-2 text-[11px] font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/70 dark:bg-slate-900/50">
                        Approbations ancrées à {selectedNode.changeId}
                      </div>
                      {(selectedNode.approvals ?? []).length === 0 ? (
                        <div className="px-3.5 py-3 text-xs text-slate-500">Aucune approbation pour le moment.</div>
                      ) : (
                        selectedNode.approvals!.map((ap) => (
                          <div key={ap.reviewer} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-slate-100">{ap.reviewer}</div>
                              <div className="font-mono text-[10.5px] text-slate-500">
                                r{ap.rev} · patch #{ap.patchId.slice(0, 7)}
                              </div>
                            </div>
                            <span
                              className={`text-[11px] font-medium whitespace-nowrap ${
                                ap.preserved
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {ap.preserved ? 'Préservée' : 'À re-valider (diff modifié)'}
                            </span>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                      <div className="px-3.5 py-2 text-[11px] font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/70 dark:bg-slate-900/50 flex items-center gap-1.5">
                        <MessageSquare className="w-3 h-3" />
                        <span>Commentaires persistants ({selectedNode.reviewComments?.length ?? 0})</span>
                      </div>
                      {(selectedNode.reviewComments ?? []).map((c) => (
                        <div key={c.id} className="px-3.5 py-2.5 text-xs space-y-0.5">
                          <div className="flex items-center justify-between text-[11px] text-slate-500">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">{c.author}</span>
                            <span className="font-mono">r{c.rev}</span>
                          </div>
                          <div className="text-slate-700 dark:text-slate-300 leading-snug">{c.body}</div>
                        </div>
                      ))}
                      <form onSubmit={handleAddComment} className="p-2.5 flex items-center gap-2">
                        <input
                          type="text"
                          value={commentInput}
                          onChange={(e) => setCommentInput(e.target.value)}
                          placeholder="Ajouter un commentaire de revue sur ce Change ID..."
                          className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md"
                        />
                        <button
                          type="submit"
                          disabled={busy === 'comment' || !commentInput.trim()}
                          className="px-2.5 py-1.5 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md disabled:opacity-50 whitespace-nowrap"
                        >
                          Publier
                        </button>
                      </form>
                    </div>
                  </div>
                )}

                {inspectorTab === 'svg' && previewSvg && (
                  <div
                    className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 overflow-auto [&>svg]:max-w-full [&>svg]:h-auto bg-slate-50 dark:bg-[#0d1113]"
                    dangerouslySetInnerHTML={{ __html: previewSvg.svg }}
                  />
                )}

                {inspectorTab === 'revisions' && (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedNode.revisions.map((r) => (
                      <div key={r.rev} className="px-3.5 py-2.5 text-xs space-y-0.5">
                        <div className="flex items-center justify-between font-mono text-[11px]">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            r{r.rev} · #{r.contentHash.slice(0, 7)}
                          </span>
                          <span className="text-slate-500">{r.author}</span>
                        </div>
                        <div className="text-slate-600 dark:text-slate-400">{r.note}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
