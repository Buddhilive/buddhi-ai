import { inject, Injectable, signal } from '@angular/core';
import { isWebGpuRecoverableError, LiteRtLmEngineService } from '../ai-engines/litert-lm-engine.service';
import { runFlatFifoBaselineArm } from './factory-baseline-runner';
import { FACTORY_BENCHMARK_TASKS, getBenchmarkTaskById } from './factory-benchmark-tasks';
import { FactoryComputeRouter } from './factory-compute-router';
import { FuzzyReplaceEngine } from './factory-guardrails';
import { FactoryHarnessService } from './factory-harness.service';
import {
  FACTORY_LLM_ADAPTER,
  FactoryOrchestratorService,
  type FactoryLlmAdapter,
} from './factory-orchestrator.service';
import { FactoryPersistenceService } from './factory-persistence.service';
import {
  FACTORY_MAX_ACTIVE_INPUT_TOKENS,
  FACTORY_MAX_CONTEXT_WINDOW,
  FACTORY_MAX_QA_RETRIES,
  inferLanguageFromPath,
  parseQaActionResponse,
} from './factory-protocol';
import type {
  FactoryAblationArm,
  FactoryBenchmarkAcceptanceSummary,
  FactoryBenchmarkArmSummary,
  FactoryBenchmarkReport,
  FactoryBenchmarkResultRecord,
  FactoryBenchmarkRunConfig,
  FactoryBenchmarkRunRecord,
  FactoryBenchmarkTask,
  FactoryFileRecord,
  FactoryProject,
} from './factory.types';

export const ALL_ABLATION_ARMS: readonly FactoryAblationArm[] = ['B1', 'B2', 'V3', 'FULL'];

