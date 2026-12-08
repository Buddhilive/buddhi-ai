import type { ModelInput } from '@litert-lm/core';

export interface LiteRtModelSource {
  readonly modelId: string;
  readonly cacheName: string;
  readonly downloadUrl?: string;
  readonly huggingfaceRepo?: string;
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
