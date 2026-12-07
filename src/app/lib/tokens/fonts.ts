export type FontType = 'sans' | 'mono' | 'serif';

export type FontName =
  | 'inter'
  | 'geist'
  | 'noto-sans'
  | 'ibm-plex-sans'
  | 'jetbrains-mono'
  | 'geist-mono'
  | 'merriweather'
  | 'source-serif-4';

export interface FontDefinition {
  readonly name: FontName;
  readonly title: string;
  readonly type: FontType;
  readonly family: string;
  readonly variable: string;
}

export const FONT_DEFINITIONS: readonly FontDefinition[] = [
  {
    name: 'inter',
    title: 'Inter',
    type: 'sans',
    family: 'Inter, ui-sans-serif, system-ui, sans-serif',
    variable: '--font-sans',
  },
  {
    name: 'geist',
    title: 'Geist',
    type: 'sans',
    family: '"Geist", Inter, ui-sans-serif, system-ui, sans-serif',
    variable: '--font-sans',
  },
  {
    name: 'noto-sans',
    title: 'Noto Sans',
    type: 'sans',
    family: '"Noto Sans", ui-sans-serif, system-ui, sans-serif',
    variable: '--font-sans',
  },
  {
    name: 'ibm-plex-sans',
    title: 'IBM Plex Sans',
    type: 'sans',
    family: '"IBM Plex Sans", ui-sans-serif, system-ui, sans-serif',
    variable: '--font-sans',
  },
  {
    name: 'jetbrains-mono',
    title: 'JetBrains Mono',
    type: 'mono',
    family: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
    variable: '--font-mono',
  },
  {
    name: 'geist-mono',
    title: 'Geist Mono',
    type: 'mono',
    family: '"Geist Mono", ui-monospace, SFMono-Regular, monospace',
    variable: '--font-mono',
  },
  {
    name: 'merriweather',
    title: 'Merriweather',
    type: 'serif',
    family: 'Merriweather, ui-serif, Georgia, serif',
    variable: '--font-serif',
  },
  {
    name: 'source-serif-4',
    title: 'Source Serif 4',
    type: 'serif',
    family: '"Source Serif 4", ui-serif, Georgia, serif',
    variable: '--font-serif',
  },
];
