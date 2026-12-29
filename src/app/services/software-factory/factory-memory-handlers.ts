import type { PGlite } from '@electric-sql/pglite';
import type {
  ArchivalMemoryEntry,
  CoreMemoryBlock,
  Mem0FactOperation,
  Mem0GraphTripletHit,
  Mem0HistoryEvent,
  Mem0RelationOperation,
} from '../memory/memory.types';
import {
  handleMemApplyMem0Batch,
  handleMemGetCoreBlocks,
  handleMemUpsertCoreBlock,
} from '../memory/memory-worker-handlers';
import { serializeVectorLiteral } from '../rag/knowledge-base-db.sql';
import type {
  FactoryWasmKernel,
  WasmMem0ExtractedFact,
  WasmMem0ExtractedTriplet,
} from './factory-wasm-bridge';

export type FactoryCoreBlockLabel =
  | 'project_brief'
  | 'architecture_contracts'
  | 'conventions_pitfalls';

export interface FactoryProjectMemorySnapshot {
  readonly projectId: string;
  readonly coreBlocks: readonly CoreMemoryBlock[];
  readonly facts: readonly ArchivalMemoryEntry[];
  readonly relations: readonly Mem0GraphTripletHit[];
  readonly history: readonly Mem0HistoryEvent[];
}

export interface FactoryMemorySearchResult {
  readonly facts: readonly ArchivalMemoryEntry[];
  readonly relations: readonly Mem0GraphTripletHit[];
  readonly formatted: string;
  readonly totalHits: number;
}

export interface FactoryMem0ReconcileInput {
  readonly projectId: string;
  readonly facts: readonly WasmMem0ExtractedFact[];
  readonly triplets: readonly WasmMem0ExtractedTriplet[];
  readonly importance?: number;
  readonly phase?: string;
}

export interface FactoryMem0ReconcileResult {
  readonly factsAdded: number;
  readonly factsUpdated: number;
  readonly factsDeleted: number;
  readonly relationsAdded: number;
  readonly relationsUpdated: number;
  readonly relationsDeleted: number;
}

export const FACTORY_CORE_BLOCK_CHAR_LIMITS: Readonly<Record<FactoryCoreBlockLabel, number>> = {
  project_brief: 450,
  architecture_contracts: 550,
  conventions_pitfalls: 450,
};

function factoryPersonaId(projectId: string): string {
  return `factory:${projectId}`;
}

/**
 * Idempotently migrates legacy `factory_episodic_notes` rows into the unified
 * `mem_archival_entries` table so existing projects keep their history cleanly.
 */
