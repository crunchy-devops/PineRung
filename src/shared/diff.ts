import type { DiffLine } from './types.ts';

export function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  const oldLines = oldText.replace(/\r\n/g, '\n').split('\n');
  const newLines = newText.replace(/\r\n/g, '\n').split('\n');
  const m = oldLines.length;
  const n = newLines.length;

  // LCS dynamic programming table (fast for typical UML files < 1500 lines)
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      result.push({ type: 'equal', oldLine: i + 1, newLine: j + 1, content: oldLines[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: 'remove', oldLine: i + 1, newLine: null, content: oldLines[i] });
      i++;
    } else {
      result.push({ type: 'add', oldLine: null, newLine: j + 1, content: newLines[j] });
      j++;
    }
  }

  while (i < m) {
    result.push({ type: 'remove', oldLine: i + 1, newLine: null, content: oldLines[i] });
    i++;
  }
  while (j < n) {
    result.push({ type: 'add', oldLine: null, newLine: j + 1, content: newLines[j] });
    j++;
  }

  return result;
}

export function diffStats(lines: DiffLine[]): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of lines) {
    if (line.type === 'add') additions++;
    else if (line.type === 'remove') deletions++;
  }
  return { additions, deletions };
}