function makeBenchId(prefix: string): string {
  return `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
}

function isAbortError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}

/**
 * Pure aggregation of per-arm metrics from raw benchmark results.
 */
export function computeArmSummaries(
  results: readonly FactoryBenchmarkResultRecord[],
  arms: readonly FactoryAblationArm[] = ALL_ABLATION_ARMS,
): readonly FactoryBenchmarkArmSummary[] {
  return arms.map((arm) => {
    const rows = results.filter((r) => r.arm === arm);
    const totalTasks = rows.length;
    const firstPassCount = rows.filter((r) => r.firstPassVerified).length;
    const finalPassCount = rows.filter((r) => r.finalVerified).length;
    const crossFileFixAttempts = rows.filter((r) => r.crossFileFixAttempted).length;
    const crossFileFixSuccesses = rows.filter((r) => r.crossFileFixSucceeded).length;
    const totalDuration = rows.reduce((acc, r) => acc + r.durationMs, 0);
    const maxInputTokens = rows.reduce((max, r) => Math.max(max, r.maxInputTokens), 0);
    const tokenBudgetViolations = rows.reduce((acc, r) => acc + r.tokenBudgetViolations, 0);
    const totalRlmCalls = rows.reduce((acc, r) => acc + r.rlmCalls, 0);
    const maxRlmDepth = rows.reduce((max, r) => Math.max(max, r.maxRlmDepth), 0);
    const webgpuRecoveries = rows.reduce((acc, r) => acc + r.webgpuRecoveries, 0);
    const unrecoveredWebgpuCrashes = rows.reduce((acc, r) => acc + r.unrecoveredWebgpuCrashes, 0);

    return {
      arm,
      totalTasks,
      firstPassCount,
      firstPassRate: totalTasks > 0 ? firstPassCount / totalTasks : 0,
      finalPassCount,
      finalPassRate: totalTasks > 0 ? finalPassCount / totalTasks : 0,
      crossFileFixAttempts,
      crossFileFixSuccesses,
      crossFileFixRate: crossFileFixAttempts > 0 ? crossFileFixSuccesses / crossFileFixAttempts : 0,
      avgDurationMs: totalTasks > 0 ? Math.round(totalDuration / totalTasks) : 0,
      maxInputTokens,
      tokenBudgetViolations,
      totalRlmCalls,
      maxRlmDepth,
      webgpuRecoveries,
      unrecoveredWebgpuCrashes,
    };
  });
}

/**
 * Evaluates the Phase 6 release acceptance criteria across the 4 ablation arms:
 * 1. V3 / FULL achieve >= 2x pass@1 over B1 (with real exitCode === 0 verification)
 * 2. FULL improves cross-file fix rate over V3 with <= 25% latency overhead
 * 3. 100% of V3 / FULL turns enforce activeInputTokens <= 5600
 * 4. Zero unrecovered WebGPU device-loss crashes
 */
export function computeAcceptanceSummary(
  summaries: readonly FactoryBenchmarkArmSummary[],
): FactoryBenchmarkAcceptanceSummary {
  const byArm = new Map(summaries.map((s) => [s.arm, s]));
  const b1 = byArm.get('B1');
  const v3 = byArm.get('V3');
  const full = byArm.get('FULL');

  const bestFactoryPass1 = Math.max(v3?.firstPassRate ?? 0, full?.firstPassRate ?? 0);
  let v3OrFullPass1RatioVsB1: number | null = null;
  let meetsPass1RatioGate = false;

  if (b1 && b1.totalTasks > 0 && ((v3 && v3.totalTasks > 0) || (full && full.totalTasks > 0))) {
    if (b1.firstPassRate > 0) {
      v3OrFullPass1RatioVsB1 = Number((bestFactoryPass1 / b1.firstPassRate).toFixed(2));
      meetsPass1RatioGate = v3OrFullPass1RatioVsB1 >= 2.0;
    } else if (bestFactoryPass1 > 0) {
      v3OrFullPass1RatioVsB1 = Infinity;
      meetsPass1RatioGate = true;
    } else {
      v3OrFullPass1RatioVsB1 = 0;
      meetsPass1RatioGate = false;
    }
  }

  let fullVsV3CrossFileFixDelta: number | null = null;
  let fullVsV3LatencyOverheadRatio: number | null = null;
  let meetsRlmLatencyGate = false;

  if (v3 && v3.totalTasks > 0 && full && full.totalTasks > 0) {
    fullVsV3CrossFileFixDelta = Number((full.crossFileFixRate - v3.crossFileFixRate).toFixed(3));
    if (v3.avgDurationMs > 0) {
      fullVsV3LatencyOverheadRatio = Number(
        ((full.avgDurationMs - v3.avgDurationMs) / v3.avgDurationMs).toFixed(3),
      );
      meetsRlmLatencyGate = fullVsV3LatencyOverheadRatio <= 0.25;
    } else {
      fullVsV3LatencyOverheadRatio = 0;
      meetsRlmLatencyGate = true;
    }
  }

  const factoryArms = [v3, full].filter((s): s is FactoryBenchmarkArmSummary => !!s && s.totalTasks > 0);
  const meetsTokenBudgetGate =
    factoryArms.length > 0 &&
    factoryArms.every(
      (s) => s.tokenBudgetViolations === 0 && s.maxInputTokens <= FACTORY_MAX_ACTIVE_INPUT_TOKENS,
    );

  const totalUnrecoveredCrashes = summaries.reduce((acc, s) => acc + s.unrecoveredWebgpuCrashes, 0);
  const meetsZeroCrashGate = summaries.some((s) => s.totalTasks > 0) && totalUnrecoveredCrashes === 0;

  return {
    v3OrFullPass1RatioVsB1,
    meetsPass1RatioGate,
    fullVsV3CrossFileFixDelta,
    fullVsV3LatencyOverheadRatio,
    meetsRlmLatencyGate,
    meetsTokenBudgetGate,
    meetsZeroCrashGate,
    allGatesPassed:
      meetsPass1RatioGate && meetsRlmLatencyGate && meetsTokenBudgetGate && meetsZeroCrashGate,
  };
}

export function buildBenchmarkReport(
  run: FactoryBenchmarkRunRecord,
  results: readonly FactoryBenchmarkResultRecord[],
): FactoryBenchmarkReport {
  const armSummaries = computeArmSummaries(results, run.config.arms);
  const acceptance = computeAcceptanceSummary(armSummaries);
  return {
    generatedAt: Date.now(),
    run,
    armSummaries,
    acceptance,
    results,
  };
}

export function formatBenchmarkReportMarkdown(report: FactoryBenchmarkReport): string {
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  const ratioText =
    report.acceptance.v3OrFullPass1RatioVsB1 === null
      ? 'N/A'
      : report.acceptance.v3OrFullPass1RatioVsB1 === Infinity
        ? '∞ (B1=0%)'
        : `${report.acceptance.v3OrFullPass1RatioVsB1.toFixed(2)}×`;
  const overheadText =
    report.acceptance.fullVsV3LatencyOverheadRatio === null
      ? 'N/A'
      : `${(report.acceptance.fullVsV3LatencyOverheadRatio * 100).toFixed(1)}%`;

  const lines: string[] = [
    `# Software Factory Phase 6 — 4-Arm Ablation Report`,
    ``,
    `- **Run**: ${report.run.title} (\`${report.run.id}\`)`,
    `- **Model**: \`${report.run.config.modelId}\``,
    `- **Compute Mode**: \`${report.run.config.computeMode}\``,
    `- **Progress**: ${report.run.completedCells}/${report.run.totalCells} cells (${report.run.status})`,
    `- **Generated**: ${new Date(report.generatedAt).toISOString()}`,
    ``,
    `## Release Acceptance Gates`,
    ``,
    `| Gate | Observed | Status |`,
    `| :--- | :--- | :--- |`,
    `| V3/FULL pass@1 ≥ 2× vs B1 | ${ratioText} | ${report.acceptance.meetsPass1RatioGate ? 'PASS' : 'FAIL'} |`,
    `| FULL vs V3 RLM Latency Overhead ≤ 25% | ${overheadText} | ${report.acceptance.meetsRlmLatencyGate ? 'PASS' : 'FAIL'} |`,
    `| 100% V3/FULL Turns ≤ 5,600 Input Tokens | ${report.acceptance.meetsTokenBudgetGate ? '0 violations' : 'Violation detected'} | ${report.acceptance.meetsTokenBudgetGate ? 'PASS' : 'FAIL'} |`,
    `| Zero Unrecovered WebGPU Crashes | ${report.acceptance.meetsZeroCrashGate ? '0 crashes' : 'Crash detected'} | ${report.acceptance.meetsZeroCrashGate ? 'PASS' : 'FAIL'} |`,
    ``,
    `## 4-Arm Comparison Summary`,
    ``,
    `| Arm | Tasks | pass@1 | Post-QA Pass | Cross-File Fix | Avg Latency | Max In Tokens | Violations | RLM Calls | GPU Recoveries |`,
    `| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`,
  ];

  for (const s of report.armSummaries) {
    lines.push(
      `| **${s.arm}** | ${s.totalTasks} | ${pct(s.firstPassRate)} (${s.firstPassCount}/${s.totalTasks}) | ${pct(s.finalPassRate)} | ${pct(s.crossFileFixRate)} | ${s.avgDurationMs} ms | ${s.maxInputTokens} | ${s.tokenBudgetViolations} | ${s.totalRlmCalls} | ${s.webgpuRecoveries} |`,
    );
  }

  return lines.join('\n') + '\n';
}

