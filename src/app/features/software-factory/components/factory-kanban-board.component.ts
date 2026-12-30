import { Component, computed, input, output, signal } from '@angular/core';
import {
  LucideAlertCircle,
  LucideCheckCircle2,
  LucideClock,
  LucideFileCode2,
  LucideKanban,
  LucideMessageSquare,
  LucidePlay,
  LucideRotateCcw,
} from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkButton } from '../../../components/ui/button';
import { LkIcon } from '../../../components/ui/icon/icon';
import {
  FACTORY_ROLE_LABELS,
  type FactoryRole,
  type FactoryTaskRecord,
  type FactoryTaskStatus,
} from '../../../services/software-factory/factory.types';

interface KanbanColumnDef {
  readonly status: FactoryTaskStatus;
  readonly label: string;
  readonly accentClass: string;
}

const KANBAN_COLUMNS: readonly KanbanColumnDef[] = [
  { status: 'todo', label: 'To Do', accentClass: 'bg-slate-400' },
  { status: 'in_progress', label: 'In Progress', accentClass: 'bg-indigo-500' },
  { status: 'in_review', label: 'In Review', accentClass: 'bg-amber-500' },
  { status: 'done', label: 'Done', accentClass: 'bg-emerald-500' },
  { status: 'blocked', label: 'Blocked', accentClass: 'bg-destructive' },
];

const ROLE_DOT_CLASS: Readonly<Record<FactoryRole, string>> = {
  business_analyst: 'bg-sky-500',
  product_manager: 'bg-amber-500',
  architect: 'bg-teal-500',
  engineer: 'bg-indigo-500',
  qa_engineer: 'bg-pink-500',
};

@Component({
  selector: 'app-factory-kanban-board',
  imports: [LkBadge, LkButton, LkIcon],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background',
  },
  template: `
    <!-- Board Header -->
    <div
      class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-3 py-2"
    >
      <div class="flex items-center gap-2 text-xs">
        <lk-icon [icon]="KanbanIcon" size="xs" class="text-primary" />
        <span class="font-semibold">PM Kanban Board</span>
        <span lkBadge variant="secondary" class="text-[10px] tabular-nums">
          {{ doneCount() }} / {{ tasks().length }} done
        </span>
      </div>

      <div class="flex items-center gap-1.5">
        @if (pendingCount() > 0 && !isRunning()) {
          <button
            lkButton
            type="button"
            size="sm"
            class="h-7 gap-1 px-2 text-[11px]"
            (click)="runPendingTasks.emit()"
          >
            <lk-icon [icon]="PlayIcon" size="xs" />
            <span>Run {{ pendingCount() }} Pending</span>
          </button>
        }

        <select
          aria-label="Filter Kanban by role"
          class="h-7 rounded-md border border-input bg-background px-2 text-[11px] outline-none focus-visible:border-ring"
          [value]="roleFilter()"
          (change)="roleFilter.set($any($event.target).value)"
        >
          <option value="all">All Roles</option>
          <option value="business_analyst">Business Analyst</option>
          <option value="product_manager">Product Manager</option>
          <option value="architect">Architect</option>
          <option value="engineer">Engineer</option>
          <option value="qa_engineer">QA Engineer</option>
        </select>
      </div>
    </div>

    <!-- Board Body -->
    <div class="min-h-0 flex-1 overflow-y-auto p-3">
      @if (tasks().length === 0) {
        <div
          class="flex h-full flex-col items-center justify-center rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground"
        >
          <lk-icon [icon]="KanbanIcon" size="md" class="mb-2 text-primary/60" />
          <p class="font-medium text-foreground">No Kanban Tasks Yet</p>
          <p class="mt-1 max-w-xs">
            Start the build or send instructions in <strong>PM Chat</strong>. The Project Manager
            will decompose the plan into tracked tasks and agents will update their status here.
          </p>
        </div>
      } @else {
        <div class="space-y-3">
          @for (col of visibleColumns(); track col.status) {
            <section class="rounded-lg border border-border bg-muted/15">
              <header
                class="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-1.5 text-xs"
              >
                <div class="flex items-center gap-2 font-medium">
                  <span class="size-2 rounded-full" [class]="col.accentClass"></span>
                  <span>{{ col.label }}</span>
                </div>
                <span class="rounded-full bg-muted px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                  {{ col.tasks.length }}
                </span>
              </header>

              @if (col.tasks.length === 0) {
                <div class="px-3 py-2 text-[11px] text-muted-foreground/70">
                  No tasks in {{ col.label.toLowerCase() }}.
                </div>
              } @else {
                <ul class="divide-y divide-border/60">
                  @for (task of col.tasks; track task.id) {
                    <li
                      class="space-y-1.5 px-3 py-2.5 text-xs transition-colors"
                      [class]="
                        activeTaskId() === task.id
                          ? 'bg-primary/5 ring-1 ring-inset ring-primary/30'
                          : 'hover:bg-accent/30'
                      "
                    >
                      <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                          <div class="flex flex-wrap items-center gap-1.5">
                            <span class="font-mono text-[10px] font-semibold text-primary">
                              {{ task.displayKey }}
                            </span>
                            <span class="font-medium text-foreground">{{ task.title }}</span>
                          </div>
                          @if (task.description) {
                            <p class="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                              {{ task.description }}
                            </p>
                          }
                        </div>

                        <span
                          lkBadge
                          [variant]="task.priority === 'high' ? 'default' : 'outline'"
                          class="shrink-0 text-[10px] capitalize"
                        >
                          {{ task.priority }}
                        </span>
                      </div>

                      <!-- Linked Files -->
                      @if (task.linkedFilePaths.length > 0) {
                        <div class="flex flex-wrap gap-1">
                          @for (fp of task.linkedFilePaths; track fp) {
                            <button
                              type="button"
                              class="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground hover:bg-accent"
                              (click)="fileSelected.emit(fp)"
                              [title]="'Inspect ' + fp"
                            >
                              <lk-icon [icon]="FileIcon" size="xs" class="text-primary" />
                              <span>{{ fp }}</span>
                            </button>
                          }
                        </div>
                      }

                      @if (task.lastAgentNote) {
                        <div
                          class="flex items-start gap-1.5 rounded bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground"
                        >
                          <lk-icon
                            [icon]="task.status === 'blocked' ? AlertIcon : ClockIcon"
                            size="xs"
                            class="mt-0.5 shrink-0"
                            [class]="task.status === 'blocked' ? 'text-destructive' : 'text-amber-500'"
                          />
                          <span class="line-clamp-2">{{ task.lastAgentNote }}</span>
                        </div>
                      }

                      <!-- Footer: Assignee + Actions -->
                      <div class="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                        <span class="inline-flex items-center gap-1.5 text-muted-foreground">
                          <span
                            class="size-2 rounded-full"
                            [class]="roleDot(task.assigneeRole)"
                          ></span>
                          <span>{{ roleLabel(task.assigneeRole) }}</span>
                          @if (task.status === 'done') {
                            @if (task.lastAgentNote?.toLowerCase()?.includes('warning')) {
                              <span
                                class="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400"
                                title="Completed with runtime preview warning (TypeScript passed)"
                              >
                                <lk-icon [icon]="AlertIcon" size="xs" />
                                <span>Warning</span>
                              </span>
                            } @else {
                              <lk-icon [icon]="DoneIcon" size="xs" class="text-emerald-500" />
                            }
                          }
                        </span>

                        <div class="flex items-center gap-1">
                          @if (task.status === 'blocked') {
                            <button
                              type="button"
                              class="inline-flex items-center gap-1 rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive hover:bg-destructive/20 disabled:cursor-not-allowed disabled:opacity-50"
                              [disabled]="isRunning()"
                              (click)="retryTask.emit(task)"
                            >
                              <lk-icon [icon]="RetryIcon" size="xs" />
                              <span>Retry / Unblock</span>
                            </button>
                          }
                          <button
                            type="button"
                            class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                            (click)="askPmAboutTask.emit(task)"
                          >
                            <lk-icon [icon]="ChatIcon" size="xs" />
                            <span>Ask PM</span>
                          </button>
                        </div>
                      </div>
                    </li>
                  }
                </ul>
              }
            </section>
          }
        </div>
      }
    </div>
  `,
})
export class FactoryKanbanBoardComponent {
  readonly tasks = input<readonly FactoryTaskRecord[]>([]);
  readonly activeTaskId = input<string | null>(null);
  readonly isRunning = input<boolean>(false);

