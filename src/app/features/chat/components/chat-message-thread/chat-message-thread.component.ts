import { Component, computed, inject, input, output, signal } from '@angular/core';
import {
  LucideAlertCircle,
  LucideBookOpen,
  LucideCheck,
  LucideChevronDown,
  LucideCopy,
  LucideDownload,
  LucideDynamicIcon,
  LucideFileAudio,
  LucideFileCode,
  LucideFileText,
  LucideMessageSquare,
  LucidePause,
  LucidePlay,
  LucideRefreshCw,
  LucideSlidersHorizontal,
} from '@lucide/angular';
import {
  LkAttachment,
  LkAttachmentAction,
  LkAttachmentActions,
  LkAttachmentContent,
  LkAttachmentDescription,
  LkAttachmentGroup,
  LkAttachmentMedia,
  LkAttachmentTitle,
} from '../../../../components/ui/attachment';
import { isSafeAttachmentUrl } from '../../../../services/ai-engines/multimodal.utils';
import { AudioAttachmentPlayerService } from '../../services/audio-attachment-player.service';
import { LkBubble, LkBubbleContent } from '../../../../components/ui/bubble';
import {
  LkConversation,
  LkConversationContent,
  LkConversationEmptyState,
  LkConversationScrollButton,
} from '../../../../components/ui/conversation';
import { LkIcon } from '../../../../components/ui/icon/icon';
import {
  LkMessage,
  LkMessageAction,
  LkMessageActions,
  LkMessageBranch,
  LkMessageBranchContent,
  LkMessageBranchItem,
  LkMessageBranchNext,
  LkMessageBranchPage,
  LkMessageBranchPrevious,
  LkMessageBranchSelector,
  LkMessageContent,
  LkMessageFooter,
  LkMessageHeader,
  LkMessageResponse,
  LkMessageToolbar,
  resolveSourceHref,
} from '../../../../components/ui/message';
import { LkMessageScrollerItem } from '../../../../components/ui/message-scroller';
import {
  LkChainOfThought,
  LkChainOfThoughtContent,
  LkChainOfThoughtHeader,
  LkChainOfThoughtSearchResult,
  LkChainOfThoughtSearchResults,
  LkChainOfThoughtStep,
} from '../../../../components/ui/chain-of-thought';
import { LkShimmer } from '../../../../components/ui/shimmer';
import {
  LkSource,
  LkSources,
  LkSourcesContent,
  LkSourcesTrigger,
} from '../../../../components/ui/sources';
import type {
  ChatMessage,
  ChatModelOption,
  ChatResponseBranch,
} from '../../chat.models';
import type {
  ChatThreadMode,
  ResearchExecutionMode,
  ResearchOptions,
} from '../../../../services/research/research.models';
import {
  ResearchCheckpointCardComponent,
  type ResearchCheckpointConfirmEvent,
} from '../research-checkpoint-card/research-checkpoint-card.component';

