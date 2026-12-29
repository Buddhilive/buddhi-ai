import initFactoryCore, {
  active_tokenizer_info,
  apply_core_memory_mutation,
  cap_rlm_output,
  clear_tokenizer,
  compute_context_budget,
  compute_salience,
  count_tokens,
  digest_log,
  extract_salient_fact_heuristic,
  format_core_memory_xml,
  format_tool_results_observation,
  fuse_rrf,
  gate_capabilities,
  initSync,
  load_tokenizer_json,
  normalize_entity_name,
  normalize_mem0_pass1,
  normalize_mem0_pass2,
  normalize_relation,
  pack_context,
  parse_mem0_pass1,
  parse_mem0_pass2,
  parse_memgpt_tool_calls,
  reconcile_mem0_deterministic,
  resolve_memgpt_mode,
  safe_parse_json_object,
  truncate_to_tokens,
  validate_rlm_query,
} from '../../../../public/assets/wasm/factory_core/factory_core.js';
import type {
  ContextBudgetBreakdown,
  Mem0FactOperation,
  Mem0RelationOperation,
  MemGptExecutionMode,
  MemGptToolCall,
  MemGptToolResult,
} from '../memory/memory.types';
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

export interface WasmCoreBlockInput {
  readonly label: string;
  readonly content: string;
  readonly charLimit: number;
}

export interface WasmCoreMutationResult {
  readonly ok: boolean;
  readonly content: string;
  readonly error?: string | null;
}

export interface WasmContextBudgetRequest {
  readonly maxContextTokens: number;
  readonly warnRatio: number;
  readonly evictRatio: number;
  readonly systemAndCoreText: string;
  readonly summaryText: string;
  readonly retrievedText: string;
  readonly fifoText: string;
}

export interface WasmMem0ExtractedFact {
  readonly text: string;
  readonly scope: 'user' | 'persona' | 'thread';
  readonly tags: readonly string[];
}

export interface WasmMem0ExtractedTriplet {
  readonly source: string;
  readonly sourceType: string;
  readonly relation: string;
  readonly target: string;
  readonly targetType: string;
  readonly scope: 'user' | 'persona' | 'thread';
}

export interface WasmMem0ExtractionOutput {
  readonly facts: readonly WasmMem0ExtractedFact[];
  readonly triplets: readonly WasmMem0ExtractedTriplet[];
}

export interface WasmMem0ReconcileOutput {
  readonly factOps: readonly Mem0FactOperation[];
  readonly relationOps: readonly Mem0RelationOperation[];
}

export interface WasmMem0DeterministicReconcileRequest {
  readonly extracted: WasmMem0ExtractionOutput;
  readonly existingFacts: readonly {
    readonly id: string;
    readonly content: string;
    readonly scope?: string;
  }[];
  readonly existingRelations: readonly {
    readonly relationId: string;
    readonly sourceName: string;
    readonly relation: string;
    readonly targetName: string;
    readonly scope?: string;
  }[];
  readonly noopThreshold?: number | null;
  readonly updateThreshold?: number | null;
}

export interface WasmSalienceRequest {
  readonly importance: number;
  readonly ageHours: number;
  readonly relevance: number;
  readonly decayPerHour?: number | null;
}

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
  // MemGPT unified Rust kernel exports
  formatCoreMemoryXml(blocks: readonly WasmCoreBlockInput[]): string;
  applyCoreMemoryMutation(
    current: string,
    charLimit: number,
    op: 'append' | 'replace',
    newContent: string,
    oldContent?: string,
  ): WasmCoreMutationResult;
  computeContextBudget(request: WasmContextBudgetRequest): ContextBudgetBreakdown;
  resolveMemGptMode(modelId: string): MemGptExecutionMode;
  parseMemGptToolCalls(raw: string): {
    readonly calls: readonly MemGptToolCall[];
    readonly visibleText: string;
  };
  formatToolResultsObservation(results: readonly MemGptToolResult[]): string;
  extractSalientFactHeuristic(userPrompt: string): string | null;
  // Mem0 unified Rust kernel exports
  safeParseJsonObject(raw: string): Record<string, unknown> | null;
  normalizeEntityName(name: string): string;
  normalizeRelation(relation: string): string;
  parseMem0Pass1(raw: string): WasmMem0ExtractionOutput;
  normalizeMem0Pass1(obj: Readonly<Record<string, unknown>> | null): WasmMem0ExtractionOutput;
  parseMem0Pass2(raw: string): WasmMem0ReconcileOutput;
  normalizeMem0Pass2(obj: Readonly<Record<string, unknown>> | null): WasmMem0ReconcileOutput;
  reconcileMem0Deterministic(
    request: WasmMem0DeterministicReconcileRequest,
  ): WasmMem0ReconcileOutput;
  computeSalience(request: WasmSalienceRequest): number;
}

