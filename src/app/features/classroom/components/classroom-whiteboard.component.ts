import { Component, computed, input, output } from '@angular/core';
import {
  LucideBookOpen,
  LucideChevronLeft,
  LucideChevronRight,
  LucideHelpCircle,
  LucideSparkles,
} from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkButton } from '../../../components/ui/button';
import { LkIcon } from '../../../components/ui/icon/icon';
import type { ClassroomSlideCard } from '../../../services/classroom/classroom.types';

@Component({
  selector: 'app-classroom-whiteboard',
  imports: [LkBadge, LkButton, LkIcon],
  host: {
    class: 'flex h-full flex-col border-border bg-card',
  },
  template: `
    <div class="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
      <div class="flex items-center gap-2">
        <lk-icon [icon]="BookOpenIcon" size="sm" class="text-primary" />
        <span class="text-sm font-semibold">Lesson Whiteboard</span>
        @if (generatedBy(); as src) {
          <span lkBadge variant="secondary" class="text-[10px]">
            <lk-icon [icon]="SparklesIcon" size="xs" />
            {{ src === 'slm' ? 'SLM Plan' : 'KB Outline' }}
          </span>
        }
      </div>

      <div class="flex items-center gap-1.5">
        <span class="text-xs text-muted-foreground tabular-nums">
          {{ slides().length > 0 ? activeIndex() + 1 : 0 }} / {{ slides().length }}
        </span>
        <button
          type="button"
          lkButton
          variant="outline"
          size="sm"
          [disabled]="!canPrev()"
          (click)="slideChange.emit(activeIndex() - 1)"
          aria-label="Previous slide"
        >
          <lk-icon [icon]="PrevIcon" size="xs" />
          Prev
        </button>
        <button
          type="button"
          lkButton
          variant="outline"
          size="sm"
          [disabled]="!canNext()"
          (click)="slideChange.emit(activeIndex() + 1)"
          aria-label="Next slide"
        >
          Next
          <lk-icon [icon]="NextIcon" size="xs" />
        </button>
      </div>
    </div>

    <div class="flex-1 overflow-y-auto p-4">
      @if (activeSlide(); as slide) {
        <div class="flex flex-col gap-4">
          <div>
            <p class="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
              Concept {{ activeIndex() + 1 }} of {{ slides().length }}
            </p>
            <h2 class="mt-1 text-lg font-semibold leading-snug text-foreground">
              {{ slide.title }}
            </h2>
            <p class="mt-2 text-sm leading-relaxed text-muted-foreground">
              {{ slide.summary }}
            </p>
          </div>

          @if (slide.keyPoints.length > 0) {
            <div class="rounded-lg border border-border bg-muted/30 p-3">
              <p class="mb-2 text-xs font-semibold text-foreground">Key Takeaways</p>
              <ul class="flex flex-col gap-1.5 text-xs leading-relaxed text-muted-foreground">
                @for (point of slide.keyPoints; track $index) {
                  <li class="flex items-start gap-2">
                    <span class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary"></span>
                    <span>{{ point }}</span>
                  </li>
                }
              </ul>
            </div>
          }

          @if (slide.checkQuestion) {
            <div class="rounded-lg border border-primary/25 bg-primary/5 p-3">
              <div class="mb-1 flex items-center gap-1.5 text-xs font-semibold text-primary">
                <lk-icon [icon]="HelpIcon" size="xs" />
                <span>Check for Understanding</span>
              </div>
              <p class="text-xs leading-relaxed text-foreground">
                {{ slide.checkQuestion }}
              </p>
            </div>
          }

          @if (slide.citations.length > 0) {
            <div>
              <p class="mb-1.5 text-[11px] font-medium text-muted-foreground">
                Grounded KB Sources
              </p>
              <div class="flex flex-wrap gap-1.5">
                @for (cit of slide.citations; track cit.chunkId) {
                  <span
                    lkBadge
                    variant="outline"
                    class="max-w-full truncate text-[10px]"
                    [title]="cit.headingPath + ': ' + cit.excerpt"
                  >
                    [{{ cit.index }}] {{ cit.documentTitle }} · p.{{ cit.pageNumber }}
                  </span>
                }
              </div>
            </div>
          }

          <!-- Quick slide pills -->
          @if (slides().length > 1) {
            <div class="flex flex-wrap gap-1.5 pt-2 border-t border-border/60">
              @for (s of slides(); track s.conceptId; let idx = $index) {
                <button
                  type="button"
                  class="rounded-md border px-2 py-1 text-[11px] transition-colors"
                  [class.border-primary]="idx === activeIndex()"
                  [class.bg-primary/10]="idx === activeIndex()"
                  [class.text-primary]="idx === activeIndex()"
                  [class.font-semibold]="idx === activeIndex()"
                  [class.border-border]="idx !== activeIndex()"
                  [class.text-muted-foreground]="idx !== activeIndex()"
                  (click)="slideChange.emit(idx)"
                >
                  {{ idx + 1 }}. {{ s.title }}
                </button>
              }
            </div>
          }
        </div>
      } @else {
        <div class="flex h-full items-center justify-center text-sm text-muted-foreground">
          No lesson slides available.
        </div>
      }
    </div>
  `,
})
export class ClassroomWhiteboardComponent {
  readonly slides = input<readonly ClassroomSlideCard[]>([]);
  readonly activeIndex = input<number>(0);
  readonly generatedBy = input<'slm' | 'heuristic' | null>(null);
  readonly slideChange = output<number>();

  readonly BookOpenIcon = LucideBookOpen;
  readonly PrevIcon = LucideChevronLeft;
  readonly NextIcon = LucideChevronRight;
  readonly HelpIcon = LucideHelpCircle;
  readonly SparklesIcon = LucideSparkles;

  readonly activeSlide = computed(() => {
    const list = this.slides();
    if (list.length === 0) return null;
    return list[Math.max(0, Math.min(list.length - 1, this.activeIndex()))];
  });

  readonly canPrev = computed(() => this.activeIndex() > 0);
  readonly canNext = computed(() => this.activeIndex() < this.slides().length - 1);
}
