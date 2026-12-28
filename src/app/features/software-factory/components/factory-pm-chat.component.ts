import { Component, effect, input, output, signal } from '@angular/core';
import {
  LucideBot,
  LucideKanban,
  LucidePlay,
  LucideSend,
  LucideUser,
} from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkButton } from '../../../components/ui/button';
import { LkIcon } from '../../../components/ui/icon/icon';
import type { FactoryMessageRecord } from '../../../services/software-factory/factory.types';

const QUICK_PROMPTS = [
  'What is the current project status?',
  'Add a dark mode toggle to the header',
  'Add unit tests for the main data logic',
] as const;

@Component({
  selector: 'app-factory-pm-chat',
  imports: [LkBadge, LkButton, LkIcon],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background',
  },
  template: `
    <!-- Header -->
    <div
      class="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/20 px-3 py-2 text-xs"
    >
      <div class="flex items-center gap-2">
        <span class="inline-flex size-5 items-center justify-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400">
          <lk-icon [icon]="BotIcon" size="xs" />
        </span>
        <div>
          <div class="font-semibold text-foreground">Project Manager Chat</div>
          <div class="text-[11px] text-muted-foreground">
            Give instructions as the customer — PM updates the Kanban board
          </div>
        </div>
      </div>

      @if (pendingTaskCount() > 0 && !isBuildRunning()) {
        <button
          lkButton
          type="button"
          size="sm"
          class="h-7 shrink-0 gap-1 px-2 text-[11px]"
          (click)="runPendingTasks.emit()"
        >
          <lk-icon [icon]="PlayIcon" size="xs" />
          <span>Build {{ pendingTaskCount() }} Tasks</span>
        </button>
      }
    </div>

    <!-- Message Thread -->
    <div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
      @if (messages().length === 0) {
        <div class="rounded-lg border border-dashed border-border p-4 text-center text-muted-foreground">
          Start a conversation with the Project Manager to clarify requirements, request features, or report bugs.
        </div>
      }

      @for (msg of messages(); track msg.id) {
        <div
          class="flex gap-2"
          [class]="msg.sender === 'customer' ? 'flex-row-reverse' : 'flex-row'"
        >
          <div
            class="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border"
            [class]="
              msg.sender === 'customer'
                ? 'border-primary/30 bg-primary/10 text-primary'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
            "
          >
            <lk-icon [icon]="msg.sender === 'customer' ? UserIcon : BotIcon" size="xs" />
          </div>

          <div
            class="max-w-[85%] space-y-1.5 rounded-lg border px-3 py-2"
            [class]="
              msg.sender === 'customer'
                ? 'border-primary/20 bg-primary/10 text-foreground'
                : 'border-border bg-card text-foreground'
            "
          >
            <div class="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
              <span class="font-medium">
                {{ msg.sender === 'customer' ? 'You (Customer)' : 'Project Manager' }}
              </span>
              @if (msg.intent) {
                <span lkBadge variant="outline" class="px-1 py-0 text-[9px] capitalize">
                  {{ msg.intent.replace('_', ' ') }}
                </span>
              }
            </div>

            <p class="whitespace-pre-wrap leading-relaxed">{{ msg.content }}</p>

            @if (msg.linkedTaskIds.length > 0) {
              <div class="flex flex-wrap items-center gap-1 pt-1">
                @for (taskKey of msg.linkedTaskIds; track taskKey) {
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-primary hover:bg-accent"
                    (click)="openBoard.emit()"
                  >
                    <lk-icon [icon]="KanbanIcon" size="xs" />
                    <span>{{ taskKey }}</span>
                  </button>
                }
              </div>
            }
          </div>
        </div>
      }

      @if (isResponding()) {
        <div class="flex items-center gap-2 text-[11px] text-muted-foreground">
          <span class="size-2 animate-pulse rounded-full bg-amber-500"></span>
          <span>Project Manager is reviewing the board and drafting tasks…</span>
        </div>
      }
    </div>

    <!-- Quick Prompt Chips -->
    <div class="flex shrink-0 flex-wrap gap-1 border-t border-border/60 bg-muted/10 px-3 py-1.5">
      @for (chip of quickPrompts; track chip) {
        <button
          type="button"
          class="rounded-full border border-border bg-background px-2 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          [disabled]="isResponding()"
          (click)="applyQuickPrompt(chip)"
        >
          {{ chip }}
        </button>
      }
    </div>

    <!-- Composer -->
    <form
      class="flex shrink-0 items-end gap-2 border-t border-border bg-muted/20 p-2.5"
      (submit)="onSubmit($event)"
    >
      <textarea
        rows="2"
        aria-label="Message Project Manager"
        placeholder="Ask the Project Manager to add a feature, fix a bug, or update tasks…"
        class="min-h-[40px] flex-1 resize-none rounded-md border border-input bg-background px-2.5 py-1.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
        [value]="draft()"
        (input)="draft.set($any($event.target).value)"
        (keydown.enter)="onEnterKey($event)"
      ></textarea>
      <button
        lkButton
        type="submit"
        size="sm"
        class="h-9 shrink-0 gap-1.5 px-3 text-xs"
        [disabled]="isResponding() || !draft().trim()"
      >
        <lk-icon [icon]="SendIcon" size="xs" />
        <span>Send</span>
      </button>
    </form>
  `,
})
export class FactoryPmChatComponent {
  readonly messages = input<readonly FactoryMessageRecord[]>([]);
  readonly isResponding = input<boolean>(false);
  readonly isBuildRunning = input<boolean>(false);
  readonly pendingTaskCount = input<number>(0);
  readonly prefillText = input<string>('');

  readonly sendMessage = output<string>();
  readonly openBoard = output<void>();
  readonly runPendingTasks = output<void>();

  protected readonly BotIcon = LucideBot;
  protected readonly KanbanIcon = LucideKanban;
  protected readonly PlayIcon = LucidePlay;
  protected readonly SendIcon = LucideSend;
  protected readonly UserIcon = LucideUser;
  protected readonly quickPrompts = QUICK_PROMPTS;

  protected readonly draft = signal<string>('');

  constructor() {
    effect(() => {
      const prefill = this.prefillText().trim();
      if (prefill) {
        this.draft.set(prefill);
      }
    });
  }

  protected applyQuickPrompt(text: string): void {
    this.draft.set(text);
  }

  protected onEnterKey(event: Event): void {
    const kb = event as KeyboardEvent;
    if (kb.shiftKey) return;
    kb.preventDefault();
    this.submitDraft();
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    this.submitDraft();
  }

  private submitDraft(): void {
    const text = this.draft().trim();
    if (!text || this.isResponding()) return;
    this.draft.set('');
    this.sendMessage.emit(text);
  }
}
