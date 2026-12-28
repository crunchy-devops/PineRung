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
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  User,
  XCircle,
} from 'lucide-react';
import type {
  ChangeLayer,
  ChangeNode,
  OperationLogEntry,
  VerificationStatus,
} from '../shared/types.ts';
import { computeLineDiff, diffStats } from '../shared/diff.ts';
import { renderPlantUML, type DiagramThemeKey } from '../lib/plantuml/index.ts';

interface ChangeGraphViewProps {
  changeNodes: ChangeNode[];
  opLog: OperationLogEntry[];
  currentUser: string;
  diagramTheme: DiagramThemeKey;
  onUpdateGraph: (
    nextNodes: ChangeNode[],
    nextOpLog?: OperationLogEntry[],
    toastMsg?: string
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

  const [canvasView, setCanvasView] = useState<'dag' | 'oplog'>('dag');
  const [inspectorTab, setInspectorTab] = useState<'diff' | 'svg' | 'revisions'>('diff');
  const [planInput, setPlanInput] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [auditSummary, setAuditSummary] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const unresolvedConflictTotal = useMemo(
    () =>
      changeNodes.reduce(
        (sum, n) => sum + (n.conflicts?.filter((c) => !c.resolved).length ?? 0),
        0
      ),
    [changeNodes]
  );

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
      onUpdateGraph(data.changeNodes, data.opLog, `Stack générée : ${data.stackTitle}`);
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
      onUpdateGraph(data.changeNodes, data.opLog, 'Stack re-vérifiée topologiquement.');
    });
  };

  const handleAIVerify = async () => {
    if (!activeStack) return;
    await runAction('ai-verify', async () => {
      const res = await fetch(`/api/ai/verify-graph/${activeStack.id}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Échec de l’audit IA.');
      setAuditSummary(data.summary);
      onUpdateGraph(data.changeNodes, data.opLog, 'Audit de cohérence inter-couches terminé.');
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
      onUpdateGraph(
        data.changeNodes,
        data.opLog,
        data.landedCount > 0
          ? `${data.landedCount} nœud(s) vérifié(s) atterri(s) atomiquement.`
          : 'Aucun nouveau nœud vérifié prêt à atterrir.'
      );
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
      onUpdateGraph(data.changeNodes, data.opLog, 'Conflit résolu et enregistré en révision @.');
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
      onUpdateGraph(data.changeNodes, data.opLog, `Retour arrière effectué avant ${opId}.`);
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
      onUpdateGraph(
        data.changeNodes,
        data.opLog,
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
                onClick={() => setCanvasView('oplog')}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  canvasView === 'oplog'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span className="tabular-nums">Op Log (.jj/op · {opLog.length})</span>
              </button>
            </div>

            <div className="text-[11.5px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-slate-700 dark:text-slate-300">.jj / .git colocalisé</span>
              <span aria-hidden="true">·</span>
              <span>Copie de travail = commit <code className="font-mono">@</code></span>
              <span aria-hidden="true">·</span>
              <span className={`font-mono tabular-nums ${unresolvedConflictTotal > 0 ? 'text-rose-700 dark:text-rose-400 font-semibold' : 'text-emerald-700 dark:text-emerald-400'}`}>
                {unresolvedConflictTotal} conflit(s) embarqué(s)
              </span>
            </div>
          </div>

          {canvasView === 'oplog' ? (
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

                            <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-[10.5px] font-mono text-slate-500">
                              <span>hash #{node.contentHash.slice(0, 7)}</span>
                              <span>
                                {node.parentIds.length === 0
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
                    {selectedNode.changeId} · r{selectedNode.revision} · #{selectedNode.contentHash.slice(0, 7)}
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
                    className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Ouvrir dans Studio
                  </button>
                  {selectedNode.status !== 'landed' && (
                    <>
                      <button
                        type="button"
                        onClick={openRevEditor}
                        className="px-2.5 py-1 text-xs font-medium text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-md hover:bg-amber-50 dark:hover:bg-amber-950/40"
                      >
                        Nouvelle révision (r{selectedNode.revision + 1})
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => handleLand(selectedNode.id)}
                        className="px-2.5 py-1 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md disabled:opacity-50"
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
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-900 rounded-md">
                    {(
                      [
                        { id: 'diff', label: `Diff (+${stats.additions}/-${stats.deletions})` },
                        { id: 'svg', label: 'Aperçu SVG' },
                        { id: 'revisions', label: `Révisions (${selectedNode.revisions.length})` },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setInspectorTab(t.id)}
                        className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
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
