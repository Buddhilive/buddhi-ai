import { describe, expect, it } from 'vitest';
import {
  buildFactoryLivePreview,
  FACTORY_PREVIEW_MESSAGE_TYPE,
  previewEntryToRouteLabel,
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

    it('builds Next.js 16 preview with ESM React 19 (no broken UMD), ErrorBoundary, layout, router, and shims', () => {
      const files: FactoryFileRecord[] = [
        makeFile(
          'src/app/globals.css',
          '@tailwind base;\n@tailwind utilities;\n@import "tailwindcss";\nbody { font-family: sans-serif; }',
          'css',
        ),
        makeFile(
          'src/app/layout.tsx',
          `import './globals.css';\nexport default function RootLayout({ children }: { children: React.ReactNode }) {\n  return <html lang="en"><body className="bg-slate-900">{children}</body></html>;\n}`,
          'tsx',
        ),
        makeFile(
          'src/app/page.tsx',
          `'use client';\nimport { useState } from 'react';\nimport Link from 'next/link';\nexport default function HomePage() {\n  const [count, setCount] = useState(0);\n  return <main><button onClick={() => setCount(count + 1)}>{count}</button><Link href="/about">About</Link></main>;\n}`,
          'tsx',
        ),
        makeFile(
          'src/app/about/page.tsx',
          `export default async function AboutPage() {\n  return <div>About</div>;\n}`,
          'tsx',
        ),
        makeFile(
          'src/app/api/ping/route.ts',
          `import { NextResponse } from 'next/server';\nexport async function GET() { return NextResponse.json({ ok: true }); }`,
          'typescript',
        ),
      ];

      const res = buildFactoryLivePreview(files);
      expect(res.mode).toBe('nextjs-app');
      expect(res.entryPath).toBe('src/app/page.tsx');
      // Only navigable Next.js page routes should appear in availableEntries (no layout/config/api files)
      expect(res.availableEntries).toEqual(['src/app/page.tsx', 'src/app/about/page.tsx']);
      expect(previewEntryToRouteLabel('src/app/page.tsx')).toBe('/');
      expect(previewEntryToRouteLabel('src/app/about/page.tsx')).toBe('/about');
      expect(previewEntryToRouteLabel('src/pages/index.tsx')).toBe('/');
      expect(previewEntryToRouteLabel('src/App.tsx')).toBe('/');

      // Must NOT reference removed React 19 UMD builds
      expect(res.srcdoc).not.toContain('react@19/umd');
      expect(res.srcdoc).not.toContain('react-dom@19/umd');

      // Must load React 19 ESM with fallback and wrap in PreviewErrorBoundary + PageRunner
      expect(res.srcdoc).toContain('https://esm.sh/react@19');
      expect(res.srcdoc).toContain('https://cdn.jsdelivr.net/npm/react@19/+esm');
      expect(res.srcdoc).toContain('PreviewErrorBoundary');
      expect(res.srcdoc).toContain('function PageRunner');
      expect(res.srcdoc).toContain('isAsyncFunction');

      // Must include sandbox storage fallback, layout/router support, /api fetch interceptor, and shims
      expect(res.srcdoc).toContain('createMemoryStorage');
      expect(res.srcdoc).toContain('next/image');
      expect(res.srcdoc).toContain('next/font/google');
      expect(res.srcdoc).toContain('next/server');
      expect(res.srcdoc).toContain('lucide-react');
      expect(res.srcdoc).toContain('apiRoutes');

      // Must strip both @tailwind and @import "tailwindcss"
      expect(res.srcdoc).not.toContain('@tailwind base;');
      expect(res.srcdoc).not.toContain('@import "tailwindcss";');
      expect(res.srcdoc).toContain('body { font-family: sans-serif; }');

      // Every inline <script> block in srcdoc must parse with zero JS syntax errors
      const scriptBlocks = Array.from(
        res.srcdoc.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi),
      );
      expect(scriptBlocks.length).toBe(2);
      for (const [, attrs, body] of scriptBlocks) {
        const isModule = /type=["']module["']/i.test(attrs);
        expect(() =>
          isModule ? new Function(`return (async () => {\n${body}\n});`) : new Function(body),
        ).not.toThrow();
      }
    });

    it('excludes config/utility files from Next.js preview entries and supports Pages Router & React App entries', () => {
      const starterLike: FactoryFileRecord[] = [
        makeFile('next.config.mjs', 'export default {};', 'javascript'),
        makeFile('tailwind.config.ts', 'export default {};', 'typescript'),
        makeFile('src/app/layout.tsx', 'export default function L({ children }: any) { return <html><body>{children}</body></html>; }', 'tsx'),
        makeFile('workspace/src/app/page.tsx', 'export default function Home() { return <h1>Hi</h1>; }', 'tsx'),
      ];
      const appRes = buildFactoryLivePreview(starterLike, 'next.config.mjs');
      expect(appRes.mode).toBe('nextjs-app');
      expect(appRes.entryPath).toBe('src/app/page.tsx');
      expect(appRes.availableEntries).toEqual(['src/app/page.tsx']);

      const pagesRes = buildFactoryLivePreview([
        makeFile('pages/index.tsx', 'export default function Home() { return <div>Pages</div>; }', 'tsx'),
        makeFile('pages/about.tsx', 'export default function About() { return <div>About</div>; }', 'tsx'),
      ]);
      expect(pagesRes.mode).toBe('nextjs-app');
      expect(pagesRes.entryPath).toBe('pages/index.tsx');
      expect(pagesRes.availableEntries).toEqual(['pages/index.tsx', 'pages/about.tsx']);

      const reactRes = buildFactoryLivePreview([
        makeFile('src/App.tsx', 'export default function App() { return <div>App</div>; }', 'tsx'),
        makeFile('src/utils.ts', 'export const x = 1;', 'typescript'),
      ]);
      expect(reactRes.mode).toBe('nextjs-app');
      expect(reactRes.entryPath).toBe('src/App.tsx');
      expect(reactRes.availableEntries).toEqual(['src/App.tsx']);
    });

    it('escapes closing </script> and </style> tags case-insensitively in Next.js preview payload', () => {
      const files: FactoryFileRecord[] = [
        makeFile(
          'src/app/page.tsx',
          `export default function Page() { return <div>{"</SCRIPT>"}</div>; }`,
          'tsx',
        ),
        makeFile('src/app/globals.css', `/* </STYLE> */ .a { color: red; }`, 'css'),
      ];

      const res = buildFactoryLivePreview(files);
      expect(res.mode).toBe('nextjs-app');
      expect(res.srcdoc).not.toContain('</SCRIPT>');
      expect(res.srcdoc).not.toContain('</STYLE>');
      expect(res.srcdoc).toContain('<\\/script');
      expect(res.srcdoc).toContain('<\\/style');
    });

    it('supports async/wrapped React components and isolates root layout errors from page evaluation', () => {
      const files: FactoryFileRecord[] = [
        makeFile(
          'src/app/layout.tsx',
          `import type { Metadata } from "next";\nexport default async function RootLayout({ children }: { children: React.ReactNode }) { return <html><body>{children}</body></html>; }`,
          'tsx',
        ),
        makeFile(
          'src/app/page.tsx',
          `import React from 'react';\nconst Home = React.memo(function Home() { return <main>Hello</main>; });\nexport default Home;`,
          'tsx',
        ),
      ];

      const res = buildFactoryLivePreview(files);
      expect(res.mode).toBe('nextjs-app');
      expect(res.srcdoc).toContain('function isReactComponentType');
      expect(res.srcdoc).toContain('function resolveDefaultComponent');
      expect(res.srcdoc).toContain('class LayoutErrorBoundary');
      expect(res.srcdoc).toContain('function LayoutRunner');
      expect(res.srcdoc).toContain('class PromiseChildFallbackBoundary');
      expect(res.srcdoc).toContain('function PageLoader');
      expect(res.srcdoc).toContain('moduleCache.delete(path)');

      // Verify PROMISE_CHILD_ERROR_RE in emitted srcdoc is properly escaped (NOT a `[object Promise]` char class!)
      const reMatch = /const PROMISE_CHILD_ERROR_RE = \/(.+?)\/([a-z]*);/.exec(res.srcdoc);
      expect(reMatch).not.toBeNull();
      const promiseErrRe = new RegExp(reMatch![1], reMatch![2]);
      expect(promiseErrRe.test('Objects are not valid as a React child (found: [object Promise]).')).toBe(true);
      expect(promiseErrRe.test("TypeError: Cannot read properties of undefined (reading 'menu')")).toBe(false);

      // Every inline <script> block must parse cleanly
      const scriptBlocks = Array.from(
        res.srcdoc.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi),
      );
      expect(scriptBlocks.length).toBe(2);
      for (const [, attrs, body] of scriptBlocks) {
        const isModule = /type=["']module["']/i.test(attrs);
        expect(() =>
          isModule ? new Function(`return (async () => {\n${body}\n});`) : new Function(body),
        ).not.toThrow();
      }
    });
  });
});
