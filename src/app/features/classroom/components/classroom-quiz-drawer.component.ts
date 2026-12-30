import { Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideCheckCircle2,
  LucideClipboardCheck,
  LucideLoader2,
  LucideRefreshCw,
  LucideXCircle,
} from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkButton } from '../../../components/ui/button';
import { LkIcon } from '../../../components/ui/icon/icon';
import type { ClassroomQuizState } from '../../../services/classroom/classroom.types';

@Component({
  selector: 'app-classroom-quiz-drawer',
  imports: [FormsModule, LkBadge, LkButton, LkIcon],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-card text-card-foreground',
  },
  template: `
    <div class="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/30 px-3 py-2">
      <div class="flex items-center gap-1.5">
        <lk-icon [icon]="QuizIcon" size="xs" class="text-primary" />
        <span class="text-xs font-semibold">Adaptive Quiz</span>
        @if (quiz(); as q) {
          <span lkBadge variant="secondary" class="text-[9px] uppercase">
            {{ q.generatedBy }}
          </span>
        }
      </div>
      <button
        type="button"
        lkButton
        variant="ghost"
        size="sm"
        class="h-7 gap-1 px-2 text-[11px]"
        [disabled]="isGenerating()"
        (click)="generateQuiz.emit()"
      >
        <lk-icon
          [icon]="isGenerating() ? SpinnerIcon : RefreshIcon"
          size="xs"
          [class.animate-spin]="isGenerating()"
        />
        {{ quiz() ? 'Regenerate' : 'Generate' }}
      </button>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto p-3">
      @if (isGenerating() && !quiz()) {
        <div class="flex flex-col items-center gap-2 py-10 text-center text-xs text-muted-foreground">
          <lk-icon [icon]="SpinnerIcon" size="sm" class="animate-spin text-primary" />
          Building adaptive quiz from D_w weaknesses…
        </div>
      } @else if (!quiz(); as _empty) {
        <div class="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border p-6 text-center">
          <p class="text-xs text-muted-foreground">
            Generate 3–5 formative questions targeting your lowest-mastery concepts and active misconceptions.
          </p>
          <button
            type="button"
            lkButton
            size="sm"
            [disabled]="isGenerating()"
            (click)="generateQuiz.emit()"
          >
            <lk-icon [icon]="QuizIcon" size="xs" />
            Take Adaptive Quiz
          </button>
        </div>
      } @else if (quiz(); as q) {
        <div class="space-y-3">
          @if (q.answers.length > 0) {
            <div class="flex items-center justify-between rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
              <span class="font-medium">
                Progress: {{ q.answers.length }}/{{ q.questions.length }}
              </span>
              <span class="font-semibold text-primary">
                Score: {{ correctCount() }}/{{ q.questions.length }}
              </span>
            </div>
          }

          @for (item of q.questions; track item.id; let idx = $index) {
            <div class="space-y-2 rounded-md border border-border p-2.5">
              <div class="flex items-start justify-between gap-2">
                <span class="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                  Q{{ idx + 1 }} · {{ item.conceptLabel }}
                </span>
                <span lkBadge variant="outline" class="shrink-0 text-[9px]">
                  {{ item.targetReason }}
                </span>
              </div>

              <p class="text-xs font-medium leading-snug">{{ item.prompt }}</p>

              @if (item.type === 'mcq' && item.options) {
                <div class="space-y-1">
                  @for (opt of item.options; track opt; let oi = $index) {
                    <button
                      type="button"
                      class="w-full rounded border px-2.5 py-1.5 text-left text-[11px] transition-colors"
                      [disabled]="Boolean(answerFor(item.id)) || isGrading()"
                      [class]="optionClass(item.id, oi, item.correctOptionIndex ?? -1)"
                      (click)="submitAnswer.emit({ questionId: item.id, userAnswer: opt, selectedOptionIndex: oi })"
                    >
                      {{ opt }}
                    </button>
                  }
                </div>
              } @else {
                <div class="space-y-1.5">
                  <textarea
                    rows="2"
                    class="w-full rounded-md border border-input bg-background p-2 text-xs outline-none focus:ring-2 focus:ring-ring"
                    placeholder="Type your concise explanation…"
                    [disabled]="Boolean(answerFor(item.id)) || isGrading()"
                    [ngModel]="drafts()[item.id] ?? ''"
                    (ngModelChange)="setDraft(item.id, $event)"
                  ></textarea>
                  @if (!answerFor(item.id)) {
                    <button
                      type="button"
                      lkButton
                      size="sm"
                      class="h-7 text-[11px]"
                      [disabled]="!(drafts()[item.id] ?? '').trim() || isGrading()"
                      (click)="onSubmitShort(item.id)"
                    >
                      Check Answer
                    </button>
                  }
                </div>
              }

              @if (answerFor(item.id); as ans) {
                <div
                  class="flex items-start gap-1.5 rounded px-2 py-1.5 text-[11px]"
                  [class]="ans.isCorrect
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'"
                >
                  <lk-icon
                    [icon]="ans.isCorrect ? PassIcon : FailIcon"
                    size="xs"
                    class="mt-0.5 shrink-0"
                  />
                  <span>
                    {{ ans.feedback }}
                    <span class="opacity-70">({{ ans.gradedBy }})</span>
                  </span>
                </div>
              }
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class ClassroomQuizDrawerComponent {
  readonly quiz = input<ClassroomQuizState | null>(null);
  readonly isGenerating = input(false);
  readonly isGrading = input(false);

  readonly generateQuiz = output<void>();
  readonly submitAnswer = output<{
    readonly questionId: string;
    readonly userAnswer: string;
    readonly selectedOptionIndex: number | null;
  }>();

  protected readonly QuizIcon = LucideClipboardCheck;
  protected readonly RefreshIcon = LucideRefreshCw;
  protected readonly SpinnerIcon = LucideLoader2;
  protected readonly PassIcon = LucideCheckCircle2;
  protected readonly FailIcon = LucideXCircle;
  protected readonly Boolean = Boolean;

  readonly drafts = signal<Record<string, string>>({});

  readonly correctCount = computed(
    () => (this.quiz()?.answers ?? []).filter((a) => a.isCorrect).length,
  );

  answerFor(questionId: string) {
    return this.quiz()?.answers.find((a) => a.questionId === questionId) ?? null;
  }

  setDraft(questionId: string, value: string): void {
    this.drafts.update((prev) => ({ ...prev, [questionId]: value }));
  }

  onSubmitShort(questionId: string): void {
    const text = (this.drafts()[questionId] ?? '').trim();
    if (!text) return;
    this.submitAnswer.emit({ questionId, userAnswer: text, selectedOptionIndex: null });
  }

  optionClass(questionId: string, optionIdx: number, correctIdx: number): string {
    const ans = this.answerFor(questionId);
    if (!ans) {
      return 'border-border bg-background hover:border-primary/50 hover:bg-muted/40';
    }
    if (optionIdx === correctIdx) {
      return 'border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
    }
    if (ans.selectedOptionIndex === optionIdx && !ans.isCorrect) {
      return 'border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-300';
    }
    return 'border-border/50 opacity-60';
  }
}
