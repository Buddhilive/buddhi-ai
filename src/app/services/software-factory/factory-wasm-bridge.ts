import initFactoryCore, {
  active_tokenizer_info,
  cap_rlm_output,
  clear_tokenizer,
  count_tokens,
  digest_log,
  fuse_rrf,
  gate_capabilities,
  initSync,
  load_tokenizer_json,
  pack_context,
  truncate_to_tokens,
  validate_rlm_query,
} from '../../../../public/assets/wasm/factory_core/factory_core.js';
import type {
  FactoryCapabilityGateRequest,
  FactoryCapabilityGateResult,
  FactoryDepthGateRequest,
  FactoryLogDigestRequest,
  FactoryLogDigestResult,
  FactoryPackRequest,
  FactoryPackResult,
  FactoryRlmCappedOutput,
  FactoryRrfRequest,
  FactoryRrfScoredItem,
  FactoryTokenizerInfo,
  FactoryValidatedSqlPlan,
} from './factory.types';

export interface FactoryWasmKernel {
  loadTokenizerJson(rawJson: string): FactoryTokenizerInfo;
  clearTokenizer(): void;
  activeTokenizerInfo(): FactoryTokenizerInfo;
  countTokens(text: string): number;
  truncateToTokens(text: string, maxTokens: number, marker?: string): string;
  packContext(request: FactoryPackRequest): FactoryPackResult;
  fuseRrf(request: FactoryRrfRequest): FactoryRrfScoredItem[];
  gateCapabilities(request: FactoryCapabilityGateRequest): FactoryCapabilityGateResult;
  validateRlmQuery(request: FactoryDepthGateRequest): FactoryValidatedSqlPlan;
  capRlmOutput(text: string, maxTokens?: number): FactoryRlmCappedOutput;
  digestLog(request: FactoryLogDigestRequest): FactoryLogDigestResult;
}

export interface FactoryWasmInitOptions {
  /** Preloaded WASM binary bytes (used in Vitest / Node environments). */
  readonly wasmBytes?: BufferSource;
  /** Override URL for fetching `factory_core_bg.wasm` in browser workers. */
  readonly wasmUrl?: string | URL;
}

let wasmInitPromise: Promise<FactoryWasmKernel> | null = null;

function mapToRecord(raw: unknown): Record<string, number> {
  if (raw instanceof Map) {
    const out: Record<string, number> = {};
    for (const [k, v] of raw.entries()) {
      out[String(k)] = Number(v);
    }
    return out;
  }
  if (raw && typeof raw === 'object') {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      out[k] = Number(v);
    }
    return out;
  }
  return {};
}

function createKernel(): FactoryWasmKernel {
  return {
    loadTokenizerJson(rawJson: string): FactoryTokenizerInfo {
      return load_tokenizer_json(rawJson) as FactoryTokenizerInfo;
    },
    clearTokenizer(): void {
      clear_tokenizer();
    },
    activeTokenizerInfo(): FactoryTokenizerInfo {
      return active_tokenizer_info() as FactoryTokenizerInfo;
    },
    countTokens(text: string): number {
      return count_tokens(text);
    },
    truncateToTokens(text: string, maxTokens: number, marker = '\n...[truncated]'): string {
      return truncate_to_tokens(text, maxTokens, marker);
    },
    packContext(request: FactoryPackRequest): FactoryPackResult {
      const raw = pack_context(request) as FactoryPackResult & { bucket_tokens: unknown };
      return {
        ...raw,
        bucket_tokens: mapToRecord(raw.bucket_tokens),
      };
    },
    fuseRrf(request: FactoryRrfRequest): FactoryRrfScoredItem[] {
      return fuse_rrf(request) as FactoryRrfScoredItem[];
    },
    gateCapabilities(request: FactoryCapabilityGateRequest): FactoryCapabilityGateResult {
      return gate_capabilities(request) as FactoryCapabilityGateResult;
    },
    validateRlmQuery(request: FactoryDepthGateRequest): FactoryValidatedSqlPlan {
      return validate_rlm_query(request) as FactoryValidatedSqlPlan;
    },
    capRlmOutput(text: string, maxTokens?: number): FactoryRlmCappedOutput {
      return cap_rlm_output(text, maxTokens ?? null) as FactoryRlmCappedOutput;
    },
    digestLog(request: FactoryLogDigestRequest): FactoryLogDigestResult {
      return digest_log(request) as FactoryLogDigestResult;
    },
  };
}

/**
 * Initializes the embedded `factory-core` Rust WASM kernel once per worker/runtime.
 * In browser Web Workers it fetches `/assets/wasm/factory_core/factory_core_bg.wasm`.
 * In Vitest it accepts raw `wasmBytes` read from disk so tests execute the real WASM binary.
 */
export async function ensureFactoryWasm(
  options?: FactoryWasmInitOptions,
): Promise<FactoryWasmKernel> {
  if (!wasmInitPromise) {
    wasmInitPromise = (async () => {
      if (options?.wasmBytes) {
        initSync({ module: options.wasmBytes });
      } else {
        const defaultUrl =
          options?.wasmUrl ??
          (typeof self !== 'undefined' && self.location?.origin
            ? new URL('/assets/wasm/factory_core/factory_core_bg.wasm', self.location.origin)
            : '/assets/wasm/factory_core/factory_core_bg.wasm');
        await initFactoryCore({ module_or_path: defaultUrl });
      }
      return createKernel();
    })().catch((err) => {
      wasmInitPromise = null;
      throw err;
    });
  }
  return wasmInitPromise;
}

export function resetFactoryWasmForTests(): void {
  wasmInitPromise = null;
}