export interface FactoryWasmInitOptions {
  /** Preloaded WASM binary bytes (used in Vitest / Node environments). */
  readonly wasmBytes?: BufferSource;
  /** Override URL for fetching `factory_core_bg.wasm` in browser workers. */
  readonly wasmUrl?: string | URL;
}

let wasmInitPromise: Promise<FactoryWasmKernel> | null = null;
let loadedKernel: FactoryWasmKernel | null = null;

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

function mapValueToPlainObject(raw: unknown): unknown {
  if (raw instanceof Map) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of raw.entries()) {
      out[String(k)] = mapValueToPlainObject(v);
    }
    return out;
  }
  if (Array.isArray(raw)) {
    return raw.map(mapValueToPlainObject);
  }
  if (raw && typeof raw === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      out[k] = mapValueToPlainObject(v);
    }
    return out;
  }
  return raw;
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
    formatCoreMemoryXml(blocks: readonly WasmCoreBlockInput[]): string {
      return format_core_memory_xml(blocks);
    },
    applyCoreMemoryMutation(
      current: string,
      charLimit: number,
      op: 'append' | 'replace',
      newContent: string,
      oldContent?: string,
    ): WasmCoreMutationResult {
      return apply_core_memory_mutation(
        current,
        charLimit,
        op,
        newContent,
        oldContent ?? null,
      ) as WasmCoreMutationResult;
    },
    computeContextBudget(request: WasmContextBudgetRequest): ContextBudgetBreakdown {
      return compute_context_budget(request) as ContextBudgetBreakdown;
    },
    resolveMemGptMode(modelId: string): MemGptExecutionMode {
      return resolve_memgpt_mode(modelId) as MemGptExecutionMode;
    },
    parseMemGptToolCalls(raw: string) {
      return mapValueToPlainObject(parse_memgpt_tool_calls(raw)) as {
        readonly calls: readonly MemGptToolCall[];
        readonly visibleText: string;
      };
    },
    formatToolResultsObservation(results: readonly MemGptToolResult[]): string {
      return format_tool_results_observation(results);
    },
    extractSalientFactHeuristic(userPrompt: string): string | null {
      const res = extract_salient_fact_heuristic(userPrompt);
      return typeof res === 'string' ? res : null;
    },
    safeParseJsonObject(raw: string): Record<string, unknown> | null {
      const res = safe_parse_json_object(raw);
      if (res == null) return null;
      const plain = mapValueToPlainObject(res);
      return plain && typeof plain === 'object' && !Array.isArray(plain)
        ? (plain as Record<string, unknown>)
        : null;
    },
    normalizeEntityName(name: string): string {
      return normalize_entity_name(name);
    },
    normalizeRelation(relation: string): string {
      return normalize_relation(relation);
    },
    parseMem0Pass1(raw: string): WasmMem0ExtractionOutput {
      return mapValueToPlainObject(parse_mem0_pass1(raw)) as WasmMem0ExtractionOutput;
    },
    normalizeMem0Pass1(obj: Readonly<Record<string, unknown>> | null): WasmMem0ExtractionOutput {
      return mapValueToPlainObject(normalize_mem0_pass1(obj ?? null)) as WasmMem0ExtractionOutput;
    },
    parseMem0Pass2(raw: string): WasmMem0ReconcileOutput {
      return mapValueToPlainObject(parse_mem0_pass2(raw)) as WasmMem0ReconcileOutput;
    },
    normalizeMem0Pass2(obj: Readonly<Record<string, unknown>> | null): WasmMem0ReconcileOutput {
      return mapValueToPlainObject(normalize_mem0_pass2(obj ?? null)) as WasmMem0ReconcileOutput;
    },
    reconcileMem0Deterministic(
      request: WasmMem0DeterministicReconcileRequest,
    ): WasmMem0ReconcileOutput {
      return mapValueToPlainObject(
        reconcile_mem0_deterministic(request),
      ) as WasmMem0ReconcileOutput;
    },
    computeSalience(request: WasmSalienceRequest): number {
      return compute_salience(request);
    },
  };
}

/**
 * Returns the already-initialized Rust WASM kernel synchronously, or null if not yet loaded.
 */
export function getLoadedFactoryWasm(): FactoryWasmKernel | null {
  return loadedKernel;
}

/**
 * Initializes the embedded `factory-core` Rust WASM kernel once per worker/runtime.
 * In browser Web Workers and main thread it fetches `/assets/wasm/factory_core/factory_core_bg.wasm`.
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
      loadedKernel = createKernel();
      return loadedKernel;
    })().catch((err) => {
      wasmInitPromise = null;
      loadedKernel = null;
      throw err;
    });
  }
  return wasmInitPromise;
}

export function resetFactoryWasmForTests(): void {
  wasmInitPromise = null;
  loadedKernel = null;
}
