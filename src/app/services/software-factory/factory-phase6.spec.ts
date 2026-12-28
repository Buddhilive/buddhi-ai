import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { describe, expect, it, vi } from 'vitest';
import { isWebGpuRecoverableError } from '../ai-engines/litert-lm-engine.service';
import {
  buildEagerCapabilityDump,
  parseBaselineAction,
  runFlatFifoBaselineArm,
  trimFifoHistoryToBudget,
} from './factory-baseline-runner';
import {
  buildBenchmarkReport,
  computeAcceptanceSummary,
  computeArmSummaries,
  formatBenchmarkReportMarkdown,
} from './factory-benchmark-runner.service';
import { FACTORY_BENCHMARK_TASKS, getBenchmarkTaskById } from './factory-benchmark-tasks';
import { FACTORY_SCHEMA_SQL } from './factory-db.sql';
import {
  handleFactoryDeleteBenchmarkRun,
  handleFactoryGetBenchmarkRun,
  handleFactoryListBenchmarkResults,
  handleFactoryListBenchmarkRuns,
  handleFactoryUpsertBenchmarkResult,
  handleFactoryUpsertBenchmarkRun,
} from './factory-worker-handlers';
import type {
  FactoryBenchmarkResultRecord,
  FactoryBenchmarkRunRecord,
  FactoryProject,
} from './factory.types';

describe('Phase 6: 16-Task Benchmark Suite & Deterministic Oracles', () => {
  it('contains 16 tasks (10 Tier A + 6 Tier B) with unique IDs and zero-install oracles', () => {
    expect(FACTORY_BENCHMARK_TASKS.length).toBe(16);
    const tierA = FACTORY_BENCHMARK_TASKS.filter((t) => t.tier === 'tier_a');
    const tierB = FACTORY_BENCHMARK_TASKS.filter((t) => t.tier === 'tier_b');
    expect(tierA.length).toBe(10);
    expect(tierB.length).toBe(6);

    const ids = new Set(FACTORY_BENCHMARK_TASKS.map((t) => t.id));
    expect(ids.size).toBe(16);

    for (const task of FACTORY_BENCHMARK_TASKS) {
      expect(task.oracleFiles.length).toBeGreaterThanOrEqual(1);
      expect(task.requiredExports.length).toBeGreaterThanOrEqual(1);
      expect(task.oracleCommand).not.toMatch(/npm install|pip install|pnpm add/i);
      if (task.runtime === 'node') {
        expect(task.oracleCommand).toContain('node --experimental-strip-types --test');
      } else {
        expect(task.oracleCommand).toContain('python3 -m unittest');
      }
      expect(getBenchmarkTaskById(task.id)?.id).toBe(task.id);
    }
  });
});

