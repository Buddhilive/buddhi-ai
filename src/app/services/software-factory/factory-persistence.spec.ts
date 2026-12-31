import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FACTORY_SCHEMA_SQL } from './factory-db.sql';
import {
  buildFactoryProjectZipBytes,
  sanitizeFactoryZipPath,
} from './factory-persistence.service';
import {
  handleFactoryDeleteFile,
  handleFactoryDeleteProject,
  handleFactoryGetLatestCheckpoint,
  handleFactoryGetProject,
  handleFactoryListArtifacts,
  handleFactoryListCheckpoints,
  handleFactoryListFiles,
  handleFactoryListProjects,
  handleFactoryListTurnMetrics,
  handleFactoryRecordTurnMetric,
  handleFactorySaveCheckpoint,
  handleFactoryUpsertArtifact,
  handleFactoryUpsertFile,
  handleFactoryUpsertProject,
} from './factory-worker-handlers';
import {
  FACTORY_DEFAULT_MODEL_ID,
  type FactoryArtifactRecord,
  type FactoryFileRecord,
  type FactoryProject,
} from './factory.types';

function makeProject(overrides: Partial<FactoryProject> = {}): FactoryProject {
  const now = Date.now();
  return {
    id: overrides.id ?? 'proj-1',
    title: overrides.title ?? 'Kanban Board',
    brief: overrides.brief ?? 'A local-first Kanban task board.',
    preset: overrides.preset ?? 'quick',
    modelId: overrides.modelId ?? FACTORY_DEFAULT_MODEL_ID,
    computeMode: overrides.computeMode ?? 'auto',
    status: overrides.status ?? 'idle',
    currentPhase: overrides.currentPhase ?? 'idle',
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
}

describe('Software Factory isolated PGlite schema & handlers', () => {
  let db: PGlite;

  beforeEach(async () => {
    db = new PGlite({ extensions: { vector } });
    await db.exec(FACTORY_SCHEMA_SQL);
  });

  afterEach(async () => {
    await db.close();
  });

  it('creates all isolated factory_*, ast_*, cap_* tables without touching Chat mem_* tables', async () => {
    const res = await db.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename ASC`,
    );
    const tables = res.rows.map((r) => r.tablename);

    expect(tables).toContain('factory_projects');
    expect(tables).toContain('factory_checkpoints');
    expect(tables).toContain('factory_artifacts');
    expect(tables).toContain('factory_files');
    expect(tables).toContain('ast_symbols');
    expect(tables).toContain('ast_edges');
    expect(tables).toContain('cap_nodes');
    expect(tables).toContain('cap_edges');
    expect(tables).toContain('factory_episodic_notes');
    expect(tables).toContain('factory_turn_metrics');

    expect(tables.some((t) => t.startsWith('mem_'))).toBe(false);
    expect(tables).not.toContain('documents');
    expect(tables).not.toContain('chunks');
  });

  it('supports project CRUD, search, pagination, and cascades deletes', async () => {
    await handleFactoryUpsertProject(
      db,
      makeProject({ id: 'p1', title: 'Alpha App', updatedAt: 100 }),
    );
    await handleFactoryUpsertProject(
      db,
      makeProject({ id: 'p2', title: 'Beta CLI', brief: 'Markdown parser', updatedAt: 200 }),
    );

    const fetched = await handleFactoryGetProject(db, 'p2');
    expect(fetched?.title).toBe('Beta CLI');

    const page = await handleFactoryListProjects(db, { page: 1, pageSize: 10 });
    expect(page.totalCount).toBe(2);
    expect(page.items.map((p) => p.id)).toEqual(['p2', 'p1']);

    const filtered = await handleFactoryListProjects(db, {
      search: 'markdown',
      page: 1,
      pageSize: 10,
    });
    expect(filtered.totalCount).toBe(1);
    expect(filtered.items[0].id).toBe('p2');

    await handleFactorySaveCheckpoint(db, {
      id: 'cp-1',
      projectId: 'p2',
      phase: 'architecture',
      nodeId: 'blueprint',
      state: { fileCount: 4 },
      createdAt: 210,
    });
    await handleFactoryUpsertArtifact(db, {
      id: 'art-1',
      projectId: 'p2',
      kind: 'prd',
      version: 1,
      content: { goals: ['Fast'] },
      createdAt: 205,
    });
    await handleFactoryUpsertFile(db, {
      id: 'f-1',
      projectId: 'p2',
      path: 'src/index.ts',
      language: 'typescript',
      content: 'export const ok = true;\n',
      astStatus: 'valid',
      verified: false,
      updatedAt: 220,
    });
    await handleFactoryRecordTurnMetric(db, {
      id: 'm-1',
      projectId: 'p2',
      phase: 'coding',
      role: 'engineer',
      inputTokens: 1200,
      outputTokens: 300,
      prefillMs: 400,
      decodeMs: 1200,
      rlmDepth: 0,
      createdAt: 230,
    });

    expect((await handleFactoryGetLatestCheckpoint(db, 'p2'))?.id).toBe('cp-1');
    expect(await handleFactoryListCheckpoints(db, 'p2')).toHaveLength(1);
    expect(await handleFactoryListArtifacts(db, 'p2')).toHaveLength(1);
    expect(await handleFactoryListFiles(db, 'p2')).toHaveLength(1);
    expect(await handleFactoryListTurnMetrics(db, 'p2')).toHaveLength(1);

    expect(await handleFactoryDeleteFile(db, 'p2', 'src/index.ts')).toBe(true);
    expect(await handleFactoryListFiles(db, 'p2')).toHaveLength(0);

    expect(await handleFactoryDeleteProject(db, 'p2')).toBe(true);
    expect(await handleFactoryGetProject(db, 'p2')).toBeNull();
    expect(await handleFactoryListCheckpoints(db, 'p2')).toHaveLength(0);
    expect(await handleFactoryListArtifacts(db, 'p2')).toHaveLength(0);
    expect(await handleFactoryListTurnMetrics(db, 'p2')).toHaveLength(0);
  });
});

describe('Factory ZIP export & path sanitization', () => {
  it('normalizes valid relative paths and rejects traversal / absolute paths', () => {
    expect(sanitizeFactoryZipPath('./src/app/index.ts')).toBe('src/app/index.ts');
    expect(sanitizeFactoryZipPath('src\\utils\\helper.ts')).toBe('src/utils/helper.ts');
    expect(() => sanitizeFactoryZipPath('../secret.txt')).toThrow(/traversal/i);
    expect(() => sanitizeFactoryZipPath('src/../../etc/passwd')).toThrow(/traversal/i);
    expect(() => sanitizeFactoryZipPath('C:/Windows/win.ini')).toThrow(/invalid/i);
  });

  it('builds a valid zip archive with optional factory-artifacts metadata', () => {
    const project = makeProject();
    const files: FactoryFileRecord[] = [
      {
        id: 'f1',
        projectId: project.id,
        path: 'src/index.ts',
        language: 'typescript',
        content: 'export const version = 1;\n',
        astStatus: 'valid',
        verified: true,
        updatedAt: 1000,
      },
    ];
    const artifacts: FactoryArtifactRecord[] = [
      {
        id: 'a1',
        projectId: project.id,
        kind: 'prd',
        version: 1,
        content: { goals: ['Ship Phase 0'] },
        createdAt: 900,
      },
    ];

    const pureZip = unzipSync(buildFactoryProjectZipBytes({ project, files, artifacts }));
    expect(Object.keys(pureZip)).toEqual(['src/index.ts']);
    expect(strFromU8(pureZip['src/index.ts'])).toBe('export const version = 1;\n');

    const withMetaZip = unzipSync(
      buildFactoryProjectZipBytes({
        project,
        files,
        artifacts,
        options: { includeMetadata: true },
      }),
    );
    expect(Object.keys(withMetaZip).sort()).toEqual([
      'factory-artifacts/prd-v1.json',
      'src/index.ts',
    ]);
    expect(JSON.parse(strFromU8(withMetaZip['factory-artifacts/prd-v1.json']))).toEqual({
      goals: ['Ship Phase 0'],
    });
  });
});
