import { Component, computed, ElementRef, inject, input, output, signal } from '@angular/core';
import {
  LucideActivity,
  LucideArchiveRestore,
  LucideBan,
  LucideBrain,
  LucideCheckCircle2,
  LucideChevronDown,
  LucideChevronRight,
  LucideClock,
  LucideCpu,
  LucideDatabase,
  LucideFileText,
  LucideLayers,
  LucideLoader2,
  LucideSearch,
  LucideSkipForward,
  LucideWrench,
  LucideXCircle,
} from '@lucide/angular';
import { LkIcon } from '../../../../components/ui/icon/icon';
import type { ChatTrace, ChatTraceSpan, ChatTraceSpanKind, ChatTraceStatus } from '../../chat.models';

export type TraceSelection =
  | { readonly kind: 'trace'; readonly trace: ChatTrace }
  | { readonly kind: 'span'; readonly trace: ChatTrace; readonly span: ChatTraceSpan };

interface SpanRow {
  readonly span: ChatTraceSpan;
  readonly depth: number;
  readonly hasChildren: boolean;
  readonly parentNodeId: string;
}

interface VisibleTreeNode {
  readonly id: string;
  readonly type: 'trace' | 'span';
  readonly trace: ChatTrace;
  readonly span?: ChatTraceSpan;
  readonly parentId?: string;
  readonly hasChildren: boolean;
  readonly firstChildId?: string;
}