@Component({
  selector: 'app-chat-message-thread',
  imports: [
    LucideAlertCircle,
    LucideDynamicIcon,
    LucideFileAudio,
    LucidePause,
    LucidePlay,
    LucideRefreshCw,
    ResearchCheckpointCardComponent,
    LkAttachment,
    LkAttachmentAction,
    LkAttachmentActions,
    LkAttachmentContent,
    LkAttachmentDescription,
    LkAttachmentGroup,
    LkAttachmentMedia,
    LkAttachmentTitle,
    LkBubble,
    LkBubbleContent,
    LkConversation,
    LkConversationContent,
    LkConversationEmptyState,
    LkConversationScrollButton,
    LkIcon,
    LkMessage,
    LkMessageAction,
    LkMessageActions,
    LkMessageBranch,
    LkMessageBranchContent,
    LkMessageBranchItem,
    LkMessageBranchNext,
    LkMessageBranchPage,
    LkMessageBranchPrevious,
    LkMessageBranchSelector,
    LkMessageContent,
    LkMessageFooter,
    LkMessageHeader,
    LkMessageResponse,
    LkMessageScrollerItem,
    LkMessageToolbar,
    LkChainOfThought,
    LkChainOfThoughtContent,
    LkChainOfThoughtHeader,
    LkChainOfThoughtSearchResult,
    LkChainOfThoughtSearchResults,
    LkChainOfThoughtStep,
    LkShimmer,
    LkSource,
    LkSources,
    LkSourcesContent,
    LkSourcesTrigger,
  ],
  host: {
    class: 'relative flex min-h-0 flex-1 flex-col overflow-hidden',
  },
  template: `
    <div class="sr-only" role="status">{{ streamAnnouncement() }}</div>
    <lk-conversation class="flex-1">
      <lk-conversation-content class="mx-auto w-full max-w-3xl gap-6 px-0 py-4">
        @if (messages().length === 0) {
          <div class="flex min-h-72 flex-col items-center justify-center gap-4 px-4 py-6">
            <lk-conversation-empty-state
              class="min-h-0 py-2"
              [title]="
                mode() === 'research'
                  ? 'Start a literature review'
                  : 'Start a conversation'
              "
              [description]="
                mode() === 'research'
                  ? 'Paste a research abstract, question, or topic to retrieve, rerank, and synthesize papers from OpenAlex.'
                  : 'Ask research questions, attach documents, or send a prompt below.'
              "
            />

            <!-- Chat | Research Mode Toggle -->
            <div class="flex flex-col items-center gap-3">
              <div
                role="tablist"
                aria-label="Conversation mode"
                class="inline-flex items-center rounded-lg border border-border bg-muted/50 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  data-testid="mode-toggle-chat"
                  [attr.aria-selected]="mode() === 'chat'"
                  class="inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors"
                  [class]="
                    mode() === 'chat'
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  "
                  (click)="modeChange.emit('chat')"
                >
                  <lk-icon [icon]="MessageSquareIcon" class="size-3.5" />
                  <span>Chat</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  data-testid="mode-toggle-research"
                  [attr.aria-selected]="mode() === 'research'"
                  class="inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors"
                  [class]="
                    mode() === 'research'
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  "
                  (click)="modeChange.emit('research')"
                >
                  <lk-icon [icon]="BookOpenIcon" class="size-3.5" />
                  <span>Research</span>
                </button>
              </div>

              @if (mode() === 'research') {
                <div class="flex flex-wrap items-center justify-center gap-2">
                  <div
                    role="group"
                    aria-label="Research workflow execution mode"
                    class="inline-flex items-center rounded-md border border-border bg-card p-0.5 text-[11px]"
                  >
                    <button
                      type="button"
                      data-testid="research-exec-auto"
                      class="rounded px-2.5 py-1 font-medium transition-colors"
                      [class]="
                        researchExecutionMode() === 'auto'
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      "
                      (click)="researchExecutionModeChange.emit('auto')"
                    >
                      Auto
                    </button>
                    <button
                      type="button"
                      data-testid="research-exec-guided"
                      class="rounded px-2.5 py-1 font-medium transition-colors"
                      [class]="
                        researchExecutionMode() === 'guided'
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      "
                      (click)="researchExecutionModeChange.emit('guided')"
                    >
                      Guided (Review Plan)
                    </button>
                  </div>

                  <button
                    type="button"
                    data-testid="research-options-toggle"
                    class="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
                    [attr.aria-expanded]="researchOptionsOpen()"
                    (click)="researchOptionsOpen.set(!researchOptionsOpen())"
                  >
                    <lk-icon [icon]="SlidersIcon" class="size-3" />
                    <span>Research options</span>
                    <lk-icon
                      [icon]="ChevronDownIcon"
                      class="size-3 transition-transform"
                      [class.rotate-180]="researchOptionsOpen()"
                    />
                  </button>
                </div>

                @if (researchOptionsOpen()) {
                  <div
                    class="grid w-full max-w-md grid-cols-2 gap-3 rounded-xl border border-border bg-card p-3.5 text-xs shadow-xs"
                    data-testid="research-options-panel"
                  >
                    <label class="flex flex-col gap-1">
                      <span class="text-[11px] font-medium text-muted-foreground">Year from</span>
                      <input
                        type="number"
                        min="1900"
                        max="2100"
                        placeholder="e.g. 2020"
                        class="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                        [value]="researchOptions().yearFrom ?? ''"
                        (input)="onYearFromInput($event)"
                      />
                    </label>
                    <label class="flex flex-col gap-1">
                      <span class="text-[11px] font-medium text-muted-foreground">Year to</span>
                      <input
                        type="number"
                        min="1900"
                        max="2100"
                        placeholder="e.g. 2026"
                        class="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                        [value]="researchOptions().yearTo ?? ''"
                        (input)="onYearToInput($event)"
                      />
                    </label>
                    <label class="flex flex-col gap-1">
                      <span class="text-[11px] font-medium text-muted-foreground">Max papers</span>
                      <select
                        class="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                        [value]="researchOptions().maxPapers ?? 8"
                        (change)="onMaxPapersChange($event)"
                      >
                        <option value="5">5 papers</option>
                        <option value="8">8 papers</option>
                        <option value="12">12 papers</option>
                        <option value="15">15 papers</option>
                      </select>
                    </label>
                    <label class="flex items-center gap-2 self-end pb-1.5">
                      <input
                        type="checkbox"
                        class="size-3.5 rounded border-border accent-primary"
                        [checked]="!!researchOptions().arxivOnly"
                        (change)="onArxivOnlyChange($event)"
                      />
                      <span class="text-[11px] font-medium text-foreground">arXiv preprints only</span>
                    </label>
                    <label class="col-span-2 flex flex-col gap-1">
                      <span class="text-[11px] font-medium text-muted-foreground">
                        Extra keywords (comma-separated, optional)
                      </span>
                      <input
                        type="text"
                        placeholder="e.g. retrieval-augmented generation, citation grounding"
                        class="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                        [value]="(researchOptions().extraKeywords ?? []).join(', ')"
                        (input)="onExtraKeywordsInput($event)"
                      />
                    </label>
                  </div>
                }
              }
            </div>
          </div>
        } @else {
          @for (msg of messages(); track msg.id; let idx = $index; let isLast = $last) {
            @if (msg.role === 'user') {
              <lk-message
                lkMessageScrollerItem
                [messageId]="msg.id"
                [scrollAnchor]="true"
                align="end"
              >
                  <lk-message-content class="gap-1.5">
                    <span class="sr-only">You: </span>
                    @if (msg.attachments && msg.attachments.length > 0) {
                      <lk-attachment-group class="justify-end">
                        @for (att of msg.attachments; track att.id) {
                          <lk-attachment size="sm" [state]="att.state ?? 'done'">
                            <lk-attachment-media
                              [variant]="
                                att.mediaType.startsWith('image/') && isSafeUrl(att.url)
                                  ? 'image'
                                  : 'icon'
                              "
                            >
                              @if (att.mediaType.startsWith('image/') && isSafeUrl(att.url)) {
                                <img [src]="att.url" [alt]="'Attached image: ' + att.filename" />
                              } @else if (att.kind === 'audio' || att.mediaType.startsWith('audio/')) {
                                <svg lucideFileAudio class="size-4" aria-hidden="true" />
                              } @else {
                                <lk-icon [icon]="FileTextIcon" class="size-4" />
                              }
                            </lk-attachment-media>
                            <lk-attachment-content>
                              <lk-attachment-title>{{ att.filename }}</lk-attachment-title>
                              <lk-attachment-description>
                                {{ formatAttachmentDescription(att.size, att.durationSeconds) }}
                              </lk-attachment-description>
                            </lk-attachment-content>
                            @if (
                              (att.kind === 'audio' || att.mediaType.startsWith('audio/')) &&
                              isSafeUrl(att.url)
                            ) {
                              <lk-attachment-actions>
                                <button
                                  lkAttachmentAction
                                  size="icon-xs"
                                  [attr.aria-label]="
                                    (audioPlayer.isPlaying(att.id) ? 'Pause audio ' : 'Play audio ') +
                                    att.filename
                                  "
                                  [attr.aria-pressed]="audioPlayer.isPlaying(att.id)"
                                  (click)="audioPlayer.toggle(att.id, att.url)"
                                >
                                  @if (audioPlayer.isPlaying(att.id)) {
                                    <svg lucidePause class="size-3" aria-hidden="true" />
                                  } @else {
                                    <svg lucidePlay class="size-3" aria-hidden="true" />
                                  }
                                </button>
                              </lk-attachment-actions>
                            }
                          </lk-attachment>
                        }
                      </lk-attachment-group>
                    }
                    <lk-bubble variant="secondary" align="end">
                      <lk-bubble-content class="px-3.5 py-2">{{ msg.content }}</lk-bubble-content>
                    </lk-bubble>
                    <lk-message-footer class="px-0.5">
                      <time>{{ msg.timestamp }}</time>
                    </lk-message-footer>
                  </lk-message-content>
                </lk-message>
              } @else if (msg.isError) {
                <lk-message
                  lkMessageScrollerItem
                  [messageId]="msg.id"
                  align="start"
                >
                  <lk-message-content class="gap-1.5">
                    <span class="sr-only">Assistant error: </span>
                    <lk-message-header class="gap-2 px-0">
                      <span class="font-medium text-red-800 dark:text-red-300">
                        {{ modelNameFor(msg.modelId) }}
                      </span>
                      <span aria-hidden="true">·</span>
                      <time class="tabular-nums">{{ msg.timestamp }}</time>
                    </lk-message-header>
                    <lk-bubble
                      variant="destructive"
                      align="start"
                      role="alert"
                      data-testid="engine-error-bubble"
                    >
                      <lk-bubble-content class="flex items-start gap-2 px-3.5 py-2">
                        <svg
                          lucideAlertCircle
                          class="mt-0.5 size-4 shrink-0"
                          aria-hidden="true"
                        />
                        <span class="min-w-0 flex-1">{{ msg.content }}</span>
                      </lk-bubble-content>
                    </lk-bubble>
                    @if (isLast) {
                      <lk-message-toolbar>
                        <lk-message-actions>
                          <button
                            lkMessageAction
                            tooltip="Regenerate response"
                            label="Retry failed request"
                            data-testid="regenerate-button"
                            [disabled]="isStreaming() || isSwitching()"
                            (click)="regenerate.emit(msg.id)"
                          >
                            <svg
                              lucideRefreshCw
                              class="size-3.5"
                              aria-hidden="true"
                            />
                          </button>
                        </lk-message-actions>
                      </lk-message-toolbar>
                    }
                  </lk-message-content>
                </lk-message>
              } @else if (shouldRenderAssistantMessage(msg)) {
                <lk-message
                  lkMessageScrollerItem
                  [messageId]="msg.id"
                  align="start"
                  [attr.aria-busy]="
                    !!activeBranch(msg)?.isPending ||
                      !!activeBranch(msg)?.isStreaming ||
                      !!activeBranch(msg)?.isReasoningStreaming
                  "
                >
                  <lk-message-content class="gap-2">
                    <span class="sr-only">Assistant: </span>
                    <lk-message-header class="flex-wrap gap-2 px-0">
                      <span class="font-medium text-foreground">
                        {{ modelNameFor(msg.modelId) }}
                      </span>
                      <span aria-hidden="true">·</span>
                      <time class="tabular-nums">{{ msg.timestamp }}</time>
                      @if (activeBranch(msg); as branchMeta) {
                        @if (branchMeta.tokensGenerated != null) {
                          <span aria-hidden="true">·</span>
                          <span class="tabular-nums" data-testid="response-token-count">
                            {{ branchMeta.tokensGenerated }}
                            {{ branchMeta.tokensGenerated === 1 ? 'token' : 'tokens' }}
                          </span>
                        }
                        @if (branchMeta.durationMs != null) {
                          <span aria-hidden="true">·</span>
                          <span class="tabular-nums" data-testid="response-duration">
                            {{ formatDuration(branchMeta.durationMs) }}
                          </span>
                        }
                      }
                    </lk-message-header>

                    <lk-message-branch
                      [branch]="msg.activeBranchIndex ?? 0"
                      (branchChange)="onBranchChange(msg.id, $event)"
                    >
                      <lk-message-branch-content>
                        @for (
                          branch of msg.branches ?? [];
                          track branch.id;
                          let branchIdx = $index
                        ) {
                          <lk-message-branch-item [index]="branchIdx">
                            @if (
                              (branch.steps && branch.steps.length > 0) ||
                              branch.reasoning ||
                              branch.isReasoningStreaming
                            ) {
                              <lk-chain-of-thought
                                [open]="!!branch.isPending || !!branch.isReasoningStreaming"
                                class="mb-3"
                              >
                                <lk-chain-of-thought-header>
                                  {{ chainOfThoughtTitle(branch) }}
                                </lk-chain-of-thought-header>
                                <lk-chain-of-thought-content>
                                  @if (branch.steps && branch.steps.length > 0) {
                                    @for (step of branch.steps; track step.id) {
                                      <lk-chain-of-thought-step
                                        [label]="step.label"
                                        [description]="step.description"
                                        [status]="step.status"
                                      >
                                        @if (step.searchResults && step.searchResults.length > 0) {
                                          <lk-chain-of-thought-search-results>
                                            @for (result of step.searchResults; track result) {
                                              <span lkChainOfThoughtSearchResult>{{ result }}</span>
                                            }
                                          </lk-chain-of-thought-search-results>
                                        }
                                        @if (step.content) {
                                          <div
                                            class="whitespace-pre-wrap rounded-md bg-muted/40 p-2.5 text-xs leading-relaxed text-muted-foreground"
                                          >
                                            {{ step.content }}
                                          </div>
                                        }
                                      </lk-chain-of-thought-step>
                                    }
                                  } @else {
                                    <lk-chain-of-thought-step
                                      label="Reasoning"
                                      [description]="
                                        branch.reasoningDuration
                                          ? 'Thought for ' + branch.reasoningDuration + 's'
                                          : undefined
                                      "
                                      [status]="branch.isReasoningStreaming ? 'active' : 'complete'"
                                    >
                                      @if (branch.reasoning) {
                                        <div
                                          class="whitespace-pre-wrap rounded-md bg-muted/40 p-2.5 text-xs leading-relaxed text-muted-foreground"
                                        >
                                          {{ branch.reasoning }}
                                        </div>
                                      }
                                    </lk-chain-of-thought-step>
                                  }
                                </lk-chain-of-thought-content>
                              </lk-chain-of-thought>
                            }

                            @if (branch.isPending && !branch.content) {
                              <lk-shimmer
                                class="mb-2 text-sm text-muted-foreground"
                                data-testid="thinking-shimmer"
                              >
                                Thinking...
                              </lk-shimmer>
                            }

                            @if (branch.sources.length > 0) {
                              <lk-sources class="mb-3">
                                <lk-sources-trigger [count]="branch.sources.length" />
                                <lk-sources-content>
                                  @for (source of branch.sources; track source.citationIndex ?? source.href) {
                                    <lk-source
                                      [href]="sourceHref(source)"
                                      [title]="
                                        source.pageNumber
                                          ? source.title + ' — ' + (source.sectionTitle || 'Section') + ' (p. ' + source.pageNumber + ')'
                                          : source.title
                                      "
                                    />
                                  }
                                </lk-sources-content>
                              </lk-sources>
                            }

                            <lk-message-response
                              [content]="branch.content"
                              [sources]="branch.sources"
                              [streaming]="!!branch.isStreaming"
                            />

                            @if (branch.researchCheckpoint) {
                              <app-research-checkpoint-card
                                [checkpoint]="branch.researchCheckpoint"
                                [disabled]="isStreaming() || isSwitching()"
                                (confirm)="onConfirmCheckpoint(msg.id, branch.id, $event)"
                              />
                            }
                          </lk-message-branch-item>
                        }
                      </lk-message-branch-content>

                      <lk-message-toolbar>
                        <lk-message-branch-selector>
                          <button lkMessageBranchPrevious></button>
                          <lk-message-branch-page />
                          <button lkMessageBranchNext></button>
                        </lk-message-branch-selector>

                        <lk-message-actions>
                          <button
                            lkMessageAction
                            tooltip="Copy response"
                            [label]="'Copy response ' + (idx + 1)"
                            (click)="onCopyActiveBranch(msg)"
                          >
                            <svg
                              [lucideIcon]="copiedMessageId() === msg.id ? CheckIcon : CopyIcon"
                              class="size-3.5"
                              aria-hidden="true"
                            />
                          </button>
                          @if (activeBranch(msg)?.isResearchReview && (activeBranch(msg)?.sources?.length ?? 0) > 0 && !activeBranch(msg)?.isStreaming) {
                            <button
                              lkMessageAction
                              tooltip="Copy BibTeX"
                              label="Copy BibTeX citations"
                              data-testid="copy-bibtex-button"
                              (click)="copyBibTeX.emit(msg.id)"
                            >
                              <svg
                                [lucideIcon]="copiedBibTeXMessageId() === msg.id ? CheckIcon : FileCodeIcon"
                                class="size-3.5"
                                aria-hidden="true"
                              />
                            </button>
                            <button
                              lkMessageAction
                              tooltip="Export Markdown"
                              label="Export review as Markdown"
                              data-testid="export-review-markdown-button"
                              (click)="exportReviewMarkdown.emit(msg.id)"
                            >
                              <svg
                                [lucideIcon]="DownloadIcon"
                                class="size-3.5"
                                aria-hidden="true"
                              />
                            </button>
                          }
                          @if (isLast) {
                            <button
                              lkMessageAction
                              tooltip="Regenerate response"
                              label="Regenerate last response"
                              data-testid="regenerate-button"
                              [disabled]="isStreaming() || isSwitching()"
                              (click)="regenerate.emit(msg.id)"
                            >
                              <svg
                                lucideRefreshCw
                                class="size-3.5"
                                aria-hidden="true"
                              />
                            </button>
                          }
                        </lk-message-actions>
                      </lk-message-toolbar>
                    </lk-message-branch>
                  </lk-message-content>
                </lk-message>
              }
            }
        }
      </lk-conversation-content>

      <button lkConversationScrollButton></button>
    </lk-conversation>
  `,
})
export class ChatMessageThreadComponent {
  protected readonly audioPlayer = inject(AudioAttachmentPlayerService);
  readonly messages = input.required<readonly ChatMessage[]>();
  readonly models = input.required<readonly ChatModelOption[]>();
  readonly fallbackModelName = input.required<string>();
  readonly copiedMessageId = input<string | null>(null);
  readonly copiedBibTeXMessageId = input<string | null>(null);
  readonly isStreaming = input<boolean>(false);
  readonly isSwitching = input<boolean>(false);
  readonly mode = input<ChatThreadMode>('chat');
  readonly researchExecutionMode = input<ResearchExecutionMode>('auto');
  readonly researchOptions = input<ResearchOptions>({});

