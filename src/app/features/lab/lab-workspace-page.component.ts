import { isPlatformBrowser } from '@angular/common';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  OnInit,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  LucideArrowLeft,
  LucidePanelRightClose,
  LucidePanelRightOpen,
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
import { LkButton } from '../../components/ui/button';
import { LkIcon } from '../../components/ui/icon/icon';
import type {
  LabAgentRole,
  LabComputePreference,
  LabRunMode,
  LabSolverPreset,
} from '../../services/lab/lab.types';
import { LabWorkflowService } from '../../services/lab/lab-workflow.service';
import { LkToastService } from '../../services/toast.service';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';
import { LabProgressPanelComponent } from './components/lab-progress-panel.component';
import { LabSimulationCanvasComponent } from './components/lab-simulation-canvas.component';
import type { CanDeactivateLabWorkspace } from './lab-active-run.guard';

@Component({
  selector: 'app-lab-workspace-page',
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
    LkButton,
    LkIcon,
    LabSimulationCanvasComponent,
    LabProgressPanelComponent,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header [threadTitle]="headerTitle()" />

    <!-- Workspace Sub-Toolbar -->
    <div
      class="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border bg-muted/20 px-4"
    >
      <div class="flex min-w-0 items-center gap-2">
        <a lkButton routerLink="/app/lab" variant="ghost" size="sm" class="h-8 gap-1.5 px-2.5 text-xs">
          <lk-icon [icon]="ArrowLeftIcon" size="xs" />
          <span>Projects</span>
        </a>
      </div>
      <button
        lkButton
        type="button"
        variant="outline"
        size="sm"
        class="h-8 shrink-0 gap-1.5 px-2.5 text-xs"
        (click)="panelOpen.set(!panelOpen())"
        [title]="panelOpen() ? 'Collapse side panel' : 'Expand side panel'"
        aria-label="Toggle research side panel"
      >
        <lk-icon [icon]="panelOpen() ? PanelCloseIcon : PanelOpenIcon" size="xs" />
        <span class="hidden sm:inline">{{ panelOpen() ? 'Hide Console' : 'Show Console' }}</span>
      </button>
    </div>

    <!-- Main Split Layout: 2D Lab Simulation + Right Progress Panel -->
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
      <div
        class="relative min-w-0 overflow-hidden"
        [class]="panelOpen() ? 'h-[42%] shrink-0 lg:h-auto lg:flex-1' : 'flex-1'"
      >
        <app-lab-simulation-canvas
          [isRunning]="workflow.isRunning()"
          [activeRole]="workflow.activeRole()"
          [selectedRole]="selectedRole()"
          (agentSelected)="selectedRole.set($event)"
        />
      </div>

      @if (panelOpen()) {
        <aside
          class="min-h-0 w-full flex-1 overflow-hidden border-t border-border lg:w-[400px] lg:flex-none lg:shrink-0 lg:border-t-0 lg:border-l"
        >
          <app-lab-progress-panel
            [selectedRole]="selectedRole()"
            (hypothesisSubmitted)="onHypothesisSubmitted($event)"
          />
        </aside>
      }
    </div>

    <!-- Leave / Navigation Blocking Warning Dialog -->
    <lk-alert-dialog [(open)]="leaveDialogOpen">
      <lk-alert-dialog-content>
        <lk-alert-dialog-header>
          <lk-alert-dialog-title>Research Turn In Progress</lk-alert-dialog-title>
          <lk-alert-dialog-description>
            Your AI scientists are currently running an active research step. Leaving now will stop
            the in-flight turn, though your last completed checkpoint is safely saved.
          </lk-alert-dialog-description>
        </lk-alert-dialog-header>
        <lk-alert-dialog-footer>
          <button lkAlertDialogCancel type="button" (click)="resolveLeaveDialog(false)">
            Stay in Lab
          </button>
          <button lkAlertDialogAction type="button" (click)="resolveLeaveDialog(true)">
            Leave &amp; Save Checkpoint
          </button>
        </lk-alert-dialog-footer>
      </lk-alert-dialog-content>
    </lk-alert-dialog>
  `,
})
export class LabWorkspacePageComponent implements OnInit, CanDeactivateLabWorkspace {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly toast = inject(LkToastService);
  protected readonly workflow = inject(LabWorkflowService);

  protected readonly panelOpen = signal<boolean>(true);
  protected readonly selectedRole = signal<LabAgentRole>('professor');
  protected readonly leaveDialogOpen = signal<boolean>(false);

  protected readonly ArrowLeftIcon = LucideArrowLeft;
  protected readonly PanelCloseIcon = LucidePanelRightClose;
  protected readonly PanelOpenIcon = LucidePanelRightOpen;

  protected readonly headerTitle = computed(
    () => this.workflow.activeProject()?.title ?? 'New Research Simulation',
  );

  private pendingLeaveResolver: ((allow: boolean) => void) | null = null;
  private beforeUnloadAttached = false;

  private readonly beforeUnloadHandler = (event: BeforeUnloadEvent): void => {
    if (this.workflow.isRunning()) {
      event.preventDefault();
      event.returnValue = '';
    }
  };

  constructor() {
    effect(() => {
      if (!this.isBrowser) return;
      if (this.workflow.isRunning()) {
        this.attachBeforeUnload();
      } else {
        this.detachBeforeUnload();
      }
    });

    this.destroyRef.onDestroy(() => {
      this.detachBeforeUnload();
      if (this.pendingLeaveResolver) {
        this.pendingLeaveResolver(false);
        this.pendingLeaveResolver = null;
      }
    });
  }

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const projectId = params.get('id');
      if (!projectId) {
        this.workflow.resetToIdleNewLab();
      } else if (this.workflow.activeProject()?.id !== projectId) {
        void this.loadExistingProject(projectId);
      }
    });
  }

  canDeactivateLab(): boolean | Promise<boolean> {
    if (!this.workflow.isRunning()) {
      return true;
    }
    this.leaveDialogOpen.set(true);
    return new Promise<boolean>((resolve) => {
      this.pendingLeaveResolver = resolve;
    });
  }

  protected resolveLeaveDialog(allow: boolean): void {
    this.leaveDialogOpen.set(false);
    if (allow) {
      this.workflow.abortActiveTurn();
    }
    const resolver = this.pendingLeaveResolver;
    this.pendingLeaveResolver = null;
    resolver?.(allow);
  }

  protected async onHypothesisSubmitted(payload: {
    readonly hypothesis: string;
    readonly runMode: LabRunMode;
    readonly computePreference: LabComputePreference;
    readonly solverPreset: LabSolverPreset;
  }): Promise<void> {
    try {
      const project = await this.workflow.startNewResearch(payload.hypothesis, payload.runMode, {
        computePreference: payload.computePreference,
        solverPreset: payload.solverPreset,
      });
      await this.router.navigate(['/app/lab/project', project.id], { replaceUrl: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start research project.';
      this.toast.error(msg);
    }
  }

  private async loadExistingProject(projectId: string): Promise<void> {
    const loaded = await this.workflow.loadProject(projectId);
    if (!loaded) {
      this.toast.error('Research project not found.');
      void this.router.navigate(['/app/lab'], { replaceUrl: true });
    }
  }

  private attachBeforeUnload(): void {
    if (!this.isBrowser || this.beforeUnloadAttached) return;
    window.addEventListener('beforeunload', this.beforeUnloadHandler);
    this.beforeUnloadAttached = true;
  }

  private detachBeforeUnload(): void {
    if (!this.isBrowser || !this.beforeUnloadAttached) return;
    window.removeEventListener('beforeunload', this.beforeUnloadHandler);
    this.beforeUnloadAttached = false;
  }
}
