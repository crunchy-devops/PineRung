import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  GitMerge,
  GitPullRequest,
  Loader2,
  MessageSquare,
  Send,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { PRStatus, PullRequest } from '../shared/types.ts';
import { computeLineDiff, diffStats } from '../shared/diff.ts';
import { renderPlantUML, type DiagramThemeKey } from '../lib/plantuml/index.ts';

interface PullRequestsViewProps {
  pullRequests: PullRequest[];
  currentUser: string;
  diagramTheme: DiagramThemeKey;
  onApprove: (prId: string) => Promise<void>;
  onRequestChanges: (prId: string) => Promise<void>;
  onMerge: (prId: string) => Promise<void>;
  onComment: (prId: string, body: string, lineNumber: number | null) => Promise<void>;
  onAIReview: (prId: string) => Promise<void>;
  onOpenDiagram: (diagramId: string, branch: string) => void;
}

const STATUS_LABEL: Record<PRStatus, string> = {
  open: 'Open',
  changes_requested: 'Changes Requested',
  approved: 'Approved',
  merged: 'Merged',
  closed: 'Closed',
};

const STATUS_COLOR: Record<PRStatus, string> = {
  open: 'text-pine-700 dark:text-pine-400',
  changes_requested: 'text-amber-700 dark:text-amber-400',
  approved: 'text-emerald-700 dark:text-emerald-400',
  merged: 'text-slate-600 dark:text-slate-400',
  closed: 'text-rose-700 dark:text-rose-400',
};

