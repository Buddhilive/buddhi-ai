import { Component, computed, inject, input, output, signal } from '@angular/core';
import {
  LucideActivity,
  LucideAlertTriangle,
  LucideBrain,
  LucideContainer,
  LucideCpu,
  LucideLayers,
  LucideRefreshCw,
} from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkIcon } from '../../../components/ui/icon/icon';
import { FactoryHarnessService } from '../../../services/software-factory/factory-harness.service';
import type { FactoryProjectMemorySnapshot } from '../../../services/software-factory/factory-memory-handlers';
import {
  FACTORY_MAX_ACTIVE_INPUT_TOKENS,
  FACTORY_MAX_CONTEXT_WINDOW,
} from '../../../services/software-factory/factory-protocol';
import {
  FACTORY_PHASE_LABELS,
  type FactoryBlueprintDag,
  type FactoryFileRecord,
  type FactoryPackBucket,
  type FactoryPackResult,
  type FactoryPhase,
  type FactoryTurnTelemetry,
  type SandboxHealthSummary,
} from '../../../services/software-factory/factory.types';

interface BucketDisplay {
  readonly key: FactoryPackBucket;
  readonly label: string;
  readonly colorClass: string;
  readonly tokens: number;
  readonly pctOf8k: number;
}

const BUCKET_META: readonly {
  readonly key: FactoryPackBucket;
  readonly label: string;
  readonly colorClass: string;
}[] = [
  { key: 'sop', label: 'SOP', colorClass: 'bg-amber-500' },
  { key: 'core_memory', label: 'Core', colorClass: 'bg-sky-500' },
  { key: 'capabilities', label: 'Cap', colorClass: 'bg-teal-500' },
  { key: 'episodic', label: 'Mem0', colorClass: 'bg-violet-500' },
  { key: 'ast_blueprint', label: 'AST', colorClass: 'bg-indigo-500' },
  { key: 'working', label: 'Working', colorClass: 'bg-pink-500' },
];

