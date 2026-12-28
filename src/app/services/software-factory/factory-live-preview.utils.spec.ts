import { describe, expect, it } from 'vitest';
import {
  buildFactoryLivePreview,
  FACTORY_PREVIEW_MESSAGE_TYPE,
  resolveRelativeVfsPath,
  stripErasableTypeScript,
} from './factory-live-preview.utils';
import type { FactoryFileRecord } from './factory.types';

function makeFile(path: string, content: string, language = 'typescript'): FactoryFileRecord {
  return {
    id: `f:${path}`,
    projectId: 'p1',
    path,
    language,
    content,
    astStatus: 'valid',
    verified: true,
    updatedAt: 1,
  };
}

describe('factory-live-preview.utils', () => {
  describe('resolveRelativeVfsPath', () => {
    it('resolves relative sibling, parent, and root paths', () => {
      expect(resolveRelativeVfsPath('src/app/main.ts', './utils.ts')).toBe('src/app/utils.ts');
      expect(resolveRelativeVfsPath('src/app/main.ts', '../shared/types.ts')).toBe(
        'src/shared/types.ts',
      );
      expect(resolveRelativeVfsPath('src/app/main.ts', '/styles/main.css?v=1')).toBe(
        'styles/main.css',
      );
    });
  });

  describe('stripErasableTypeScript', () => {
    it('strips interfaces, type aliases, import types, annotations, and preserves comparisons and strings', () => {
      const ts = `
import type { Store } from './types.ts';
import { type Helper, createItem } from './helpers.ts';

export interface CounterState {
  readonly count: number;
}

export type Mode = 'fast' | 'safe';

export function increment(value: number, step: number = 1): number {
  const label: string = "a: number -> not stripped";
  const ok: boolean = value < 10 && step > 0;
  return ok ? (value + step) as number : value;
}
`;
      const js = stripErasableTypeScript(ts);
      expect(js).not.toContain('import type');
      expect(js).not.toContain('interface CounterState');
      expect(js).not.toContain('type Mode');
      expect(js).toContain("import { createItem } from './helpers.ts'");
      expect(js).toContain('export function increment(value, step = 1)');
      expect(js).toContain('const label = "a: number -> not stripped"');
      expect(js).toContain('value < 10 && step > 0');
      expect(js).not.toContain('as number');
    });
  });

  describe('buildFactoryLivePreview', () => {
    it('returns empty mode when no files exist', () => {
      const res = buildFactoryLivePreview([]);
      expect(res.mode).toBe('empty');
      expect(res.entryPath).toBeNull();
      expect(res.srcdoc).toBe('');
    });

    it('inlines local CSS, boots ES modules with importmap, and injects console bridge for HTML apps', () => {
      const files: FactoryFileRecord[] = [
        makeFile(
          'index.html',
          '<!doctype html><html><head><link rel="stylesheet" href="./styles.css"></head><body><div id="app"></div><script type="module" src="./src/main.ts"></script></body></html>',
          'html',
        ),
        makeFile('styles.css', 'body { color: teal; }', 'css'),
        makeFile(
          'src/main.ts',
          `import { greet } from './greet.ts';\ndocument.getElementById('app')!.textContent = greet('World');`,
          'typescript',
        ),
        makeFile(
          'src/greet.ts',
          `export function greet(name: string): string { return 'Hello ' + name; }`,
          'typescript',
        ),
      ];

      const res = buildFactoryLivePreview(files);
      expect(res.mode).toBe('html-app');
      expect(res.entryPath).toBe('index.html');
      expect(res.warnings).toEqual([]);
      expect(res.srcdoc).toContain('<style data-vfs-path="styles.css">');
      expect(res.srcdoc).toContain('body { color: teal; }');
      expect(res.srcdoc).toContain('@vfs/src/main.ts');
      expect(res.srcdoc).toContain('@vfs/src/greet.ts');
      expect(res.srcdoc).toContain(FACTORY_PREVIEW_MESSAGE_TYPE);
    });

    it('falls back to module-sandbox mode for TypeScript/JS library projects without HTML', () => {
      const files: FactoryFileRecord[] = [
        makeFile('src/math.ts', 'export function add(a: number, b: number): number { return a + b; }'),
        makeFile('src/index.ts', "export { add } from './math.ts';"),
      ];

      const res = buildFactoryLivePreview(files);
      expect(res.mode).toBe('module-sandbox');
      expect(res.entryPath).toBe('src/index.ts');
      expect(res.srcdoc).toContain('@vfs/src/index.ts');
      expect(res.srcdoc).toContain('@vfs/src/math.ts');
      expect(res.srcdoc).toContain('Module Exports');
    });

    it('supports SVG and Markdown entries and warns on non-browser runtimes', () => {
      const svgRes = buildFactoryLivePreview([
        makeFile('logo.svg', '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>', 'xml'),
      ]);
      expect(svgRes.mode).toBe('svg');
      expect(svgRes.srcdoc).toContain('<circle cx="5" cy="5" r="4"/>');

      const mdRes = buildFactoryLivePreview([makeFile('README.md', '# Hello\n\nWorld', 'markdown')]);
      expect(mdRes.mode).toBe('markdown');
      expect(mdRes.entryPath).toBe('README.md');

      const pyRes = buildFactoryLivePreview([makeFile('main.py', 'print("hi")', 'python')]);
      expect(pyRes.mode).toBe('empty');
      expect(pyRes.warnings.length).toBeGreaterThan(0);
    });
  });
});
