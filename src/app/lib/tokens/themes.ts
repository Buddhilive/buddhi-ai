export type ThemeCategory = 'base' | 'accent';

export type ThemeName =
  | 'neutral'
  | 'stone'
  | 'zinc'
  | 'gray'
  | 'slate'
  | 'mauve'
  | 'olive'
  | 'red'
  | 'rose'
  | 'orange'
  | 'amber'
  | 'yellow'
  | 'lime'
  | 'green'
  | 'emerald'
  | 'teal'
  | 'cyan'
  | 'sky'
  | 'blue'
  | 'indigo'
  | 'violet'
  | 'purple'
  | 'fuchsia'
  | 'pink';

export interface ThemeDefinition {
  readonly name: ThemeName;
  readonly title: string;
  readonly category: ThemeCategory;
}

export const THEMES: readonly ThemeDefinition[] = [
  { name: 'neutral', title: 'Neutral', category: 'base' },
  { name: 'stone', title: 'Stone', category: 'base' },
  { name: 'zinc', title: 'Zinc', category: 'base' },
  { name: 'gray', title: 'Gray', category: 'base' },
  { name: 'slate', title: 'Slate', category: 'base' },
  { name: 'mauve', title: 'Mauve', category: 'base' },
  { name: 'olive', title: 'Olive', category: 'base' },
  { name: 'red', title: 'Red', category: 'accent' },
  { name: 'rose', title: 'Rose', category: 'accent' },
  { name: 'orange', title: 'Orange', category: 'accent' },
  { name: 'amber', title: 'Amber', category: 'accent' },
  { name: 'yellow', title: 'Yellow', category: 'accent' },
  { name: 'lime', title: 'Lime', category: 'accent' },
  { name: 'green', title: 'Green', category: 'accent' },
  { name: 'emerald', title: 'Emerald', category: 'accent' },
  { name: 'teal', title: 'Teal', category: 'accent' },
  { name: 'cyan', title: 'Cyan', category: 'accent' },
  { name: 'sky', title: 'Sky', category: 'accent' },
  { name: 'blue', title: 'Blue', category: 'accent' },
  { name: 'indigo', title: 'Indigo', category: 'accent' },
  { name: 'violet', title: 'Violet', category: 'accent' },
  { name: 'purple', title: 'Purple', category: 'accent' },
  { name: 'fuchsia', title: 'Fuchsia', category: 'accent' },
  { name: 'pink', title: 'Pink', category: 'accent' },
];