export async function migrateFactoryEpisodicToMem0(db: PGlite): Promise<number> {
  const exists = await db.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'factory_episodic_notes'
     ) AS exists`,
  );
  if (!exists.rows[0]?.exists) return 0;

  const res = await db.query<{ id: string }>(
    `INSERT INTO mem_archival_entries (
       id, thread_id, scope, persona_id, tags, content, source,
       valid_from, valid_to, superseded_by, metadata, created_at, updated_at, embedding
     )
     SELECT
       n.id,
       n.project_id,
       'thread',
       'factory:' || n.project_id,
       ARRAY[n.kind]::text[],
       n.summary,
       'mem0',
       n.created_at,
       NULL,
       NULL,
       jsonb_build_object('importance', n.importance, 'lastUsedAt', n.last_used_at, 'migratedFrom', 'factory_episodic_notes'),
       n.created_at,
       n.last_used_at,
       n.embedding
     FROM factory_episodic_notes n
     ON CONFLICT (id) DO NOTHING
     RETURNING id`,
  );
  return res.rows.length;
}

export async function handleFactoryGetCoreProjectBlocks(
  db: PGlite,
  projectId: string,
): Promise<readonly CoreMemoryBlock[]> {
  return handleMemGetCoreBlocks(db, factoryPersonaId(projectId));
}

export async function handleFactoryUpsertCoreProjectBlock(
  db: PGlite,
  wasm: FactoryWasmKernel | null,
  input: {
    readonly projectId: string;
    readonly label: FactoryCoreBlockLabel;
    readonly content: string;
    readonly charLimit?: number;
  },
): Promise<CoreMemoryBlock> {
  const personaId = factoryPersonaId(input.projectId);
  const charLimit = input.charLimit ?? FACTORY_CORE_BLOCK_CHAR_LIMITS[input.label] ?? 500;
  const trimmed = input.content.trim();
  const safeContent =
    trimmed.length <= charLimit
      ? trimmed
      : wasm
        ? wasm.truncateToTokens(trimmed, Math.floor(charLimit / 4), '...')
        : `${trimmed.slice(0, Math.max(0, charLimit - 3))}...`;
  return handleMemUpsertCoreBlock(db, {
    id: `fcore:${input.projectId}:${input.label}`,
    personaId,
    label: input.label,
    content: safeContent,
    charLimit,
  });
}

/**
 * Deterministic CPU-side Mem0/Mem0g reconciliation using the shared Rust WASM kernel.
 * Supersedes outdated decisions and single-valued relations with `valid_to` + `superseded_by`.
 */
export async function handleFactoryReconcileMem0(
  db: PGlite,
  wasm: FactoryWasmKernel | null,
  input: FactoryMem0ReconcileInput,
): Promise<FactoryMem0ReconcileResult> {
  if (input.facts.length === 0 && input.triplets.length === 0) {
    return {
      factsAdded: 0,
      factsUpdated: 0,
      factsDeleted: 0,
      relationsAdded: 0,
      relationsUpdated: 0,
      relationsDeleted: 0,
    };
  }

  const personaId = factoryPersonaId(input.projectId);
  const existingFactsRes = await db.query<{
    id: string;
    content: string;
    scope: string;
  }>(
    `SELECT id, content, scope
     FROM mem_archival_entries
     WHERE persona_id = $1 AND thread_id = $2 AND valid_to IS NULL
     ORDER BY updated_at DESC
     LIMIT 120`,
    [personaId, input.projectId],
  );

  const existingRelsRes = await db.query<{
    relation_id: string;
    source_name: string;
    relation: string;
    target_name: string;
    scope: string;
  }>(
    `SELECT r.id AS relation_id, s.name AS source_name, r.relation, t.name AS target_name, r.scope
     FROM mem_relations r
     JOIN mem_entities s ON s.id = r.source_entity_id
     JOIN mem_entities t ON t.id = r.target_entity_id
     WHERE r.persona_id = $1 AND r.thread_id = $2 AND r.valid_to IS NULL
     LIMIT 160`,
    [personaId, input.projectId],
  );

  let factOps: readonly Mem0FactOperation[];
  let relationOps: readonly Mem0RelationOperation[];

  if (wasm) {
    const reconciled = wasm.reconcileMem0Deterministic({
      extracted: {
        facts: input.facts.map((f) => ({
          text: f.text,
          scope: 'thread',
          tags: f.tags,
        })),
        triplets: input.triplets.map((t) => ({
          source: t.source,
          sourceType: t.sourceType,
          relation: t.relation,
          target: t.target,
          targetType: t.targetType,
          scope: 'thread',
        })),
      },
      existingFacts: existingFactsRes.rows.map((r) => ({
        id: r.id,
        content: r.content,
        scope: r.scope,
      })),
      existingRelations: existingRelsRes.rows.map((r) => ({
        relationId: r.relation_id,
        sourceName: r.source_name,
        relation: r.relation,
        targetName: r.target_name,
        scope: r.scope,
      })),
    });
    factOps = reconciled.factOps;
    relationOps = reconciled.relationOps;
  } else {
    factOps = input.facts.map((f) => ({
      op: 'ADD',
      targetId: null,
      text: f.text,
      scope: 'thread',
      tags: f.tags,
      reason: input.phase ? `Phase ${input.phase}` : 'Inline extraction',
    }));
    relationOps = input.triplets.map((t) => ({
      op: 'ADD',
      targetRelationId: null,
      source: t.source,
      sourceType: t.sourceType,
      relation: t.relation,
      target: t.target,
      targetType: t.targetType,
      scope: 'thread',
      reason: input.phase ? `Phase ${input.phase}` : 'Inline extraction',
    }));
  }

  if (factOps.length === 0 && relationOps.length === 0) {
    return {
      factsAdded: 0,
      factsUpdated: 0,
      factsDeleted: 0,
      relationsAdded: 0,
      relationsUpdated: 0,
      relationsDeleted: 0,
    };
  }

  return handleMemApplyMem0Batch(db, {
    threadId: input.projectId,
    personaId,
    factOps: factOps.map((op) => ({
      ...op,
      newId: `fm:${input.projectId}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 7)}`,
    })),
    relationOps: relationOps.map((op) => ({
      ...op,
      newId: `fr:${input.projectId}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 7)}`,
    })),
  });
}

/**
 * Hybrid search across active Mem0 facts and Mem0g entity-relation links for a project,
 * scored with the shared Rust WASM RRF + salience decay engine.
 */
export async function handleFactorySearchProjectMemory(
  db: PGlite,
  wasm: FactoryWasmKernel | null,
  params: {
    readonly projectId: string;
    readonly query: string;
    readonly queryEmbedding?: readonly number[];
    readonly limit?: number;
  },
): Promise<FactoryMemorySearchResult> {
  const personaId = factoryPersonaId(params.projectId);
  const limit = Math.max(1, Math.min(20, Math.floor(params.limit ?? 6)));
  const q = params.query.trim();

  const allFactsRes = await db.query<{
    id: string;
    thread_id: string | null;
    scope: string;
    persona_id: string;
    tags: string[];
    content: string;
    source: string;
    created_at: number | string | bigint;
    updated_at: number | string | bigint;
    valid_from: number | string | bigint | null;
    valid_to: number | string | bigint | null;
    superseded_by: string | null;
    metadata: Record<string, unknown> | null;
    has_embedding: boolean;
  }>(
    `SELECT id, thread_id, scope, persona_id, tags, content, source,
            created_at, updated_at, valid_from, valid_to, superseded_by,
            metadata, (embedding IS NOT NULL) AS has_embedding
     FROM mem_archival_entries
     WHERE persona_id = $1 AND thread_id = $2 AND valid_to IS NULL
     ORDER BY updated_at DESC
     LIMIT 80`,
    [personaId, params.projectId],
  );

  const byId = new Map<string, ArchivalMemoryEntry>();
  for (const r of allFactsRes.rows) {
    byId.set(r.id, {
      id: r.id,
      threadId: r.thread_id,
      scope: r.scope as ArchivalMemoryEntry['scope'],
      personaId: r.persona_id,
      tags: Array.isArray(r.tags) ? r.tags : [],
      content: r.content,
      source: r.source as ArchivalMemoryEntry['source'],
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
      validFrom: r.valid_from != null ? Number(r.valid_from) : null,
      validTo: r.valid_to != null ? Number(r.valid_to) : null,
      supersededBy: r.superseded_by,
      metadata: r.metadata ?? {},
      hasEmbedding: Boolean(r.has_embedding),
    });
  }

  let rankedFacts: ArchivalMemoryEntry[] = [];
  if (allFactsRes.rows.length > 0) {
    const ftsRanks: { id: string; rank: number }[] = [];
    const vecRanks: { id: string; rank: number }[] = [];

    if (q) {
      const ftsRes = await db.query<{ id: string }>(
        `SELECT id
         FROM mem_archival_entries
         WHERE persona_id = $1 AND thread_id = $2 AND valid_to IS NULL
           AND fts @@ plainto_tsquery('english', $3)
         ORDER BY ts_rank_cd(fts, plainto_tsquery('english', $3)) DESC, updated_at DESC
         LIMIT 30`,
        [personaId, params.projectId, q],
      );
      ftsRes.rows.forEach((r, i) => ftsRanks.push({ id: r.id, rank: i + 1 }));
    }

    if (params.queryEmbedding && params.queryEmbedding.length === 768) {
      const vecLit = serializeVectorLiteral(params.queryEmbedding);
      const vecRes = await db.query<{ id: string }>(
        `SELECT id
         FROM mem_archival_entries
         WHERE persona_id = $1 AND thread_id = $2 AND valid_to IS NULL
           AND embedding IS NOT NULL
         ORDER BY embedding <=> $3::vector ASC
         LIMIT 30`,
        [personaId, params.projectId, vecLit],
      );
      vecRes.rows.forEach((r, i) => vecRanks.push({ id: r.id, rank: i + 1 }));
    }

    if (wasm && (ftsRanks.length > 0 || vecRanks.length > 0)) {
      const salienceEntries = [...byId.entries()].map(([id, entry]) => {
        const meta = (entry.metadata ?? {}) as Record<string, unknown>;
        const importance = Number(meta['importance'] ?? 6);
        return {
          id,
          importance,
          last_used_at: entry.updatedAt,
          relevance: 0.7,
        };
      });
      const fused = wasm.fuseRrf({
        vector_ranks: vecRanks,
        fts_ranks: ftsRanks,
        salience: salienceEntries,
        limit,
      });
      rankedFacts = [];
      for (const hit of fused) {
        const item = byId.get(hit.id);
        if (item) {
          rankedFacts.push({ ...item, score: hit.score });
        }
      }
    } else {
      const qLower = q.toLowerCase();
      rankedFacts = [...byId.values()]
        .filter((f) => !qLower || f.content.toLowerCase().includes(qLower) || rankedFacts.length === 0)
        .slice(0, limit);
    }
  }

  // Query active entity-relation graph links matching keywords
  const relsRes = await db.query<{
    relation_id: string;
    source_name: string;
    relation: string;
    target_name: string;
    scope: string;
    valid_from: number | string | bigint;
  }>(
    `SELECT r.id AS relation_id, s.name AS source_name, r.relation, t.name AS target_name, r.scope, r.valid_from
     FROM mem_relations r
     JOIN mem_entities s ON s.id = r.source_entity_id
     JOIN mem_entities t ON t.id = r.target_entity_id
     WHERE r.persona_id = $1 AND r.thread_id = $2 AND r.valid_to IS NULL
     ORDER BY r.created_at DESC
     LIMIT 40`,
    [personaId, params.projectId],
  );

  const qTerms = q
    .toLowerCase()
    .split(/\W+/)
    .filter((t) => t.length >= 2);
  const allRelations: Mem0GraphTripletHit[] = relsRes.rows.map((r) => ({
    relationId: r.relation_id,
    sourceName: r.source_name,
    relation: r.relation,
    targetName: r.target_name,
    scope: r.scope as Mem0GraphTripletHit['scope'],
    validFrom: Number(r.valid_from),
    hop: 1,
  }));
  const matchedRelations =
    qTerms.length === 0
      ? allRelations.slice(0, 8)
      : allRelations
          .filter((r) => {
            const hay = `${r.sourceName} ${r.relation} ${r.targetName}`.toLowerCase();
            return qTerms.some((t) => hay.includes(t));
          })
          .slice(0, 8);

  const lines: string[] = [];
  if (rankedFacts.length > 0) {
    lines.push('Active project facts (Mem0):');
    for (const f of rankedFacts) {
      const tag = f.tags.length > 0 ? `[${f.tags.join(',')}] ` : '';
      lines.push(`- ${tag}${f.content}`);
    }
  }
  if (matchedRelations.length > 0) {
    lines.push('Project architecture relations (Mem0g):');
    for (const r of matchedRelations) {
      lines.push(`- ${r.sourceName} -[${r.relation}]-> ${r.targetName}`);
    }
  }

  return {
    facts: rankedFacts,
    relations: matchedRelations,
    formatted: lines.join('\n'),
    totalHits: rankedFacts.length + matchedRelations.length,
  };
}

export async function handleFactoryGetProjectMemorySnapshot(
  db: PGlite,
  projectId: string,
): Promise<FactoryProjectMemorySnapshot> {
  const personaId = factoryPersonaId(projectId);
  const [coreBlocks, memSearch, histRes] = await Promise.all([
    handleFactoryGetCoreProjectBlocks(db, projectId),
    handleFactorySearchProjectMemory(db, null, { projectId, query: '', limit: 20 }),
    db.query<{
      id: string;
      target_type: string;
      target_id: string;
      event: string;
      previous_text: string | null;
      new_text: string | null;
      reason: string | null;
      thread_id: string | null;
      created_at: number | string | bigint;
    }>(
      `SELECT id, target_type, target_id, event, previous_text, new_text, reason, thread_id, created_at
       FROM mem_memory_history
       WHERE thread_id = $1
       ORDER BY created_at DESC
       LIMIT 30`,
      [projectId],
    ),
  ]);

  const history: Mem0HistoryEvent[] = histRes.rows.map((r) => ({
    id: r.id,
    targetType: r.target_type as Mem0HistoryEvent['targetType'],
    targetId: r.target_id,
    event: r.event as Mem0HistoryEvent['event'],
    previousText: r.previous_text,
    newText: r.new_text,
    reason: r.reason,
    threadId: r.thread_id,
    createdAt: Number(r.created_at),
  }));

  void personaId;
  return {
    projectId,
    coreBlocks,
    facts: memSearch.facts,
    relations: memSearch.relations,
    history,
  };
}
