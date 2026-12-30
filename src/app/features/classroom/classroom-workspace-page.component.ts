import { Component, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  LucideAlertCircle,
  LucideArrowLeft,
  LucideBell,
  LucideBellOff,
  LucideCheckCircle2,
  LucideDownload,
  LucideGraduationCap,
  LucideLoader2,
  LucideSend,
} from '@lucide/angular';
import { LkBadge } from '../../components/ui/badge';
import { LkButton } from '../../components/ui/button';
import { LkIcon } from '../../components/ui/icon/icon';
import { LkSidebarTrigger } from '../../components/ui/sidebar';
import { ClassroomSessionService } from '../../services/classroom/classroom-session.service';
import type { ClassroomPedagogicalStage } from '../../services/classroom/classroom.types';
import { ClassroomDialogBoxComponent } from './components/classroom-dialog-box.component';
import { ClassroomMasteryDrawerComponent } from './components/classroom-mastery-drawer.component';
import { ClassroomQuizDrawerComponent } from './components/classroom-quiz-drawer.component';
import { ClassroomSimulationCanvasComponent } from './components/classroom-simulation-canvas.component';
import { ClassroomWhiteboardComponent } from './components/classroom-whiteboard.component';

const STAGES: readonly { readonly id: ClassroomPedagogicalStage; readonly label: string }[] = [
  { id: 'introduce', label: 'Introduce' },
  { id: 'explore', label: 'Explore' },
  { id: 'practice', label: 'Practice' },
  { id: 'reflect', label: 'Reflect' },
];

const MENTION_CHIPS: readonly {
  readonly handle: string;
  readonly label: string;
  readonly color: string;
}[] = [
  { handle: '@teacher', label: '@Teacher', color: '#0f766e' },
  { handle: '@alex', label: '@Alex', color: '#2563eb' },
  { handle: '@sam', label: '@Sam', color: '#d97706' },
];

