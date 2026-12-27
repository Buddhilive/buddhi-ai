export type CoreMemoryLabel = 'persona' | 'human' | (string & {});

export interface CoreMemoryBlock {
  readonly id: string;
  readonly personaId: string;
  readonly label: CoreMemoryLabel;
  readonly content: string;
  readonly charLimit: number;
  readonly updatedAt: number;
}

export interface RecallMemoryMessage {
  readonly id: string;
  readonly threadId: string;
  readonly messageId: string;
  readonly role: 'user' | 'assistant' | 'system';
  readonly content: string;
  readonly tokenCount: number;
  readonly evicted: boolean;
  readonly createdAt: number;
  readonly hasEmbedding: boolean;
  readonly score?: number;
}

export type ArchivalMemorySource = 'agent' | 'user' | 'extractor';

export interface ArchivalMemoryEntry {
  readonly id: string;
  readonly threadId: string | null;
  readonly tags: readonly string[];
  readonly content: string;
  readonly source: ArchivalMemorySource;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly hasEmbedding: boolean;
  readonly score?: number;
}

export interface MemGptConfig {
  /** Opt-in toggle for MemGPT context management mode. */
  readonly enabled: boolean;
  /** Token ratio at which a memory pressure warning is emitted (default 0.7). */
  readonly warnRatio: number;
  /** Token ratio at which oldest FIFO messages are evicted to Recall + Summary (default 0.85). */
  readonly evictRatio: number;
  /** Maximum consecutive LLM heartbeat iterations per turn (default 3). */
  readonly maxHeartbeats: number;
  /** Maximum total context tokens allocated to the MemGPT window (default 8000). */
  readonly maxContextTokens: number;
  /** Auto-run lightweight post-turn memory extraction in system-managed fallback mode. */
  readonly autoExtract: boolean;
}

export const DEFAULT_MEMGPT_CONFIG: MemGptConfig = {
  enabled: false,
  warnRatio: 0.7,
  evictRatio: 0.85,
  maxHeartbeats: 3,
  maxContextTokens: 8000,
  autoExtract: true,
};

export interface MemoryBackup {
  readonly coreBlocks: readonly CoreMemoryBlock[];
  readonly recallMessages: readonly Omit<RecallMemoryMessage, 'hasEmbedding' | 'score'>[];
  readonly archivalEntries: readonly Omit<ArchivalMemoryEntry, 'hasEmbedding' | 'score'>[];
}

export interface RecallSearchOptions {
  readonly threadId: string;
  readonly query: string;
  readonly startDate?: number | null;
  readonly endDate?: number | null;
  readonly limit?: number;
  readonly offset?: number;
}

export interface ArchivalSearchOptions {
  readonly query: string;
  readonly threadId?: string | null;
  readonly tags?: readonly string[];
  readonly limit?: number;
  readonly offset?: number;
}

export interface MemorySearchResult<T> {
  readonly items: readonly T[];
  readonly mode: 'hybrid' | 'fts' | 'recent';
  readonly totalCount: number;
}

export interface ContextBudgetBreakdown {
  readonly maxTokens: number;
  readonly systemAndCoreBudget: number;
  readonly summaryBudget: number;
  readonly retrievedBudget: number;
  readonly fifoBudget: number;
  readonly systemAndCoreUsed: number;
  readonly summaryUsed: number;
  readonly retrievedUsed: number;
  readonly fifoUsed: number;
  readonly totalUsed: number;
  readonly usageRatio: number;
  readonly pressureLevel: 'ok' | 'warn' | 'evict';
}

export interface MemGptToolCall {
  readonly tool:
    | 'core_memory_append'
    | 'core_memory_replace'
    | 'archival_memory_insert'
    | 'archival_memory_search'
    | 'recall_memory_search'
    | 'send_message';
  readonly args: Readonly<Record<string, unknown>>;
  readonly heartbeat?: boolean;
}

export interface MemGptToolResult {
  readonly tool: MemGptToolCall['tool'];
  readonly ok: boolean;
  readonly output: unknown;
  readonly error?: string;
}

export type MemGptExecutionMode = 'capable' | 'fallback';

export interface MemoryStats {
  readonly coreBlockCount: number;
  readonly recallMessageCount: number;
  readonly archivalEntryCount: number;
  readonly pendingEmbeddingCount: number;
}
