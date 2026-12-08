import { isPlatformBrowser } from '@angular/common';
import { DestroyRef, inject, Injectable, InjectionToken, PLATFORM_ID, signal } from '@angular/core';
import { Subject } from 'rxjs';
import type { Engine, ModelInput } from '@litert-lm/core';
import { MODEL_CACHE_NAME, MODEL_CATALOG } from '../model-catalog';
import type { ManagedModelDefinition } from '../model-management.types';
import type {
  EngineCallOptions,
  EngineErrorEvent,
  EngineLifecycleStatus,
  ModelInferenceEngine,
  OpenAiChatCompletionRequest,
  OpenAiChatCompletionResponse,
  OpenAiChatMessage,
} from './ai-engine.types';
import type {
  LiteRtWorkerInitPayload,
  LiteRtWorkerRequest,
  LiteRtWorkerResponse,
} from './litert-lm.worker';
import { extractTextFromContent, toLiteRtContentParts } from './multimodal.utils';

export interface LiteRtWorkerLike {
  postMessage(message: LiteRtWorkerRequest): void;
  terminate(): void;
  addEventListener(
    type: 'message' | 'error',
    listener: (event: MessageEvent<LiteRtWorkerResponse> | ErrorEvent) => void,
  ): void;
}

export const LITERT_WORKER_FACTORY = new InjectionToken<() => LiteRtWorkerLike | null>(
  'LITERT_WORKER_FACTORY',
);

interface PendingRpc {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
}

@Injectable({ providedIn: 'root' })
export class LiteRtLmEngineService implements ModelInferenceEngine {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly customWorkerFactory = inject(LITERT_WORKER_FACTORY, { optional: true });

  readonly engineId = 'litert-lm' as const;
  readonly status = signal<EngineLifecycleStatus>('idle');
  readonly activeModelId = signal<string | null>(null);
  readonly lastError = signal<EngineErrorEvent | null>(null);
  readonly usingWorker = signal<boolean>(false);

  private readonly errorSubject = new Subject<EngineErrorEvent>();
  readonly errors$ = this.errorSubject.asObservable();

  private worker: LiteRtWorkerLike | null = null;
  private rpcId = 0;
  private readonly pendingRpcs = new Map<number, PendingRpc>();

  private mainThreadEngine: Engine | null = null;

  readonly chat = {
    completion: (
      request: OpenAiChatCompletionRequest,
      options?: EngineCallOptions,
    ): Promise<OpenAiChatCompletionResponse> => this.runCompletion(request, options),
  };

  constructor() {
    this.destroyRef.onDestroy(() => {
      void this.destroy();
    });
  }

  async initialize(modelId: string, signal?: AbortSignal): Promise<void> {
    if (!this.isBrowser) {
      throw this.reportError(
        modelId,
        'LiteRT-LM Web LLM is only available in a browser environment.',
        'Attempted to initialize LiteRtLmEngineService outside browser platform.',
      );
    }

    const definition = this.findChatModelDefinition(modelId);
    if (!definition) {
      throw this.reportError(
        modelId,
        `Model "${modelId}" is not a supported Web LLM chat model.`,
        `Model "${modelId}" not found or not chat-capable in MODEL_CATALOG.`,
      );
    }

    this.status.set('initializing');
    this.lastError.set(null);

    try {
      if (signal?.aborted) {
        throw new DOMException('Engine initialization aborted.', 'AbortError');
      }

      await this.releaseResources();

      const worker = this.createWorker();
      if (worker) {
        this.worker = worker;
        this.usingWorker.set(true);
        this.attachWorkerListeners(worker);
        const initPayload: LiteRtWorkerInitPayload = {
          modelId,
          cacheName: MODEL_CACHE_NAME,
          downloadUrl: definition.downloadUrl,
          huggingfaceRepo: definition.huggingfaceRepo,
        };
        await this.sendWorkerRpc({ id: 0, type: 'init', payload: initPayload }, signal);
      } else {
        this.usingWorker.set(false);
        await this.initializeMainThread(definition, signal);
      }

      this.activeModelId.set(modelId);
      this.status.set('ready');
    } catch (err) {
      await this.releaseResources();
      this.activeModelId.set(null);
      if (this.isAbortError(err)) {
        this.status.set('idle');
        throw err;
      }
      throw this.reportError(
        modelId,
        this.mapUserError(err, `Failed to load ${definition.name} with LiteRT-LM.`),
        `Failed to initialize LiteRT-LM engine for "${modelId}".`,
        err,
      );
    }
  }

  async destroy(): Promise<void> {
    await this.releaseResources();
    this.activeModelId.set(null);
    this.status.set('idle');
  }

