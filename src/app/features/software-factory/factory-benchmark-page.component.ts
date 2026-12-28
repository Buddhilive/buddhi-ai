import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideArrowLeft,
  LucideCheckCircle2,
  LucideDownload,
  LucideFlaskConical,
  LucidePause,
  LucidePlay,
  LucideRotateCcw,
  LucideShieldAlert,
  LucideTrash2,
} from '@lucide/angular';
import { LkBadge, type BadgeVariant } from '../../components/ui/badge';
import { LkButton } from '../../components/ui/button';
import {
  LkCard,
  LkCardContent,
  LkCardDescription,
  LkCardHeader,
  LkCardTitle,
} from '../../components/ui/card';
import { LkIcon } from '../../components/ui/icon/icon';
import { LkInput } from '../../components/ui/input';
import {
  ALL_ABLATION_ARMS,
  buildBenchmarkReport,
  computeAcceptanceSummary,
  computeArmSummaries,
  FACTORY_BENCHMARK_TASKS,
  FactoryBenchmarkRunnerService,
  formatBenchmarkReportMarkdown,
  triggerBenchmarkTextDownload,
} from '../../services/software-factory/factory-benchmark-runner.service';
import {
  FACTORY_DEFAULT_MODEL_ID,
  FACTORY_E2B_MODEL_ID,
  type FactoryAblationArm,
  type FactoryBenchmarkRunConfig,
  type FactoryBenchmarkRunStatus,
  type FactoryComputeMode,
} from '../../services/software-factory/factory.types';
import { LkToastService } from '../../services/toast.service';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';
import type { CanDeactivateFactoryWorkspace } from './factory-active-run.guard';