export function PullRequestsView({
  pullRequests,
  currentUser,
  diagramTheme,
  onApprove,
  onRequestChanges,
  onMerge,
  onComment,
  onAIReview,
  onOpenDiagram,
}: PullRequestsViewProps) {
  const [filter, setFilter] = useState<'all' | 'open' | 'approved' | 'merged'>('all');
  const [selectedId, setSelectedId] = useState<string>(pullRequests[0]?.id ?? '');
  const [diffMode, setDiffMode] = useState<'code' | 'visual'>('code');
  const [commentBody, setCommentBody] = useState('');
  const [commentLine, setCommentLine] = useState<string>('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (filter === 'all') return pullRequests;
    if (filter === 'open') return pullRequests.filter((p) => p.status === 'open' || p.status === 'changes_requested');
    return pullRequests.filter((p) => p.status === filter);
  }, [pullRequests, filter]);

  const activePR = useMemo(
    () => pullRequests.find((p) => p.id === selectedId) ?? filtered[0] ?? null,
    [pullRequests, selectedId, filtered]
  );

  const diffLines = useMemo(
    () => (activePR ? computeLineDiff(activePR.baseSource, activePR.headSource) : []),
    [activePR]
  );
  const stats = useMemo(() => diffStats(diffLines), [diffLines]);

  const visualBase = useMemo(
    () => (activePR && diffMode === 'visual' ? renderPlantUML(activePR.baseSource, diagramTheme) : null),
    [activePR, diffMode, diagramTheme]
  );
  const visualHead = useMemo(
    () => (activePR && diffMode === 'visual' ? renderPlantUML(activePR.headSource, diagramTheme) : null),
    [activePR, diffMode, diagramTheme]
  );

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setErrorMsg(null);
    setBusyAction(key);
    try {
      await fn();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePR || !commentBody.trim()) return;
    const parsedLine = commentLine.trim() ? Number(commentLine) : null;
    await runAction('comment', async () => {
      await onComment(activePR.id, commentBody.trim(), Number.isFinite(parsedLine) ? parsedLine : null);
      setCommentBody('');
      setCommentLine('');
    });
  };

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden bg-slate-50 dark:bg-[#0d1113]">
      {/* Left PR List */}
      <aside className="w-80 lg:w-96 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111618] flex flex-col min-h-0">
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 space-y-3 shrink-0">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Pull Requests</h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">{filtered.length} total</span>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
            {(['all', 'open', 'approved', 'merged'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`flex-1 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                  filter === tab
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
          {filtered.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No pull requests match this filter. Create a branch in Studio to open a review.
            </div>
          ) : (
            filtered.map((pr) => {
              const isSelected = activePR?.id === pr.id;
              const prStats = diffStats(computeLineDiff(pr.baseSource, pr.headSource));
              return (
                <button
                  key={pr.id}
                  type="button"
                  onClick={() => setSelectedId(pr.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors ${
                    isSelected
                      ? 'bg-pine-50/70 dark:bg-pine-900/20'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-900/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs mb-1">
                    <span className="font-mono text-slate-500 tabular-nums">#{pr.number}</span>
                    <span className={`font-medium ${STATUS_COLOR[pr.status]}`}>
                      {STATUS_LABEL[pr.status]}
                    </span>
                  </div>
                  <div className="text-[13.5px] font-semibold text-slate-900 dark:text-slate-100 leading-snug line-clamp-2">
                    {pr.title}
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                    <span className="truncate">{pr.diagramTitle}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                      +{prStats.additions}
                    </span>
                    <span className="font-mono text-rose-700 dark:text-rose-400 tabular-nums">
                      -{prStats.deletions}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate font-mono">
                    {pr.sourceBranch} → {pr.targetBranch}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Detail Pane */}
      <main className="flex-1 min-w-0 min-h-0 overflow-y-auto p-6">
        {!activePR ? (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto">
            <GitPullRequest className="w-8 h-8 text-slate-400 mb-3" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Select a pull request to review
            </h3>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Inspect PlantUML diffs, compare rendered SVG diagrams side by side, and run AI vibe-coding reviews before merging to main.
            </p>
          </div>
        ) : (
          <div className="max-w-5xl mx-auto space-y-6">
            {/* Header */}
            <div className="bg-white dark:bg-[#141a1d] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                      PR #{activePR.number}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className={`font-semibold ${STATUS_COLOR[activePR.status]}`}>
                      {STATUS_LABEL[activePR.status]}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Opened by {activePR.author}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">
                      {activePR.sourceBranch} → {activePR.targetBranch}
                    </span>
                  </div>
                  <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
                    {activePR.title}
                  </h1>
                  {activePR.description && (
                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl">
                      {activePR.description}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenDiagram(activePR.diagramId, activePR.sourceBranch)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                  >
                    Open in Studio
                  </button>

                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => runAction('ai', () => onAIReview(activePR.id))}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-pine-800 dark:text-pine-200 bg-pine-50 dark:bg-pine-900/40 border border-pine-200 dark:border-pine-800 rounded-md hover:bg-pine-100 dark:hover:bg-pine-900/60 transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    {busyAction === 'ai' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>AI Review</span>
                  </button>

                  {activePR.status !== 'merged' && (
                    <>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => runAction('changes', () => onRequestChanges(activePR.id))}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/80 rounded-md hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Request Changes</span>
                      </button>

                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => runAction('approve', () => onApprove(activePR.id))}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 rounded-md hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </button>

                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => runAction('merge', () => onMerge(activePR.id))}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        <GitMerge className="w-3.5 h-3.5" />
                        <span>Merge PR</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {activePR.approvals.length > 0 && (
                <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                  Approved by <span className="font-medium text-slate-900 dark:text-slate-100">{activePR.approvals.join(', ')}</span>
                </div>
              )}

              {errorMsg && (
                <div className="mt-3 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-md">
                  {errorMsg}
                </div>
              )}
            </div>

            {/* AI Review Card */}
            {activePR.aiSummary && (
              <div className="bg-white dark:bg-[#141a1d] border border-pine-200 dark:border-pine-900/70 rounded-lg p-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <Sparkles className="w-4 h-4 text-pine-600 dark:text-pine-400" />
                    <span>AI Vibe-Coding Review</span>
                  </div>
                  {activePR.aiScore && (
                    <span className="text-xs font-medium text-pine-700 dark:text-pine-300">
                      Readiness: {activePR.aiScore}
                    </span>
                  )}
                </div>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {activePR.aiSummary}
                </p>
                {activePR.aiRisks && activePR.aiRisks.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                      Checks & Edge Cases
                    </div>
                    <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300 list-disc pl-5">
                      {activePR.aiRisks.map((risk, i) => (
                        <li key={i}>{risk}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {activePR.aiPromptSuggestions && activePR.aiPromptSuggestions.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                      Suggested @prompt Directives
                    </div>
                    <div className="space-y-1">
                      {activePR.aiPromptSuggestions.map((sug, i) => (
                        <pre
                          key={i}
                          className="text-[11.5px] font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5 overflow-x-auto text-pine-800 dark:text-pine-300"
                        >
                          {sug}
                        </pre>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Diff Viewer */}
            <div className="bg-white dark:bg-[#141a1d] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <span className="font-mono text-slate-900 dark:text-slate-200">
                    {activePR.diagramTitle.toLowerCase().replace(/\s+/g, '-')}.puml
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                    +{stats.additions}
                  </span>
                  <span className="font-mono text-rose-700 dark:text-rose-400 tabular-nums">
                    -{stats.deletions}
                  </span>
                </div>

                <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md">
                  <button
                    type="button"
                    onClick={() => setDiffMode('code')}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                      diffMode === 'code'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Code Diff
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiffMode('visual')}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                      diffMode === 'visual'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Visual SVG Diff
                  </button>
                </div>
              </div>

              {diffMode === 'code' ? (
                <div className="overflow-x-auto font-mono text-[12px] leading-[22px]">
                  {diffLines.map((line, i) => (
                    <div
                      key={i}
                      className={`flex min-w-max ${
                        line.type === 'add'
                          ? 'bg-emerald-50/90 dark:bg-emerald-950/35 text-emerald-950 dark:text-emerald-200'
                          : line.type === 'remove'
                          ? 'bg-rose-50/90 dark:bg-rose-950/35 text-rose-950 dark:text-rose-200'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <span className="w-10 shrink-0 text-right pr-2 select-none text-slate-400 tabular-nums border-r border-slate-200/70 dark:border-slate-800/70">
                        {line.oldLine ?? ''}
                      </span>
                      <span className="w-10 shrink-0 text-right pr-2 select-none text-slate-400 tabular-nums border-r border-slate-200/70 dark:border-slate-800/70">
                        {line.newLine ?? ''}
                      </span>
                      <span className="w-5 shrink-0 text-center select-none font-semibold opacity-70">
                        {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                      </span>
                      <span className="pr-4 whitespace-pre">{line.content || ' '}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
                  <div className="p-4 overflow-auto">
                    <div className="text-xs font-medium text-slate-500 mb-2">
                      Before ({activePR.targetBranch})
                    </div>
                    {visualBase && (
                      <div
                        className="rounded border border-slate-200 dark:border-slate-800 overflow-auto [&>svg]:max-w-full [&>svg]:h-auto"
                        dangerouslySetInnerHTML={{ __html: visualBase.svg }}
                      />
                    )}
                  </div>
                  <div className="p-4 overflow-auto">
                    <div className="text-xs font-medium text-pine-700 dark:text-pine-400 mb-2">
                      After ({activePR.sourceBranch})
                    </div>
                    {visualHead && (
                      <div
                        className="rounded border border-pine-200 dark:border-pine-800 overflow-auto [&>svg]:max-w-full [&>svg]:h-auto"
                        dangerouslySetInnerHTML={{ __html: visualHead.svg }}
                      />
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Review Discussion */}
            <div className="bg-white dark:bg-[#141a1d] border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <MessageSquare className="w-4 h-4 text-slate-500" />
                <span>Review Discussion ({activePR.comments.length})</span>
              </div>

              {activePR.comments.length > 0 && (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {activePR.comments.map((cmt) => (
                    <div key={cmt.id} className="py-3 first:pt-0 space-y-1">
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {cmt.author}
                        </span>
                        {cmt.role === 'ai' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-pine-700 dark:text-pine-400 font-medium">AI review</span>
                          </>
                        )}
                        {cmt.lineNumber !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">line {cmt.lineNumber}</span>
                          </>
                        )}
                      </div>
                      <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                        {cmt.body}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleSubmitComment} className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    placeholder="Line # (optional)"
                    value={commentLine}
                    onChange={(e) => setCommentLine(e.target.value)}
                    className="w-36 px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
                  />
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Commenting as <strong className="text-slate-700 dark:text-slate-200">{currentUser}</strong>
                  </span>
                </div>
                <textarea
                  rows={2}
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  placeholder="Leave architectural feedback or refine an @prompt instruction..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-pine-600/30"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={!commentBody.trim() || busyAction === 'comment'}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-pine-600 hover:bg-pine-700 rounded-md disabled:opacity-50 transition-colors"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Post Comment</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