describe('Phase 6: Isolated PGlite Benchmark Persistence', () => {
  it('creates benchmark tables, checkpoints results, and upserts idempotently on resume', async () => {
    const db = await PGlite.create({ extensions: { vector } });
    try {
      await db.exec(FACTORY_SCHEMA_SQL);

      const run: FactoryBenchmarkRunRecord = {
        id: 'bench:test-1',
        title: 'E4B Sweep',
        status: 'running',
        config: {
          modelId: 'litert-gemma-4-e4b-it',
          arms: ['B1', 'B2', 'V3', 'FULL'],
          taskIds: ['tier-a-ts-state-store'],
          computeMode: 'sandbox',
          enablePrefixCache: false,
          recycleEveryNTasks: 4,
          turnTimeoutMs: 120_000,
        },
        completedCells: 0,
        totalCells: 4,
        createdAt: 1000,
        updatedAt: 1000,
      };

      await handleFactoryUpsertBenchmarkRun(db, run);
      const fetched = await handleFactoryGetBenchmarkRun(db, run.id);
      expect(fetched?.title).toBe('E4B Sweep');
      expect(fetched?.config.arms).toEqual(['B1', 'B2', 'V3', 'FULL']);

      const result1: FactoryBenchmarkResultRecord = {
        id: 'res:1',
        runId: run.id,
        taskId: 'tier-a-ts-state-store',
        arm: 'V3',
        modelId: 'litert-gemma-4-e4b-it',
        projectId: 'proj:1',
        computeTier: 'tier2_sandbox',
        firstPassExitCode: 0,
        firstPassVerified: true,
        finalExitCode: 0,
        finalVerified: true,
        qaAttempts: 0,
        crossFileFixAttempted: false,
        crossFileFixSucceeded: false,
        turnCount: 6,
        totalInputTokens: 18000,
        totalOutputTokens: 3200,
        maxInputTokens: 4800,
        tokenBudgetViolations: 0,
        rlmCalls: 0,
        maxRlmDepth: 0,
        webgpuRecoveries: 0,
        unrecoveredWebgpuCrashes: 0,
        durationMs: 4200,
        prefillMs: 1200,
        decodeMs: 3000,
        filesGenerated: 5,
        completedAt: 2000,
      };

      await handleFactoryUpsertBenchmarkResult(db, result1);
      // Upsert same (run_id, task_id, arm) updates in place
      await handleFactoryUpsertBenchmarkResult(db, { ...result1, id: 'res:2', durationMs: 4100 });

      const results = await handleFactoryListBenchmarkResults(db, run.id);
      expect(results.length).toBe(1);
      expect(results[0].durationMs).toBe(4100);

      const runs = await handleFactoryListBenchmarkRuns(db, 10);
      expect(runs.length).toBe(1);

      const deleted = await handleFactoryDeleteBenchmarkRun(db, run.id);
      expect(deleted).toBe(true);
      expect(await handleFactoryListBenchmarkResults(db, run.id)).toEqual([]);
    } finally {
      await db.close();
    }
  });
});

