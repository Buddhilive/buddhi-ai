import type { ContextBudgetBreakdown, CoreMemoryBlock, MemGptConfig } from './memory.types';

export const SYSTEM_AND_CORE_RATIO = 0.2;
export const SUMMARY_RATIO = 0.15;
export const RETRIEVED_RATIO = 0.15;
export const FIFO_RATIO = 0.5;

export function estimateMemTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export function formatCoreMemoryBlockXml(blocks: readonly CoreMemoryBlock[]): string {
  const nonEmpty = blocks.filter((b) => b.content.trim().length > 0);
  if (nonEmpty.length === 0) return '';
  const inner = nonEmpty
    .map(
      (b) =>
        `<${b.label} chars="${b.content.length}/${b.charLimit}">\n${b.content.trim()}\n</${b.label}>`,
    )
    .join('\n');
  return `<core_memory>\n${inner}\n</core_memory>`;
}

export function computeContextBudget(params: {
  readonly config: Pick<MemGptConfig, 'maxContextTokens' | 'warnRatio' | 'evictRatio'>;
  readonly systemAndCoreText: string;
  readonly summaryText: string;
  readonly retrievedText: string;
  readonly fifoText: string;
}): ContextBudgetBreakdown {
  const maxTokens = Math.max(1024, params.config.maxContextTokens);
  const systemAndCoreBudget = Math.floor(maxTokens * SYSTEM_AND_CORE_RATIO);
  const summaryBudget = Math.floor(maxTokens * SUMMARY_RATIO);
  const retrievedBudget = Math.floor(maxTokens * RETRIEVED_RATIO);
  const fifoBudget = Math.max(256, maxTokens - systemAndCoreBudget - summaryBudget - retrievedBudget);

  const systemAndCoreUsed = estimateMemTokens(params.systemAndCoreText);
  const summaryUsed = estimateMemTokens(params.summaryText);
  const retrievedUsed = estimateMemTokens(params.retrievedText);
  const fifoUsed = estimateMemTokens(params.fifoText);
  const totalUsed = systemAndCoreUsed + summaryUsed + retrievedUsed + fifoUsed;
  const usageRatio = totalUsed / maxTokens;

  let pressureLevel: ContextBudgetBreakdown['pressureLevel'] = 'ok';
  if (usageRatio >= params.config.evictRatio) {
    pressureLevel = 'evict';
  } else if (usageRatio >= params.config.warnRatio) {
    pressureLevel = 'warn';
  }

  return {
    maxTokens,
    systemAndCoreBudget,
    summaryBudget,
    retrievedBudget,
    fifoBudget,
    systemAndCoreUsed,
    summaryUsed,
    retrievedUsed,
    fifoUsed,
    totalUsed,
    usageRatio,
    pressureLevel,
  };
}

export function truncateToTokenBudget(text: string, maxTokens: number): string {
  const maxChars = Math.max(0, Math.floor(maxTokens * 4));
  if (text.length <= maxChars) return text;
  if (maxChars <= 3) return '';
  return `${text.slice(0, maxChars - 3)}...`;
}
