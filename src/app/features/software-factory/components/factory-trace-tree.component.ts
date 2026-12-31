import { Component, computed, ElementRef, inject, input, output, signal } from '@angular/core';
import {
  LucideActivity,
  LucideBan,
  LucideBookmark,
  LucideBookOpen,
  LucideCheckCircle2,
  LucideChevronDown,
  LucideChevronRight,
  LucideClock,
  LucideCpu,
  LucideFileCode2,
  LucideLayers,
  LucideLoader2,
  LucideSearch,
  LucideShieldAlert,
  LucideShieldCheck,
  LucideSkipForward,
  LucideWrench,
  LucideXCircle,
} from '@lucide/angular';
import { LkIcon } from '../../../components/ui/icon/icon';
import type {
  FactoryTrace,
  FactoryTraceSpan,
  FactoryTraceSpanKind,
  FactoryTraceStatus,
} from '../../../services/software-factory/factory.types';
import {
  factorySpanKindLabel,
  formatFactoryDuration,
  roleShortLabel,
} from '../../../services/software-factory/factory-trace.utils';

export type FactoryTraceSelection =
  | { readonly kind: 'trace'; readonly trace: FactoryTrace }
  | { readonly kind: 'span'; readonly trace: FactoryTrace; readonly span: FactoryTraceSpan };

interface VisibleNode {
  readonly id: string;
  readonly type: 'trace' | 'span';
  readonly trace: FactoryTrace;
  readonly span?: FactoryTraceSpan;
  readonly parentId?: string;
  readonly hasChildren: boolean;
  readonly firstChildId?: string;
}

