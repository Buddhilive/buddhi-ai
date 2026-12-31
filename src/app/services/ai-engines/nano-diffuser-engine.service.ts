import { isPlatformBrowser } from '@angular/common';
import { DestroyRef, inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import { NANO_DIFFUSER_MODEL_ID, ONNX_MODEL_CATALOG } from '../onnx/onnx-model-catalog';
import { OnnxModelManagementService } from '../onnx/onnx-model-management.service';
import type { NanoDiffuserManifest } from '../onnx/onnx-model-management.types';
import {
  NANO_DIFFUSER_WORKER_FACTORY,
  type ImageGenerationRequest,
  type ImageGenerationResult,
  type ImageGenStage,
  type ImageGenStatus,
  type NanoDiffuserWorkerGenerateResult,
  type NanoDiffuserWorkerLike,
  type NanoDiffuserWorkerRequest,
  type NanoDiffuserWorkerResponse,
} from './nano-diffuser.types';

export const NANO_DIFFUSER_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

interface PendingRpc {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
}

function getFileName(repoPath: string): string {
  const parts = repoPath.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? repoPath;
}

function generateRandomSeed(): number {
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return buf[0];
  }
  return Math.floor(Math.random() * 0x1_0000_0000) >>> 0;
}

function createAbortError(message = 'Operation aborted.'): DOMException {
  return new DOMException(message, 'AbortError');
}

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  return err instanceof Error && err.name === 'AbortError';
}

