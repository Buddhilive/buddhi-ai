import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { InputOverflowStrategy } from '@litert-lm/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EngineErrorEvent } from './ai-engine.types';
import {
  LITERT_EMBEDDING_WORKER_FACTORY,
  LiteRtEmbeddingEngineService,
  type LiteRtEmbeddingWorkerLike,
} from './litert-embedding-engine.service';
import type {
  LiteRtEmbeddingWorkerRequest,
  LiteRtEmbeddingWorkerResponse,
} from './litert-embedding.worker';

class MockLiteRtEmbeddingWorker implements LiteRtEmbeddingWorkerLike {
  private listeners = new Map<
    string,
    ((event: MessageEvent<LiteRtEmbeddingWorkerResponse> | ErrorEvent) => void)[]
  >();
  terminated = false;
  postedMessages: LiteRtEmbeddingWorkerRequest[] = [];
  shouldFailInit = false;
  shouldFailEmbed = false;
  hangNextEmbed = false;

  addEventListener(
    type: 'message' | 'error',
    listener: (event: MessageEvent<LiteRtEmbeddingWorkerResponse> | ErrorEvent) => void,
  ): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  postMessage(message: LiteRtEmbeddingWorkerRequest): void {
    this.postedMessages.push(message);
    queueMicrotask(() => {
      if (message.type === 'init') {
        if (this.shouldFailInit) {
          this.emitMessage({
            id: message.id,
            type: 'error',
            error: { name: 'Error', message: 'WebGPU adapter unavailable' },
          });
          return;
        }
        this.emitMessage({ id: message.id, type: 'ok' });
        return;
      }

      if (message.type === 'embed') {
        if (this.hangNextEmbed) {
          this.hangNextEmbed = false;
          return;
        }
        if (this.shouldFailEmbed) {
          this.emitMessage({
            id: message.id,
            type: 'error',
            error: { name: 'Error', message: 'Embedding inference failed' },
          });
          return;
        }
        const size = message.payload.options?.outputSize ?? 4;
        const vector = Array.from({ length: size }, (_, i) => (i + 1) * 0.25);
        this.emitMessage({
          id: message.id,
          type: 'ok',
          payload: {
            embedding: vector,
            inputLength: 6,
            numChunks: 1,
          },
        });
        return;
      }

      if (message.type === 'embedBatch') {
        if (this.shouldFailEmbed) {
          this.emitMessage({
            id: message.id,
            type: 'error',
            error: { name: 'Error', message: 'Batch embedding failed' },
          });
          return;
        }
        const size = message.payload.options?.outputSize ?? 4;
        const responses = message.payload.inputs.map((_, idx) => ({
          embedding: Array.from({ length: size }, (__, i) => (idx + 1) * 0.1 + i * 0.01),
          inputLength: 5 + idx,
          numChunks: 1,
        }));
        this.emitMessage({ id: message.id, type: 'ok', payload: responses });
        return;
      }

      this.emitMessage({ id: message.id, type: 'ok' });
    });
  }

  terminate(): void {
    this.terminated = true;
  }

  private emitMessage(data: LiteRtEmbeddingWorkerResponse): void {
    for (const listener of this.listeners.get('message') ?? []) {
      listener({ data } as MessageEvent<LiteRtEmbeddingWorkerResponse>);
    }
  }
}

function decodeBase64Float32(base64: string): number[] {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const result: number[] = [];
  for (let i = 0; i < bytes.byteLength; i += 4) {
    result.push(view.getFloat32(i, true));
  }
  return result;
}

