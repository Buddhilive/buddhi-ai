import { Component, computed, effect, input, output, signal, viewChild } from '@angular/core';
import {
  LucideActivity,
  LucideBookOpen,
  LucideBot,
  LucideCheck,
  LucideClipboardCheck,
  LucideCopy,
  LucideCpu,
  LucideEdit3,
  LucideExternalLink,
  LucideFileCode2,
  LucideFileText,
  LucideGraduationCap,
  LucideKanban,
  LucideLayers,
  LucidePlay,
  LucideShieldCheck,
  LucideSparkles,
} from '@lucide/angular';
import {
  LkArtifact,
  LkArtifactAction,
  LkArtifactActions,
  LkArtifactContent,
  LkArtifactDescription,
  LkArtifactHeader,
  LkArtifactTitle,
} from '../../../components/ui/artifact';
import { LkBadge } from '../../../components/ui/badge';
import { LkBubble, LkBubbleContent } from '../../../components/ui/bubble';
import { LkButton } from '../../../components/ui/button';
import {
  LkChainOfThought,
  LkChainOfThoughtContent,
  LkChainOfThoughtHeader,
  LkChainOfThoughtStep,
} from '../../../components/ui/chain-of-thought';
import {
  LkCheckpoint,
  LkCheckpointIcon,
  LkCheckpointTrigger,
} from '../../../components/ui/checkpoint';
import {
  LkConfirmation,
  LkConfirmationAccepted,
  LkConfirmationAction,
  LkConfirmationActions,
  LkConfirmationRejected,
  LkConfirmationRequest,
  LkConfirmationTitle,
  type ToolApproval,
} from '../../../components/ui/confirmation';
import {
  LkContext,
  LkContextContent,
  LkContextContentBody,
  LkContextContentHeader,
  LkContextInputUsage,
  LkContextTrigger,
  type LanguageModelUsage,
} from '../../../components/ui/context';
import {
  LkConversation,
  LkConversationContent,
  LkConversationEmptyState,
  LkConversationScrollButton,
} from '../../../components/ui/conversation';
import { LkIcon } from '../../../components/ui/icon/icon';
import {
  LkMessage,
  LkMessageAction,
  LkMessageActions,
  LkMessageContent,
  LkMessageFooter,
  LkMessageHeader,
  LkMessageResponse,
  LkMessageToolbar,
} from '../../../components/ui/message';
import { LkMessageScrollerItem } from '../../../components/ui/message-scroller';
import {
  LkPlan,
  LkPlanAction,
  LkPlanContent,
  LkPlanDescription,
  LkPlanFooter,
  LkPlanHeader,
  LkPlanTitle,
  LkPlanTrigger,
} from '../../../components/ui/plan';
import {
  LkPromptInput,
  LkPromptInputBody,
  LkPromptInputButton,
  LkPromptInputFooter,
  LkPromptInputSubmit,
  LkPromptInputTextarea,
  LkPromptInputTools,
  type ChatSubmitStatus,
  type PromptSubmitMessage,
} from '../../../components/ui/prompt-input';
import { LkShimmer } from '../../../components/ui/shimmer';
import {
  LkSource,
  LkSources,
  LkSourcesContent,
  LkSourcesTrigger,
} from '../../../components/ui/sources';
import {
  LkSubagent,
  LkSubagentContent,
  LkSubagentTrigger,
} from '../../../components/ui/subagent';
import { LkSuggestion } from '../../../components/ui/suggestion';
import {
  LkTask,
  LkTaskContent,
  LkTaskItem,
  LkTaskItemFile,
  LkTaskTrigger,
} from '../../../components/ui/task';
import {
  LkTestResults,
  LkTestResultsContent,
  LkTestResultsDuration,
  LkTestResultsError,
  LkTestResultsHeader,
  LkTestResultsProgress,
  LkTestResultsSuite,
  LkTestResultsSummary,
  LkTestResultsTest,
  type TestResultsSummaryData,
} from '../../../components/ui/test-results';
import {
  LkTool,
  LkToolContent,
  LkToolHeader,
  LkToolInput,
  LkToolOutput,
  type ToolState,
} from '../../../components/ui/tool';
import {
  LkTooltip,
  LkTooltipContent,
  LkTooltipTrigger,
} from '../../../components/ui/tooltip';
import {
  FACTORY_PHASE_LABELS,
  FACTORY_ROLE_LABELS,
  type FactoryMessageRecord,
  type FactoryMessageSender,
  type FactoryPackResult,
  type FactoryPhase,
  type FactoryPrdArtifact,
  type FactoryQaReportArtifact,
  type FactoryRole,
} from '../../../services/software-factory/factory.types';
import { formatFactoryDuration } from '../../../services/software-factory/factory-trace.utils';
import { resolveFactoryMessageChannel } from '../../../services/software-factory/factory-pm-chat.service';

export interface FactoryPrdApprovalEvent {
  readonly message: FactoryMessageRecord;
  readonly prd: FactoryPrdArtifact;
  readonly requirementFolder?: string;
}

export interface FactoryQuickPromptChip {
  readonly summary: string;
  readonly prompt: string;
}

