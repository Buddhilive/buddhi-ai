import { isPlatformBrowser } from '@angular/common';
import { DestroyRef, inject, Injectable, InjectionToken, PLATFORM_ID, signal } from '@angular/core';
import { Subject } from 'rxjs';
import type {
  EmbeddingEngine,
  EmbeddingInput,
  EmbeddingOptions,
  EmbeddingResponse as LiteRtEmbeddingResponse,
} from '@litert-lm/core';
import { MODEL_CACHE_NAME, MODEL_CATALOG } from '../model-catalog';
import type { ManagedModelDefinition } from '../model-management.types';
import type {
  EngineCallOptions,
  EngineErrorEvent,
  EngineLifecycleStatus,
  OpenAiEmbeddingObject,
  OpenAiEmbeddingRequest,
  OpenAiEmbeddingResponse,
} from './ai-engine.types';
import {
  detectEmbeddingModalities,
  encodeEmbeddingBase64,
  normalizeEmbeddingInputs,
  toLiteRtEmbeddingInput,
} from './embedding.utils';
import type {
  LiteRtEmbeddingWorkerInitPayload,
  LiteRtEmbeddingWorkerRequest,
  LiteRtEmbeddingWorkerResponse,
} from './litert-embedding.worker';
import { ensureLiteRtLmWasmLoaded, resolveLiteRtModelInput } from './litert-model-input.utils';

export interface LiteRtEmbeddingWorkerLike {
  postMessage(message: LiteRtEmbeddingWorkerRequest): void;
  terminate(): void;
  addEventListener(
    type: 'message' | 'error',
    listener: (event: MessageEvent<LiteRtEmbeddingWorkerResponse> | ErrorEvent) => void,
  ): void;
}

export const LITERT_EMBEDDING_WORKER_FACTORY = new InjectionToken<
  () => LiteRtEmbeddingWorkerLike | null
>('LITERT_EMBEDDING_WORKER_FACTORY');

export interface EmbeddingInitOptions {
  readonly enableVision?: boolean;
  readonly enableAudio?: boolean;
}

interface PendingRpc {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
}

