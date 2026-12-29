import { Component, effect, input, output, signal } from '@angular/core';
import {
  LucideBookOpen,
  LucideBot,
  LucideCheck,
  LucideEdit3,
  LucideFileText,
  LucideGraduationCap,
  LucideKanban,
  LucidePlay,
  LucideSend,
  LucideUser,
} from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkButton } from '../../../components/ui/button';
import { LkIcon } from '../../../components/ui/icon/icon';
import type {
  FactoryMessageRecord,
  FactoryPrdArtifact,
} from '../../../services/software-factory/factory.types';

export interface FactoryPrdApprovalEvent {
  readonly message: FactoryMessageRecord;
  readonly prd: FactoryPrdArtifact;
  readonly requirementFolder?: string;
}

const QUICK_PROMPTS = [
  'Draft a PRD for this project',
  'Search Knowledge Base and refine requirements',
  'Add a dark mode toggle to the header',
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
      class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-3 py-2 text-xs"
    >
      <div class="flex items-center gap-2">
        <span class="inline-flex size-5 items-center justify-center rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-400">
          <lk-icon [icon]="BotIcon" size="xs" />
        </span>
        <div>
          <div class="font-semibold text-foreground">Business Analyst Chat</div>
          <div class="text-[11px] text-muted-foreground">
            Discuss requirements — BA researches KB &amp; OpenAlex and drafts PRDs
          </div>
        </div>
      </div>

      <div class="flex items-center gap-1.5">
        <button
          type="button"
          class="inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[10px] font-medium transition-colors"
          [class]="
            kbEnabled()
              ? 'border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300'
              : 'border-border bg-background text-muted-foreground hover:text-foreground'
          "
          [attr.aria-pressed]="kbEnabled()"
          title="Toggle Knowledge Base RAG search for BA"
          (click)="kbEnabledChange.emit(!kbEnabled())"
        >
          <lk-icon [icon]="KbIcon" size="xs" />
          <span>KB</span>
        </button>

        <button
          type="button"
          class="inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[10px] font-medium transition-colors"
          [class]="
            openAlexEnabled()
              ? 'border-violet-500/40 bg-violet-500/15 text-violet-700 dark:text-violet-300'
              : 'border-border bg-background text-muted-foreground hover:text-foreground'
          "
          [attr.aria-pressed]="openAlexEnabled()"
          title="Toggle OpenAlex academic search for BA"
          (click)="openAlexEnabledChange.emit(!openAlexEnabled())"
        >
          <lk-icon [icon]="OpenAlexIcon" size="xs" />
          <span>OpenAlex</span>
        </button>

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
    </div>

    <!-- Message Thread -->
    <div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
      @if (messages().length === 0) {
        <div class="rounded-lg border border-dashed border-border p-4 text-center text-muted-foreground">
          Start a conversation with the Business Analyst to clarify requirements, research domain knowledge, or draft a PRD.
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
                : msg.sender === 'business_analyst'
                  ? 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
            "
          >
            <lk-icon [icon]="msg.sender === 'customer' ? UserIcon : BotIcon" size="xs" />
          </div>

          <div
            class="max-w-[88%] space-y-2 rounded-lg border px-3 py-2"
            [class]="
              msg.sender === 'customer'
                ? 'border-primary/20 bg-primary/10 text-foreground'
                : 'border-border bg-card text-foreground'
            "
          >
            <div class="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
              <span class="font-medium">
                @switch (msg.sender) {
                  @case ('customer') {
                    You (Customer)
                  }
                  @case ('business_analyst') {
                    Business Analyst
                  }
                  @case ('product_manager') {
                    Product Manager
                  }
                  @default {
                    System
                  }
                }
              </span>
              @if (msg.intent) {
                <span lkBadge variant="outline" class="px-1 py-0 text-[9px] capitalize">
                  {{ msg.intent.replaceAll('_', ' ') }}
                </span>
              }
            </div>

            <p class="whitespace-pre-wrap leading-relaxed">{{ msg.content }}</p>

            @if (msg.meta?.researchSources && msg.meta!.researchSources!.length > 0) {
              <div class="flex flex-wrap gap-1 pt-0.5">
                @for (src of msg.meta!.researchSources!; track src) {
                  <span
                    class="inline-flex items-center rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
                  >
                    {{ src }}
                  </span>
                }
              </div>
            }

            <!-- Inline PRD Draft Card + Approve / Request Changes -->
            @if (msg.meta?.prdDraft; as prd) {
              <div class="space-y-2 rounded-md border border-sky-500/30 bg-sky-500/5 p-2.5">
                <div class="flex flex-wrap items-center justify-between gap-1.5">
                  <span class="inline-flex items-center gap-1 font-semibold text-foreground">
                    <lk-icon [icon]="DocIcon" size="xs" class="text-sky-600 dark:text-sky-400" />
                    <span>PRD Draft</span>
                  </span>
                  @if (msg.meta?.requirementFolder) {
                    <span class="font-mono text-[10px] text-muted-foreground">
                      {{ msg.meta!.requirementFolder }}/prd.md
                    </span>
                  }
                </div>

                @if (prd.goals.length > 0) {
                  <div>
                    <div class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Goals
                    </div>
                    <ul class="mt-0.5 list-disc space-y-0.5 pl-4 text-[11px]">
                      @for (g of prd.goals; track $index) {
                        <li>{{ g }}</li>
                      }
                    </ul>
                  </div>
                }

                @if (prd.acceptanceCriteria.length > 0) {
                  <div>
                    <div class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Acceptance Criteria
                    </div>
                    <ul class="mt-0.5 list-disc space-y-0.5 pl-4 text-[11px]">
                      @for (ac of prd.acceptanceCriteria; track $index) {
                        <li>{{ ac }}</li>
                      }
                    </ul>
                  </div>
                }

                <div class="flex flex-wrap items-center gap-2 pt-1">
                  @if (msg.meta?.prdStatus === 'approved') {
                    <span lkBadge variant="default" class="gap-1 text-[10px]">
                      <lk-icon [icon]="CheckIcon" size="xs" />
                      <span>PRD Approved — Handed off to Architect &amp; PM</span>
                    </span>
                  } @else if (msg.meta?.prdStatus === 'revision_requested') {
                    <span lkBadge variant="secondary" class="text-[10px]">
                      Changes Requested
                    </span>
                  } @else {
                    <button
                      lkButton
                      type="button"
                      size="sm"
                      class="h-7 gap-1 px-2.5 text-[11px]"
                      [disabled]="isBuildRunning() || isResponding()"
                      (click)="onApprovePrd(msg, prd)"
                    >
                      <lk-icon [icon]="CheckIcon" size="xs" />
                      <span>Approve PRD</span>
                    </button>
                    <button
                      lkButton
                      type="button"
                      variant="outline"
                      size="sm"
                      class="h-7 gap-1 px-2.5 text-[11px]"
                      [disabled]="isBuildRunning() || isResponding()"
                      (click)="onRequestPrdChanges(msg)"
                    >
                      <lk-icon [icon]="EditIcon" size="xs" />
                      <span>Request Changes</span>
                    </button>
                  }
                </div>
              </div>
            }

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
          <span class="size-2 animate-pulse rounded-full bg-sky-500"></span>
          <span>
            {{ activeToolStatus() || 'Business Analyst is analyzing requirements and drafting PRD…' }}
          </span>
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
        aria-label="Message Business Analyst"
        placeholder="Describe requirements, ask BA to research KB/OpenAlex, or request a change…"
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
  readonly activeToolStatus = input<string | null>(null);
  readonly isBuildRunning = input<boolean>(false);
  readonly pendingTaskCount = input<number>(0);
  readonly prefillText = input<string>('');
  readonly kbEnabled = input<boolean>(true);
  readonly openAlexEnabled = input<boolean>(true);

  readonly sendMessage = output<string>();
  readonly openBoard = output<void>();
  readonly runPendingTasks = output<void>();
  readonly approvePrd = output<FactoryPrdApprovalEvent>();
  readonly requestPrdChanges = output<FactoryMessageRecord>();
  readonly kbEnabledChange = output<boolean>();
  readonly openAlexEnabledChange = output<boolean>();

  protected readonly BotIcon = LucideBot;
  protected readonly CheckIcon = LucideCheck;
  protected readonly DocIcon = LucideFileText;
  protected readonly EditIcon = LucideEdit3;
  protected readonly KanbanIcon = LucideKanban;
  protected readonly KbIcon = LucideBookOpen;
  protected readonly OpenAlexIcon = LucideGraduationCap;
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

  protected onApprovePrd(message: FactoryMessageRecord, prd: FactoryPrdArtifact): void {
    this.approvePrd.emit({
      message,
      prd,
      requirementFolder: message.meta?.requirementFolder,
    });
  }

  protected onRequestPrdChanges(message: FactoryMessageRecord): void {
    this.requestPrdChanges.emit(message);
    this.draft.set('Please revise the PRD: ');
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
