import type { PGlite } from '@electric-sql/pglite';
import { nanoid } from 'nanoid';
import { serializeVectorLiteral } from '../rag/knowledge-base-db.sql';
import type {
  FactoryCheatsheetRecord,
  FactoryCheatsheetSaveResult,
  FactoryMementoCaseInput,
  FactoryMementoCaseRecord,
  FactoryMementoOutcome,
  FactoryMementoRetrieveResult,
  FactorySkillEvalRecord,
} from './factory.types';
import type { FactoryWasmKernel, WasmMementoCaseCandidate } from './factory-wasm-bridge';

interface CheatsheetRow {
  project_id: string;
  content_md: string;
  token_count: number;
  version: number;
  updated_at: number | string;
}

interface MementoCaseRow {
  id: string;
  language: string;
  framework: string;
  task_kind: string;
  error_signature: string;
  problem_summary: string;
  verified_solution: string;
  outcome: string;
  reuse_count: number;
  quality_score: number;
  source_project_id: string | null;
  promoted_capability_id: string | null;
  created_at: number | string;
  updated_at: number | string;
}

function mapCheatsheetRow(row: CheatsheetRow): FactoryCheatsheetRecord {
  return {
    projectId: row.project_id,
    contentMd: row.content_md,
    tokenCount: Number(row.token_count ?? 0),
    version: Number(row.version ?? 0),
    updatedAt: Number(row.updated_at ?? 0),
  };
}

function mapMementoRow(row: MementoCaseRow): FactoryMementoCaseRecord {
  const outcome: FactoryMementoOutcome =
    row.outcome === 'recovered' || row.outcome === 'fail' ? row.outcome : 'pass';
  return {
    id: row.id,
    language: row.language,
    framework: row.framework,
    taskKind: row.task_kind,
    errorSignature: row.error_signature,
    problemSummary: row.problem_summary,
    verifiedSolution: row.verified_solution,
    outcome,
    reuseCount: Number(row.reuse_count ?? 0),
    qualityScore: Number(row.quality_score ?? 0.5),
    promotedCapabilityId: row.promoted_capability_id,
    createdAt: Number(row.created_at ?? 0),
    updatedAt: Number(row.updated_at ?? 0),
  };
}

