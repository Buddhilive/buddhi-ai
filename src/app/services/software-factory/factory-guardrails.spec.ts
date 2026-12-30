import { describe, expect, it } from 'vitest';
import {
  buildReactChildObjectGuidance,
  buildStructuredErrorSignature,
  buildUnresolvedIdentifierGuidance,
  buildWorkspaceLibExportsDigest,
  dedupeDuplicateImports,
  detectSingleFileStreamStop,
  ensureDefaultExportComponent,
  ensureUseClientIfNeeded,
  EvidenceLedger,
  fixDuplicateTopLevelDeclarations,
  fixReactChildObjectRender,
  FuzzyReplaceEngine,
  hasUseClientDirective,
  inferHelperStubReturnShape,
  isIdentifierCalledInSource,
  isNextDefaultExportRoutePath,
  isRuntimePreviewOnlyFailure,
  looksLikeToolEnvelope,
  normalizePatchText,
  parseDeterministicAutoFixTargets,
  prependMissingImports,
  prependUseClientDirective,
  RepeatCallTracker,
  resolveMissingImportCandidate,
  resolveRuntimeErrorTargetFile,
  sanitizeSourceFileContent,
  stripLineNumberPrefixes,
  synthesizeMissingHelperStub,
  truncateCodeToTargetFile,
} from './factory-guardrails';
import {
  buildDependencyExportsDigest,
  buildDeveloperQaFixPackItems,
  extractLocalImportPaths,
  parseCodingResponse,
} from './factory-protocol';

