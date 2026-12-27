import { isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import { nanoid } from 'nanoid';
import type { RestoreMode } from '../backup.types';
import { LiteRtEmbeddingEngineService } from '../ai-engines/litert-embedding-engine.service';
import { KB_EMBEDDING_MODEL_ID, KnowledgeBaseService } from '../rag/knowledge-base.service';
import type {
  ArchivalMemoryEntry,
  ArchivalMemorySource,
  ArchivalSearchOptions,
  CoreMemoryBlock,
  CoreMemoryLabel,
  Mem0Entity,
  Mem0FactOperation,
  Mem0GraphTripletHit,
  Mem0HistoryEvent,
  Mem0Relation,
  Mem0RelationOperation,
  MemoryBackup,
  MemoryScope,
  MemorySearchResult,
  MemoryStats,
  RecallMemoryMessage,
  RecallSearchOptions,
} from './memory.types';

export const DEFAULT_CORE_CHAR_LIMIT = 1500;
export const DEFAULT_PERSONA_ID = 'default';

@Injectable({ providedIn: 'root' })
export class MemoryService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly kb = inject(KnowledgeBaseService);
  private readonly embeddingEngine = inject(LiteRtEmbeddingEngineService);

  readonly stats = signal<MemoryStats>({
    coreBlockCount: 0,
    recallMessageCount: 0,
    archivalEntryCount: 0,
    pendingEmbeddingCount: 0,
  });
  readonly isBackfilling = signal<boolean>(false);

  async getCoreBlocks(personaId = DEFAULT_PERSONA_ID): Promise<readonly CoreMemoryBlock[]> {
    if (!this.isBrowser) return [];
    const blocks = await this.kb.executeWorkerRpc<readonly CoreMemoryBlock[]>({
      id: 0,
      type: 'memGetCoreBlocks',
      payload: { personaId },
    });
    if (blocks.length > 0) return blocks;

    // Seed default empty persona & human blocks on first read.
    const persona = await this.upsertCoreBlock(personaId, 'persona', '', DEFAULT_CORE_CHAR_LIMIT);
    const human = await this.upsertCoreBlock(personaId, 'human', '', DEFAULT_CORE_CHAR_LIMIT);
    return [persona, human];
  }

  async upsertCoreBlock(
    personaId: string,
    label: CoreMemoryLabel,
    content: string,
    charLimit = DEFAULT_CORE_CHAR_LIMIT,
  ): Promise<CoreMemoryBlock> {
    if (!this.isBrowser) {
      return {
        id: `${personaId}:${label}`,
        personaId,
        label,
        content,
        charLimit,
        updatedAt: Date.now(),
      };
    }
    const block = await this.kb.executeWorkerRpc<CoreMemoryBlock>({
      id: 0,
      type: 'memUpsertCoreBlock',
      payload: {
        id: `${personaId}:${label}`,
        personaId,
        label,
        content,
        charLimit,
      },
    });
    void this.refreshStats();
    return block;
  }

  async appendCoreBlock(
    label: CoreMemoryLabel,
    addition: string,
    personaId = DEFAULT_PERSONA_ID,
  ): Promise<CoreMemoryBlock> {
    const trimmed = addition.trim();
    if (!trimmed) {
      const blocks = await this.getCoreBlocks(personaId);
      const existing = blocks.find((b) => b.label === label);
      if (existing) return existing;
    }
    const blocks = await this.getCoreBlocks(personaId);
    const current = blocks.find((b) => b.label === label);
    const base = current?.content ?? '';
    const charLimit = current?.charLimit ?? DEFAULT_CORE_CHAR_LIMIT;
    const next = base ? `${base}\n${trimmed}` : trimmed;
    if (next.length > charLimit) {
      throw new Error(
        `Core memory block "${label}" would exceed its ${charLimit}-character limit (${next.length} chars).`,
      );
    }
    return this.upsertCoreBlock(personaId, label, next, charLimit);
  }

  async replaceInCoreBlock(
    label: CoreMemoryLabel,
    oldContent: string,
    newContent: string,
    personaId = DEFAULT_PERSONA_ID,
  ): Promise<CoreMemoryBlock> {
    const blocks = await this.getCoreBlocks(personaId);
    const current = blocks.find((b) => b.label === label);
    if (!current) {
      throw new Error(`Core memory block "${label}" not found.`);
    }
    if (!oldContent || !current.content.includes(oldContent)) {
      throw new Error(`Text to replace was not found in core memory block "${label}".`);
    }
    const charLimit = current.charLimit;
    const next = current.content.replace(oldContent, newContent);
    if (next.length > charLimit) {
      throw new Error(
        `Core memory block "${label}" would exceed its ${charLimit}-character limit (${next.length} chars).`,
      );
    }
    return this.upsertCoreBlock(personaId, label, next, charLimit);
  }

  async indexRecallMessages(
    messages: readonly Omit<RecallMemoryMessage, 'hasEmbedding' | 'score'>[],
    options?: { readonly generateEmbeddings?: boolean },
  ): Promise<number> {
    if (!this.isBrowser || messages.length === 0) return 0;
    const shouldEmbed = options?.generateEmbeddings ?? false;

    const payload = await Promise.all(
      messages.map(async (msg) => {
        const embedding = shouldEmbed ? await this.tryEmbed(msg.content, 'search_document') : null;
        return { ...msg, embedding };
      }),
    );

    const count = await this.kb.executeWorkerRpc<number>({
      id: 0,
      type: 'memUpsertRecallMessages',
      payload: { messages: payload },
    });
    void this.refreshStats();
    return count;
  }

  async markRecallEvicted(threadId: string, messageIds: readonly string[]): Promise<number> {
    if (!this.isBrowser || messageIds.length === 0) return 0;
    return this.kb.executeWorkerRpc<number>({
      id: 0,
      type: 'memMarkRecallEvicted',
      payload: { threadId, messageIds },
    });
  }

  async searchRecall(options: RecallSearchOptions): Promise<MemorySearchResult<RecallMemoryMessage>> {
    if (!this.isBrowser) {
      return { items: [], mode: 'recent', totalCount: 0 };
    }
    const queryEmbedding = options.query.trim()
      ? await this.tryEmbed(options.query, 'search_query')
      : null;

    return this.kb.executeWorkerRpc<MemorySearchResult<RecallMemoryMessage>>({
      id: 0,
      type: 'memSearchRecall',
      payload: { ...options, queryEmbedding },
    });
  }

  async insertArchival(
    content: string,
    options?: {
      readonly threadId?: string | null;
      readonly scope?: MemoryScope;
      readonly personaId?: string;
      readonly tags?: readonly string[];
      readonly source?: ArchivalMemorySource;
    },
  ): Promise<ArchivalMemoryEntry> {
    const trimmed = content.trim();
    if (!trimmed) {
      throw new Error('Archival memory content cannot be empty.');
    }
    const embedding = await this.tryEmbed(trimmed, 'search_document');
    const entry = await this.kb.executeWorkerRpc<ArchivalMemoryEntry>({
      id: 0,
      type: 'memInsertArchival',
      payload: {
        id: nanoid(),
        threadId: options?.threadId ?? null,
        scope: options?.scope ?? 'user',
        personaId: options?.personaId ?? DEFAULT_PERSONA_ID,
        tags: options?.tags ?? [],
        content: trimmed,
        source: options?.source ?? 'agent',
        embedding,
      },
    });
    void this.refreshStats();
    return entry;
  }

  async updateArchival(
    id: string,
    content: string,
    tags: readonly string[],
  ): Promise<ArchivalMemoryEntry | null> {
    const trimmed = content.trim();
    const embedding = trimmed ? await this.tryEmbed(trimmed, 'search_document') : null;
    return this.kb.executeWorkerRpc<ArchivalMemoryEntry | null>({
      id: 0,
      type: 'memUpdateArchival',
      payload: { id, content: trimmed, tags, embedding },
    });
  }

  async deleteArchival(id: string): Promise<void> {
    if (!this.isBrowser) return;
    await this.kb.executeWorkerRpc<boolean>({
      id: 0,
      type: 'memDeleteArchival',
      payload: { id },
    });
    void this.refreshStats();
  }

  async searchArchival(
    options: ArchivalSearchOptions,
  ): Promise<MemorySearchResult<ArchivalMemoryEntry>> {
    if (!this.isBrowser) {
      return { items: [], mode: 'recent', totalCount: 0 };
    }
    const queryEmbedding = options.query.trim()
      ? await this.tryEmbed(options.query, 'search_query')
      : null;

    return this.kb.executeWorkerRpc<MemorySearchResult<ArchivalMemoryEntry>>({
      id: 0,
      type: 'memSearchArchival',
      payload: { ...options, queryEmbedding },
    });
  }

  async refreshStats(): Promise<MemoryStats> {
    if (!this.isBrowser) return this.stats();
    try {
      const next = await this.kb.executeWorkerRpc<MemoryStats>({
        id: 0,
        type: 'memGetStats',
      });
      this.stats.set(next);
      return next;
    } catch {
      return this.stats();
    }
  }

  async backfillEmbeddings(batchLimit = 32): Promise<number> {
    if (!this.isBrowser || this.isBackfilling()) return 0;
    const ready = await this.kb.ensureEmbeddingEngineReady({ silent: true });
    if (!ready) return 0;

    this.isBackfilling.set(true);
    let updated = 0;
    try {
      const pending = await this.kb.executeWorkerRpc<{
        readonly recall: readonly { readonly id: string; readonly content: string }[];
        readonly archival: readonly { readonly id: string; readonly content: string }[];
        readonly entities: readonly { readonly id: string; readonly content: string }[];
      }>({
        id: 0,
        type: 'memGetPendingEmbeddings',
        payload: { limit: batchLimit },
      });

      if (pending.archival.length > 0) {
        const res = await this.embeddingEngine.embeddings.create({
          model: KB_EMBEDDING_MODEL_ID,
          input: pending.archival.map((a) => a.content),
          taskType: 'search_document',
          normalize: true,
        });
        const updates = pending.archival
          .map((item, i) => {
            const vec = res.data[i]?.embedding;
            return { id: item.id, embedding: Array.isArray(vec) ? vec : [] };
          })
          .filter((u) => u.embedding.length > 0);
        updated += await this.kb.executeWorkerRpc<number>({
          id: 0,
          type: 'memSetEmbeddings',
          payload: { table: 'archival', updates },
        });
      }

      if (pending.recall.length > 0) {
        const res = await this.embeddingEngine.embeddings.create({
          model: KB_EMBEDDING_MODEL_ID,
          input: pending.recall.map((r) => r.content),
          taskType: 'search_document',
          normalize: true,
        });
        const updates = pending.recall
          .map((item, i) => {
            const vec = res.data[i]?.embedding;
            return { id: item.id, embedding: Array.isArray(vec) ? vec : [] };
          })
          .filter((u) => u.embedding.length > 0);
        updated += await this.kb.executeWorkerRpc<number>({
          id: 0,
          type: 'memSetEmbeddings',
          payload: { table: 'recall', updates },
        });
      }

      if (pending.entities && pending.entities.length > 0) {
        const res = await this.embeddingEngine.embeddings.create({
          model: KB_EMBEDDING_MODEL_ID,
          input: pending.entities.map((e) => e.content),
          taskType: 'search_document',
          normalize: true,
        });
        const updates = pending.entities
          .map((item, i) => {
            const vec = res.data[i]?.embedding;
            return { id: item.id, embedding: Array.isArray(vec) ? vec : [] };
          })
          .filter((u) => u.embedding.length > 0);
        updated += await this.kb.executeWorkerRpc<number>({
          id: 0,
          type: 'memSetEmbeddings',
          payload: { table: 'entities', updates },
        });
      }

      await this.refreshStats();
      return updated;
    } finally {
      this.isBackfilling.set(false);
    }
  }

  async applyMem0Batch(params: {
    readonly threadId: string | null;
    readonly personaId?: string;
    readonly factOps: readonly Mem0FactOperation[];
    readonly relationOps: readonly Mem0RelationOperation[];
  }): Promise<{
    readonly factsAdded: number;
    readonly factsUpdated: number;
    readonly factsDeleted: number;
    readonly relationsAdded: number;
    readonly relationsUpdated: number;
    readonly relationsDeleted: number;
  }> {
    if (!this.isBrowser) {
      return {
        factsAdded: 0,
        factsUpdated: 0,
        factsDeleted: 0,
        relationsAdded: 0,
        relationsUpdated: 0,
        relationsDeleted: 0,
      };
    }

    const enrichedFactOps = await Promise.all(
      params.factOps.map(async (op) => ({
        ...op,
        newId: op.op === 'ADD' || op.op === 'UPDATE' ? nanoid() : undefined,
        embedding:
          (op.op === 'ADD' || op.op === 'UPDATE') && op.text.trim()
            ? await this.tryEmbed(op.text, 'search_document')
            : null,
      })),
    );

    const entityEmbedCache = new Map<string, readonly number[] | null>();
    const embedEntity = async (name: string): Promise<readonly number[] | null> => {
      const key = name.trim().toLowerCase();
      if (!key) return null;
      if (entityEmbedCache.has(key)) return entityEmbedCache.get(key) ?? null;
      const vec = await this.tryEmbed(name.trim(), 'search_document');
      entityEmbedCache.set(key, vec);
      return vec;
    };

    const enrichedRelOps = await Promise.all(
      params.relationOps.map(async (op) => ({
        ...op,
        newId: op.op === 'ADD' || op.op === 'UPDATE' ? nanoid() : undefined,
        sourceEntityId: op.op === 'ADD' || op.op === 'UPDATE' ? nanoid() : undefined,
        targetEntityId: op.op === 'ADD' || op.op === 'UPDATE' ? nanoid() : undefined,
        sourceEmbedding: op.op === 'ADD' || op.op === 'UPDATE' ? await embedEntity(op.source) : null,
        targetEmbedding: op.op === 'ADD' || op.op === 'UPDATE' ? await embedEntity(op.target) : null,
      })),
    );

    const result = await this.kb.executeWorkerRpc<{
      readonly factsAdded: number;
      readonly factsUpdated: number;
      readonly factsDeleted: number;
      readonly relationsAdded: number;
      readonly relationsUpdated: number;
      readonly relationsDeleted: number;
    }>({
      id: 0,
      type: 'memApplyMem0Batch',
      payload: {
        threadId: params.threadId,
        personaId: params.personaId ?? DEFAULT_PERSONA_ID,
        factOps: enrichedFactOps,
        relationOps: enrichedRelOps,
      },
    });
    void this.refreshStats();
    return result;
  }

  async searchGraph(options: {
    readonly query: string;
    readonly personaId?: string;
    readonly threadId?: string | null;
    readonly maxHops?: number;
    readonly limit?: number;
  }): Promise<readonly Mem0GraphTripletHit[]> {
    if (!this.isBrowser || !options.query.trim()) return [];
    const queryEmbedding = await this.tryEmbed(options.query, 'search_query');
    return this.kb.executeWorkerRpc<readonly Mem0GraphTripletHit[]>({
      id: 0,
      type: 'memSearchGraph',
      payload: {
        query: options.query,
        queryEmbedding,
        personaId: options.personaId ?? DEFAULT_PERSONA_ID,
        threadId: options.threadId ?? null,
        maxHops: options.maxHops ?? 2,
        limit: options.limit ?? 12,
      },
    });
  }

  async listEntities(options?: {
    readonly query?: string;
    readonly scope?: MemoryScope | null;
    readonly limit?: number;
  }): Promise<readonly Mem0Entity[]> {
    if (!this.isBrowser) return [];
    return this.kb.executeWorkerRpc<readonly Mem0Entity[]>({
      id: 0,
      type: 'memListEntities',
      payload: {
        query: options?.query,
        scope: options?.scope ?? null,
        limit: options?.limit ?? 80,
      },
    });
  }

  async listRelations(options?: {
    readonly query?: string;
    readonly scope?: MemoryScope | null;
    readonly includeInactive?: boolean;
    readonly limit?: number;
  }): Promise<readonly Mem0Relation[]> {
    if (!this.isBrowser) return [];
    return this.kb.executeWorkerRpc<readonly Mem0Relation[]>({
      id: 0,
      type: 'memListRelations',
      payload: {
        query: options?.query,
        scope: options?.scope ?? null,
        includeInactive: options?.includeInactive ?? false,
        limit: options?.limit ?? 100,
      },
    });
  }

  async getHistory(targetId: string): Promise<readonly Mem0HistoryEvent[]> {
    if (!this.isBrowser) return [];
    return this.kb.executeWorkerRpc<readonly Mem0HistoryEvent[]>({
      id: 0,
      type: 'memGetHistory',
      payload: { targetId },
    });
  }

  async toggleFactActive(id: string, active: boolean): Promise<void> {
    if (!this.isBrowser) return;
    await this.kb.executeWorkerRpc<boolean>({
      id: 0,
      type: 'memToggleFactActive',
      payload: { id, active },
    });
    void this.refreshStats();
  }

  async exportAll(): Promise<MemoryBackup> {
    if (!this.isBrowser) {
      return { coreBlocks: [], recallMessages: [], archivalEntries: [] };
    }
    return this.kb.executeWorkerRpc<MemoryBackup>({ id: 0, type: 'memExportAll' });
  }

  async restoreAll(backup: MemoryBackup, mode: RestoreMode): Promise<number> {
    if (!this.isBrowser) return 0;
    const restored = await this.kb.executeWorkerRpc<number>({
      id: 0,
      type: 'memRestoreAll',
      payload: { backup, mode },
    });
    await this.refreshStats();
    return restored;
  }

  private async tryEmbed(
    text: string,
    taskType: 'search_query' | 'search_document',
  ): Promise<readonly number[] | null> {
    if (!this.isBrowser || this.embeddingEngine.status() !== 'ready') {
      return null;
    }
    try {
      const res = await this.embeddingEngine.embeddings.create({
        model: KB_EMBEDDING_MODEL_ID,
        input: text,
        taskType,
        normalize: true,
      });
      const vec = res.data[0]?.embedding;
      return Array.isArray(vec) && vec.length > 0 ? vec : null;
    } catch {
      return null;
    }
  }
}