  readonly branchChange = output<{ messageId: string; branchIndex: number }>();
  readonly copyBranch = output<{ messageId: string; content: string }>();
  readonly regenerate = output<string>();
  readonly modeChange = output<ChatThreadMode>();
  readonly researchExecutionModeChange = output<ResearchExecutionMode>();
  readonly researchOptionsChange = output<Partial<ResearchOptions>>();
  readonly confirmCheckpoint = output<{
    messageId: string;
    branchId: string;
    selectedPaperIds: readonly string[];
    outlineMarkdown: string;
  }>();
  readonly copyBibTeX = output<string>();
  readonly exportReviewMarkdown = output<string>();

  protected readonly researchOptionsOpen = signal(false);

  protected readonly BookOpenIcon = LucideBookOpen;
  protected readonly CheckIcon = LucideCheck;
  protected readonly ChevronDownIcon = LucideChevronDown;
  protected readonly CopyIcon = LucideCopy;
  protected readonly DownloadIcon = LucideDownload;
  protected readonly FileCodeIcon = LucideFileCode;
  protected readonly FileTextIcon = LucideFileText;
  protected readonly MessageSquareIcon = LucideMessageSquare;
  protected readonly SlidersIcon = LucideSlidersHorizontal;

  protected readonly streamAnnouncement = computed(() => {
    if (this.isStreaming()) return 'Generating response';
    const last = this.messages()[this.messages().length - 1];
    if (last?.role === 'assistant' && !last.isError) return 'Response ready';
    return '';
  });