@Injectable({ providedIn: 'root' })
export class LiteRtEmbeddingEngineService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly customWorkerFactory = inject(LITERT_EMBEDDING_WORKER_FACTORY, {
    optional: true,
  });

  readonly engineId = 'litert-lm' as const;
  readonly status = signal<EngineLifecycleStatus>('idle');
  readonly activeModelId = signal<string | null>(null);
  readonly lastError = signal<EngineErrorEvent | null>(null);
  readonly usingWorker = signal<boolean>(false);

  private readonly errorSubject = new Subject<EngineErrorEvent>();
  readonly errors$ = this.errorSubject.asObservable();

  private worker: LiteRtEmbeddingWorkerLike | null = null;
  private rpcId = 0;
  private readonly pendingRpcs = new Map<number, PendingRpc>();

  private mainThreadEngine: EmbeddingEngine | null = null;
  private enabledVision = false;
  private enabledAudio = false;

  readonly embeddings = {
    create: (
      request: OpenAiEmbeddingRequest,
      options?: EngineCallOptions,
    ): Promise<OpenAiEmbeddingResponse> => this.createEmbeddings(request, options),
  };

  constructor() {
    this.destroyRef.onDestroy(() => {
      void this.destroy();
    });
  }

  async initialize(
    modelId: string,
    signal?: AbortSignal,
    initOptions?: EmbeddingInitOptions,
  ): Promise<void> {
    if (!this.isBrowser) {
      throw this.reportError(
        modelId,
        'LiteRT-LM embeddings are only available in a browser environment.',
        'Attempted to initialize LiteRtEmbeddingEngineService outside browser platform.',
        undefined,
        'initialize',
      );
    }

    const definition = this.findEmbeddingModelDefinition(modelId);
    if (!definition) {
      throw this.reportError(
        modelId,
        `Model "${modelId}" is not a supported LiteRT-LM embedding model.`,
        `Model "${modelId}" not found or missing Embeddings capability in MODEL_CATALOG.`,
        undefined,
        'initialize',
      );
    }

    const enableVision = initOptions?.enableVision ?? false;
    const enableAudio = initOptions?.enableAudio ?? false;
    const preferGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;

    this.status.set('initializing');
    this.lastError.set(null);

    try {
      if (signal?.aborted) {
        throw new DOMException('Embedding engine initialization aborted.', 'AbortError');
      }

      await this.releaseResources();

      const worker = this.createWorker();
      if (worker) {
        this.worker = worker;
        this.usingWorker.set(true);
        this.attachWorkerListeners(worker);
        const initPayload: LiteRtEmbeddingWorkerInitPayload = {
          modelId,
          cacheName: MODEL_CACHE_NAME,
          downloadUrl: definition.downloadUrl,
          huggingfaceRepo: definition.huggingfaceRepo,
          preferGpu,
          enableVision,
          enableAudio,
        };
        await this.sendWorkerRpc({ id: 0, type: 'init', payload: initPayload }, signal);
      } else {
        this.usingWorker.set(false);
        await this.initializeMainThread(definition, { enableVision, enableAudio, preferGpu }, signal);
      }

      this.activeModelId.set(modelId);
      this.enabledVision = enableVision;
      this.enabledAudio = enableAudio;
      this.status.set('ready');
    } catch (err) {
      await this.releaseResources();
      this.activeModelId.set(null);
      this.enabledVision = false;
      this.enabledAudio = false;
      if (this.isAbortError(err)) {
        this.status.set('idle');
        throw err;
      }
      throw this.reportError(
        modelId,
        this.mapUserError(err, `Failed to load ${definition.name} for embeddings.`),
        `Failed to initialize LiteRT-LM embedding engine for "${modelId}".`,
        err,
        'initialize',
      );
    }
  }

  async createEmbeddings(
    request: OpenAiEmbeddingRequest,
    options?: EngineCallOptions,
  ): Promise<OpenAiEmbeddingResponse> {
    if (options?.signal?.aborted) {
      throw new DOMException('Embedding request aborted.', 'AbortError');
    }

    const { items, isBatch } = normalizeEmbeddingInputs(request.input);
    const { hasVision, hasAudio } = detectEmbeddingModalities(items);

    const sameModel = this.activeModelId() === request.model;
    const missingVision = hasVision && !this.enabledVision;
    const missingAudio = hasAudio && !this.enabledAudio;

    if (this.status() !== 'ready' || !sameModel || missingVision || missingAudio) {
      await this.initialize(request.model, options?.signal, {
        enableVision: (sameModel && this.enabledVision) || hasVision,
        enableAudio: (sameModel && this.enabledAudio) || hasAudio,
      });
    }

    try {
      const liteRtInputs = await Promise.all(
        items.map((item) => toLiteRtEmbeddingInput(item, request.taskType)),
      );
      if (options?.signal?.aborted) {
        throw new DOMException('Embedding request aborted.', 'AbortError');
      }

      const embeddingOptions = this.buildEmbeddingOptions(request);
      const responses = await this.executeEmbedding(liteRtInputs, isBatch, embeddingOptions, options?.signal);

      return this.formatOpenAiResponse(request, responses);
    } catch (err) {
      if (this.isAbortError(err)) {
        throw err;
      }
      throw this.reportError(
        request.model,
        this.mapUserError(err, 'LiteRT-LM failed while generating embeddings.'),
        `LiteRT-LM embedding computation failed for "${request.model}".`,
        err,
        'embedding',
      );
    }
  }

  async destroy(): Promise<void> {
    await this.releaseResources();
    this.activeModelId.set(null);
    this.enabledVision = false;
    this.enabledAudio = false;
    this.status.set('idle');
  }

  private async executeEmbedding(
    inputs: EmbeddingInput[],
    isBatch: boolean,
    embeddingOptions: EmbeddingOptions,
    signal?: AbortSignal,
  ): Promise<LiteRtEmbeddingResponse[]> {
    if (this.worker) {
      if (!isBatch && inputs.length === 1) {
        const single = (await this.sendWorkerRpc(
          { id: 0, type: 'embed', payload: { input: inputs[0], options: embeddingOptions } },
          signal,
        )) as LiteRtEmbeddingResponse;
        return [single];
      }
      return (await this.sendWorkerRpc(
        { id: 0, type: 'embedBatch', payload: { inputs, options: embeddingOptions } },
        signal,
      )) as LiteRtEmbeddingResponse[];
    }

    if (!this.mainThreadEngine) {
      throw new Error('LiteRT-LM main-thread embedding engine is not initialized.');
    }

    if (!isBatch && inputs.length === 1) {
      const single = await this.mainThreadEngine.computeEmbedding(inputs[0], embeddingOptions);
      return [single];
    }
    return this.mainThreadEngine.computeEmbeddingBatch(inputs, embeddingOptions);
  }

  private buildEmbeddingOptions(request: OpenAiEmbeddingRequest): EmbeddingOptions {
    return {
      normalize: request.normalize ?? true,
      ...(request.insertSpecialTokens !== undefined
        ? { insertSpecialTokens: request.insertSpecialTokens }
        : {}),
      ...(request.inputOverflowStrategy !== undefined
        ? { inputOverflowStrategy: request.inputOverflowStrategy }
        : {}),
      ...(request.visionTokensPerImage !== undefined
        ? { visionTokensPerImage: request.visionTokensPerImage }
        : {}),
      ...(request.dimensions !== undefined ? { outputSize: request.dimensions } : {}),
    };
  }

  private formatOpenAiResponse(
    request: OpenAiEmbeddingRequest,
    responses: readonly LiteRtEmbeddingResponse[],
  ): OpenAiEmbeddingResponse {
    const encodingFormat = request.encoding_format ?? 'float';
    let totalTokens = 0;

    const data: OpenAiEmbeddingObject[] = responses.map((res, index) => {
      totalTokens += res.inputLength;
      return {
        object: 'embedding',
        index,
        embedding: encodingFormat === 'base64' ? encodeEmbeddingBase64(res.embedding) : res.embedding,
      };
    });

    return {
      object: 'list',
      data,
      model: request.model,
      usage: {
        prompt_tokens: totalTokens,
        total_tokens: totalTokens,
      },
    };
  }

  private createWorker(): LiteRtEmbeddingWorkerLike | null {
    if (this.customWorkerFactory) {
      return this.customWorkerFactory();
    }
    if (typeof Worker === 'undefined') {
      return null;
    }
    try {
      return new Worker(new URL('./litert-embedding.worker', import.meta.url), {
        type: 'module',
      });
    } catch (err) {
      console.warn(
        '[LiteRtEmbeddingEngine] Web Worker creation failed, falling back to main thread:',
        err,
      );
      return null;
    }
  }

  private attachWorkerListeners(worker: LiteRtEmbeddingWorkerLike): void {
    worker.addEventListener('message', (event) => {
      const msgEvent = event as MessageEvent<LiteRtEmbeddingWorkerResponse>;
      const data = msgEvent.data;
      if (!data || typeof data.id !== 'number') return;
      const pending = this.pendingRpcs.get(data.id);
      if (!pending) return;
      this.pendingRpcs.delete(data.id);
      if (data.type === 'ok') {
        pending.resolve(data.payload);
      } else {
        const err = new Error(data.error.message);
        err.name = data.error.name;
        pending.reject(err);
      }
    });

    worker.addEventListener('error', (event) => {
      const errEvent = event as ErrorEvent;
      console.error(
        '[LiteRtEmbeddingEngine] Worker runtime error:',
        errEvent.message || errEvent,
      );
      for (const pending of this.pendingRpcs.values()) {
        pending.reject(new Error(errEvent.message || 'LiteRT-LM embedding worker crashed.'));
      }
      this.pendingRpcs.clear();
    });
  }

  private sendWorkerRpc(
    request: LiteRtEmbeddingWorkerRequest,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (!this.worker) {
      return Promise.reject(new Error('LiteRT-LM embedding worker is not available.'));
    }
    const id = ++this.rpcId;
    const message: LiteRtEmbeddingWorkerRequest = { ...request, id };

    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Operation aborted.', 'AbortError'));
        return;
      }

      const onAbort = () => {
        this.pendingRpcs.delete(id);
        reject(new DOMException('Operation aborted.', 'AbortError'));
      };

      signal?.addEventListener('abort', onAbort, { once: true });

      this.pendingRpcs.set(id, {
        resolve: (val) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(val);
        },
        reject: (err) => {
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        },
      });

      this.worker!.postMessage(message);
    });
  }

  private async initializeMainThread(
    definition: ManagedModelDefinition,
    backends: { readonly enableVision: boolean; readonly enableAudio: boolean; readonly preferGpu: boolean },
    signal?: AbortSignal,
  ): Promise<void> {
    const { Backend, EmbeddingEngine } = await import('@litert-lm/core');
    if (signal?.aborted) {
      throw new DOMException('Embedding engine initialization aborted.', 'AbortError');
    }

    await ensureLiteRtLmWasmLoaded();

    const modelInput = await resolveLiteRtModelInput({
      modelId: definition.id,
      cacheName: MODEL_CACHE_NAME,
      downloadUrl: definition.downloadUrl,
      huggingfaceRepo: definition.huggingfaceRepo,
    });

    const primaryBackend = backends.preferGpu ? Backend.GPU : Backend.CPU;
    this.mainThreadEngine = await EmbeddingEngine.create({
      model: modelInput,
      backend: primaryBackend,
      ...(backends.enableVision ? { visionBackend: primaryBackend } : {}),
      ...(backends.enableAudio ? { audioBackend: primaryBackend } : {}),
    });
  }

  private async releaseResources(): Promise<void> {
    for (const pending of this.pendingRpcs.values()) {
      pending.reject(new DOMException('LiteRT-LM embedding engine destroyed.', 'AbortError'));
    }
    this.pendingRpcs.clear();

    if (this.worker) {
      try {
        this.worker.terminate();
      } catch (err) {
        console.warn('[LiteRtEmbeddingEngine] Failed to terminate worker cleanly:', err);
      } finally {
        this.worker = null;
        this.usingWorker.set(false);
      }
    }

    if (this.mainThreadEngine) {
      try {
        await this.mainThreadEngine.delete();
      } catch (err) {
        console.warn('[LiteRtEmbeddingEngine] Failed to delete main-thread engine:', err);
      } finally {
        this.mainThreadEngine = null;
      }
    }
  }

  private findEmbeddingModelDefinition(modelId: string): ManagedModelDefinition | undefined {
    return MODEL_CATALOG.find(
      (m) =>
        m.id === modelId &&
        m.sourceType === 'cache-api' &&
        m.capabilities.includes('Embeddings'),
    );
  }

  private isAbortError(err: unknown): boolean {
    return err instanceof DOMException && err.name === 'AbortError';
  }

  private mapUserError(err: unknown, fallback: string): string {
    const message = err instanceof Error ? err.message.toLowerCase() : '';
    if (message.includes('webgpu') || message.includes('gpu')) {
      return 'WebGPU acceleration failed to initialize for this LiteRT-LM embedding model. Try another backend or browser.';
    }
    if (message.includes('cache') || message.includes('no cached')) {
      return 'Cached model weights were not found. Re-download the model in Models.';
    }
    return fallback;
  }

  private reportError(
    modelId: string | null,
    userMessage: string,
    developerMessage: string,
    cause?: unknown,
    operation?: EngineErrorEvent['operation'],
  ): Error {
    this.status.set('error');
    console.error(`[LiteRtEmbeddingEngine] ${developerMessage}`, cause ?? '');
    const event: EngineErrorEvent = {
      engineId: this.engineId,
      modelId,
      userMessage,
      developerMessage,
      timestamp: Date.now(),
      ...(operation ? { operation } : {}),
      cause,
    };
    this.lastError.set(event);
    this.errorSubject.next(event);
    return cause instanceof Error ? cause : new Error(developerMessage);
  }
}
