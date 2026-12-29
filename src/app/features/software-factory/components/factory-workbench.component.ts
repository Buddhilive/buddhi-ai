import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import {
  LucideActivity,
  LucideCheckCircle2,
  LucideClipboardCheck,
  LucideCopy,
  LucideEye,
  LucideFileCode2,
  LucideFileText,
  LucideHistory,
  LucideKanban,
  LucideMessageSquare,
  LucideTerminal,
  LucideTrash2,
  LucideXCircle,
} from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkButton } from '../../../components/ui/button';
import { LkIcon } from '../../../components/ui/icon/icon';
import { AiMarkdownService } from '../../../services/ai-markdown.service';
import {
  FACTORY_PHASE_LABELS,
  FACTORY_ROLE_LABELS,
  type FactoryBlueprintDag,
  type FactoryCheckpointRecord,
  type FactoryFileRecord,
  type FactoryMessageRecord,
  type FactoryPrdArtifact,
  type FactoryQaReportArtifact,
  type FactoryTaskRecord,
  type FactoryTurnTelemetry,
  type SandboxCommandChunk,
} from '../../../services/software-factory/factory.types';
import { LkToastService } from '../../../services/toast.service';
import { FactoryKanbanBoardComponent } from './factory-kanban-board.component';
import { FactoryLivePreviewComponent } from './factory-live-preview.component';
import {
  FactoryPlanGateComponent,
  type FactoryPlanRevisionRequest,
} from './factory-plan-gate.component';
import {
  FactoryPmChatComponent,
  type FactoryPrdApprovalEvent,
} from './factory-pm-chat.component';

export type FactoryWorkbenchTab =
  | 'chat'
  | 'board'
  | 'plan'
  | 'preview'
  | 'files'
  | 'console'
  | 'artifacts'
  | 'telemetry';