@Component({
  selector: 'app-factory-whiteboard',
  imports: [LkBadge, LkIcon],
  host: {
    class: 'block shrink-0 border-b border-border bg-card/85 backdrop-blur-sm',
  },
  template: `
    <div class="flex flex-col gap-2 px-3 py-2.5">
      <!-- Top Row: Phase / DAG Progress / Speed / Sandbox Pill -->
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div class="flex flex-wrap items-center gap-2">
          <span lkBadge variant="secondary" class="gap-1 font-medium">
            <lk-icon [icon]="LayersIcon" size="xs" />
            <span>{{ phaseLabel() }}</span>
          </span>

          <span class="text-muted-foreground tabular-nums" title="Completed files vs planned DAG files">
            DAG:
            <strong class="text-foreground">{{ filesCount() }}</strong>
            @if (plannedCount() > 0) {
              <span>/ {{ plannedCount() }} files</span>
            } @else {
              <span>files</span>
            }
          </span>

          @if (tasksTotal() > 0) {
            <span class="text-muted-foreground tabular-nums" title="Completed Kanban tasks">
              Tasks:
              <strong class="text-foreground">{{ tasksDone() }}</strong>
              <span>/ {{ tasksTotal() }}</span>
            </span>
          }

          @if (telemetry(); as t) {
            <span
              class="inline-flex items-center gap-1 rounded-md bg-muted/60 px-1.5 py-0.5 text-[11px] text-muted-foreground tabular-nums"
              title="Last turn prefill and decode throughput"
            >
              <lk-icon [icon]="ActivityIcon" size="xs" class="text-primary" />
              <span>{{ prefillTokPerSec() }} pref</span>
              <span>·</span>
              <span>{{ decodeTokPerSec() }} dec tok/s</span>
              @if (t.rlmDepth > 0) {
                <span class="ml-1 rounded bg-primary/15 px-1 text-[10px] font-medium text-primary">
                  RLM d{{ t.rlmDepth }}
                </span>
              }
            </span>
          }
        </div>

        <!-- Project Memory Inspector Toggle + Browser WebContainer Runtime Pill -->
        <div class="flex items-center gap-1.5">
          @if (projectId()) {
            <button
              type="button"
              class="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              [class.border-sky-500/50]="showMemoryInspector()"
              [class.text-sky-600]="showMemoryInspector()"
              (click)="toggleMemoryInspector()"
              title="Inspect MemGPT Core Project Blocks & Mem0/Mem0g memory"
            >
              <lk-icon [icon]="BrainIcon" size="xs" />
              <span>Memory</span>
            </button>
          }
          <button
            type="button"
            class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors hover:bg-accent"
            [class]="sandboxPillClass()"
            [disabled]="isCheckingSandbox()"
            (click)="refreshSandbox.emit()"
            title="Click to re-check browser Rust WASM WebContainer status"
          >
            <lk-icon [icon]="sandboxReady() ? ContainerIcon : CpuIcon" size="xs" />
            <span>{{ sandboxPillLabel() }}</span>
            <lk-icon
              [icon]="RefreshIcon"
              size="xs"
              [class.animate-spin]="isCheckingSandbox()"
            />
          </button>
        </div>
      </div>

      <!-- Bottom Row: 8K Token Budget Segmented Bar -->
      <div class="space-y-1">
        <div class="flex items-center justify-between gap-2 text-[11px]">
          <div class="flex items-center gap-1.5 font-medium text-muted-foreground">
            <span>8K Context Budget</span>
            @if (isOverBudgetWarning()) {
              <span
                class="inline-flex items-center gap-1 rounded bg-destructive/15 px-1.5 py-0.5 text-[10px] font-semibold text-destructive"
              >
                <lk-icon [icon]="AlertIcon" size="xs" />
                <span>&gt;70% active cap</span>
              </span>
            }
          </div>
          <span class="font-mono text-[11px] tabular-nums" [class.text-destructive]="isOverBudgetWarning()">
            {{ totalInputTokens() }} / {{ maxContextWindow }} tok ({{ utilizationPct() }}%)
          </span>
        </div>

        <!-- 8K Bar with 70% cap marker -->
        <div class="relative h-2 w-full overflow-hidden rounded-full bg-muted">
          <div class="flex h-full w-full">
            @for (seg of bucketSegments(); track seg.key) {
              @if (seg.pctOf8k > 0) {
                <div
                  class="h-full transition-all duration-300"
                  [class]="seg.colorClass"
                  [style.width.%]="seg.pctOf8k"
                  [title]="seg.label + ': ' + seg.tokens + ' tokens'"
                ></div>
              }
            }
          </div>
          <!-- 70% (5,600 / 8,192) Hard Active Input Cap Marker -->
          <div
            class="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-foreground/50"
            [style.left.%]="capMarkerPct"
            title="5,600 active input cap (70% of 8,192)"
          ></div>
        </div>

        <!-- Compact Bucket Legend -->
        <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-muted-foreground">
          @for (seg of bucketSegments(); track seg.key) {
            <span class="inline-flex items-center gap-1 tabular-nums">
              <span class="inline-block size-1.5 rounded-full" [class]="seg.colorClass"></span>
              <span>{{ seg.label }}: {{ seg.tokens }}</span>
            </span>
          }
          <span class="ml-auto text-[10px] opacity-75">Headroom ≥ 2,400 tok</span>
        </div>
      </div>

      <!-- Compact Project Memory Inspector Drawer (MemGPT Core Blocks + Mem0/Mem0g) -->
      @if (showMemoryInspector()) {
        <div class="mt-1 rounded-md border border-border/80 bg-muted/30 p-2 text-[11px]">
          <div class="mb-1.5 flex items-center justify-between gap-2">
            <span class="font-medium text-foreground">Project Memory (MemGPT Core + Mem0/Mem0g)</span>
            <button
              type="button"
              class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
              [disabled]="isLoadingMemory()"
              (click)="loadMemorySnapshot()"
            >
              <lk-icon [icon]="RefreshIcon" size="xs" [class.animate-spin]="isLoadingMemory()" />
              <span>Refresh</span>
            </button>
          </div>
          @if (memorySnapshot(); as snap) {
            <div class="grid gap-2 md:grid-cols-3">
              <div>
                <div class="mb-1 text-[10px] font-semibold uppercase tracking-wide text-sky-600 dark:text-sky-400">
                  Core Blocks ({{ snap.coreBlocks.length }})
                </div>
                @if (snap.coreBlocks.length === 0) {
                  <p class="text-[10px] text-muted-foreground">No core blocks yet.</p>
                } @else {
                  @for (b of snap.coreBlocks; track b.id) {
                    <div class="mb-1 rounded bg-background/80 p-1.5">
                      <div class="font-mono text-[10px] font-medium text-foreground">{{ b.label }}</div>
                      <div class="line-clamp-3 whitespace-pre-wrap text-[10px] text-muted-foreground">{{ b.content }}</div>
                    </div>
                  }
                }
              </div>
              <div>
                <div class="mb-1 text-[10px] font-semibold uppercase tracking-wide text-violet-600 dark:text-violet-400">
                  Active Mem0 Facts ({{ snap.facts.length }})
                </div>
                @if (snap.facts.length === 0) {
                  <p class="text-[10px] text-muted-foreground">No reconciled facts yet.</p>
                } @else {
                  <ul class="max-h-28 space-y-1 overflow-y-auto pr-1">
                    @for (f of snap.facts; track f.id) {
                      <li class="rounded bg-background/80 px-1.5 py-1 text-[10px] text-muted-foreground">
                        {{ f.content }}
                      </li>
                    }
                  </ul>
                }
              </div>
              <div>
                <div class="mb-1 text-[10px] font-semibold uppercase tracking-wide text-teal-600 dark:text-teal-400">
                  Mem0g Relations ({{ snap.relations.length }})
                </div>
                @if (snap.relations.length === 0) {
                  <p class="text-[10px] text-muted-foreground">No graph links yet.</p>
                } @else {
                  <ul class="max-h-28 space-y-1 overflow-y-auto pr-1 font-mono text-[10px] text-muted-foreground">
                    @for (r of snap.relations; track r.relationId) {
                      <li class="truncate rounded bg-background/80 px-1.5 py-0.5">
                        {{ r.sourceName }} -[{{ r.relation }}]-&gt; {{ r.targetName }}
                      </li>
                    }
                  </ul>
                }
              </div>
            </div>
          } @else {
            <p class="text-[10px] text-muted-foreground">
              {{ isLoadingMemory() ? 'Loading project memory…' : 'Open to inspect live project memory.' }}
            </p>
          }
        </div>
      }
    </div>
  `,
})
export class FactoryWhiteboardComponent {
  private readonly harness = inject(FactoryHarnessService);