@Component({
  selector: 'app-factory-benchmark-page',
  imports: [
    RouterLink,
    ChatHeaderComponent,
    LkBadge,
    LkButton,
    LkCard,
    LkCardHeader,
    LkCardTitle,
    LkCardDescription,
    LkCardContent,
    LkIcon,
    LkInput,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header threadTitle="Software Factory · Phase 6 Benchmarks" />

    <div class="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div class="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <!-- Header -->
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="space-y-1">
            <div class="flex items-center gap-2">
              <a lkButton variant="ghost" size="sm" routerLink="/app/factory" class="gap-1.5 px-2">
                <lk-icon [icon]="BackIcon" size="sm" />
                <span>Projects</span>
              </a>
            </div>
            <h1 class="flex items-center gap-2.5 text-2xl font-semibold tracking-tight">
              <lk-icon [icon]="FlaskIcon" size="lg" class="text-primary" />
              <span>Phase 6: 4-Arm Ablation &amp; Release Hardening</span>
            </h1>
            <p class="text-sm text-muted-foreground">
              Empirically benchmark Gemma 4 E4B / E2B across 16 multi-file tasks (10 Tier A + 6 Tier
              B) with deterministic zero-install oracles and durable PGlite checkpoints.
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            @if (runner.isRunning()) {
              <button lkButton variant="destructive" class="gap-2" (click)="runner.pause()">
                <lk-icon [icon]="PauseIcon" size="sm" />
                <span>Pause Sweep</span>
              </button>
            } @else {
              <button
                lkButton
                class="gap-2"
                [disabled]="selectedArms().length === 0 || selectedTaskIds().length === 0"
                (click)="startSweep()"
              >
                <lk-icon [icon]="PlayIcon" size="sm" />
                <span>Start Ablation Sweep ({{ totalPlannedCells() }} cells)</span>
              </button>
            }
            @if (runner.activeRun() && runner.results().length > 0) {
              <button lkButton variant="outline" class="gap-1.5" (click)="exportJson()">
                <lk-icon [icon]="DownloadIcon" size="sm" />
                <span>JSON</span>
              </button>
              <button lkButton variant="outline" class="gap-1.5" (click)="exportMarkdown()">
                <lk-icon [icon]="DownloadIcon" size="sm" />
                <span>Markdown</span>
              </button>
            }
          </div>
        </div>

        <!-- Configuration Card -->
        <lk-card>
          <lk-card-header>
            <lk-card-title>Ablation Matrix Configuration</lk-card-title>
            <lk-card-description>
              Select model, ablation arms, task tier, and WebGPU recycle cadence for 30-minute
              stability.
            </lk-card-description>
          </lk-card-header>
          <lk-card-content class="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <label class="flex flex-col gap-1.5 text-sm">
              <span class="font-medium">Run Title</span>
              <input
                lkInput
                type="text"
                [value]="runTitle()"
                [disabled]="runner.isRunning()"
                (input)="runTitle.set($any($event.target).value)"
                placeholder="Gemma 4 E4B 4-Arm Ablation"
              />
            </label>

            <label class="flex flex-col gap-1.5 text-sm">
              <span class="font-medium">Target Model (8K Context)</span>
              <select
                class="h-9 rounded-md border border-input bg-background px-3 text-sm"
                [value]="modelId()"
                [disabled]="runner.isRunning()"
                (change)="modelId.set($any($event.target).value)"
              >
                <option [value]="e4bModelId">Gemma 4 E4B ({{ e4bModelId }})</option>
                <option [value]="e2bModelId">Gemma 4 E2B ({{ e2bModelId }})</option>
              </select>
            </label>

            <label class="flex flex-col gap-1.5 text-sm">
              <span class="font-medium">Verification Compute Mode</span>
              <select
                class="h-9 rounded-md border border-input bg-background px-3 text-sm"
                [value]="computeMode()"
                [disabled]="runner.isRunning()"
                (change)="computeMode.set($any($event.target).value)"
              >
                <option value="sandbox">OpenSandbox Required (Strict Acceptance)</option>
                <option value="auto">Auto (Sandbox w/ Offline Fallback)</option>
                <option value="offline">Offline Tier 1 Only (Dry-Run)</option>
              </select>
            </label>

            <label class="flex flex-col gap-1.5 text-sm">
              <span class="font-medium">Recycle WebGPU Worker Every N Cells</span>
              <input
                lkInput
                type="number"
                min="0"
                max="32"
                [value]="recycleEveryNTasks()"
                [disabled]="runner.isRunning()"
                (input)="recycleEveryNTasks.set(toNonNegativeInt($any($event.target).value))"
              />
            </label>

            <!-- Arms -->
            <div class="flex flex-col gap-2 md:col-span-2">
              <span class="text-sm font-medium">Ablation Arms</span>
              <div class="flex flex-wrap gap-2">
                @for (arm of allArms; track arm) {
                  <button
                    type="button"
                    lkButton
                    size="sm"
                    [variant]="isArmSelected(arm) ? 'default' : 'outline'"
                    [disabled]="runner.isRunning()"
                    (click)="toggleArm(arm)"
                  >
                    {{ arm }}
                  </button>
                }
              </div>
              <p class="text-xs text-muted-foreground">
                B1: Static 8K + FIFO + eager tools · B2: +1-hop Capabilities &amp; AST · V3: +SOP
                DAG &amp; flush (depth=0) · FULL: +Depth-1 RLM
              </p>
            </div>

            <!-- Task Tier Filter -->
            <div class="flex flex-col gap-2 md:col-span-2">
              <span class="text-sm font-medium">
                Benchmark Tasks ({{ selectedTaskIds().length }}/{{ allTasks.length }} selected)
              </span>
              <div class="flex flex-wrap gap-2">
                <button
                  type="button"
                  lkButton
                  size="sm"
                  [variant]="tierPreset() === 'all' ? 'default' : 'outline'"
                  [disabled]="runner.isRunning()"
                  (click)="selectTierPreset('all')"
                >
                  All 16 Tasks
                </button>
                <button
                  type="button"
                  lkButton
                  size="sm"
                  [variant]="tierPreset() === 'tier_a' ? 'default' : 'outline'"
                  [disabled]="runner.isRunning()"
                  (click)="selectTierPreset('tier_a')"
                >
                  Tier A (10 · 5–8 files)
                </button>
                <button
                  type="button"
                  lkButton
                  size="sm"
                  [variant]="tierPreset() === 'tier_b' ? 'default' : 'outline'"
                  [disabled]="runner.isRunning()"
                  (click)="selectTierPreset('tier_b')"
                >
                  Tier B (6 · 10–15 files)
                </button>
                <button
                  type="button"
                  lkButton
                  size="sm"
                  [variant]="tierPreset() === 'smoke' ? 'default' : 'outline'"
                  [disabled]="runner.isRunning()"
                  (click)="selectTierPreset('smoke')"
                >
                  Smoke (2 Tasks)
                </button>
              </div>
              <label class="mt-1 inline-flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  [checked]="enablePrefixCache()"
                  [disabled]="runner.isRunning()"
                  (change)="enablePrefixCache.set($any($event.target).checked)"
                />
                <span>Enable prefix cache key across sibling Phase 3 file turns</span>
              </label>
            </div>
          </lk-card-content>
        </lk-card>

        <!-- Live Progress Banner -->
        @if (runner.activeRun(); as active) {
          <lk-card>
            <lk-card-content class="flex flex-wrap items-center justify-between gap-4 py-4">
              <div class="space-y-1">
                <div class="flex items-center gap-2">
                  <span class="font-semibold">{{ active.title }}</span>
                  <lk-badge [variant]="statusBadgeVariant(active.status)">
                    {{ active.status }}
                  </lk-badge>
                  <span class="text-xs text-muted-foreground">
                    {{ active.completedCells }}/{{ active.totalCells }} cells
                  </span>
                </div>
                <p class="text-xs text-muted-foreground">{{ runner.statusMessage() }}</p>
              </div>

              @if (!runner.isRunning() && active.status === 'paused') {
                <button lkButton size="sm" class="gap-1.5" (click)="resumeSweep(active.id)">
                  <lk-icon [icon]="ResumeIcon" size="sm" />
                  <span>Resume Checkpoint</span>
                </button>
              }
            </lk-card-content>
          </lk-card>
        }

        <!-- Release Acceptance Scorecard -->
        @if (runner.results().length > 0) {
          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <lk-card>
              <lk-card-content class="space-y-1 py-4">
                <div class="flex items-center justify-between text-xs text-muted-foreground">
                  <span>pass@1 Lift (V3/FULL vs B1)</span>
                  <lk-badge [variant]="acceptance().meetsPass1RatioGate ? 'default' : 'destructive'">
                    {{ acceptance().meetsPass1RatioGate ? 'PASS' : 'PENDING' }}
                  </lk-badge>
                </div>
                <div class="text-xl font-semibold">{{ pass1RatioLabel() }}</div>
                <p class="text-xs text-muted-foreground">Target: ≥ 2.0× over B1</p>
              </lk-card-content>
            </lk-card>

            <lk-card>
              <lk-card-content class="space-y-1 py-4">
                <div class="flex items-center justify-between text-xs text-muted-foreground">
                  <span>RLM Latency Overhead (FULL vs V3)</span>
                  <lk-badge [variant]="acceptance().meetsRlmLatencyGate ? 'default' : 'destructive'">
                    {{ acceptance().meetsRlmLatencyGate ? 'PASS' : 'PENDING' }}
                  </lk-badge>
                </div>
                <div class="text-xl font-semibold">{{ rlmOverheadLabel() }}</div>
                <p class="text-xs text-muted-foreground">Target: ≤ 25% overhead</p>
              </lk-card-content>
            </lk-card>

            <lk-card>
              <lk-card-content class="space-y-1 py-4">
                <div class="flex items-center justify-between text-xs text-muted-foreground">
                  <span>8K Input Cap (≤ 5,600 tokens)</span>
                  <lk-badge [variant]="acceptance().meetsTokenBudgetGate ? 'default' : 'destructive'">
                    {{ acceptance().meetsTokenBudgetGate ? 'PASS' : 'FAIL' }}
                  </lk-badge>
                </div>
                <div class="text-xl font-semibold">{{ tokenGateLabel() }}</div>
                <p class="text-xs text-muted-foreground">100% of V3/FULL turns compliant</p>
              </lk-card-content>
            </lk-card>

            <lk-card>
              <lk-card-content class="space-y-1 py-4">
                <div class="flex items-center justify-between text-xs text-muted-foreground">
                  <span>WebGPU Stability</span>
                  <lk-badge [variant]="acceptance().meetsZeroCrashGate ? 'default' : 'destructive'">
                    {{ acceptance().meetsZeroCrashGate ? 'PASS' : 'FAIL' }}
                  </lk-badge>
                </div>
                <div class="text-xl font-semibold">{{ crashGateLabel() }}</div>
                <p class="text-xs text-muted-foreground">Target: 0 unrecovered GPU crashes</p>
              </lk-card-content>
            </lk-card>
          </div>

          <!-- 4-Arm Summary Table -->
          <lk-card>
            <lk-card-header>
              <lk-card-title>4-Arm Comparison Matrix</lk-card-title>
            </lk-card-header>
            <lk-card-content class="overflow-x-auto">
              <table class="w-full text-left text-sm">
                <thead class="border-b text-xs text-muted-foreground">
                  <tr>
                    <th class="py-2 pr-4">Arm</th>
                    <th class="py-2 pr-4">Tasks</th>
                    <th class="py-2 pr-4">pass@1</th>
                    <th class="py-2 pr-4">Post-QA</th>
                    <th class="py-2 pr-4">Cross-File Fix</th>
                    <th class="py-2 pr-4">Avg Latency</th>
                    <th class="py-2 pr-4">Max In Tokens</th>
                    <th class="py-2 pr-4">Violations</th>
                    <th class="py-2 pr-4">RLM Calls</th>
                    <th class="py-2">GPU Recoveries</th>
                  </tr>
                </thead>
                <tbody class="divide-y">
                  @for (row of armSummaries(); track row.arm) {
                    <tr>
                      <td class="py-2 pr-4 font-semibold">{{ row.arm }}</td>
                      <td class="py-2 pr-4">{{ row.totalTasks }}</td>
                      <td class="py-2 pr-4">
                        {{ (row.firstPassRate * 100).toFixed(1) }}% ({{ row.firstPassCount }}/{{
                          row.totalTasks
                        }})
                      </td>
                      <td class="py-2 pr-4">{{ (row.finalPassRate * 100).toFixed(1) }}%</td>
                      <td class="py-2 pr-4">
                        {{ (row.crossFileFixRate * 100).toFixed(1) }}% ({{
                          row.crossFileFixSuccesses
                        }}/{{ row.crossFileFixAttempts }})
                      </td>
                      <td class="py-2 pr-4">{{ row.avgDurationMs }} ms</td>
                      <td class="py-2 pr-4">{{ row.maxInputTokens }}</td>
                      <td class="py-2 pr-4">{{ row.tokenBudgetViolations }}</td>
                      <td class="py-2 pr-4">{{ row.totalRlmCalls }}</td>
                      <td class="py-2">{{ row.webgpuRecoveries }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </lk-card-content>
          </lk-card>
        }

        <!-- Saved Checkpointed Runs -->
        @if (runner.savedRuns().length > 0) {
          <lk-card>
            <lk-card-header>
              <lk-card-title>Saved Benchmark Runs (PGlite)</lk-card-title>
              <lk-card-description>
                Reload any previous sweep or resume paused runs from their exact task/arm
                checkpoint.
              </lk-card-description>
            </lk-card-header>
            <lk-card-content class="divide-y">
              @for (saved of runner.savedRuns(); track saved.id) {
                <div class="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div class="space-y-0.5">
                    <div class="flex items-center gap-2">
                      <span class="font-medium">{{ saved.title }}</span>
                      <lk-badge [variant]="statusBadgeVariant(saved.status)">
                        {{ saved.status }}
                      </lk-badge>
                    </div>
                    <p class="text-xs text-muted-foreground">
                      {{ saved.config.modelId }} · {{ saved.completedCells }}/{{ saved.totalCells }}
                      cells · Arms: {{ saved.config.arms.join(', ') }}
                    </p>
                  </div>
                  <div class="flex items-center gap-2">
                    <button
                      lkButton
                      variant="outline"
                      size="sm"
                      [disabled]="runner.isRunning()"
                      (click)="loadSavedRun(saved.id)"
                    >
                      Inspect
                    </button>
                    @if (saved.status === 'paused' || saved.completedCells < saved.totalCells) {
                      <button
                        lkButton
                        size="sm"
                        [disabled]="runner.isRunning()"
                        (click)="resumeSweep(saved.id)"
                      >
                        Resume
                      </button>
                    }
                    <button
                      lkButton
                      variant="ghost"
                      size="sm"
                      [disabled]="runner.isRunning()"
                      (click)="deleteSavedRun(saved.id)"
                      aria-label="Delete benchmark run"
                    >
                      <lk-icon [icon]="TrashIcon" size="sm" />
                    </button>
                  </div>
                </div>
              }
            </lk-card-content>
          </lk-card>
        }
      </div>
    </div>
  `,
})
export class FactoryBenchmarkPageComponent implements OnInit, CanDeactivateFactoryWorkspace {
  protected readonly runner = inject(FactoryBenchmarkRunnerService);
  private readonly toast = inject(LkToastService);

  protected readonly BackIcon = LucideArrowLeft;
  protected readonly FlaskIcon = LucideFlaskConical;
  protected readonly PlayIcon = LucidePlay;
  protected readonly PauseIcon = LucidePause;
  protected readonly ResumeIcon = LucideRotateCcw;
  protected readonly DownloadIcon = LucideDownload;
  protected readonly TrashIcon = LucideTrash2;
  protected readonly CheckIcon = LucideCheckCircle2;
  protected readonly AlertIcon = LucideShieldAlert;

  protected readonly allArms = ALL_ABLATION_ARMS;
  protected readonly allTasks = FACTORY_BENCHMARK_TASKS;
  protected readonly e4bModelId = FACTORY_DEFAULT_MODEL_ID;
  protected readonly e2bModelId = FACTORY_E2B_MODEL_ID;

  protected readonly runTitle = signal('Gemma 4 E4B 4-Arm Ablation');
  protected readonly modelId = signal<string>(FACTORY_DEFAULT_MODEL_ID);
  protected readonly computeMode = signal<FactoryComputeMode>('sandbox');
  protected readonly selectedArms = signal<readonly FactoryAblationArm[]>(ALL_ABLATION_ARMS);
  protected readonly tierPreset = signal<'all' | 'tier_a' | 'tier_b' | 'smoke'>('all');
  protected readonly selectedTaskIds = signal<readonly string[]>(
    FACTORY_BENCHMARK_TASKS.map((t) => t.id),
  );
  protected readonly enablePrefixCache = signal(false);
  protected readonly recycleEveryNTasks = signal(4);

  protected readonly totalPlannedCells = computed(
    () => this.selectedArms().length * this.selectedTaskIds().length,
  );

  protected readonly armSummaries = computed(() =>
    computeArmSummaries(
      this.runner.results(),
      this.runner.activeRun()?.config.arms ?? this.selectedArms(),
    ),
  );

  protected readonly acceptance = computed(() => computeAcceptanceSummary(this.armSummaries()));

  protected readonly pass1RatioLabel = computed(() => {
    const ratio = this.acceptance().v3OrFullPass1RatioVsB1;
    if (ratio === null) return '—';
    if (ratio === Infinity) return '∞ (B1=0%)';
    return `${ratio.toFixed(2)}×`;
  });

  protected readonly rlmOverheadLabel = computed(() => {
    const overhead = this.acceptance().fullVsV3LatencyOverheadRatio;
    if (overhead === null) return '—';
    return `${(overhead * 100).toFixed(1)}%`;
  });

  protected readonly tokenGateLabel = computed(() => {
    const violations = this.armSummaries()
      .filter((s) => s.arm === 'V3' || s.arm === 'FULL')
      .reduce((acc, s) => acc + s.tokenBudgetViolations, 0);
    return violations === 0 ? '0 violations' : `${violations} violation(s)`;
  });

  protected readonly crashGateLabel = computed(() => {
    const crashes = this.armSummaries().reduce((acc, s) => acc + s.unrecoveredWebgpuCrashes, 0);
    const recoveries = this.armSummaries().reduce((acc, s) => acc + s.webgpuRecoveries, 0);
    return `${crashes} crashes (${recoveries} recovered)`;
  });

  async ngOnInit(): Promise<void> {
    await this.runner.refreshSavedRuns();
  }

  canDeactivateFactory(): boolean {
    if (!this.runner.isRunning()) return true;
    return typeof window !== 'undefined'
      ? window.confirm(
          'A Phase 6 ablation benchmark sweep is currently running. Pause and leave this page?',
        )
      : true;
  }

  protected isArmSelected(arm: FactoryAblationArm): boolean {
    return this.selectedArms().includes(arm);
  }

  protected toggleArm(arm: FactoryAblationArm): void {
    const current = this.selectedArms();
    if (current.includes(arm)) {
      this.selectedArms.set(current.filter((a) => a !== arm));
    } else {
      const next = ALL_ABLATION_ARMS.filter((a) => a === arm || current.includes(a));
      this.selectedArms.set(next);
    }
  }

  protected selectTierPreset(preset: 'all' | 'tier_a' | 'tier_b' | 'smoke'): void {
    this.tierPreset.set(preset);
    if (preset === 'all') {
      this.selectedTaskIds.set(FACTORY_BENCHMARK_TASKS.map((t) => t.id));
    } else if (preset === 'tier_a') {
      this.selectedTaskIds.set(
        FACTORY_BENCHMARK_TASKS.filter((t) => t.tier === 'tier_a').map((t) => t.id),
      );
    } else if (preset === 'tier_b') {
      this.selectedTaskIds.set(
        FACTORY_BENCHMARK_TASKS.filter((t) => t.tier === 'tier_b').map((t) => t.id),
      );
    } else {
      this.selectedTaskIds.set([
        FACTORY_BENCHMARK_TASKS[0].id,
        FACTORY_BENCHMARK_TASKS.find((t) => t.tier === 'tier_b')!.id,
      ]);
    }
  }

  protected toNonNegativeInt(raw: string): number {
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }

  protected statusBadgeVariant(status: FactoryBenchmarkRunStatus): BadgeVariant {
    switch (status) {
      case 'completed':
        return 'default';
      case 'running':
        return 'secondary';
      case 'error':
        return 'destructive';
      default:
        return 'outline';
    }
  }

  protected async startSweep(): Promise<void> {
    const config: FactoryBenchmarkRunConfig = {
      modelId: this.modelId(),
      arms: this.selectedArms(),
      taskIds: this.selectedTaskIds(),
      computeMode: this.computeMode(),
      enablePrefixCache: this.enablePrefixCache(),
      recycleEveryNTasks: this.recycleEveryNTasks(),
      turnTimeoutMs: 120_000,
    };
    try {
      await this.runner.startNewRun(this.runTitle(), config);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Benchmark sweep failed.');
    }
  }

  protected async resumeSweep(runId: string): Promise<void> {
    try {
      await this.runner.resumeRun(runId);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to resume benchmark run.');
    }
  }

  protected async loadSavedRun(runId: string): Promise<void> {
    await this.runner.loadRun(runId);
  }

  protected async deleteSavedRun(runId: string): Promise<void> {
    await this.runner.deleteRun(runId);
  }

  protected exportJson(): void {
    const active = this.runner.activeRun();
    if (!active) return;
    const report = buildBenchmarkReport(active, this.runner.results());
    triggerBenchmarkTextDownload(
      JSON.stringify(report, null, 2),
      `${active.id}-ablation-report.json`,
      'application/json',
    );
  }

  protected exportMarkdown(): void {
    const active = this.runner.activeRun();
    if (!active) return;
    const report = buildBenchmarkReport(active, this.runner.results());
    triggerBenchmarkTextDownload(
      formatBenchmarkReportMarkdown(report),
      `${active.id}-ablation-report.md`,
      'text/markdown',
    );
  }
}
