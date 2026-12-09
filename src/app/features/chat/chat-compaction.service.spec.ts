import { PLATFORM_ID, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, vi } from 'vitest';
import type { ModelInferenceEngine, OpenAiChatCompletionRequest } from '../../services/ai-engines/ai-engine.types';
import { ModelEngineCoordinatorService } from '../../services/ai-engines/model-engine-coordinator.service';
import { ModelManagementService } from '../../services/model-management.service';
import type { SystemCapabilityProfile } from '../../services/model-management.types';
import {
  ChatCompactionService,
  COMPACTION_TRIGGER_TOKENS,
  estimateTokens,
  MAX_CONTEXT_TOKENS,
  MAX_RETAINED_TAIL_TOKENS,
  MAX_SUMMARIZE_CHUNK_TOKENS,
  RECENT_MESSAGES_TO_KEEP,
} from './chat-compaction.service';
import type { ChatMessage, ChatThread } from './chat.models';

function makeProfile(overrides: Partial<SystemCapabilityProfile> = {}): SystemCapabilityProfile {
  return {
    isBrowser: true,
    builtInAiSupported: false,
    promptApiSupported: false,
    promptApiStatus: 'unavailable',
    summarizerSupported: false,
    summarizerStatus: 'unavailable',
    translatorSupported: false,
    translatorStatus: 'unavailable',
    webGpuAvailable: true,
    deviceMemoryGb: 8,
    hardwareConcurrency: 8,
    availableStorageBytes: 10_000_000_000,
    storageQuotaBytes: 20_000_000_000,
    online: true,
    recommendedModelId: null,
    recommendationReason: 'Test',
    ...overrides,
  };
}

function makeMessages(count: number, charsEach = 400): ChatMessage[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `m-${i + 1}`,
    role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
    timestamp: '10:00',
    content: `msg-${i + 1} ` + 'x'.repeat(charsEach),
  }));
}

