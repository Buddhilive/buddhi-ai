import { Component, computed, input, OnDestroy, signal } from '@angular/core';
import { LucideAlertCircle, LucideCheck, LucideCopy } from '@lucide/angular';
import { LkIcon } from '../../../components/ui/icon/icon';
import {
  FACTORY_PHASE_LABELS,
  FACTORY_ROLE_LABELS,
} from '../../../services/software-factory/factory.types';
import {
  factorySpanKindLabel,
  formatFactoryDuration,
  type FactoryPackBudgetView,
} from '../../../services/software-factory/factory-trace.utils';
import {
  factoryTraceStatusClasses,
  factoryTraceStatusLabel,
  type FactoryTraceSelection,
} from './factory-trace-tree.component';

function formatJson(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

@Component({
  selector: 'app-factory-trace-inspector',
  imports: [LkIcon],
  host: {
    class: 'flex min-h-0 flex-col overflow-y-auto',
  },
  template: `
    @if (selection(); as sel) {
      @let item = sel.kind === 'span' ? sel.span : sel.trace;
      <div class="flex flex-col gap-3.5 p-3.5" data-testid="factory-trace-inspector-detail">
        <!-- Header -->
        <div
          class="flex flex-wrap items-start justify-between gap-2"
          [class.border-b]="hasDetailSections()"
          [class.border-border]="hasDetailSections()"
          [class.pb-3]="hasDetailSections()"
        >
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span
                class="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground"
              >
                {{ sel.kind === 'span' ? spanKindLabel(sel.span.kind) : phaseLabel(sel.trace.phase) }}
              </span>
              @if (roleName(); as rName) {
                <span class="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                  {{ rName }}
                </span>
              }
              <span
                class="inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium"
                [class]="statusClasses(item.status)"
                data-testid="factory-inspector-status-badge"
              >
                {{ statusLabel(item.status) }}
              </span>
            </div>

            <h3 class="mt-1.5 truncate text-sm font-semibold text-foreground">{{ item.name }}</h3>

            <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
              <span class="tabular-nums">Duration: {{ formatDuration(item.durationMs) }}</span>
              <span class="tabular-nums">Started: {{ item.startedAt }}</span>
              @if (sel.kind === 'trace' && sel.trace.inputTokens) {
                <span class="tabular-nums">In: {{ sel.trace.inputTokens }} tok</span>
              }
              @if (sel.kind === 'trace' && sel.trace.outputTokens) {
                <span class="tabular-nums">Out: {{ sel.trace.outputTokens }} tok</span>
              }
              @if (sel.kind === 'trace' && sel.trace.modelId) {
                <span>Model: {{ sel.trace.modelId }}</span>
              }
            </div>
          </div>

          <button
            type="button"
            data-testid="factory-copy-trace-json-button"
            [attr.aria-label]="copied() ? 'Copied JSON to clipboard' : 'Copy selected trace JSON'"
            (click)="copyJson()"
            class="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            @if (copied()) {
              <lk-icon [icon]="CheckIcon" size="xs" class="text-emerald-600 dark:text-emerald-400" />
              <span>Copied</span>
            } @else {
              <lk-icon [icon]="CopyIcon" size="xs" />
              <span>Copy JSON</span>
            }
          </button>
        </div>

        <!-- Failure Details -->
        @if (item.error) {
          <div
            role="alert"
            data-testid="factory-inspector-error-box"
            class="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <lk-icon [icon]="AlertIcon" size="sm" class="mt-0.5 shrink-0" />
            <div class="min-w-0">
              <p class="font-semibold">Failure Details</p>
              <p class="mt-0.5 break-words whitespace-pre-wrap">{{ item.error }}</p>
            </div>
          </div>
        }

        <!-- 8K U-Curve Context Pack Budget Bar -->
        @if (packBudget(); as b) {
          <section
            class="flex flex-col gap-2 rounded-md border border-border bg-muted/20 p-3"
            aria-label="8K Context Pack Budget Breakdown"
            data-testid="factory-pack-budget-bar"
          >
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
              <h4 class="font-semibold uppercase tracking-wide text-muted-foreground">
                8K Active Context Pack ({{ b.totalTokens }} / {{ b.maxTokens }} tok ·
                {{ Math.round((b.totalTokens / Math.max(1, b.maxTokens)) * 100) }}%)
              </h4>
              @if (b.droppedCount > 0 || b.truncatedCount > 0) {
                <span class="rounded border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300">
                  {{ b.droppedCount }} dropped · {{ b.truncatedCount }} truncated
                </span>
              }
            </div>

            <div class="flex h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                class="bg-sky-500"
                [style.width.%]="(b.sop / Math.max(1, b.maxTokens)) * 100"
                title="SOP"
              ></div>
              <div
                class="bg-violet-500"
                [style.width.%]="(b.capabilities / Math.max(1, b.maxTokens)) * 100"
                title="Capabilities"
              ></div>
              <div
                class="bg-amber-500"
                [style.width.%]="(b.episodic / Math.max(1, b.maxTokens)) * 100"
                title="Episodic Memory"
              ></div>
              <div
                class="bg-emerald-500"
                [style.width.%]="(b.astBlueprint / Math.max(1, b.maxTokens)) * 100"
                title="AST / Blueprint"
              ></div>
              <div
                class="bg-indigo-500"
                [style.width.%]="(b.working / Math.max(1, b.maxTokens)) * 100"
                title="Working Context"
              ></div>
            </div>

            <div class="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground tabular-nums">
              <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-sky-500"></span>SOP {{ b.sop }}</span>
              <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-violet-500"></span>Caps {{ b.capabilities }}</span>
              <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-amber-500"></span>Episodic {{ b.episodic }}</span>
              <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-emerald-500"></span>AST/DAG {{ b.astBlueprint }}</span>
              <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-indigo-500"></span>Working {{ b.working }}</span>
            </div>
          </section>
        }

        <!-- Input -->
        @if (formattedInput()) {
          <section class="flex flex-col gap-1.5" aria-label="Trace input">
            <h4 class="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Input
            </h4>
            <pre
              class="max-h-56 overflow-auto rounded-md border border-border bg-muted/40 p-2.5 font-mono text-[11px] text-foreground whitespace-pre-wrap break-words"
            >{{ formattedInput() }}</pre>
          </section>
        }

        <!-- Output -->
        @if (formattedOutput()) {
          <section class="flex flex-col gap-1.5" aria-label="Trace output">
            <h4 class="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Output
            </h4>
            <pre
              class="max-h-64 overflow-auto rounded-md border border-border bg-muted/40 p-2.5 font-mono text-[11px] text-foreground whitespace-pre-wrap break-words"
            >{{ formattedOutput() }}</pre>
          </section>
        }

        <!-- Metadata -->
        @if (formattedMetadata()) {
          <section class="flex flex-col gap-1.5" aria-label="Trace metadata">
            <h4 class="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Metadata
            </h4>
            <pre
              class="max-h-48 overflow-auto rounded-md border border-border bg-muted/40 p-2.5 font-mono text-[11px] text-foreground whitespace-pre-wrap break-words"
            >{{ formattedMetadata() }}</pre>
          </section>
        }
      </div>
    } @else {
      <div class="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
        Select a phase trace or span to inspect context packing, RLM queries, LLM metrics, and errors.
      </div>
    }
  `,
})
export class FactoryTraceInspectorComponent implements OnDestroy {
  readonly selection = input<FactoryTraceSelection | null>(null);
  protected readonly copied = signal(false);

  protected readonly AlertIcon = LucideAlertCircle;
  protected readonly CheckIcon = LucideCheck;
  protected readonly CopyIcon = LucideCopy;
  protected readonly Math = Math;

  protected readonly formatDuration = formatFactoryDuration;
  protected readonly spanKindLabel = factorySpanKindLabel;
  protected readonly statusLabel = factoryTraceStatusLabel;
  protected readonly statusClasses = factoryTraceStatusClasses;

  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly roleName = computed<string | null>(() => {
    const sel = this.selection();
    if (!sel) return null;
    const role = sel.kind === 'span' ? (sel.span.role ?? sel.trace.role) : sel.trace.role;
    return role ? FACTORY_ROLE_LABELS[role] : null;
  });

  protected readonly packBudget = computed<FactoryPackBudgetView | null>(() => {
    const sel = this.selection();
    if (!sel || sel.kind !== 'span') return null;
    const budget = (sel.span.metadata as { packBudget?: FactoryPackBudgetView } | undefined)
      ?.packBudget;
    if (!budget || typeof budget.maxTokens !== 'number') return null;
    return budget;
  });

  protected readonly formattedInput = computed(() => {
    const sel = this.selection();
    if (!sel) return '';
    const item = sel.kind === 'span' ? sel.span : sel.trace;
    return formatJson(item.input);
  });

  protected readonly formattedOutput = computed(() => {
    const sel = this.selection();
    if (!sel) return '';
    const item = sel.kind === 'span' ? sel.span : sel.trace;
    return formatJson(item.output);
  });

  protected readonly formattedMetadata = computed(() => {
    const sel = this.selection();
    if (!sel || sel.kind !== 'span') return '';
    if (!sel.span.metadata) return '';
    const { packBudget: _omit, ...rest } = sel.span.metadata as Record<string, unknown>;
    if (Object.keys(rest).length === 0) return '';
    return formatJson(rest);
  });

  protected readonly hasDetailSections = computed(() => {
    const sel = this.selection();
    if (!sel) return false;
    const item = sel.kind === 'span' ? sel.span : sel.trace;
    return Boolean(
      item.error ||
        this.packBudget() ||
        this.formattedInput() ||
        this.formattedOutput() ||
        this.formattedMetadata(),
    );
  });

  protected phaseLabel(phase: keyof typeof FACTORY_PHASE_LABELS): string {
    return FACTORY_PHASE_LABELS[phase] ?? phase;
  }

  protected copyJson(): void {
    const sel = this.selection();
    if (!sel) return;
    const payload = sel.kind === 'span' ? sel.span : sel.trace;
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(formatJson(payload));
    }
    this.copied.set(true);
    if (this.copyTimer) clearTimeout(this.copyTimer);
    this.copyTimer = setTimeout(() => {
      this.copied.set(false);
    }, 1600);
  }

  ngOnDestroy(): void {
    if (this.copyTimer) clearTimeout(this.copyTimer);
  }
}
