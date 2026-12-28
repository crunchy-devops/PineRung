import type { DiagramSyntaxDiagnostic } from '../../shared/types.ts';
import type { DiagramTheme } from './theme.ts';
import { approxTextWidth, escapeXml, extractTitle, stripQuotes } from './utils.ts';

type CompKind = 'component' | 'database' | 'cloud' | 'node' | 'interface' | 'queue' | 'folder' | 'actor';

interface CompNode {
  id: string;
  label: string;
  kind: CompKind;
  pkg?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CompEdge {
  from: string;
  to: string;
  label: string;
  dashed: boolean;
  bidir: boolean;
}

export function renderComponentDiagram(source: string, theme: DiagramTheme) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const title = extractTitle(source);
  const nodes: CompNode[] = [];
  const nodeMap = new Map<string, CompNode>();
  const edges: CompEdge[] = [];
  const packages: Array<{ name: string; nodes: string[] }> = [];
  const diagnostics: DiagramSyntaxDiagnostic[] = [];

  const ensureNode = (rawId: string, label?: string, kind: CompKind = 'component', pkg?: string): CompNode => {
    const id = stripQuotes(rawId.trim()).replace(/^\[|\]$/g, '');
    let n = nodeMap.get(id);
    if (!n) {
      n = { id, label: label ? stripQuotes(label).replace(/^\[|\]$/g, '') : id, kind, pkg, x: 0, y: 0, w: 150, h: 52 };
      nodes.push(n);
      nodeMap.set(id, n);
      if (pkg) {
        const p = packages.find((item) => item.name === pkg);
        if (p && !p.nodes.includes(id)) p.nodes.push(id);
      }
    } else {
      if (label) n.label = stripQuotes(label).replace(/^\[|\]$/g, '');
      if (kind !== 'component') n.kind = kind;
      if (pkg && !n.pkg) {
        n.pkg = pkg;
        const p = packages.find((item) => item.name === pkg);
        if (p && !p.nodes.includes(id)) p.nodes.push(id);
      }
    }
    return n;
  };

  let activePkg: string | undefined;

  lines.forEach((raw, idx) => {
    const lineNum = idx + 1;
    const t = raw.trim();
    if (
      !t ||
      t.startsWith("'") ||
      /^@start/i.test(t) ||
      /^@end/i.test(t) ||
      /^title\s+/i.test(t) ||
      /^skinparam\b/i.test(t)
    ) {
      return;
    }

    const pkgMatch = t.match(/^(package|node|frame|folder|cloud)\s+(?:"([^"]+)"|(\S+))\s*\{$/i);
    if (pkgMatch) {
      const name = pkgMatch[2] || pkgMatch[3];
      activePkg = name;
      packages.push({ name, nodes: [] });
      return;
    }

    if (t === '}' && activePkg) {
      activePkg = undefined;
      return;
    }

    const edgeMatch = t.match(
      /^(\[[^\]]+\]|"[^"]+"|[^\s<>\-:]+)\s*(<-->|<->|-->|->|\.\.>|<\.\.|\.\.)\s*(\[[^\]]+\]|"[^"]+"|[^\s:]+)(?:\s*:\s*(.*))?$/
    );
    if (edgeMatch) {
      const from = stripQuotes(edgeMatch[1]).replace(/^\[|\]$/g, '');
      const op = edgeMatch[2];
      const to = stripQuotes(edgeMatch[3]).replace(/^\[|\]$/g, '');
      const label = (edgeMatch[4] || '').trim();
      ensureNode(from, undefined, 'component', activePkg);
      ensureNode(to, undefined, 'component', activePkg);
      edges.push({ from, to, label, dashed: op.includes('..'), bidir: op.startsWith('<') && op.endsWith('>') });
      return;
    }

    const declMatch = t.match(
      /^(component|database|cloud|node|interface|queue|folder|actor)\s+(?:"([^"]+)"|\[([^\]]+)\]|(\S+))(?:\s+as\s+(\w+))?$/i
    );
    if (declMatch) {
      const kind = declMatch[1].toLowerCase() as CompKind;
      const label = declMatch[2] || declMatch[3] || declMatch[4];
      const alias = declMatch[5] || label;
      ensureNode(alias, label, kind, activePkg);
      return;
    }

