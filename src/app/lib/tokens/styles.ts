export type StyleName =
  | 'vega'
  | 'nova'
  | 'maia'
  | 'lyra'
  | 'luma'
  | 'mira'
  | 'rhea'
  | 'sera';

export interface StylePreset {
  readonly name: StyleName;
  readonly title: string;
  readonly description: string;
}

export const STYLE_PRESETS: readonly StylePreset[] = [
  { name: 'vega', title: 'Vega', description: 'Classic Shadcn UI look with balanced radius and spacing.' },
  { name: 'nova', title: 'Nova', description: 'Compact layout with tighter spacing and subtle corners.' },
  { name: 'maia', title: 'Maia', description: 'Soft, generous pill-leaning radii and airy padding.' },
  { name: 'lyra', title: 'Lyra', description: 'Sharp, boxy geometry with crisp 0px–2px corners.' },
  { name: 'luma', title: 'Luma', description: 'Refined rounded surfaces with gentle elevation.' },
  { name: 'mira', title: 'Mira', description: 'Dense utilitarian controls built for data-rich UIs.' },
  { name: 'rhea', title: 'Rhea', description: 'Balanced editorial proportions with warm contrast.' },
  { name: 'sera', title: 'Sera', description: 'Lightweight minimal chrome with crisp hairline borders.' },
];
