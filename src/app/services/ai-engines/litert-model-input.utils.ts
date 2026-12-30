import type { FunctionTool, ModelInput, Schema } from '@litert-lm/core';
import type { EngineToolDefinition } from './ai-engine.types';

/**
 * Formats tool definitions into LiteRT-LM's canonical `FunctionTool` wrapper
 * (`{ type: 'function', function: { name, description, parameters } }`).
 * Gemma 4's Jinja chat template accesses `tool.function.*`; unwrapped
 * `FunctionDeclaration` objects trigger `Failed to apply template: undefined value`.
 */
export function toLiteRtFunctionTools(
  toolDefinitions: readonly EngineToolDefinition[],
): FunctionTool[] {
  return toolDefinitions.map((def) => ({
    type: 'function',
    function: {
      name: def.name,
      description: def.description ?? '',
      parameters: (def.parameters ?? { type: 'object', properties: {} }) as Schema,
    },
  }));
}

/**
 * Extracts plain text from a LiteRT-LM message content payload whether the runtime
 * returns a string or an array of content parts (`[{ type: 'text', text: '...' }]`).
 */
export function extractLiteRtMessageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part) {
          return String((part as { text: unknown }).text ?? '');
        }
        return '';
      })
      .join('');
  }
  return '';
}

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
