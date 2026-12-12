import { Component, computed, inject, input, output } from '@angular/core';
import {
  LucideAlertCircle,
  LucideCheck,
  LucideCopy,
  LucideDynamicIcon,
  LucideFileAudio,
  LucideFileText,
  LucidePause,
  LucidePlay,
  LucideRefreshCw,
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

@Component({
  selector: 'app-chat-message-thread',
  imports: [
    LucideAlertCircle,
    LucideDynamicIcon,
    LucideFileAudio,
    LucidePause,
    LucidePlay,
    LucideRefreshCw,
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
          <lk-conversation-empty-state
            class="min-h-72"
            title="Start a conversation"
            description="Ask research questions, attach documents, or send a prompt below."
          />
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
  readonly isStreaming = input<boolean>(false);
  readonly isSwitching = input<boolean>(false);

  readonly branchChange = output<{ messageId: string; branchIndex: number }>();
  readonly copyBranch = output<{ messageId: string; content: string }>();
  readonly regenerate = output<string>();

  protected readonly CheckIcon = LucideCheck;
  protected readonly CopyIcon = LucideCopy;
  protected readonly FileTextIcon = LucideFileText;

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

  protected formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
}
