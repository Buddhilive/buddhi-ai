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
});