    const bracketDecl = t.match(/^\[([^\]]+)\](?:\s+as\s+(\w+))?$/);
    if (bracketDecl) {
      const label = bracketDecl[1];
      const alias = bracketDecl[2] || label;
      ensureNode(alias, label, 'component', activePkg);
      return;
    }

    if (t.includes('-->')) {
      diagnostics.push({ line: lineNum, severity: 'warning', message: `Could not parse relation: "${t.slice(0, 40)}"` });
    }
  });

  if (nodes.length === 0) {
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="160" viewBox="0 0 520 160">
        <rect width="520" height="160" rx="8" fill="${theme.bg}" />
        <text x="260" y="76" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontSans}" font-size="14" font-weight="500">Empty component diagram</text>
        <text x="260" y="98" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontMono}" font-size="12">Try: [Web App] --> [Go API]</text>
      </svg>`,
      width: 520,
      height: 160,
      elementCount: 0,
      title,
      diagnostics,
    };
  }

  for (const n of nodes) {
    const lw = approxTextWidth(n.label, 12.5);
    n.w = Math.max(146, Math.min(230, lw + 42));
    n.h = n.kind === 'database' ? 62 : 52;
  }

  // Group into columns by package or topology level
  const inDeg = new Map<string, number>();
  nodes.forEach((n) => inDeg.set(n.id, 0));
  for (const e of edges) inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);

  const ordered = [...nodes].sort((a, b) => (inDeg.get(a.id) ?? 0) - (inDeg.get(b.id) ?? 0));
  const cols = ordered.length <= 2 ? ordered.length : ordered.length <= 4 ? 2 : 3;
  const rows: CompNode[][] = [];
  for (let i = 0; i < ordered.length; i += cols) rows.push(ordered.slice(i, i + cols));

  const gapX = 96;
  const gapY = 72;
  const padX = 64;
  const titleOffset = title ? 48 : 24;
  const rowWidths = rows.map((r) => r.reduce((a, n) => a + n.w, 0) + gapX * Math.max(0, r.length - 1));
  const width = Math.max(600, Math.max(...rowWidths) + padX * 2);

  let y = titleOffset + 24;
  rows.forEach((row, idx) => {
    const rw = rowWidths[idx];
    let x = (width - rw) / 2;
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

  // Package bounds
  const pkgSvg = packages.map((pkg) => {
    const members = pkg.nodes.map((id) => nodeMap.get(id)).filter((n): n is CompNode => Boolean(n));
    if (members.length === 0) return '';
    const minX = Math.min(...members.map((m) => m.x)) - 22;
    const minY = Math.min(...members.map((m) => m.y)) - 34;
    const maxX = Math.max(...members.map((m) => m.x + m.w)) + 22;
    const maxY = Math.max(...members.map((m) => m.y + m.h)) + 20;
    return `
      <rect x="${minX}" y="${minY}" width="${maxX - minX}" height="${maxY - minY}" rx="8" fill="${theme.groupBg}" stroke="${theme.groupBorder}" stroke-width="1.2" stroke-dasharray="6,4" />
      <text x="${minX + 12}" y="${minY + 18}" fill="${theme.accentText}" font-family="${theme.fontMono}" font-size="11" font-weight="600">${escapeXml(pkg.name)}</text>
    `;
  });

  const edgeSvg = edges.map((e) => {
    const a = nodeMap.get(e.from);
    const b = nodeMap.get(e.to);
    if (!a || !b) return '';
    const getAnchor = (n: CompNode, tx: number, ty: number) => {
      const cx = n.x + n.w / 2;
      const cy = n.y + n.h / 2;
      const dx = tx - cx;
      const dy = ty - cy;
      if (dx === 0 && dy === 0) return { x: cx, y: cy };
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
      <line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="${theme.line}" stroke-width="1.35" ${e.dashed ? 'stroke-dasharray="5,4"' : ''} ${e.bidir ? 'marker-start="url(#cmp-arrow-s)"' : ''} marker-end="url(#cmp-arrow)" />
      ${e.label ? `<rect x="${mx - lw / 2}" y="${my - 9}" width="${lw}" height="18" rx="3" fill="${theme.bg}" fill-opacity="0.94" /><text x="${mx}" y="${my + 3.5}" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontSans}" font-size="10.5" font-weight="500">${escapeXml(e.label)}</text>` : ''}
    `;
  });

  const nodeSvg = nodes.map((n) => {
    if (n.kind === 'database') {
      const cx = n.x + n.w / 2;
      return `
        <g>
          <path d="M ${n.x} ${n.y + 10} A ${n.w / 2} 9 0 0 1 ${n.x + n.w} ${n.y + 10} L ${n.x + n.w} ${n.y + n.h - 10} A ${n.w / 2} 9 0 0 1 ${n.x} ${n.y + n.h - 10} Z" fill="${theme.surface}" stroke="${theme.borderStrong}" stroke-width="1.4" />
          <ellipse cx="${cx}" cy="${n.y + 10}" rx="${n.w / 2}" ry="9" fill="${theme.surfaceAlt}" stroke="${theme.borderStrong}" stroke-width="1.4" />
          <text x="${cx}" y="${n.y + n.h / 2 + 8}" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="12.5" font-weight="600">${escapeXml(n.label)}</text>
        </g>
      `;
    }
    if (n.kind === 'cloud') {
      return `
        <g>
          <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="22" fill="${theme.accentSoft}" stroke="${theme.accent}" stroke-width="1.4" stroke-dasharray="4,2" />
          <text x="${n.x + n.w / 2}" y="${n.y + n.h / 2 + 4}" text-anchor="middle" fill="${theme.accentText}" font-family="${theme.fontSans}" font-size="12.5" font-weight="600">${escapeXml(n.label)}</text>
        </g>
      `;
    }
    return `
      <g>
        <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="6" fill="${theme.surface}" stroke="${theme.borderStrong}" stroke-width="1.35" />
        <rect x="${n.x - 6}" y="${n.y + 11}" width="12" height="7" rx="1.5" fill="${theme.surfaceAlt}" stroke="${theme.borderStrong}" stroke-width="1.1" />
        <rect x="${n.x - 6}" y="${n.y + 23}" width="12" height="7" rx="1.5" fill="${theme.surfaceAlt}" stroke="${theme.borderStrong}" stroke-width="1.1" />
        <text x="${n.x + n.w / 2 + 4}" y="${n.y + n.h / 2 + 4}" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="12.5" font-weight="600">${escapeXml(n.label)}</text>
      </g>
    `;
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(width)}" height="${Math.ceil(height)}" viewBox="0 0 ${Math.ceil(width)} ${Math.ceil(height)}">
  <defs>
    <marker id="cmp-arrow" markerWidth="9" markerHeight="7" refX="8" refY="3.5" orient="auto">
      <polygon points="0 0, 9 3.5, 0 7" fill="${theme.line}" />
    </marker>
    <marker id="cmp-arrow-s" markerWidth="9" markerHeight="7" refX="1" refY="3.5" orient="auto">
      <polygon points="9 0, 0 3.5, 9 7" fill="${theme.line}" />
    </marker>
  </defs>
  <rect width="100%" height="100%" fill="${theme.bg}" rx="8" />
  ${title ? `<text x="${width / 2}" y="30" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="16" font-weight="700">${escapeXml(title)}</text>` : ''}
  ${pkgSvg.join('\n')}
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