describe('Phase 2: Software Factory Code Guardrails', () => {
  describe('FuzzyReplaceEngine', () => {
    const engine = new FuzzyReplaceEngine();

    it('stage 1 (exact): applies exact single match and preserves CRLF line endings', () => {
      const source = 'export function add(a: number, b: number): number {\r\n  return a + b;\r\n}\r\n';
      const res = engine.replace(source, 'return a + b;', 'return Math.trunc(a + b);');
      expect(res.ok).toBe(true);
      expect(res.stage).toBe('exact');
      expect(res.startLine).toBe(2);
      expect(res.content).toContain('\r\n  return Math.trunc(a + b);\r\n');
    });

    it('stage 2 (line_trimmed): matches when lines have trailing whitespace drift', () => {
      const source = [
        'export class Counter {',
        '  increment(step: number): number {   ',
        '    this.value += step;\t',
        '    return this.value;',
        '  }',
        '}',
      ].join('\n');

      const search = [
        '  increment(step: number): number {',
        '    this.value += step;',
        '    return this.value;',
        '  }',
      ].join('\n');

      const replacement = [
        '  increment(step: number): number {',
        '    this.value += Math.max(1, step);',
        '    return this.value;',
        '  }',
      ].join('\n');

      const res = engine.replace(source, search, replacement);
      expect(res.ok).toBe(true);
      expect(res.stage).toBe('line_trimmed');
      expect(res.content).toContain('this.value += Math.max(1, step);');
    });

    it('stage 3 (block_anchor): matches 3+ line block with minor inner drift when anchors match', () => {
      const source = [
        'function computeTotal(items: number[]): number {',
        '  let sum = 0;',
        '  for (const x of items) {',
        '    sum += x;',
        '  }',
        '  return sum;',
        '}',
      ].join('\n');

      const search = [
        'function computeTotal(items: number[]): number {',
        '  let sum = 0;',
        '  for (const item of items) {', // minor inner drift
        '    sum += x;',
        '  }',
        '  return sum;',
        '}',
      ].join('\n');

      const replacement = [
        'function computeTotal(items: number[]): number {',
        '  return items.reduce((acc, x) => acc + x, 0);',
        '}',
      ].join('\n');

      const res = engine.replace(source, search, replacement);
      expect(res.ok).toBe(true);
      expect(res.stage).toBe('block_anchor');
      expect(res.content).toContain('items.reduce((acc, x) => acc + x, 0)');
    });

    it('stage 4 (whitespace_normalized): matches when internal horizontal spacing drifted', () => {
      const source = 'const   config   =   {   retries:   3,   timeoutMs:   5000   };\n';
      const search = 'const config = { retries: 3, timeoutMs: 5000 };';
      const res = engine.replace(
        source,
        search,
        'const config = { retries: 5, timeoutMs: 8000 };',
      );
      expect(res.ok).toBe(true);
      expect(res.stage).toBe('whitespace_normalized');
      expect(res.content).toBe('const config = { retries: 5, timeoutMs: 8000 };\n');
    });

    it('stage 5 (indentation_flexible): matches shifted indentation and re-indents replacement to target block', () => {
      const source = [
        'def process(items):',
        '    if items:',
        '        total = 0',
        '        for x in items:',
        '            total += x',
        '        return total',
      ].join('\n');

      const search = [
        'total = 0',
        'for x in items:',
        '    total += x',
        'return total',
      ].join('\n');

      const res = engine.replace(
        source,
        search,
        ['total = sum(items)', 'if total < 0:', '    total = 0', 'return total'].join('\n'),
      );
      expect(res.ok).toBe(true);
      expect(res.stage).toBe('indentation_flexible');
      expect(res.content).toBe(
        [
          'def process(items):',
          '    if items:',
          '        total = sum(items)',
          '        if total < 0:',
          '            total = 0',
          '        return total',
        ].join('\n'),
      );
    });

    it('rejects ambiguous multi-matches without mutating source', () => {
      const source = [
        'function a() {',
        '  return true;',
        '}',
        'function b() {',
        '  return true;',
        '}',
      ].join('\n');

      const res = engine.replace(source, 'return true;', 'return false;');
      expect(res.ok).toBe(false);
      expect(res.matchCount).toBe(2);
      expect(res.content).toBe(source);
      expect(res.reason).toContain('Ambiguous');
    });
  });

  describe('RepeatCallTracker', () => {
    it('allows 1st call, nudges on 2nd identical call, and aborts on 3rd identical call', () => {
      const tracker = new RepeatCallTracker();

      const r1 = tracker.record('patch_file', { path: 'src/a.ts', search: 'foo', replace: 'bar' });
      expect(r1.action).toBe('allow');

      // Different key ordering + whitespace drift should normalize to same fingerprint
      const r2 = tracker.record('patch_file', { replace: 'bar', path: ' src/a.ts ', search: 'foo' });
      expect(r2.action).toBe('nudge');
      expect(r2.repeatCount).toBe(2);

      const r3 = tracker.record('patch_file', { path: 'src/a.ts', search: 'foo', replace: 'bar' });
      expect(r3.action).toBe('abort');
      expect(r3.repeatCount).toBe(3);
      expect(r3.pattern).toBe('single_repeat');
    });

    it('detects and aborts alternating A-B-A-B tool loops', () => {
      const tracker = new RepeatCallTracker();

      expect(tracker.record('inspect_ast', { kind: 'find_symbol', pattern: 'Store' }).action).toBe('allow');
      expect(tracker.record('run_sandbox_cmd', { command: 'vitest run' }).action).toBe('allow');
      expect(tracker.record('inspect_ast', { kind: 'find_symbol', pattern: 'Store' }).action).toBe('nudge');

      const fourth = tracker.record('run_sandbox_cmd', { command: 'vitest run' });
      expect(fourth.action).toBe('abort');
      expect(fourth.pattern).toBe('alternating_cycle');
      expect(fourth.message).toContain('A-B-A-B');
    });
  });

  describe('EvidenceLedger', () => {
    it('ignores no-op file rewrites and auto-pauses after 3 consecutive zero-progress turns', () => {
      const ledger = new EvidenceLedger(3);

      const t1 = ledger.recordTurn({
        filesWritten: [{ path: 'src/app.ts', content: 'export const x = 1;' }],
      });
      expect(t1.madeProgress).toBe(true);
      expect(t1.shouldPause).toBe(false);

      // Rewriting identical bytes is zero progress
      const t2 = ledger.recordTurn({
        filesWritten: [{ path: 'src/app.ts', content: 'export const x = 1;' }],
      });
      expect(t2.madeProgress).toBe(false);
      expect(t2.consecutiveZeroProgressTurns).toBe(1);
      expect(t2.shouldPause).toBe(false);

      const t3 = ledger.recordTurn({ astValidCount: 0, testsPassed: 0 });
      expect(t3.consecutiveZeroProgressTurns).toBe(2);
      expect(t3.shouldPause).toBe(false);

      const t4 = ledger.recordTurn({});
      expect(t4.consecutiveZeroProgressTurns).toBe(3);
      expect(t4.shouldPause).toBe(true);

      // Real test pass resets streak
      const t5 = ledger.recordTurn({ testsPassed: 4 });
      expect(t5.madeProgress).toBe(true);
      expect(t5.consecutiveZeroProgressTurns).toBe(0);
      expect(t5.shouldPause).toBe(false);
    });
  });

  describe('Line-number prefix stripping & envelope detection', () => {
    it('strips N| prefixes when >= 60% of non-empty lines match', () => {
      const numbered = ' 10| export interface MenuItem {\n 11|   id: number;\n 12| }';
      expect(stripLineNumberPrefixes(numbered)).toBe(
        'export interface MenuItem {\n  id: number;\n}',
      );
      expect(normalizePatchText('11|   id: number;\r\n')).toBe('id: number;');
    });

    it('matches numbered search blocks inside FuzzyReplaceEngine', () => {
      const engine = new FuzzyReplaceEngine();
      const res = engine.replace(
        'export interface MenuItem {\n  id: number;\n  name: string;\n}\n',
        ' 11|   id: number;',
        ' 11|   id: string;',
      );
      expect(res.ok).toBe(true);
      expect(res.content).toContain('  id: string;');
    });

    it('detects valid and malformed JSON tool envelopes', () => {
      expect(
        looksLikeToolEnvelope(
          '{\n  "action": "patch_file",\n  "path": "src/lib/types.ts",\n  "context": ["10| export interface MenuItem {"\n}',
        ),
      ).toBe(true);
      expect(looksLikeToolEnvelope('export interface MenuItem { id: number; }')).toBe(false);
      expect(looksLikeToolEnvelope('{"name": "buddhi-ai", "version": "1.0.0"}')).toBe(false);
    });
  });

  describe('Deterministic "use client" directive normalizer & auto-fix', () => {
    it('prepends "use client"; before imports, after BOM and leading comments, and skips if present', () => {
      const plain = prependUseClientDirective("import { useState } from 'react';\nexport function A() {}");
      expect(plain.changed).toBe(true);
      expect(plain.content).toBe('"use client";\n\nimport { useState } from \'react\';\nexport function A() {}');

      const withBom = prependUseClientDirective("\uFEFFimport React from 'react';\n");
      expect(withBom.changed).toBe(true);
      expect(withBom.content).toBe('\uFEFF"use client";\n\nimport React from \'react\';\n');

      const withComments = prependUseClientDirective(
        "// Header component\n/* multi-line\n * banner */\n\nimport { useState } from 'react';\n",
      );
      expect(withComments.changed).toBe(true);
      expect(withComments.content).toBe(
        '// Header component\n/* multi-line\n * banner */\n"use client";\n\nimport { useState } from \'react\';\n',
      );
      expect(hasUseClientDirective(withComments.content)).toBe(true);

      const alreadySingle = prependUseClientDirective("'use client';\n\nimport React from 'react';");
      expect(alreadySingle.changed).toBe(false);

      const alreadyAfterComment = prependUseClientDirective(
        "// header\n\"use client\"\nimport React from 'react';",
      );
      expect(alreadyAfterComment.changed).toBe(false);

      expect(prependUseClientDirective('   ').changed).toBe(false);
    });

    it('ensureUseClientIfNeeded normalizes React hook / event handler components and skips RSC/non-UI files', () => {
      const hookComp = ensureUseClientIfNeeded(
        'src/components/layout/Header.tsx',
        "import { useState } from 'react';\nexport function Header() { const [open, setOpen] = useState(false); return <header />; }",
      );
      expect(hookComp.changed).toBe(true);
      expect(hookComp.content.startsWith('"use client";\n\n')).toBe(true);

      const eventComp = ensureUseClientIfNeeded(
        'src/app/dashboard/Button.tsx',
        'export function Btn() { return <button onClick={() => console.log(1)}>Go</button>; }',
      );
      expect(eventComp.changed).toBe(true);

      const commentOnly = ensureUseClientIfNeeded(
        'src/components/StaticCard.tsx',
        '// No useState() or onClick={} here\nexport function StaticCard() { return <div />; }',
      );
      expect(commentOnly.changed).toBe(false);

      const serverAsync = ensureUseClientIfNeeded(
        'src/app/page.tsx',
        'export const metadata = { title: "App" };\nexport default async function Page() { return <button onClick={() => {}} />; }',
      );
      expect(serverAsync.changed).toBe(false);

      const libFile = ensureUseClientIfNeeded(
        'src/lib/hooks.ts',
        'export function useCustom() { return useState(0); }',
      );
      expect(libFile.changed).toBe(false);

      const testFile = ensureUseClientIfNeeded(
        'src/components/layout/Header.test.tsx',
        'import { useState } from "react";\nexport function T() { useState(0); }',
      );
      expect(testFile.changed).toBe(false);
    });
  });

  describe('Deterministic TS2300 duplicate top-level declaration fixer', () => {
    it('drops exact and near-identical later duplicate top-level declarations and imports', () => {
      const duplicated = [
        '"use client";',
        '',
        "import Link from 'next/link';",
        "import Link from 'next/link';",
        '',
        'interface HeaderProps {',
        '  title: string;',
        '}',
        '',
        'interface HeaderProps {',
        '  title: string;',
        '}',
        '',
        'export function Header({ title }: HeaderProps) {',
        '  const label = title.trim();',
        '  return (',
        '    <header>',
        '      <Link href="/">{label}</Link>',
        '    </header>',
        '  );',
        '}',
        '',
        'export function Header({ title }: HeaderProps) {',
        '  const label = title.trim();',
        '  return (',
        '    <header>',
        '      <Link href="/">{label}</Link>',
        '    </header>',
        '  );',
        '}',
      ].join('\n');

      const res = fixDuplicateTopLevelDeclarations(duplicated, ['Header', 'HeaderProps', 'Link']);
      expect(res.changed).toBe(true);
      expect(res.removedIdentifiers).toContain('Header');
      expect(res.removedIdentifiers).toContain('HeaderProps');
      expect(res.content.match(/export function Header/g)?.length).toBe(1);
      expect(res.content.match(/interface HeaderProps/g)?.length).toBe(1);
      expect(res.content.match(/import Link from/g)?.length).toBe(1);
    });

    it('preserves genuinely distinct declarations, nested vars, and function overloads', () => {
      const distinct = [
        'const value = 1;',
        'const value = 2;',
        'function parse(x: string): string;',
        'function parse(x: number): number;',
        'function parse(x: string | number) {',
        '  const inner = 1;',
        '  return x;',
        '}',
        'function other() {',
        '  const inner = 1;',
        '  return inner;',
        '}',
      ].join('\n');

      const res = fixDuplicateTopLevelDeclarations(distinct, ['value', 'parse', 'inner']);
      expect(res.changed).toBe(false);
      expect(res.content).toBe(distinct);
    });

    it('parses NEXT_RSC_01/04 and TS2300 targets from compiler stderr', () => {
      const stderr = [
        'src/components/layout/Header.tsx(1,1): error NEXT_RSC_01: File uses React client hooks without "use client".',
        "src/components/layout/Header.tsx(42,1): error TS2300: Duplicate identifier 'Header' (already declared on line 10).",
        "src/lib/types.ts:15:1 - error TS2300: Duplicate identifier 'MenuItem'.",
      ].join('\n');

      const targets = parseDeterministicAutoFixTargets(stderr, 'src/app/page.tsx');
      expect(targets.useClientFiles).toEqual(['src/components/layout/Header.tsx']);
      expect(targets.duplicateDeclTargets.get('src/components/layout/Header.tsx')).toEqual(['Header']);
      expect(targets.duplicateDeclTargets.get('src/lib/types.ts')).toEqual(['MenuItem']);
    });

    it('detects TypeScript generic client hooks and ignores comments after JSX apostrophes', () => {
      const genericHookSource = [
        "import { useState, useRef } from 'react';",
        'export function Header() {',
        '  const [open, setOpen] = useState<boolean>(false);',
        '  const ref = useRef<HTMLDivElement | null>(null);',
        '  return <div ref={ref}>{open ? "open" : "closed"}</div>;',
        '}',
      ].join('\n');
      const res = ensureUseClientIfNeeded('src/components/layout/Header.tsx', genericHookSource);
      expect(res.changed).toBe(true);
      expect(res.content.startsWith('"use client";\n\n')).toBe(true);

      const apostropheCommentSource = [
        'export function Banner() {',
        "  return <p>Don't miss out</p>; // useState(false) mentioned in comment",
        '}',
      ].join('\n');
      const noFalsePositive = ensureUseClientIfNeeded(
        'src/components/layout/Banner.tsx',
        apostropheCommentSource,
      );
      expect(noFalsePositive.changed).toBe(false);
    });

    it('drops duplicated multi-line union types and JSX components containing apostrophes cleanly', () => {
      const dupUnion = [
        'export type Variant =',
        "  | 'primary'",
        "  | 'secondary'",
        "  | 'ghost';",
        '',
        'export type Variant =',
        "  | 'primary'",
        "  | 'secondary'",
        "  | 'ghost';",
      ].join('\n');
      const unionRes = fixDuplicateTopLevelDeclarations(dupUnion, ['Variant']);
      expect(unionRes.changed).toBe(true);
      expect(unionRes.content.match(/primary/g)?.length).toBe(1);
      expect(unionRes.content.match(/secondary/g)?.length).toBe(1);
      expect(unionRes.content.match(/ghost/g)?.length).toBe(1);

      const dupWithApostrophe = [
        'export function Header({ open }: { open: boolean }) {',
        '  return (',
        "    <div>It's {",
        "      open ? 'open' : 'closed'",
        '    }</div>',
        '  );',
        '}',
        '',
        'export function Header({ open }: { open: boolean }) {',
        '  return (',
        "    <div>It's {",
        "      open ? 'open' : 'closed'",
        '    }</div>',
        '  );',
        '}',
      ].join('\n');
      const jsxRes = fixDuplicateTopLevelDeclarations(dupWithApostrophe, ['Header']);
      expect(jsxRes.changed).toBe(true);
      expect(jsxRes.content.match(/export function Header/g)?.length).toBe(1);
      expect(jsxRes.content.match(/open \?/g)?.length).toBe(1);
      expect(jsxRes.content.match(/<\/div>/g)?.length).toBe(1);
    });
  });

  describe('Single-file streaming early stop & truncation', () => {
    it('stops streaming when the first fenced code block closes', () => {
      const partial = '```tsx\n"use client";\nexport function Header() { return <header />; }\n```\n';
      const check = detectSingleFileStreamStop(partial, 'src/components/layout/Header.tsx');
      expect(check.shouldStop).toBe(true);
      expect(check.reason).toBe('fenced_block_closed');
      expect(check.truncated).toBe(partial);
    });

    it('handles fence info strings with file paths in both early-stop and parseCodingResponse', () => {
      const multiWithPathInfo = [
        '```tsx src/components/layout/Header.tsx',
        '"use client";',
        'export function Header() { return <header>Hi</header>; }',
        '```',
        'Here is the next file:',
        '```tsx src/components/layout/Footer.tsx',
        'export function Footer() { return <footer>Bye</footer>; }',
        '```',
        '',
      ].join('\n');

      const stopCheck = detectSingleFileStreamStop(
        multiWithPathInfo,
        'src/components/layout/Header.tsx',
      );
      expect(stopCheck.shouldStop).toBe(true);
      expect(stopCheck.reason).toBe('fenced_block_closed');
      expect(stopCheck.truncated).toContain('export function Header');
      expect(stopCheck.truncated).not.toContain('Footer');

      const parsed = parseCodingResponse(
        multiWithPathInfo,
        false,
        false,
        'src/components/layout/Header.tsx',
      );
      expect(parsed.ok).toBe(true);
      if (parsed.ok && parsed.value.kind === 'code') {
        expect(parsed.value.content).toContain('export function Header');
        expect(parsed.value.content).not.toContain('Here is the next file');
        expect(parsed.value.content).not.toContain('Footer');
      }
    });

    it('does not desynchronize on an empty fence before the real fenced block', () => {
      const withEmptyFence = [
        '```tsx',
        '```',
        '```tsx',
        'export function Header() { return <header>Real</header>; }',
        '```',
        '',
      ].join('\n');
      const stopCheck = detectSingleFileStreamStop(
        withEmptyFence,
        'src/components/layout/Header.tsx',
      );
      expect(stopCheck.shouldStop).toBe(true);
      expect(stopCheck.reason).toBe('fenced_block_closed');
      expect(stopCheck.truncated).toContain('export function Header');
    });

    it('stops streaming when a second file header begins inside a fence, ignoring target header & prose', () => {
      const withTargetHeader = [
        '```tsx',
        '// src/components/layout/Header.tsx',
        '// Imported from src/lib/utils.ts for formatting',
        'export function Header() {',
        '  return <header>App</header>;',
        '}',
        '',
      ].join('\n');
      expect(
        detectSingleFileStreamStop(withTargetHeader, 'src/components/layout/Header.tsx').shouldStop,
      ).toBe(false);

      const withSecondFile =
        withTargetHeader + '// src/components/layout/Footer.tsx\nexport function Footer() {}\n';
      const check = detectSingleFileStreamStop(withSecondFile, 'src/components/layout/Header.tsx');
      expect(check.shouldStop).toBe(true);
      expect(check.reason).toBe('next_file_header');
      expect(check.truncated).not.toContain('Footer.tsx');
      expect(check.truncated).toContain('export function Header');
    });

    it('truncateCodeToTargetFile drops trailing concatenated files including ./src/ headers', () => {
      const combined = [
        '"use client";',
        'export function Header() { return <header />; }',
        '',
        '// ./src/components/layout/Footer.tsx',
        'export function Footer() { return <footer />; }',
      ].join('\n');
      const truncated = truncateCodeToTargetFile(combined, 'src/components/layout/Header.tsx');
      expect(truncated).toContain('Header');
      expect(truncated).not.toContain('Footer');
    });
  });

  describe('Round 5: Import dedup, export default preservation & dependency exports digest', () => {
    it('dedupes duplicate import type { Metadata } and named specifiers unconditionally even when not in targetIdentifiers', () => {
      const layoutWithDupImports = [
        'import type { Metadata } from "next";',
        'import { Inter, Playfair_Display } from "next/font/google";',
        'import "./globals.css";',
        '',
        'const inter = Inter({ subsets: ["latin"] });',
        'export const metadata: Metadata = { title: "Cafe" };',
        '',
        'import type { Metadata } from \'next\';',
        'import { Inter, JetBrains_Mono } from "next/font/google";',
        'import \'./globals.css\';',
        '',
        'const inter = Inter({ subsets: ["latin"] });',
        'export const metadata: Metadata = { title: "Cafe" };',
        '',
        'export default function RootLayout({ children }: { children: React.ReactNode }) {',
        '  return <html><body className={inter.className}>{children}</body></html>;',
        '}',
      ].join('\n');

      // TS2300 only reports inter & metadata, NOT Metadata — import dedup must still remove duplicate Metadata!
      const res = fixDuplicateTopLevelDeclarations(layoutWithDupImports, ['inter', 'metadata'], {
        requireDefaultExport: true,
      });
      expect(res.changed).toBe(true);
      expect(res.content.match(/\bMetadata\b/g)?.length).toBe(2); // 1 import + 1 type annotation
      expect(res.content.match(/globals\.css/g)?.length).toBe(1);
      expect(res.content).toContain('import { JetBrains_Mono } from "next/font/google";');
      expect(res.content.match(/const inter =/g)?.length).toBe(1);
      expect(res.content).toContain('export default function RootLayout');
    });

    it('dedupes intra-statement duplicate specifiers and prefers value import over type-only import', () => {
      const src = [
        'import type { Foo } from "./foo";',
        'import { Foo, Bar, Bar } from "./foo";',
        'export const x = new Foo(Bar);',
      ].join('\n');
      const res = fixDuplicateTopLevelDeclarations(src);
      expect(res.changed).toBe(true);
      expect(res.content).not.toContain('import type { Foo }');
      expect(res.content).toContain('import { Foo, Bar } from "./foo";');
    });

    it('preserves export default when the second duplicate HomePage carries export default', () => {
      const dupPage = [
        'import { mockMenuData } from "@/lib/data";',
        '',
        'function HomePage() {',
        '  const items = mockMenuData;',
        '  return (',
        '    <main>',
        '      <h1>Menu</h1>',
        '      <ul>',
        '        {items.map((i) => <li key={i.id}>{i.name}</li>)}',
        '      </ul>',
        '    </main>',
        '  );',
        '}',
        '',
        'export default function HomePage() {',
        '  const items = mockMenuData;',
        '  return (',
        '    <main>',
        '      <h1>Menu</h1>',
        '      <ul>',
        '        {items.map((i) => <li key={i.id}>{i.name}</li>)}',
        '      </ul>',
        '    </main>',
        '  );',
        '}',
      ].join('\n');

      const res = fixDuplicateTopLevelDeclarations(dupPage, ['HomePage'], {
        requireDefaultExport: true,
      });
      expect(res.changed).toBe(true);
      expect(res.content.match(/function HomePage/g)?.length).toBe(1);
      expect(res.content).toContain('export default function HomePage()');
    });

    it('ensureDefaultExportComponent appends export default when a single PascalCase component exists', () => {
      const missingDefault = [
        'const API_URL = "https://example.com";',
        'function HomePage() {',
        '  return <main>{API_URL}</main>;',
        '}',
      ].join('\n');

      const res = ensureDefaultExportComponent(missingDefault);
      expect(res.changed).toBe(true);
      expect(res.exportedName).toBe('HomePage');
      expect(res.content).toContain('export default HomePage;');

      // Does not alter when multiple PascalCase components exist
      const multiple = [
        'function Hero() { return <section />; }',
        'function HomePage() { return <main><Hero /></main>; }',
      ].join('\n');
      expect(ensureDefaultExportComponent(multiple).changed).toBe(false);

      // Recognizes Next.js route files requiring default export
      expect(isNextDefaultExportRoutePath('src/app/page.tsx')).toBe(true);
      expect(isNextDefaultExportRoutePath('src/app/layout.tsx')).toBe(true);
      expect(isNextDefaultExportRoutePath('src/components/Header.tsx')).toBe(false);
    });

    it('parses missing default export and Babel duplicate identifier errors into deterministic targets', () => {
      const stderr = [
        "Could not load root layout (src/app/layout.tsx): SyntaxError: Identifier 'Metadata' has already been declared (31:14)",
        'Error: Default export in src/app/page.tsx is not a React component.',
      ].join('\n');

      const targets = parseDeterministicAutoFixTargets(stderr, 'src/app/page.tsx');
      expect(targets.duplicateDeclTargets.get('src/app/layout.tsx')).toContain('Metadata');
      // Must NOT pollute fallbackTargetPath (src/app/page.tsx) with layout.tsx's Babel error
      expect(targets.duplicateDeclTargets.get('src/app/page.tsx')).toBeUndefined();
      expect(targets.missingDefaultExportFiles).toEqual(['src/app/page.tsx']);
    });

    it('dedupes short 3-line duplicate components differing only by export default and removes redundant standalone export default', () => {
      const shortDup = [
        'function HomePage() {',
        '  return <main>Cafe</main>;',
        '}',
        'export default HomePage;',
        '',
        'export default function HomePage() {',
        '  return <main>Cafe</main>;',
        '}',
      ].join('\n');

      const res = fixDuplicateTopLevelDeclarations(shortDup, ['HomePage'], {
        requireDefaultExport: true,
      });
      expect(res.changed).toBe(true);
      expect(res.content.match(/function HomePage/g)?.length).toBe(1);
      expect(res.content).toContain('export default function HomePage()');
      // Must not leave a redundant standalone `export default HomePage;` (which causes TS2528)
      expect(res.content).not.toContain('export default HomePage;');
    });

    it('ensureDefaultExportComponent ignores commented-out export default', () => {
      const commentedOut = [
        '// export default HomePage;',
        'function HomePage() {',
        '  return <main>Hi</main>;',
        '}',
      ].join('\n');
      const res = ensureDefaultExportComponent(commentedOut);
      expect(res.changed).toBe(true);
      expect(res.exportedName).toBe('HomePage');
      expect(res.content.trimEnd().endsWith('export default HomePage;')).toBe(true);
    });

    it('builds accurate dependency exports & data-shape digest without hallucinating keys from string values or comments', () => {
      const dataFile = {
        path: 'src/lib/data.ts',
        content: [
          'export interface MenuItem {',
          '  id: string;',
          '  name: string;',
          '  price: number;',
          '  category: string;',
          '}',
          '',
          'export const mockMenuData: MenuItem[] = [',
          '  { id: "1", name: "Matcha, Iced: Special", price: 6.5, category: "Tea" },',
          '];',
          '',
          'export const siteConfig = {',
          '  // Note: cafe: hours',
          '  brandName: "Kissa",',
          '  hours: "Mon, Tue: 8am-6pm",',
          '  template: "{name}",',
          '  phone: "555-0100",',
          '};',
          '',
          'export const ActionButton: React.FC<{ onClick: () => void }> = ({ onClick }) => null;',
        ].join('\n'),
      };

      const digest = buildDependencyExportsDigest([dataFile]);
      expect(digest).toContain('File: src/lib/data.ts');
      expect(digest).toContain('export interface MenuItem { id: string; name: string; price: number; category: string; }');
      expect(digest).toContain('export const mockMenuData: MenuItem[] = Array<{ id, name, price, category }>');
      expect(digest).toContain('export const siteConfig = { brandName, hours, template, phone }');
      expect(digest).not.toContain('Tue');
      expect(digest).toContain('export const ActionButton: React.FC<{ onClick: () => void }> = ({ onClick }) => null;');

      const resolved = extractLocalImportPaths(
        'import { mockMenuData } from "@/lib/data";\nimport { Header } from "../components/Header";',
        'src/app/page.tsx',
        ['src/lib/data.ts', 'src/components/Header.tsx', 'src/app/page.tsx'],
      );
      expect(resolved).toEqual(['src/lib/data.ts', 'src/components/Header.tsx']);
    });

    it('parses TS2304, TS2552, and runtime ReferenceError into missingImportTargets', () => {
      const stderr = [
        "src/app/page.tsx(8,7): error TS2304: Cannot find name 'Header'.",
        "src/app/menu/page.tsx:12:4 - error TS2552: Cannot find name 'MenuGrid'. Did you mean 'Menu'?",
        'Runtime/Console errors: ReferenceError: Footer is not defined at HomePage',
      ].join('\n');

      const targets = parseDeterministicAutoFixTargets(stderr, 'src/app/page.tsx');
      expect(targets.missingImportTargets.get('src/app/page.tsx')).toEqual(['Header', 'Footer']);
      expect(targets.missingImportTargets.get('src/app/menu/page.tsx')).toEqual(['MenuGrid']);
    });

    it('resolveMissingImportCandidate resolves default, basename PascalCase, named, pure type, and blueprint-dep tie-breaking', () => {
      const workspaceFiles = [
        {
          path: 'src/components/layout/Header.tsx',
          content: 'export default function Header() { return <header />; }\n',
        },
        {
          path: 'src/components/sections/hero-section.tsx',
          content: 'const Section = () => <section />;\nexport default Section;\n',
        },
        {
          path: 'src/lib/data.ts',
          content: 'export interface MenuItem { id: string; }\nexport const featuredItems: MenuItem[] = [];\n',
        },
        {
          path: 'src/components/ui/Button.tsx',
          content: 'export default function Button() { return <button />; }\n',
        },
        {
          path: 'src/components/legacy/Button.tsx',
          content: 'export default function Button() { return <button />; }\n',
        },
      ];

      // Default export matched by function name -> `@/` alias
      const header = resolveMissingImportCandidate({
        identifier: 'Header',
        targetFilePath: 'src/app/page.tsx',
        workspaceFiles,
      });
      expect(header).toEqual({
        filePath: 'src/components/layout/Header.tsx',
        specifier: '@/components/layout/Header',
        kind: 'default',
        isBlueprintDep: false,
      });

      // Default export matched by file basename PascalCase (`hero-section.tsx` -> `HeroSection`)
      const hero = resolveMissingImportCandidate({
        identifier: 'HeroSection',
        targetFilePath: 'src/app/page.tsx',
        workspaceFiles,
      });
      expect(hero?.specifier).toBe('@/components/sections/hero-section');
      expect(hero?.kind).toBe('default');

      // Named value export
      const featured = resolveMissingImportCandidate({
        identifier: 'featuredItems',
        targetFilePath: 'src/app/page.tsx',
        workspaceFiles,
      });
      expect(featured?.specifier).toBe('@/lib/data');
      expect(featured?.kind).toBe('named');

      // Pure type export -> `import type`
      const menuItem = resolveMissingImportCandidate({
        identifier: 'MenuItem',
        targetFilePath: 'src/app/page.tsx',
        workspaceFiles,
      });
      expect(menuItem?.specifier).toBe('@/lib/data');
      expect(menuItem?.kind).toBe('type');

      // Ambiguous (>1 candidate) without blueprint dep -> null
      const ambiguous = resolveMissingImportCandidate({
        identifier: 'Button',
        targetFilePath: 'src/app/page.tsx',
        workspaceFiles,
      });
      expect(ambiguous).toBeNull();

      // Ambiguous resolved by single blueprint dep
      const disambiguated = resolveMissingImportCandidate({
        identifier: 'Button',
        targetFilePath: 'src/app/page.tsx',
        workspaceFiles,
        blueprintDeps: ['src/components/ui/Button.tsx'],
      });
      expect(disambiguated?.specifier).toBe('@/components/ui/Button');
      expect(disambiguated?.isBlueprintDep).toBe(true);
    });

    it('prependMissingImports inserts after "use client" directive and formats default, named, and type imports', () => {
      const src = [
        '"use client";',
        '',
        "import Hero from '@/components/sections/Hero';",
        '',
        'export default function HomePage() {',
        '  return <main><Header /><Hero /></main>;',
        '}',
      ].join('\n');

      const res = prependMissingImports(src, [
        { identifier: 'Header', specifier: '@/components/layout/Header', kind: 'default' },
        { identifier: 'featuredItems', specifier: '@/lib/data', kind: 'named' },
        { identifier: 'MenuItem', specifier: '@/lib/data', kind: 'type' },
        { identifier: 'Hero', specifier: '@/components/sections/Hero', kind: 'default' }, // already imported
      ]);

      expect(res.changed).toBe(true);
      expect(res.addedImports).toEqual([
        "import Header from '@/components/layout/Header';",
        "import { featuredItems } from '@/lib/data';",
        "import type { MenuItem } from '@/lib/data';",
      ]);
      const lines = res.content.split('\n');
      expect(lines[0]).toBe('"use client";');
      expect(lines[1]).toBe("import Header from '@/components/layout/Header';");
      expect(lines[2]).toBe("import { featuredItems } from '@/lib/data';");
      expect(lines[3]).toBe("import type { MenuItem } from '@/lib/data';");
    });

    it('dedupeDuplicateImports removes identical imports, same-module duplicate specifiers, and merges repeated import type statements', () => {
      const layoutWithDups = [
        'import type { Metadata } from "next";',
        'import type { Metadata } from "next";',
        'import type { Viewport } from "next";',
        'import { Inter } from "next/font/google";',
        'import { Inter, Roboto } from "next/font/google";',
        'import "./globals.css";',
        'import "./globals.css";',
        '',
        'export const metadata: Metadata = { title: "Cafe" };',
      ].join('\n');

      const res = dedupeDuplicateImports(layoutWithDups);
      expect(res.changed).toBe(true);
      expect(res.content).toContain('import type { Metadata, Viewport } from "next";');
      expect(res.content.match(/from "next"/g)?.length).toBe(1);
      expect(res.content).toContain('import { Inter } from "next/font/google";');
      expect(res.content).toContain('import { Roboto } from "next/font/google";');
      expect(res.content.match(/import "\.\/globals\.css";/g)?.length).toBe(1);

      // Idempotent on already-clean output
      const secondPass = dedupeDuplicateImports(res.content);
      expect(secondPass.changed).toBe(false);
    });

    it('handles UTF-8 BOM, multi-line aliased import type merging, HOC-wrapped default exports, and child-component ReferenceError attribution', () => {
      // 1. BOM + multi-line import type + aliased specifier
      const bomDup = [
        '\uFEFFimport type {',
        '  Metadata,',
        '} from "next";',
        'import type { Metadata } from "next";',
        'import type { Metadata as Meta } from "next";',
        '',
        'export const metadata: Metadata = { title: "Cafe" };',
      ].join('\n');
      const deduped = dedupeDuplicateImports(bomDup);
      expect(deduped.changed).toBe(true);
      expect(deduped.content.charCodeAt(0)).toBe(0xfeff);
      expect(deduped.content).toContain('import type { Metadata, Metadata as Meta } from "next";');
      expect(deduped.content.match(/from "next"/g)?.length).toBe(1);

      // 2. HOC-wrapped default export (`export default memo(Header)`)
      const hocCandidate = resolveMissingImportCandidate({
        identifier: 'Header',
        targetFilePath: 'src/app/page.tsx',
        workspaceFiles: [
          {
            path: 'src/components/layout/SiteHeader.tsx',
            content: 'import { memo } from "react";\nfunction Header() { return <header />; }\nexport default memo(Header);\n',
          },
        ],
      });
      expect(hocCandidate).toEqual({
        filePath: 'src/components/layout/SiteHeader.tsx',
        specifier: '@/components/layout/SiteHeader',
        kind: 'default',
        isBlueprintDep: false,
      });

      // 3. ReferenceError at child component resolves to child component file instead of entryPath,
      //    and unquoted TS2304 + stack-trace file path are parsed accurately.
      const workspaceFiles = [
        {
          path: 'src/app/page.tsx',
          content: 'import HeroSection from "@/components/sections/HeroSection";\nexport default function HomePage() { return <HeroSection />; }\n',
        },
        {
          path: 'src/components/sections/HeroSection.tsx',
          content: 'export default function HeroSection() { return <Button />; }\n',
        },
      ];
      const targets = parseDeterministicAutoFixTargets(
        [
          'ReferenceError: Button is not defined at HeroSection',
          'src/app/menu/page.tsx(4,5): error TS2304: Cannot find name MenuCard.',
          'Uncaught ReferenceError: Badge is not defined\n    at MenuCard (src/components/MenuCard.tsx:9:12)',
        ].join('\n'),
        'src/app/page.tsx',
        workspaceFiles,
      );
      expect(targets.missingImportTargets.get('src/components/sections/HeroSection.tsx')).toEqual(['Button']);
      expect(targets.missingImportTargets.get('src/app/page.tsx')).toBeUndefined();
      expect(targets.missingImportTargets.get('src/app/menu/page.tsx')).toEqual(['MenuCard']);
      expect(targets.missingImportTargets.get('src/components/MenuCard.tsx')).toEqual(['Badge']);
    });
  });

  describe('Round 7 guardrails: sanitizer, differing TS2300 resolution, stack-trace routing, and React #31', () => {
    it('strips stray markdown fence lines outside template literals and >=80% line-number gutters', () => {
      const brokenPage = [
        '```tsx',
        'export default function HomePage() {',
        '  const md = `',
        '\\`\\`\\`ts',
        'const insideTemplate = true;',
        '\\`\\`\\`',
        '`;',
        '  return <main>{md}</main>;',
        '}',
        '```',
      ].join('\n');

      const res = sanitizeSourceFileContent(brokenPage, 'src/app/page.tsx');
      expect(res.changed).toBe(true);
      expect(res.removedFenceLines).toBe(2);
      expect(res.content).not.toMatch(/^```tsx/m);
      expect(res.content).not.toMatch(/^```$/m);
      expect(res.content).toContain('\\`\\`\\`ts\nconst insideTemplate = true;\n\\`\\`\\`');

      // >= 80% line-number gutters stripped
      const numbered = [
        '  10| export const menuData = [',
        '  11|   { title: "Latte", content: "Rich espresso" },',
        '  12| ];',
        '  13| export default menuData;',
        '  14| // end',
      ].join('\n');
      const numRes = sanitizeSourceFileContent(numbered, 'src/lib/menu.ts');
      expect(numRes.changed).toBe(true);
      expect(numRes.strippedLineNumbers).toBe(true);
      expect(numRes.content).toContain('export const menuData = [');
      expect(numRes.content).not.toContain('10|');

      // < 80% line-number gutters left untouched (3 of 5 = 60%)
      const partial = [
        '  1| const a = 1;',
        '  2| const b = 2;',
        '  3| const c = 3;',
        'const d = 4;',
        'const e = 5;',
      ].join('\n');
      const partialRes = sanitizeSourceFileContent(partial, 'src/lib/menu.ts');
      expect(partialRes.strippedLineNumbers).toBe(false);
      expect(partialRes.content).toBe(partial);

      // Markdown files left untouched
      const mdRes = sanitizeSourceFileContent('```tsx\nconst x = 1;\n```', 'README.md');
      expect(mdRes.changed).toBe(false);

      // Combined fences + line-number gutters where fence lines dilute ratio below 80% (3/5 = 60%)
      const fencedAndNumbered = [
        '```tsx',
        '  1| export function Foo() {',
        '  2|   return <div />;',
        '  3| }',
        '```',
      ].join('\n');
      const comboRes = sanitizeSourceFileContent(fencedAndNumbered, 'src/components/Foo.tsx');
      expect(comboRes.changed).toBe(true);
      expect(comboRes.removedFenceLines).toBe(2);
      expect(comboRes.strippedLineNumbers).toBe(true);
      expect(comboRes.content).toBe('export function Foo() {\n  return <div />;\n}');
    });

    it('resolves TS2300 differing duplicate top-level const/let/function/interface/type keeping LAST unless first is exported, and drops orphaned comments', () => {
      const dupConst = [
        '// Old menu data',
        'const menuData = [{ title: "Old" }];',
        '',
        '/** Updated menu data */',
        'const menuData = [',
        '  { title: "Espresso", content: "Bold" },',
        '  { title: "Latte", content: "Creamy" },',
        '];',
        '',
        'export default function Page() {',
        '  return <div>{menuData.length}</div>;',
        '}',
      ].join('\n');

      const res = fixDuplicateTopLevelDeclarations(dupConst, ['menuData'], {
        resolveDifferingDuplicates: true,
      });
      expect(res.changed).toBe(true);
      expect(res.removedIdentifiers).toEqual(['menuData']);
      expect(res.content).not.toContain('Old menu data');
      expect(res.content).not.toContain('title: "Old"');
      expect(res.content).toContain('/** Updated menu data */');
      expect(res.content).toContain('title: "Espresso"');

      // When first is exported and second is NOT exported, keep first and drop second + its comment
      const exportedFirst = [
        'export const menuData = [{ title: "Canonical" }];',
        '',
        '// Accidental unexported duplicate',
        'const menuData = [{ title: "Shadow" }];',
      ].join('\n');
      const expRes = fixDuplicateTopLevelDeclarations(exportedFirst, ['menuData'], {
        resolveDifferingDuplicates: true,
      });
      expect(expRes.changed).toBe(true);
      expect(expRes.content).toContain('export const menuData = [{ title: "Canonical" }];');
      expect(expRes.content).not.toContain('Accidental unexported duplicate');
      expect(expRes.content).not.toContain('Shadow');

      // Does not drop differing class declarations
      const dupClass = [
        'class Foo { a = 1; }',
        'class Foo { b = 2; }',
      ].join('\n');
      const classRes = fixDuplicateTopLevelDeclarations(dupClass, ['Foo'], {
        resolveDifferingDuplicates: true,
      });
      expect(classRes.changed).toBe(false);
    });

    it('routes runtime ReferenceError stack frames to the faulty done file and builds src/lib/* exports guidance', () => {
      const workspaceFiles = [
        {
          path: 'src/app/page.tsx',
          content: 'import Header from "@/components/layout/Header";\nexport default function HomePage() { return <Header />; }\n',
        },
        {
          path: 'src/components/layout/Header.tsx',
          content: '"use client";\nexport default function Header() { const c = getThemeClasses("dark"); return <header className={c} />; }\n',
        },
        {
          path: 'src/lib/utils.ts',
          content: 'export function cn(...classes: string[]) { return classes.filter(Boolean).join(" "); }\nexport const SITE_NAME = "Roast";\n',
        },
      ];

      const err = 'Runtime/Console errors: ReferenceError: getThemeClasses is not defined at Header';
      const target = resolveRuntimeErrorTargetFile(err, workspaceFiles);
      expect(target).toEqual({
        filePath: 'src/components/layout/Header.tsx',
        missingIdentifier: 'getThemeClasses',
      });

      const digest = buildWorkspaceLibExportsDigest(workspaceFiles);
      expect(digest).toContain("src/lib/utils.ts (import from '@/lib/utils'): cn, SITE_NAME");

      const guidance = buildUnresolvedIdentifierGuidance({
        errorText: err,
        targetFilePath: 'src/components/layout/Header.tsx',
        workspaceFiles,
      });
      expect(guidance).toContain('`getThemeClasses`');
      expect(guidance).toContain('src/lib/utils.ts');
      expect(guidance).toContain('cn, SITE_NAME');

      // If identifier DOES exist in workspace exports, unresolved guidance returns null
      const resolvableGuidance = buildUnresolvedIdentifierGuidance({
        errorText: 'ReferenceError: cn is not defined at Header',
        targetFilePath: 'src/components/layout/Header.tsx',
        workspaceFiles,
      });
      expect(resolvableGuidance).toBeNull();

      // Multi-frame browser stack with generic eval/React wrapper frames before `at Header`
      const multiFrameErr = [
        'ReferenceError: getThemeClasses is not defined',
        '    at eval (eval at <anonymous> (about:srcdoc:42:10), <anonymous>:1:1)',
        '    at renderWithHooks (https://esm.sh/react-dom:100:20)',
        '    at Header (blob:https://localhost:4200/abc:15:3)',
        '    at HomePage (blob:https://localhost:4200/def:20:5)',
      ].join('\n');
      const multiTargets = parseDeterministicAutoFixTargets(
        multiFrameErr,
        'src/app/page.tsx',
        workspaceFiles,
      );
      expect(multiTargets.missingImportTargets.get('src/components/layout/Header.tsx')).toEqual([
        'getThemeClasses',
      ]);
      expect(multiTargets.missingImportTargets.has('src/app/page.tsx')).toBe(false);

      const multiResolved = resolveRuntimeErrorTargetFile(multiFrameErr, workspaceFiles);
      expect(multiResolved).toEqual({
        filePath: 'src/components/layout/Header.tsx',
        missingIdentifier: 'getThemeClasses',
      });

      // React error boundary stack format
      const boundaryErr = [
        'ReferenceError: getThemeClasses is not defined',
        'The above error occurred in the <Header> component:',
        '    at Header',
        '    at HomePage',
      ].join('\n');
      const boundaryResolved = resolveRuntimeErrorTargetFile(boundaryErr, workspaceFiles);
      expect(boundaryResolved).toEqual({
        filePath: 'src/components/layout/Header.tsx',
        missingIdentifier: 'getThemeClasses',
      });
    });

    it('emits React #31 object-child key list guidance in buildReactChildObjectGuidance and buildDeveloperQaFixPackItems', () => {
      const devErr =
        'Objects are not valid as a React child (found: object with keys {title, content}). If you meant to render a collection of children, use an array instead.';
      const guidance = buildReactChildObjectGuidance(devErr);
      expect(guidance).toContain('{title, content}');
      expect(guidance).toContain('item.title / item.content');

      const minifiedErr =
        'Minified React error #31; visit https://react.dev/errors/31?args[]=object%20with%20keys%20%7Btitle%2C%20content%7D';
      const minGuidance = buildReactChildObjectGuidance(minifiedErr);
      expect(minGuidance).toContain('{title, content}');
      expect(minGuidance).toContain('.title');

      const packItems = buildDeveloperQaFixPackItems({
        blueprint: {
          files: [],
          interfaces: [],
          verificationCommand: 'npx tsc --noEmit',
          decisions: [],
        },
        targetFile: {
          id: 'f1',
          projectId: 'p1',
          path: 'src/app/page.tsx',
          language: 'tsx',
          content: 'export default function Page() { return <div />; }',
          astStatus: 'valid',
          verified: false,
          updatedAt: 0,
        },
        qaComment: devErr,
        digest: undefined,
        fallbackStderr: '',
        capabilitiesText: '',
        episodicText: '',
        allowRlm: false,
        attempt: 1,
      });
      const workingItem = packItems.find((i) => i.id === 'work:dev_fix_error');
      expect(workingItem?.content).toContain('REACT ERROR #31');
      expect(workingItem?.content).toContain('{title, content}');
    });

    it('synthesizes deterministic helper stubs in src/lib/utils.ts with inferred return shapes', () => {
      // 1. Destructuring usage -> object with keys as ''
      const destructureSrc = [
        '"use client";',
        'export default function Header() {',
        '  const { container, nav: navCls, accent = "amber" } = getThemeClasses("dark");',
        '  return <header className={`${container} ${navCls}`}>{accent}</header>;',
        '}',
      ].join('\n');
      expect(isIdentifierCalledInSource(destructureSrc, 'getThemeClasses')).toBe(true);
      expect(inferHelperStubReturnShape(destructureSrc, 'getThemeClasses')).toEqual({
        kind: 'object',
        keys: ['container', 'nav', 'accent'],
      });
      const resObj = synthesizeMissingHelperStub({
        identifier: 'getThemeClasses',
        offendingFilePath: 'src/components/layout/Header.tsx',
        offendingFileContent: destructureSrc,
        utilsFileContent: 'export function cn(...a: string[]) { return a.join(" "); }\n',
      });
      expect(resObj.ok).toBe(true);
      expect(resObj.utilsChanged).toBe(true);
      expect(resObj.offendingChanged).toBe(true);
      expect(resObj.utilsContent).toContain(
        'export function getThemeClasses(..._args: any[]): { container: string; nav: string; accent: string }',
      );
      expect(resObj.utilsContent).toContain("return { container: '', nav: '', accent: '' };");
      expect(resObj.offendingContent).toContain("import { getThemeClasses } from '@/lib/utils';");
      // Import inserted AFTER "use client"
      expect(resObj.offendingContent.indexOf('"use client";')).toBeLessThan(
        resObj.offendingContent.indexOf('import { getThemeClasses }'),
      );

      // 2. Scalar / className / template usage -> ''
      const scalarSrc = 'export function Header() { const cls = useThemeClasses("dark"); return <header className={cls} />; }';
      expect(inferHelperStubReturnShape(scalarSrc, 'useThemeClasses')).toEqual({ kind: 'string' });
      const resStr = synthesizeMissingHelperStub({
        identifier: 'useThemeClasses',
        offendingFilePath: 'src/components/layout/Header.tsx',
        offendingFileContent: scalarSrc,
        utilsFileContent: '',
      });
      expect(resStr.ok).toBe(true);
      expect(resStr.utilsContent).toContain('export function useThemeClasses(..._args: any[]): string');
      expect(resStr.utilsContent).toContain("return '';");

      // 3. JSX-position usage -> null
      const jsxSrc = 'export function Header() { return <div>{renderThemeBadge("dark")}</div>; }';
      expect(inferHelperStubReturnShape(jsxSrc, 'renderThemeBadge')).toEqual({ kind: 'null' });
      const resJsx = synthesizeMissingHelperStub({
        identifier: 'renderThemeBadge',
        offendingFilePath: 'src/components/layout/Header.tsx',
        offendingFileContent: jsxSrc,
      });
      expect(resJsx.ok).toBe(true);
      expect(resJsx.utilsContent).toContain('export function renderThemeBadge(..._args: any[]): null');
      expect(resJsx.utilsContent).toContain('return null;');

      // 4. Skips built-in globals and non-called identifiers
      expect(isIdentifierCalledInSource('console.log(1);', 'console')).toBe(false);
      const skipped = synthesizeMissingHelperStub({
        identifier: 'notCalled',
        offendingFilePath: 'src/components/layout/Header.tsx',
        offendingFileContent: 'export default function Header() { return <div />; }',
      });
      expect(skipped.ok).toBe(false);
    });

    it('builds per-file/per-code/per-identifier error signatures and prioritizes current target file errors', () => {
      const workspaceFiles = [
        {
          path: 'src/app/page.tsx',
          content: 'import Header from "@/components/layout/Header";\nexport default function HomePage() { return <Header />; }\n',
        },
        {
          path: 'src/components/layout/Header.tsx',
          content: '"use client";\nexport default function Header() { return <header className={useThemeClasses()} />; }\n',
        },
      ];

      // Aggregated runtime error has React #31 FIRST, then Header ReferenceError SECOND
      const err1 = [
        'Runtime/Console errors: Minified React error #31; visit https://react.dev/errors/31?args[]=object%20with%20keys%20%7Btitle%2C%20content%7D | ReferenceError: getThemeClasses is not defined at Header',
      ].join('\n');
      const err2 = [
        'Runtime/Console errors: Minified React error #31; visit https://react.dev/errors/31?args[]=object%20with%20keys%20%7Btitle%2C%20content%7D | ReferenceError: useThemeClasses is not defined at Header',
      ].join('\n');

      // When targeting Header.tsx, Header.tsx errors are processed FIRST and distinct symbols yield distinct signatures
      const sig1 = buildStructuredErrorSignature({
        errorText: err1,
        targetFilePath: 'src/app/page.tsx',
        preferredTargetPath: 'src/components/layout/Header.tsx',
        workspaceFiles,
      });
      const sig2 = buildStructuredErrorSignature({
        errorText: err2,
        targetFilePath: 'src/app/page.tsx',
        preferredTargetPath: 'src/components/layout/Header.tsx',
        workspaceFiles,
      });

      expect(sig1.signature).toBe('src/components/layout/Header.tsx::ReferenceError:getThemeClasses');
      expect(sig2.signature).toBe('src/components/layout/Header.tsx::ReferenceError:useThemeClasses');
      expect(sig1.signature).not.toBe(sig2.signature);
      expect(sig1.prioritizedErrorText.startsWith('ReferenceError: getThemeClasses')).toBe(true);

      // When only React #31 remains on page.tsx
      const reactOnly = buildStructuredErrorSignature({
        errorText:
          'Runtime/Console errors: Objects are not valid as a React child (found: object with keys {title, content})',
        targetFilePath: 'src/app/page.tsx',
        workspaceFiles,
      });
      expect(reactOnly.signature).toBe('src/app/page.tsx::REACT_31:content,title');
    });

    it('deterministically rewrites locatable React #31 object-child renders and emits exact JSX line numbers when unlocatable', () => {
      const err31 =
        'Objects are not valid as a React child (found: object with keys {title, content}).';

      // Case 1: mapped array of object literals with exact keys {title, content}
      const mappedSource = [
        'const features = [',
        "  { title: 'Roast', content: 'Small batch' },",
        "  { title: 'Brew', content: 'Pour over' },",
        '];',
        'export default function HomePage() {',
        '  return (',
        '    <main>',
        '      {features.map((feature, idx) => (',
        '        <div key={idx}>{feature}</div>',
        '      ))}',
        '    </main>',
        '  );',
        '}',
      ].join('\n');

      const mappedFix = fixReactChildObjectRender(mappedSource, err31);
      expect(mappedFix.changed).toBe(true);
      expect(mappedFix.rewrittenExpressions).toEqual(['feature']);
      expect(mappedFix.content).toContain('{feature.title}');
      expect(mappedFix.content).toContain('{feature.content}');
      expect(mappedFix.content).not.toContain('>{feature}<');

      // Case 2: direct object variable + nested property, while preserving JSX prop `card={card}`
      const directSource = [
        "const hero = { title: 'Welcome', content: 'Fresh beans' };",
        "const data = { note: { title: 'Hours', content: '7am-7pm' } };",
        'export default function HomePage() {',
        '  return <section><Card card={hero} /><div>{hero}</div><p>{data.note}</p></section>;',
        '}',
      ].join('\n');
      const directFix = fixReactChildObjectRender(directSource, err31);
      expect(directFix.changed).toBe(true);
      expect(directFix.rewrittenExpressions).toEqual(['hero', 'data.note']);
      expect(directFix.content).toContain('<Card card={hero} />');
      expect(directFix.content).toContain('{hero.title}');
      expect(directFix.content).toContain('{data.note.content}');

      // Case 3: unlocatable (prop from parent) -> conservative no-op + exact JSX line number guidance
      const propSource = [
        'export default function Card({ section }: { section: any }) {',
        '  return (',
        '    <article>',
        '      <div>{section}</div>',
        '    </article>',
        '  );',
        '}',
      ].join('\n');
      const propFix = fixReactChildObjectRender(propSource, err31);
      expect(propFix.changed).toBe(false);
      const guidance = buildReactChildObjectGuidance(err31, {
        path: 'src/components/Card.tsx',
        content: propSource,
      });
      expect(guidance).toContain('line 4: `{section}`');
      expect(guidance).toContain('{title, content}');
    });

    it('classifies runtime-preview-only failures vs TS/syntax failures accurately for graceful degradation', () => {
      // TS passed (commandExitCode 0, no syntax errors), only runtime preview failed -> true
      expect(
        isRuntimePreviewOnlyFailure({
          verified: false,
          status: 'failed',
          syntaxErrorFiles: [],
          commandExitCode: 0,
          stderr: '[Runtime Verification Errors]\nMinified React error #31',
          runtimeCheck: { ok: false },
        }),
      ).toBe(true);

      // TS failed (commandExitCode 1 or TS2304 in stderr) -> false (must hard-pause)
      expect(
        isRuntimePreviewOnlyFailure({
          verified: false,
          status: 'failed',
          syntaxErrorFiles: [],
          commandExitCode: 1,
          stderr: "src/app/page.tsx(5,1): error TS2304: Cannot find name 'Foo'.",
          runtimeCheck: { ok: false },
        }),
      ).toBe(false);

      // AST syntax error -> false (must hard-pause)
      expect(
        isRuntimePreviewOnlyFailure({
          verified: false,
          status: 'failed',
          syntaxErrorFiles: ['src/app/page.tsx'],
          commandExitCode: 0,
          stderr: '[Runtime Verification Errors]\nSyntaxError',
          runtimeCheck: { ok: false },
        }),
      ).toBe(false);

      // Runtime passed -> false
      expect(
        isRuntimePreviewOnlyFailure({
          verified: false,
          status: 'failed',
          syntaxErrorFiles: [],
          commandExitCode: 1,
          stderr: 'FAIL src/app/page.spec.tsx',
          runtimeCheck: { ok: true },
        }),
      ).toBe(false);

      // Timed-out / null commandExitCode -> false (must hard-pause)
      expect(
        isRuntimePreviewOnlyFailure({
          verified: false,
          status: 'failed',
          syntaxErrorFiles: [],
          commandExitCode: null,
          stderr: '[Runtime Verification Errors]\nMinified React error #31',
          runtimeCheck: { ok: false },
        }),
      ).toBe(false);
    });

    it('handles multiline Runtime/Console stack traces, stackless ReferenceError caller attribution, self-stubbing utils.ts, useState React #31, and arrow-body safety', () => {
      const workspaceFiles = [
        {
          path: 'src/app/page.tsx',
          content: 'import Header from "@/components/layout/Header";\nexport default function HomePage() { return <Header />; }\n',
        },
        {
          path: 'src/components/layout/Header.tsx',
          content: '"use client";\nexport default function Header() { return <header className={getThemeClasses()} />; }\n',
        },
      ];

      // 1. Multiline `Runtime/Console errors:` with ` | ` separator preserves stack frames per error
      const multilineRuntimeErr = [
        'Runtime/Console errors: ReferenceError: getThemeClasses is not defined',
        '    at Header (src/components/layout/Header.tsx:12:5) | Minified React error #31; visit https://react.dev/errors/31?args[]=object%20with%20keys%20%7Btitle%2C%20content%7D',
        '    at HomePage (src/app/page.tsx:8:5)',
      ].join('\n');
      const multiSig = buildStructuredErrorSignature({
        errorText: multilineRuntimeErr,
        targetFilePath: 'src/app/page.tsx',
        preferredTargetPath: 'src/components/layout/Header.tsx',
        workspaceFiles,
      });
      expect(multiSig.signature).toBe('src/components/layout/Header.tsx::ReferenceError:getThemeClasses');
      expect(multiSig.entries.length).toBe(2);
      const r31Entry = multiSig.entries.find((e) => e.code === 'REACT_31');
      expect(r31Entry?.filePath).toBe('src/app/page.tsx');

      // 2. Stackless ReferenceError attributes to the unique workspace file calling the identifier
      const stacklessErr = 'Runtime/Console errors: ReferenceError: getThemeClasses is not defined';
      const stacklessTargets = parseDeterministicAutoFixTargets(
        stacklessErr,
        'src/app/page.tsx',
        workspaceFiles,
      );
      expect(stacklessTargets.missingImportTargets.get('src/components/layout/Header.tsx')).toEqual([
        'getThemeClasses',
      ]);
      expect(stacklessTargets.missingImportTargets.has('src/app/page.tsx')).toBe(false);

      // 3. Self-stubbing inside src/lib/utils.ts appends stub without circular self-import
      const utilsSelf = synthesizeMissingHelperStub({
        identifier: 'formatHelper',
        offendingFilePath: 'src/lib/utils.ts',
        offendingFileContent: 'export function run() { return formatHelper("x"); }\n',
        utilsFileContent: 'export function run() { return formatHelper("x"); }\n',
      });
      expect(utilsSelf.ok).toBe(true);
      expect(utilsSelf.addedImport).toBeNull();
      expect(utilsSelf.offendingContent).toContain('export function formatHelper(..._args: any[]): string');
      expect(utilsSelf.offendingContent).not.toContain("from './utils'");

      // 4. JSX call with object literal argument infers `null`
      expect(
        inferHelperStubReturnShape(
          'export function Badge() { return <div>{renderBadge({ theme: "dark" })}</div>; }',
          'renderBadge',
        ),
      ).toEqual({ kind: 'null' });

      // 5. React #31 handles useState({ ... }), JSX text-with-colon, and never corrupts arrow bodies `() => { card }`
      const err31 = 'Objects are not valid as a React child (found: object with keys {title, content}).';
      const edgeReact31Src = [
        'import { useState } from "react";',
        'export default function Page() {',
        '  const [card] = useState({ title: "A", content: "B" });',
        '  const noop = () => { card }',
        '  const x = 1;',
        '  return <div>Card: {card}</div>;',
        '}',
      ].join('\n');
      const edgeFix = fixReactChildObjectRender(edgeReact31Src, err31);
      expect(edgeFix.changed).toBe(true);
      expect(edgeFix.rewrittenExpressions).toEqual(['card']);
      expect(edgeFix.content).toContain('const noop = () => { card }');
      expect(edgeFix.content).toContain('{card.title}');
      expect(edgeFix.content).toContain('{card.content}');
    });
  });
});