@Component({
  selector: 'app-classroom-workspace-page',
  imports: [
    FormsModule,
    RouterLink,
    LkBadge,
    LkButton,
    LkIcon,
    LkSidebarTrigger,
    ClassroomSimulationCanvasComponent,
    ClassroomWhiteboardComponent,
    ClassroomMasteryDrawerComponent,
    ClassroomQuizDrawerComponent,
    ClassroomDialogBoxComponent,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <header class="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
      <div class="flex min-w-0 items-center gap-2">
        <lk-sidebar-trigger />
        <a lkButton variant="ghost" size="sm" routerLink="/app/classroom">
          <lk-icon [icon]="BackIcon" size="xs" />
          Lessons
        </a>
        <lk-icon [icon]="GradIcon" size="sm" class="shrink-0 text-primary" />
        <h1 class="truncate text-sm font-semibold">
          {{ store.session()?.title ?? 'Classroom' }}
        </h1>
      </div>

      @if (store.session(); as sess) {
        <div class="flex items-center gap-2">
          <!-- Clickable 4-Stage FSM Pills -->
          <div class="hidden items-center gap-1 rounded-md border border-border bg-muted/40 p-0.5 md:flex" role="tablist" aria-label="Lesson stage">
            @for (st of stages; track st.id) {
              <button
                type="button"
                role="tab"
                [attr.aria-selected]="sess.stage === st.id"
                class="rounded px-2 py-1 text-[11px] font-medium transition-colors"
                [class]="sess.stage === st.id
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'"
                (click)="onStageClick(st.id)"
              >
                {{ st.label }}
              </button>
            }
          </div>

          <!-- Sam Misconception Status Pill -->
          @if (store.activeMisconception(); as misc) {
            <span
              lkBadge
              [variant]="store.isActiveMisconceptionResolved() ? 'secondary' : 'outline'"
              class="hidden items-center gap-1 text-[10px] sm:inline-flex"
              [class.border-amber-500/50]="!store.isActiveMisconceptionResolved()"
              [class.text-amber-600]="!store.isActiveMisconceptionResolved()"
              [class.dark:text-amber-400]="!store.isActiveMisconceptionResolved()"
              [title]="store.isActiveMisconceptionResolved() ? 'Resolved: ' + misc.statement : 'Sam holds: ' + misc.statement"
            >
              <lk-icon
                [icon]="store.isActiveMisconceptionResolved() ? CheckIcon : AlertIcon"
                size="xs"
              />
              {{ store.isActiveMisconceptionResolved() ? 'Sam Corrected' : 'Sam Misconception' }}
            </span>
          }

          <!-- Auto-Nudge Timer Toggle -->
          <button
            type="button"
            lkButton
            variant="ghost"
            size="sm"
            class="h-8 gap-1 px-2 text-xs"
            [title]="store.autoNudgeEnabled() ? 'Auto-nudge ON (15s peer / 60s teacher)' : 'Auto-nudge OFF'"
            (click)="onToggleAutoNudge()"
          >
            <lk-icon [icon]="store.autoNudgeEnabled() ? BellIcon : BellOffIcon" size="xs" />
            <span class="hidden lg:inline">
              {{ store.autoNudgeEnabled() ? 'Nudge On' : 'Nudge Off' }}
            </span>
          </button>

          <!-- Export Markdown Notes -->
          <button
            type="button"
            lkButton
            variant="outline"
            size="sm"
            class="h-8 gap-1 px-2 text-xs"
            title="Export lesson notes, mastery summary, quiz, and transcript as Markdown"
            (click)="onExportMarkdown()"
          >
            <lk-icon [icon]="DownloadIcon" size="xs" />
            <span class="hidden sm:inline">Export</span>
          </button>
        </div>
      }
    </header>

    @if (store.isLoading()) {
      <div class="flex flex-1 items-center justify-center text-sm text-muted-foreground">
        Loading classroom session…
      </div>
    } @else if (!store.session()) {
      <div class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p class="text-sm font-semibold">{{ store.error() ?? 'Session not found.' }}</p>
        <a lkButton size="sm" routerLink="/app/classroom">Back to Classrooms</a>
      </div>
    } @else {
      <!-- Split Workspace: Main 2D Canvas + Dialog/Input | Side Lesson Whiteboard -->
      <div class="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px]">
        <!-- Main Stage Pane -->
        <div class="flex min-h-0 flex-col justify-between overflow-hidden bg-[#1e1b24]">
          <div class="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-2">
            <app-classroom-simulation-canvas
              class="max-h-full w-full max-w-[920px] rounded-lg border border-white/10 shadow-2xl"
              [activeSlideTitle]="store.activeSlide()?.title ?? ''"
              [activeSpeaker]="store.activeSpeaker()"
              [isGenerating]="store.isGenerating()"
              [peerReactions]="store.peerReactions()"
            />
          </div>

          <app-classroom-dialog-box
            [entries]="store.dialogEntries()"
            [isGenerating]="store.isGenerating()"
            [activeSpeaker]="store.activeSpeaker()"
          />

          <div class="shrink-0 border-t border-border bg-card px-3 pt-2 pb-2.5">
            <!-- Quick @mention chips -->
            <div class="mb-1.5 flex items-center gap-1.5">
              <span class="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Ask:
              </span>
              @for (chip of mentionChips; track chip.handle) {
                <button
                  type="button"
                  class="rounded-full border border-border px-2 py-0.5 text-[11px] font-medium transition-colors hover:bg-muted"
                  [style.color]="chip.color"
                  [disabled]="store.isGenerating()"
                  (click)="insertMention(chip.handle)"
                >
                  {{ chip.label }}
                </button>
              }
            </div>

            <form class="flex items-center gap-2" (ngSubmit)="onSend()">
              <input
                type="text"
                class="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
                placeholder="Ask @Teacher, @Alex, or @Sam — or reply to the prompt…"
                [disabled]="store.isGenerating()"
                [ngModel]="draft()"
                (ngModelChange)="onDraftChange($event)"
                name="learnerMessage"
                aria-label="Message the classroom"
              />
              <button
                type="submit"
                lkButton
                size="sm"
                [disabled]="!draft().trim() || store.isGenerating()"
              >
                @if (store.isGenerating()) {
                  <lk-icon [icon]="SpinnerIcon" size="xs" class="animate-spin" />
                } @else {
                  <lk-icon [icon]="SendIcon" size="xs" />
                }
                Send
              </button>
            </form>
          </div>
        </div>

        <!-- Side Pane: Tabbed Whiteboard | Mastery & Trace -->
        <aside class="flex min-h-0 flex-col border-t border-border bg-card lg:border-t-0 lg:border-l">
          <div
            class="flex shrink-0 items-center border-b border-border bg-muted/20"
            role="tablist"
            aria-label="Classroom side panel"
          >
            <button
              type="button"
              role="tab"
              [attr.aria-selected]="sideTab() === 'whiteboard'"
              class="flex-1 border-b-2 px-3 py-2 text-xs font-medium transition-colors"
              [class]="sideTab() === 'whiteboard'
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'"
              (click)="sideTab.set('whiteboard')"
            >
              Whiteboard
            </button>
            <button
              type="button"
              role="tab"
              [attr.aria-selected]="sideTab() === 'mastery'"
              class="flex flex-1 items-center justify-center gap-1.5 border-b-2 px-2 py-2 text-xs font-medium transition-colors"
              [class]="sideTab() === 'mastery'
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'"
              (click)="sideTab.set('mastery')"
            >
              <span>Mastery</span>
              @if (store.dueConceptCount() > 0) {
                <span
                  lkBadge
                  variant="outline"
                  class="border-amber-500/50 px-1 py-0 text-[9px] text-amber-600 dark:text-amber-400"
                >
                  {{ store.dueConceptCount() }}
                </span>
              }
            </button>
            <button
              type="button"
              role="tab"
              [attr.aria-selected]="sideTab() === 'quiz'"
              class="flex flex-1 items-center justify-center gap-1 border-b-2 px-2 py-2 text-xs font-medium transition-colors"
              [class]="sideTab() === 'quiz'
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'"
              (click)="sideTab.set('quiz')"
            >
              <span>Quiz</span>
            </button>
          </div>

          @if (sideTab() === 'whiteboard') {
            <app-classroom-whiteboard
              class="min-h-0 flex-1"
              [slides]="store.slides()"
              [activeIndex]="store.activeSlideIndex()"
              [generatedBy]="store.lessonPlan()?.generatedBy ?? null"
              (slideChange)="onSlideChange($event)"
            />
          } @else if (sideTab() === 'mastery') {
            <app-classroom-mastery-drawer
              class="min-h-0 flex-1"
              [snapshots]="store.effectiveMasterySnapshots()"
              [activeConceptId]="store.activeSlide()?.conceptId ?? null"
              [profile]="store.learnerProfile()"
              [traces]="store.traces()"
              [isReflecting]="store.isReflecting()"
              [reflectionNotice]="store.lastReflectionNotice()"
              [crossSessionLinks]="store.crossSessionLinks()"
              [isLinkingAmem]="store.isLinkingAmem()"
              (analyzeNow)="onAnalyzeNow()"
              (refreshLinks)="onRefreshLinks()"
            />
          } @else {
            <app-classroom-quiz-drawer
              class="min-h-0 flex-1"
              [quiz]="store.quizState()"
              [isGenerating]="store.isGeneratingQuiz()"
              [isGrading]="store.isGradingQuiz()"
              (generateQuiz)="onGenerateQuiz()"
              (submitAnswer)="onSubmitQuizAnswer($event)"
            />
          }
        </aside>
      </div>
    }
  `,
})
export class ClassroomWorkspacePageComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  readonly store = inject(ClassroomSessionService);

  readonly BackIcon = LucideArrowLeft;
  readonly GradIcon = LucideGraduationCap;
  readonly SendIcon = LucideSend;
  readonly SpinnerIcon = LucideLoader2;
  readonly BellIcon = LucideBell;
  readonly BellOffIcon = LucideBellOff;
  readonly AlertIcon = LucideAlertCircle;
  readonly CheckIcon = LucideCheckCircle2;
  readonly DownloadIcon = LucideDownload;

  readonly stages = STAGES;
  readonly mentionChips = MENTION_CHIPS;
  readonly draft = signal('');
  readonly sideTab = signal<'whiteboard' | 'mastery' | 'quiz'>('whiteboard');

  async ngOnInit(): Promise<void> {
    const id = this.route.snapshot.paramMap.get('id');
    if (id) {
      await this.store.loadSession(id);
    }
  }

  ngOnDestroy(): void {
    this.store.clearInactivityTimers();
  }

  onDraftChange(value: string): void {
    this.draft.set(value);
    this.store.onLearnerTyping();
  }

  insertMention(handle: string): void {
    const current = this.draft().trimStart();
    if (current.toLowerCase().startsWith(handle.toLowerCase())) {
      return;
    }
    const stripped = current.replace(/^@(teacher|prof|alex|sam|inquisitive|skeptic|misconception|peera|peerb)\b[,:\s-]*/i, '');
    this.draft.set(`${handle} ${stripped}`);
    this.store.onLearnerTyping();
  }

  onStageClick(stage: ClassroomPedagogicalStage): void {
    void this.store.setStage(stage);
    if (stage === 'reflect') {
      this.sideTab.set('quiz');
    }
  }

  onExportMarkdown(): void {
    this.store.exportSessionMarkdown();
  }

  onRefreshLinks(): void {
    void this.store.refreshCrossSessionLinks();
  }

  onGenerateQuiz(): void {
    void this.store.generateAdaptiveQuiz();
  }

  onSubmitQuizAnswer(payload: {
    readonly questionId: string;
    readonly userAnswer: string;
    readonly selectedOptionIndex: number | null;
  }): void {
    void this.store.submitQuizAnswer(payload);
  }

  onToggleAutoNudge(): void {
    void this.store.toggleAutoNudge();
  }

  onSlideChange(index: number): void {
    void this.store.selectSlide(index);
  }

  onAnalyzeNow(): void {
    void this.store.analyzeLearnerProfileNow();
  }

  async onSend(): Promise<void> {
    const text = this.draft().trim();
    if (!text) return;
    this.draft.set('');
    await this.store.sendLearnerMessage(text);
  }
}