export function factoryTraceStatusLabel(status: FactoryTraceStatus): string {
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

export function factoryTraceStatusClasses(status: FactoryTraceStatus): string {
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

@Component({
  selector: 'app-factory-trace-tree',
  imports: [LkIcon],
  host: {
    class: 'flex min-h-0 flex-1 flex-col overflow-y-auto',
  },
  template: `
    <ul
      role="tree"
      aria-label="Software Factory execution traces"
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
            class="flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 text-left transition-colors"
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
                <lk-icon [icon]="isExpanded(trace.id) ? ChevronDownIcon : ChevronRightIcon" size="xs" />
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
                  class="inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium"
                  [class]="statusClasses(trace.status)"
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

              <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                <span class="rounded bg-muted px-1 py-0 font-mono text-[10px] text-foreground">
                  {{ roleShort(trace.role) }}
                </span>
                <span class="inline-flex items-center gap-0.5 tabular-nums">
                  <lk-icon [icon]="ClockIcon" size="xs" class="size-3" />
                  {{ formatDuration(trace.durationMs) }}
                </span>
                @if (trace.outputTokens) {
                  <span class="tabular-nums">{{ trace.outputTokens }} tok</span>
                }
                @if (trace.spans.length > 0) {
                  <span class="tabular-nums">{{ trace.spans.length }} spans</span>
                }
              </div>
            </div>
          </div>

          @if (trace.spans.length > 0 && isExpanded(trace.id)) {
            <ul role="group" class="mt-1 ml-4 flex flex-col gap-0.5 border-l border-border pl-2">
              @for (span of trace.spans; track span.id) {
                <li
                  role="treeitem"
                  [attr.aria-level]="2"
                  [attr.data-node-id]="span.id"
                  [attr.aria-selected]="selectedId() === span.id"
                  [attr.tabindex]="effectiveFocusedId() === span.id ? 0 : -1"
                  (click)="onSpanClick($event, trace, span)"
                  class="flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2 py-1 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  [class]="
                    selectedId() === span.id
                      ? 'border-border bg-accent text-accent-foreground'
                      : 'border-transparent hover:bg-muted/60'
                  "
                >
                  <div class="flex min-w-0 items-center gap-1.5">
                    <lk-icon
                      [icon]="spanIcon(span.kind)"
                      size="xs"
                      class="size-3 shrink-0 text-muted-foreground"
                    />
                    <span
                      class="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-[9px] font-medium text-muted-foreground"
                    >
                      {{ spanKindLabel(span.kind) }}
                    </span>
                    <span class="truncate text-xs text-foreground">{{ span.name }}</span>
                  </div>

                  <div class="flex shrink-0 items-center gap-1.5">
                    <span class="font-mono text-[10px] text-muted-foreground tabular-nums">
                      {{ formatDuration(span.durationMs) }}
                    </span>
                    @switch (span.status) {
                      @case ('success') {
                        <lk-icon [icon]="CheckIcon" size="xs" class="size-3 text-emerald-600 dark:text-emerald-400" />
                      }
                      @case ('error') {
                        <lk-icon [icon]="ErrorIcon" size="xs" class="size-3 text-destructive" />
                      }
                      @case ('running') {
                        <lk-icon [icon]="LoaderIcon" size="xs" class="size-3 animate-spin text-sky-600 dark:text-sky-400" />
                      }
                      @case ('aborted') {
                        <lk-icon [icon]="AbortedIcon" size="xs" class="size-3 text-amber-600 dark:text-amber-400" />
                      }
                      @case ('skipped') {
                        <lk-icon [icon]="SkipIcon" size="xs" class="size-3 text-muted-foreground" />
                      }
                    }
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
export class FactoryTraceTreeComponent {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly traces = input<readonly FactoryTrace[]>([]);
  readonly selectedId = input<string | null>(null);
  readonly selectNode = output<FactoryTraceSelection>();

  protected readonly AbortedIcon = LucideBan;
  protected readonly CheckIcon = LucideCheckCircle2;
  protected readonly ChevronDownIcon = LucideChevronDown;
  protected readonly ChevronRightIcon = LucideChevronRight;
  protected readonly ClockIcon = LucideClock;
  protected readonly ErrorIcon = LucideXCircle;
  protected readonly LoaderIcon = LucideLoader2;
  protected readonly SkipIcon = LucideSkipForward;

  protected readonly formatDuration = formatFactoryDuration;
  protected readonly spanKindLabel = factorySpanKindLabel;
  protected readonly roleShort = roleShortLabel;
  protected readonly statusLabel = factoryTraceStatusLabel;
  protected readonly statusClasses = factoryTraceStatusClasses;

  private readonly collapsedIds = signal<ReadonlySet<string>>(new Set());
  private readonly focusedId = signal<string | null>(null);

  protected readonly visibleNodes = computed<readonly VisibleNode[]>(() => {
    const nodes: VisibleNode[] = [];
    for (const trace of this.traces()) {
      const hasChildren = trace.spans.length > 0;
      nodes.push({
        id: trace.id,
        type: 'trace',
        trace,
        hasChildren,
        firstChildId: hasChildren ? trace.spans[0].id : undefined,
      });
      if (hasChildren && this.isExpanded(trace.id)) {
        for (const span of trace.spans) {
          nodes.push({
            id: span.id,
            type: 'span',
            trace,
            span,
            parentId: trace.id,
            hasChildren: false,
          });
        }
      }
    }
    return nodes;
  });

  protected readonly effectiveFocusedId = computed<string | null>(() => {
    const nodes = this.visibleNodes();
    if (nodes.length === 0) return null;
    const focused = this.focusedId();
    if (focused && nodes.some((n) => n.id === focused)) return focused;
    const selected = this.selectedId();
    if (selected && nodes.some((n) => n.id === selected)) return selected;
    return nodes[0].id;
  });

  protected isExpanded(id: string): boolean {
    return !this.collapsedIds().has(id);
  }

  protected toggleExpand(event: Event, id: string): void {
    event.stopPropagation();
    this.collapsedIds.update((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected onTraceClick(event: Event, trace: FactoryTrace): void {
    event.stopPropagation();
    this.focusedId.set(trace.id);
    this.selectNode.emit({ kind: 'trace', trace });
  }

  protected onSpanClick(event: Event, trace: FactoryTrace, span: FactoryTraceSpan): void {
    event.stopPropagation();
    this.focusedId.set(span.id);
    this.selectNode.emit({ kind: 'span', trace, span });
  }

  protected spanIcon(kind: FactoryTraceSpanKind) {
    switch (kind) {
      case 'capability_hydration':
        return LucideWrench;
      case 'context_pack':
        return LucideLayers;
      case 'research_tool':
        return LucideBookOpen;
      case 'rlm_inspect':
        return LucideSearch;
      case 'llm_turn':
        return LucideCpu;
      case 'file_op':
        return LucideFileCode2;
      case 'verification':
        return LucideShieldCheck;
      case 'guardrail':
        return LucideShieldAlert;
      case 'checkpoint':
        return LucideBookmark;
      default:
        return LucideActivity;
    }
  }

  protected onTreeKeydown(event: KeyboardEvent): void {
    const nodes = this.visibleNodes();
    if (nodes.length === 0) return;
    const currentId = this.effectiveFocusedId();
    const idx = Math.max(0, nodes.findIndex((n) => n.id === currentId));
    const current = nodes[idx];

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.focusNode(nodes[Math.min(nodes.length - 1, idx + 1)]);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.focusNode(nodes[Math.max(0, idx - 1)]);
    } else if (event.key === 'Home') {
      event.preventDefault();
      this.focusNode(nodes[0]);
    } else if (event.key === 'End') {
      event.preventDefault();
      this.focusNode(nodes[nodes.length - 1]);
    } else if (event.key === 'ArrowRight' && current.hasChildren) {
      event.preventDefault();
      if (!this.isExpanded(current.id)) {
        this.toggleExpand(event, current.id);
      } else if (current.firstChildId) {
        const child = nodes.find((n) => n.id === current.firstChildId);
        if (child) this.focusNode(child);
      }
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      if (current.hasChildren && this.isExpanded(current.id)) {
        this.toggleExpand(event, current.id);
      } else if (current.parentId) {
        const parent = nodes.find((n) => n.id === current.parentId);
        if (parent) this.focusNode(parent);
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.emitSelection(current);
    }
  }

  private focusNode(node: VisibleNode): void {
    this.focusedId.set(node.id);
    this.emitSelection(node);
    const target = this.el.nativeElement.querySelector<HTMLElement>(
      `[data-node-id="${CSS.escape(node.id)}"]`,
    );
    target?.focus();
  }

  private emitSelection(node: VisibleNode): void {
    if (node.type === 'span' && node.span) {
      this.selectNode.emit({ kind: 'span', trace: node.trace, span: node.span });
    } else {
      this.selectNode.emit({ kind: 'trace', trace: node.trace });
    }
  }
}
