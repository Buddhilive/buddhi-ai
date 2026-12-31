import { getLoadedFactoryWasm } from '../software-factory/factory-wasm-bridge';
import type { ContextBudgetBreakdown, CoreMemoryBlock, MemGptConfig } from './memory.types';

export const SYSTEM_AND_CORE_RATIO = 0.2;
export const SUMMARY_RATIO = 0.15;
export const RETRIEVED_RATIO = 0.15;
export const FIFO_RATIO = 0.5;

function requireWasm() {
  const wasm = getLoadedFactoryWasm();
  if (!wasm) {
    throw new Error(
      'Rust WASM memory kernel (factory-core) is not initialized. Call ensureFactoryWasm() first.',
    );
  }
  return wasm;
}

export function estimateMemTokens(text: string): number {
  if (!text) return 0;
  return requireWasm().countTokens(text);
}

export function formatCoreMemoryBlockXml(blocks: readonly CoreMemoryBlock[]): string {
  return requireWasm().formatCoreMemoryXml(
    blocks.map((b) => ({
      label: b.label,
      content: b.content,
      charLimit: b.charLimit,
    })),
  );
}

export function computeContextBudget(params: {
  readonly config: Pick<MemGptConfig, 'maxContextTokens' | 'warnRatio' | 'evictRatio'>;
  readonly systemAndCoreText: string;
  readonly summaryText: string;
  readonly retrievedText: string;
  readonly fifoText: string;
}): ContextBudgetBreakdown {
  return requireWasm().computeContextBudget({
    maxContextTokens: params.config.maxContextTokens,
    warnRatio: params.config.warnRatio,
    evictRatio: params.config.evictRatio,
    systemAndCoreText: params.systemAndCoreText,
    summaryText: params.summaryText,
    retrievedText: params.retrievedText,
    fifoText: params.fifoText,
  });
}

export function truncateToTokenBudget(text: string, maxTokens: number): string {
  return requireWasm().truncateToTokens(text, maxTokens, '...');
}
