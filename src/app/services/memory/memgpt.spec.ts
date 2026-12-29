import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ensureFactoryWasm } from '../software-factory/factory-wasm-bridge';
import { SettingsService } from '../settings.service';
import { computeContextBudget, formatCoreMemoryBlockXml, truncateToTokenBudget } from './context-budget';
import { MemGptOrchestratorService } from './memgpt-orchestrator.service';
import { MemoryService } from './memory.service';
import { DEFAULT_MEMGPT_CONFIG } from './memory.types';
import {
  buildMemGptNativeInstructions,
  extractSalientFactHeuristic,
  MEMGPT_NATIVE_TOOL_DEFINITIONS,
  parseMemGptToolCalls,
  resolveMemGptExecutionMode,
} from './tool-call-adapter';

interface NodeProcessLike {
  cwd(): string;
  getBuiltinModule(id: 'node:fs'): { readFileSync(path: string): Uint8Array };
  getBuiltinModule(id: 'node:path'): { resolve(...paths: string[]): string };
}

beforeAll(async () => {
  const proc = (globalThis as unknown as { process: NodeProcessLike }).process;
  const fs = proc.getBuiltinModule('node:fs');
  const path = proc.getBuiltinModule('node:path');
  const wasmPath = path.resolve(proc.cwd(), 'public/assets/wasm/factory_core/factory_core_bg.wasm');
  await ensureFactoryWasm({ wasmBytes: new Uint8Array(fs.readFileSync(wasmPath)) });
});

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

    const truncated = truncateToTokenBudget('alpha beta gamma delta epsilon zeta eta theta', 4);
    expect(truncated.endsWith('...')).toBe(true);
    expect(truncated.length).toBeLessThan('alpha beta gamma delta epsilon zeta eta theta'.length);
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

  it('exposes native tool schemas and concise native instructions', () => {
    const names = MEMGPT_NATIVE_TOOL_DEFINITIONS.map((t) => t.name);
    expect(names).toEqual([
      'core_memory_append',
      'core_memory_replace',
      'archival_memory_insert',
      'archival_memory_search',
      'recall_memory_search',
    ]);
    const instructions = buildMemGptNativeInstructions(true);
    expect(instructions).toContain('core_memory_append');
    expect(instructions).toContain('MEMORY PRESSURE WARNING');
    expect(instructions).not.toContain('<mem_call>');
  });
});

describe('MemGptOrchestratorService native tools', () => {
  it('builds executable native EngineTools that dispatch to MemoryService and emit trace spans', async () => {
    const insertArchival = vi.fn().mockResolvedValue({ id: 'a1', content: 'Likes Rust' });
    TestBed.configureTestingModule({
      providers: [
        MemGptOrchestratorService,
        {
          provide: MemoryService,
          useValue: {
            insertArchival,
            appendCoreBlock: vi.fn(),
            replaceInCoreBlock: vi.fn(),
            searchArchival: vi.fn(),
            searchRecall: vi.fn(),
          },
        },
        {
          provide: SettingsService,
          useValue: {
            memGpt: signal({ ...DEFAULT_MEMGPT_CONFIG, mode: 'memgpt', enabled: true }),
          },
        },
      ],
    });

    const orchestrator = TestBed.inject(MemGptOrchestratorService);
    const traceEvents: unknown[] = [];
    const tools = orchestrator.buildNativeTools({
      threadId: 'thread-42',
      onTraceEvent: (ev) => traceEvents.push(ev),
    });

    const archivalInsert = tools.find((t) => t.name === 'archival_memory_insert');
    expect(archivalInsert).toBeDefined();
    const res = await archivalInsert!.execute({ content: 'Likes Rust', tags: ['lang'] });

    expect(insertArchival).toHaveBeenCalledWith('Likes Rust', {
      threadId: 'thread-42',
      tags: ['lang'],
      source: 'agent',
    });
    expect(res).toEqual({ ok: true, output: { id: 'a1', content: 'Likes Rust' } });
    expect(traceEvents.length).toBe(2);
  });
});
