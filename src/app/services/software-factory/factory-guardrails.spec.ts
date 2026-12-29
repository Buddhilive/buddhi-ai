import { describe, expect, it } from 'vitest';
import {
  EvidenceLedger,
  FuzzyReplaceEngine,
  looksLikeToolEnvelope,
  normalizePatchText,
  RepeatCallTracker,
  stripLineNumberPrefixes,
} from './factory-guardrails';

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
});
