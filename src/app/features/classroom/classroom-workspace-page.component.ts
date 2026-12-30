import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  LucideArrowLeft,
  LucideGraduationCap,
  LucideLoader2,
  LucideSend,
} from '@lucide/angular';
import { LkBadge } from '../../components/ui/badge';
import { LkButton } from '../../components/ui/button';
import { LkIcon } from '../../components/ui/icon/icon';
import { LkSidebarTrigger } from '../../components/ui/sidebar';
import { ClassroomSessionService } from '../../services/classroom/classroom-session.service';
import { ClassroomDialogBoxComponent } from './components/classroom-dialog-box.component';
import { ClassroomSimulationCanvasComponent } from './components/classroom-simulation-canvas.component';
import { ClassroomWhiteboardComponent } from './components/classroom-whiteboard.component';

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
    ClassroomDialogBoxComponent,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <header class="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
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
        <div class="hidden items-center gap-2 sm:flex">
          <span lkBadge variant="secondary" class="text-[10px] capitalize">
            Stage: {{ sess.stage }}
          </span>
          <span lkBadge variant="outline" class="text-[10px]">
            Teacher ↔ Learner
          </span>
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
          />

          <form
            class="flex shrink-0 items-center gap-2 border-t border-border bg-card px-3 py-2.5"
            (ngSubmit)="onSend()"
          >
            <input
              type="text"
              class="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
              placeholder="Ask the Teacher a question or answer the check prompt…"
              [disabled]="store.isGenerating()"
              [ngModel]="draft()"
              (ngModelChange)="draft.set($event)"
              name="learnerMessage"
              aria-label="Message the Teacher"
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

        <!-- Side Lesson Slide Whiteboard -->
        <app-classroom-whiteboard
          class="min-h-0 border-t lg:border-t-0 lg:border-l"
          [slides]="store.slides()"
          [activeIndex]="store.activeSlideIndex()"
          [generatedBy]="store.lessonPlan()?.generatedBy ?? null"
          (slideChange)="onSlideChange($event)"
        />
      </div>
    }
  `,
})
export class ClassroomWorkspacePageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  readonly store = inject(ClassroomSessionService);

  readonly BackIcon = LucideArrowLeft;
  readonly GradIcon = LucideGraduationCap;
  readonly SendIcon = LucideSend;
  readonly SpinnerIcon = LucideLoader2;

  readonly draft = signal('');

  async ngOnInit(): Promise<void> {
    const id = this.route.snapshot.paramMap.get('id');
    if (id) {
      await this.store.loadSession(id);
    }
  }

  onSlideChange(index: number): void {
    void this.store.selectSlide(index);
  }

  async onSend(): Promise<void> {
    const text = this.draft().trim();
    if (!text) return;
    this.draft.set('');
    await this.store.sendLearnerMessage(text);
  }
}
