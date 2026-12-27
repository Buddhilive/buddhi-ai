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

export type ArchivalMemorySource = 'agent' | 'user' | 'extractor' | 'mem0';

export type MemoryMode = 'off' | 'memgpt' | 'mem0' | 'hybrid';

export type MemoryScope = 'user' | 'persona' | 'thread';

export interface ArchivalMemoryEntry {
  readonly id: string;
  readonly threadId: string | null;
  readonly scope?: MemoryScope;
  readonly personaId?: string;
  readonly tags: readonly string[];
  readonly content: string;
  readonly source: ArchivalMemorySource;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly validFrom?: number | null;
  readonly validTo?: number | null;
  readonly supersededBy?: string | null;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly hasEmbedding: boolean;
  readonly score?: number;
}

export interface Mem0Entity {
  readonly id: string;
  readonly scope: MemoryScope;
  readonly personaId: string;
  readonly threadId: string | null;
  readonly name: string;
  readonly normalizedName: string;
  readonly entityType: string;
  readonly summary: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly hasEmbedding: boolean;
}

export interface Mem0Relation {
  readonly id: string;
  readonly scope: MemoryScope;
  readonly personaId: string;
  readonly threadId: string | null;
  readonly sourceEntityId: string;
  readonly sourceEntityName?: string;
  readonly relation: string;
  readonly targetEntityId: string;
  readonly targetEntityName?: string;
  readonly factId: string | null;
  readonly confidence: number;
  readonly validFrom: number;
  readonly validTo: number | null;
  readonly supersededBy: string | null;
  readonly createdAt: number;
}

export type Mem0LifecycleEvent = 'ADD' | 'UPDATE' | 'DELETE' | 'NOOP';

export interface Mem0HistoryEvent {
  readonly id: string;
  readonly targetType: 'fact' | 'relation';
  readonly targetId: string;
  readonly event: Mem0LifecycleEvent;
  readonly previousText: string | null;
  readonly newText: string | null;
  readonly reason: string | null;
  readonly threadId: string | null;
  readonly createdAt: number;
}

export interface Mem0GraphTripletHit {
  readonly relationId: string;
  readonly sourceName: string;
  readonly relation: string;
  readonly targetName: string;
  readonly scope: MemoryScope;
  readonly validFrom: number;
  readonly hop: number;
}

export interface Mem0FactOperation {
  readonly op: Mem0LifecycleEvent;
  readonly targetId?: string | null;
  readonly text: string;
  readonly scope: MemoryScope;
  readonly tags?: readonly string[];
  readonly reason?: string;
}

export interface Mem0RelationOperation {
  readonly op: Mem0LifecycleEvent;
  readonly targetRelationId?: string | null;
  readonly source: string;
  readonly sourceType?: string;
  readonly relation: string;
  readonly target: string;
  readonly targetType?: string;
  readonly scope: MemoryScope;
  readonly reason?: string;
}

export interface Mem0ConsolidationResult {
  readonly threadId: string;
  readonly factsAdded: number;
  readonly factsUpdated: number;
  readonly factsDeleted: number;
  readonly relationsAdded: number;
  readonly relationsUpdated: number;
  readonly relationsDeleted: number;
  readonly durationMs: number;
  readonly engineUsed: 'built-in-ai' | 'active' | 'none';
  readonly aborted?: boolean;
  readonly error?: string;
}

export interface MemGptConfig {
  /** Selected memory management mode: 'off' | 'memgpt' | 'mem0' | 'hybrid'. */
  readonly mode: MemoryMode;
  /** Legacy opt-in flag kept in sync with `mode !== 'off'`. */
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
  /** Number of new turns between automatic Mem0g batch consolidations (default 5). */
  readonly mem0BatchTurnInterval: number;
  /** Prefer Chrome Built-in AI for Mem0g consolidation when available to avoid LiteRT-LM KV churn. */
  readonly mem0PreferBuiltInAi: boolean;
  /** Max recursive CTE hops for Mem0g graph retrieval (default 2). */
  readonly mem0MaxGraphHops: number;
}

export const DEFAULT_MEMGPT_CONFIG: MemGptConfig = {
  mode: 'off',
  enabled: false,
  warnRatio: 0.7,
  evictRatio: 0.85,
  maxHeartbeats: 3,
  maxContextTokens: 8000,
  autoExtract: true,
  mem0BatchTurnInterval: 5,
  mem0PreferBuiltInAi: true,
  mem0MaxGraphHops: 2,
};

export interface MemoryBackup {
  readonly coreBlocks: readonly CoreMemoryBlock[];
  readonly recallMessages: readonly Omit<RecallMemoryMessage, 'hasEmbedding' | 'score'>[];
  readonly archivalEntries: readonly Omit<ArchivalMemoryEntry, 'hasEmbedding' | 'score'>[];
  readonly entities?: readonly Omit<Mem0Entity, 'hasEmbedding'>[];
  readonly relations?: readonly Omit<Mem0Relation, 'sourceEntityName' | 'targetEntityName'>[];
  readonly history?: readonly Mem0HistoryEvent[];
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
  readonly personaId?: string;
  readonly scope?: MemoryScope | null;
  readonly includeInactive?: boolean;
  readonly useScopeFilter?: boolean;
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
  readonly activeFactCount?: number;
  readonly entityCount?: number;
  readonly activeRelationCount?: number;
  readonly pendingEmbeddingCount: number;
}