@Component({
  selector: 'app-factory-workbench',
  imports: [
    LkBadge,
    LkButton,
    LkIcon,
    FactoryKanbanBoardComponent,
    FactoryLivePreviewComponent,
    FactoryPlanGateComponent,
    FactoryPmChatComponent,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background',
  },
  template: `
    <!-- Tab Bar -->
    <div
      class="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/20 px-2 py-1.5"
      role="tablist"
      aria-label="Software Factory Workbench"
    >
      <div class="flex items-center gap-1 overflow-x-auto">
        @for (tab of tabs; track tab.id) {
          <button
            type="button"
            role="tab"
            [attr.aria-selected]="activeTab() === tab.id"
            class="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
            [class]="
              activeTab() === tab.id
                ? 'bg-background text-foreground shadow-xs ring-1 ring-border'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground'
            "
            (click)="tabChange.emit(tab.id)"
          >
            <lk-icon [icon]="tab.icon" size="xs" />
            <span>{{ tab.label }}</span>
            @if (tab.id === 'board' && tasks().length > 0) {
              <span class="rounded-full bg-muted px-1.5 text-[10px] tabular-nums">
                {{ tasks().length }}
              </span>
            }
            @if (tab.id === 'plan' && planAttention()) {
              <span
                class="size-2 shrink-0 animate-pulse rounded-full bg-amber-500"
                title="Approval or review required"
              ></span>
            }
            @if (tab.id === 'files' && files().length > 0) {
              <span class="rounded-full bg-muted px-1.5 text-[10px] tabular-nums">
                {{ files().length }}
              </span>
            }
            @if (tab.id === 'console' && consoleLogs().length > 0) {
              <span class="rounded-full bg-muted px-1.5 text-[10px] tabular-nums">
                {{ consoleLogs().length }}
              </span>
            }
          </button>
        }
      </div>

      @if (activeTab() !== 'preview') {
        <button
          lkButton
          type="button"
          variant="outline"
          size="sm"
          class="h-7 shrink-0 gap-1.5 px-2.5 text-xs"
          [disabled]="files().length === 0"
          (click)="tabChange.emit('preview')"
        >
          <lk-icon [icon]="EyeIcon" size="xs" />
          <span class="hidden sm:inline">Live Preview</span>
        </button>
      }
    </div>

    <!-- Tab Panels -->
    <div class="min-h-0 flex-1 overflow-hidden">
      @switch (activeTab()) {
        @case ('chat') {
          <app-factory-pm-chat
            [messages]="messages()"
            [isResponding]="isPmResponding()"
            [activeToolStatus]="activeToolStatus()"
            [isBuildRunning]="isBusy()"
            [pendingTaskCount]="pendingCodingTasksCount()"
            [prefillText]="chatPrefill()"
            [kbEnabled]="kbEnabled()"
            [openAlexEnabled]="openAlexEnabled()"
            (sendMessage)="sendPmMessage.emit($event)"
            (openBoard)="tabChange.emit('board')"
            (runPendingTasks)="runPendingTasks.emit()"
            (approvePrd)="approvePrd.emit($event)"
            (requestPrdChanges)="requestPrdChanges.emit($event)"
            (kbEnabledChange)="kbEnabledChange.emit($event)"
            (openAlexEnabledChange)="openAlexEnabledChange.emit($event)"
          />
        }

        @case ('board') {
          <app-factory-kanban-board
            [tasks]="tasks()"
            [activeTaskId]="activeTaskId()"
            [isRunning]="isBusy()"
            (fileSelected)="openFileFromBoard($event)"
            (askPmAboutTask)="onAskPmAboutTask($event)"
            (runPendingTasks)="runPendingTasks.emit()"
          />
        }

        @case ('plan') {
          <app-factory-plan-gate
            [mode]="planGateMode()"
            [blueprint]="blueprint()"
            [qaReport]="qaReport()"
            [pauseReason]="pauseReason()"
            [isBusy]="isBusy()"
            (approvePlan)="approvePlan.emit($event)"
            (revisePlan)="revisePlan.emit($event)"
            (resumeRequested)="resumeRequested.emit()"
            (continueToDocsRequested)="continueToDocsRequested.emit()"
          />
        }

        @case ('preview') {
          <app-factory-live-preview
            [projectId]="projectId()"
            [files]="files()"
            [projectTitle]="projectTitle()"
          />
        }

        @case ('files') {
          <div class="flex h-full min-h-0 flex-col sm:flex-row">
            <!-- VFS File Tree -->
            <div
              class="max-h-44 shrink-0 overflow-y-auto border-b border-border bg-muted/10 sm:max-h-none sm:w-52 sm:border-r sm:border-b-0"
            >
              @if (files().length === 0) {
                <div class="p-4 text-xs text-muted-foreground">
                  No virtual files yet. Start a build to populate the project VFS.
                </div>
              } @else {
                <ul class="divide-y divide-border/60">
                  @for (file of files(); track file.id) {
                    <li>
                      <div
                        class="flex items-center justify-between gap-1 px-2.5 py-2 text-xs transition-colors"
                        [class]="
                          selectedFile()?.path === file.path
                            ? 'bg-primary/10 text-foreground font-medium'
                            : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                        "
                      >
                        <button
                          type="button"
                          class="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                          (click)="selectFile(file.path)"
                        >
                          <lk-icon [icon]="FileCodeIcon" size="xs" class="shrink-0 text-primary" />
                          <span class="truncate font-mono text-[11px]" [title]="file.path">
                            {{ file.path }}
                          </span>
                        </button>
                        <div class="flex shrink-0 items-center gap-1">
                          @if (file.verified) {
                            <lk-icon
                              [icon]="CheckCircleIcon"
                              size="xs"
                              class="text-emerald-500"
                              title="Verified"
                            />
                          } @else if (file.astStatus === 'syntax_error') {
                            <lk-icon
                              [icon]="XCircleIcon"
                              size="xs"
                              class="text-destructive"
                              title="AST syntax error"
                            />
                          }
                          <button
                            type="button"
                            class="rounded p-0.5 text-muted-foreground hover:text-destructive"
                            [attr.aria-label]="'Delete ' + file.path"
                            (click)="deleteFile.emit(file.path)"
                          >
                            <lk-icon [icon]="TrashIcon" size="xs" />
                          </button>
                        </div>
                      </div>
                    </li>
                  }
                </ul>
              }
            </div>

            <!-- Shiki Code Viewer -->
            <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              @if (selectedFile(); as file) {
                <div
                  class="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/20 px-3 py-1.5 text-xs"
                >
                  <div class="flex min-w-0 items-center gap-2">
                    <span class="truncate font-mono font-medium">{{ file.path }}</span>
                    <span lkBadge variant="outline" class="text-[10px]">{{ file.language }}</span>
                    <span
                      lkBadge
                      [variant]="file.astStatus === 'syntax_error' ? 'destructive' : 'secondary'"
                      class="text-[10px]"
                    >
                      AST: {{ file.astStatus }}
                    </span>
                    @if (file.verified) {
                      <span lkBadge variant="default" class="text-[10px]">Verified</span>
                    }
                  </div>
                  <button
                    lkButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    class="h-6 gap-1 px-2 text-[11px]"
                    (click)="copySelectedCode()"
                  >
                    <lk-icon [icon]="CopyIcon" size="xs" />
                    <span>Copy</span>
                  </button>
                </div>

                <div
                  class="min-h-0 flex-1 overflow-auto bg-background text-xs [&_pre]:m-0 [&_pre]:min-h-full [&_pre]:bg-transparent!"
                  [innerHTML]="highlightedCodeHtml()"
                ></div>
              } @else {
                <div class="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
                  Select a file from the VFS tree to inspect its syntax-highlighted source.
                </div>
              }
            </div>
          </div>
        }

        @case ('console') {
          <div class="flex h-full min-h-0 flex-col bg-zinc-950 font-mono text-xs text-zinc-100">
            <div
              class="flex shrink-0 items-center justify-between border-b border-zinc-800 px-3 py-1.5 text-[11px] text-zinc-400"
            >
              <span>WebContainer &amp; Orchestrator Output</span>
              <span class="tabular-nums">{{ consoleLogs().length }} chunks</span>
            </div>

            <div class="min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
              @if (consoleLogs().length === 0 && !streamingText()) {
                <p class="text-zinc-500">
                  No console output yet. Verification commands and live agent turns will stream here.
                </p>
              }

              @for (chunk of consoleLogs(); track $index) {
                <div
                  class="whitespace-pre-wrap break-words leading-relaxed"
                  [class]="
                    chunk.stream === 'stderr'
                      ? 'text-rose-400'
                      : chunk.stream === 'status'
                        ? 'text-amber-300'
                        : 'text-zinc-200'
                  "
                >{{ chunk.data }}</div>
              }

              @if (streamingText(); as stream) {
                <div class="mt-2 rounded border border-zinc-800 bg-zinc-900/80 p-2">
                  <div class="mb-1 text-[10px] uppercase tracking-wide text-indigo-400">
                    Live SLM Output Stream
                  </div>
                  <pre class="whitespace-pre-wrap break-words text-[11px] text-zinc-200">{{ stream }}</pre>
                </div>
              }
            </div>
          </div>
        }

        @case ('artifacts') {
          <div class="h-full space-y-4 overflow-y-auto p-4 text-xs">
            <!-- PRD -->
            <section class="space-y-2 rounded-lg border border-border p-3">
              <h3 class="font-semibold">Product Requirements (PRD)</h3>
              @if (prd(); as p) {
                <div class="space-y-2">
                  <div>
                    <div class="font-medium text-muted-foreground">Goals</div>
                    <ul class="mt-1 list-disc space-y-0.5 pl-4">
                      @for (g of p.goals; track $index) {
                        <li>{{ g }}</li>
                      }
                    </ul>
                  </div>
                  <div>
                    <div class="font-medium text-muted-foreground">Acceptance Criteria</div>
                    <ul class="mt-1 list-disc space-y-0.5 pl-4">
                      @for (ac of p.acceptanceCriteria; track $index) {
                        <li>{{ ac }}</li>
                      }
                    </ul>
                  </div>
                </div>
              } @else {
                <p class="text-muted-foreground">PRD will appear after Phase 1 (Requirements).</p>
              }
            </section>

            <!-- Blueprint DAG -->
            <section class="space-y-2 rounded-lg border border-border p-3">
              <div class="flex items-center justify-between gap-2">
                <h3 class="font-semibold">Architecture Blueprint DAG</h3>
                @if (blueprint()?.verificationCommand; as cmd) {
                  <code class="rounded bg-muted px-1.5 py-0.5 text-[11px]">{{ cmd }}</code>
                }
              </div>
              @if (blueprint(); as bp) {
                <ul class="divide-y divide-border rounded border border-border">
                  @for (node of bp.files; track node.path) {
                    <li class="px-2.5 py-1.5">
                      <div class="flex items-center justify-between gap-2">
                        <span class="font-mono font-medium">{{ node.path }}</span>
                        <span class="text-[10px] text-muted-foreground">{{ node.language }}</span>
                      </div>
                      <p class="text-[11px] text-muted-foreground">{{ node.purpose }}</p>
                    </li>
                  }
                </ul>
                @if (bp.decisions.length > 0) {
                  <div>
                    <div class="font-medium text-muted-foreground">Key Decisions</div>
                    <ul class="mt-1 list-disc space-y-0.5 pl-4">
                      @for (d of bp.decisions; track $index) {
                        <li>{{ d }}</li>
                      }
                    </ul>
                  </div>
                }
              } @else {
                <p class="text-muted-foreground">
                  Blueprint DAG will appear after Phase 2 (Architecture).
                </p>
              }
            </section>

            <!-- QA Report -->
            <section class="space-y-2 rounded-lg border border-border p-3">
              <h3 class="font-semibold">QA Verification Report</h3>
              @if (qaReport(); as qa) {
                <div class="flex flex-wrap items-center gap-2">
                  <span lkBadge [variant]="qa.verified ? 'default' : 'destructive'">
                    {{ qa.verified ? 'Verified' : qa.status }}
                  </span>
                  <span lkBadge variant="outline">{{ qa.tier }}</span>
                  <span class="text-muted-foreground">Exit: {{ qa.exitCode ?? '—' }}</span>
                  <span class="text-muted-foreground">Attempts: {{ qa.attempts }}</span>
                </div>
                @if (qa.fallbackReason) {
                  <p class="text-amber-600 dark:text-amber-400">{{ qa.fallbackReason }}</p>
                }
                @if (qa.digest?.digest) {
                  <pre class="max-h-36 overflow-auto rounded bg-muted p-2 font-mono text-[11px]">{{ qa.digest!.digest }}</pre>
                }
              } @else {
                <p class="text-muted-foreground">No QA report yet.</p>
              }
            </section>
          </div>
        }

        @case ('telemetry') {
          <div class="h-full space-y-4 overflow-y-auto p-4 text-xs">
            <section class="space-y-2">
              <div class="flex items-center gap-1.5 font-semibold">
                <lk-icon [icon]="ActivityIcon" size="xs" class="text-primary" />
                <span>Turn Telemetry ({{ turnMetrics().length }})</span>
              </div>
              @if (turnMetrics().length === 0) {
                <p class="text-muted-foreground">No model turns recorded yet.</p>
              } @else {
                <div class="overflow-x-auto rounded border border-border">
                  <table class="w-full text-left text-[11px]">
                    <thead class="border-b border-border bg-muted/40 text-muted-foreground">
                      <tr>
                        <th class="px-2 py-1.5">Phase</th>
                        <th class="px-2 py-1.5">Role</th>
                        <th class="px-2 py-1.5 text-right">In / Out</th>
                        <th class="px-2 py-1.5 text-right">Prefill / Dec</th>
                        <th class="px-2 py-1.5 text-right">RLM</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-border">
                      @for (m of turnMetrics(); track m.id) {
                        <tr class="tabular-nums">
                          <td class="px-2 py-1.5">{{ phaseLabel(m.phase) }}</td>
                          <td class="px-2 py-1.5">{{ roleLabel(m.role) }}</td>
                          <td class="px-2 py-1.5 text-right">
                            {{ m.inputTokens }} / {{ m.outputTokens }}
                          </td>
                          <td class="px-2 py-1.5 text-right">
                            {{ m.prefillMs }}ms / {{ m.decodeMs }}ms
                          </td>
                          <td class="px-2 py-1.5 text-right">d{{ m.rlmDepth }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              }
            </section>

            <section class="space-y-2">
              <div class="flex items-center gap-1.5 font-semibold">
                <lk-icon [icon]="HistoryIcon" size="xs" class="text-primary" />
                <span>Checkpoints ({{ checkpoints().length }})</span>
              </div>
              @if (checkpoints().length === 0) {
                <p class="text-muted-foreground">No checkpoints recorded yet.</p>
              } @else {
                <ul class="divide-y divide-border rounded border border-border">
                  @for (cp of checkpoints(); track cp.id) {
                    <li class="flex items-center justify-between gap-2 px-2.5 py-1.5">
                      <div>
                        <span class="font-medium">{{ phaseLabel(cp.phase) }}</span>
                        @if (cp.nodeId) {
                          <span class="ml-1.5 font-mono text-[11px] text-muted-foreground">
                            {{ cp.nodeId }}
                          </span>
                        }
                      </div>
                      <span class="text-[11px] text-muted-foreground tabular-nums">
                        {{ formatTime(cp.createdAt) }}
                      </span>
                    </li>
                  }
                </ul>
              }
            </section>
          </div>
        }
      }
    </div>
  `,
})
export class FactoryWorkbenchComponent {
  private readonly markdown = inject(AiMarkdownService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly toast = inject(LkToastService);

  readonly activeTab = input<FactoryWorkbenchTab>('preview');
  readonly projectId = input<string>('');
  readonly projectTitle = input<string>('');
  readonly files = input<readonly FactoryFileRecord[]>([]);
  readonly tasks = input<readonly FactoryTaskRecord[]>([]);
  readonly activeTaskId = input<string | null>(null);
  readonly messages = input<readonly FactoryMessageRecord[]>([]);
  readonly isPmResponding = input<boolean>(false);
  readonly activeToolStatus = input<string | null>(null);
  readonly kbEnabled = input<boolean>(true);
  readonly openAlexEnabled = input<boolean>(true);
  readonly consoleLogs = input<readonly SandboxCommandChunk[]>([]);
  readonly streamingText = input<string>('');
  readonly prd = input<FactoryPrdArtifact | null>(null);
  readonly blueprint = input<FactoryBlueprintDag | null>(null);
  readonly qaReport = input<FactoryQaReportArtifact | null>(null);
  readonly turnMetrics = input<readonly FactoryTurnTelemetry[]>([]);
  readonly checkpoints = input<readonly FactoryCheckpointRecord[]>([]);
  readonly planGateMode = input<'plan_gate' | 'qa_stall' | 'overview'>('overview');
  readonly planAttention = input<boolean>(false);
  readonly pauseReason = input<string | null>(null);
  readonly isBusy = input<boolean>(false);

  readonly tabChange = output<FactoryWorkbenchTab>();
  readonly deleteFile = output<string>();
  readonly approvePlan = output<FactoryBlueprintDag>();
  readonly revisePlan = output<FactoryPlanRevisionRequest>();
  readonly resumeRequested = output<void>();
  readonly continueToDocsRequested = output<void>();
  readonly sendPmMessage = output<string>();
  readonly runPendingTasks = output<void>();
  readonly approvePrd = output<FactoryPrdApprovalEvent>();
  readonly requestPrdChanges = output<FactoryMessageRecord>();
  readonly kbEnabledChange = output<boolean>();
  readonly openAlexEnabledChange = output<boolean>();

  protected readonly ActivityIcon = LucideActivity;
  protected readonly CheckCircleIcon = LucideCheckCircle2;
  protected readonly CopyIcon = LucideCopy;
  protected readonly EyeIcon = LucideEye;
  protected readonly FileCodeIcon = LucideFileCode2;
  protected readonly HistoryIcon = LucideHistory;
  protected readonly TrashIcon = LucideTrash2;
  protected readonly XCircleIcon = LucideXCircle;

  protected readonly tabs = [
    { id: 'chat' as const, label: 'BA Chat', icon: LucideMessageSquare },
    { id: 'board' as const, label: 'Kanban', icon: LucideKanban },
    { id: 'plan' as const, label: 'Plan', icon: LucideClipboardCheck },
    { id: 'preview' as const, label: 'Preview', icon: LucideEye },
    { id: 'files' as const, label: 'Files', icon: LucideFileCode2 },
    { id: 'console' as const, label: 'Console', icon: LucideTerminal },
    { id: 'artifacts' as const, label: 'Artifacts', icon: LucideFileText },
    { id: 'telemetry' as const, label: 'Telemetry', icon: LucideActivity },
  ] as const;

  protected readonly selectedFilePath = signal<string | null>(null);
  protected readonly highlightedCodeHtml = signal<SafeHtml>('');
  protected readonly chatPrefill = signal<string>('');

  protected readonly pendingCodingTasksCount = computed(
    () =>
      this.tasks().filter(
        (t) =>
          (t.status === 'todo' || t.status === 'backlog') &&
          t.phase === 'coding' &&
          t.linkedFilePaths.length > 0,
      ).length,
  );

  protected readonly selectedFile = computed<FactoryFileRecord | null>(() => {
    const list = this.files();
    if (list.length === 0) return null;
    const chosen = this.selectedFilePath();
    return list.find((f) => f.path === chosen) ?? list[0];
  });

  private highlightSeq = 0;

  constructor() {
    effect(() => {
      const file = this.selectedFile();
      const seq = ++this.highlightSeq;

      if (!file) {
        this.highlightedCodeHtml.set('');
        return;
      }

      // Immediate plain fallback so switching files feels instant
      this.highlightedCodeHtml.set(
        this.sanitizer.bypassSecurityTrustHtml(
          this.markdown.renderPlainCodeHtml(file.content, true),
        ),
      );

      void this.markdown
        .highlightCode(file.content, file.language, 'light', true)
        .then((html) => {
          if (seq === this.highlightSeq) {
            this.highlightedCodeHtml.set(this.sanitizer.bypassSecurityTrustHtml(html));
          }
        });
    });
  }

  protected selectFile(path: string): void {
    this.selectedFilePath.set(path);
  }

  protected openFileFromBoard(path: string): void {
    this.selectedFilePath.set(path);
    this.tabChange.emit('files');
  }

  protected onAskPmAboutTask(task: FactoryTaskRecord): void {
    this.chatPrefill.set(`Regarding ${task.displayKey} (${task.title}): `);
    this.tabChange.emit('chat');
  }

  protected async copySelectedCode(): Promise<void> {
    const file = this.selectedFile();
    if (!file || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(file.content);
      this.toast.success(`Copied ${file.path}.`);
    } catch {
      this.toast.error('Failed to copy code to clipboard.');
    }
  }

  protected phaseLabel(phase: FactoryTurnTelemetry['phase']): string {
    return FACTORY_PHASE_LABELS[phase] ?? phase;
  }

  protected roleLabel(role: FactoryTurnTelemetry['role']): string {
    return FACTORY_ROLE_LABELS[role] ?? role;
  }

  protected formatTime(ts: number): string {
    try {
      return new Date(ts).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  }
}
