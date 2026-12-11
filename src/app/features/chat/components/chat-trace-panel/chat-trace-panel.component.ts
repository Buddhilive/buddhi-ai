import { Component, computed, input, signal } from '@angular/core';
import type { ChatTrace } from '../../chat.models';
import { ChatTraceInspectorComponent } from './chat-trace-inspector.component';
import { ChatTraceTreeComponent, type TraceSelection } from './chat-trace-tree.component';

export type TraceStatusFilter = 'all' | 'errors';

function hasTraceError(trace: ChatTrace): boolean {
  if (trace.status === 'error') return true;
  return trace.spans.some((s) => s.status === 'error');
}

@Component({
  selector: 'app-chat-trace-panel',
  imports: [ChatTraceTreeComponent, ChatTraceInspectorComponent],
  host: {
    class: 'flex min-h-0 flex-1 flex-col bg-background text-foreground',
  },
  template: `
    @if (traces().length === 0) {
      <div class="flex min-h-0 flex-1 flex-col p-4">
        <div
          data-testid="trace-empty-state"
          class="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-border p-8 text-center"
        >
          <p class="text-sm font-medium text-foreground">No execution traces yet</p>
          <p class="mt-1 max-w-md text-xs text-muted-foreground">
            Send a prompt in the Chat tab to inspect engine initialization, RAG retrieval, prompt
            assembly, generation latency, and any errors here.
          </p>
        </div>
      </div>
    } @else {
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-2">
        <div class="flex items-center gap-2 text-xs text-muted-foreground">
          <span class="font-medium text-foreground tabular-nums">
            {{ filteredTraces().length }}
          </span>
          <span>{{ filteredTraces().length === 1 ? 'trace' : 'traces' }}</span>
          @if (isStreaming()) {
            <span class="rounded border border-sky-500/30 bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">
              Live
            </span>
          }
        </div>

        <div class="flex items-center gap-1" role="group" aria-label="Filter traces by status">
          <button
            type="button"
            data-testid="trace-filter-all"
            [attr.aria-pressed]="filter() === 'all'"
            (click)="filter.set('all')"
            class="rounded-md border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            [class]="
              filter() === 'all'
                ? 'border-border bg-accent text-accent-foreground'
                : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground'
            "
          >
            All ({{ traces().length }})
          </button>
          <button
            type="button"
            data-testid="trace-filter-errors"
            [attr.aria-pressed]="filter() === 'errors'"
            (click)="filter.set('errors')"
            class="rounded-md border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            [class]="
              filter() === 'errors'
                ? 'border-destructive/30 bg-destructive/15 text-destructive'
                : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground'
            "
          >
            Errors ({{ errorCount() }})
          </button>
        </div>
      </div>

      @if (filteredTraces().length === 0) {
        <div class="flex flex-1 items-center justify-center p-8 text-xs text-muted-foreground">
          No error traces in this thread.
        </div>
      } @else {
        <div class="grid min-h-0 flex-1 grid-cols-1 divide-y divide-border md:grid-cols-[minmax(280px,38%)_1fr] md:divide-x md:divide-y-0">
          <app-chat-trace-tree
            [traces]="filteredTraces()"
            [selectedId]="selectedId()"
            (selectNode)="onSelect($event)"
          />
          <app-chat-trace-inspector [selection]="effectiveSelection()" />
        </div>
      }
    }
  `,
})
export class ChatTracePanelComponent {
  readonly traces = input<readonly ChatTrace[]>([]);
  readonly isStreaming = input<boolean>(false);

  protected readonly filter = signal<TraceStatusFilter>('all');
  private readonly explicitSelection = signal<{
    readonly kind: 'trace' | 'span';
    readonly traceId: string;
    readonly spanId?: string;
  } | null>(null);

  protected readonly errorCount = computed(() =>
    this.traces().filter(hasTraceError).length,
  );

  protected readonly filteredTraces = computed<readonly ChatTrace[]>(() => {
    const all = this.traces();
    if (this.filter() === 'errors') {
      return all.filter(hasTraceError);
    }
    return all;
  });

  protected readonly effectiveSelection = computed<TraceSelection | null>(() => {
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

  protected onSelect(selection: TraceSelection): void {
    this.explicitSelection.set({
      kind: selection.kind,
      traceId: selection.trace.id,
      ...(selection.kind === 'span' ? { spanId: selection.span.id } : {}),
    });
  }
}
