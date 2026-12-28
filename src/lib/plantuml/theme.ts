export type DiagramThemeKey = 'architectural' | 'dark' | 'blueprint' | 'paper';

export interface DiagramTheme {
  key: DiagramThemeKey;
  label: string;
  bg: string;
  surface: string;
  surfaceAlt: string;
  surfaceAccent: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  line: string;
  noteBg: string;
  noteBorder: string;
  noteText: string;
  groupBg: string;
  groupBorder: string;
  groupLabelBg: string;
  danger: string;
  amber: string;
  fontSans: string;
  fontMono: string;
}

export const DIAGRAM_THEMES: Record<DiagramThemeKey, DiagramTheme> = {
  architectural: {
    key: 'architectural',
    label: 'Pine Light',
    bg: '#ffffff',
    surface: '#f8faf9',
    surfaceAlt: '#eff4f1',
    surfaceAccent: '#e2f0e9',
    border: '#cbd5d0',
    borderStrong: '#1e6b4f',
    text: '#111815',
    textMuted: '#53645d',
    accent: '#1e6b4f',
    accentSoft: '#e5f2ec',
    accentText: '#134d38',
    line: '#3b4f47',
    noteBg: '#fef9e7',
    noteBorder: '#d4b460',
    noteText: '#4a3a10',
    groupBg: 'rgba(30, 107, 79, 0.035)',
    groupBorder: '#8da99d',
    groupLabelBg: '#e5f2ec',
    danger: '#b91c1c',
    amber: '#b45309',
    fontSans: '"DM Sans", "Plus Jakarta Sans", system-ui, sans-serif',
    fontMono: '"JetBrains Mono", ui-monospace, monospace',
  },
  dark: {
    key: 'dark',
    label: 'Slate Dark',
    bg: '#111618',
    surface: '#192023',
    surfaceAlt: '#1f282c',
    surfaceAccent: '#1b3129',
    border: '#334047',
    borderStrong: '#3ca379',
    text: '#edf2f0',
    textMuted: '#98a8a2',
    accent: '#3ca379',
    accentSoft: '#19352b',
    accentText: '#7ad8b1',
    line: '#8ba09a',
    noteBg: '#2b2618',
    noteBorder: '#8c7432',
    noteText: '#f0dfad',
    groupBg: 'rgba(60, 163, 121, 0.05)',
    groupBorder: '#435e54',
    groupLabelBg: '#1c332b',
    danger: '#f87171',
    amber: '#fbbf24',
    fontSans: '"DM Sans", "Plus Jakarta Sans", system-ui, sans-serif',
    fontMono: '"JetBrains Mono", ui-monospace, monospace',
  },
  blueprint: {
    key: 'blueprint',
    label: 'Blueprint',
    bg: '#0c2340',
    surface: '#123055',
    surfaceAlt: '#183c69',
    surfaceAccent: '#1e4a80',
    border: '#4f7db3',
    borderStrong: '#a7cdf7',
    text: '#f1f7fe',
    textMuted: '#a6c1e0',
    accent: '#7cc0ff',
    accentSoft: '#1b4170',
    accentText: '#e1f0ff',
    line: '#9bc4f0',
    noteBg: '#193e69',
    noteBorder: '#7cc0ff',
    noteText: '#e8f3ff',
    groupBg: 'rgba(124, 192, 255, 0.06)',
    groupBorder: '#5d8dc4',
    groupLabelBg: '#1b4373',
    danger: '#ff9b9b',
    amber: '#ffd166',
    fontSans: '"DM Sans", "Plus Jakarta Sans", system-ui, sans-serif',
    fontMono: '"JetBrains Mono", ui-monospace, monospace',
  },
  paper: {
    key: 'paper',
    label: 'Draft Paper',
    bg: '#fcfbf7',
    surface: '#f5f2ea',
    surfaceAlt: '#ebe6da',
    surfaceAccent: '#e2dcd0',
    border: '#b8b09c',
    borderStrong: '#3b3528',
    text: '#221f17',
    textMuted: '#635b49',
    accent: '#2c4c3b',
    accentSoft: '#e4ebe5',
    accentText: '#1e382a',
    line: '#453e30',
    noteBg: '#f6edd5',
    noteBorder: '#bfa66a',
    noteText: '#473818',
    groupBg: 'rgba(69, 62, 48, 0.03)',
    groupBorder: '#a39982',
    groupLabelBg: '#ebe6da',
    danger: '#9f2a2a',
    amber: '#8a5a10',
    fontSans: '"DM Sans", "Plus Jakarta Sans", system-ui, sans-serif',
    fontMono: '"JetBrains Mono", ui-monospace, monospace',
  },
};