describe('LiteRtEmbeddingEngineService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock('@litert-lm/core');
  });

  function setupService(
    workerFactory: () => LiteRtEmbeddingWorkerLike | null,
    platformId: 'browser' | 'server' = 'browser',
  ): LiteRtEmbeddingEngineService {
    TestBed.configureTestingModule({
      providers: [
        LiteRtEmbeddingEngineService,
        { provide: PLATFORM_ID, useValue: platformId },
        { provide: LITERT_EMBEDDING_WORKER_FACTORY, useValue: workerFactory },
      ],
    });
    return TestBed.inject(LiteRtEmbeddingEngineService);
  }

  it('auto-initializes in Web Worker and returns OpenAI-style single & batch text embeddings', async () => {
    const worker = new MockLiteRtEmbeddingWorker();
    const service = setupService(() => worker);

    const single = await service.createEmbeddings({
      model: 'litert-embeddinggemma-2-740m',
      input: 'Semantic search with EmbeddingGemma 2',
    });

    expect(service.status()).toBe('ready');
    expect(service.usingWorker()).toBe(true);
    expect(service.activeModelId()).toBe('litert-embeddinggemma-2-740m');
    expect(single.object).toBe('list');
    expect(single.model).toBe('litert-embeddinggemma-2-740m');
    expect(single.data).toEqual([
      { object: 'embedding', index: 0, embedding: [0.25, 0.5, 0.75, 1] },
    ]);
    expect(single.usage).toEqual({ prompt_tokens: 6, total_tokens: 6 });

    const batch = await service.embeddings.create({
      model: 'litert-embeddinggemma-2-740m',
      input: ['First document', 'Second document'],
    });

    expect(batch.data.length).toBe(2);
    expect(batch.data[0].index).toBe(0);
    expect(batch.data[1].index).toBe(1);
    expect(batch.usage).toEqual({ prompt_tokens: 11, total_tokens: 11 });
    expect(worker.postedMessages.map((m) => m.type)).toEqual(['init', 'embed', 'embedBatch']);
  });

  it('falls back to main thread when Web Worker factory returns null', async () => {
    const computeEmbedding = vi.fn().mockResolvedValue({
      embedding: [0.5, -0.5],
      inputLength: 4,
      numChunks: 1,
    });
    const deleteFn = vi.fn().mockResolvedValue(undefined);
    const createFn = vi.fn().mockResolvedValue({
      computeEmbedding,
      computeEmbeddingBatch: vi.fn(),
      delete: deleteFn,
    });

    vi.doMock('@litert-lm/core', () => ({
      Backend: { CPU: 2, GPU: 3 },
      InputOverflowStrategy: { CHUNK_AND_AVERAGE: 0, TRUNCATE: 1, ERROR: 2 },
      EmbeddingEngine: { create: createFn },
      hasGlobalLiteRtLmPromise: () => false,
      getOrLoadGlobalLiteRtLm: vi.fn().mockResolvedValue(undefined),
    }));

    const service = setupService(() => null);
    const response = await service.createEmbeddings({
      model: 'litert-embeddinggemma-2-740m',
      input: 'Main thread fallback test',
    });

    expect(service.usingWorker()).toBe(false);
    expect(service.status()).toBe('ready');
    expect(createFn).toHaveBeenCalledOnce();
    expect(computeEmbedding).toHaveBeenCalledWith('Main thread fallback test', { normalize: true });
    expect(response.data[0].embedding).toEqual([0.5, -0.5]);

    await service.destroy();
    expect(deleteFn).toHaveBeenCalledOnce();
    expect(service.status()).toBe('idle');
  });

  it('rejects non-browser platform, non-embedding models, and empty inputs', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const serverService = setupService(() => new MockLiteRtEmbeddingWorker(), 'server');
    const serverErrors: EngineErrorEvent[] = [];
    serverService.errors$.subscribe((e) => serverErrors.push(e));
    await expect(serverService.initialize('litert-embeddinggemma-2-740m')).rejects.toThrow();
    expect(serverErrors[0].operation).toBe('initialize');

    TestBed.resetTestingModule();
    const browserService = setupService(() => new MockLiteRtEmbeddingWorker(), 'browser');
    await expect(browserService.initialize('litert-gemma-4-e2b-it')).rejects.toThrow();
    expect(browserService.status()).toBe('error');

    await expect(
      browserService.createEmbeddings({ model: 'litert-embeddinggemma-2-740m', input: '   ' }),
    ).rejects.toThrow(/empty/i);
    await expect(
      browserService.createEmbeddings({ model: 'litert-embeddinggemma-2-740m', input: [] }),
    ).rejects.toThrow(/empty/i);
    expect(consoleSpy).toHaveBeenCalled();
  });

  it('supports multimodal OpenAiContentPart[], Blob, mixed batches, and on-demand backend re-init', async () => {
    const workers: MockLiteRtEmbeddingWorker[] = [];
    const service = setupService(() => {
      const w = new MockLiteRtEmbeddingWorker();
      workers.push(w);
      return w;
    });

    // 1. Initial text-only call: vision & audio backends disabled
    await service.createEmbeddings({
      model: 'litert-embeddinggemma-2-740m',
      input: 'Text only warmup',
    });
    const firstInit = workers[0].postedMessages[0];
    expect(firstInit.type).toBe('init');
    if (firstInit.type === 'init') {
      expect(firstInit.payload.enableVision).toBe(false);
      expect(firstInit.payload.enableAudio).toBe(false);
    }

    // 2. Multimodal image + text call: triggers re-init with enableVision: true
    const mmRes = await service.createEmbeddings({
      model: 'litert-embeddinggemma-2-740m',
      input: [
        { type: 'text', text: 'Figure 1' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
      ],
    });
    expect(mmRes.data.length).toBe(1);
    expect(workers[0].terminated).toBe(true);
    const secondInit = workers[1].postedMessages[0];
    if (secondInit.type === 'init') {
      expect(secondInit.payload.enableVision).toBe(true);
      expect(secondInit.payload.enableAudio).toBe(false);
    }

    // 3. Mixed batch with audio Blob & input_audio: preserves enableVision and adds enableAudio
    const audioBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' });
    const mixedBatch = await service.createEmbeddings({
      model: 'litert-embeddinggemma-2-740m',
      input: [
        'Plain string',
        audioBlob,
        [{ type: 'input_audio', input_audio: { data: 'UklGRg==', format: 'wav' } }],
      ],
    });
    expect(mixedBatch.data.length).toBe(3);
    const thirdInit = workers[2].postedMessages[0];
    if (thirdInit.type === 'init') {
      expect(thirdInit.payload.enableVision).toBe(true);
      expect(thirdInit.payload.enableAudio).toBe(true);
    }
  });

  it('applies Matryoshka dimensions, base64 float32 encoding, taskType prefixes, and LiteRT options', async () => {
    const worker = new MockLiteRtEmbeddingWorker();
    const service = setupService(() => worker);

    const response = await service.createEmbeddings({
      model: 'litert-embeddinggemma-2-740m',
      input: '  what is quantum entanglement?  ',
      dimensions: 3,
      encoding_format: 'base64',
      taskType: 'search_query',
      normalize: false,
      insertSpecialTokens: false,
      inputOverflowStrategy: InputOverflowStrategy.TRUNCATE,
    });

    const embedMsg = worker.postedMessages.find((m) => m.type === 'embed');
    expect(embedMsg?.type).toBe('embed');
    if (embedMsg?.type === 'embed') {
      expect(embedMsg.payload.input).toBe('task: search query | text: what is quantum entanglement?');
      expect(embedMsg.payload.options).toEqual({
        normalize: false,
        insertSpecialTokens: false,
        inputOverflowStrategy: InputOverflowStrategy.TRUNCATE,
        outputSize: 3,
      });
    }

    expect(typeof response.data[0].embedding).toBe('string');
    const decoded = decodeBase64Float32(response.data[0].embedding as string);
    expect(decoded).toEqual([0.25, 0.5, 0.75]);
  });

  it('supports AbortSignal cancellation and cleans up worker on destroy()', async () => {
    const worker = new MockLiteRtEmbeddingWorker();
    const service = setupService(() => worker);
    await service.initialize('litert-embeddinggemma-2-740m');

    const controller = new AbortController();
    worker.hangNextEmbed = true;
    const pending = service.createEmbeddings(
      { model: 'litert-embeddinggemma-2-740m', input: 'Cancel me' },
      { signal: controller.signal },
    );

    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(service.status()).toBe('ready');

    await service.destroy();
    expect(worker.terminated).toBe(true);
    expect(service.status()).toBe('idle');
    expect(service.activeModelId()).toBeNull();
  });
});
