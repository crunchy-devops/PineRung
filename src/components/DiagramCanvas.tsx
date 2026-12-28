import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Maximize2,
  Minus,
  Plus,
} from 'lucide-react';
import type { RenderResult } from '../shared/types.ts';
import { DIAGRAM_THEMES, type DiagramThemeKey } from '../lib/plantuml/index.ts';

interface DiagramCanvasProps {
  rendered: RenderResult;
  source: string;
  title: string;
  diagramTheme: DiagramThemeKey;
  onChangeTheme: (key: DiagramThemeKey) => void;
  appDark: boolean;
}

export function DiagramCanvas({
  rendered,
  source,
  title,
  diagramTheme,
  onChangeTheme,
  appDark,
}: DiagramCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const [copied, setCopied] = useState(false);

  const fitToContainer = () => {
    const el = containerRef.current;
    if (!el || !rendered.width || !rendered.height) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const pad = 48;
    const availW = Math.max(200, el.clientWidth - pad);
    const availH = Math.max(200, el.clientHeight - pad);
    const scale = Math.min(1.25, Math.max(0.45, Math.min(availW / rendered.width, availH / rendered.height)));
    setZoom(Number(scale.toFixed(2)));
    setPan({ x: 0, y: 0 });
  };

  useEffect(() => {
    fitToContainer();
  }, [rendered.width, rendered.height, rendered.type]);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, select')) return;
    setDragging(true);
    dragStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragging) return;
    setPan({
      x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
      y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
    });
  };

  const handleMouseUp = () => setDragging(false);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      setZoom((z) => Number(Math.max(0.3, Math.min(2.6, z + delta)).toFixed(2)));
    }
  };

  const downloadSVG = () => {
    const blob = new Blob([rendered.svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'diagram'}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadPNG = () => {
    const img = new window.Image();
    const svgBlob = new Blob([rendered.svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = rendered.width * scale;
      canvas.height = rendered.height * scale;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'diagram'}.png`;
        a.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const copySource = async () => {
    try {
      await navigator.clipboard.writeText(source);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard API unavailable
    }
  };

  const isDarkSurface = diagramTheme === 'dark' || diagramTheme === 'blueprint';

  return (
    <div className="flex flex-col h-full min-h-0 bg-white dark:bg-[#111618]">
      {/* Canvas toolbar */}
      <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-slate-200 dark:border-slate-800 shrink-0 overflow-x-auto">
        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap shrink-0">
          <span className="font-medium capitalize text-slate-900 dark:text-slate-100">{rendered.type}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{rendered.elementCount} nodes</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{rendered.prompts.length} prompts</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <select
            aria-label="Diagram theme"
            value={diagramTheme}
            onChange={(e) => onChangeTheme(e.target.value as DiagramThemeKey)}
            className="text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md px-2 py-1 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-pine-600/30 whitespace-nowrap"
          >
            {Object.values(DIAGRAM_THEMES).map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>

          <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-md overflow-hidden bg-white dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setZoom((z) => Number(Math.max(0.3, z - 0.15).toFixed(2)))}
              title="Zoom out"
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200 border-x border-slate-200 dark:border-slate-700 min-w-[46px] text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Number(Math.min(2.6, z + 0.15).toFixed(2)))}
              title="Zoom in"
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={fitToContainer}
            title="Fit diagram to viewport"
            className="p-1.5 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={copySource}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-pine-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy UML'}</span>
          </button>

          <button
            type="button"
            onClick={downloadSVG}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>SVG</span>
          </button>

          <button
            type="button"
            onClick={downloadPNG}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>PNG</span>
          </button>
        </div>
      </div>

      {/* Interactive SVG Canvas */}
      <div
        ref={containerRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onWheel={handleWheel}
        className={`relative flex-1 min-h-0 overflow-hidden flex items-center justify-center select-none ${
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        } ${appDark || isDarkSurface ? 'diagram-grid-dark' : 'diagram-grid-light'}`}
      >
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center center',
            transition: dragging ? 'none' : 'transform 120ms cubic-bezier(0.16, 1, 0.3, 1)',
          }}
          className="rounded-lg shadow-sm border border-slate-200/80 dark:border-slate-800 overflow-hidden"
          dangerouslySetInnerHTML={{ __html: rendered.svg }}
        />

        {rendered.diagnostics.length > 0 && (
          <div className="absolute bottom-3 left-3 right-3 max-w-xl bg-amber-50 dark:bg-amber-950/90 border border-amber-200 dark:border-amber-800 rounded-lg px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2 shadow-sm">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div className="space-y-0.5 min-w-0">
              {rendered.diagnostics.slice(0, 3).map((d, i) => (
                <div key={i} className="truncate">
                  <span className="font-mono font-semibold">Line {d.line}:</span> {d.message}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
