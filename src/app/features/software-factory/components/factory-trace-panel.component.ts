import { Component, computed, effect, input, signal } from '@angular/core';
import type {
  FactoryCheckpointRecord,
  FactoryRole,
  FactoryTrace,
  FactoryTurnTelemetry,
} from '../../../services/software-factory/factory.types';
import { roleShortLabel } from '../../../services/software-factory/factory-trace.utils';
import { FactoryTraceInspectorComponent } from './factory-trace-inspector.component';
import {
  FactoryTraceTreeComponent,
  type FactoryTraceSelection,
} from './factory-trace-tree.component';

export type FactoryTraceStatusFilter = 'all' | 'errors';

function hasFactoryTraceError(trace: FactoryTrace): boolean {
  if (trace.status === 'error') return true;
  return trace.spans.some((s) => s.status === 'error');
}

const ROLE_FILTERS: readonly (FactoryRole | 'all')[] = [
  'all',
  'business_analyst',
  'architect',
  'product_manager',
  'engineer',
  'qa_engineer',
];

@Component({
  selector: 'app-factory-trace-panel',
  imports: [FactoryTraceTreeComponent, FactoryTraceInspectorComponent],
  host: {
    class: 'flex h-full min-h-0 flex-1 flex-col bg-background text-foreground',
  },
  template: `
    @if (traces().length === 0) {
      <div class="flex min-h-0 flex-1 flex-col p-4">
        <div
          data-testid="factory-trace-empty-state"
          class="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-border p-8 text-center"
        >
          <p class="text-sm font-medium text-foreground">No workflow traces yet</p>
          <p class="mt-1 max-w-md text-xs text-muted-foreground">
            Chat with the Business Analyst or start a Factory build to inspect capability hydration,
            8K U-curve context packing, KB/OpenAlex research, RLM queries, LLM turns, and QA checks.
          </p>
        </div>
      </div>
    } @else {
      <!-- Top Summary & Filter Bar -->
      <div class="flex shrink-0 flex-col gap-2 border-b border-border bg-muted/20 px-3 py-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span class="font-medium text-foreground tabular-nums">
              {{ filteredTraces().length }}
            </span>
            <span>{{ filteredTraces().length === 1 ? 'trace' : 'traces' }}</span>
            <span aria-hidden="true">·</span>
            <span class="tabular-nums">{{ totalSpans() }} spans</span>
            @if (turnMetrics().length > 0) {
              <span aria-hidden="true">·</span>
              <span class="tabular-nums">{{ turnMetrics().length }} LLM turns</span>
            }
            @if (checkpoints().length > 0) {
              <span aria-hidden="true">·</span>
              <span class="tabular-nums">{{ checkpoints().length }} checkpoints</span>
            }
            @if (isRunning()) {
              <span class="rounded border border-sky-500/30 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
                Live
              </span>
            }
          </div>

          <div class="flex items-center gap-1" role="group" aria-label="Filter traces by status">
            <button
              type="button"
              data-testid="factory-trace-filter-all"
              [attr.aria-pressed]="statusFilter() === 'all'"
              (click)="statusFilter.set('all')"
              class="rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors"
              [class]="
                statusFilter() === 'all'
                  ? 'border-border bg-accent text-accent-foreground'
                  : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground'
              "
            >
              All ({{ traces().length }})
            </button>
            <button
              type="button"
              data-testid="factory-trace-filter-errors"
              [attr.aria-pressed]="statusFilter() === 'errors'"
              (click)="statusFilter.set('errors')"
              class="rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors"
              [class]="
                statusFilter() === 'errors'
                  ? 'border-destructive/30 bg-destructive/15 text-destructive'
                  : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground'
              "
            >
              Errors ({{ errorCount() }})
            </button>
          </div>
        </div>

        <!-- Role Filter Pills -->
        <div class="flex flex-wrap items-center gap-1" role="group" aria-label="Filter traces by agent role">
          @for (role of roleFilters; track role) {
            <button
              type="button"
              [attr.data-testid]="'factory-trace-role-' + role"
              [attr.aria-pressed]="roleFilter() === role"
              (click)="roleFilter.set(role)"
              class="rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors"
              [class]="
                roleFilter() === role
                  ? 'border-primary/40 bg-primary/10 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground'
              "
            >
              {{ role === 'all' ? 'All Roles' : roleShort(role) }}
            </button>
          }
        </div>
      </div>

      @if (filteredTraces().length === 0) {
        <div class="flex flex-1 items-center justify-center p-8 text-xs text-muted-foreground">
          No traces match the current filter.
        </div>
      } @else {
        <!-- Stacked split layout: trace tree fills space, inspector sizes to content (up to 50%) -->
        <div class="flex min-h-0 flex-1 flex-col divide-y divide-border">
          <app-factory-trace-tree
            class="min-h-0 flex-1"
            [traces]="filteredTraces()"
            [selectedId]="selectedId()"
            (selectNode)="onSelect($event)"
          />
          <app-factory-trace-inspector
            class="max-h-[50%] shrink-0"
            [selection]="effectiveSelection()"
          />
        </div>
      }
    }
  `,
})
export class FactoryTracePanelComponent {
  readonly traces = input<readonly FactoryTrace[]>([]);
  readonly turnMetrics = input<readonly FactoryTurnTelemetry[]>([]);
  readonly checkpoints = input<readonly FactoryCheckpointRecord[]>([]);
  readonly isRunning = input<boolean>(false);
  readonly focusTraceId = input<string | null>(null);