describe('Phase 6: WebGPU Recovery Classifier & Flat FIFO Baselines (B1/B2)', () => {
  it('classifies WebGPU device-loss, worker crash, OOM, and timeout as recoverable', () => {
    expect(isWebGpuRecoverableError(new Error('GPUDevice lost unexpectedly'))).toBe(true);
    expect(isWebGpuRecoverableError(new Error('WebGPU out of memory'))).toBe(true);
    expect(isWebGpuRecoverableError(new Error('WebGPU inference timeout after 120000ms'))).toBe(true);
    expect(isWebGpuRecoverableError(new Error('LiteRT-LM worker crashed'))).toBe(true);
    expect(isWebGpuRecoverableError(new DOMException('Paused', 'AbortError'))).toBe(false);
    expect(isWebGpuRecoverableError(new Error('Invalid JSON syntax'))).toBe(false);
  });

  it('trims FIFO history to budget and parses JSON & fenced code baseline actions', () => {
    const eager = buildEagerCapabilityDump();
    expect(eager).toContain('write_file');
    expect(eager).toContain('inspect_ast');

    const longHistory = Array.from({ length: 20 }, (_, i) => ({
      role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content: `msg-${i} ` + 'x'.repeat(2000),
    }));
    const trimmed = trimFifoHistoryToBudget('system', longHistory, 2000);
    expect(trimmed.length).toBeLessThan(longHistory.length);
    expect(trimmed[trimmed.length - 1].content).toContain('msg-19');

    expect(
      parseBaselineAction('```json\n{"action":"write_file","path":"src/a.ts","content":"export const x = 1;"}\n```'),
    ).toEqual({
      action: 'write_file',
      path: 'src/a.ts',
      content: 'export const x = 1;',
    });
    expect(parseBaselineAction('{"action":"done"}')).toEqual({ action: 'done' });
  });

  it('executes B1 and B2 flat loops and recovers from transient WebGPU device loss', async () => {
    const task = FACTORY_BENCHMARK_TASKS[0];
    const project: FactoryProject = {
      id: 'proj:b1',
      title: 'Test B1',
      brief: task.brief,
      preset: 'quick',
      modelId: 'litert-gemma-4-e4b-it',
      computeMode: 'offline',
      status: 'running',
      currentPhase: 'coding',
      createdAt: 1,
      updatedAt: 1,
    };

    let callCount = 0;
    const recycleModel = vi.fn(async () => {});
    const llm = {
      ensureModelReady: vi.fn(async () => {}),
      flushConversation: vi.fn(async () => {}),
      recycleModel,
      complete: vi.fn(async () => {
        callCount += 1;
        if (callCount === 1) {
          throw new Error('WebGPU device lost');
        }
        if (callCount === 2) {
          return {
            id: 'c1',
            object: 'chat.completion' as const,
            created: 1,
            model: project.modelId,
            choices: [
              {
                index: 0,
                finish_reason: 'stop' as const,
                message: {
                  role: 'assistant' as const,
                  content: JSON.stringify({
                    action: 'write_file',
                    path: 'src/index.ts',
                    content: 'export function createStore() { return {}; }',
                  }),
                },
              },
            ],
            telemetry: {
              inputTokens: 2100,
              outputTokens: 80,
              prefillMs: 120,
              decodeMs: 240,
              prefillTokPerSec: 17500,
              decodeTokPerSec: 333,
            },
          };
        }
        return {
          id: 'c2',
          object: 'chat.completion' as const,
          created: 2,
          model: project.modelId,
          choices: [
            {
              index: 0,
              finish_reason: 'stop' as const,
              message: { role: 'assistant' as const, content: '{"action":"done"}' },
            },
          ],
          telemetry: {
            inputTokens: 2400,
            outputTokens: 20,
            prefillMs: 100,
            decodeMs: 60,
            prefillTokPerSec: 24000,
            decodeTokPerSec: 333,
          },
        };
      }),
    };

    const harness = {
      seedCapabilities: vi.fn(async () => ({ seeded: true, nodeCount: 24, edgeCount: 20 })),
      hydrateCapabilities: vi.fn(async () => ({ nodes: [], totalTokens: 0, prunedIds: [] })),
      indexFileAst: vi.fn(async () => ({ indexedFiles: 1, symbolCount: 1, edgeCount: 0, errors: [] })),
      searchAstHybrid: vi.fn(async () => []),
    } as any;

    const persistence = {
      upsertFile: vi.fn(async (f: any) => f),
      recordTurnMetric: vi.fn(async (m: any) => m),
    } as any;

    const outcome = await runFlatFifoBaselineArm({
      arm: 'B2',
      project,
      task,
      llm,
      harness,
      persistence,
      maxTurns: 5,
    });

    expect(outcome.webgpuRecoveries).toBe(1);
    expect(outcome.unrecoveredWebgpuCrashes).toBe(0);
    expect(recycleModel).toHaveBeenCalledTimes(1);
    expect(outcome.files.length).toBe(1);
    expect(harness.hydrateCapabilities).toHaveBeenCalled();
    expect(harness.indexFileAst).toHaveBeenCalled();
  });
});