  readonly projectId = input<string | null>(null);
  readonly phase = input<FactoryPhase>('idle');
  readonly blueprint = input<FactoryBlueprintDag | null>(null);
  readonly files = input<readonly FactoryFileRecord[]>([]);
  readonly packResult = input<FactoryPackResult | null>(null);
  readonly telemetry = input<FactoryTurnTelemetry | null>(null);
  readonly sandboxHealth = input<SandboxHealthSummary | null>(null);
  readonly isCheckingSandbox = input<boolean>(false);
  readonly tasksDone = input<number>(0);
  readonly tasksTotal = input<number>(0);

  readonly refreshSandbox = output<void>();

  protected readonly showMemoryInspector = signal<boolean>(false);
  protected readonly isLoadingMemory = signal<boolean>(false);
  protected readonly memorySnapshot = signal<FactoryProjectMemorySnapshot | null>(null);

  protected readonly ActivityIcon = LucideActivity;
  protected readonly AlertIcon = LucideAlertTriangle;
  protected readonly BrainIcon = LucideBrain;
  protected readonly ContainerIcon = LucideContainer;
  protected readonly CpuIcon = LucideCpu;
  protected readonly LayersIcon = LucideLayers;
  protected readonly RefreshIcon = LucideRefreshCw;

  protected toggleMemoryInspector(): void {
    const next = !this.showMemoryInspector();
    this.showMemoryInspector.set(next);
    if (next) {
      void this.loadMemorySnapshot();
    }
  }

  protected async loadMemorySnapshot(): Promise<void> {
    const pid = this.projectId();
    if (!pid) return;
    this.isLoadingMemory.set(true);
    try {
      const snap = await this.harness.getProjectMemorySnapshot(pid);
      this.memorySnapshot.set(snap);
    } catch {
      // Non-fatal in UI preview / disconnected worker state
    } finally {
      this.isLoadingMemory.set(false);
    }
  }

  protected readonly maxContextWindow = FACTORY_MAX_CONTEXT_WINDOW;
  protected readonly capMarkerPct = Number(
    ((FACTORY_MAX_ACTIVE_INPUT_TOKENS / FACTORY_MAX_CONTEXT_WINDOW) * 100).toFixed(1),
  );

  protected readonly phaseLabel = computed(
    () => FACTORY_PHASE_LABELS[this.phase()] ?? this.phase(),
  );

  protected readonly filesCount = computed(() => this.files().length);
  protected readonly plannedCount = computed(() => this.blueprint()?.files.length ?? 0);

  protected readonly totalInputTokens = computed(() => {
    const pack = this.packResult();
    if (pack) return pack.total_tokens;
    return this.telemetry()?.inputTokens ?? 0;
  });

  protected readonly utilizationPct = computed(() =>
    Math.min(100, Math.round((this.totalInputTokens() / FACTORY_MAX_CONTEXT_WINDOW) * 100)),
  );

  protected readonly isOverBudgetWarning = computed(
    () => this.totalInputTokens() > FACTORY_MAX_ACTIVE_INPUT_TOKENS,
  );

  protected readonly bucketSegments = computed<readonly BucketDisplay[]>(() => {
    const map = this.packResult()?.bucket_tokens ?? {};
    return BUCKET_META.map((meta) => {
      const tokens = Number(map[meta.key] ?? 0);
      const pctOf8k = Math.min(100, (tokens / FACTORY_MAX_CONTEXT_WINDOW) * 100);
      return {
        ...meta,
        tokens,
        pctOf8k,
      };
    });
  });

  protected readonly prefillTokPerSec = computed(() => {
    const t = this.telemetry();
    if (!t || t.prefillMs <= 0) return '—';
    return Math.round((t.inputTokens / t.prefillMs) * 1000).toString();
  });

  protected readonly decodeTokPerSec = computed(() => {
    const t = this.telemetry();
    if (!t || t.decodeMs <= 0) return '—';
    return ((t.outputTokens / t.decodeMs) * 1000).toFixed(1);
  });

  protected readonly sandboxReady = computed(
    () => this.sandboxHealth()?.opensandboxReady ?? false,
  );

  protected readonly sandboxPillLabel = computed(() => {
    const h = this.sandboxHealth();
    if (!h) return 'WebContainer Idle';
    if (h.opensandboxReady) return 'Browser WebContainer';
    return 'WebContainer Error';
  });

  protected readonly sandboxPillClass = computed(() => {
    if (this.sandboxReady()) {
      return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
    }
    return 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300';
  });
}
