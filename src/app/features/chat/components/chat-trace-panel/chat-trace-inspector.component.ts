import { Component, computed, input, OnDestroy, signal } from '@angular/core';
import { LucideAlertCircle, LucideCheck, LucideCopy } from '@lucide/angular';
import { LkIcon } from '../../../../components/ui/icon/icon';
import {
  formatTraceDuration,
  spanKindLabel,
  statusBadgeClasses,
  statusLabel,
  type TraceSelection,
} from './chat-trace-tree.component';

interface RagPassageView {
  readonly citationIndex?: number;
  readonly documentTitle?: string;
  readonly headingPath?: string;
  readonly pageNumber?: number;
  readonly score?: number;
  readonly snippet?: string;
}

interface BudgetView {
  readonly maxTokens: number;
  readonly systemAndCoreUsed: number;
  readonly summaryUsed: number;
  readonly retrievedUsed: number;
  readonly fifoUsed: number;
  readonly totalUsed: number;
  readonly usageRatio: number;
  readonly pressureLevel?: 'ok' | 'warn' | 'evict';
}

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
  selector: 'app-chat-trace-inspector',
  imports: [LkIcon],
  host: {
    class: 'flex min-h-0 flex-1 flex-col overflow-y-auto',
  },
  template: `
    @if (selection(); as sel) {
      @let item = sel.kind === 'span' ? sel.span : sel.trace;
      <div class="flex flex-col gap-4 p-4" data-testid="trace-inspector-detail">
        <div class="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span
                class="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
              >
                {{ sel.kind === 'span' ? spanKindLabel(sel.span.kind) : sel.trace.kind.toUpperCase() }}
              </span>
              <h3 class="truncate text-sm font-semibold text-foreground">{{ item.name }}</h3>
              <span
                class="inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium"
                [class]="statusBadgeClasses(item.status)"
                data-testid="inspector-status-badge"
              >
                {{ statusLabel(item.status) }}
              </span>
            </div>

            <div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span class="tabular-nums">Duration: {{ formatTraceDuration(item.durationMs) }}</span>
              <span>Started: {{ item.startedAt }}</span>
              @if (sel.kind === 'trace' && sel.trace.tokensGenerated) {
                <span class="tabular-nums">Tokens: {{ sel.trace.tokensGenerated }}</span>
              }
              @if (sel.kind === 'trace' && (sel.trace.modelName || sel.trace.modelId)) {
                <span>Model: {{ sel.trace.modelName ?? sel.trace.modelId }}</span>
              }
            </div>
          </div>

          <button
            type="button"
            data-testid="copy-trace-json-button"
            [attr.aria-label]="copied() ? 'Copied JSON to clipboard' : 'Copy selected trace JSON'"
            (click)="copyJson()"
            class="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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

        @if (item.error) {
          <div
            role="alert"
            data-testid="inspector-error-box"
            class="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <lk-icon [icon]="AlertIcon" size="sm" class="mt-0.5" />
            <div class="min-w-0">
              <p class="font-semibold">Failure Details</p>
              <p class="mt-0.5 break-words whitespace-pre-wrap">{{ item.error }}</p>
            </div>
          </div>
        }

        @if (budgetBreakdown(); as b) {
          <section class="flex flex-col gap-2" aria-label="Context budget breakdown">
            <div class="flex items-center justify-between text-xs">
              <h4 class="font-semibold uppercase tracking-wide text-muted-foreground">
                Context Budget ({{ b.totalUsed }} / {{ b.maxTokens }} tok · {{ Math.round(b.usageRatio * 100) }}%)
              </h4>
              @if (b.pressureLevel && b.pressureLevel !== 'ok') {
                <span
                  class="rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase"
                  [class]="
                    b.pressureLevel === 'evict'
                      ? 'border-destructive/30 bg-destructive/15 text-destructive'
                      : 'border-amber-500/30 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                  "
                >
                  {{ b.pressureLevel }}
                </span>
              }
            </div>
            <div class="flex h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                class="bg-sky-500"
                [style.width.%]="(b.systemAndCoreUsed / Math.max(1, b.maxTokens)) * 100"
                title="System + Core Memory"
              ></div>
              <div
                class="bg-amber-500"
                [style.width.%]="(b.summaryUsed / Math.max(1, b.maxTokens)) * 100"
                title="Recursive Summary"
              ></div>
              <div
                class="bg-emerald-500"
                [style.width.%]="(b.retrievedUsed / Math.max(1, b.maxTokens)) * 100"
                title="Retrieved (RAG + Memory)"
              ></div>
              <div
                class="bg-indigo-500"
                [style.width.%]="(b.fifoUsed / Math.max(1, b.maxTokens)) * 100"
                title="FIFO Messages"
              ></div>
            </div>
            <div class="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground tabular-nums">
              <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-sky-500"></span>Sys+Core {{ b.systemAndCoreUsed }}</span>
              <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-amber-500"></span>Summary {{ b.summaryUsed }}</span>
              <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-emerald-500"></span>Retrieved {{ b.retrievedUsed }}</span>
              <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-indigo-500"></span>FIFO {{ b.fifoUsed }}</span>
            </div>
          </section>
        }

        @if (ragPassages().length > 0) {
          <section class="flex flex-col gap-2" aria-label="Retrieved RAG passages">
            <h4 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Retrieved Passages ({{ ragPassages().length }})
            </h4>
            <div class="flex flex-col gap-2">
              @for (passage of ragPassages(); track $index) {
                <div class="rounded-md border border-border bg-muted/30 p-2.5 text-xs">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="font-medium text-foreground">
                      [{{ passage.citationIndex ?? $index + 1 }}] {{ passage.documentTitle }}
                      @if (passage.pageNumber) {
                        <span class="text-muted-foreground">· p. {{ passage.pageNumber }}</span>
                      }
                    </span>
                    @if (passage.score !== undefined) {
                      <span class="font-mono text-[11px] text-muted-foreground tabular-nums">
                        score: {{ passage.score.toFixed(4) }}
                      </span>
                    }
                  </div>
                  @if (passage.headingPath) {
                    <p class="mt-0.5 text-[11px] text-muted-foreground">{{ passage.headingPath }}</p>
                  }
                  @if (passage.snippet) {
                    <p class="mt-1.5 line-clamp-3 text-muted-foreground">{{ passage.snippet }}</p>
                  }
                </div>
              }
            </div>
          </section>
        }

        @if (formattedInput()) {
          <section class="flex flex-col gap-1.5" aria-label="Trace input">
            <h4 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Input</h4>
            <pre
              class="max-h-64 overflow-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-xs text-foreground whitespace-pre-wrap break-words"
            >{{ formattedInput() }}</pre>
          </section>
        }

        @if (formattedOutput()) {
          <section class="flex flex-col gap-1.5" aria-label="Trace output">
            <h4 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Output</h4>
            <pre
              class="max-h-72 overflow-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-xs text-foreground whitespace-pre-wrap break-words"
            >{{ formattedOutput() }}</pre>
          </section>
        }

        @if (formattedMetadata()) {
          <section class="flex flex-col gap-1.5" aria-label="Trace metadata">
            <h4 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Metadata</h4>
            <pre
              class="max-h-48 overflow-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-xs text-foreground whitespace-pre-wrap break-words"
            >{{ formattedMetadata() }}</pre>
          </section>
        }
      </div>
    } @else {
      <div class="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
        Select a trace or span to inspect its inputs, outputs, RAG passages, and errors.
      </div>
    }
  `,
})
export class ChatTraceInspectorComponent implements OnDestroy {
  readonly selection = input<TraceSelection | null>(null);
  protected readonly copied = signal(false);