describe('ChatCompactionService', () => {
  const originalSummarizer = (globalThis as Record<string, unknown>)['Summarizer'];

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalSummarizer === undefined) {
      delete (globalThis as Record<string, unknown>)['Summarizer'];
    } else {
      (globalThis as Record<string, unknown>)['Summarizer'] = originalSummarizer;
    }
  });

  it('triggers compaction when effective context reaches 80% of max context (6400 tokens)', () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'browser' },
        {
          provide: ModelManagementService,
          useValue: { systemProfile: signal(makeProfile()) },
        },
        {
          provide: ModelEngineCoordinatorService,
          useValue: { ensureEngineReady: vi.fn() },
        },
      ],
    });

    const service = TestBed.inject(ChatCompactionService);
    const smallThread: ChatThread = {
      id: 't1',
      title: 'Small',
      updatedAt: 'Now',
      modelId: 'litert-gemma-4-e2b-it',
      messages: makeMessages(4, 100),
    };
    expect(service.needsCompaction(smallThread)).toBe(false);

    const eightyPercentThread: ChatThread = {
      id: 't2',
      title: 'EightyPercent',
      updatedAt: 'Now',
      modelId: 'litert-gemma-4-e2b-it',
      messages: makeMessages(7, 4000), // ~7,000 tokens (>= 6,400, < 8,000)
    };
    expect(service.computeEffectiveContextTokens(eightyPercentThread).totalTokens).toBeGreaterThanOrEqual(
      COMPACTION_TRIGGER_TOKENS,
    );
    expect(service.computeEffectiveContextTokens(eightyPercentThread).totalTokens).toBeLessThan(
      MAX_CONTEXT_TOKENS,
    );
    expect(service.needsCompaction(eightyPercentThread)).toBe(true);
  });

  it('prioritizes Chrome Summarizer API over active Web LLM model when supported and available', async () => {
    const destroy = vi.fn();
    const summarize = vi.fn(async () => 'Summarized via Chrome Summarizer API.');
    (globalThis as Record<string, unknown>)['Summarizer'] = {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({ summarize, destroy })),
    };

    const ensureEngineReady = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'browser' },
        {
          provide: ModelManagementService,
          useValue: {
            systemProfile: signal(
              makeProfile({
                builtInAiSupported: true,
                summarizerSupported: true,
                summarizerStatus: 'available',
              }),
            ),
          },
        },
        {
          provide: ModelEngineCoordinatorService,
          useValue: { ensureEngineReady },
        },
      ],
    });

    const service = TestBed.inject(ChatCompactionService);
    const messages = makeMessages(8, 400); // ~100 tokens each -> last 4 fit within MAX_RETAINED_TAIL_TOKENS
    // Pad the first 4 messages so total exceeds 8000 tokens
    messages[0] = { ...messages[0], content: 'x'.repeat(16000) };
    messages[1] = { ...messages[1], content: 'x'.repeat(16000) };
    const thread: ChatThread = {
      id: 't-sum',
      title: 'Summarizer test',
      updatedAt: 'Now',
      modelId: 'litert-gemma-4-e2b-it',
      messages,
    };

    const result = await service.compactThread(thread, 'litert-gemma-4-e2b-it');
    expect(result).toEqual({
      compactedSummary: 'Summarized via Chrome Summarizer API.',
      compactedUpToMessageId: messages[messages.length - RECENT_MESSAGES_TO_KEEP - 1].id,
    });
    expect(summarize).toHaveBeenCalled();
    expect(destroy).toHaveBeenCalled();
    expect(ensureEngineReady).not.toHaveBeenCalled();

    const compactedThread: ChatThread = { ...thread, ...result! };
    expect(service.computeEffectiveContextTokens(compactedThread).totalTokens).toBeLessThan(
      MAX_CONTEXT_TOKENS,
    );
    expect(service.needsCompaction(compactedThread)).toBe(false);
  });

  it('falls back to active Web LLM model when Summarizer API is unavailable', async () => {
    const completion = vi.fn(async (_req: OpenAiChatCompletionRequest) => ({
      id: 'sum-1',
      object: 'chat.completion' as const,
      created: 1700000000,
      model: 'litert-gemma-4-e2b-it',
      choices: [
        {
          index: 0,
          message: { role: 'assistant' as const, content: 'Summarized via Web LLM.' },
          finish_reason: 'stop' as const,
        },
      ],
    }));

    const mockEngine: ModelInferenceEngine = {
      engineId: 'litert-lm',
      status: signal('ready'),
      activeModelId: signal('litert-gemma-4-e2b-it'),
      initialize: vi.fn(),
      destroy: vi.fn(),
      chat: { completion },
    };

    const ensureEngineReady = vi.fn(async () => mockEngine);

    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'browser' },
        {
          provide: ModelManagementService,
          useValue: {
            systemProfile: signal(
              makeProfile({
                summarizerSupported: false,
                summarizerStatus: 'unavailable',
              }),
            ),
          },
        },
        {
          provide: ModelEngineCoordinatorService,
          useValue: { ensureEngineReady },
        },
      ],
    });

    const service = TestBed.inject(ChatCompactionService);
    const messages = makeMessages(6, 400);
    messages[0] = { ...messages[0], content: 'x'.repeat(32000) };
    const thread: ChatThread = {
      id: 't-llm',
      title: 'Web LLM fallback',
      updatedAt: 'Now',
      modelId: 'litert-gemma-4-e2b-it',
      messages,
    };

    const result = await service.compactThread(thread, 'litert-gemma-4-e2b-it');
    expect(result).toEqual({
      compactedSummary: 'Summarized via Web LLM.',
      compactedUpToMessageId: messages[messages.length - RECENT_MESSAGES_TO_KEEP - 1].id,
    });
    expect(ensureEngineReady).toHaveBeenCalledWith('litert-gemma-4-e2b-it', undefined);
    expect(completion).toHaveBeenCalled();
  });

  it('uses global Summarizer API even before ModelManagementService profile finishes probing, and chunks huge transcripts', async () => {
    const chunkInputs: string[] = [];
    const summarize = vi.fn(async (input: string) => {
      chunkInputs.push(input);
      return `Summary step ${chunkInputs.length}`;
    });
    const destroy = vi.fn();
    (globalThis as Record<string, unknown>)['Summarizer'] = {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({ summarize, destroy })),
    };

    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'browser' },
        {
          provide: ModelManagementService,
          useValue: {
            systemProfile: signal(makeProfile({ summarizerSupported: false, summarizerStatus: 'unavailable' })),
          },
        },
        {
          provide: ModelEngineCoordinatorService,
          useValue: { ensureEngineReady: vi.fn() },
        },
      ],
    });

    const service = TestBed.inject(ChatCompactionService);
    const messages = makeMessages(8, 8000); // ~2000 tokens each -> ~16,000 tokens total
    const thread: ChatThread = {
      id: 't-cold-chunked',
      title: 'Cold load chunked',
      updatedAt: 'Now',
      modelId: 'gemini-nano-prompt',
      messages,
    };

    const result = await service.compactThread(thread, 'gemini-nano-prompt');
    expect(result).not.toBeNull();
    expect(result!.compactedSummary).toBe(`Summary step ${chunkInputs.length}`);
    expect(chunkInputs.length).toBeGreaterThan(1);
    for (const input of chunkInputs) {
      expect(estimateTokens(input)).toBeLessThanOrEqual(MAX_SUMMARIZE_CHUNK_TOKENS + 50);
    }
    expect(destroy).toHaveBeenCalledTimes(chunkInputs.length);
  });

  it('caps retained tail by token budget when recent messages are large so context drops below 8000', async () => {
    (globalThis as Record<string, unknown>)['Summarizer'] = {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({
        summarize: vi.fn(async () => 'Compact summary.'),
        destroy: vi.fn(),
      })),
    };

    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'browser' },
        {
          provide: ModelManagementService,
          useValue: {
            systemProfile: signal(
              makeProfile({
                builtInAiSupported: true,
                summarizerSupported: true,
                summarizerStatus: 'available',
              }),
            ),
          },
        },
        {
          provide: ModelEngineCoordinatorService,
          useValue: { ensureEngineReady: vi.fn() },
        },
      ],
    });

    const service = TestBed.inject(ChatCompactionService);
    // 6 messages of ~2500 tokens each (10,000 chars) = ~15,000 tokens total
    const messages = makeMessages(6, 10000);
    const thread: ChatThread = {
      id: 't-huge-tail',
      title: 'Huge tail',
      updatedAt: 'Now',
      modelId: 'litert-gemma-4-e2b-it',
      messages,
    };

    const result = await service.compactThread(thread, 'litert-gemma-4-e2b-it');
    expect(result).not.toBeNull();

    const compactedThread: ChatThread = { ...thread, ...result! };
    const usage = service.computeEffectiveContextTokens(compactedThread);
    expect(usage.totalTokens).toBeLessThanOrEqual(MAX_RETAINED_TAIL_TOKENS + 100);
    expect(service.needsCompaction(compactedThread)).toBe(false);
    expect(service.needsCompaction(compactedThread, 'Follow-up question')).toBe(false);
  });

  it('compacts when the last sent message itself exceeds 8000 tokens and splits on QuotaExceededError', async () => {
    let calls = 0;
    const summarize = vi.fn(async (input: string) => {
      calls += 1;
      if (input.length > 3600) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      return `Compact summary ${calls}`;
    });
    const destroy = vi.fn();
    (globalThis as Record<string, unknown>)['Summarizer'] = {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({ summarize, destroy })),
    };

    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'browser' },
        {
          provide: ModelManagementService,
          useValue: { systemProfile: signal(makeProfile()) },
        },
        {
          provide: ModelEngineCoordinatorService,
          useValue: { ensureEngineReady: vi.fn() },
        },
      ],
    });

    const service = TestBed.inject(ChatCompactionService);
    const messages: ChatMessage[] = [
      { id: 'm-1', role: 'user', timestamp: '10:00', content: 'hi' },
      { id: 'm-2', role: 'assistant', timestamp: '10:00', content: 'hello' },
      { id: 'm-huge-last', role: 'user', timestamp: '10:01', content: 'x'.repeat(40000) },
    ];
    const thread: ChatThread = {
      id: 't-huge-last',
      title: 'Huge last message',
      updatedAt: 'Now',
      modelId: 'gemini-nano-prompt',
      messages,
    };

    expect(service.needsCompaction(thread)).toBe(true);
    const result = await service.compactThread(thread, 'gemini-nano-prompt');
    expect(result).not.toBeNull();
    expect(result!.compactedUpToMessageId).toBe('m-huge-last');

    const compactedThread: ChatThread = { ...thread, ...result! };
    expect(service.computeEffectiveContextTokens(compactedThread).totalTokens).toBeLessThan(
      MAX_CONTEXT_TOKENS,
    );
    expect(service.needsCompaction(compactedThread)).toBe(false);
    expect(summarize.mock.calls.length).toBeGreaterThan(2);
  });

  it('falls back to active LLM when Chrome Summarizer throws un-signaled AbortError', async () => {
    const destroy = vi.fn();
    (globalThis as Record<string, unknown>)['Summarizer'] = {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({
        summarize: vi.fn(async () => {
          throw new DOMException('The request was cancelled.', 'AbortError');
        }),
        destroy,
      })),
    };

    const completion = vi.fn(async (_req: OpenAiChatCompletionRequest) => ({
      id: 'c-fallback',
      object: 'chat.completion' as const,
      created: Date.now(),
      model: 'litert-gemma-4-e2b-it',
      choices: [
        {
          index: 0,
          message: { role: 'assistant' as const, content: 'Fallback summary after Summarizer cancel' },
          finish_reason: 'stop' as const,
        },
      ],
    }));

    const engine: Partial<ModelInferenceEngine> = {
      chat: {
        completion,
        completionStream: vi.fn(),
      },
    };

    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'browser' },
        {
          provide: ModelManagementService,
          useValue: { systemProfile: signal(makeProfile()) },
        },
        {
          provide: ModelEngineCoordinatorService,
          useValue: { ensureEngineReady: vi.fn(async () => engine) },
        },
      ],
    });

    const service = TestBed.inject(ChatCompactionService);
    const controller = new AbortController();
    const thread: ChatThread = {
      id: 't-abort-fallback',
      title: 'Abort Fallback',
      updatedAt: 'Now',
      modelId: 'litert-gemma-4-e2b-it',
      messages: makeMessages(8, 3600),
    };

    const result = await service.compactThread(thread, 'litert-gemma-4-e2b-it', controller.signal);
    expect(result?.compactedSummary).toBe('Fallback summary after Summarizer cancel');
    expect(completion).toHaveBeenCalled();
    expect(destroy).toHaveBeenCalled();
  });
});