  readonly fileSelected = output<string>();
  readonly askPmAboutTask = output<FactoryTaskRecord>();
  readonly retryTask = output<FactoryTaskRecord>();
  readonly runPendingTasks = output<void>();

  protected readonly AlertIcon = LucideAlertCircle;
  protected readonly ChatIcon = LucideMessageSquare;
  protected readonly ClockIcon = LucideClock;
  protected readonly DoneIcon = LucideCheckCircle2;
  protected readonly FileIcon = LucideFileCode2;
  protected readonly KanbanIcon = LucideKanban;
  protected readonly PlayIcon = LucidePlay;
  protected readonly RetryIcon = LucideRotateCcw;

  protected readonly roleFilter = signal<string>('all');

  protected readonly filteredTasks = computed(() => {
    const role = this.roleFilter();
    const list = this.tasks();
    return role === 'all' ? list : list.filter((t) => t.assigneeRole === role);
  });

  protected readonly doneCount = computed(
    () => this.tasks().filter((t) => t.status === 'done').length,
  );

  protected readonly pendingCount = computed(
    () =>
      this.tasks().filter(
        (t) =>
          (t.status === 'todo' || t.status === 'backlog') &&
          t.phase === 'coding' &&
          t.linkedFilePaths.length > 0,
      ).length,
  );

  protected readonly visibleColumns = computed(() => {
    const list = this.filteredTasks();
    return KANBAN_COLUMNS.map((col) => ({
      ...col,
      tasks: list.filter((t) =>
        col.status === 'todo' ? t.status === 'todo' || t.status === 'backlog' : t.status === col.status,
      ),
    })).filter((col) => col.status !== 'blocked' || col.tasks.length > 0);
  });

  protected roleLabel(role: FactoryRole): string {
    return FACTORY_ROLE_LABELS[role] ?? role;
  }

  protected roleDot(role: FactoryRole): string {
    return ROLE_DOT_CLASS[role] ?? 'bg-muted-foreground';
  }
}
