import type { ModelInput } from '@litert-lm/core';

export interface LiteRtModelSource {
  readonly modelId: string;
  readonly cacheName: string;
  readonly downloadUrl?: string;
  readonly huggingfaceRepo?: string;
}

/**
 * Ensures LiteRT-LM's WASM runtime is loaded from `/litert-lm/wasm` with an explicit
 * `Module.locateFile` override so module Web Workers resolve `.wasm` binaries from
 * `/litert-lm/wasm/` rather than the worker script root.
 */
export async function ensureLiteRtLmWasmLoaded(): Promise<void> {
  const { getOrLoadGlobalLiteRtLm, hasGlobalLiteRtLmPromise } = await import('@litert-lm/core');
  if (typeof getOrLoadGlobalLiteRtLm !== 'function') {
    return;
  }

  const origin = globalThis.location?.origin;
  const wasmDir =
    origin && origin !== 'null' ? `${origin}/litert-lm/wasm` : '/litert-lm/wasm';

  if (typeof hasGlobalLiteRtLmPromise === 'function' && !hasGlobalLiteRtLmPromise()) {
    const scope = globalThis as {
      Module?: { locateFile?: (path: string) => string };
    };
    scope.Module = {
      ...(scope.Module ?? {}),
      locateFile: (file: string) => `${wasmDir}/${file}`,
    };
  }

  await getOrLoadGlobalLiteRtLm(wasmDir);
}

/**
 * Resolves a LiteRT-LM ModelInput from Cache API first, then `hf://` repo or direct URL.
 */
export async function resolveLiteRtModelInput(source: LiteRtModelSource): Promise<ModelInput> {
  if (source.downloadUrl && typeof caches !== 'undefined') {
    const cache = await caches.open(source.cacheName);
    const cachedResponse = await cache.match(source.downloadUrl);
    if (cachedResponse) {
      return await cachedResponse.blob();
    }
  }
  if (source.huggingfaceRepo) {
    return `hf://${source.huggingfaceRepo}`;
  }
  if (source.downloadUrl) {
    return source.downloadUrl;
  }
  throw new Error(`No cached model or source URL available for "${source.modelId}".`);
}
