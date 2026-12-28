import type { DiagramSyntaxDiagnostic } from '../../shared/types.ts';
import type { DiagramTheme } from './theme.ts';
import { approxTextWidth, escapeXml, extractTitle, stripQuotes } from './utils.ts';

interface StateNode {
  id: string;
  label: string;
  desc?: string;
  isStartEnd: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface StateEdge {
  from: string;
  to: string;
  label: string;
}

export function renderStateDiagram(source: string, theme: DiagramTheme) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const title = extractTitle(source);
  const nodes: StateNode[] = [];
  const nMap = new Map<string, StateNode>();
  const edges: StateEdge[] = [];
  const diagnostics: DiagramSyntaxDiagnostic[] = [];

  let startCounter = 0;
  const ensureNode = (rawId: string, label?: string): StateNode => {
    const clean = stripQuotes(rawId.trim());
    if (clean === '[*]') {
      const id = `__terminal_${edges.length === 0 && startCounter === 0 ? 'start' : 'end'}`;
      startCounter++;
      let t = nMap.get(id);
      if (!t) {
        t = { id, label: '', isStartEnd: true, x: 0, y: 0, w: 28, h: 28 };
        nodes.push(t);
        nMap.set(id, t);
      }
      return t;
    }
    let n = nMap.get(clean);
    if (!n) {
      n = { id: clean, label: label ? stripQuotes(label) : clean, isStartEnd: false, x: 0, y: 0, w: 140, h: 46 };
      nodes.push(n);
      nMap.set(clean, n);
    } else if (label) {
      n.label = stripQuotes(label);
    }
    return n;
  };

  lines.forEach((raw) => {
    const t = raw.trim();
    if (!t || t.startsWith("'") || /^@start/i.test(t) || /^@end/i.test(t) || /^title\s+/i.test(t) || /^skinparam\b/i.test(t)) {
      return;
    }

    const descMatch = t.match(/^(\w+)\s*:\s*(.+)$/);
    if (descMatch && !t.includes('-->')) {
      const n = ensureNode(descMatch[1]);
      n.desc = descMatch[2].trim();
      return;
    }

    const declMatch = t.match(/^state\s+(?:"([^"]+)"|(\S+))(?:\s+as\s+(\w+))?$/i);
    if (declMatch) {
      const label = declMatch[1] || declMatch[2];
      const alias = declMatch[3] || label;
      ensureNode(alias, label);
      return;
    }

    const trans = t.match(/^(\[\*\]|"[^"]+"|\w+)\s*-->\s*(\[\*\]|"[^"]+"|\w+)(?:\s*:\s*(.*))?$/);
    if (trans) {
      const fromNode = ensureNode(trans[1]);
      const toNode = ensureNode(trans[2]);
      edges.push({ from: fromNode.id, to: toNode.id, label: (trans[3] || '').trim() });
    }
  });

