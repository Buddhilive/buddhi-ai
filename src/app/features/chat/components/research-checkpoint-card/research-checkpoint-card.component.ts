import { Component, effect, input, output, signal } from '@angular/core';
import { LucideBookOpen, LucideCheck, LucideExternalLink, LucideSparkles } from '@lucide/angular';
import { LkButton } from '../../../../components/ui/button';
import { LkIcon } from '../../../../components/ui/icon/icon';
import { formatOpenAlexAuthorsSummary } from '../../../../services/search/openalex-search.service';
import type { ResearchCheckpointState } from '../../../../services/research/research.models';

export interface ResearchCheckpointConfirmEvent {
  readonly selectedPaperIds: readonly string[];
  readonly outlineMarkdown: string;
}

@Component({
  selector: 'app-research-checkpoint-card',
  imports: [LkButton, LkIcon],
  template: `
    <div
      class="mt-3 rounded-xl border border-border bg-card/80 p-4 shadow-xs"
      data-testid="research-checkpoint-card"
    >
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div class="flex items-center gap-2">
          <lk-icon [icon]="BookOpenIcon" class="size-4 text-primary" />
          <h3 class="text-sm font-semibold text-foreground">
            Literature Review Plan
          </h3>
          <span class="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            {{ selectedIds().size }} / {{ checkpoint().candidates.length }} papers selected
          </span>
        </div>
        @if (isConfirmed()) {
          <span class="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
            <lk-icon [icon]="CheckIcon" class="size-3.5" />
            Plan confirmed
          </span>
        }
      </div>

      <!-- Candidate Papers -->
      <div class="mt-3 space-y-2">
        <p class="text-xs font-medium text-muted-foreground">
          Ranked Candidate Papers (OpenAlex)
        </p>
        <div class="max-h-64 space-y-1.5 overflow-y-auto pr-1">
          @for (candidate of checkpoint().candidates; track candidate.id) {
            <label
              class="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/70 bg-background/70 p-2.5 text-xs transition-colors hover:bg-muted/40"
              [class.opacity-60]="!selectedIds().has(candidate.id)"
            >
              <input
                type="checkbox"
                class="mt-0.5 size-3.5 rounded border-border accent-primary"
                [checked]="selectedIds().has(candidate.id)"
                [disabled]="isConfirmed() || disabled()"
                (change)="togglePaper(candidate.id)"
              />
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="font-medium text-foreground">{{ candidate.work.title }}</span>
                  <a
                    [href]="candidate.work.url"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex items-center text-muted-foreground hover:text-foreground"
                    title="Open paper"
                    (click)="$event.stopPropagation()"
                  >
                    <lk-icon [icon]="ExternalLinkIcon" class="size-3" />
                  </a>
                </div>
                <p class="mt-0.5 text-[11px] text-muted-foreground">
                  [{{ candidate.work.citationKey }}] · {{ formatAuthors(candidate.work.authors) }}
                  @if (candidate.work.venue) {
                    · {{ candidate.work.venue }}
                  }
                  · {{ candidate.work.citedByCount }} citations
                  @if (candidate.llmScore != null) {
                    · Score {{ candidate.llmScore }}/10
                  }
                </p>
                @if (candidate.rationale) {
                  <p class="mt-1 text-[11px] text-muted-foreground/90 italic">
                    {{ candidate.rationale }}
                  </p>
                }
              </div>
            </label>
          }
        </div>
      </div>

      <!-- Editable Outline -->
      <div class="mt-4 space-y-1.5">
        <label class="block text-xs font-medium text-muted-foreground" for="research-outline-input">
          Thematic Outline Plan (editable)
        </label>
        <textarea
          id="research-outline-input"
          rows="6"
          class="w-full resize-y rounded-lg border border-border bg-background p-2.5 font-mono text-xs leading-relaxed text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
          [value]="outlineDraft()"
          [disabled]="isConfirmed() || disabled()"
          (input)="onOutlineInput($event)"
        ></textarea>
      </div>

      @if (!isConfirmed()) {
        <div class="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p class="text-[11px] text-muted-foreground">
            Click below to synthesize, or send a chat reply to steer the review.
          </p>
          <button
            lkButton
            type="button"
            size="sm"
            class="gap-1.5"
            data-testid="generate-review-button"
            [disabled]="disabled() || selectedIds().size === 0"
            (click)="onConfirm()"
          >
            <lk-icon [icon]="SparklesIcon" class="size-3.5" />
            <span>Generate Literature Review</span>
          </button>
        </div>
      }
    </div>
  `,
})
export class ResearchCheckpointCardComponent {
  readonly checkpoint = input.required<ResearchCheckpointState>();
  readonly disabled = input<boolean>(false);

  readonly confirm = output<ResearchCheckpointConfirmEvent>();

  protected readonly BookOpenIcon = LucideBookOpen;
  protected readonly CheckIcon = LucideCheck;
  protected readonly ExternalLinkIcon = LucideExternalLink;
  protected readonly SparklesIcon = LucideSparkles;

  protected readonly selectedIds = signal<ReadonlySet<string>>(new Set());
  protected readonly outlineDraft = signal<string>('');

  constructor() {
    effect(() => {
      const cp = this.checkpoint();
      this.selectedIds.set(new Set(cp.candidates.filter((c) => c.selected).map((c) => c.id)));
      this.outlineDraft.set(cp.outlineMarkdown);
    });
  }

  protected isConfirmed(): boolean {
    return this.checkpoint().status === 'confirmed';
  }

  protected formatAuthors(authors: ResearchCheckpointState['candidates'][number]['work']['authors']): string {
    return formatOpenAlexAuthorsSummary(authors);
  }

  protected togglePaper(paperId: string): void {
    this.selectedIds.update((prev) => {
      const next = new Set(prev);
      if (next.has(paperId)) {
        next.delete(paperId);
      } else {
        next.add(paperId);
      }
      return next;
    });
  }

  protected onOutlineInput(event: Event): void {
    const target = event.target as HTMLTextAreaElement;
    this.outlineDraft.set(target.value);
  }

  protected onConfirm(): void {
    if (this.isConfirmed() || this.disabled()) return;
    const ids = Array.from(this.selectedIds());
    if (ids.length === 0) return;
    this.confirm.emit({
      selectedPaperIds: ids,
      outlineMarkdown: this.outlineDraft(),
    });
  }
}
