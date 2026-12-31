import { isPlatformBrowser } from '@angular/common';
import {
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  LucideArrowLeft,
  LucideEye,
  LucidePanelRightClose,
  LucidePanelRightOpen,
  LucidePause,
  LucidePlay,
  LucideRotateCcw,
} from '@lucide/angular';
import {
  LkAlertDialog,
  LkAlertDialogAction,
  LkAlertDialogCancel,
  LkAlertDialogContent,
  LkAlertDialogDescription,
  LkAlertDialogFooter,
  LkAlertDialogHeader,
  LkAlertDialogTitle,
} from '../../components/ui/alert-dialog';
import { LkBadge, type BadgeVariant } from '../../components/ui/badge';
import { LkButton } from '../../components/ui/button';
import { LkIcon } from '../../components/ui/icon/icon';
import { FactoryOrchestratorService } from '../../services/software-factory/factory-orchestrator.service';
import { FactoryPersistenceService } from '../../services/software-factory/factory-persistence.service';
import {
  FactoryPmChatService,
  makeFactoryMsgId,
} from '../../services/software-factory/factory-pm-chat.service';
import { FactoryTraceStoreService } from '../../services/software-factory/factory-trace-store.service';
import { reconstructTracesFromHistory } from '../../services/software-factory/factory-trace.utils';
import {
  type FactoryBlueprintDag,
  type FactoryCheckpointRecord,
  type FactoryFileRecord,
  type FactoryMessageRecord,
  type FactoryPhase,
  type FactoryPrdArtifact,
  type FactoryProject,
  type FactoryProjectStatus,
  type FactoryQaReportArtifact,
  type FactoryRole,
  type FactoryTaskRecord,
  type FactoryTrace,
  type FactoryTurnTelemetry,
  type SandboxHealthSummary,
} from '../../services/software-factory/factory.types';
import { WebContainerService } from '../../services/webcontainer/webcontainer.service';
import { LkToastService } from '../../services/toast.service';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';
import type { FactoryStationId } from './components/factory-pixel-art';
import type { FactoryPlanRevisionRequest } from './components/factory-plan-gate.component';
import type { FactoryPrdApprovalEvent } from './components/factory-pm-chat.component';
import { FactorySimulationCanvasComponent } from './components/factory-simulation-canvas.component';
import { FactoryWhiteboardComponent } from './components/factory-whiteboard.component';
import {
  FactoryWorkbenchComponent,
  type FactoryWorkbenchTab,
} from './components/factory-workbench.component';
import type { CanDeactivateFactoryWorkspace } from './factory-active-run.guard';