export function formatTraceDuration(ms: number | undefined): string {
  if (ms === undefined || Number.isNaN(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export function statusLabel(status: ChatTraceStatus): string {
  switch (status) {
    case 'success':
      return 'Success';
    case 'error':
      return 'Error';
    case 'aborted':
      return 'Aborted';
    case 'running':
      return 'Running';
    case 'skipped':
      return 'Skipped';
  }
}

export function statusBadgeClasses(status: ChatTraceStatus): string {
  switch (status) {
    case 'success':
      return 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
    case 'error':
      return 'border-destructive/30 bg-destructive/15 text-destructive';
    case 'aborted':
      return 'border-amber-500/30 bg-amber-500/15 text-amber-800 dark:text-amber-300';
    case 'running':
      return 'border-sky-500/30 bg-sky-500/15 text-sky-700 dark:text-sky-300';
    case 'skipped':
      return 'border-border bg-muted text-muted-foreground';
  }
}

export function isToolCallSpan(span: ChatTraceSpan): boolean {
  if (span.kind === 'memory_tool') return true;
  if (span.kind === 'search') {
    const mode = (span.input as Readonly<Record<string, unknown>> | null | undefined)?.['mode'];
    return mode === 'tool';
  }
  return false;
}

export function spanKindLabel(kind: ChatTraceSpanKind): string {
  switch (kind) {
    case 'init':
      return 'ENGINE';
    case 'rag':
      return 'RAG';
    case 'search':
      return 'SEARCH';
    case 'prompt':
      return 'PROMPT';
    case 'generation':
      return 'LLM';
    case 'compaction':
      return 'COMPACT';
    case 'memory_load':
      return 'MEM_LOAD';
    case 'memory_tool':
      return 'MEM_TOOL';
    case 'memory_evict':
      return 'MEM_EVICT';
    case 'heartbeat':
      return 'HEARTBEAT';
    case 'research_keywords':
      return 'KEYWORDS';
    case 'research_rerank':
      return 'RERANK';
    case 'research_plan':
      return 'PLAN';
  }
}

function buildSpanChildrenMap(spans: readonly ChatTraceSpan[]): Map<string | null, ChatTraceSpan[]> {
  const knownIds = new Set(spans.map((s) => s.id));
  const childrenMap = new Map<string | null, ChatTraceSpan[]>();
  for (const span of spans) {
    const parentKey = span.parentSpanId && knownIds.has(span.parentSpanId) ? span.parentSpanId : null;
    const list = childrenMap.get(parentKey);
    if (list) {
      list.push(span);
    } else {
      childrenMap.set(parentKey, [span]);
    }
  }
  return childrenMap;
}

@Component({
  selector: 'app-chat-trace-tree',
  imports: [LkIcon],
  host: {
    class: 'flex min-h-0 flex-1 flex-col overflow-y-auto',
  },
  template: `
    <ul
      role="tree"
      aria-label="Execution traces"
      class="flex flex-col gap-1 p-2"
      (keydown)="onTreeKeydown($event)"
    >
      @for (trace of traces(); track trace.id) {
        <li
          role="treeitem"
          [attr.aria-level]="1"
          [attr.data-node-id]="trace.id"
          [attr.aria-expanded]="trace.spans.length > 0 ? isExpanded(trace.id) : null"
          [attr.aria-selected]="selectedId() === trace.id"
          [attr.tabindex]="effectiveFocusedId() === trace.id ? 0 : -1"
          (click)="onTraceClick($event, trace)"
          class="group rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <div
            class="flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-left transition-colors"
            [class]="
              selectedId() === trace.id
                ? 'border-border bg-accent text-accent-foreground'
                : 'border-transparent hover:bg-muted/60'
            "
          >
            @if (trace.spans.length > 0) {
              <button
                type="button"
                tabindex="-1"
                [attr.aria-label]="isExpanded(trace.id) ? 'Collapse spans' : 'Expand spans'"
                (click)="toggleExpand($event, trace.id)"
                class="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                @if (isExpanded(trace.id)) {
                  <lk-icon [icon]="ChevronDownIcon" size="xs" />
                } @else {
                  <lk-icon [icon]="ChevronRightIcon" size="xs" />
                }
              </button>
            } @else {
              <span class="size-5 shrink-0"></span>
            }

            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-2">
                <span class="truncate text-xs font-medium text-foreground">
                  {{ trace.name }}
                </span>
                <span
                  class="inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium"
                  [class]="statusBadgeClasses(trace.status)"
                >
                  @switch (trace.status) {
                    @case ('success') {
                      <lk-icon [icon]="CheckIcon" size="xs" class="size-3" />
                    }
                    @case ('error') {
                      <lk-icon [icon]="ErrorIcon" size="xs" class="size-3" />
                    }
                    @case ('aborted') {
                      <lk-icon [icon]="AbortedIcon" size="xs" class="size-3" />
                    }
                    @case ('running') {
                      <lk-icon [icon]="LoaderIcon" size="xs" class="size-3 animate-spin" />
                    }
                  }
                  {{ statusLabel(trace.status) }}
                </span>
              </div>

              <div class="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground">
                @if (trace.modelName || trace.modelId) {
                  <span class="truncate">{{ trace.modelName ?? trace.modelId }}</span>
                }
                <span class="inline-flex items-center gap-1 tabular-nums">
                  <lk-icon [icon]="ClockIcon" size="xs" class="size-3" />
                  {{ formatTraceDuration(trace.durationMs) }}
                </span>
                @if (trace.tokensGenerated) {
                  <span class="tabular-nums">{{ trace.tokensGenerated }} tok</span>
                }
                @if (trace.spans.length > 0) {
                  <span class="tabular-nums">{{ trace.spans.length }} spans</span>
                }
              </div>
            </div>
          </div>

          @if (trace.spans.length > 0 && isExpanded(trace.id)) {
            <ul role="group" class="mt-1 ml-5 flex flex-col gap-0.5 border-l border-border pl-2">
              @for (row of spanRowsForTrace(trace); track row.span.id) {
                <li
                  role="treeitem"
                  [attr.aria-level]="row.depth + 2"
                  [attr.aria-expanded]="row.hasChildren ? isExpanded(row.span.id) : null"
                  [attr.data-node-id]="row.span.id"
                  [attr.aria-selected]="selectedId() === row.span.id"
                  [attr.tabindex]="effectiveFocusedId() === row.span.id ? 0 : -1"
                  [style.margin-left.px]="row.depth * 14"
                  (click)="onSpanClick($event, trace, row.span)"
                  class="flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  [class]="
                    selectedId() === row.span.id
                      ? 'border-border bg-accent text-accent-foreground'
                      : 'border-transparent hover:bg-muted/60'
                  "
                >
                  <div class="flex min-w-0 items-center gap-1.5">
                    @if (row.hasChildren) {
                      <button
                        type="button"
                        tabindex="-1"
                        [attr.aria-label]="isExpanded(row.span.id) ? 'Collapse child spans' : 'Expand child spans'"
                        (click)="toggleExpand($event, row.span.id)"
                        class="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        @if (isExpanded(row.span.id)) {
                          <lk-icon [icon]="ChevronDownIcon" size="xs" class="size-3" />
                        } @else {
                          <lk-icon [icon]="ChevronRightIcon" size="xs" class="size-3" />
                        }
                      </button>
                    }
                    @switch (row.span.kind) {
                      @case ('init') {
                        <lk-icon [icon]="CpuIcon" size="xs" class="text-muted-foreground" />
                      }
                      @case ('rag') {
                        <lk-icon [icon]="DatabaseIcon" size="xs" class="text-muted-foreground" />
                      }
                      @case ('search') {
                        @if (isToolCallSpan(row.span)) {
                          <lk-icon
                            [icon]="WrenchIcon"
                            size="xs"
                            class="text-muted-foreground"
                            data-testid="span-tool-icon"
                          />
                        } @else {
                          <lk-icon [icon]="SearchIcon" size="xs" class="text-muted-foreground" />
                        }
                      }
                      @case ('prompt') {
                        <lk-icon [icon]="FileTextIcon" size="xs" class="text-muted-foreground" />
                      }
                      @case ('compaction') {
                        <lk-icon [icon]="LayersIcon" size="xs" class="text-muted-foreground" />
                      }
                      @case ('memory_load') {
                        <lk-icon [icon]="BrainIcon" size="xs" class="text-muted-foreground" />
                      }
                      @case ('memory_tool') {
                        <lk-icon
                          [icon]="WrenchIcon"
                          size="xs"
                          class="text-muted-foreground"
                          data-testid="span-tool-icon"
                        />
                      }
                      @case ('memory_evict') {
                        <lk-icon [icon]="ArchiveIcon" size="xs" class="text-muted-foreground" />
                      }
                      @case ('heartbeat') {
                        <lk-icon [icon]="ActivityIcon" size="xs" class="text-muted-foreground" />
                      }
                      @default {
                        <lk-icon [icon]="CpuIcon" size="xs" class="text-muted-foreground" />
                      }
                    }
                    <span class="rounded bg-muted px-1 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                      {{ spanKindLabel(row.span.kind) }}
                    </span>
                    <span class="truncate text-xs text-foreground">{{ row.span.name }}</span>
                  </div>

                  <div class="flex shrink-0 items-center gap-1.5">
                    <span class="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {{ formatTraceDuration(row.span.durationMs) }}
                    </span>
                    <span
                      class="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium"
                      [class]="statusBadgeClasses(row.span.status)"
                    >
                      @switch (row.span.status) {
                        @case ('success') {
                          <lk-icon [icon]="CheckIcon" size="xs" class="size-2.5" />
                        }
                        @case ('error') {
                          <lk-icon [icon]="ErrorIcon" size="xs" class="size-2.5" />
                        }
                        @case ('aborted') {
                          <lk-icon [icon]="AbortedIcon" size="xs" class="size-2.5" />
                        }
                        @case ('running') {
                          <lk-icon [icon]="LoaderIcon" size="xs" class="size-2.5 animate-spin" />
                        }
                        @case ('skipped') {
                          <lk-icon [icon]="SkippedIcon" size="xs" class="size-2.5" />
                        }
                      }
                      {{ statusLabel(row.span.status) }}
                    </span>
                  </div>
                </li>
              }
            </ul>
          }
        </li>
      }
    </ul>
  `,
})
export class ChatTraceTreeComponent {
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly traces = input.required<readonly ChatTrace[]>();
  readonly selectedId = input<string | null>(null);
  readonly selectNode = output<TraceSelection>();

  private readonly collapsedIds = signal<ReadonlySet<string>>(new Set());
  private readonly focusedId = signal<string | null>(null);

  protected readonly ChevronDownIcon = LucideChevronDown;
  protected readonly ChevronRightIcon = LucideChevronRight;
  protected readonly CheckIcon = LucideCheckCircle2;
  protected readonly ErrorIcon = LucideXCircle;
  protected readonly AbortedIcon = LucideBan;
  protected readonly LoaderIcon = LucideLoader2;
  protected readonly SkippedIcon = LucideSkipForward;
  protected readonly ClockIcon = LucideClock;
  protected readonly CpuIcon = LucideCpu;
  protected readonly DatabaseIcon = LucideDatabase;
  protected readonly SearchIcon = LucideSearch;
  protected readonly FileTextIcon = LucideFileText;
  protected readonly LayersIcon = LucideLayers;
  protected readonly BrainIcon = LucideBrain;
  protected readonly WrenchIcon = LucideWrench;
  protected readonly ArchiveIcon = LucideArchiveRestore;
  protected readonly ActivityIcon = LucideActivity;

  protected readonly formatTraceDuration = formatTraceDuration;
  protected readonly statusLabel = statusLabel;
  protected readonly statusBadgeClasses = statusBadgeClasses;
  protected readonly spanKindLabel = spanKindLabel;
  protected readonly isToolCallSpan = isToolCallSpan;

  private readonly visibleNodes = computed<readonly VisibleTreeNode[]>(() => {
    const nodes: VisibleTreeNode[] = [];
    for (const trace of this.traces()) {
      const childrenMap = buildSpanChildrenMap(trace.spans);
      const topLevel = childrenMap.get(null) ?? [];
      nodes.push({
        id: trace.id,
        type: 'trace',
        trace,
        hasChildren: topLevel.length > 0,
        firstChildId: topLevel[0]?.id,
      });
      if (topLevel.length > 0 && this.isExpanded(trace.id)) {
        const pushSpans = (parentKey: string | null, parentNodeId: string): void => {
          const list = childrenMap.get(parentKey) ?? [];
          for (const span of list) {
            const subChildren = childrenMap.get(span.id) ?? [];
            nodes.push({
              id: span.id,
              type: 'span',
              trace,
              span,
              parentId: parentNodeId,
              hasChildren: subChildren.length > 0,
              firstChildId: subChildren[0]?.id,
            });
            if (subChildren.length > 0 && this.isExpanded(span.id)) {
              pushSpans(span.id, span.id);
            }
          }
        };
        pushSpans(null, trace.id);
      }
    }
    return nodes;
  });

  protected readonly effectiveFocusedId = computed<string | null>(() => {
    const current = this.focusedId();
    const nodes = this.visibleNodes();
    if (current && nodes.some((n) => n.id === current)) return current;
    const selected = this.selectedId();
    if (selected && nodes.some((n) => n.id === selected)) return selected;
    return nodes[0]?.id ?? null;
  });

  protected spanRowsForTrace(trace: ChatTrace): readonly SpanRow[] {
    const childrenMap = buildSpanChildrenMap(trace.spans);
    const rows: SpanRow[] = [];
    const visit = (parentKey: string | null, parentNodeId: string, depth: number): void => {
      const list = childrenMap.get(parentKey) ?? [];
      for (const span of list) {
        const subChildren = childrenMap.get(span.id) ?? [];
        rows.push({
          span,
          depth,
          hasChildren: subChildren.length > 0,
          parentNodeId,
        });
        if (subChildren.length > 0 && this.isExpanded(span.id)) {
          visit(span.id, span.id, depth + 1);
        }
      }
    };
    visit(null, trace.id, 0);
    return rows;
  }

  protected isExpanded(nodeId: string): boolean {
    return !this.collapsedIds().has(nodeId);
  }

  protected toggleExpand(event: MouseEvent, nodeId: string): void {
    event.stopPropagation();
    this.setExpanded(nodeId, !this.isExpanded(nodeId));
  }

  protected onTraceClick(event: MouseEvent, trace: ChatTrace): void {
    event.stopPropagation();
    this.focusedId.set(trace.id);
    this.selectNode.emit({ kind: 'trace', trace });
  }

  protected onSpanClick(event: MouseEvent, trace: ChatTrace, span: ChatTraceSpan): void {
    event.stopPropagation();
    this.focusedId.set(span.id);
    this.selectNode.emit({ kind: 'span', trace, span });
  }

  protected onTreeKeydown(event: KeyboardEvent): void {
    const nodes = this.visibleNodes();
    if (nodes.length === 0) return;

    const currentId = this.effectiveFocusedId();
    const currentIndex = Math.max(
      0,
      nodes.findIndex((n) => n.id === currentId),
    );
    const current = nodes[currentIndex];
    if (!current) return;

    switch (event.key) {
      case 'ArrowDown': {
        event.preventDefault();
        const next = nodes[Math.min(nodes.length - 1, currentIndex + 1)];
        if (next) this.focusNode(next.id);
        break;
      }
      case 'ArrowUp': {
        event.preventDefault();
        const prev = nodes[Math.max(0, currentIndex - 1)];
        if (prev) this.focusNode(prev.id);
        break;
      }
      case 'Home': {
        event.preventDefault();
        const first = nodes[0];
        if (first) this.focusNode(first.id);
        break;
      }
      case 'End': {
        event.preventDefault();
        const last = nodes[nodes.length - 1];
        if (last) this.focusNode(last.id);
        break;
      }
      case 'ArrowRight': {
        if (current.hasChildren) {
          event.preventDefault();
          if (!this.isExpanded(current.id)) {
            this.setExpanded(current.id, true);
          } else if (current.firstChildId) {
            this.focusNode(current.firstChildId);
          }
        }
        break;
      }
      case 'ArrowLeft': {
        event.preventDefault();
        if (current.hasChildren && this.isExpanded(current.id)) {
          this.setExpanded(current.id, false);
        } else if (current.parentId) {
          this.focusNode(current.parentId);
        }
        break;
      }
      case 'Enter':
      case ' ': {
        event.preventDefault();
        if (current.type === 'trace') {
          this.selectNode.emit({ kind: 'trace', trace: current.trace });
        } else if (current.span) {
          this.selectNode.emit({ kind: 'span', trace: current.trace, span: current.span });
        }
        break;
      }
    }
  }

  private setExpanded(nodeId: string, expanded: boolean): void {
    this.collapsedIds.update((prev) => {
      const next = new Set(prev);
      if (expanded) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  }

  private focusNode(nodeId: string): void {
    this.focusedId.set(nodeId);
    queueMicrotask(() => {
      const el = this.hostRef.nativeElement.querySelector<HTMLElement>(
        `[data-node-id="${nodeId}"]`,
      );
      el?.focus();
    });
  }
}