  protected readonly roleFilters = ROLE_FILTERS;
  protected readonly roleShort = roleShortLabel;

  protected readonly statusFilter = signal<FactoryTraceStatusFilter>('all');
  protected readonly roleFilter = signal<FactoryRole | 'all'>('all');

  private readonly explicitSelection = signal<{
    readonly kind: 'trace' | 'span';
    readonly traceId: string;
    readonly spanId?: string;
  } | null>(null);

  constructor() {
    effect(() => {
      const targetId = this.focusTraceId();
      if (targetId) {
        this.statusFilter.set('all');
        this.roleFilter.set('all');
        this.explicitSelection.set({ kind: 'trace', traceId: targetId });
      }
    });
  }

  protected readonly errorCount = computed(() =>
    this.traces().filter(hasFactoryTraceError).length,
  );

  protected readonly totalSpans = computed(() =>
    this.traces().reduce((sum, t) => sum + t.spans.length, 0),
  );

  protected readonly filteredTraces = computed<readonly FactoryTrace[]>(() => {
    let list = this.traces();
    if (this.statusFilter() === 'errors') {
      list = list.filter(hasFactoryTraceError);
    }
    const role = this.roleFilter();
    if (role !== 'all') {
      list = list.filter(
        (t) => t.role === role || t.spans.some((s) => s.role === role),
      );
    }
    return list;
  });

  protected readonly effectiveSelection = computed<FactoryTraceSelection | null>(() => {
    const visible = this.filteredTraces();
    if (visible.length === 0) return null;

    const explicit = this.explicitSelection();
    if (explicit) {
      const trace = visible.find((t) => t.id === explicit.traceId);
      if (trace) {
        if (explicit.kind === 'span' && explicit.spanId) {
          const span = trace.spans.find((s) => s.id === explicit.spanId);
          if (span) return { kind: 'span', trace, span };
        }
        return { kind: 'trace', trace };
      }
    }

    const latest = visible[visible.length - 1];
    return latest ? { kind: 'trace', trace: latest } : null;
  });

  protected readonly selectedId = computed<string | null>(() => {
    const sel = this.effectiveSelection();
    if (!sel) return null;
    return sel.kind === 'span' ? sel.span.id : sel.trace.id;
  });

  protected onSelect(selection: FactoryTraceSelection): void {
    this.explicitSelection.set({
      kind: selection.kind,
      traceId: selection.trace.id,
      ...(selection.kind === 'span' ? { spanId: selection.span.id } : {}),
    });
  }
}
