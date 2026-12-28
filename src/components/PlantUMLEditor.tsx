import React, { useMemo, useRef } from 'react';
import type { DiagramType } from '../shared/types.ts';

interface RemoteCursorInfo {
  name: string;
  color: string;
  diagramId: string;
  branch: string;
  cursorLine: number;
}

interface PlantUMLEditorProps {
  source: string;
  onChange: (next: string) => void;
  onCursorLine: (line: number) => void;
  diagramType: DiagramType;
  remoteCursors: RemoteCursorInfo[];
}

const SNIPPETS: Array<{ label: string; insert: string }> = [
  { label: '+ @prompt', insert: `' @prompt[feature] Service: Describe the expected behavior and edge cases.\n` },
  { label: '+ |Swimlane|', insert: `\n|Nouveau Rôle|\n:Action métier; ' @raci R=Nouveau Rôle\n` },
  { label: '+ @raci', insert: `' @raci R=Rôle, A=Manager, I=Client\n` },
  { label: '+ actor', insert: `actor Engineer\n` },
  { label: '+ alt/else', insert: `alt Valid\n  API --> Client : 200 OK\nelse Invalid\n  API --> Client : 400 Bad Request\nend\n` },
  { label: '+ class', insert: `class Service {\n  +id: UUID\n  +execute(): Result\n}\n` },
  { label: '+ entity', insert: `entity items {\n  * id : uuid\n  --\n  name : text\n}\n` },
];

export function PlantUMLEditor({
  source,
  onChange,
  onCursorLine,
  remoteCursors,
}: PlantUMLEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const lines = useMemo(() => source.split('\n'), [source]);

  const cursorsByLine = useMemo(() => {
    const map = new Map<number, RemoteCursorInfo[]>();
    for (const rc of remoteCursors) {
      const list = map.get(rc.cursorLine) ?? [];
      list.push(rc);
      map.set(rc.cursorLine, list);
    }
    return map;
  }, [remoteCursors]);

  const handleScroll = () => {
    if (textareaRef.current && gutterRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const reportCursor = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    const pos = ta.selectionStart ?? 0;
    const lineNum = ta.value.slice(0, pos).split('\n').length;
    onCursorLine(lineNum);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const next = source.slice(0, start) + '  ' + source.slice(end);
      onChange(next);
      requestAnimationFrame(() => {
        ta.selectionStart = ta.selectionEnd = start + 2;
      });
    }
  };

  const insertSnippet = (text: string) => {
    const ta = textareaRef.current;
    if (!ta) {
      onChange(source + '\n' + text);
      return;
    }
    const pos = ta.selectionStart ?? source.length;
    const endIdx = source.indexOf('@enduml');
    const insertAt = endIdx !== -1 && pos > endIdx ? endIdx : pos;
    const next = source.slice(0, insertAt) + text + source.slice(insertAt);
    onChange(next);
    requestAnimationFrame(() => {
      ta.focus();
      ta.selectionStart = ta.selectionEnd = insertAt + text.length;
      reportCursor();
    });
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-white dark:bg-[#111618] border-r border-slate-200 dark:border-slate-800">
      {/* Quick snippet bar */}
      <div className="flex items-center gap-1.5 px-3 py-2 border-b border-slate-200 dark:border-slate-800 overflow-x-auto shrink-0 bg-slate-50/70 dark:bg-slate-900/40">
        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1 whitespace-nowrap shrink-0">
          Insert:
        </span>
        {SNIPPETS.map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => insertSnippet(s.insert)}
            className="px-2 py-1 text-[11px] font-mono text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded hover:border-pine-600/50 hover:text-pine-700 dark:hover:text-pine-300 transition-colors whitespace-nowrap shrink-0"
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* Gutter + Textarea */}
      <div className="relative flex-1 min-h-0 flex overflow-hidden">
        <div
          ref={gutterRef}
          className="w-12 shrink-0 overflow-hidden bg-slate-50/70 dark:bg-[#0e1214] border-r border-slate-200/80 dark:border-slate-800/80 py-3 select-none text-right pr-2.5"
        >
          {lines.map((ln, idx) => {
            const lineNum = idx + 1;
            const isPromptLine = /^\s*'\s*@prompt/i.test(ln);
            const activeHere = cursorsByLine.get(lineNum);
            return (
              <div
                key={lineNum}
                className={`relative h-[21px] leading-[21px] font-mono text-[11.5px] tabular-nums ${
                  isPromptLine ? 'text-pine-700 dark:text-pine-400 font-semibold' : 'text-slate-400 dark:text-slate-600'
                }`}
              >
                {activeHere && (
                  <span
                    title={activeHere.map((c) => c.name).join(', ')}
                    style={{ backgroundColor: activeHere[0].color }}
                    className="absolute left-1 top-1.5 w-2 h-2 rounded-full"
                  />
                )}
                {lineNum}
              </div>
            );
          })}
        </div>

        <textarea
          ref={textareaRef}
          value={source}
          onChange={(e) => {
            onChange(e.target.value);
            reportCursor();
          }}
          onClick={reportCursor}
          onKeyUp={reportCursor}
          onKeyDown={handleKeyDown}
          onScroll={handleScroll}
          spellCheck={false}
          aria-label="PlantUML source editor"
          className="code-editor flex-1 min-h-0 w-full resize-none bg-transparent text-slate-900 dark:text-slate-100 text-[12.5px] leading-[21px] py-3 px-3.5 focus:outline-none overflow-auto whitespace-pre"
        />
      </div>

      {/* Quiet bottom helper line */}
      <div className="flex items-center justify-between px-3.5 py-1.5 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
        <span className="truncate">
          Use <code className="text-pine-700 dark:text-pine-400">' @prompt[role] Target: instruction</code> to bind AI prompts
        </span>
        <span className="font-mono tabular-nums shrink-0 ml-2">{lines.length} lines</span>
      </div>
    </div>
  );
}
