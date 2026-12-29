import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FACTORY_SCHEMA_SQL } from './factory-db.sql';
import {
  handleFactoryEvaluateAndPromoteCase,
  handleFactoryGetCheatsheet,
  handleFactoryRecordMementoCase,
  handleFactoryRetrieveMementoCases,
  handleFactorySaveCheatsheetVersion,
  seedStarterMementoCases,
} from './factory-ttl-handlers';
import { ensureFactoryWasm, type FactoryWasmKernel } from './factory-wasm-bridge';
import { handleFactoryUpsertProject } from './factory-worker-handlers';
import { FACTORY_DEFAULT_MODEL_ID, type FactoryProject } from './factory.types';

interface NodeProcessLike {
  cwd(): string;
  getBuiltinModule(id: 'node:fs'): { readFileSync(path: string): Uint8Array };
  getBuiltinModule(id: 'node:path'): { resolve(...paths: string[]): string };
}

const nodeProcess = (globalThis as unknown as { process: NodeProcessLike }).process;
const nodeFs = nodeProcess.getBuiltinModule('node:fs');
const nodePath = nodeProcess.getBuiltinModule('node:path');
const WASM_PATH = nodePath.resolve(
  nodeProcess.cwd(),
  'public/assets/wasm/factory_core/factory_core_bg.wasm',
);

function makeProject(id = 'proj-ttl'): FactoryProject {
  const now = Date.now();
  return {
    id,
    title: 'Simply Coffee',
    brief: 'Minimalistic coffee shop website',
    preset: 'quick',
    modelId: FACTORY_DEFAULT_MODEL_ID,
    computeMode: 'offline',
    status: 'running',
    currentPhase: 'coding',
    createdAt: now,
    updatedAt: now,
  };
}

describe('Test-Time Learning (Rust WASM + PGlite): Dynamic Cheatsheet, Memento & SkillNet', () => {
  let wasm: FactoryWasmKernel;
  let db: PGlite;

  beforeAll(async () => {
    const wasmBytes = new Uint8Array(nodeFs.readFileSync(WASM_PATH));
    wasm = await ensureFactoryWasm({ wasmBytes });
  });

  beforeEach(async () => {
    wasm.clearTokenizer();
    db = new PGlite({ extensions: { vector } });
    await db.exec(FACTORY_SCHEMA_SQL);
    await handleFactoryUpsertProject(db, makeProject('proj-ttl'));
  });

  afterEach(async () => {
    await db.close();
  });

  it('sanitizes, deduplicates, versions, and guards Dynamic Cheatsheet in WASM + PGlite', async () => {
    const first = await handleFactorySaveCheatsheetVersion(db, wasm, {
      projectId: 'proj-ttl',
      candidateMd:
        '```markdown\n- [verified] Never import TS primitive types like number\n- Never import TS primitive types like number\n- [verified] Declare each interface once per module\n```',
      taskId: 'T-01',
      verifierStatus: 'recovered',
    });
    expect(first.ok).toBe(true);
    expect(first.cheatsheet.version).toBe(1);
    expect(first.droppedDuplicates).toBe(1);
    expect(first.keptBullets).toBe(2);
    expect(first.cheatsheet.contentMd).toContain('[verified]');

    // Catastrophic wipe must be rejected and preserve version 1
    const wipe = await handleFactorySaveCheatsheetVersion(db, wasm, {
      projectId: 'proj-ttl',
      candidateMd: '- [unverified] Unrelated fluff',
      taskId: 'T-02',
      verifierStatus: 'fail',
    });
    expect(wipe.ok).toBe(false);
    expect(wipe.usedFallbackPrevious).toBe(true);
    const loaded = await handleFactoryGetCheatsheet(db, 'proj-ttl');
    expect(loaded.version).toBe(1);
    expect(loaded.contentMd).toBe(first.cheatsheet.contentMd);
  });

  it('normalizes error signatures, retrieves scoped Memento cases, and promotes eligible skill', async () => {
    const seeded = await seedStarterMementoCases(db, wasm);
    expect(seeded).toBeGreaterThanOrEqual(4);

    // Record a recurring recovered error (increments reuse_count on starter case)
    const recorded = await handleFactoryRecordMementoCase(db, wasm, {
      caseRecord: {
        language: 'typescript',
        framework: 'generic',
        taskKind: 'types',
        errorText:
          "Error: MODULE_NOT_FOUND: Cannot find package 'number' from '/workspace/src/lib' at http://localhost:3000/worker-2RZNAZ7M.js:1148:11",
        problemSummary: 'Imported TypeScript primitive `number` as runtime package.',
        verifiedSolution:
          'Remove `import { number } from "number";` because TS primitives are built-in.',
        outcome: 'recovered',
        sourceProjectId: 'proj-ttl',
      },
    });
    expect(recorded.errorSignature).toBe('MODULE_NOT_FOUND:package:number');
    expect(recorded.reuseCount).toBeGreaterThanOrEqual(3);

    const retrieved = await handleFactoryRetrieveMementoCases(db, wasm, {
      language: 'typescript',
      framework: 'nextjs',
      query: 'types.ts primitive import',
      errorText: "MODULE_NOT_FOUND: Cannot find package 'number'",
      isRetry: true,
      maxCases: 2,
      maxTokens: 450,
    });
    expect(retrieved.selected.length).toBeGreaterThanOrEqual(1);
    expect(retrieved.selected[0].role).toBe('error_recovery');
    expect(retrieved.totalTokens).toBeLessThanOrEqual(450);

    // Promote into SkillNet cap_nodes via 5-axis gate
    const evalRec = await handleFactoryEvaluateAndPromoteCase(db, wasm, {
      caseId: recorded.id,
      compilerPassed: true,
      testsPassed: true,
      observedRetryReduction: 0.9,
      forbiddenProjectTerms: ['Simply Coffee'],
    });
    expect(evalRec).not.toBeNull();
    expect(evalRec!.eligibleForPromotion).toBe(true);
    expect(evalRec!.compositeScore).toBeGreaterThanOrEqual(0.75);
    expect(evalRec!.promotedCapabilityId).toContain('rule:memento-');

    const capRow = await db.query<{ id: string; source: string }>(
      `SELECT id, source FROM cap_nodes WHERE id = $1`,
      [evalRec!.promotedCapabilityId],
    );
    expect(capRow.rows[0]?.source).toBe('memento');
  });

  it('packs the dedicated cheatsheet_cases bucket inside the 5,600-token PACK_8K ceiling', () => {
    const packed = wasm.packContext({
      max_tokens: 5600,
      items: [
        {
          id: 'sop-1',
          bucket: 'sop',
          required: true,
          priority: 100,
          content: 'You are a strict TypeScript Engineer.',
        },
        {
          id: 'ttl-1',
          bucket: 'cheatsheet_cases',
          required: false,
          priority: 85,
          content: '- [verified] Never import TS primitive `number`.',
        },
        {
          id: 'work-1',
          bucket: 'working',
          required: true,
          priority: 100,
          content: 'Fix src/lib/types.ts.',
        },
      ],
    });
    expect(packed.total_tokens).toBeLessThanOrEqual(5600);
    expect(packed.bucket_tokens['cheatsheet_cases']).toBeGreaterThan(0);
    expect(packed.prompt).toContain('DYNAMIC CHEATSHEET & VERIFIED CASES');
  });
});
