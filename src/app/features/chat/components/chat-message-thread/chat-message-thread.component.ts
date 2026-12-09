import { Component, computed, input, output } from '@angular/core';
import {
  AlertCircleIcon,
  CheckIcon,
  CopyIcon,
  FileTextIcon,
  LucideAngularModule,
  RefreshCwIcon,
} from 'lucide-angular';
import {
  LkAttachment,
  LkAttachmentContent,
  LkAttachmentDescription,
  LkAttachmentGroup,
  LkAttachmentMedia,
  LkAttachmentTitle,
} from '../../../../components/ui/attachment';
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
  LkMessageGroup,
  LkMessageHeader,
  LkMessageResponse,
  LkMessageToolbar,
} from '../../../../components/ui/message';
import {
  LkReasoning,
  LkReasoningContent,
  LkReasoningTrigger,
} from '../../../../components/ui/reasoning';
import {
  LkInlineCitation,
  LkInlineCitationCard,
  LkInlineCitationCardBody,
  LkInlineCitationCardTrigger,
  LkInlineCitationCarousel,
  LkInlineCitationCarouselContent,
  LkInlineCitationCarouselHeader,
  LkInlineCitationCarouselIndex,
  LkInlineCitationCarouselItem,
  LkInlineCitationCarouselNext,
  LkInlineCitationCarouselPrev,
  LkInlineCitationQuote,
  LkInlineCitationSource,
  LkInlineCitationText,
} from '../../../../components/ui/inline-citation';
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
  ChatSourceLink,
} from '../../chat.models';