const BA_QUICK_PROMPTS: readonly FactoryQuickPromptChip[] = [
  {
    summary: 'Draft PRD',
    prompt: 'Draft a complete PRD for this Next.js 16 project with clear goals, user stories, and testable acceptance criteria.',
  },
  {
    summary: 'Research KB',
    prompt: 'Search the Knowledge Base for relevant domain guidelines and refine the requirements before drafting the PRD.',
  },
  {
    summary: 'SOLID & TDD Plan',
    prompt: 'Break down this feature into focused SOLID/SRP modules with Vitest + React Testing Library TDD acceptance criteria.',
  },
  {
    summary: 'Add Dark Mode',
    prompt: 'Add a persistent dark mode toggle to the application header with accessible keyboard controls.',
  },
  {
    summary: 'Add PGlite CRUD',
    prompt: 'Add in-browser PGlite SQL persistence with typed repository helpers and unit tests for CRUD operations.',
  },
];

const PM_QUICK_PROMPTS: readonly FactoryQuickPromptChip[] = [
  {
    summary: 'Project Status',
    prompt: 'What is the current project status across the Kanban board and active workflow phases?',
  },
  {
    summary: 'Pending / Blocked',
    prompt: 'Which Kanban tasks are still pending, in review, or blocked, and what should run next?',
  },
  {
    summary: 'Add TDD Tests',
    prompt: 'Create Kanban tasks to add Vitest + React Testing Library unit and component tests for the core business logic.',
  },
  {
    summary: 'SOLID Refactor',
    prompt: 'Queue a refactoring task to split large modules into focused Single-Responsibility components and helpers.',
  },
];

