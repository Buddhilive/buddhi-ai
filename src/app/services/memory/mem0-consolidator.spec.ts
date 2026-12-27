import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { BuiltInAiEngineService } from '../ai-engines/built-in-ai-engine.service';
import { LiteRtLmEngineService } from '../ai-engines/litert-lm-engine.service';
import { SettingsService } from '../settings.service';
import { Mem0ConsolidatorService } from './mem0-consolidator.service';
import { MemoryService } from './memory.service';
import { DEFAULT_MEMGPT_CONFIG } from './memory.types';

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
});