  protected readonly AlertIcon = LucideAlertCircle;
  protected readonly CheckIcon = LucideCheck;
  protected readonly CopyIcon = LucideCopy;
  protected readonly Math = Math;

  protected readonly formatTraceDuration = formatTraceDuration;
  protected readonly statusLabel = statusLabel;
  protected readonly statusBadgeClasses = statusBadgeClasses;
  protected readonly spanKindLabel = spanKindLabel;

  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly budgetBreakdown = computed<BudgetView | null>(() => {
    const sel = this.selection();
    if (!sel || sel.kind !== 'span') return null;
    const budget = (sel.span.metadata as { budget?: BudgetView } | undefined)?.budget;
    if (!budget || typeof budget.maxTokens !== 'number') return null;
    return budget;
  });

  protected readonly ragPassages = computed<readonly RagPassageView[]>(() => {
    const sel = this.selection();
    if (!sel || sel.kind !== 'span' || sel.span.kind !== 'rag') return [];
    const output = sel.span.output as { passages?: readonly RagPassageView[] } | undefined;
    return Array.isArray(output?.passages) ? output.passages : [];
  });

  protected readonly formattedInput = computed(() => {
    const sel = this.selection();
    if (!sel) return '';
    return formatJson(sel.kind === 'span' ? sel.span.input : sel.trace.input);
  });

  protected readonly formattedOutput = computed(() => {
    const sel = this.selection();
    if (!sel) return '';
    return formatJson(sel.kind === 'span' ? sel.span.output : sel.trace.output);
  });

  protected readonly formattedMetadata = computed(() => {
    const sel = this.selection();
    if (!sel || sel.kind !== 'span') return '';
    return formatJson(sel.span.metadata);
  });

  protected copyJson(): void {
    const sel = this.selection();
    if (!sel) return;
    const payload = sel.kind === 'span' ? sel.span : sel.trace;
    const json = JSON.stringify(payload, null, 2);
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(json);
    }
    this.copied.set(true);
    if (this.copyTimer !== null) {
      clearTimeout(this.copyTimer);
    }
    this.copyTimer = setTimeout(() => {
      this.copied.set(false);
      this.copyTimer = null;
    }, 1600);
  }

  ngOnDestroy(): void {
    if (this.copyTimer !== null) {
      clearTimeout(this.copyTimer);
      this.copyTimer = null;
    }
  }
}
