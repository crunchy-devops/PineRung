import type { DiagramSyntaxDiagnostic } from '../../shared/types.ts';
import type { DiagramTheme } from './theme.ts';
import { approxTextWidth, escapeXml, extractTitle } from './utils.ts';

interface MindNode {
  label: string;
  level: number;
  side: 'right' | 'left';
  children: MindNode[];
  x: number;
  y: number;
  w: number;
  h: number;
}

export function renderMindmapDiagram(source: string, theme: DiagramTheme) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const title = extractTitle(source);
  const diagnostics: DiagramSyntaxDiagnostic[] = [];

  let root: MindNode | null = null;
  const stack: MindNode[] = [];

  lines.forEach((raw) => {
    const t = raw.trim();
    if (!t || t.startsWith("'") || /^@start/i.test(t) || /^@end/i.test(t) || /^title\s+/i.test(t)) return;
    const m = t.match(/^([*+\-]+)\s+(.+)$/);
    if (!m) return;
    const marker = m[1];
    const level = marker.length;
    const side: 'right' | 'left' = marker.startsWith('-') ? 'left' : 'right';
    const label = m[2].trim();
    const w = Math.max(96, Math.min(220, approxTextWidth(label, 12) + 28));
    const node: MindNode = { label, level, side, children: [], x: 0, y: 0, w, h: 34 };

    if (!root || level === 1) {
      root = node;
      stack.length = 0;
      stack.push(node);
    } else {
      while (stack.length >= level) stack.pop();
      const parent = stack[stack.length - 1] ?? root;
      parent.children.push(node);
      stack.push(node);
    }
  });

  if (!root) {
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="160" viewBox="0 0 520 160">
        <rect width="520" height="160" rx="8" fill="${theme.bg}" />
        <text x="260" y="76" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontSans}" font-size="14" font-weight="500">Empty mindmap</text>
        <text x="260" y="98" text-anchor="middle" fill="${theme.textMuted}" font-family="${theme.fontMono}" font-size="12">Try: * PineRung / ** Studio</text>
      </svg>`,
      width: 520,
      height: 160,
      elementCount: 0,
      title,
      diagnostics,
    };
  }

  const r = root as MindNode;
  const leafHeight = (n: MindNode): number => {
    if (n.children.length === 0) return n.h + 14;
    return n.children.reduce((acc, c) => acc + leafHeight(c), 0);
  };

  let count = 0;
  const edges: string[] = [];
  const boxes: string[] = [];

  const layout = (n: MindNode, x: number, centerY: number) => {
    count++;
    n.x = x;
    n.y = centerY - n.h / 2;
    const isRoot = n.level === 1;
    boxes.push(`
      <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${isRoot ? 10 : 6}" fill="${isRoot ? theme.accent : theme.surface}" stroke="${isRoot ? theme.accent : theme.borderStrong}" stroke-width="${isRoot ? 1.8 : 1.25}" />
      <text x="${n.x + n.w / 2}" y="${centerY + 4}" text-anchor="middle" fill="${isRoot ? '#ffffff' : theme.text}" font-family="${theme.fontSans}" font-size="${isRoot ? 13 : 11.5}" font-weight="${isRoot ? 700 : 500}">${escapeXml(n.label)}</text>
    `);

    if (n.children.length === 0) return;
    const totalH = n.children.reduce((acc, c) => acc + leafHeight(c), 0);
    let curY = centerY - totalH / 2;
    for (const c of n.children) {
      const ch = leafHeight(c);
      const childCY = curY + ch / 2;
      const childX = n.x + n.w + 58;
      const x1 = n.x + n.w;
      const y1 = centerY;
      const x2 = childX;
      const y2 = childCY;
      const cx = (x1 + x2) / 2;
      edges.push(`<path d="M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}" fill="none" stroke="${theme.borderStrong}" stroke-width="1.35" />`);
      layout(c, childX, childCY);
      curY += ch;
    }
  };

  const totalH = Math.max(220, leafHeight(r) + 96);
  const titleOffset = title ? 36 : 12;
  layout(r, 48, titleOffset + (totalH - titleOffset) / 2);

  // Measure rightmost bound
  let maxX = 560;
  const scan = (n: MindNode) => {
    maxX = Math.max(maxX, n.x + n.w + 54);
    n.children.forEach(scan);
  };
  scan(r);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(maxX)}" height="${Math.ceil(totalH)}" viewBox="0 0 ${Math.ceil(maxX)} ${Math.ceil(totalH)}">
  <rect width="100%" height="100%" fill="${theme.bg}" rx="8" />
  ${title ? `<text x="${maxX / 2}" y="28" text-anchor="middle" fill="${theme.text}" font-family="${theme.fontSans}" font-size="16" font-weight="700">${escapeXml(title)}</text>` : ''}
  ${edges.join('\n')}
  ${boxes.join('\n')}
</svg>`;

  return {
    svg,
    width: Math.ceil(maxX),
    height: Math.ceil(totalH),
    elementCount: count,
    title,
    diagnostics,
  };
}