@Component({
  selector: 'app-factory-workspace-page',
  imports: [
    RouterLink,
    ChatHeaderComponent,
    LkAlertDialog,
    LkAlertDialogContent,
    LkAlertDialogHeader,
    LkAlertDialogTitle,
    LkAlertDialogDescription,
    LkAlertDialogFooter,
    LkAlertDialogCancel,
    LkAlertDialogAction,
    LkBadge,
    LkButton,
    LkIcon,
    FactoryWhiteboardComponent,
    FactorySimulationCanvasComponent,
    FactoryWorkbenchComponent,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header [threadTitle]="project()?.title || 'Software Factory Workspace'" />

    <!-- Workspace Sub-Toolbar -->
    <div
      class="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/20 px-3"
    >
      <div class="flex min-w-0 items-center gap-2">
        <a lkButton routerLink="/app/factory" variant="ghost" size="sm" class="h-8 gap-1.5 px-2 text-xs">
          <lk-icon [icon]="ArrowLeftIcon" size="xs" />
          <span>Projects</span>
        </a>
        @if (project(); as proj) {
          <span lkBadge [variant]="statusVariant(effectiveStatus())" class="hidden text-[11px] sm:inline-flex">
            {{ statusLabel(effectiveStatus()) }}
          </span>
          <span class="hidden truncate text-xs text-muted-foreground md:inline">
            {{ proj.modelId }}
          </span>
        }
      </div>

      @if (project()) {
        <div class="flex shrink-0 items-center gap-1.5">
          @if (isActiveProjectRunning()) {
            <button
              lkButton
              type="button"
              variant="destructive"
              size="sm"
              class="h-8 gap-1.5 px-2.5 text-xs"
              (click)="pauseBuild()"
            >
              <lk-icon [icon]="PauseIcon" size="xs" />
              <span>Pause</span>
            </button>
          } @else if (effectiveStatus() === 'idle' || effectiveStatus() === 'error') {
            <button
              lkButton
              type="button"
              size="sm"
              class="h-8 gap-1.5 px-2.5 text-xs"
              [disabled]="orchestrator.isRunning()"
              (click)="startBuild()"
            >
              <lk-icon [icon]="PlayIcon" size="xs" />
              <span>Start Build</span>
            </button>
          } @else if (effectiveStatus() === 'paused') {
            <button
              lkButton
              type="button"
              size="sm"
              class="h-8 gap-1.5 px-2.5 text-xs"
              [disabled]="orchestrator.isRunning()"
              (click)="resumeBuild()"
            >
              <lk-icon [icon]="ResumeIcon" size="xs" />
              <span>Resume</span>
            </button>
          }

          <button
            lkButton
            type="button"
            variant="outline"
            size="sm"
            class="h-8 gap-1.5 px-2.5 text-xs"
            [disabled]="files().length === 0"
            (click)="openPreviewTab()"
            title="Open Live Preview"
          >
            <lk-icon [icon]="EyeIcon" size="xs" />
            <span class="hidden sm:inline">Live Preview</span>
          </button>

          <button
            lkButton
            type="button"
            variant="outline"
            size="sm"
            class="h-8 gap-1.5 px-2.5 text-xs"
            (click)="workbenchOpen.set(!workbenchOpen())"
            [title]="workbenchOpen() ? 'Collapse workbench' : 'Expand workbench'"
            aria-label="Toggle workbench panel"
          >
            <lk-icon [icon]="workbenchOpen() ? PanelCloseIcon : PanelOpenIcon" size="xs" />
            <span class="hidden sm:inline">{{ workbenchOpen() ? 'Hide Workbench' : 'Show Workbench' }}</span>
          </button>
        </div>
      }
    </div>

    @if (isLoading()) {
      <div class="flex flex-1 items-center justify-center p-8">
        <div class="h-48 w-full max-w-3xl animate-pulse rounded-xl border border-border bg-muted/30"></div>
      </div>
    } @else if (!project()) {
      <div class="flex flex-1 items-center justify-center p-8">
        <div class="max-w-md rounded-xl border border-border bg-card p-8 text-center">
          <h1 class="text-lg font-semibold">Project not found</h1>
          <p class="mt-1 text-sm text-muted-foreground">
            This Software Factory project may have been deleted.
          </p>
          <a lkButton routerLink="/app/factory" class="mt-4">Return to Software Factory</a>
        </div>
      </div>
    } @else {
      <!-- Split Office + Workbench Layout -->
      <div class="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        <!-- Left Pane: Docked Whiteboard + Full-Height 2D Agentopia Factory Floor -->
        <div
          class="flex min-h-0 min-w-0 flex-col overflow-hidden"
          [class]="workbenchOpen() ? 'h-[48%] shrink-0 lg:h-auto lg:flex-1' : 'flex-1'"
        >
          <app-factory-whiteboard
            [projectId]="project()?.id ?? null"
            [phase]="effectivePhase()"
            [blueprint]="effectiveBlueprint()"
            [files]="files()"
            [tasksDone]="tasksDoneCount()"
            [tasksTotal]="effectiveTasks().length"
            [packResult]="isThisActiveProject() ? orchestrator.lastPackResult() : null"
            [telemetry]="effectiveTelemetry()"
            [sandboxHealth]="webcontainerHealth()"
            [isCheckingSandbox]="isCheckingSandbox()"
            (refreshSandbox)="refreshSandboxHealth(true)"
          />

          <div class="relative min-h-0 flex-1 overflow-hidden">
            <app-factory-simulation-canvas
              [phase]="effectivePhase()"
              [status]="effectiveStatus()"
              [activeRole]="effectiveActiveRole()"
              [isRunning]="isActiveProjectRunning() || pmChat.isResponding()"
              [currentFilePath]="isThisActiveProject() ? orchestrator.currentFilePath() : null"
              [sandboxReady]="true"
              [pauseReason]="effectivePauseReason()"
              [selectedRole]="selectedRole()"
              [chatMessages]="messages()"
              [chatRespondingRole]="pmChat.respondingRole()"
              [activeToolStatus]="pmChat.activeToolStatus()"
              (agentSelected)="onAgentSelected($event)"
              (stationSelected)="onStationSelected($event)"
              (approvalPromptClicked)="openPlanTab()"
            />
          </div>
        </div>

        <!-- Right Pane: Tabbed Interactive Workbench (including Plan & Approval) -->
        @if (workbenchOpen()) {
          <aside
            class="min-h-0 w-full flex-1 overflow-hidden border-t border-border lg:w-[480px] lg:flex-none lg:shrink-0 lg:border-t-0 lg:border-l xl:w-[560px]"
          >
            <app-factory-workbench
              [activeTab]="activeTab()"
              [projectId]="project()?.id ?? ''"
              [projectTitle]="project()?.title ?? ''"
              [files]="files()"
              [tasks]="effectiveTasks()"
              [activeTaskId]="isThisActiveProject() ? (orchestrator.activeTask()?.id ?? null) : null"
              [messages]="messages()"
              [chatAgent]="activeChatAgent()"
              [isPmResponding]="pmChat.isResponding()"
              [activeToolStatus]="pmChat.activeToolStatus()"
              [kbEnabled]="pmChat.kbEnabled()"
              [openAlexEnabled]="pmChat.openAlexEnabled()"
              [consoleLogs]="isThisActiveProject() ? orchestrator.consoleLogs() : []"
              [streamingText]="isThisActiveProject() ? orchestrator.streamingText() : ''"
              [prd]="effectivePrd()"
              [blueprint]="effectiveBlueprint()"
              [qaReport]="effectiveQaReport()"
              [turnMetrics]="turnMetrics()"
              [checkpoints]="checkpoints()"
              [traces]="effectiveTraces()"
              [packResult]="isThisActiveProject() ? orchestrator.lastPackResult() : null"
              [activeRole]="isThisActiveProject() ? orchestrator.activeRole() : null"
              [phase]="effectivePhase()"
              [planGateMode]="planGateMode()"
              [planAttention]="showPlanGate()"
              [pauseReason]="effectivePauseReason()"
              [pausedStage]="effectivePausedStage()"
              [failingTaskLabel]="effectiveFailingTaskLabel()"
              [isBusy]="isActiveProjectRunning()"
              (tabChange)="activeTab.set($event)"
              (deleteFile)="deleteFile($event)"
              (approvePlan)="onApprovePlan($event)"
              (revisePlan)="onRevisePlan($event)"
              (resumeRequested)="resumeBuild()"
              (sendToDeveloperRequested)="onSendQaToDeveloper($event)"
              (continueToDocsRequested)="onContinueToDocs()"
              (sendPmMessage)="onSendPmMessage($event)"
              (chatAgentChange)="activeChatAgent.set($event)"
              (runPendingTasks)="onRunPendingTasks()"
              (retryTask)="onRetryBlockedTask($event)"
              (stopBuild)="pauseBuild()"
              (approvePrd)="onApprovePrd($event)"
              (requestPrdChanges)="onRequestPrdChanges($event)"
              (kbEnabledChange)="pmChat.kbEnabled.set($event)"
              (openAlexEnabledChange)="pmChat.openAlexEnabled.set($event)"
            />
          </aside>
        }
      </div>
    }

    <!-- Leave / Active Run Guard Dialog -->
    <lk-alert-dialog [(open)]="leaveDialogOpen">
      <lk-alert-dialog-content>
        <lk-alert-dialog-header>
          <lk-alert-dialog-title>Software Factory Build In Progress</lk-alert-dialog-title>
          <lk-alert-dialog-description>
            An active WebGPU build turn is running. Leaving now will pause the current turn; your
            last completed checkpoint is safely stored in PGlite.
          </lk-alert-dialog-description>
        </lk-alert-dialog-header>
        <lk-alert-dialog-footer>
          <button lkAlertDialogCancel type="button" (click)="resolveLeaveDialog(false)">
            Stay in Factory
          </button>
          <button lkAlertDialogAction type="button" (click)="resolveLeaveDialog(true)">
            Pause &amp; Leave
          </button>
        </lk-alert-dialog-footer>
      </lk-alert-dialog-content>
    </lk-alert-dialog>
  `,
})
export class FactoryWorkspacePageComponent implements OnInit, CanDeactivateFactoryWorkspace {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly persistence = inject(FactoryPersistenceService);
  private readonly toast = inject(LkToastService);
  protected readonly orchestrator = inject(FactoryOrchestratorService);
  protected readonly pmChat = inject(FactoryPmChatService);
  protected readonly traceStore = inject(FactoryTraceStoreService);
  protected readonly webcontainer = inject(WebContainerService);

  protected readonly webcontainerHealth = computed<SandboxHealthSummary>(() => ({
    status: this.webcontainer.status() === 'error' ? 'disconnected' : 'ready',
    bridgeUrl: 'browser://rust-wasm-webcontainer',
    dockerConnected: false,
    services: [],
    opensandboxReady: this.webcontainer.status() !== 'error',
    crawl4aiReady: false,
    searxngReady: false,
    checkedAt: Date.now(),
    error: this.webcontainer.lastError() ?? undefined,
  }));

  protected readonly ArrowLeftIcon = LucideArrowLeft;
  protected readonly EyeIcon = LucideEye;
  protected readonly PanelCloseIcon = LucidePanelRightClose;
  protected readonly PanelOpenIcon = LucidePanelRightOpen;
  protected readonly PauseIcon = LucidePause;
  protected readonly PlayIcon = LucidePlay;
  protected readonly ResumeIcon = LucideRotateCcw;

  protected readonly project = signal<FactoryProject | null>(null);
  protected readonly files = signal<readonly FactoryFileRecord[]>([]);
  protected readonly storedTasks = signal<readonly FactoryTaskRecord[]>([]);
  protected readonly messages = signal<readonly FactoryMessageRecord[]>([]);
  protected readonly checkpoints = signal<readonly FactoryCheckpointRecord[]>([]);
  protected readonly turnMetrics = signal<readonly FactoryTurnTelemetry[]>([]);
  protected readonly storedPrd = signal<FactoryPrdArtifact | null>(null);
  protected readonly storedBlueprint = signal<FactoryBlueprintDag | null>(null);
  protected readonly storedQaReport = signal<FactoryQaReportArtifact | null>(null);
  protected readonly isLoading = signal<boolean>(true);
  protected readonly isCheckingSandbox = signal<boolean>(false);

  protected readonly workbenchOpen = signal<boolean>(true);
  protected readonly activeTab = signal<FactoryWorkbenchTab>('chat');
  protected readonly activeChatAgent = signal<'business_analyst' | 'product_manager'>('business_analyst');
  protected readonly selectedRole = signal<FactoryRole>('business_analyst');
  protected readonly leaveDialogOpen = signal<boolean>(false);

  private leaveResolver: ((allow: boolean) => void) | null = null;

  protected readonly isThisActiveProject = computed(() => {
    const proj = this.project();
    const active = this.orchestrator.activeProject();
    return Boolean(proj && active && proj.id === active.id);
  });

  protected readonly isActiveProjectRunning = computed(
    () => this.isThisActiveProject() && this.orchestrator.isRunning(),
  );

  protected readonly effectiveActiveRole = computed<FactoryRole | null>(() => {
    if (this.isThisActiveProject()) {
      const pipelineRole = this.orchestrator.activeRole();
      if (pipelineRole) return pipelineRole;
    }
    return this.pmChat.respondingRole();
  });

  protected readonly effectiveStatus = computed<FactoryProjectStatus>(() => {
    if (this.isThisActiveProject()) return this.orchestrator.status();
    return this.project()?.status ?? 'idle';
  });

  protected readonly effectivePhase = computed<FactoryPhase>(() => {
    if (this.isThisActiveProject()) return this.orchestrator.phase();
    return this.project()?.currentPhase ?? 'idle';
  });

  protected readonly effectivePrd = computed<FactoryPrdArtifact | null>(() =>
    this.isThisActiveProject() ? (this.orchestrator.prd() ?? this.storedPrd()) : this.storedPrd(),
  );

  protected readonly effectiveBlueprint = computed<FactoryBlueprintDag | null>(() =>
    this.isThisActiveProject()
      ? (this.orchestrator.blueprint() ?? this.storedBlueprint())
      : this.storedBlueprint(),
  );

  protected readonly effectiveQaReport = computed<FactoryQaReportArtifact | null>(() =>
    this.isThisActiveProject()
      ? (this.orchestrator.qaReport() ?? this.storedQaReport())
      : this.storedQaReport(),
  );

  protected readonly effectiveTasks = computed<readonly FactoryTaskRecord[]>(() => {
    if (this.isThisActiveProject() && this.orchestrator.tasks().length > 0) {
      return this.orchestrator.tasks();
    }
    return this.storedTasks();
  });

  protected readonly tasksDoneCount = computed(
    () => this.effectiveTasks().filter((t) => t.status === 'done').length,
  );

  protected readonly effectivePauseReason = computed<string | null>(() => {
    if (this.isThisActiveProject()) {
      const live = this.orchestrator.pauseReason();
      if (live) return live;
    }
    const latestState = this.checkpoints()[0]?.state as { readonly pauseReason?: string } | undefined;
    return typeof latestState?.pauseReason === 'string' && latestState.pauseReason.trim()
      ? latestState.pauseReason
      : null;
  });

  protected readonly effectivePausedStage = computed<'dev_self_check' | 'qa_verification' | null>(
    () => {
      if (this.isThisActiveProject()) {
        const live = this.orchestrator.pausedStage();
        if (live) return live;
      }
      const latestState = this.checkpoints()[0]?.state as
        | { readonly pausedStage?: 'dev_self_check' | 'qa_verification' }
        | undefined;
      return latestState?.pausedStage === 'dev_self_check' ||
        latestState?.pausedStage === 'qa_verification'
        ? latestState.pausedStage
        : null;
    },
  );

  protected readonly effectiveFailingTaskLabel = computed<string | null>(() => {
    const active = this.isThisActiveProject() ? this.orchestrator.activeTask() : null;
    if (active) {
      return `${active.displayKey} · ${active.title}`;
    }
    const blocked = this.effectiveTasks().find((t) => t.status === 'blocked');
    return blocked ? `${blocked.displayKey} · ${blocked.title}` : null;
  });

  protected readonly effectiveTelemetry = computed<FactoryTurnTelemetry | null>(() => {
    if (this.isThisActiveProject() && this.orchestrator.lastTelemetry()) {
      return this.orchestrator.lastTelemetry();
    }
    const list = this.turnMetrics();
    return list.length > 0 ? list[0] : null;
  });

  protected readonly effectiveTraces = computed<readonly FactoryTrace[]>(() => {
    const proj = this.project();
    if (!proj) return [];
    const live = this.traceStore.tracesForProject(proj.id);
    if (live.length > 0) return live;
    return reconstructTracesFromHistory({
      projectId: proj.id,
      turnMetrics: this.turnMetrics(),
      checkpoints: this.checkpoints(),
      modelId: proj.modelId,
    });
  });

  protected readonly showPlanGate = computed(() => {
    const status = this.effectiveStatus();
    if (status === 'waiting_plan') return true;
    const phase = this.effectivePhase();
    if (
      status === 'paused' &&
      (phase === 'verification' || phase === 'coding') &&
      Boolean(this.effectivePauseReason() || this.effectivePausedStage() || this.effectiveQaReport())
    ) {
      return true;
    }
    return false;
  });

  protected readonly planGateMode = computed<'plan_gate' | 'qa_stall' | 'overview'>(() => {
    if (this.effectiveStatus() === 'waiting_plan') return 'plan_gate';
    if (this.showPlanGate()) return 'qa_stall';
    return 'overview';
  });

  constructor() {
    this.orchestrator.events$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((ev) => {
        const proj = this.project();
        if (!proj || ev.projectId !== proj.id) return;

        if (ev.kind === 'plan_gate_waiting' || ev.kind === 'guardrail_pause') {
          this.openPlanTab();
        }

        if (ev.kind === 'project_completed') {
          this.workbenchOpen.set(true);
          this.activeTab.set('preview');
        }

        if (
          ev.kind === 'file_written' ||
          ev.kind === 'file_patched' ||
          ev.kind === 'turn_completed' ||
          ev.kind === 'phase_changed' ||
          ev.kind === 'task_created' ||
          ev.kind === 'task_updated' ||
          ev.kind === 'task_moved' ||
          ev.kind === 'pm_message' ||
          ev.kind === 'plan_gate_waiting' ||
          ev.kind === 'project_completed' ||
          ev.kind === 'project_paused' ||
          ev.kind === 'project_error'
        ) {
          void this.refreshProjectData(proj.id);
        }
      });

    if (this.isBrowser) {
      const onBeforeUnload = (e: BeforeUnloadEvent): void => {
        if (this.orchestrator.isRunning()) {
          e.preventDefault();
          e.returnValue = '';
        }
      };
      window.addEventListener('beforeunload', onBeforeUnload);
      this.destroyRef.onDestroy(() => {
        window.removeEventListener('beforeunload', onBeforeUnload);
      });
    }
  }

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    const autoStart = this.route.snapshot.queryParamMap.get('autostart') === '1';

    void this.refreshSandboxHealth(false);

    if (id) {
      void this.loadProject(id, autoStart);
    } else {
      this.isLoading.set(false);
    }
  }

  canDeactivateFactory(): boolean | Promise<boolean> {
    if (!this.orchestrator.isRunning()) {
      return true;
    }
    this.leaveDialogOpen.set(true);
    return new Promise<boolean>((resolve) => {
      this.leaveResolver = resolve;
    });
  }

  protected resolveLeaveDialog(allowLeave: boolean): void {
    this.leaveDialogOpen.set(false);
    if (allowLeave && this.orchestrator.isRunning()) {
      this.orchestrator.pause();
    }
    const resolver = this.leaveResolver;
    this.leaveResolver = null;
    resolver?.(allowLeave);
  }

  protected async startBuild(): Promise<void> {
    const proj = this.project();
    if (!proj) return;
    try {
      await this.orchestrator.startProject(proj.id);
      await this.refreshProjectData(proj.id);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to start Factory build.');
    }
  }

  protected async resumeBuild(): Promise<void> {
    const proj = this.project();
    if (!proj) return;
    try {
      await this.orchestrator.resumeProject(proj.id);
      await this.refreshProjectData(proj.id);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to resume Factory build.');
    }
  }

  protected pauseBuild(): void {
    this.orchestrator.pause();
    this.toast.info('Pausing Software Factory turn…');
  }

  protected async onApprovePlan(editedBlueprint: FactoryBlueprintDag): Promise<void> {
    const proj = this.project();
    if (!proj) return;
    try {
      await this.orchestrator.approvePlan(proj.id, editedBlueprint);
      await this.refreshProjectData(proj.id);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to approve Blueprint plan.');
    }
  }

  protected async onRevisePlan(req: FactoryPlanRevisionRequest): Promise<void> {
    const proj = this.project();
    if (!proj) return;
    try {
      await this.orchestrator.revisePlan(proj.id, req.feedback, { rerunPrd: req.rerunPrd });
      await this.refreshProjectData(proj.id);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to revise plan.');
    }
  }

  protected openPlanTab(): void {
    this.workbenchOpen.set(true);
    this.activeTab.set('plan');
  }

  protected openPreviewTab(): void {
    this.workbenchOpen.set(true);
    this.activeTab.set('preview');
  }

  protected async onSendPmMessage(text: string): Promise<void> {
    const proj = this.project();
    if (!proj) return;

    const trimmed = text.trim();
    if (!trimmed) return;

    const targetAgent = this.activeChatAgent();
    // Optimistic UI update: display the customer's message immediately before LLM inference
    const customerMessageId = makeFactoryMsgId('msg-cust');
    const createdAt = Date.now();
    const optimisticMessage: FactoryMessageRecord = {
      id: customerMessageId,
      projectId: proj.id,
      channel: targetAgent,
      sender: 'customer',
      intent: targetAgent === 'product_manager' ? 'status' : 'change_request',
      content: trimmed,
      linkedTaskIds: [],
      createdAt,
    };
    this.messages.update((prev) => [...prev, optimisticMessage]);

    try {
      const res = await this.pmChat.sendCustomerMessage({
        project: proj,
        text: trimmed,
        prd: this.effectivePrd(),
        blueprint: this.effectiveBlueprint(),
        targetAgent,
        customerMessageId,
        createdAt,
      });
      await this.refreshProjectData(proj.id);
      if (res.prdDraft) {
        this.toast.info('Business Analyst drafted a PRD — click Approve PRD to start Architect & PM.');
      } else if (res.createdTasks.length > 0 || res.reopenedTasks.length > 0) {
        const label = targetAgent === 'product_manager' ? 'PM' : 'BA';
        this.toast.success(
          `${label} updated the Kanban board (${res.createdTasks.length} new, ${res.reopenedTasks.length} reopened).`,
        );
      }
    } catch (err) {
      const label = targetAgent === 'product_manager' ? 'Project Manager' : 'Business Analyst';
      this.toast.error(err instanceof Error ? err.message : `${label} failed to respond.`);
    }
  }

  protected async onApprovePrd(ev: FactoryPrdApprovalEvent): Promise<void> {
    const proj = this.project();
    if (!proj) return;
    try {
      const updatedMsg = await this.pmChat.updatePrdMessageStatus(ev.message, 'approved');
      this.messages.update((list) =>
        list.map((m) => (m.id === updatedMsg.id ? updatedMsg : m)),
      );
      this.toast.success('PRD approved — Architect & PM are breaking down SOLID/SRP tasks.');
      await this.orchestrator.approvePrdAndStartBuild(
        proj.id,
        ev.prd,
        ev.requirementFolder,
      );
      await this.refreshProjectData(proj.id);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to start build from PRD.');
    }
  }

  protected async onRequestPrdChanges(message: FactoryMessageRecord): Promise<void> {
    try {
      const updatedMsg = await this.pmChat.updatePrdMessageStatus(message, 'revision_requested');
      this.messages.update((list) =>
        list.map((m) => (m.id === updatedMsg.id ? updatedMsg : m)),
      );
    } catch {
      // Non-fatal UI status update
    }
  }

  protected async onRunPendingTasks(): Promise<void> {
    const proj = this.project();
    if (!proj) return;
    try {
      await this.orchestrator.runPendingTasks(proj.id);
      await this.refreshProjectData(proj.id);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to execute pending tasks.');
    }
  }

  protected async onRetryBlockedTask(task: FactoryTaskRecord): Promise<void> {
    const proj = this.project();
    if (!proj) return;
    try {
      this.toast.info(`Retrying ${task.displayKey} (${task.title})…`);
      await this.orchestrator.retryBlockedTask(proj.id, task.id);
      await this.refreshProjectData(proj.id);
    } catch (err) {
      this.toast.error(
        err instanceof Error ? err.message : `Failed to retry task ${task.displayKey}.`,
      );
    }
  }

  protected async onSendQaToDeveloper(developerNote: string): Promise<void> {
    const proj = this.project();
    if (!proj) return;
    try {
      await this.orchestrator.sendQaFailureToDeveloper(proj.id, developerNote);
      await this.refreshProjectData(proj.id);
    } catch (err) {
      this.toast.error(
        err instanceof Error ? err.message : 'Failed to send QA errors to Developer.',
      );
    }
  }

  protected async onContinueToDocs(): Promise<void> {
    const proj = this.project();
    if (!proj) return;
    try {
      await this.orchestrator.continueToDocumentation(proj.id);
      await this.refreshProjectData(proj.id);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to continue to documentation.');
    }
  }

  protected onAgentSelected(role: FactoryRole): void {
    this.selectedRole.set(role);
    this.workbenchOpen.set(true);
    switch (role) {
      case 'business_analyst':
        this.activeChatAgent.set('business_analyst');
        this.activeTab.set('chat');
        break;
      case 'product_manager':
        this.activeChatAgent.set('product_manager');
        this.activeTab.set('chat');
        break;
      case 'architect':
        this.activeTab.set('plan');
        break;
      case 'engineer':
        this.activeTab.set('board');
        break;
      case 'qa_engineer':
        this.activeTab.set('console');
        break;
    }
  }

  protected onStationSelected(station: FactoryStationId): void {
    this.workbenchOpen.set(true);
    switch (station) {
      case 'ba_desk':
        this.selectedRole.set('business_analyst');
        this.activeChatAgent.set('business_analyst');
        this.activeTab.set('chat');
        break;
      case 'pm_desk':
        this.selectedRole.set('product_manager');
        this.activeChatAgent.set('product_manager');
        this.activeTab.set('chat');
        break;
      case 'architecture_board':
        this.selectedRole.set('product_manager');
        this.activeTab.set('board');
        break;
      case 'architect_desk':
        this.selectedRole.set('architect');
        this.activeTab.set('plan');
        break;
      case 'coding_cubicles':
        this.selectedRole.set('engineer');
        this.activeTab.set('board');
        break;
      case 'sandbox_lab':
        this.selectedRole.set('qa_engineer');
        this.activeTab.set('console');
        break;
      case 'meeting_table':
        this.activeTab.set('chat');
        break;
      case 'coffee_pantry':
        break;
    }
  }

  protected async refreshSandboxHealth(_force: boolean): Promise<void> {
    const proj = this.project();
    if (!proj) return;
    this.isCheckingSandbox.set(true);
    try {
      await this.webcontainer.boot(proj.id);
    } finally {
      this.isCheckingSandbox.set(false);
    }
  }

  protected async deleteFile(path: string): Promise<void> {
    const proj = this.project();
    if (!proj) return;
    await this.persistence.deleteFile(proj.id, path);
    this.files.set(await this.persistence.listFiles(proj.id));
  }

  protected statusLabel(status: FactoryProjectStatus): string {
    switch (status) {
      case 'running':
        return 'Running';
      case 'waiting_plan':
        return 'Plan Gate';
      case 'paused':
        return 'Paused';
      case 'completed':
        return 'Completed';
      case 'error':
        return 'Error';
      default:
        return 'Idle';
    }
  }

  protected statusVariant(status: FactoryProjectStatus): BadgeVariant {
    switch (status) {
      case 'completed':
        return 'default';
      case 'error':
        return 'destructive';
      default:
        return 'secondary';
    }
  }

  private async loadProject(id: string, autoStart: boolean): Promise<void> {
    this.isLoading.set(true);
    try {
      await this.refreshProjectData(id);
      const proj = this.project();
      if (proj && proj.status === 'waiting_plan') {
        this.openPlanTab();
      } else if (proj && proj.status === 'idle' && !this.orchestrator.isRunning()) {
        this.workbenchOpen.set(true);
        this.activeTab.set('chat');
        if (autoStart && proj.brief.trim().length > 0) {
          void this.kickoffBaChat(proj);
        }
      }
    } catch (err) {
      console.error('[FactoryWorkspacePage] Failed to load project:', err);
      this.project.set(null);
    } finally {
      this.isLoading.set(false);
    }
  }

  private async kickoffBaChat(proj: FactoryProject): Promise<void> {
    try {
      const res = await this.pmChat.kickoffInitialPrd({
        project: proj,
        prd: this.effectivePrd(),
        blueprint: this.effectiveBlueprint(),
      });
      if (res) {
        await this.refreshProjectData(proj.id);
      }
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Business Analyst failed to draft initial PRD.');
    }
  }

  private async refreshProjectData(id: string): Promise<void> {
    const [proj, files, checkpoints, artifacts, metrics, tasks] = await Promise.all([
      this.persistence.getProject(id),
      this.persistence.listFiles(id),
      this.persistence.listCheckpoints(id),
      this.persistence.listArtifacts(id),
      this.persistence.listTurnMetrics(id),
      typeof this.persistence.listTasks === 'function'
        ? this.persistence.listTasks(id)
        : Promise.resolve([]),
    ]);
    this.project.set(proj);
    this.files.set(files);
    this.checkpoints.set(checkpoints);
    this.turnMetrics.set(metrics);
    this.storedTasks.set(tasks);

    if (proj && typeof this.persistence.listMessages === 'function') {
      const msgs = await this.pmChat.loadMessages(proj).catch(() => []);
      this.messages.set(msgs);
    }

    const latestByKind = (kind: string) =>
      artifacts
        .filter((a) => a.kind === kind)
        .sort((a, b) => b.version - a.version || b.createdAt - a.createdAt)[0];

    const prdArt = latestByKind('prd');
    const bpArt = latestByKind('blueprint_dag');
    const qaArt = latestByKind('qa_report');

    this.storedPrd.set(prdArt ? (prdArt.content as unknown as FactoryPrdArtifact) : null);
    this.storedBlueprint.set(bpArt ? (bpArt.content as unknown as FactoryBlueprintDag) : null);
    this.storedQaReport.set(qaArt ? (qaArt.content as unknown as FactoryQaReportArtifact) : null);
  }
}