describe('Phase 6: 4-Arm Acceptance Scorecard & Markdown Export', () => {
  function makeResult(
    arm: 'B1' | 'B2' | 'V3' | 'FULL',
    taskId: string,
    overrides: Partial<FactoryBenchmarkResultRecord>,
  ): FactoryBenchmarkResultRecord {
    return {
      id: `res:${arm}:${taskId}`,
      runId: 'bench:1',
      taskId,
      arm,
      modelId: 'litert-gemma-4-e4b-it',
      projectId: `proj:${arm}:${taskId}`,
      computeTier: 'tier2_sandbox',
      firstPassExitCode: 1,
      firstPassVerified: false,
      finalExitCode: 1,
      finalVerified: false,
      qaAttempts: 0,
      crossFileFixAttempted: false,
      crossFileFixSucceeded: false,
      turnCount: 8,
      totalInputTokens: 24000,
      totalOutputTokens: 4000,
      maxInputTokens: 4900,
      tokenBudgetViolations: 0,
      rlmCalls: 0,
      maxRlmDepth: 0,
      webgpuRecoveries: 0,
      unrecoveredWebgpuCrashes: 0,
      durationMs: 10_000,
      prefillMs: 3000,
      decodeMs: 7000,
      filesGenerated: 6,
      completedAt: 5000,
      ...overrides,
    };
  }

  it('passes all 4 Phase 6 acceptance gates when criteria are met and formats Markdown report', () => {
    const results: FactoryBenchmarkResultRecord[] = [
      // B1: 1/4 pass@1 (25%)
      makeResult('B1', 't1', { firstPassVerified: true, finalVerified: true, firstPassExitCode: 0, finalExitCode: 0 }),
      makeResult('B1', 't2', {}),
      makeResult('B1', 't3', {}),
      makeResult('B1', 't4', {}),
      // V3: 2/4 pass@1 (50%, 2.0x over B1), 10s avg, 50% cross-file fix
      makeResult('V3', 't1', { firstPassVerified: true, finalVerified: true, durationMs: 10_000 }),
      makeResult('V3', 't2', { firstPassVerified: true, finalVerified: true, durationMs: 10_000 }),
      makeResult('V3', 't3', { crossFileFixAttempted: true, crossFileFixSucceeded: true, finalVerified: true, durationMs: 10_000 }),
      makeResult('V3', 't4', { crossFileFixAttempted: true, crossFileFixSucceeded: false, durationMs: 10_000 }),
      // FULL: 3/4 pass@1 (75%, 3.0x over B1), 11.5s avg (+15% <= 25%), 100% cross-file fix
      makeResult('FULL', 't1', { firstPassVerified: true, finalVerified: true, durationMs: 11_500, rlmCalls: 1, maxRlmDepth: 1 }),
      makeResult('FULL', 't2', { firstPassVerified: true, finalVerified: true, durationMs: 11_500, rlmCalls: 1, maxRlmDepth: 1 }),
      makeResult('FULL', 't3', { firstPassVerified: true, finalVerified: true, durationMs: 11_500, rlmCalls: 2, maxRlmDepth: 1 }),
      makeResult('FULL', 't4', { crossFileFixAttempted: true, crossFileFixSucceeded: true, finalVerified: true, durationMs: 11_500, rlmCalls: 2, maxRlmDepth: 1 }),
    ];

    const summaries = computeArmSummaries(results, ['B1', 'B2', 'V3', 'FULL']);
    const acceptance = computeAcceptanceSummary(summaries);

    expect(acceptance.v3OrFullPass1RatioVsB1).toBe(3);
    expect(acceptance.meetsPass1RatioGate).toBe(true);
    expect(acceptance.fullVsV3LatencyOverheadRatio).toBe(0.15);
    expect(acceptance.meetsRlmLatencyGate).toBe(true);
    expect(acceptance.fullVsV3CrossFileFixDelta).toBe(0.5);
    expect(acceptance.meetsTokenBudgetGate).toBe(true);
    expect(acceptance.meetsZeroCrashGate).toBe(true);
    expect(acceptance.allGatesPassed).toBe(true);

    const run: FactoryBenchmarkRunRecord = {
      id: 'bench:1',
      title: 'Gemma 4 E4B Ablation',
      status: 'completed',
      config: {
        modelId: 'litert-gemma-4-e4b-it',
        arms: ['B1', 'B2', 'V3', 'FULL'],
        taskIds: ['t1', 't2', 't3', 't4'],
        computeMode: 'sandbox',
        enablePrefixCache: false,
        recycleEveryNTasks: 4,
        turnTimeoutMs: 120_000,
      },
      completedCells: 12,
      totalCells: 16,
      createdAt: 1000,
      updatedAt: 5000,
    };

    const md = formatBenchmarkReportMarkdown(buildBenchmarkReport(run, results));
    expect(md).toContain('Software Factory Phase 6 — 4-Arm Ablation Report');
    expect(md).toContain('3.00×');
    expect(md).toContain('15.0%');
    expect(md).toContain('| **FULL** |');
  });
});
