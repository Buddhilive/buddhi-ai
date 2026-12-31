/* tslint:disable */
/* eslint-disable */

export function active_tokenizer_info(): any;

export function apply_core_memory_mutation(current: string, char_limit: number, op: string, new_content: string, old_content?: string | null): any;

export function build_curator_input(request: any): any;

export function cap_rlm_output(text: string, max_tokens?: number | null): any;

export function clear_tokenizer(): void;

export function compute_context_budget(request: any): any;

export function compute_effective_mastery(request: any): any;

export function compute_salience(request: any): number;

export function count_tokens(text: string): number;

export function digest_log(request: any): any;

export function evaluate_classroom_stage(request: any): any;

export function evaluate_mastery_transition(request: any): any;

export function evaluate_skill_candidate(request: any): any;

export function extract_salient_fact_heuristic(user_prompt: string): string | undefined;

export function format_core_memory_xml(blocks: any): string;

export function format_tool_results_observation(results: any): string;

export function fuse_rrf(request: any): any;

export function gate_capabilities(request: any): any;

export function load_tokenizer_json(raw_json: string): any;

export function normalize_entity_name(name: string): string;

export function normalize_error_signature(raw: string): string;

export function normalize_mem0_pass1(obj: any): any;

export function normalize_mem0_pass2(obj: any): any;

export function normalize_relation(relation: string): string;

export function pack_context(request: any): any;

export function parse_mem0_pass1(raw: string): any;

export function parse_mem0_pass2(raw: string): any;

export function parse_memgpt_tool_calls(raw: string): any;

export function reconcile_mem0_deterministic(request: any): any;

export function render_promoted_skill_md(request: any): any;

export function resolve_memgpt_mode(model_id: string): string;

export function route_next_speaker(request: any): any;

export function safe_parse_json_object(raw: string): any;

export function sanitize_and_cap_cheatsheet(request: any): any;

export function select_memento_cases(request: any): any;

export function truncate_to_tokens(text: string, max_tokens: number, marker: string): string;

export function validate_rlm_query(request: any): any;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly active_tokenizer_info: () => [number, number, number];
    readonly apply_core_memory_mutation: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number, number];
    readonly build_curator_input: (a: any) => [number, number, number];
    readonly cap_rlm_output: (a: number, b: number, c: number) => [number, number, number];
    readonly clear_tokenizer: () => void;
    readonly compute_context_budget: (a: any) => [number, number, number];
    readonly compute_effective_mastery: (a: any) => [number, number, number];
    readonly compute_salience: (a: any) => [number, number, number];
    readonly count_tokens: (a: number, b: number) => number;
    readonly digest_log: (a: any) => [number, number, number];
    readonly evaluate_classroom_stage: (a: any) => [number, number, number];
    readonly evaluate_mastery_transition: (a: any) => [number, number, number];
    readonly evaluate_skill_candidate: (a: any) => [number, number, number];
    readonly extract_salient_fact_heuristic: (a: number, b: number) => [number, number];
    readonly format_core_memory_xml: (a: any) => [number, number, number, number];
    readonly format_tool_results_observation: (a: any) => [number, number, number, number];
    readonly fuse_rrf: (a: any) => [number, number, number];
    readonly gate_capabilities: (a: any) => [number, number, number];
    readonly load_tokenizer_json: (a: number, b: number) => [number, number, number];
    readonly normalize_entity_name: (a: number, b: number) => [number, number];
    readonly normalize_error_signature: (a: number, b: number) => [number, number];
    readonly normalize_mem0_pass1: (a: any) => [number, number, number];
    readonly normalize_mem0_pass2: (a: any) => [number, number, number];
    readonly normalize_relation: (a: number, b: number) => [number, number];
    readonly pack_context: (a: any) => [number, number, number];
    readonly parse_mem0_pass1: (a: number, b: number) => [number, number, number];
    readonly parse_mem0_pass2: (a: number, b: number) => [number, number, number];
    readonly parse_memgpt_tool_calls: (a: number, b: number) => [number, number, number];
    readonly reconcile_mem0_deterministic: (a: any) => [number, number, number];
    readonly render_promoted_skill_md: (a: any) => [number, number, number];
    readonly resolve_memgpt_mode: (a: number, b: number) => [number, number];
    readonly route_next_speaker: (a: any) => [number, number, number];
    readonly safe_parse_json_object: (a: number, b: number) => [number, number, number];
    readonly sanitize_and_cap_cheatsheet: (a: any) => [number, number, number];
    readonly select_memento_cases: (a: any) => [number, number, number];
    readonly truncate_to_tokens: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly validate_rlm_query: (a: any) => [number, number, number];
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
