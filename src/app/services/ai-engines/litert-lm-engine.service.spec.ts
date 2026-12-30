import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import type { EngineErrorEvent } from './ai-engine.types';
import {
  LITERT_WORKER_FACTORY,
  LiteRtLmEngineService,
  type LiteRtWorkerLike,
} from './litert-lm-engine.service';
import type { LiteRtWorkerRequest, LiteRtWorkerResponse } from './litert-lm.worker';
import { toLiteRtFunctionTools } from './litert-model-input.utils';
import { toLiteRtContentParts } from './multimodal.utils';

class MockLiteRtWorker implements LiteRtWorkerLike {
  private listeners = new Map<string, ((event: MessageEvent<LiteRtWorkerResponse> | ErrorEvent) => void)[]>();
  terminated = false;
  postedMessages: LiteRtWorkerRequest[] = [];
  shouldFailInit = false;

  addEventListener(
    type: 'message' | 'error',
    listener: (event: MessageEvent<LiteRtWorkerResponse> | ErrorEvent) => void,
  ): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  postMessage(message: LiteRtWorkerRequest): void {
    this.postedMessages.push(message);
    queueMicrotask(() => {
      if (message.type === 'init' && this.shouldFailInit) {
        this.emitMessage({
          id: message.id,
          type: 'error',
          error: { message: 'WebGPU adapter unavailable', name: 'Error' },
        });
        return;
      }

      if (message.type === 'complete') {
        this.emitMessage({
          id: message.id,
          type: 'ok',
          payload: {
            id: 'chatcmpl-litert-1',
            object: 'chat.completion',
            created: 1700000000,
            model: message.payload.model,
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'Hello from LiteRT-LM Worker' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 420, completion_tokens: 35, total_tokens: 455 },
            telemetry: {
              inputTokens: 420,
              outputTokens: 35,
              prefillMs: 120,
              decodeMs: 410,
              prefillTokPerSec: 3500,
              decodeTokPerSec: 85.37,
              prefixCacheHit: Boolean(message.payload.litertConfig?.prefixCacheKey),
            },
          },
        });
        return;
      }

      if (message.type === 'completeStream') {
        const enableThinking = message.payload.reasoning?.enabled ?? false;
        if (enableThinking) {
          this.emitMessage({
            id: message.id,
            type: 'chunk',
            payload: {
              id: 'chatcmpl-litert-stream',
              model: message.payload.model,
              delta: { reasoning: 'Thinking step. ' },
            },
          });
        }
        this.emitMessage({
          id: message.id,
          type: 'chunk',
          payload: {
            id: 'chatcmpl-litert-stream',
            model: message.payload.model,
            delta: { content: 'Streamed answer' },
          },
        });
        this.emitMessage({
          id: message.id,
          type: 'ok',
          payload: {
            id: 'chatcmpl-litert-stream',
            object: 'chat.completion',
            created: 1700000000,
            model: message.payload.model,
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: 'Streamed answer',
                  reasoning: enableThinking ? 'Thinking step. ' : null,
                },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 5, completion_tokens: 18, total_tokens: 23 },
          },
        });
        return;
      }

      this.emitMessage({ id: message.id, type: 'ok' });
    });
  }

  terminate(): void {
    this.terminated = true;
  }

  private emitMessage(data: LiteRtWorkerResponse): void {
    for (const listener of this.listeners.get('message') ?? []) {
      listener({ data } as MessageEvent<LiteRtWorkerResponse>);
    }
  }
}