  private async runCompletion(
    request: OpenAiChatCompletionRequest,
    options?: EngineCallOptions,
  ): Promise<OpenAiChatCompletionResponse> {
    if (this.status() !== 'ready' || this.activeModelId() !== request.model) {
      await this.initialize(request.model, options?.signal);
    }

    try {
      if (this.worker) {
        const result = await this.sendWorkerRpc(
          { id: 0, type: 'complete', payload: request },
          options?.signal,
        );
        return result as OpenAiChatCompletionResponse;
      }

      if (!this.mainThreadEngine) {
        throw new Error('LiteRT-LM main-thread engine is not initialized.');
      }

      const conversation = await this.mainThreadEngine.createConversation();
      try {
        const nonSystem = request.messages.filter((m) => m.role !== 'system');
        const lastMessage = nonSystem[nonSystem.length - 1];
        const hasMultimodalLast = lastMessage && typeof lastMessage.content !== 'string';
        const contentParts = hasMultimodalLast
          ? await toLiteRtContentParts(lastMessage.content)
          : [{ type: 'text' as const, text: this.formatMessagesPrompt(request.messages) }];
        const reply = await conversation.sendMessage({
          role: 'user',
          content: contentParts,
        });
        return {
          id: `chatcmpl-litert-${Date.now()}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: request.model,
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: typeof reply.content === 'string' ? reply.content : '',
              },
              finish_reason: 'stop',
            },
          ],
        };
      } finally {
        await conversation.delete().catch(() => {});
      }
    } catch (err) {
      if (this.isAbortError(err)) {
        throw err;
      }
      throw this.reportError(
        request.model,
        this.mapUserError(err, 'LiteRT-LM failed while generating a response.'),
        `LiteRT-LM completion failed for "${request.model}".`,
        err,
      );
    }
  }

  private createWorker(): LiteRtWorkerLike | null {
    if (this.customWorkerFactory) {
      return this.customWorkerFactory();
    }
    if (typeof Worker === 'undefined') {
      return null;
    }
    try {
      return new Worker(new URL('./litert-lm.worker', import.meta.url), { type: 'module' });
    } catch (err) {
      console.warn('[LiteRtLmEngine] Web Worker creation failed, falling back to main thread:', err);
      return null;
    }
  }

  private attachWorkerListeners(worker: LiteRtWorkerLike): void {
    worker.addEventListener('message', (event) => {
      const msgEvent = event as MessageEvent<LiteRtWorkerResponse>;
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
      console.error('[LiteRtLmEngine] Worker runtime error:', errEvent.message || errEvent);
      for (const pending of this.pendingRpcs.values()) {
        pending.reject(new Error(errEvent.message || 'LiteRT-LM worker crashed.'));
      }
      this.pendingRpcs.clear();
    });
  }

  private sendWorkerRpc(
    request: LiteRtWorkerRequest,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (!this.worker) {
      return Promise.reject(new Error('LiteRT-LM worker is not available.'));
    }
    const id = ++this.rpcId;
    const message: LiteRtWorkerRequest = { ...request, id };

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
    signal?: AbortSignal,
  ): Promise<void> {
    const { Engine } = await import('@litert-lm/core');
    if (signal?.aborted) {
      throw new DOMException('Engine initialization aborted.', 'AbortError');
    }
    let modelInput: ModelInput | undefined;
    if (definition.downloadUrl && typeof caches !== 'undefined') {
      const cache = await caches.open(MODEL_CACHE_NAME);
      const cached = await cache.match(definition.downloadUrl);
      if (cached) {
        modelInput = await cached.blob();
      }
    }
    modelInput ??= definition.huggingfaceRepo
      ? `hf://${definition.huggingfaceRepo}`
      : definition.downloadUrl;

    if (!modelInput) {
      throw new Error(`No cached weights or model URL found for "${definition.id}".`);
    }

    this.mainThreadEngine = await Engine.create({
      model: modelInput,
      mainExecutorSettings: { maxNumTokens: 4096 },
    });
  }

  private async releaseResources(): Promise<void> {
    for (const pending of this.pendingRpcs.values()) {
      pending.reject(new DOMException('LiteRT-LM engine destroyed.', 'AbortError'));
    }
    this.pendingRpcs.clear();

    if (this.worker) {
      try {
        this.worker.terminate();
      } catch (err) {
        console.warn('[LiteRtLmEngine] Failed to terminate worker cleanly:', err);
      } finally {
        this.worker = null;
        this.usingWorker.set(false);
      }
    }

    if (this.mainThreadEngine) {
      try {
        await this.mainThreadEngine.delete();
      } catch (err) {
        console.warn('[LiteRtLmEngine] Failed to delete main-thread engine:', err);
      } finally {
        this.mainThreadEngine = null;
      }
    }
  }

  private findChatModelDefinition(modelId: string): ManagedModelDefinition | undefined {
    return MODEL_CATALOG.find(
      (m) => m.id === modelId && m.sourceType === 'cache-api' && m.capabilities.includes('Chat'),
    );
  }

  private formatMessagesPrompt(messages: readonly OpenAiChatMessage[]): string {
    const nonSystem = messages.filter((m) => m.role !== 'system');
    if (nonSystem.length === 1 && nonSystem[0].role === 'user') {
      return extractTextFromContent(nonSystem[0].content);
    }
    return nonSystem
      .map(
        (m) =>
          `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${extractTextFromContent(m.content)}`,
      )
      .join('\n\n');
  }

  private isAbortError(err: unknown): boolean {
    return err instanceof DOMException && err.name === 'AbortError';
  }

  private mapUserError(err: unknown, fallback: string): string {
    const message = err instanceof Error ? err.message.toLowerCase() : '';
    if (message.includes('webgpu') || message.includes('gpu')) {
      return 'WebGPU acceleration failed to initialize for this LiteRT-LM model. Try another model or browser.';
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
  ): Error {
    this.status.set('error');
    console.error(`[LiteRtLmEngine] ${developerMessage}`, cause ?? '');
    const event: EngineErrorEvent = {
      engineId: this.engineId,
      modelId,
      userMessage,
      developerMessage,
      timestamp: Date.now(),
      cause,
    };
    this.lastError.set(event);
    this.errorSubject.next(event);
    return cause instanceof Error ? cause : new Error(developerMessage);
  }
}