@Component({
  selector: 'app-factory-pm-chat',
  imports: [
    LkArtifact,
    LkArtifactAction,
    LkArtifactActions,
    LkArtifactContent,
    LkArtifactDescription,
    LkArtifactHeader,
    LkArtifactTitle,
    LkBadge,
    LkBubble,
    LkBubbleContent,
    LkButton,
    LkChainOfThought,
    LkChainOfThoughtContent,
    LkChainOfThoughtHeader,
    LkChainOfThoughtStep,
    LkCheckpoint,
    LkCheckpointIcon,
    LkCheckpointTrigger,
    LkConfirmation,
    LkConfirmationAccepted,
    LkConfirmationAction,
    LkConfirmationActions,
    LkConfirmationRejected,
    LkConfirmationRequest,
    LkConfirmationTitle,
    LkContext,
    LkContextContent,
    LkContextContentBody,
    LkContextContentHeader,
    LkContextInputUsage,
    LkContextTrigger,
    LkConversation,
    LkConversationContent,
    LkConversationEmptyState,
    LkConversationScrollButton,
    LkIcon,
    LkMessage,
    LkMessageAction,
    LkMessageActions,
    LkMessageContent,
    LkMessageFooter,
    LkMessageHeader,
    LkMessageResponse,
    LkMessageScrollerItem,
    LkMessageToolbar,
    LkPlan,
    LkPlanAction,
    LkPlanContent,
    LkPlanDescription,
    LkPlanFooter,
    LkPlanHeader,
    LkPlanTitle,
    LkPlanTrigger,
    LkPromptInput,
    LkPromptInputBody,
    LkPromptInputButton,
    LkPromptInputFooter,
    LkPromptInputSubmit,
    LkPromptInputTextarea,
    LkPromptInputTools,
    LkShimmer,
    LkSource,
    LkSources,
    LkSourcesContent,
    LkSourcesTrigger,
    LkSubagent,
    LkSubagentContent,
    LkSubagentTrigger,
    LkSuggestion,
    LkTask,
    LkTaskContent,
    LkTaskItem,
    LkTaskItemFile,
    LkTaskTrigger,
    LkTestResults,
    LkTestResultsContent,
    LkTestResultsDuration,
    LkTestResultsError,
    LkTestResultsHeader,
    LkTestResultsProgress,
    LkTestResultsSuite,
    LkTestResultsSummary,
    LkTestResultsTest,
    LkTool,
    LkToolContent,
    LkToolHeader,
    LkToolInput,
    LkToolOutput,
    LkTooltip,
    LkTooltipContent,
    LkTooltipTrigger,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <!-- Slim Factory Chat Status Bar -->
    <div
      class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-muted/20 px-3 py-1.5 text-xs"
    >
      <div class="flex min-w-0 items-center gap-2">
        <span
          class="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"
        >
          <lk-icon [icon]="SparklesIcon" size="xs" />
        </span>
        <span class="truncate font-medium text-foreground">Factory Agent Chat</span>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        <!-- Direct BA / PM Chat Channel Switcher -->
        <div
          class="inline-flex items-center rounded-md border border-border bg-background p-0.5 text-[10px] font-medium"
          role="group"
          aria-label="Select chat agent thread"
        >
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-sm px-2 py-0.5 transition-colors"
            [class]="
              activeAgent() === 'business_analyst'
                ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                : 'text-muted-foreground hover:text-foreground'
            "
            [attr.aria-pressed]="activeAgent() === 'business_analyst'"
            (click)="activeAgentChange.emit('business_analyst')"
          >
            <span>BA</span>
            @if (baMessageCount() > 0) {
              <span class="rounded-full bg-current/10 px-1 text-[9px] tabular-nums">
                {{ baMessageCount() }}
              </span>
            }
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-sm px-2 py-0.5 transition-colors"
            [class]="
              activeAgent() === 'product_manager'
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                : 'text-muted-foreground hover:text-foreground'
            "
            [attr.aria-pressed]="activeAgent() === 'product_manager'"
            (click)="activeAgentChange.emit('product_manager')"
          >
            <span>PM</span>
            @if (pmMessageCount() > 0) {
              <span class="rounded-full bg-current/10 px-1 text-[9px] tabular-nums">
                {{ pmMessageCount() }}
              </span>
            }
          </button>
        </div>

        @if (pendingTaskCount() > 0 && !isBuildRunning()) {
          <button
            lkButton
            type="button"
            size="sm"
            class="h-6 shrink-0 gap-1 px-2 text-[11px]"
            (click)="runPendingTasks.emit()"
          >
            <lk-icon [icon]="PlayIcon" size="xs" />
            <span>Build {{ pendingTaskCount() }} Tasks</span>
          </button>
        }
        <button
          lkButton
          type="button"
          variant="ghost"
          size="sm"
          class="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
          (click)="inspectTrace.emit(null)"
        >
          <lk-icon [icon]="ActivityIcon" size="xs" />
          <span>Trace</span>
        </button>
      </div>
    </div>

    <!-- Conversation Viewport (mirrors Main Chat UI, isolated per BA / PM channel) -->
    <lk-conversation class="flex-1">
      <lk-conversation-content class="mx-auto w-full max-w-3xl gap-5 px-3 py-4">
        @if (visibleMessages().length === 0) {
          <lk-conversation-empty-state
            class="min-h-60 py-6"
            [title]="
              activeAgent() === 'product_manager'
                ? 'Direct thread with the Project Manager'
                : 'Start building with the Business Analyst'
            "
            [description]="
              activeAgent() === 'product_manager'
                ? 'Ask about task status, blocked Kanban cards, or queue quick changes without interrupting your BA PRD thread.'
                : 'Describe requirements to the Business Analyst to research KB/OpenAlex, draft a PRD, and trigger the Architect, PM, Engineer, and QA pipeline.'
            "
          />
        } @else {
          @for (msg of visibleMessages(); track msg.id; let idx = $index) {
            @if (msg.intent === 'checkpoint') {
              <!-- Phase Checkpoint Divider -->
              <lk-checkpoint [restored]="false" class="my-1">
                <lk-checkpoint-icon />
                <span class="shrink-0 font-medium text-foreground">
                  {{ checkpointLabel(msg) }}
                </span>
                <span class="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                  {{ formatTimestamp(msg.createdAt) }}
                </span>
                @if (msg.meta?.traceId; as tid) {
                  <button
                    lkCheckpointTrigger
                    type="button"
                    (restore)="inspectTrace.emit(tid)"
                  >
                    Inspect Trace
                  </button>
                }
              </lk-checkpoint>
            } @else if (msg.sender === 'customer') {
              <!-- Customer Turn (right-aligned bubble, matches main Chat UI) -->
              <lk-message
                lkMessageScrollerItem
                [messageId]="msg.id"
                [scrollAnchor]="true"
                align="end"
              >
                <lk-message-content class="gap-1.5">
                  <span class="sr-only">You: </span>
                  <lk-bubble variant="secondary" align="end">
                    <lk-bubble-content class="px-3.5 py-2 whitespace-pre-wrap text-sm">
                      {{ msg.content }}
                    </lk-bubble-content>
                  </lk-bubble>
                  <lk-message-footer class="px-0.5">
                    <time class="tabular-nums">{{ formatTimestamp(msg.createdAt) }}</time>
                  </lk-message-footer>
                </lk-message-content>
              </lk-message>
            } @else {
              <!-- Specialized Agent Turn (left-aligned, rich angular.lk AI Elements) -->
              <lk-message
                lkMessageScrollerItem
                [messageId]="msg.id"
                align="start"
              >
                <lk-message-content class="w-full gap-2">
                  <lk-message-header class="flex-wrap gap-1.5 px-0">
                    <span
                      class="inline-flex size-4 items-center justify-center rounded-full"
                      [class]="senderBadgeClass(msg.sender)"
                    >
                      <lk-icon [icon]="senderIcon(msg.sender)" size="xs" class="size-3" />
                    </span>
                    <span class="font-medium text-foreground">
                      {{ senderLabel(msg.sender) }}
                    </span>
                    @if (msg.intent) {
                      <span lkBadge variant="outline" class="h-4 px-1.5 py-0 text-[10px] capitalize">
                        {{ msg.intent.replaceAll('_', ' ') }}
                      </span>
                    }
                    <span aria-hidden="true">·</span>
                    <time class="tabular-nums">{{ formatTimestamp(msg.createdAt) }}</time>
                    @if (msg.meta?.durationMs; as dur) {
                      <span aria-hidden="true">·</span>
                      <span class="tabular-nums">{{ formatDuration(dur) }}</span>
                    }
                  </lk-message-header>

                  <!-- 1. Research / RLM Tool Calls (lk-tool) -->
                  @if (msg.meta?.toolCalls; as toolCalls) {
                    @if (toolCalls.length > 0) {
                      <div class="space-y-2">
                        @for (tc of toolCalls; track tc.id) {
                          <lk-tool class="mb-0" [open]="false">
                            <lk-tool-header
                              [title]="tc.label"
                              [type]="tc.tool"
                              [state]="tc.state"
                            />
                            <lk-tool-content>
                              @if (tc.input !== undefined) {
                                <lk-tool-input [input]="tc.input" />
                              }
                              @if (tc.output !== undefined || tc.errorText) {
                                <lk-tool-output
                                  [output]="tc.output"
                                  [errorText]="tc.errorText"
                                />
                              }
                            </lk-tool-content>
                          </lk-tool>
                        }
                      </div>
                    }
                  }

                  <!-- 2. Grounded Research Sources (lk-sources) -->
                  @if (msg.meta?.researchSources; as researchSources) {
                    @if (researchSources.length > 0) {
                      <lk-sources class="mb-1">
                        <lk-sources-trigger [count]="researchSources.length" />
                        <lk-sources-content>
                          @for (src of researchSources; track src) {
                            <lk-source href="#" [title]="src" />
                          }
                        </lk-sources-content>
                      </lk-sources>
                    }
                  }

                  <!-- 3. Markdown Agent Narrative (lk-message-response) -->
                  <lk-message-response [content]="msg.content" />

                  <!-- 4. Business Analyst PRD Draft (lk-plan + lk-confirmation) -->
                  @if (msg.meta?.prdDraft; as prd) {
                    <lk-plan [open]="msg.meta?.prdStatus !== 'approved'" class="mt-1">
                      <lk-plan-header>
                        <div class="min-w-0">
                          <lk-plan-title>Product Requirements Document (PRD)</lk-plan-title>
                          <lk-plan-description>
                            {{ prd.goals.length }} goals · {{ prd.acceptanceCriteria.length }} acceptance criteria
                            @if (msg.meta?.requirementFolder) {
                              · {{ msg.meta!.requirementFolder }}/prd.md
                            }
                          </lk-plan-description>
                        </div>
                        <lk-plan-action class="flex items-center gap-1">
                          @if (msg.meta?.requirementFolder; as folder) {
                            <button
                              lkButton
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              title="Open prd.md in Files"
                              aria-label="Open prd.md in Files"
                              (click)="openFile.emit('.buddhi/' + folder + '/prd.md')"
                            >
                              <lk-icon [icon]="ExternalLinkIcon" size="xs" />
                            </button>
                          }
                          <lk-plan-trigger />
                        </lk-plan-action>
                      </lk-plan-header>

                      <lk-plan-content class="space-y-3 border-t border-border px-4 py-3 text-xs">
                        @if (prd.goals.length > 0) {
                          <div>
                            <div class="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Goals
                            </div>
                            <ul class="mt-1 list-disc space-y-1 pl-4 text-foreground">
                              @for (g of prd.goals; track $index) {
                                <li>{{ g }}</li>
                              }
                            </ul>
                          </div>
                        }
                        @if (prd.userStories.length > 0) {
                          <div>
                            <div class="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                              User Stories
                            </div>
                            <ul class="mt-1 list-disc space-y-1 pl-4 text-muted-foreground">
                              @for (us of prd.userStories; track $index) {
                                <li>{{ us }}</li>
                              }
                            </ul>
                          </div>
                        }
                        @if (prd.acceptanceCriteria.length > 0) {
                          <div>
                            <div class="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Acceptance Criteria
                            </div>
                            <ul class="mt-1 list-disc space-y-1 pl-4 text-foreground">
                              @for (ac of prd.acceptanceCriteria; track $index) {
                                <li>{{ ac }}</li>
                              }
                            </ul>
                          </div>
                        }
                      </lk-plan-content>

                      <lk-plan-footer class="border-t border-border bg-muted/20 p-3">
                        <lk-confirmation
                          [approval]="prdApproval(msg)"
                          [state]="prdConfirmationState(msg)"
                        >
                          <lk-confirmation-request>
                            <lk-confirmation-title class="text-xs">
                              Approve this PRD to hand off to Architect, PM, and Developer?
                            </lk-confirmation-title>
                            <lk-confirmation-actions>
                              <button
                                lkConfirmationAction
                                variant="outline"
                                [disabled]="isBuildRunning() || isResponding()"
                                (click)="onRequestPrdChanges(msg)"
                              >
                                <lk-icon [icon]="EditIcon" size="xs" />
                                <span>Request Changes</span>
                              </button>
                              <button
                                lkConfirmationAction
                                variant="default"
                                [disabled]="isBuildRunning() || isResponding()"
                                (click)="onApprovePrd(msg, prd)"
                              >
                                <lk-icon [icon]="CheckIcon" size="xs" />
                                <span>Approve PRD</span>
                              </button>
                            </lk-confirmation-actions>
                          </lk-confirmation-request>

                          <lk-confirmation-accepted>
                            <div class="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                              <lk-icon [icon]="CheckIcon" size="xs" />
                              <span>PRD Approved — Handed off to Architect &amp; PM</span>
                            </div>
                          </lk-confirmation-accepted>

                          <lk-confirmation-rejected>
                            <div class="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                              <lk-icon [icon]="EditIcon" size="xs" />
                              <span>Changes Requested — Reply below to revise the PRD</span>
                            </div>
                          </lk-confirmation-rejected>
                        </lk-confirmation>
                      </lk-plan-footer>
                    </lk-plan>
                  }

                  <!-- 5. Architect Blueprint DAG (lk-subagent + lk-plan) -->
                  @if (msg.meta?.blueprintSummary; as bp) {
                    <lk-subagent [open]="true" status="complete" class="mt-1">
                      <lk-subagent-trigger
                        name="Architect Blueprint DAG"
                        [modelName]="msg.meta?.modelId"
                        status="complete"
                      >
                        <lk-badge variant="secondary" class="ml-auto text-[10px]">
                          {{ bp.files.length }} files
                        </lk-badge>
                      </lk-subagent-trigger>
                      <lk-subagent-content>
                        <lk-plan [open]="true">
                          <lk-plan-header class="p-3">
                            <div class="min-w-0">
                              <lk-plan-title class="text-xs">Topological File Build Order</lk-plan-title>
                              <lk-plan-description class="font-mono text-[11px]">
                                {{ bp.verificationCommand }}
                              </lk-plan-description>
                            </div>
                            <lk-plan-action class="flex items-center gap-1">
                              <button
                                lkButton
                                type="button"
                                variant="outline"
                                size="sm"
                                class="h-6 px-2 text-[11px]"
                                (click)="openPlan.emit()"
                              >
                                Open Plan
                              </button>
                              <lk-plan-trigger />
                            </lk-plan-action>
                          </lk-plan-header>
                          <lk-plan-content class="border-t border-border px-3 py-2 text-xs">
                            <ul class="divide-y divide-border/60">
                              @for (node of bp.files; track node.path) {
                                <li class="py-1.5">
                                  <div class="flex items-center justify-between gap-2">
                                    <button
                                      type="button"
                                      class="truncate font-mono text-[11px] font-medium text-primary hover:underline"
                                      (click)="openFile.emit(node.path)"
                                    >
                                      {{ node.path }}
                                    </button>
                                    <span lkBadge variant="outline" class="h-4 px-1 text-[9px]">
                                      {{ node.language }}
                                    </span>
                                  </div>
                                  <p class="mt-0.5 text-[11px] text-muted-foreground">
                                    {{ node.purpose }}
                                  </p>
                                </li>
                              }
                            </ul>
                          </lk-plan-content>
                        </lk-plan>
                      </lk-subagent-content>
                    </lk-subagent>
                  }

                  <!-- 6. Product Manager Task Breakdown (lk-task) -->
                  @if (msg.meta?.taskItems; as taskItems) {
                    @if (taskItems.length > 0) {
                      <lk-task [open]="true" class="mt-1 rounded-lg border border-border bg-card/60 p-2.5">
                        <lk-task-trigger [title]="'Kanban Tasks (' + taskItems.length + ')'" />
                        <lk-task-content>
                          @for (t of taskItems; track t.displayKey) {
                            <lk-task-item class="text-xs">
                              <button
                                type="button"
                                class="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary hover:bg-primary/20"
                                (click)="openBoard.emit()"
                              >
                                {{ t.displayKey }}
                              </button>
                              <span class="font-medium text-foreground">{{ t.title }}</span>
                              @for (fp of t.filePaths; track fp) {
                                <button
                                  type="button"
                                  class="inline-flex"
                                  (click)="openFile.emit(fp)"
                                >
                                  <lk-task-item-file class="text-[11px] hover:border-primary/50">
                                    {{ fp }}
                                  </lk-task-item-file>
                                </button>
                              }
                            </lk-task-item>
                          }
                        </lk-task-content>
                      </lk-task>
                    }
                  } @else if (msg.linkedTaskIds.length > 0) {
                    <!-- Backward-compatible linked task pills -->
                    <div class="flex flex-wrap items-center gap-1 pt-0.5">
                      @for (taskKey of msg.linkedTaskIds; track taskKey) {
                        <button
                          type="button"
                          class="inline-flex items-center gap-1 rounded-md border border-border bg-muted/60 px-2 py-0.5 font-mono text-[11px] font-medium text-primary hover:bg-accent"
                          (click)="openBoard.emit()"
                        >
                          <lk-icon [icon]="KanbanIcon" size="xs" />
                          <span>{{ taskKey }}</span>
                        </button>
                      }
                    </div>
                  }

                  <!-- 7. Engineer File Artifacts (lk-artifact) -->
                  @if (msg.meta?.fileArtifacts; as fileArtifacts) {
                    @if (fileArtifacts.length > 0) {
                      <div lkArtifact class="mt-1">
                        <div lkArtifactHeader class="px-3 py-2">
                          <div class="min-w-0">
                            <div lkArtifactTitle class="text-xs">
                              Generated &amp; Updated Files ({{ fileArtifacts.length }})
                            </div>
                            <div lkArtifactDescription class="text-[11px]">
                              Click any file to inspect syntax-highlighted source in the Files tab
                            </div>
                          </div>
                          <div lkArtifactActions>
                            <button
                              lkArtifactAction
                              tooltip="Open Files"
                              label="Open Files tab"
                              (click)="openFile.emit(fileArtifacts[0].path)"
                            >
                              <lk-icon [icon]="ExternalLinkIcon" size="xs" />
                            </button>
                          </div>
                        </div>
                        <div lkArtifactContent class="p-2.5">
                          <div class="flex flex-wrap gap-1.5">
                            @for (fa of fileArtifacts; track fa.path) {
                              <button
                                type="button"
                                class="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1 font-mono text-[11px] text-foreground transition-colors hover:border-primary/50 hover:bg-accent"
                                (click)="openFile.emit(fa.path)"
                              >
                                <lk-icon [icon]="FileCodeIcon" size="xs" class="text-primary" />
                                <span>{{ fa.path }}</span>
                                <span
                                  class="size-1.5 rounded-full"
                                  [class]="
                                    fa.verified
                                      ? 'bg-emerald-500'
                                      : fa.astStatus === 'syntax_error'
                                        ? 'bg-destructive'
                                        : 'bg-sky-500'
                                  "
                                ></span>
                              </button>
                            }
                          </div>
                        </div>
                      </div>
                    }
                  }

                  <!-- 8. QA Engineer Verification Report (lk-test-results) -->
                  @if (msg.meta?.qaSummary; as qa) {
                    <lk-test-results [summary]="qaTestSummary(qa)" class="mt-1">
                      <div lkTestResultsHeader class="px-3 py-2">
                        <lk-test-results-summary />
                        <div class="flex items-center gap-2 text-[11px] text-muted-foreground">
                          <lk-badge variant="outline" class="font-mono text-[10px]">
                            {{ qa.tier }}
                          </lk-badge>
                          <lk-test-results-duration />
                        </div>
                      </div>
                      <lk-test-results-progress />
                      <div lkTestResultsContent class="p-2.5">
                        <lk-test-results-suite
                          [name]="'Verification Suite (Attempts: ' + qa.attempts + ')'"
                          [status]="qa.verified ? 'passed' : 'failed'"
                          [open]="!qa.verified"
                        >
                          <lk-test-results-test
                            name="Static Typecheck &amp; Command Verification"
                            [status]="qa.exitCode === 0 || qa.verified ? 'passed' : 'failed'"
                          >
                            @if (!qa.verified && (qa.digest?.digest || qa.stderr)) {
                              <lk-test-results-error
                                [message]="qa.haltedReason || 'Verification exited with code ' + (qa.exitCode ?? 'N/A')"
                                [stack]="qa.digest?.digest || qa.stderr"
                              />
                            }
                          </lk-test-results-test>

                          @if (qa.runtimeCheck; as rt) {
                            <lk-test-results-test
                              [name]="'Runtime Smoke Check' + (rt.entryPath ? ' (' + rt.entryPath + ')' : '')"
                              [status]="rt.ok ? 'passed' : 'failed'"
                              [duration]="rt.durationMs"
                            >
                              @if (!rt.ok && (rt.errors.length > 0 || rt.consoleErrors.length > 0)) {
                                <lk-test-results-error
                                  message="Runtime errors detected"
                                  [stack]="[...rt.errors, ...rt.consoleErrors].join('\n')"
                                />
                              }
                            </lk-test-results-test>
                          }
                        </lk-test-results-suite>
                      </div>
                    </lk-test-results>
                  }

                  <!-- Message Actions Toolbar (matches main Chat UI) -->
                  <lk-message-toolbar>
                    <lk-message-actions>
                      <button
                        lkMessageAction
                        tooltip="Copy message"
                        [label]="'Copy message ' + (idx + 1)"
                        (click)="copyMessage(msg)"
                      >
                        <lk-icon
                          [icon]="copiedMessageId() === msg.id ? CheckIcon : CopyIcon"
                          size="xs"
                          class="size-3.5"
                        />
                      </button>
                      @if (msg.meta?.traceId; as tid) {
                        <button
                          lkMessageAction
                          tooltip="Inspect execution trace"
                          label="Inspect execution trace"
                          (click)="inspectTrace.emit(tid)"
                        >
                          <lk-icon [icon]="ActivityIcon" size="xs" class="size-3.5" />
                        </button>
                      }
                    </lk-message-actions>
                  </lk-message-toolbar>
                </lk-message-content>
              </lk-message>
            }
          }

          <!-- Live Chat Agent Activity (only while BA/PM is responding to chat; pipeline progress lives on 2D canvas & Trace) -->
          @if (isResponding()) {
            <lk-message align="start" [attr.aria-busy]="true">
              <lk-message-content class="w-full gap-2">
                <lk-chain-of-thought [open]="true">
                  <lk-chain-of-thought-header>
                    {{ liveActivityTitle() }}
                  </lk-chain-of-thought-header>
                  <lk-chain-of-thought-content>
                    <lk-chain-of-thought-step
                      [label]="activeToolStatus() || liveStepLabel()"
                      status="active"
                    />
                  </lk-chain-of-thought-content>
                </lk-chain-of-thought>
                <lk-shimmer class="text-xs text-muted-foreground">
                  {{ activeToolStatus() || 'Working within 8K active token budget…' }}
                </lk-shimmer>
              </lk-message-content>
            </lk-message>
          }
        }
      </lk-conversation-content>

      <button lkConversationScrollButton></button>
    </lk-conversation>

    <!-- Composer Footer (mirrors ChatPromptInputComponent) -->
    <footer class="shrink-0 border-t border-border/60 bg-background/95 px-3 pt-2 pb-3 backdrop-blur-xs">
      <div class="mx-auto flex w-full max-w-3xl flex-col gap-2">
        <!-- Quick Starter Prompt Suggestions (vertically scrollable, hidden scrollbar) -->
        <div
          role="group"
          aria-label="Suggested prompts"
          class="flex max-h-[4.25rem] w-full flex-wrap items-center gap-1.5 overflow-y-auto overscroll-y-contain py-1 scrollbar-none"
        >
          @for (chip of activeQuickPrompts(); track chip.summary) {
            <button
              lkSuggestion
              [suggestion]="chip.prompt"
              [title]="chip.prompt"
              size="sm"
              class="h-7 px-3 text-[11px]"
              [disabled]="isResponding()"
              (suggestionClick)="applyQuickPrompt($event)"
            >
              {{ chip.summary }}
            </button>
          }
        </div>

        <!-- Prompt Input -->
        <lk-prompt-input
          #promptInputRef
          [status]="composerStatus()"
          [disabled]="isResponding()"
          (promptSubmit)="onPromptSubmit($event)"
          (promptStop)="stopBuild.emit()"
        >
          <lk-prompt-input-body>
            <textarea
              lkPromptInputTextarea
              [attr.aria-label]="
                activeAgent() === 'business_analyst'
                  ? 'Message Business Analyst'
                  : 'Message Project Manager'
              "
              [placeholder]="
                activeAgent() === 'business_analyst'
                  ? 'Describe requirements, ask BA to research KB/OpenAlex, or request a change…'
                  : 'Ask PM about task status, progress, or request a Kanban update…'
              "
            ></textarea>
          </lk-prompt-input-body>

          <lk-prompt-input-footer>
            <lk-prompt-input-tools>
              @if (activeAgent() === 'business_analyst') {
                <lk-tooltip>
                  <span lkTooltipTrigger class="inline-flex">
                    <button
                      lkPromptInputButton
                      size="icon-sm"
                      [pressed]="kbEnabled()"
                      aria-label="Toggle Knowledge Base RAG search for Business Analyst"
                      (click)="kbEnabledChange.emit(!kbEnabled())"
                    >
                      <lk-icon [icon]="KbIcon" size="xs" class="size-3.5" />
                    </button>
                  </span>
                  <lk-tooltip-content>
                    Knowledge Base RAG ({{ kbEnabled() ? 'On' : 'Off' }})
                  </lk-tooltip-content>
                </lk-tooltip>

                <lk-tooltip>
                  <span lkTooltipTrigger class="inline-flex">
                    <button
                      lkPromptInputButton
                      size="icon-sm"
                      [pressed]="openAlexEnabled()"
                      aria-label="Toggle OpenAlex academic search for Business Analyst"
                      (click)="openAlexEnabledChange.emit(!openAlexEnabled())"
                    >
                      <lk-icon [icon]="OpenAlexIcon" size="xs" class="size-3.5" />
                    </button>
                  </span>
                  <lk-tooltip-content>
                    OpenAlex Literature Search ({{ openAlexEnabled() ? 'On' : 'Off' }})
                  </lk-tooltip-content>
                </lk-tooltip>
              } @else {
                <span class="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                  <lk-icon [icon]="KanbanIcon" size="xs" class="size-3" />
                  <span>Direct to PM</span>
                </span>
              }
            </lk-prompt-input-tools>

            <div class="flex items-center gap-1.5">
              @if (packResult(); as pack) {
                <lk-context
                  [usedTokens]="pack.total_tokens"
                  [maxTokens]="pack.max_tokens || 5600"
                  [usage]="contextUsage()"
                >
                  <button lkContextTrigger type="button"></button>
                  <lk-context-content>
                    <lk-context-content-header />
                    <lk-context-content-body>
                      <lk-context-input-usage />
                    </lk-context-content-body>
                  </lk-context-content>
                </lk-context>
              }

              <button lkPromptInputSubmit></button>
            </div>
          </lk-prompt-input-footer>
        </lk-prompt-input>
      </div>
    </footer>
  `,
})
export class FactoryPmChatComponent {
  readonly messages = input<readonly FactoryMessageRecord[]>([]);
  readonly activeAgent = input<'business_analyst' | 'product_manager' | 'all'>('business_analyst');
  readonly isResponding = input<boolean>(false);
  readonly activeToolStatus = input<string | null>(null);
  readonly isBuildRunning = input<boolean>(false);
  readonly pendingTaskCount = input<number>(0);
  readonly prefillText = input<string>('');
  readonly kbEnabled = input<boolean>(true);
  readonly openAlexEnabled = input<boolean>(true);
  readonly packResult = input<FactoryPackResult | null>(null);
  readonly activeRole = input<FactoryRole | null>(null);
  readonly phase = input<FactoryPhase>('idle');

  readonly activeAgentChange = output<'business_analyst' | 'product_manager'>();
  readonly sendMessage = output<string>();
  readonly openBoard = output<void>();
  readonly openFile = output<string>();
  readonly openPlan = output<void>();
  readonly inspectTrace = output<string | null>();
  readonly runPendingTasks = output<void>();
  readonly stopBuild = output<void>();
  readonly approvePrd = output<FactoryPrdApprovalEvent>();
  readonly requestPrdChanges = output<FactoryMessageRecord>();
  readonly kbEnabledChange = output<boolean>();
  readonly openAlexEnabledChange = output<boolean>();

  protected readonly promptInputRef = viewChild<LkPromptInput>('promptInputRef');

  protected readonly ActivityIcon = LucideActivity;
  protected readonly BotIcon = LucideBot;
  protected readonly CheckIcon = LucideCheck;
  protected readonly ClipboardIcon = LucideClipboardCheck;
  protected readonly CopyIcon = LucideCopy;
  protected readonly CpuIcon = LucideCpu;
  protected readonly DocIcon = LucideFileText;
  protected readonly EditIcon = LucideEdit3;
  protected readonly ExternalLinkIcon = LucideExternalLink;
  protected readonly FileCodeIcon = LucideFileCode2;
  protected readonly KanbanIcon = LucideKanban;
  protected readonly KbIcon = LucideBookOpen;
  protected readonly LayersIcon = LucideLayers;
  protected readonly OpenAlexIcon = LucideGraduationCap;
  protected readonly PlayIcon = LucidePlay;
  protected readonly ShieldIcon = LucideShieldCheck;
  protected readonly SparklesIcon = LucideSparkles;
  protected readonly activeQuickPrompts = computed(() =>
    this.activeAgent() === 'product_manager' ? PM_QUICK_PROMPTS : BA_QUICK_PROMPTS,
  );
  protected readonly visibleMessages = computed(() => {
    const channel = this.activeAgent();
    if (channel === 'all') {
      return this.messages();
    }
    return this.messages().filter((m) => resolveFactoryMessageChannel(m) === channel);
  });
  protected readonly baMessageCount = computed(
    () => this.messages().filter((m) => resolveFactoryMessageChannel(m) === 'business_analyst').length,
  );
  protected readonly pmMessageCount = computed(
    () => this.messages().filter((m) => resolveFactoryMessageChannel(m) === 'product_manager').length,
  );

  protected readonly copiedMessageId = signal<string | null>(null);

  protected readonly composerStatus = computed<ChatSubmitStatus>(() => {
    if (this.isResponding() || this.isBuildRunning()) return 'streaming';
    return 'ready';
  });

  protected readonly contextUsage = computed<LanguageModelUsage | undefined>(() => {
    const pack = this.packResult();
    if (!pack) return undefined;
    return {
      inputTokens: pack.total_tokens,
      outputTokens: 0,
      totalTokens: pack.total_tokens,
    };
  });

  protected readonly liveActivityTitle = computed(() => {
    if (this.isResponding()) {
      return this.activeAgent() === 'product_manager'
        ? 'Project Manager is working'
        : 'Business Analyst is working';
    }
    const role = this.activeRole();
    const p = this.phase();
    if (role) return `${FACTORY_ROLE_LABELS[role]} · ${FACTORY_PHASE_LABELS[p]}`;
    return `Factory Pipeline · ${FACTORY_PHASE_LABELS[p]}`;
  });

  protected readonly liveStepLabel = computed(() => {
    if (this.isResponding()) {
      return this.activeAgent() === 'product_manager'
        ? 'Checking Kanban task status and preparing update…'
        : 'Analyzing requirements and drafting response…';
    }
    const p = this.phase();
    return `Executing ${FACTORY_PHASE_LABELS[p]}…`;
  });

  constructor() {
    effect(() => {
      const prefill = this.prefillText().trim();
      const composer = this.promptInputRef();
      if (prefill && composer) {
        composer.controller.setText(prefill);
      }
    });
  }

  protected applyQuickPrompt(text: string): void {
    const composer = this.promptInputRef();
    if (composer) {
      composer.controller.setText(text);
    }
  }

  protected onPromptSubmit(msg: PromptSubmitMessage): void {
    const text = msg.text.trim();
    if (!text || this.isResponding()) return;
    this.sendMessage.emit(text);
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
    this.applyQuickPrompt('Please revise the PRD: ');
  }

  protected prdApproval(msg: FactoryMessageRecord): ToolApproval {
    const status = msg.meta?.prdStatus;
    if (status === 'approved') return { id: msg.id, approved: true };
    if (status === 'revision_requested') return { id: msg.id, approved: false };
    return { id: msg.id };
  }

  protected prdConfirmationState(msg: FactoryMessageRecord): ToolState {
    const status = msg.meta?.prdStatus;
    if (status === 'approved') return 'approval-responded';
    if (status === 'revision_requested') return 'output-denied';
    return 'approval-requested';
  }

  protected qaTestSummary(qa: FactoryQaReportArtifact): TestResultsSummaryData {
    const checks: boolean[] = [qa.exitCode === 0 || qa.verified];
    if (qa.runtimeCheck) checks.push(qa.runtimeCheck.ok);
    const passed = checks.filter(Boolean).length;
    const failed = checks.length - passed;
    return {
      passed,
      failed,
      skipped: 0,
      total: checks.length,
      duration: qa.runtimeCheck?.durationMs,
    };
  }

  protected copyMessage(msg: FactoryMessageRecord): void {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(msg.content);
    }
    this.copiedMessageId.set(msg.id);
    setTimeout(() => {
      if (this.copiedMessageId() === msg.id) {
        this.copiedMessageId.set(null);
      }
    }, 1500);
  }

  protected roleLabel(role: FactoryRole): string {
    return FACTORY_ROLE_LABELS[role] ?? role;
  }

  protected senderLabel(sender: FactoryMessageSender): string {
    switch (sender) {
      case 'business_analyst':
        return 'Business Analyst';
      case 'product_manager':
        return 'Product Manager';
      case 'architect':
        return 'Architect';
      case 'engineer':
        return 'Developer';
      case 'qa_engineer':
        return 'QA Engineer';
      case 'customer':
        return 'You';
      default:
        return 'Factory System';
    }
  }

  protected senderIcon(sender: FactoryMessageSender) {
    switch (sender) {
      case 'business_analyst':
        return this.DocIcon;
      case 'product_manager':
        return this.KanbanIcon;
      case 'architect':
        return this.LayersIcon;
      case 'engineer':
        return this.CpuIcon;
      case 'qa_engineer':
        return this.ShieldIcon;
      default:
        return this.BotIcon;
    }
  }

  protected senderBadgeClass(sender: FactoryMessageSender): string {
    switch (sender) {
      case 'business_analyst':
        return 'bg-sky-500/15 text-sky-600 dark:text-sky-400';
      case 'product_manager':
        return 'bg-amber-500/15 text-amber-600 dark:text-amber-400';
      case 'architect':
        return 'bg-violet-500/15 text-violet-600 dark:text-violet-400';
      case 'engineer':
        return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400';
      case 'qa_engineer':
        return 'bg-rose-500/15 text-rose-600 dark:text-rose-400';
      default:
        return 'bg-muted text-muted-foreground';
    }
  }

  protected checkpointLabel(msg: FactoryMessageRecord): string {
    const phase = msg.meta?.checkpointPhase;
    if (phase) return `Checkpoint · ${FACTORY_PHASE_LABELS[phase]}`;
    return msg.content || 'Phase Checkpoint';
  }

  protected formatDuration(ms: number): string {
    return formatFactoryDuration(ms);
  }

  protected formatTimestamp(ts: number): string {
    try {
      return new Date(ts).toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  }
}
