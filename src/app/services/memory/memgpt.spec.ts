import { describe, expect, it } from 'vitest';
import { computeContextBudget, formatCoreMemoryBlockXml, truncateToTokenBudget } from './context-budget';
import {
  extractSalientFactHeuristic,
  parseMemGptToolCalls,
  resolveMemGptExecutionMode,
} from './tool-call-adapter';

describe('context-budget', () => {
  it('partitions 8000 tokens as 20/15/15/50 and computes pressure levels', () => {
    const config = { maxContextTokens: 8000, warnRatio: 0.7, evictRatio: 0.85 };
    const ok = computeContextBudget({
      config,
      systemAndCoreText: 'a'.repeat(400),
      summaryText: '',
      retrievedText: '',
      fifoText: 'b'.repeat(400),
    });
    expect(ok.systemAndCoreBudget).toBe(1600);
    expect(ok.summaryBudget).toBe(1200);
    expect(ok.retrievedBudget).toBe(1200);
    expect(ok.fifoBudget).toBe(4000);
    expect(ok.pressureLevel).toBe('ok');

    const warn = computeContextBudget({
      config,
      systemAndCoreText: 'a'.repeat(4000),
      summaryText: '',
      retrievedText: '',
      fifoText: 'b'.repeat(19200),
    });
    expect(warn.pressureLevel).toBe('warn');

    const evict = computeContextBudget({
      config,
      systemAndCoreText: 'a'.repeat(4000),
      summaryText: '',
      retrievedText: '',
      fifoText: 'b'.repeat(24000),
    });
    expect(evict.pressureLevel).toBe('evict');
  });

  it('formats non-empty core memory blocks as XML and truncates to token budget', () => {
    const xml = formatCoreMemoryBlockXml([
      { id: '1', personaId: 'default', label: 'human', content: 'Prefers concise answers.', charLimit: 1500, updatedAt: 1 },
      { id: '2', personaId: 'default', label: 'persona', content: '   ', charLimit: 1500, updatedAt: 1 },
    ]);
    expect(xml).toContain('<core_memory>');
    expect(xml).toContain('<human chars="24/1500">');
    expect(xml).not.toContain('<persona');

    expect(truncateToTokenBudget('abcdefghij', 2)).toBe('abcde...');
  });
});

describe('tool-call-adapter', () => {
  it('routes small on-device models to fallback and larger models to capable mode', () => {
    expect(resolveMemGptExecutionMode('built-in-gemini-nano')).toBe('fallback');
    expect(resolveMemGptExecutionMode('litert-gemma-4-e2b')).toBe('fallback');
    expect(resolveMemGptExecutionMode('litert-gemma-4-e4b')).toBe('capable');
  });

  it('parses valid <mem_call> blocks, strips malformed ones, and preserves visible text', () => {
    const parsed = parseMemGptToolCalls(
      'Checking memory <mem_call>{"tool":"archival_memory_search","args":{"query":"Q3"},"heartbeat":true}</mem_call> <mem_call>{bad}</mem_call> Done.',
    );
    expect(parsed.calls).toEqual([
      { tool: 'archival_memory_search', args: { query: 'Q3' }, heartbeat: true },
    ]);
    expect(parsed.visibleText).toBe('Checking memory   Done.');
  });

  it('extracts salient user facts heuristically in fallback mode', () => {
    expect(extractSalientFactHeuristic('I prefer TypeScript strict mode for all projects.')).toBe(
      'I prefer TypeScript strict mode for all projects.',
    );
    expect(extractSalientFactHeuristic('What is 2 + 2?')).toBeNull();
  });
});
