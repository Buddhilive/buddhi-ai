import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ensureFactoryWasm } from '../software-factory/factory-wasm-bridge';
import { BuiltInAiEngineService } from '../ai-engines/built-in-ai-engine.service';
import { LiteRtLmEngineService } from '../ai-engines/litert-lm-engine.service';
import { SettingsService } from '../settings.service';
import { Mem0ConsolidatorService } from './mem0-consolidator.service';
import { MemoryService } from './memory.service';
import { DEFAULT_MEMGPT_CONFIG } from './memory.types';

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

describe('Mem0ConsolidatorService', () => {
  function setup(opts?: { preferBuiltIn?: boolean; mode?: 'off' | 'memgpt' | 'mem0' | 'hybrid'; interval?: number }) {
    const completionMock = vi.fn();
    const applyBatchMock = vi.fn().mockResolvedValue({
      factsAdded: 1,
      factsUpdated: 1,
      factsDeleted: 0,
      relationsAdded: 1,
      relationsUpdated: 0,
      relationsDeleted: 0,
    });
    const searchArchivalMock = vi.fn().mockResolvedValue({ items: [], mode: 'fts', totalCount: 0 });
    const searchGraphMock = vi.fn().mockResolvedValue([]);

    TestBed.configureTestingModule({
      providers: [
        Mem0ConsolidatorService,
        {
          provide: MemoryService,
          useValue: {
            searchArchival: searchArchivalMock,
            searchGraph: searchGraphMock,
            applyMem0Batch: applyBatchMock,
          },
        },
        {
          provide: SettingsService,
          useValue: {
            memGpt: signal({
              ...DEFAULT_MEMGPT_CONFIG,
              mode: opts?.mode ?? 'mem0',
              enabled: (opts?.mode ?? 'mem0') !== 'off',
              mem0PreferBuiltInAi: opts?.preferBuiltIn ?? true,
              mem0BatchTurnInterval: opts?.interval ?? 3,
            }),
          },
        },
        {
          provide: BuiltInAiEngineService,
          useValue: {
            status: signal('ready'),
            activeModelId: signal('gemini-nano-prompt'),
            chat: { completion: completionMock },
          },
        },
        {
          provide: LiteRtLmEngineService,
          useValue: {
            status: signal('idle'),
            activeModelId: signal(null),
            chat: { completion: vi.fn() },
          },
        },
      ],
    });

    return {
      service: TestBed.inject(Mem0ConsolidatorService),
      completionMock,
      applyBatchMock,
      searchArchivalMock,
      searchGraphMock,
    };
  }

  it('triggers batch consolidation every N turns in mem0 mode', () => {
    const { service } = setup({ mode: 'mem0', interval: 3 });
    expect(service.recordTurnAndCheckDue('t1')).toBe(false);
    expect(service.recordTurnAndCheckDue('t1')).toBe(false);
    expect(service.recordTurnAndCheckDue('t1')).toBe(true);
    expect(service.recordTurnAndCheckDue('t1')).toBe(false);
  });

  it('runs 2-pass extraction + reconciliation and commits atomically', async () => {
    const { service, completionMock, applyBatchMock } = setup();
    completionMock
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({
                facts: [{ text: 'User moved to Singapore', scope: 'user', tags: ['location'] }],
                triplets: [
                  {
                    source: 'User',
                    sourceType: 'person',
                    relation: 'LIVES_IN',
                    target: 'Singapore',
                    targetType: 'place',
                    scope: 'user',
                  },
                ],
              }),
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({
                factOps: [
                  { op: 'ADD', text: 'User moved to Singapore', scope: 'user', tags: ['location'] },
                  { op: 'UPDATE', targetId: 'old-1', text: 'User lives in Singapore', scope: 'user' },
                ],
                relationOps: [
                  {
                    op: 'ADD',
                    source: 'User',
                    sourceType: 'person',
                    relation: 'LIVES_IN',
                    target: 'Singapore',
                    targetType: 'place',
                    scope: 'user',
                  },
                ],
              }),
            },
          },
        ],
      });

    const res = await service.consolidateThread({
      threadId: 'thread-1',
      activeModelId: 'gemini-nano-prompt',
      messages: [
        { id: 'm1', role: 'user', content: 'I moved to Singapore last week!', timestamp: new Date().toISOString() },
      ],
    });

    expect(completionMock).toHaveBeenCalledTimes(2);
    expect(applyBatchMock).toHaveBeenCalledTimes(1);
    expect(res.factsAdded).toBe(1);
    expect(res.factsUpdated).toBe(1);
    expect(res.relationsAdded).toBe(1);
    expect(res.engineUsed).toBe('built-in-ai');
  });

  it('uses native tool calling as primary for Pass 1 and Pass 2', async () => {
    const { service, completionMock, applyBatchMock } = setup();
    completionMock
      .mockImplementationOnce(async (req) => {
        expect(req.tools).toHaveLength(1);
        expect(req.tools[0].name).toBe('submit_mem0_extraction');
        await req.tools[0].execute({
          facts: [{ text: 'User uses Angular 20', scope: 'user', tags: ['tech'] }],
          triplets: [
            {
              source: 'User',
              sourceType: 'person',
              relation: 'USES',
              target: 'Angular 20',
              targetType: 'tool',
              scope: 'user',
            },
          ],
        });
        return { choices: [{ message: { content: 'Done.' } }] };
      })
      .mockImplementationOnce(async (req) => {
        expect(req.tools).toHaveLength(1);
        expect(req.tools[0].name).toBe('submit_mem0_reconciliation');
        await req.tools[0].execute({
          factOps: [{ op: 'ADD', text: 'User uses Angular 20', scope: 'user', tags: ['tech'] }],
          relationOps: [
            {
              op: 'ADD',
              source: 'User',
              sourceType: 'person',
              relation: 'USES',
              target: 'Angular 20',
              targetType: 'tool',
              scope: 'user',
            },
          ],
        });
        return { choices: [{ message: { content: 'Done.' } }] };
      });

    const res = await service.consolidateThread({
      threadId: 'thread-native',
      activeModelId: 'gemini-nano-prompt',
      messages: [
        { id: 'm1', role: 'user', content: 'I build apps with Angular 20.', timestamp: new Date().toISOString() },
      ],
    });

    expect(completionMock).toHaveBeenCalledTimes(2);
    expect(applyBatchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        factOps: [expect.objectContaining({ op: 'ADD', text: 'User uses Angular 20' })],
        relationOps: [expect.objectContaining({ op: 'ADD', relation: 'USES', target: 'Angular 20' })],
      }),
    );
    expect(res.factsAdded).toBe(1);
  });

  it('retries with JSON fallback when native tool calling throws', async () => {
    const { service, completionMock, applyBatchMock } = setup();
    completionMock
      .mockRejectedValueOnce(new Error('Tools unsupported'))
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({
                facts: [{ text: 'User likes tea', scope: 'user', tags: ['pref'] }],
                triplets: [],
              }),
            },
          },
        ],
      })
      .mockRejectedValueOnce(new Error('Tools unsupported'))
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({
                factOps: [{ op: 'ADD', text: 'User likes tea', scope: 'user', tags: ['pref'] }],
                relationOps: [],
              }),
            },
          },
        ],
      });

    const res = await service.consolidateThread({
      threadId: 'thread-fallback',
      activeModelId: 'gemini-nano-prompt',
      messages: [
        { id: 'm1', role: 'user', content: 'I really like green tea.', timestamp: new Date().toISOString() },
      ],
    });

    expect(completionMock).toHaveBeenCalledTimes(4);
    expect(completionMock.mock.calls[0][0].tools).toHaveLength(1);
    expect(completionMock.mock.calls[1][0].tools).toBeUndefined();
    expect(completionMock.mock.calls[2][0].tools).toHaveLength(1);
    expect(completionMock.mock.calls[3][0].tools).toBeUndefined();
    expect(applyBatchMock).toHaveBeenCalledTimes(1);
    expect(res.factsAdded).toBe(1);
  });
});