  protected isSafeUrl(url: string | undefined): boolean {
    return isSafeAttachmentUrl(url);
  }

  protected sourceHref(source: Parameters<typeof resolveSourceHref>[0]): string {
    return resolveSourceHref(source);
  }

  protected formatAttachmentDescription(bytes: number, durationSeconds?: number): string {
    const sizeLabel = this.formatBytes(bytes);
    if (durationSeconds !== undefined) {
      const mins = Math.floor(durationSeconds / 60);
      const secs = durationSeconds % 60;
      return `${sizeLabel} · ${mins}:${secs.toString().padStart(2, '0')}`;
    }
    return sizeLabel;
  }

  protected activeBranch(msg: ChatMessage): ChatResponseBranch | undefined {
    const branches = msg.branches ?? [];
    return branches[msg.activeBranchIndex ?? 0] ?? branches[0];
  }

  protected shouldRenderAssistantMessage(msg: ChatMessage): boolean {
    const branch = this.activeBranch(msg);
    if (!branch) return false;
    return Boolean(
      branch.content ||
      branch.reasoning ||
      branch.isPending ||
      (branch.steps && branch.steps.length > 0) ||
      branch.isStreaming ||
      branch.isReasoningStreaming ||
      branch.tokensGenerated != null,
    );
  }