@Component({
  selector: 'app-chat-message-thread',
  imports: [
    LucideAngularModule,
    LkAttachment,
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
    LkInlineCitation,
    LkInlineCitationCard,
    LkInlineCitationCardBody,
    LkInlineCitationCardTrigger,
    LkInlineCitationCarousel,
    LkInlineCitationCarouselContent,
    LkInlineCitationCarouselHeader,
    LkInlineCitationCarouselIndex,
    LkInlineCitationCarouselItem,
    LkInlineCitationCarouselNext,
    LkInlineCitationCarouselPrev,
    LkInlineCitationQuote,
    LkInlineCitationSource,
    LkInlineCitationText,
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
    LkMessageGroup,
    LkMessageHeader,
    LkMessageResponse,
    LkMessageToolbar,
    LkReasoning,
    LkReasoningContent,
    LkReasoningTrigger,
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
          <lk-message-group class="gap-6">
            @for (msg of messages(); track msg.id; let idx = $index; let isLast = $last) {
              @if (msg.role === 'user') {
                <lk-message align="end">
                  <lk-message-content class="gap-1.5">
                    <span class="sr-only">You: </span>
                    @if (msg.attachments && msg.attachments.length > 0) {
                      <lk-attachment-group class="justify-end">
                        @for (att of msg.attachments; track att.id) {
                          <lk-attachment size="sm">
                            <lk-attachment-media
                              [variant]="
                                att.mediaType.startsWith('image/') && att.url ? 'image' : 'icon'
                              "
                            >
                              @if (att.mediaType.startsWith('image/') && att.url) {
                                <img [src]="att.url" [alt]="att.filename" />
                              } @else {
                                <lk-icon [icon]="FileTextIcon" class="size-4" />
                              }
                            </lk-attachment-media>
                            <lk-attachment-content>
                              <lk-attachment-title>{{ att.filename }}</lk-attachment-title>
                              <lk-attachment-description>
                                {{ formatBytes(att.size) }}
                              </lk-attachment-description>
                            </lk-attachment-content>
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
                <lk-message align="start">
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
                        <lucide-icon
                          [img]="AlertCircleIcon"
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
                            <lucide-icon
                              [img]="RefreshCwIcon"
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
                  align="start"
                  [attr.aria-busy]="
                    !!activeBranch(msg)?.isStreaming || !!activeBranch(msg)?.isReasoningStreaming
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
                            @if (branch.reasoning || branch.isReasoningStreaming) {
                              <lk-reasoning
                                [isStreaming]="!!branch.isReasoningStreaming"
                                [duration]="branch.reasoningDuration"
                                [defaultOpen]="!!branch.isReasoningStreaming"
                                class="mb-3"
                              >
                                <lk-reasoning-trigger />
                                <lk-reasoning-content [content]="branch.reasoning ?? ''" />
                              </lk-reasoning>
                            }

                            @if (branch.sources.length > 0) {
                              <div class="mb-3 flex flex-wrap items-center gap-2">
                                <lk-inline-citation>
                                  <lk-inline-citation-text class="text-xs font-medium text-muted-foreground">
                                    Grounded sources
                                  </lk-inline-citation-text>
                                  <lk-inline-citation-card #citationCard>
                                    <button
                                      lkInlineCitationCardTrigger
                                      [sources]="citationLabels(branch.sources)"
                                      [attr.aria-expanded]="citationCard.open()"
                                      aria-label="View inline citation sources"
                                      (click)="citationCard.open.set(!citationCard.open())"
                                    ></button>
                                    <lk-inline-citation-card-body (keydown.escape)="citationCard.open.set(false)">
                                      <lk-inline-citation-carousel>
                                        <lk-inline-citation-carousel-header>
                                          <button lkInlineCitationCarouselPrev></button>
                                          <button lkInlineCitationCarouselNext></button>
                                          <lk-inline-citation-carousel-index />
                                        </lk-inline-citation-carousel-header>
                                        <lk-inline-citation-carousel-content>
                                          @for (source of branch.sources; track source.href) {
                                            <lk-inline-citation-carousel-item>
                                              <lk-inline-citation-source
                                                [title]="source.title"
                                                [description]="formatCitationMeta(source)"
                                              />
                                              @if (source.snippet) {
                                                <lk-inline-citation-quote>
                                                  {{ source.snippet }}
                                                </lk-inline-citation-quote>
                                              }
                                            </lk-inline-citation-carousel-item>
                                          }
                                        </lk-inline-citation-carousel-content>
                                      </lk-inline-citation-carousel>
                                    </lk-inline-citation-card-body>
                                  </lk-inline-citation-card>
                                </lk-inline-citation>
                              </div>

                              <lk-sources class="mb-3">
                                <lk-sources-trigger [count]="branch.sources.length" />
                                <lk-sources-content>
                                  @for (source of branch.sources; track source.href) {
                                    <lk-source
                                      [href]="source.href"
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
                            <lucide-icon
                              [img]="copiedMessageId() === msg.id ? CheckIcon : CopyIcon"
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
                              <lucide-icon
                                [img]="RefreshCwIcon"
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
          </lk-message-group>
        }
      </lk-conversation-content>

      <button lkConversationScrollButton></button>
    </lk-conversation>
  `,
})
export class ChatMessageThreadComponent {
  readonly messages = input.required<readonly ChatMessage[]>();
  readonly models = input.required<readonly ChatModelOption[]>();
  readonly fallbackModelName = input.required<string>();
  readonly copiedMessageId = input<string | null>(null);
  readonly isStreaming = input<boolean>(false);
  readonly isSwitching = input<boolean>(false);

  readonly branchChange = output<{ messageId: string; branchIndex: number }>();
  readonly copyBranch = output<{ messageId: string; content: string }>();
  readonly regenerate = output<string>();

  protected readonly AlertCircleIcon = AlertCircleIcon;
  protected readonly CheckIcon = CheckIcon;
  protected readonly CopyIcon = CopyIcon;
  protected readonly FileTextIcon = FileTextIcon;
  protected readonly RefreshCwIcon = RefreshCwIcon;

  protected readonly streamAnnouncement = computed(() => {
    if (this.isStreaming()) return 'Generating response';
    const last = this.messages()[this.messages().length - 1];
    if (last?.role === 'assistant' && !last.isError) return 'Response ready';
    return '';
  });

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
        branch.isStreaming ||
        branch.isReasoningStreaming ||
        branch.tokensGenerated != null,
    );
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

  protected citationLabels(sources: readonly ChatSourceLink[]): readonly string[] {
    return sources.map((s) => (s.pageNumber ? `${s.title} (p. ${s.pageNumber})` : s.title));
  }

  protected formatCitationMeta(source: ChatSourceLink): string {
    const parts: string[] = [];
    if (source.sectionTitle) parts.push(source.sectionTitle);
    if (source.pageNumber != null) parts.push(`Page ${source.pageNumber}`);
    return parts.join(' • ');
  }

  protected formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
}
