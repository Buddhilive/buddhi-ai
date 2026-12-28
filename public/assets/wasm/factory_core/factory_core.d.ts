/* tslint:disable */
/* eslint-disable */

export function active_tokenizer_info(): any;

export function cap_rlm_output(text: string, max_tokens?: number | null): any;

export function clear_tokenizer(): void;

export function count_tokens(text: string): number;

export function digest_log(request: any): any;

export function fuse_rrf(request: any): any;

export function gate_capabilities(request: any): any;

export function load_tokenizer_json(raw_json: string): any;

export function pack_context(request: any): any;

export function truncate_to_tokens(text: string, max_tokens: number, marker: string): string;

export function validate_rlm_query(request: any): any;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly active_tokenizer_info: () => [number, number, number];
    readonly cap_rlm_output: (a: number, b: number, c: number) => [number, number, number];
    readonly clear_tokenizer: () => void;
    readonly count_tokens: (a: number, b: number) => number;
    readonly digest_log: (a: any) => [number, number, number];
    readonly fuse_rrf: (a: any) => [number, number, number];
    readonly gate_capabilities: (a: any) => [number, number, number];
    readonly load_tokenizer_json: (a: number, b: number) => [number, number, number];
    readonly pack_context: (a: any) => [number, number, number];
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