  protected chainOfThoughtTitle(branch: ChatResponseBranch): string {
    if (branch.isPending || branch.isReasoningStreaming) {
      const activeStep = branch.steps?.find((s) => s.status === 'active');
      if (activeStep) return activeStep.label;
      return 'Thinking...';
    }
    if (branch.reasoningDuration) {
      return `Chain of Thought (${branch.reasoningDuration}s)`;
    }
    return 'Chain of Thought';
  }

  protected formatDuration(durationMs: number): string {
    if (durationMs < 1000) return `${durationMs}ms`;
    return `${(durationMs / 1000).toFixed(1)}s`;
  }

  protected modelNameFor(modelId?: string): string {
    return this.models().find((m) => m.id === modelId)?.name ?? this.fallbackModelName();
  }

  protected onBranchChange(messageId: string, branchIndex: number | undefined): void {
    if (branchIndex !== undefined) {
      this.branchChange.emit({ messageId, branchIndex });
    }
  }

  protected onCopyActiveBranch(msg: ChatMessage): void {
    const branches = msg.branches ?? [];
    const active = branches[msg.activeBranchIndex ?? 0] ?? branches[0];
    if (active) {
      this.copyBranch.emit({ messageId: msg.id, content: active.content });
    }
  }

  protected onConfirmCheckpoint(
    messageId: string,
    branchId: string,
    event: ResearchCheckpointConfirmEvent,
  ): void {
    this.confirmCheckpoint.emit({
      messageId,
      branchId,
      selectedPaperIds: event.selectedPaperIds,
      outlineMarkdown: event.outlineMarkdown,
    });
  }