export function triggerBenchmarkTextDownload(
  content: string,
  filename: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Orchestrates Phase 6 4-arm ablation benchmark sweeps with durable PGlite checkpoints,
 * deterministic oracle verification, WebGPU crash recovery, and inter-task engine recycling.
 */
@Injectable({ providedIn: 'root' })
export class FactoryBenchmarkRunnerService {
  private readonly persistence = inject(FactoryPersistenceService);
  private readonly harness = inject(FactoryHarnessService);
  private readonly computeRouter = inject(FactoryComputeRouter);
  private readonly orchestrator = inject(FactoryOrchestratorService);
  private readonly liteRt = inject(LiteRtLmEngineService);
  private readonly customLlm = inject(FACTORY_LLM_ADAPTER, { optional: true });

  readonly isRunning = signal<boolean>(false);
  readonly activeRun = signal<FactoryBenchmarkRunRecord | null>(null);
  readonly currentTaskId = signal<string | null>(null);
  readonly currentArm = signal<FactoryAblationArm | null>(null);
  readonly statusMessage = signal<string>('Idle');
  readonly results = signal<readonly FactoryBenchmarkResultRecord[]>([]);
  readonly savedRuns = signal<readonly FactoryBenchmarkRunRecord[]>([]);

  private abortController: AbortController | null = null;
  private readonly fuzzyReplace = new FuzzyReplaceEngine();

  private readonly defaultLlmAdapter: FactoryLlmAdapter = {
    ensureModelReady: async (modelId, signal) => {
      if (this.liteRt.activeModelId() === modelId && this.liteRt.status() === 'ready') return;
      await this.liteRt.initialize(modelId, signal, {
        maxNumTokens: FACTORY_MAX_CONTEXT_WINDOW,
        textOnly: true,
      });
    },
    complete: async (request, options) =>
      this.liteRt.chat.completionStream(request, {
        signal: options?.signal,
        onChunk: (chunk) => {
          if (chunk.delta.content) {
            options?.onChunk?.(chunk.delta.content);
          }
        },
      }),
    flushConversation: async (signal) => {
      await this.liteRt.flushConversation(signal);
    },
    recycleModel: async (modelId, signal) => {
      await this.liteRt.recycleEngine(modelId, signal, {
        maxNumTokens: FACTORY_MAX_CONTEXT_WINDOW,
        textOnly: true,
      });
    },
  };

  private get llm(): FactoryLlmAdapter {
    return this.customLlm ?? this.defaultLlmAdapter;
  }

  async refreshSavedRuns(): Promise<readonly FactoryBenchmarkRunRecord[]> {
    const runs = await this.persistence.listBenchmarkRuns(25);
    this.savedRuns.set(runs);
    return runs;
  }

  async loadRun(runId: string): Promise<FactoryBenchmarkReport | null> {
    const run = await this.persistence.getBenchmarkRun(runId);
    if (!run) return null;
    const rows = await this.persistence.listBenchmarkResults(runId);
    this.activeRun.set(run);
    this.results.set(rows);
    return buildBenchmarkReport(run, rows);
  }

  async deleteRun(runId: string): Promise<boolean> {
    const deleted = await this.persistence.deleteBenchmarkRun(runId);
    if (this.activeRun()?.id === runId) {
      this.activeRun.set(null);
      this.results.set([]);
    }
    await this.refreshSavedRuns();
    return deleted;
  }

  pause(): void {
    if (this.abortController && !this.abortController.signal.aborted) {
      this.abortController.abort(new DOMException('Benchmark paused by user.', 'AbortError'));
      this.orchestrator.pause();
    }
  }

  async startNewRun(
    title: string,
    config: FactoryBenchmarkRunConfig,
  ): Promise<FactoryBenchmarkReport> {
    const now = Date.now();
    const run: FactoryBenchmarkRunRecord = {
      id: makeBenchId('bench'),
      title: title.trim() || `Ablation Sweep (${config.modelId})`,
      status: 'running',
      config,
      completedCells: 0,
      totalCells: config.taskIds.length * config.arms.length,
      createdAt: now,
      updatedAt: now,
    };
    await this.persistence.upsertBenchmarkRun(run);
    await this.refreshSavedRuns();
    return this.executeSweep(run, []);
  }

  async resumeRun(runId: string): Promise<FactoryBenchmarkReport> {
    const run = await this.persistence.getBenchmarkRun(runId);
    if (!run) {
      throw new Error(`Benchmark run "${runId}" was not found.`);
    }
    const existingResults = await this.persistence.listBenchmarkResults(runId);
    return this.executeSweep(run, existingResults);
  }

  private async executeSweep(
    initialRun: FactoryBenchmarkRunRecord,
    initialResults: readonly FactoryBenchmarkResultRecord[],
  ): Promise<FactoryBenchmarkReport> {
    if (this.isRunning()) {
      throw new Error('A benchmark sweep is already running.');
    }

    const controller = new AbortController();
    this.abortController = controller;
    this.isRunning.set(true);

    let run: FactoryBenchmarkRunRecord = {
      ...initialRun,
      status: 'running',
      lastError: undefined,
      updatedAt: Date.now(),
    };
    this.activeRun.set(run);
    await this.persistence.upsertBenchmarkRun(run);

    const collected: FactoryBenchmarkResultRecord[] = [...initialResults];
    this.results.set(collected);
    const completedKeys = new Set(collected.map((r) => `${r.taskId}::${r.arm}`));
    let cellsExecutedSinceRecycle = 0;

    try {
      for (const taskId of run.config.taskIds) {
        const task = getBenchmarkTaskById(taskId);
        if (!task) continue;

        for (const arm of run.config.arms) {
          const cellKey = `${task.id}::${arm}`;
          if (completedKeys.has(cellKey)) {
            continue;
          }
          if (controller.signal.aborted) {
            throw new DOMException('Benchmark paused by user.', 'AbortError');
          }

          this.currentTaskId.set(task.id);
          this.currentArm.set(arm);
          this.statusMessage.set(`Running ${task.title} [${arm}]…`);

          const cellResult = await this.executeSingleCell(run, task, arm, controller.signal);
          await this.persistence.upsertBenchmarkResult(cellResult);
          collected.push(cellResult);
          completedKeys.add(cellKey);
          this.results.set([...collected]);

          run = {
            ...run,
            completedCells: collected.length,
            updatedAt: Date.now(),
          };
          this.activeRun.set(run);
          await this.persistence.upsertBenchmarkRun(run);

          // Flush KV cache between cells, and recycle WebGPU worker on configured cadence
          await this.llm.flushConversation(controller.signal).catch(() => undefined);
          cellsExecutedSinceRecycle += 1;
          if (
            run.config.recycleEveryNTasks > 0 &&
            cellsExecutedSinceRecycle >= run.config.recycleEveryNTasks
          ) {
            cellsExecutedSinceRecycle = 0;
            this.statusMessage.set(`Recycling WebGPU engine after ${run.config.recycleEveryNTasks} cell(s)…`);
            if (this.llm.recycleModel) {
              await this.llm.recycleModel(run.config.modelId, controller.signal).catch(() => undefined);
            }
          }
        }
      }

      run = {
        ...run,
        status: 'completed',
        completedCells: collected.length,
        updatedAt: Date.now(),
      };
      this.activeRun.set(run);
      this.statusMessage.set(`Completed ${collected.length}/${run.totalCells} cells.`);
      await this.persistence.upsertBenchmarkRun(run);
      await this.refreshSavedRuns();
      return buildBenchmarkReport(run, collected);
    } catch (err) {
      const paused = isAbortError(err) || controller.signal.aborted;
      const errMessage = err instanceof Error ? err.message : String(err);
      run = {
        ...run,
        status: paused ? 'paused' : 'error',
        lastError: paused ? undefined : errMessage,
        completedCells: collected.length,
        updatedAt: Date.now(),
      };
      this.activeRun.set(run);
      this.statusMessage.set(paused ? 'Paused (checkpoint saved).' : `Error: ${errMessage}`);
      await this.persistence.upsertBenchmarkRun(run);
      await this.refreshSavedRuns();
      return buildBenchmarkReport(run, collected);
    } finally {
      this.isRunning.set(false);
      this.currentTaskId.set(null);
      this.currentArm.set(null);
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }
  }

  private async executeSingleCell(
    run: FactoryBenchmarkRunRecord,
    task: FactoryBenchmarkTask,
    arm: FactoryAblationArm,
    signal: AbortSignal,
  ): Promise<FactoryBenchmarkResultRecord> {
    const startedAt = Date.now();
    const projectId = makeBenchId(`benchproj-${arm.toLowerCase()}`);
    const project: FactoryProject = {
      id: projectId,
      title: `[${arm}] ${task.title}`,
      brief: task.brief,
      preset: task.preset,
      modelId: run.config.modelId,
      computeMode: run.config.computeMode,
      status: 'idle',
      currentPhase: 'idle',
      createdAt: startedAt,
      updatedAt: startedAt,
    };
    await this.persistence.upsertProject(project);

    let webgpuRecoveries = 0;
    let unrecoveredWebgpuCrashes = 0;
    let cellError: string | undefined;

    try {
      if (arm === 'B1' || arm === 'B2') {
        const baseOutcome = await runFlatFifoBaselineArm({
          arm,
          project,
          task,
          llm: this.llm,
          harness: this.harness,
          persistence: this.persistence,
          signal,
          turnTimeoutMs: run.config.turnTimeoutMs,
          maxWebGpuRecoveries: 2,
          onProgress: ({ turn, maxTurns, filesWritten, streamedChars }) => {
            this.statusMessage.set(
              `[${arm}] ${task.title} · Turn ${turn}/${maxTurns} · ${filesWritten} file(s) · ${streamedChars} chars`,
            );
          },
        });
        webgpuRecoveries += baseOutcome.webgpuRecoveries;
        unrecoveredWebgpuCrashes += baseOutcome.unrecoveredWebgpuCrashes;
      } else {
        const sub = this.orchestrator.events$.subscribe((ev) => {
          if (ev.projectId === projectId) {
            this.statusMessage.set(`[${arm}] ${task.title} · ${ev.phase}: ${ev.message}`);
          }
        });
        try {
          await this.orchestrator.startProject(projectId, {
            autoApprovePlanGate: true,
            rlmEnabled: arm === 'FULL',
            enablePrefixCache: run.config.enablePrefixCache,
            turnTimeoutMs: run.config.turnTimeoutMs,
            maxWebGpuRecoveries: 2,
            signal,
            onWebGpuRecovery: () => {
              webgpuRecoveries += 1;
            },
          });
        } finally {
          sub.unsubscribe();
        }
      }
    } catch (err) {
      if (isAbortError(err) || signal.aborted) {
        throw err;
      }
      if (isWebGpuRecoverableError(err)) {
        unrecoveredWebgpuCrashes += 1;
      }
      cellError = err instanceof Error ? err.message : String(err);
    }

    // Evaluate generated project against deterministic bundled oracle tests
    this.statusMessage.set(`[${arm}] ${task.title} · Running deterministic oracle tests…`);
    const generatedFiles = await this.persistence.listFiles(projectId);
    const oracleCheck = await this.evaluateWithOracleAndBoundedQa({
      project,
      task,
      arm,
      initialFiles: generatedFiles,
      signal,
    });

    const metrics = await this.persistence.listTurnMetrics(projectId, 200);
    const turnCount = metrics.length;
    const totalInputTokens = metrics.reduce((acc, m) => acc + m.inputTokens, 0);
    const totalOutputTokens = metrics.reduce((acc, m) => acc + m.outputTokens, 0);
    const maxInputTokens = metrics.reduce((max, m) => Math.max(max, m.inputTokens), 0);
    const tokenBudgetViolations = metrics.filter(
      (m) => m.inputTokens > FACTORY_MAX_ACTIVE_INPUT_TOKENS,
    ).length;
    const rlmCalls = metrics.filter((m) => m.rlmDepth > 0).length;
    const maxRlmDepth = metrics.reduce((max, m) => Math.max(max, m.rlmDepth), 0);
    const prefillMs = metrics.reduce((acc, m) => acc + m.prefillMs, 0);
    const decodeMs = metrics.reduce((acc, m) => acc + m.decodeMs, 0);

    return {
      id: makeBenchId('res'),
      runId: run.id,
      taskId: task.id,
      arm,
      modelId: run.config.modelId,
      projectId,
      computeTier: oracleCheck.computeTier,
      firstPassExitCode: oracleCheck.firstPassExitCode,
      firstPassVerified: oracleCheck.firstPassVerified,
      finalExitCode: oracleCheck.finalExitCode,
      finalVerified: oracleCheck.finalVerified,
      qaAttempts: oracleCheck.qaAttempts,
      crossFileFixAttempted: oracleCheck.crossFileFixAttempted,
      crossFileFixSucceeded: oracleCheck.crossFileFixSucceeded,
      turnCount,
      totalInputTokens,
      totalOutputTokens,
      maxInputTokens,
      tokenBudgetViolations,
      rlmCalls,
      maxRlmDepth,
      webgpuRecoveries,
      unrecoveredWebgpuCrashes,
      durationMs: Math.max(1, Date.now() - startedAt),
      prefillMs,
      decodeMs,
      filesGenerated: generatedFiles.length,
      oracleStdout: oracleCheck.stdout,
      oracleStderr: oracleCheck.stderr,
      error: cellError,
      completedAt: Date.now(),
    };
  }

  /**
   * Syncs the task's deterministic oracle test files alongside generated project files
   * and executes `task.oracleCommand`. Records first-pass (`pass@1`) and runs up to 3
   * bounded QA fix turns if the oracle fails, tracking cross-file fix outcomes.
   */
  private async evaluateWithOracleAndBoundedQa(params: {
    readonly project: FactoryProject;
    readonly task: FactoryBenchmarkTask;
    readonly arm: FactoryAblationArm;
    readonly initialFiles: readonly FactoryFileRecord[];
    readonly signal: AbortSignal;
  }): Promise<{
    readonly computeTier: FactoryBenchmarkResultRecord['computeTier'];
    readonly firstPassExitCode: number | null;
    readonly firstPassVerified: boolean;
    readonly finalExitCode: number | null;
    readonly finalVerified: boolean;
    readonly qaAttempts: number;
    readonly crossFileFixAttempted: boolean;
    readonly crossFileFixSucceeded: boolean;
    readonly stdout: string;
    readonly stderr: string;
  }> {
    const { project, task, signal } = params;
    const workingFiles = [...params.initialFiles];

    const buildMergedFiles = (): FactoryFileRecord[] => {
      const oracleRecords: FactoryFileRecord[] = task.oracleFiles.map((of) => ({
        id: `oracle:${project.id}:${of.path}`,
        projectId: project.id,
        path: of.path,
        language: of.language,
        content: of.content,
        astStatus: 'valid',
        verified: false,
        updatedAt: Date.now(),
      }));
      return [...workingFiles, ...oracleRecords];
    };

    const firstRun = await this.computeRouter.verifyProject({
      projectId: project.id,
      computeMode: project.computeMode,
      files: buildMergedFiles(),
      command: task.oracleCommand,
      signal,
    });

    const firstPassVerified = firstRun.verified && firstRun.exitCode === 0;
    if (firstPassVerified || workingFiles.length === 0) {
      return {
        computeTier: firstRun.tier,
        firstPassExitCode: firstRun.exitCode,
        firstPassVerified,
        finalExitCode: firstRun.exitCode,
        finalVerified: firstPassVerified,
        qaAttempts: 0,
        crossFileFixAttempted: false,
        crossFileFixSucceeded: false,
        stdout: firstRun.stdout,
        stderr: firstRun.stderr,
      };
    }

    // Bounded QA fix loop (<= 3 retries) against oracle failure to measure post-QA & cross-file fix rate
    let lastRun = firstRun;
    let qaAttempts = 0;
    const touchedPaths = new Set<string>();
    const looksCrossFileError = (stderr: string) =>
      /cannot find module|does not provide an export|import|export|is not a function|importerror|modulenotfounderror/i.test(
        stderr,
      );
    let crossFileFixAttempted = looksCrossFileError(firstRun.stderr + '\n' + firstRun.stdout);

    for (let attempt = 1; attempt <= FACTORY_MAX_QA_RETRIES; attempt++) {
      if (signal.aborted) break;
      qaAttempts = attempt;

      const digest = await this.harness
        .digestLog({
          stdout: lastRun.stdout,
          stderr: lastRun.stderr,
          max_tokens: 400,
        })
        .catch(() => null);

      const errorSummary = digest?.digest || (lastRun.stderr || lastRun.stdout).slice(0, 1200);
      const fileList = workingFiles.map((f) => `- ${f.path}`).join('\n');

      let fixRaw = '';
      try {
        const res = await this.llm.complete(
          {
            model: project.modelId,
            rawMode: true,
            temperature: 0.2,
            messages: [
              {
                role: 'user',
                content: [
                  `Oracle test failed for "${task.title}" (attempt ${attempt}/${FACTORY_MAX_QA_RETRIES}).`,
                  `Files:\n${fileList}`,
                  `Error digest:\n${errorSummary}`,
                  `Return JSON: {"action":"write_file","path":"...","content":"..."} or {"action":"patch_file","path":"...","search":"...","replace":"..."}.`,
                ].join('\n\n'),
              },
            ],
          },
          { signal },
        );
        fixRaw = res.choices[0]?.message?.content ?? '';
      } catch (err) {
        if (isAbortError(err) || signal.aborted) throw err;
        break;
      }

      const parsed = parseQaActionResponse(fixRaw);
      if (!parsed.ok) continue;

      const action = parsed.value;
      if (action.action === 'inspect_ast' || action.action === 'load_skill') continue;

      const idx = workingFiles.findIndex((f) => f.path === action.path);
      if (action.action === 'patch_file' && idx >= 0) {
        const patched = this.fuzzyReplace.replace(
          workingFiles[idx].content,
          action.search,
          action.replace,
        );
        if (patched.ok) {
          const updated: FactoryFileRecord = {
            ...workingFiles[idx],
            content: patched.content,
            updatedAt: Date.now(),
          };
          workingFiles[idx] = updated;
          await this.persistence.upsertFile(updated);
          touchedPaths.add(updated.path);
        }
      } else if (action.action === 'write_file') {
        const updated: FactoryFileRecord = {
          id: `file:${project.id}:${action.path}`,
          projectId: project.id,
          path: action.path,
          language: inferLanguageFromPath(action.path),
          content: action.content,
          astStatus: 'pending',
          verified: false,
          updatedAt: Date.now(),
        };
        if (idx >= 0) {
          workingFiles[idx] = updated;
        } else {
          workingFiles.push(updated);
        }
        await this.persistence.upsertFile(updated);
        touchedPaths.add(updated.path);
      }

      if (touchedPaths.size >= 2) {
        crossFileFixAttempted = true;
      }

      lastRun = await this.computeRouter.verifyProject({
        projectId: project.id,
        computeMode: project.computeMode,
        files: buildMergedFiles(),
        command: task.oracleCommand,
        signal,
      });

      if (lastRun.verified && lastRun.exitCode === 0) {
        break;
      }
    }

    const finalVerified = lastRun.verified && lastRun.exitCode === 0;
    return {
      computeTier: lastRun.tier,
      firstPassExitCode: firstRun.exitCode,
      firstPassVerified,
      finalExitCode: lastRun.exitCode,
      finalVerified,
      qaAttempts,
      crossFileFixAttempted,
      crossFileFixSucceeded: crossFileFixAttempted && finalVerified,
      stdout: lastRun.stdout,
      stderr: lastRun.stderr,
    };
  }
}

export { FACTORY_BENCHMARK_TASKS };