  if (nodes.length === 0) {
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="160" viewBox="0 0 520 160">
        <rect width="520" height="160" rx="8" fill="${theme.bg}" />
        <text x="260" y="76" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontSans}" font-size="14" font-weight="500">Empty state diagram</text>
        <text x="260" y="98" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontMono}" font-size="12">Try: [*] --> Draft : create</text>
      </svg>`,
      width: 520,
      height: 160,
      elementCount: 0,
      title,
      diagnostics,
    };
  }

  for (const n of nodes) {
    if (!n.isStartEnd) {
      const lw = approxTextWidth(n.label, 12.5);
      const dw = n.desc ? approxTextWidth(n.desc, 10.5) : 0;
      n.w = Math.max(132, Math.min(240, Math.max(lw, dw) + 38));
      n.h = n.desc ? 62 : 44;
    }
  }

  const titleOffset = title ? 48 : 24;
  const cols = Math.min(nodes.length, 3);
  const rows: StateNode[][] = [];
  for (let i = 0; i < nodes.length; i += cols) rows.push(nodes.slice(i, i + cols));

  const gapX = 110;
  const gapY = 76;
  const padX = 64;
  const rowWidths = rows.map((r) => r.reduce((a, n) => a + n.w, 0) + gapX * Math.max(0, r.length - 1));
  const width = Math.max(560, Math.max(...rowWidths) + padX * 2);

  let y = titleOffset + 24;
  rows.forEach((row, idx) => {
    let x = (width - rowWidths[idx]) / 2;
    let maxH = 0;
    for (const n of row) {
      n.x = x;
      n.y = y;
      x += n.w + gapX;
      maxH = Math.max(maxH, n.h);
    }
    y += maxH + gapY;
  });
  const height = y - gapY + 56;

  const edgeSvg = edges.map((e) => {
    const a = nMap.get(e.from);
    const b = nMap.get(e.to);
    if (!a || !b) return '';
    const getAnchor = (n: StateNode, tx: number, ty: number) => {
      const cx = n.x + n.w / 2;
      const cy = n.y + n.h / 2;
      const dx = tx - cx;
      const dy = ty - cy;
      if (dx === 0 && dy === 0) return { x: cx, y: cy };
      if (n.isStartEnd) {
        const len = Math.hypot(dx, dy);
        return { x: cx + (dx / len) * 12, y: cy + (dy / len) * 12 };
      }
      const sx = Math.abs(dx) > 0 ? (n.w / 2) / Math.abs(dx) : Infinity;
      const sy = Math.abs(dy) > 0 ? (n.h / 2) / Math.abs(dy) : Infinity;
      const s = Math.min(sx, sy);
      return { x: cx + dx * s, y: cy + dy * s };
    };
    const p1 = getAnchor(a, b.x + b.w / 2, b.y + b.h / 2);
    const p2 = getAnchor(b, a.x + a.w / 2, a.y + a.h / 2);
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2;
    const lw = e.label ? approxTextWidth(e.label, 10.5) + 12 : 0;

    return `
      <line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="${theme.line}" stroke-width="1.35" marker-end="url(#st-arrow)" />
      ${e.label ? `<rect x="${mx - lw / 2}" y="${my - 9}" width="${lw}" height="18" rx="3" fill="${theme.bg}" fill-opacity="0.94" /><text x="${mx}" y="${my + 3.5}" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontSans}" font-size="10.5" font-weight="500">${escapeXml(e.label)}</text>` : ''}
    `;
  });

  const nodeSvg = nodes.map((n) => {
    const cx = n.x + n.w / 2;
    const cy = n.y + n.h / 2;
    if (n.isStartEnd) {
      if (n.id === '__terminal_start') {
        return `<circle cx="${cx}" cy="${cy}" r="11" fill="${theme.accent}" />`;
      }
      return `<circle cx="${cx}" cy="${cy}" r="12" fill="none" stroke="${theme.borderStrong}" stroke-width="2" /><circle cx="${cx}" cy="${cy}" r="6.5" fill="${theme.borderStrong}" />`;
    }
    return `
      <g>
        <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="12" fill="${theme.surface}" stroke="${theme.borderStrong}" stroke-width="1.4" />
        ${
          n.desc
            ? `<text x="${cx}" y="${n.y + 21}" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="12.5" font-weight="700">${escapeXml(n.label)}</text>
               <line x1="${n.x}" y1="${n.y + 30}" x2="${n.x + n.w}" y2="${n.y + 30}" stroke="${theme.border}" stroke-width="1" />
               <text x="${cx}" y="${n.y + 49}" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontSans}" font-size="10.5">${escapeXml(n.desc)}</text>`
            : `<text x="${cx}" y="${cy + 4}" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="12.5" font-weight="600">${escapeXml(n.label)}</text>`
        }
      </g>
    `;
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(width)}" height="${Math.ceil(height)}" viewBox="0 0 ${Math.ceil(width)} ${Math.ceil(height)}">
  <defs>
    <marker id="st-arrow" markerWidth="9" markerHeight="7" refX="8" refY="3.5" orient="auto">
      <polygon points="0 0, 9 3.5, 0 7" fill="${theme.line}" />
    </marker>
  </defs>
  <rect width="100%" height="100%" fill="${theme.bg}" rx="8" />
  ${title ? `<text x="${width / 2}" y="30" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="16" font-weight="700">${escapeXml(title)}</text>` : ''}
  ${edgeSvg.join('\n')}
  ${nodeSvg.join('\n')}
</svg>`;

  return {
    svg,
    width: Math.ceil(width),
    height: Math.ceil(height),
    elementCount: nodes.length + edges.length,
    title,
    diagnostics,
  };
}