@Injectable({ providedIn: 'root' })
export class NanoDiffuserEngineService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly onnxModelService = inject(OnnxModelManagementService);
  private readonly customWorkerFactory = inject(NANO_DIFFUSER_WORKER_FACTORY, {
    optional: true,
  });

  readonly status = signal<ImageGenStatus>('idle');
  readonly activeStage = signal<ImageGenStage | null>(null);
  readonly lastError = signal<string | null>(null);
  readonly activeModelId = signal<string | null>(null);

  private worker: NanoDiffuserWorkerLike | null = null;
  private activeManifest: NanoDiffuserManifest | null = null;
  private rpcId = 0;
  private readonly pendingRpcs = new Map<number, PendingRpc>();
  private queue: Promise<void> = Promise.resolve();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly unregisterUnloadHooks: (() => void)[] = [];

  constructor() {
    for (const model of ONNX_MODEL_CATALOG) {
      this.unregisterUnloadHooks.push(
        this.onnxModelService.registerUnloadHook(model.id, async () => {
          if (this.activeModelId() === model.id) {
            await this.unload();
          }
        }),
      );
    }

    this.destroyRef.onDestroy(() => {
      for (const unregister of this.unregisterUnloadHooks) {
        unregister();
      }
      this.unregisterUnloadHooks.length = 0;
      this.clearIdleTimer();
      this.terminateWorker(new Error('NanoDiffuserEngineService destroyed.'));
    });
  }

  initialize(modelId = NANO_DIFFUSER_MODEL_ID, signal?: AbortSignal): Promise<void> {
    return this.enqueue(() => this.initializeInternal(modelId, signal));
  }

  generate(
    request: ImageGenerationRequest,
    signal?: AbortSignal,
  ): Promise<ImageGenerationResult> {
    return this.enqueue(() => this.generateInternal(request, signal));
  }

  async unload(): Promise<void> {
    this.clearIdleTimer();
    const worker = this.worker;
    if (worker) {
      try {
        await this.sendRpc(worker, { id: 0, type: 'unload' });
      } catch {
        // Ignore errors while tearing down; terminate unconditionally below.
      }
      this.terminateWorker(new Error('NanoDiffuser worker unloaded.'));
    }
    this.activeManifest = null;
    this.activeModelId.set(null);
    this.activeStage.set(null);
    this.lastError.set(null);
    this.status.set('idle');
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async initializeInternal(modelId: string, signal?: AbortSignal): Promise<void> {
    if (!this.isBrowser) {
      const msg = 'NanoDiffuser image generation is only available in a browser environment.';
      this.lastError.set(msg);
      this.status.set('error');
      throw new Error(msg);
    }

    if (signal?.aborted) {
      throw createAbortError('NanoDiffuser initialization aborted.');
    }

    if (this.status() === 'ready' && this.worker && this.activeModelId() === modelId) {
      this.resetIdleTimer();
      return;
    }

    const definition = ONNX_MODEL_CATALOG.find((m) => m.id === modelId);
    if (!definition) {
      const msg = `Unknown ONNX image generation model: ${modelId}`;
      this.lastError.set(msg);
      this.status.set('error');
      throw new Error(msg);
    }

    this.clearIdleTimer();
    this.terminateWorker(new Error('Reinitializing NanoDiffuser worker.'));
    this.status.set('initializing');
    this.activeStage.set('loading-models');
    this.lastError.set(null);

    try {
      const files = await this.onnxModelService.readCachedModelFiles(modelId);
      if (signal?.aborted) {
        throw createAbortError('NanoDiffuser initialization aborted.');
      }

      const manifestText = new TextDecoder().decode(files.manifest);
      const manifest = JSON.parse(manifestText) as NanoDiffuserManifest;

      const worker = this.createWorker();
      if (!worker) {
        throw new Error('Web Workers are unavailable in this environment.');
      }

      this.worker = worker;
      this.attachWorkerListeners(worker);

      const fileMap = new Map(definition.files.map((f) => [f.key, f]));
      const externalDataPaths = {
        textEncoderData: getFileName(fileMap.get('textEncoderData')?.repoPath ?? 'text_encoder_q4.onnx.data'),
        unetData: getFileName(fileMap.get('unetData')?.repoPath ?? 'unet_mixed_q4q8.onnx.data'),
        decoderData: getFileName(fileMap.get('decoderData')?.repoPath ?? 'vae_decoder_fp16.onnx.data'),
      };

      const transfer: Transferable[] = [
        files.textEncoder,
        files.textEncoderData,
        files.unet,
        files.unetData,
        files.decoder,
        files.decoderData,
        files.tokenizer,
        files.tokenizerConfig,
      ];

      await this.sendRpc(
        worker,
        {
          id: 0,
          type: 'init',
          payload: {
            modelId,
            manifest,
            textEncoder: files.textEncoder,
            textEncoderData: files.textEncoderData,
            unet: files.unet,
            unetData: files.unetData,
            decoder: files.decoder,
            decoderData: files.decoderData,
            tokenizer: files.tokenizer,
            tokenizerConfig: files.tokenizerConfig,
            externalDataPaths,
          },
        },
        signal,
        transfer,
        true,
      );

      this.activeManifest = manifest;
      this.activeModelId.set(modelId);
      this.status.set('ready');
      this.activeStage.set(null);
      this.resetIdleTimer();
    } catch (err) {
      this.terminateWorker(err);
      this.activeManifest = null;
      this.activeModelId.set(null);
      this.activeStage.set(null);

      if (isAbortError(err)) {
        this.status.set('idle');
        throw err;
      }

      const message = err instanceof Error ? err.message : 'Failed to initialize NanoDiffuser.';
      this.lastError.set(message);
      this.status.set('error');
      throw err;
    }
  }

  private async generateInternal(
    request: ImageGenerationRequest,
    signal?: AbortSignal,
  ): Promise<ImageGenerationResult> {
    const prompt = request.prompt.trim();
    if (!prompt) {
      throw new Error('Prompt must not be empty.');
    }

    if (signal?.aborted) {
      throw createAbortError('Image generation aborted.');
    }

    const modelId = this.activeModelId() ?? NANO_DIFFUSER_MODEL_ID;
    if (!this.worker || !this.activeManifest || this.status() !== 'ready') {
      await this.initializeInternal(modelId, signal);
    }

    const manifest = this.activeManifest!;
    const width = request.width ?? manifest.width;
    const height = request.height ?? manifest.height;
    if (width !== manifest.width || height !== manifest.height) {
      throw new Error(
        `NanoDiffuser only supports ${manifest.width}×${manifest.height} output (requested ${width}×${height}).`,
      );
    }

    const seed = request.seed !== undefined ? request.seed >>> 0 : generateRandomSeed();
    const worker = this.worker!;

    this.clearIdleTimer();
    this.status.set('generating');
    this.lastError.set(null);

    try {
      const workerResult = (await this.sendRpc(
        worker,
        {
          id: 0,
          type: 'generate',
          payload: { prompt, seed, width, height },
        },
        signal,
        undefined,
        true,
      )) as NanoDiffuserWorkerGenerateResult;

      this.status.set('ready');
      this.activeStage.set(null);
      this.resetIdleTimer();

      return {
        blob: workerResult.blob,
        width: workerResult.width,
        height: workerResult.height,
        seed: workerResult.seed,
        durationMs: workerResult.durationMs,
        prompt,
        modelId,
      };
    } catch (err) {
      if (isAbortError(err)) {
        this.terminateWorker(err);
        this.activeManifest = null;
        this.activeModelId.set(null);
        this.activeStage.set(null);
        this.status.set('idle');
        throw err;
      }

      const message = err instanceof Error ? err.message : 'Image generation failed.';
      this.lastError.set(message);
      this.activeStage.set(null);
      this.status.set(this.worker ? 'ready' : 'error');
      if (this.worker) {
        this.resetIdleTimer();
      }
      throw err;
    }
  }

  private createWorker(): NanoDiffuserWorkerLike | null {
    if (this.customWorkerFactory) {
      return this.customWorkerFactory();
    }
    if (typeof Worker === 'undefined') {
      return null;
    }
    return new Worker(new URL('./nano-diffuser.worker', import.meta.url), {
      type: 'module',
    }) as unknown as NanoDiffuserWorkerLike;
  }

  private attachWorkerListeners(worker: NanoDiffuserWorkerLike): void {
    worker.addEventListener('message', (event) => {
      if (!('data' in event)) return;
      const msg = event.data as NanoDiffuserWorkerResponse;
      if (msg.type === 'stage') {
        this.activeStage.set(msg.stage);
        return;
      }
      const pending = this.pendingRpcs.get(msg.id);
      if (!pending) return;
      this.pendingRpcs.delete(msg.id);

      if (msg.type === 'error') {
        pending.reject(new Error(msg.error));
      } else {
        pending.resolve(msg.payload);
      }
    });

    worker.addEventListener('error', (event) => {
      const errorMessage =
        'message' in event && event.message ? event.message : 'NanoDiffuser worker error.';
      this.terminateWorker(new Error(errorMessage));
      this.activeManifest = null;
      this.activeModelId.set(null);
      this.activeStage.set(null);
      this.lastError.set(errorMessage);
      this.status.set('error');
    });
  }

  private sendRpc(
    worker: NanoDiffuserWorkerLike,
    request: NanoDiffuserWorkerRequest,
    signal?: AbortSignal,
    transfer?: Transferable[],
    terminateOnAbort = false,
  ): Promise<unknown> {
    if (signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    const id = ++this.rpcId;
    const message: NanoDiffuserWorkerRequest = { ...request, id };

    return new Promise((resolve, reject) => {
      const onAbort = () => {
        if (!this.pendingRpcs.has(id)) return;
        this.pendingRpcs.delete(id);
        const abortErr = createAbortError('NanoDiffuser request aborted.');
        if (terminateOnAbort) {
          this.terminateWorker(abortErr);
        }
        reject(abortErr);
      };

      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort);
      };

      this.pendingRpcs.set(id, {
        resolve: (value) => {
          cleanup();
          resolve(value);
        },
        reject: (reason) => {
          cleanup();
          reject(reason);
        },
      });

      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        if (transfer && transfer.length > 0) {
          worker.postMessage(message, transfer);
        } else {
          worker.postMessage(message);
        }
      } catch (err) {
        this.pendingRpcs.delete(id);
        cleanup();
        reject(err);
      }
    });
  }

  private terminateWorker(reason: unknown): void {
    const worker = this.worker;
    this.worker = null;
    if (worker) {
      try {
        worker.terminate();
      } catch {
        // Ignore termination failures.
      }
    }
    for (const [id, pending] of this.pendingRpcs.entries()) {
      this.pendingRpcs.delete(id);
      pending.reject(reason);
    }
  }

  private resetIdleTimer(): void {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      if (this.status() === 'ready') {
        void this.unload();
      }
    }, NANO_DIFFUSER_IDLE_TIMEOUT_MS);
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }
}
