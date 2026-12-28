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
  type FactoryBlueprintDag,
  type FactoryCheckpointRecord,
  type FactoryFileRecord,
  type FactoryPhase,
  type FactoryPrdArtifact,
  type FactoryProject,
  type FactoryProjectStatus,
  type FactoryQaReportArtifact,
  type FactoryRole,
  type FactoryTurnTelemetry,
  type SandboxHealthSummary,
} from '../../services/software-factory/factory.types';
import { WebContainerService } from '../../services/webcontainer/webcontainer.service';
import { LkToastService } from '../../services/toast.service';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';
import type { FactoryStationId } from './components/factory-pixel-art';
import {
  FactoryPlanGateComponent,
  type FactoryPlanRevisionRequest,
} from './components/factory-plan-gate.component';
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
    FactoryPlanGateComponent,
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
        <!-- Left Pane: Docked Whiteboard + 2D Agentopia Factory Floor + Slide-in Plan Gate -->
        <div
          class="flex min-h-0 min-w-0 flex-col overflow-hidden"
          [class]="workbenchOpen() ? 'h-[48%] shrink-0 lg:h-auto lg:flex-1' : 'flex-1'"
        >
          <app-factory-whiteboard
            [phase]="effectivePhase()"
            [blueprint]="effectiveBlueprint()"
            [files]="files()"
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
              [activeRole]="isThisActiveProject() ? orchestrator.activeRole() : null"
              [isRunning]="isActiveProjectRunning()"
              [currentFilePath]="isThisActiveProject() ? orchestrator.currentFilePath() : null"
              [sandboxReady]="true"
              [pauseReason]="effectivePauseReason()"
              [selectedRole]="selectedRole()"
              (agentSelected)="onAgentSelected($event)"
              (stationSelected)="onStationSelected($event)"
              (approvalPromptClicked)="planGateExpanded.set(true)"
            />
          </div>

          @if (showPlanGate() && planGateExpanded()) {
            <app-factory-plan-gate
              [mode]="planGateMode()"
              [blueprint]="effectiveBlueprint()"
              [qaReport]="effectiveQaReport()"
              [pauseReason]="effectivePauseReason()"
              [isBusy]="isActiveProjectRunning()"
              (approvePlan)="onApprovePlan($event)"
              (revisePlan)="onRevisePlan($event)"
              (resumeRequested)="resumeBuild()"
              (continueToDocsRequested)="onContinueToDocs()"
            />
          }
        </div>

        <!-- Right Pane: Tabbed Interactive Workbench -->
        @if (workbenchOpen()) {
          <aside
            class="min-h-0 w-full flex-1 overflow-hidden border-t border-border lg:w-[460px] lg:flex-none lg:shrink-0 lg:border-t-0 lg:border-l xl:w-[540px]"
          >
            <app-factory-workbench
              [activeTab]="activeTab()"
              [projectTitle]="project()?.title ?? ''"
              [files]="files()"
              [consoleLogs]="isThisActiveProject() ? orchestrator.consoleLogs() : []"
              [streamingText]="isThisActiveProject() ? orchestrator.streamingText() : ''"
              [prd]="effectivePrd()"
              [blueprint]="effectiveBlueprint()"
              [qaReport]="effectiveQaReport()"
              [turnMetrics]="turnMetrics()"
              [checkpoints]="checkpoints()"
              (tabChange)="activeTab.set($event)"
              (deleteFile)="deleteFile($event)"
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
  protected readonly PanelCloseIcon = LucidePanelRightClose;
  protected readonly PanelOpenIcon = LucidePanelRightOpen;
  protected readonly PauseIcon = LucidePause;
  protected readonly PlayIcon = LucidePlay;
  protected readonly ResumeIcon = LucideRotateCcw;

  protected readonly project = signal<FactoryProject | null>(null);
  protected readonly files = signal<readonly FactoryFileRecord[]>([]);
  protected readonly checkpoints = signal<readonly FactoryCheckpointRecord[]>([]);
  protected readonly turnMetrics = signal<readonly FactoryTurnTelemetry[]>([]);
  protected readonly storedPrd = signal<FactoryPrdArtifact | null>(null);
  protected readonly storedBlueprint = signal<FactoryBlueprintDag | null>(null);
  protected readonly storedQaReport = signal<FactoryQaReportArtifact | null>(null);
  protected readonly isLoading = signal<boolean>(true);
  protected readonly isCheckingSandbox = signal<boolean>(false);

  protected readonly workbenchOpen = signal<boolean>(true);
  protected readonly activeTab = signal<FactoryWorkbenchTab>('preview');
  protected readonly selectedRole = signal<FactoryRole>('product_manager');
  protected readonly planGateExpanded = signal<boolean>(true);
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

  protected readonly effectivePauseReason = computed<string | null>(() =>
    this.isThisActiveProject() ? this.orchestrator.pauseReason() : null,
  );

  protected readonly effectiveTelemetry = computed<FactoryTurnTelemetry | null>(() => {
    if (this.isThisActiveProject() && this.orchestrator.lastTelemetry()) {
      return this.orchestrator.lastTelemetry();
    }
    const list = this.turnMetrics();
    return list.length > 0 ? list[0] : null;
  });

  protected readonly showPlanGate = computed(() => {
    const status = this.effectiveStatus();
    if (status === 'waiting_plan') return true;
    if (status === 'paused' && Boolean(this.effectivePauseReason() || this.effectiveQaReport())) {
      return true;
    }
    return false;
  });

  protected readonly planGateMode = computed<'plan_gate' | 'qa_stall'>(() =>
    this.effectiveStatus() === 'waiting_plan' ? 'plan_gate' : 'qa_stall',
  );

  constructor() {
    this.orchestrator.events$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((ev) => {
        const proj = this.project();
        if (!proj || ev.projectId !== proj.id) return;

        if (ev.kind === 'plan_gate_waiting' || ev.kind === 'guardrail_pause') {
          this.planGateExpanded.set(true);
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
      case 'product_manager':
      case 'architect':
        this.activeTab.set('artifacts');
        break;
      case 'engineer':
        this.activeTab.set('files');
        break;
      case 'qa_engineer':
        this.activeTab.set('console');
        break;
    }
  }

  protected onStationSelected(station: FactoryStationId): void {
    this.workbenchOpen.set(true);
    switch (station) {
      case 'product_desk':
        this.selectedRole.set('product_manager');
        this.activeTab.set('artifacts');
        break;
      case 'architecture_board':
        this.selectedRole.set('architect');
        this.activeTab.set('artifacts');
        break;
      case 'coding_cubicles':
        this.selectedRole.set('engineer');
        this.activeTab.set('files');
        break;
      case 'sandbox_lab':
        this.selectedRole.set('qa_engineer');
        this.activeTab.set('console');
        break;
      case 'release_dock':
        this.activeTab.set('preview');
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
      if (proj && autoStart && proj.status === 'idle' && !this.orchestrator.isRunning()) {
        void this.startBuild();
      }
    } catch (err) {
      console.error('[FactoryWorkspacePage] Failed to load project:', err);
      this.project.set(null);
    } finally {
      this.isLoading.set(false);
    }
  }

  private async refreshProjectData(id: string): Promise<void> {
    const [proj, files, checkpoints, artifacts, metrics] = await Promise.all([
      this.persistence.getProject(id),
      this.persistence.listFiles(id),
      this.persistence.listCheckpoints(id),
      this.persistence.listArtifacts(id),
      this.persistence.listTurnMetrics(id),
    ]);
    this.project.set(proj);
    this.files.set(files);
    this.checkpoints.set(checkpoints);
    this.turnMetrics.set(metrics);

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
