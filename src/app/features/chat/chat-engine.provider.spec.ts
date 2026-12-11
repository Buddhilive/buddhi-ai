import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import type {
  EngineStreamOptions,
  ModelInferenceEngine,
  OpenAiChatCompletionRequest,
} from '../../services/ai-engines/ai-engine.types';
import { ModelEngineCoordinatorService } from '../../services/ai-engines/model-engine-coordinator.service';
import { ChatEngineProvider } from './chat-engine.provider';
import type { ChatModelOption, ChatResponseBranch, ChatResponseRequest } from './chat.models';

function makeModel(engineKind: 'built-in-ai' | 'litert-lm'): ChatModelOption {
  return {
    id: engineKind === 'built-in-ai' ? 'gemini-nano-prompt' : 'litert-gemma-4-e2b-it',
    name: engineKind === 'built-in-ai' ? 'Gemini Nano' : 'Gemma 4 E2B',
    provider: engineKind === 'built-in-ai' ? 'gemini' : 'google',
    group: engineKind === 'built-in-ai' ? 'Built-in AI' : 'Web LLM',
    summary: 'Local',
    engineKind,
  };
}

describe('ChatEngineProvider', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('streams reasoning and content chunks, tracks tokens/duration, and routes through ensureEngineReady', async () => {
    const completionStream = vi.fn(
      async (_req: OpenAiChatCompletionRequest, options?: EngineStreamOptions) => {
        options?.onChunk?.({
          id: 'c1',
          model: 'litert-gemma-4-e2b-it',
          delta: { reasoning: 'Analyzing...' },
        });
        options?.onChunk?.({
          id: 'c1',
          model: 'litert-gemma-4-e2b-it',
          delta: { content: 'Here is the answer.' },
        });
        return {
          id: 'c1',
          object: 'chat.completion' as const,
          created: 1700000000,
          model: 'litert-gemma-4-e2b-it',
          choices: [
            {
              index: 0,
              message: { role: 'assistant' as const, content: 'Here is the answer.', reasoning: 'Analyzing...' },
              finish_reason: 'stop' as const,
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 27, total_tokens: 37 },
        };
      },
    );

    const mockEngine: ModelInferenceEngine = {
      engineId: 'litert-lm',
      status: signal('ready'),
      activeModelId: signal('litert-gemma-4-e2b-it'),
      chat: { completion: vi.fn(), completionStream },
      initialize: vi.fn(),
      destroy: vi.fn(),
    };

    const ensureEngineReady = vi.fn().mockResolvedValue(mockEngine);

    TestBed.configureTestingModule({
      providers: [
        ChatEngineProvider,
        { provide: ModelEngineCoordinatorService, useValue: { ensureEngineReady } },
      ],
    });

    const provider = TestBed.inject(ChatEngineProvider);

    let branch: ChatResponseBranch = {
      id: 'b1',
      sources: [],
      content: '',
      reasoning: '',
      isReasoningStreaming: false,
      isStreaming: false,
    };

    const statuses: string[] = [];
    let completed = false;

    const req: ChatResponseRequest = {
      threadId: 't1',
      messageId: 'm2',
      branchId: 'b1',
      prompt: 'Explain LiteRT-LM',
      model: makeModel('litert-lm'),
      reasoningEnabled: true,
      history: [{ id: 'm0', role: 'user', timestamp: '10:00', content: 'Hi' }],
      attachments: [],
      attachmentNames: [],
      variantIndex: 0,
    };

    await new Promise<void>((resolve) => {
      provider.streamResponse(req, {
        onStatusChange: (s) => statuses.push(s),
        onPatchBranch: (updater) => {
          branch = updater(branch);
        },
        onComplete: () => {
          completed = true;
          resolve();
        },
      });
    });

    expect(ensureEngineReady).toHaveBeenCalledWith('litert-gemma-4-e2b-it', expect.any(AbortSignal));
    expect(completionStream).toHaveBeenCalledTimes(1);
    expect(completionStream.mock.calls[0][0].reasoning).toEqual({ enabled: true });
    expect(completionStream.mock.calls[0][0].messages.length).toBe(2);
    expect(completed).toBe(true);
    expect(statuses).toEqual(['submitted', 'streaming', 'ready']);
    expect(branch.reasoning).toBe('Analyzing...');
    expect(branch.content).toBe('Here is the answer.');
    expect(branch.tokensGenerated).toBe(27);
    expect(branch.durationMs).toBeGreaterThanOrEqual(1);
    expect(branch.isStreaming).toBe(false);
    expect(branch.isReasoningStreaming).toBe(false);
  });

  it('logs console error and calls onError with user-friendly message when engine fails', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ensureEngineReady = vi.fn().mockRejectedValue(new Error('WebGPU device lost'));

    TestBed.configureTestingModule({
      providers: [
        ChatEngineProvider,
        { provide: ModelEngineCoordinatorService, useValue: { ensureEngineReady } },
      ],
    });

    const provider = TestBed.inject(ChatEngineProvider);

    let capturedError = '';
    await new Promise<void>((resolve) => {
      provider.streamResponse(
        {
          threadId: 't1',
          messageId: 'm1',
          branchId: 'b1',
          prompt: 'Test failure',
          model: makeModel('litert-lm'),
          reasoningEnabled: true,
          attachmentNames: [],
          variantIndex: 0,
        },
        {
          onStatusChange: () => {},
          onPatchBranch: () => {},
          onComplete: () => {},
          onError: (msg) => {
            capturedError = msg;
            resolve();
          },
        },
      );
    });

    expect(capturedError).toBe('WebGPU device lost');
    expect(consoleSpy).toHaveBeenCalled();
  });

  it('sends compactedSummary plus uncompacted tail messages instead of older history', async () => {
    let sentMessages: OpenAiChatCompletionRequest['messages'] = [];
    const completionStream = vi.fn(async (req: OpenAiChatCompletionRequest) => {
      sentMessages = req.messages;
      return {
        id: 'c2',
        object: 'chat.completion' as const,
        created: 1700000000,
        model: 'litert-gemma-4-e2b-it',
        choices: [
          {
            index: 0,
            message: { role: 'assistant' as const, content: 'Done.' },
            finish_reason: 'stop' as const,
          },
        ],
      };
    });

    const mockEngine: ModelInferenceEngine = {
      engineId: 'litert-lm',
      status: signal('ready'),
      activeModelId: signal('litert-gemma-4-e2b-it'),
      initialize: vi.fn(),
      destroy: vi.fn(),
      chat: { completion: vi.fn(), completionStream },
    };

    TestBed.configureTestingModule({
      providers: [
        {
          provide: ModelEngineCoordinatorService,
          useValue: { ensureEngineReady: vi.fn(async () => mockEngine) },
        },
      ],
    });

    const provider = TestBed.inject(ChatEngineProvider);

    await new Promise<void>((resolve) => {
      provider.streamResponse(
        {
          threadId: 't1',
          messageId: 'm4',
          branchId: 'b1',
          prompt: 'Latest question',
          model: makeModel('litert-lm'),
          reasoningEnabled: false,
          compactedSummary: 'User discussed architecture A.',
          compactedUpToMessageId: 'm2',
          history: [
            { id: 'm1', role: 'user', timestamp: '10:00', content: 'Old message 1' },
            { id: 'm2', role: 'assistant', timestamp: '10:01', content: 'Old reply 2' },
            { id: 'm3', role: 'user', timestamp: '10:02', content: 'Recent message 3' },
          ],
          attachmentNames: [],
          variantIndex: 0,
        },
        {
          onStatusChange: () => {},
          onPatchBranch: () => {},
          onComplete: () => resolve(),
        },
      );
    });

    expect(sentMessages).toEqual([
      { role: 'user', content: 'Previous conversation summary:\nUser discussed architecture A.' },
      { role: 'user', content: 'Recent message 3' },
      { role: 'user', content: 'Latest question' },
    ]);
  });

  it('emits structured init, prompt, generation, and error trace events', async () => {
    const events: unknown[] = [];
    const mockEngine = {
      chat: {
        completionStream: vi.fn(async () => {
          throw new Error('GPU OOM');
        }),
      },
    };

    TestBed.configureTestingModule({
      providers: [
        {
          provide: ModelEngineCoordinatorService,
          useValue: { ensureEngineReady: vi.fn(async () => mockEngine) },
        },
      ],
    });

    const provider = TestBed.inject(ChatEngineProvider);

    await new Promise<void>((resolve) => {
      provider.streamResponse(
        {
          threadId: 't1',
          messageId: 'm1',
          branchId: 'b1',
          prompt: 'Trigger error',
          model: makeModel('litert-lm'),
          reasoningEnabled: true,
          attachmentNames: [],
          variantIndex: 0,
        },
        {
          onStatusChange: () => {},
          onPatchBranch: () => {},
          onTraceEvent: (ev) => events.push(ev),
          onComplete: () => resolve(),
          onError: () => resolve(),
        },
      );
    });

    expect(events.some((e: any) => e.type === 'span-start' && e.span.kind === 'init')).toBe(true);
    expect(events.some((e: any) => e.type === 'span-end' && e.spanId === 'b1-init' && e.status === 'success')).toBe(true);
    expect(events.some((e: any) => e.type === 'span-end' && e.spanId === 'b1-prompt' && e.status === 'success')).toBe(true);
    expect(events.some((e: any) => e.type === 'span-end' && e.spanId === 'b1-generation' && e.status === 'error' && e.error === 'GPU OOM')).toBe(true);
    expect(events.some((e: any) => e.type === 'trace-finish' && e.status === 'error' && e.error === 'GPU OOM')).toBe(true);
  });
});