export async function seedStarterMementoCases(
  db: PGlite,
  wasm: FactoryWasmKernel | null,
): Promise<number> {
  const now = Date.now();
  const starters: readonly (FactoryMementoCaseInput & { id: string; reuseCount: number })[] = [
    {
      id: 'memento:starter:ts-primitive-import',
      language: 'typescript',
      framework: 'generic',
      taskKind: 'types',
      errorSignature: 'MODULE_NOT_FOUND:package:number',
      problemSummary:
        'Imported TypeScript primitive types (`number`, `string`, `boolean`) as runtime npm packages.',
      verifiedSolution:
        'Remove primitive imports like `import { number } from "number"`; TypeScript primitives are built-in keywords and never imported.',
      outcome: 'recovered',
      reuseCount: 2,
    },
    {
      id: 'memento:starter:ts-duplicate-decl',
      language: 'typescript',
      framework: 'generic',
      taskKind: 'types',
      errorSignature: 'TS2300:duplicate_declaration',
      problemSummary: 'Repeated the same `interface` or `type` block twice in a single module.',
      verifiedSolution:
        'Declare each exported `interface`, `type`, `const`, or `function` exactly once per file; replace instead of appending duplicate blocks.',
      outcome: 'recovered',
      reuseCount: 2,
    },
    {
      id: 'memento:starter:ts-type-default-export',
      language: 'typescript',
      framework: 'generic',
      taskKind: 'types',
      errorSignature: 'TS2693:type_used_as_value',
      problemSummary:
        'Included a type-only `interface` or `type` inside a runtime `export default { ... }` object.',
      verifiedSolution:
        'Export interfaces/types using named `export interface ...` or `export type ...` only; never include them in runtime `export default` values.',
      outcome: 'recovered',
      reuseCount: 2,
    },
    {
      id: 'memento:starter:nextjs-types-vitest',
      language: 'typescript',
      framework: 'nextjs',
      taskKind: 'test',
      errorSignature: 'SYNTAX_ERROR:esm_import_outside_module',
      problemSummary: 'Vitest test for a types-only module referenced mismatched property names.',
      verifiedSolution:
        'Import types via `import type { ... } from "./types"` and match every required interface field verbatim in test fixtures.',
      outcome: 'pass',
      reuseCount: 1,
    },
  ];

  let inserted = 0;
  for (const item of starters) {
    const errSig =
      item.errorSignature ??
      (wasm && item.errorText ? wasm.normalizeErrorSignature(item.errorText) : '');
    const res = await db.query<{ id: string }>(
      `INSERT INTO factory_memento_cases (
         id, language, framework, task_kind, error_signature, problem_summary,
         verified_solution, outcome, reuse_count, quality_score, source_project_id,
         created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0.85, NULL, $10, $10)
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
      [
        item.id,
        item.language,
        item.framework,
        item.taskKind ?? 'code',
        errSig,
        item.problemSummary,
        item.verifiedSolution,
        item.outcome,
        item.reuseCount,
        now,
      ],
    );
    inserted += res.rows.length;
  }
  return inserted;
}

export async function handleFactoryGetCheatsheet(
  db: PGlite,
  projectId: string,
): Promise<FactoryCheatsheetRecord> {
  const res = await db.query<CheatsheetRow>(
    `SELECT project_id, content_md, token_count, version, updated_at
     FROM factory_cheatsheets
     WHERE project_id = $1`,
    [projectId],
  );
  if (!res.rows[0]) {
    return {
      projectId,
      contentMd: '',
      tokenCount: 0,
      version: 0,
      updatedAt: 0,
    };
  }
  return mapCheatsheetRow(res.rows[0]);
}

export async function handleFactorySaveCheatsheetVersion(
  db: PGlite,
  wasm: FactoryWasmKernel,
  payload: {
    readonly projectId: string;
    readonly candidateMd: string;
    readonly taskId?: string;
    readonly verifierStatus?: 'pass' | 'recovered' | 'fail';
    readonly maxTokens?: number;
  },
): Promise<FactoryCheatsheetSaveResult> {
  const current = await handleFactoryGetCheatsheet(db, payload.projectId);
  const sanitized = wasm.sanitizeAndCapCheatsheet({
    candidateMd: payload.candidateMd,
    previousMd: current.contentMd,
    maxTokens: payload.maxTokens ?? 350,
  });

  if (!sanitized.ok) {
    return {
      ok: false,
      cheatsheet: current,
      keptBullets: sanitized.keptBullets,
      droppedDuplicates: sanitized.droppedDuplicates,
      rejectedReason: sanitized.rejectedReason,
      usedFallbackPrevious: sanitized.usedFallbackPrevious,
    };
  }

  const nextVersion = current.version + 1;
  const now = Date.now();

  await db.query(
    `INSERT INTO factory_cheatsheets (project_id, content_md, token_count, version, updated_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (project_id) DO UPDATE SET
       content_md = EXCLUDED.content_md,
       token_count = EXCLUDED.token_count,
       version = EXCLUDED.version,
       updated_at = EXCLUDED.updated_at`,
    [payload.projectId, sanitized.contentMd, sanitized.tokenCount, nextVersion, now],
  );

  await db.query(
    `INSERT INTO factory_cheatsheet_versions (
       project_id, version, content_md, token_count, task_id, verifier_status, created_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      payload.projectId,
      nextVersion,
      sanitized.contentMd,
      sanitized.tokenCount,
      payload.taskId ?? null,
      payload.verifierStatus ?? null,
      now,
    ],
  );

  return {
    ok: true,
    cheatsheet: {
      projectId: payload.projectId,
      contentMd: sanitized.contentMd,
      tokenCount: sanitized.tokenCount,
      version: nextVersion,
      updatedAt: now,
    },
    keptBullets: sanitized.keptBullets,
    droppedDuplicates: sanitized.droppedDuplicates,
    rejectedReason: null,
    usedFallbackPrevious: false,
  };
}

export async function handleFactoryRecordMementoCase(
  db: PGlite,
  wasm: FactoryWasmKernel,
  payload: {
    readonly caseRecord: FactoryMementoCaseInput;
    readonly embedding?: readonly number[];
  },
): Promise<FactoryMementoCaseRecord> {
  const c = payload.caseRecord;
  const language = c.language.trim().toLowerCase() || 'typescript';
  const framework = c.framework.trim().toLowerCase() || 'generic';
  const errSig = wasm.normalizeErrorSignature(c.errorSignature ?? c.errorText ?? '');
  const now = Date.now();
  const embeddingLit =
    payload.embedding && payload.embedding.length === 768
      ? serializeVectorLiteral(payload.embedding)
      : null;

  // Deduplicate existing case by exact (language, framework, error_signature, outcome)
  if (errSig) {
    const existing = await db.query<MementoCaseRow>(
      `SELECT * FROM factory_memento_cases
       WHERE language = $1 AND framework = $2 AND error_signature = $3 AND outcome = $4
       LIMIT 1`,
      [language, framework, errSig, c.outcome],
    );
    if (existing.rows[0]) {
      const updated = await db.query<MementoCaseRow>(
        `UPDATE factory_memento_cases
         SET reuse_count = reuse_count + 1,
             problem_summary = $2,
             verified_solution = $3,
             updated_at = $4,
             embedding = COALESCE($5::vector, embedding)
         WHERE id = $1
         RETURNING *`,
        [existing.rows[0].id, c.problemSummary.trim(), c.verifiedSolution.trim(), now, embeddingLit],
      );
      return mapMementoRow(updated.rows[0]);
    }
  }

  const id = c.id ?? `memento:${nanoid(12)}`;
  const qualityScore = c.outcome === 'recovered' ? 0.8 : c.outcome === 'pass' ? 0.65 : 0.25;
  const inserted = await db.query<MementoCaseRow>(
    `INSERT INTO factory_memento_cases (
       id, language, framework, task_kind, error_signature, problem_summary,
       verified_solution, outcome, reuse_count, quality_score, source_project_id,
       created_at, updated_at, embedding
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9, $10, $11, $11, $12::vector)
     ON CONFLICT (id) DO UPDATE SET
       reuse_count = factory_memento_cases.reuse_count + 1,
       verified_solution = EXCLUDED.verified_solution,
       updated_at = EXCLUDED.updated_at,
       embedding = COALESCE(EXCLUDED.embedding, factory_memento_cases.embedding)
     RETURNING *`,
    [
      id,
      language,
      framework,
      c.taskKind?.trim() || 'code',
      errSig,
      c.problemSummary.trim(),
      c.verifiedSolution.trim(),
      c.outcome,
      qualityScore,
      c.sourceProjectId ?? null,
      now,
      embeddingLit,
    ],
  );
  return mapMementoRow(inserted.rows[0]);
}

export async function handleFactoryRetrieveMementoCases(
  db: PGlite,
  wasm: FactoryWasmKernel,
  payload: {
    readonly language: string;
    readonly framework: string;
    readonly query: string;
    readonly errorText?: string;
    readonly isRetry?: boolean;
    readonly queryEmbedding?: readonly number[];
    readonly maxCases?: number;
    readonly maxTokens?: number;
  },
): Promise<FactoryMementoRetrieveResult> {
  const language = payload.language.trim().toLowerCase() || 'typescript';
  const framework = payload.framework.trim().toLowerCase() || 'generic';
  const errorSignature = payload.errorText ? wasm.normalizeErrorSignature(payload.errorText) : '';

  // Candidate pool scoped cleanly by language & framework (plus generic)
  const poolRes = await db.query<MementoCaseRow>(
    `SELECT * FROM factory_memento_cases
     WHERE language = $1 AND (framework = $2 OR framework = 'generic')
     ORDER BY updated_at DESC
     LIMIT 60`,
    [language, framework],
  );
  if (poolRes.rows.length === 0) {
    return {
      selected: [],
      formattedMd: '',
      totalTokens: 0,
      prunedByScope: 0,
      prunedByNegativeFilter: 0,
    };
  }

  // FTS rank pass
  const ftsRankMap = new Map<string, number>();
  const queryText = [errorSignature, payload.query].filter(Boolean).join(' ').trim();
  if (queryText) {
    const ftsRes = await db.query<{ id: string }>(
      `SELECT id
       FROM factory_memento_cases
       WHERE language = $1 AND (framework = $2 OR framework = 'generic')
         AND fts @@ plainto_tsquery('english', $3)
       ORDER BY ts_rank(fts, plainto_tsquery('english', $3)) DESC
       LIMIT 25`,
      [language, framework, queryText],
    );
    ftsRes.rows.forEach((r, idx) => ftsRankMap.set(r.id, idx + 1));
  }

  // Vector rank pass
  const vecRankMap = new Map<string, number>();
  if (payload.queryEmbedding && payload.queryEmbedding.length === 768) {
    const vecLit = serializeVectorLiteral(payload.queryEmbedding);
    const vecRes = await db.query<{ id: string }>(
      `SELECT id
       FROM factory_memento_cases
       WHERE language = $1 AND (framework = $2 OR framework = 'generic')
         AND embedding IS NOT NULL
       ORDER BY embedding <=> $3::vector ASC
       LIMIT 25`,
      [language, framework, vecLit],
    );
    vecRes.rows.forEach((r, idx) => vecRankMap.set(r.id, idx + 1));
  }

  const candidates: WasmMementoCaseCandidate[] = poolRes.rows.map((r) => ({
    id: r.id,
    language: r.language,
    framework: r.framework,
    taskKind: r.task_kind,
    errorSignature: r.error_signature,
    problemSummary: r.problem_summary,
    verifiedSolution: r.verified_solution,
    outcome: r.outcome === 'recovered' || r.outcome === 'fail' ? r.outcome : 'pass',
    reuseCount: Number(r.reuse_count ?? 0),
    updatedAtMs: Number(r.updated_at ?? 0),
    vectorRank: vecRankMap.get(r.id) ?? null,
    ftsRank: ftsRankMap.get(r.id) ?? null,
  }));

  const selected = wasm.selectMementoCases({
    language,
    framework,
    errorSignature,
    isRetry: payload.isRetry ?? false,
    nowMs: Date.now(),
    maxCases: payload.maxCases ?? 2,
    maxTokens: payload.maxTokens ?? 450,
    candidates,
  });

  // Increment reuse count for selected cases (non-blocking best-effort)
  if (selected.selected.length > 0) {
    const ids = selected.selected.map((s) => s.id);
    await db
      .query(
        `UPDATE factory_memento_cases SET reuse_count = reuse_count + 1 WHERE id = ANY($1::text[])`,
        [ids],
      )
      .catch(() => {});
  }

  return selected;
}

export async function handleFactoryListMementoCases(
  db: PGlite,
  payload?: { readonly language?: string; readonly framework?: string; readonly limit?: number },
): Promise<readonly FactoryMementoCaseRecord[]> {
  const limit = Math.min(Math.max(payload?.limit ?? 50, 1), 200);
  const res = await db.query<MementoCaseRow>(
    `SELECT * FROM factory_memento_cases
     WHERE ($1::text IS NULL OR language = $1)
       AND ($2::text IS NULL OR framework = $2 OR framework = 'generic')
     ORDER BY reuse_count DESC, updated_at DESC
     LIMIT $3`,
    [payload?.language?.toLowerCase() ?? null, payload?.framework?.toLowerCase() ?? null, limit],
  );
  return res.rows.map(mapMementoRow);
}

export async function handleFactoryEvaluateAndPromoteCase(
  db: PGlite,
  wasm: FactoryWasmKernel,
  payload: {
    readonly caseId: string;
    readonly compilerPassed: boolean;
    readonly testsPassed: boolean;
    readonly observedRetryReduction?: number;
    readonly forbiddenProjectTerms?: readonly string[];
  },
): Promise<FactorySkillEvalRecord | null> {
  const caseRes = await db.query<MementoCaseRow>(
    `SELECT * FROM factory_memento_cases WHERE id = $1`,
    [payload.caseId],
  );
  const row = caseRes.rows[0];
  if (!row) return null;

  const evalRes = wasm.evaluateSkillCandidate({
    caseId: row.id,
    language: row.language,
    framework: row.framework,
    errorSignature: row.error_signature,
    problemSummary: row.problem_summary,
    verifiedSolution: row.verified_solution,
    outcome: row.outcome,
    reuseCount: Number(row.reuse_count ?? 0),
    compilerPassed: payload.compilerPassed,
    testsPassed: payload.testsPassed,
    observedRetryReduction: payload.observedRetryReduction ?? null,
    forbiddenProjectTerms: payload.forbiddenProjectTerms ?? [],
  });

  let promotedCapabilityId = row.promoted_capability_id;
  const now = Date.now();

  if (evalRes.eligibleForPromotion && !promotedCapabilityId) {
    const slug = (row.error_signature || row.id)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    promotedCapabilityId = `rule:memento-${slug}`;
    const skillName = `avoid-${slug}`;
    const rendered = wasm.renderPromotedSkillMd({
      skillId: promotedCapabilityId,
      name: skillName,
      description: row.problem_summary,
      language: row.language,
      framework: row.framework,
      errorSignature: row.error_signature,
      ruleText: row.verified_solution,
      snippet: '',
      tags: [row.task_kind],
    });

    await db.query(
      `INSERT INTO cap_nodes (
         id, kind, name, description, payload_json, preconditions,
         token_cost, enabled, tags, source, is_customized, updated_at
       ) VALUES ($1, 'rule', $2, $3, $4::jsonb, $5::jsonb, $6, TRUE, $7::jsonb, 'memento', FALSE, $8)
       ON CONFLICT (id) DO UPDATE SET
         description = EXCLUDED.description,
         payload_json = EXCLUDED.payload_json,
         token_cost = EXCLUDED.token_cost,
         updated_at = EXCLUDED.updated_at`,
      [
        promotedCapabilityId,
        skillName,
        row.problem_summary,
        JSON.stringify({
          rule: row.verified_solution,
          verify_check: row.error_signature,
          skill_md: rendered.skillMd,
        }),
        JSON.stringify([{ key: 'language', op: 'eq', value: row.language }]),
        Math.min(Math.max(rendered.tokenCost, 40), 300),
        JSON.stringify(['memento-promoted', row.language, row.framework]),
        now,
      ],
    );

    await db.query(
      `UPDATE factory_memento_cases
       SET promoted_capability_id = $2, quality_score = $3, updated_at = $4
       WHERE id = $1`,
      [row.id, promotedCapabilityId, evalRes.compositeScore, now],
    );
  }

  await db.query(
    `INSERT INTO factory_skill_evals (
       case_id, capability_id, safety, completeness, executability,
       maintainability, cost_awareness, composite_score, eligible, evaluated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (case_id) DO UPDATE SET
       capability_id = EXCLUDED.capability_id,
       safety = EXCLUDED.safety,
       completeness = EXCLUDED.completeness,
       executability = EXCLUDED.executability,
       maintainability = EXCLUDED.maintainability,
       cost_awareness = EXCLUDED.cost_awareness,
       composite_score = EXCLUDED.composite_score,
       eligible = EXCLUDED.eligible,
       evaluated_at = EXCLUDED.evaluated_at`,
    [
      row.id,
      promotedCapabilityId ?? null,
      evalRes.safety,
      evalRes.completeness,
      evalRes.executability,
      evalRes.maintainability,
      evalRes.costAwareness,
      evalRes.compositeScore,
      evalRes.eligibleForPromotion,
      now,
    ],
  );

  return {
    caseId: row.id,
    safety: evalRes.safety,
    completeness: evalRes.completeness,
    executability: evalRes.executability,
    maintainability: evalRes.maintainability,
    costAwareness: evalRes.costAwareness,
    compositeScore: evalRes.compositeScore,
    eligibleForPromotion: evalRes.eligibleForPromotion,
    promotedCapabilityId: promotedCapabilityId ?? null,
    rejectionReasons: evalRes.rejectionReasons,
    tokenCost: evalRes.tokenCost,
    evaluatedAt: now,
  };
}
