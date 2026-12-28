import type { DiagramType, PromptDirective } from '../../shared/types.ts';

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function stripQuotes(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

export function approxTextWidth(text: string, fontSize = 12, mono = false): number {
  const factor = mono ? 0.61 : 0.56;
  return text.length * fontSize * factor;
}

export function wrapText(text: string, maxChars: number): string[] {
  const explicit = text.replace(/\\n/g, '\n').split('\n');
  const lines: string[] = [];
  for (const part of explicit) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      if ((current + ' ' + words[i]).length <= maxChars) {
        current += ' ' + words[i];
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

export function extractPrompts(source: string): PromptDirective[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const prompts: PromptDirective[] = [];
  const regex = /^\s*'\s*@prompt(?:\[(system|feature|constraint|test)\])?(?:\s+([^:]+))?\s*:\s*(.+)$/i;

  lines.forEach((raw, idx) => {
    const m = raw.match(regex);
    if (m) {
      const roleRaw = (m[1] || 'feature').toLowerCase();
      const role: PromptDirective['role'] =
        roleRaw === 'system' || roleRaw === 'constraint' || roleRaw === 'test'
          ? roleRaw
          : 'feature';
      const target = (m[2] || 'Diagram').trim();
      const text = m[3].trim();
      prompts.push({
        id: `prompt-${idx + 1}`,
        target,
        role,
        text,
        line: idx + 1,
      });
    }
  });
  return prompts;
}

export function detectDiagramType(source: string): DiagramType {
  const lower = source.toLowerCase();
  if (/@startmindmap/i.test(source)) return 'mindmap';

  const lines = source
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("'") && !l.startsWith('@'));

  const joined = lines.join('\n');

  if (/\bentity\s+["']?[\w\s]+["']?\s*(?:as\s+\w+\s*)?\{/i.test(joined) || /\|\|--|\}o--|--o\{|--\|\{/i.test(joined)) {
    return 'er';
  }
  if (/^\s*(class|interface|abstract\s+class|abstract|enum)\s+/im.test(joined) || /<\|--|\*--|o--|<\|\.\./.test(joined)) {
    return 'class';
  }
  if (/^\s*\[\*\]\s*-->|-->\s*\[\*\]/im.test(joined) || /^\s*state\s+["']?[\w\s]+["']?/im.test(joined)) {
    return 'state';
  }
  if (/^\s*\|(?:#[a-zA-Z0-9]+\|)?[^|]+\|\s*$/m.test(joined)) {
    return 'activity';
  }
  if (
    /^\s*start\s*$/im.test(joined) &&
    (/^\s*:[^;]+;/im.test(joined) || /^\s*if\s*\(.+\)\s*then/im.test(joined) || /^\s*stop\s*$/im.test(joined))
  ) {
    return 'activity';
  }
  if (
    /^\s*:[^;]+;/im.test(joined) &&
    (/^\s*if\s*\(.+\)\s*then/im.test(joined) || /^\s*while\s*\(/im.test(joined) || /^\s*repeat\b/im.test(joined))
  ) {
    return 'activity';
  }
  if (
    /^\s*(participant|actor|boundary|control|entity|collections|queue)\s+/im.test(joined) ||
    /->|-->|->>|-->>/.test(joined) && !/^\s*\[[^\]]+\]\s*(?:-->|\.\.>|->)/im.test(joined) && !/^\s*(component|database|cloud|node|folder|package)\s+/im.test(joined)
  ) {
    if (/^\s*(component|database|cloud|node|folder|package|frame)\s+["'\[]/im.test(joined) || /^\s*\[[^\]]+\]/im.test(joined)) {
      if (!/^\s*(participant|actor)\s+/im.test(joined)) {
        return 'component';
      }
    }
    if (lower.includes('autonumber') || /^\s*(alt|opt|loop)\s+/im.test(joined) || /->|-->|->>/.test(joined)) {
      return 'sequence';
    }
  }
  if (
    /^\s*(component|database|cloud|node|folder|package|frame|interface)\s+/im.test(joined) ||
    /^\s*\[[^\]]+\]/im.test(joined)
  ) {
    return 'component';
  }
  return 'sequence';
}

export function extractTitle(source: string): string | undefined {
  const m = source.match(/^\s*title\s+(.+)$/im);
  return m ? stripQuotes(m[1].trim()) : undefined;
}
