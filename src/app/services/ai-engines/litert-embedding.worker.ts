/// <reference lib="webworker" />

import {
  Backend,
  EmbeddingEngine,
  type EmbeddingInput,
  type EmbeddingOptions,
} from '@litert-lm/core';
import { ensureLiteRtLmWasmLoaded, resolveLiteRtModelInput } from './litert-model-input.utils';

export interface LiteRtEmbeddingWorkerInitPayload {
  readonly modelId: string;
  readonly cacheName: string;
  readonly downloadUrl?: string;
  readonly huggingfaceRepo?: string;
  readonly preferGpu?: boolean;
  readonly enableVision?: boolean;
  readonly enableAudio?: boolean;
}

export type LiteRtEmbeddingWorkerRequest =
  | {
      readonly id: number;
      readonly type: 'init';
      readonly payload: LiteRtEmbeddingWorkerInitPayload;
    }
  | {
      readonly id: number;
      readonly type: 'embed';
      readonly payload: {
        readonly input: EmbeddingInput;
        readonly options?: EmbeddingOptions;
      };
    }
  | {
      readonly id: number;
      readonly type: 'embedBatch';
      readonly payload: {
        readonly inputs: EmbeddingInput[];
        readonly options?: EmbeddingOptions;
      };
    }
  | { readonly id: number; readonly type: 'destroy' };

export type LiteRtEmbeddingWorkerResponse =
  | { readonly id: number; readonly type: 'ok'; readonly payload?: unknown }
  | {
      readonly id: number;
      readonly type: 'error';
      readonly error: { readonly message: string; readonly name: string };
    };

let activeEmbeddingEngine: EmbeddingEngine | null = null;

async function cleanupResources(): Promise<void> {
  try {
    await activeEmbeddingEngine?.delete();
  } catch {
    // Ignore cleanup errors during teardown
  } finally {
    activeEmbeddingEngine = null;
  }
}

addEventListener('message', async ({ data }: MessageEvent<LiteRtEmbeddingWorkerRequest>) => {
  const { id, type } = data;
  try {
    if (type === 'init') {
      await cleanupResources();
      await ensureLiteRtLmWasmLoaded();
      const modelInput = await resolveLiteRtModelInput(data.payload);
      const primaryBackend = data.payload.preferGpu ? Backend.GPU : Backend.CPU;
      activeEmbeddingEngine = await EmbeddingEngine.create({
        model: modelInput,
        backend: primaryBackend,
        ...(data.payload.enableVision ? { visionBackend: primaryBackend } : {}),
        ...(data.payload.enableAudio ? { audioBackend: primaryBackend } : {}),
      });
      postMessage({ id, type: 'ok' } satisfies LiteRtEmbeddingWorkerResponse);
      return;
    }

    if (type === 'embed') {
      if (!activeEmbeddingEngine) {
        throw new Error('LiteRT-LM embedding engine is not initialized.');
      }
      const response = await activeEmbeddingEngine.computeEmbedding(
        data.payload.input,
        data.payload.options,
      );
      postMessage({ id, type: 'ok', payload: response } satisfies LiteRtEmbeddingWorkerResponse);
      return;
    }

    if (type === 'embedBatch') {
      if (!activeEmbeddingEngine) {
        throw new Error('LiteRT-LM embedding engine is not initialized.');
      }
      const responses = await activeEmbeddingEngine.computeEmbeddingBatch(
        data.payload.inputs,
        data.payload.options,
      );
      postMessage({ id, type: 'ok', payload: responses } satisfies LiteRtEmbeddingWorkerResponse);
      return;
    }

    if (type === 'destroy') {
      await cleanupResources();
      postMessage({ id, type: 'ok' } satisfies LiteRtEmbeddingWorkerResponse);
      return;
    }

    throw new Error(`Unsupported LiteRT-LM embedding worker request: ${String(type)}`);
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    postMessage({
      id,
      type: 'error',
      error: {
        message: error.message || 'LiteRT-LM embedding worker operation failed.',
        name: error.name || 'Error',
      },
    } satisfies LiteRtEmbeddingWorkerResponse);
  }
});