describe('LiteRtLmEngineService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function setupWithWorker(worker: MockLiteRtWorker | null): LiteRtLmEngineService {
    TestBed.configureTestingModule({
      providers: [
        LiteRtLmEngineService,
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: LITERT_WORKER_FACTORY, useValue: () => worker },
      ],
    });
    return TestBed.inject(LiteRtLmEngineService);
  }

  it('initializes inside Web Worker, executes OpenAI chat.completion, and terminates on destroy', async () => {
    const worker = new MockLiteRtWorker();
    const service = setupWithWorker(worker);

    await service.initialize('litert-gemma-4-e2b-it');
    expect(service.status()).toBe('ready');
    expect(service.usingWorker()).toBe(true);
    expect(service.activeModelId()).toBe('litert-gemma-4-e2b-it');

    const response = await service.chat.completion({
      model: 'litert-gemma-4-e2b-it',
      messages: [{ role: 'user', content: 'Explain WebGPU' }],
    });

    expect(response.object).toBe('chat.completion');
    expect(response.choices[0].message.content).toBe('Hello from LiteRT-LM Worker');

    await service.destroy();
    expect(worker.terminated).toBe(true);
    expect(service.status()).toBe('idle');
    expect(service.activeModelId()).toBeNull();
  });

  it('logs developer error to console and emits user error when worker initialization fails', async () => {
    const worker = new MockLiteRtWorker();
    worker.shouldFailInit = true;
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const service = setupWithWorker(worker);
    const emitted: EngineErrorEvent[] = [];
    const sub = service.errors$.subscribe((err) => emitted.push(err));

    await expect(service.initialize('litert-gemma-4-e2b-it')).rejects.toThrow();

    expect(service.status()).toBe('error');
    expect(consoleSpy).toHaveBeenCalled();
    expect(emitted.length).toBe(1);
    expect(emitted[0].engineId).toBe('litert-lm');
    expect(emitted[0].userMessage).toContain('WebGPU');

    sub.unsubscribe();
  });

  it('rejects non-chat models such as embedding models with dual error reporting', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const service = setupWithWorker(new MockLiteRtWorker());
    const emitted: EngineErrorEvent[] = [];
    const sub = service.errors$.subscribe((err) => emitted.push(err));

    await expect(service.initialize('litert-embeddinggemma-2-740m')).rejects.toThrow();

    expect(service.status()).toBe('error');
    expect(consoleSpy).toHaveBeenCalled();
    expect(emitted.length).toBe(1);

    sub.unsubscribe();
  });

  it('converts OpenAI multimodal parts (text, image_url, input_audio) into LiteRT-LM ContentPart[]', async () => {
    const parts = await toLiteRtContentParts([
      { type: 'text', text: 'Analyze chart and voice note' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
      { type: 'input_audio', input_audio: { data: 'UklGRg==', format: 'wav' } },
    ]);

    expect(parts.length).toBe(3);
    expect(parts[0]).toEqual({ type: 'text', text: 'Analyze chart and voice note' });
    expect(parts[1].type).toBe('image');
    expect((parts[1] as { data: unknown }).data).toBeInstanceOf(Blob);
    expect(parts[2].type).toBe('audio');
    expect((parts[2] as { data: unknown }).data).toBeInstanceOf(Blob);
  });

  it('streams reasoning and content chunks via worker completeStream and passes reasoning.enabled', async () => {
    const worker = new MockLiteRtWorker();
    const service = setupWithWorker(worker);
    await service.initialize('litert-gemma-4-e2b-it');

    const deltas: { content?: string; reasoning?: string }[] = [];
    const response = await service.chat.completionStream(
      {
        model: 'litert-gemma-4-e2b-it',
        messages: [{ role: 'user', content: 'Explain Gemma 4' }],
        reasoning: { enabled: true },
      },
      { onChunk: (c) => deltas.push(c.delta) },
    );

    expect(deltas).toEqual([
      { reasoning: 'Thinking step. ' },
      { content: 'Streamed answer' },
    ]);
    expect(response.choices[0].message.reasoning).toBe('Thinking step. ');
    expect(response.choices[0].message.content).toBe('Streamed answer');
    expect(response.usage?.completion_tokens).toBe(18);
  });

  it('omits reasoning chunks when reasoning.enabled is false', async () => {
    const worker = new MockLiteRtWorker();
    const service = setupWithWorker(worker);
    await service.initialize('litert-gemma-4-e2b-it');

    const deltas: { content?: string; reasoning?: string }[] = [];
    const response = await service.chat.completionStream(
      {
        model: 'litert-gemma-4-e2b-it',
        messages: [{ role: 'user', content: 'Explain Gemma 4' }],
        reasoning: { enabled: false },
      },
      { onChunk: (c) => deltas.push(c.delta) },
    );

    expect(deltas).toEqual([{ content: 'Streamed answer' }]);
    expect(response.choices[0].message.reasoning).toBeNull();
  });

  it('passes multimodal backend flags and maxNumTokens: 8192 in worker init for multimodal models', async () => {
    const mockWorker = new MockLiteRtWorker();
    const service = setupWithWorker(mockWorker);

    await service.initialize('litert-gemma-4-e2b-it');
    const initMsg = mockWorker.postedMessages.find((m) => m.type === 'init');
    expect(initMsg?.type).toBe('init');
    if (initMsg?.type === 'init') {
      expect(initMsg.payload.enableVision).toBe(true);
      expect(initMsg.payload.enableAudio).toBe(true);
      expect(initMsg.payload.maxNumTokens).toBe(8192);
    }
  });

  it('preserves prefixCacheKey in rawMode, returns structured telemetry, and dispatches flushConversation()', async () => {
    const mockWorker = new MockLiteRtWorker();
    const service = setupWithWorker(mockWorker);
    await service.initialize('litert-gemma-4-e2b-it');

    const response = await service.chat.completion({
      model: 'litert-gemma-4-e2b-it',
      rawMode: true,
      messages: [
        { role: 'system', content: 'You are a TypeScript engineer.' },
        { role: 'user', content: 'Write src/store.ts' },
      ],
      litertConfig: {
        prefixCacheKey: 'factory:proj-1:engineer:v1',
        samplerParams: { temperature: 0.2 },
      },
    });

    const completeMsg = mockWorker.postedMessages.find((m) => m.type === 'complete');
    expect(completeMsg?.type).toBe('complete');
    if (completeMsg?.type === 'complete') {
      expect(completeMsg.payload.litertConfig?.prefixCacheKey).toBe('factory:proj-1:engineer:v1');
    }
    expect(response.telemetry?.inputTokens).toBe(420);
    expect(response.telemetry?.outputTokens).toBe(35);
    expect(response.telemetry?.prefillMs).toBe(120);
    expect(response.telemetry?.decodeMs).toBe(410);
    expect(response.telemetry?.prefixCacheHit).toBe(true);
    expect(response.usage?.prompt_tokens).toBe(420);

    await service.flushConversation();
    expect(mockWorker.postedMessages.some((m) => m.type === 'flushConversation')).toBe(true);
  });

  it('wraps tool definitions in canonical LiteRT FunctionTool format for Gemma 4 Jinja templates', () => {
    const formatted = toLiteRtFunctionTools([
      {
        name: 'patch_file',
        description: 'Patch a file',
        parameters: {
          type: 'object',
          required: ['path'],
          properties: { path: { type: 'string' } },
        },
      },
    ]);

    expect(formatted).toEqual([
      {
        type: 'function',
        function: {
          name: 'patch_file',
          description: 'Patch a file',
          parameters: {
            type: 'object',
            required: ['path'],
            properties: { path: { type: 'string' } },
          },
        },
      },
    ]);
  });

  it('falls back to unconstrained completion and disables supportsConstrainedTools when main-thread sendMessage throws a template error', async () => {
    const service = setupWithWorker(null);
    const createdConfigs: unknown[] = [];
    let callCount = 0;

    const fakeEngine = {
      createConversation: vi.fn(async (config: unknown) => {
        createdConfigs.push(config);
        const isFirstCall = callCount === 0;
        callCount++;
        return {
          sendMessage: vi.fn(async () => {
            if (isFirstCall) {
              throw new Error('Failed to apply template: undefined value (in template:60)');
            }
            return {
              role: 'assistant',
              content: '{"action":"write_file","path":"src/lib/menu.ts","content":"export const x = 1;"}',
            };
          }),
          delete: vi.fn(async () => undefined),
        };
      }),
      delete: vi.fn(async () => undefined),
    };

    // Inject fake main-thread engine directly to test runMainThreadCompletion fallback path.
    (service as unknown as { mainThreadEngine: unknown }).mainThreadEngine = fakeEngine;
    service.status.set('ready');
    service.activeModelId.set('litert-gemma-4-e2b-it');
    expect(service.supportsConstrainedTools()).toBe(true);

    const response = await service.chat.completion({
      model: 'litert-gemma-4-e2b-it',
      rawMode: true,
      messages: [{ role: 'user', content: 'Fix src/lib/menu.ts' }],
      toolDefinitions: [
        {
          name: 'write_file',
          description: 'Write file',
          parameters: { type: 'object', properties: { path: { type: 'string' } } },
        },
      ],
      litertConfig: { constrainedToolCall: true },
    });

    expect(fakeEngine.createConversation).toHaveBeenCalledTimes(2);
    // First attempt used canonical FunctionTool wrapper with constrained decoding enabled
    expect((createdConfigs[0] as { enableConstrainedDecoding?: boolean; preface?: { tools?: unknown[] } }).enableConstrainedDecoding).toBe(true);
    expect((createdConfigs[0] as { preface?: { tools?: { type?: string; function?: { name?: string } }[] } }).preface?.tools?.[0]?.type).toBe('function');
    expect((createdConfigs[0] as { preface?: { tools?: { type?: string; function?: { name?: string } }[] } }).preface?.tools?.[0]?.function?.name).toBe('write_file');
    // Second attempt fell back to unconstrained decoding without preface.tools
    expect((createdConfigs[1] as { enableConstrainedDecoding?: boolean; preface?: { tools?: unknown[] } }).enableConstrainedDecoding).toBe(false);
    expect((createdConfigs[1] as { preface?: { tools?: unknown[] } }).preface?.tools).toBeUndefined();
    expect(service.supportsConstrainedTools()).toBe(false);
    expect(response.choices[0].message.content).toContain('"action":"write_file"');
  });

  it('defaults missing tool description/parameters and emits onChunk + ContentPart[] text on main-thread constrained stream fallback', async () => {
    const formatted = toLiteRtFunctionTools([
      {
        name: 'noop',
        description: undefined as unknown as string,
        parameters: undefined as unknown as Record<string, unknown>,
      },
    ]);
    expect(formatted).toEqual([
      {
        type: 'function',
        function: {
          name: 'noop',
          description: '',
          parameters: { type: 'object', properties: {} },
        },
      },
    ]);

    const service = setupWithWorker(null);
    let callCount = 0;
    const fakeEngine = {
      createConversation: vi.fn(async () => {
        const isFirstCall = callCount === 0;
        callCount++;
        return {
          sendMessage: vi.fn(async () => {
            if (isFirstCall) {
              throw new Error('Failed to apply template: undefined value (in template:60)');
            }
            return {
              role: 'assistant',
              content: [{ type: 'text', text: '{"action":"patch_file","path":"src/app/page.tsx"}' }],
            };
          }),
          delete: vi.fn(async () => undefined),
        };
      }),
      delete: vi.fn(async () => undefined),
    };

    (service as unknown as { mainThreadEngine: unknown }).mainThreadEngine = fakeEngine;
    service.status.set('ready');
    service.activeModelId.set('litert-gemma-4-e2b-it');

    const chunks: string[] = [];
    const response = await service.chat.completionStream(
      {
        model: 'litert-gemma-4-e2b-it',
        rawMode: true,
        messages: [{ role: 'user', content: 'Fix src/app/page.tsx' }],
        toolDefinitions: [
          {
            name: 'patch_file',
            description: 'Patch file',
            parameters: { type: 'object', properties: { path: { type: 'string' } } },
          },
        ],
        litertConfig: { constrainedToolCall: true },
      },
      {
        onChunk: (chunk) => {
          if (chunk.delta.content) chunks.push(chunk.delta.content);
        },
      },
    );

    expect(response.choices[0].message.content).toBe(
      '{"action":"patch_file","path":"src/app/page.tsx"}',
    );
    expect(chunks).toEqual(['{"action":"patch_file","path":"src/app/page.tsx"}']);
  });
});