  protected onYearFromInput(event: Event): void {
    const raw = (event.target as HTMLInputElement).value.trim();
    const parsed = raw ? Number.parseInt(raw, 10) : null;
    this.researchOptionsChange.emit({
      yearFrom: parsed != null && Number.isFinite(parsed) ? parsed : null,
    });
  }

  protected onYearToInput(event: Event): void {
    const raw = (event.target as HTMLInputElement).value.trim();
    const parsed = raw ? Number.parseInt(raw, 10) : null;
    this.researchOptionsChange.emit({
      yearTo: parsed != null && Number.isFinite(parsed) ? parsed : null,
    });
  }

  protected onMaxPapersChange(event: Event): void {
    const parsed = Number.parseInt((event.target as HTMLSelectElement).value, 10);
    if (Number.isFinite(parsed)) {
      this.researchOptionsChange.emit({ maxPapers: parsed });
    }
  }

  protected onArxivOnlyChange(event: Event): void {
    this.researchOptionsChange.emit({
      arxivOnly: (event.target as HTMLInputElement).checked,
    });
  }

  protected onExtraKeywordsInput(event: Event): void {
    const raw = (event.target as HTMLInputElement).value;
    const extraKeywords = raw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    this.researchOptionsChange.emit({ extraKeywords });
  }

  protected formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
}
