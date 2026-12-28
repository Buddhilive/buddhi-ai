import { InjectionToken } from '@angular/core';
import type { AttachmentState } from '../../components/ui/attachment';
import type { ChatSubmitStatus } from '../../components/ui/prompt-input';
import type { EngineKind } from '../../services/ai-engines/ai-engine.types';
import type { EngineModalityCapabilities } from '../../services/model-management.types';
import type {
  ChatThreadMode,
  ResearchCheckpointState,
  ResearchThreadState,
} from '../../services/research/research.models';

export interface ChatModelOption {
  readonly id: string;
  readonly name: string;
  readonly provider: 'google' | 'gemini' | 'anthropic' | 'openai' | 'deepseek' | (string & {});
  readonly group: string;
  readonly summary: string;
  readonly engineKind?: EngineKind;
  readonly shortcut?: string;
  readonly modalityCapabilities?: EngineModalityCapabilities;
}

export interface ChatSourceLink {
  readonly title: string;
  readonly href: string;
  readonly citationIndex?: number;
  readonly citationType?: 'kb' | 'openalex';
  readonly citationKey?: string;
  readonly authors?: string;
  readonly year?: number | null;
  readonly venue?: string | null;
  readonly citedByCount?: number;
  readonly documentId?: string;
  readonly sectionTitle?: string;
  readonly pageNumber?: number;
  readonly snippet?: string;
  readonly score?: number;
}

export interface ChatAttachmentItem {
  readonly id: string;
  readonly filename: string;
  readonly mediaType: string;
  readonly size: number;
  readonly url?: string;
  readonly kind?: 'image' | 'audio';
  readonly state?: AttachmentState;
  readonly durationSeconds?: number;
  readonly errorMessage?: string;
}

export interface ChatThoughtStep {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly status: 'pending' | 'active' | 'complete';
  readonly kind?: 'init' | 'rag' | 'search' | 'reasoning' | 'rerank' | 'plan';
  readonly searchResults?: readonly string[];
  readonly content?: string;
}

export interface ChatResponseBranch {
  readonly id: string;
  readonly reasoning?: string;
  readonly reasoningDuration?: number;
  readonly isReasoningStreaming?: boolean;
  readonly isPending?: boolean;
  readonly steps?: readonly ChatThoughtStep[];
  readonly tokensGenerated?: number;
  readonly durationMs?: number;
  readonly sources: readonly ChatSourceLink[];
  readonly content: string;
  readonly isStreaming?: boolean;
  readonly isResearchReview?: boolean;
  readonly researchCheckpoint?: ResearchCheckpointState;
}

export interface ChatMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly timestamp: string;
  readonly content?: string;
  readonly isError?: boolean;
  readonly attachments?: readonly ChatAttachmentItem[];
  readonly modelId?: string;
  readonly activeBranchIndex?: number;
  readonly branches?: readonly ChatResponseBranch[];
  readonly feedback?: 'up' | 'down' | null;
}

export type ChatTraceStatus = 'running' | 'success' | 'error' | 'aborted' | 'skipped';

export type ChatTraceSpanKind =
  | 'init'
  | 'rag'
  | 'search'
  | 'prompt'
  | 'generation'
  | 'compaction'
  | 'memory_load'
  | 'memory_tool'
  | 'memory_evict'
  | 'heartbeat'
  | 'research_keywords'
  | 'research_rerank'
  | 'research_plan';

export interface ChatTraceSpan {
  readonly id: string;
  readonly parentSpanId?: string;
  readonly kind: ChatTraceSpanKind;
  readonly name: string;
  readonly status: ChatTraceStatus;
  readonly startedAt: string;
  readonly endedAt?: string;
  readonly durationMs?: number;
  readonly input?: unknown;
  readonly output?: unknown;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly error?: string;
}

export interface ChatTrace {
  readonly id: string;
  readonly threadId: string;
  readonly messageId?: string;
  readonly branchId?: string;
  readonly kind: 'turn' | 'compaction' | 'memory_maintenance';
  readonly name: string;
  readonly status: Exclude<ChatTraceStatus, 'skipped'>;
  readonly startedAt: string;
  readonly endedAt?: string;
  readonly durationMs?: number;
  readonly modelId?: string;
  readonly modelName?: string;
  readonly input?: unknown;
  readonly output?: unknown;
  readonly error?: string;
  readonly tokensGenerated?: number;
  readonly spans: readonly ChatTraceSpan[];
}

export type ChatTraceEvent =
  | {
      readonly type: 'span-start';
      readonly span: ChatTraceSpan;
    }
  | {
      readonly type: 'span-update';
      readonly spanId: string;
      readonly patch: Partial<Omit<ChatTraceSpan, 'id' | 'kind' | 'startedAt'>>;
    }
  | {
      readonly type: 'span-end';
      readonly spanId: string;
      readonly status: ChatTraceStatus;
      readonly endedAt: string;
      readonly durationMs: number;
      readonly output?: unknown;
      readonly metadata?: Readonly<Record<string, unknown>>;
      readonly error?: string;
    }
  | {
      readonly type: 'trace-finish';
      readonly status: Exclude<ChatTraceStatus, 'running' | 'skipped'>;
      readonly endedAt: string;
      readonly durationMs: number;
      readonly output?: unknown;
      readonly tokensGenerated?: number;
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly error?: string;
    };

export interface ChatThread {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly modelId: string;
  readonly mode?: ChatThreadMode;
  readonly researchState?: ResearchThreadState;
  readonly messages: readonly ChatMessage[];
  readonly traces?: readonly ChatTrace[];
  readonly compactedSummary?: string;
  readonly compactedUpToMessageId?: string;
}

export interface ChatSuggestionItem {
  readonly label: string;
  readonly prompt: string;
}

export interface ChatWorkspaceStatus {
  readonly status: ChatSubmitStatus;
}

export interface ChatResponseRequest {
  readonly threadId: string;
  readonly messageId: string;
  readonly branchId: string;
  readonly prompt: string;
  readonly model: ChatModelOption;
  readonly mode?: ChatThreadMode;
  readonly researchState?: ResearchThreadState;
  readonly researchResumeCheckpoint?: boolean;
  readonly reasoningEnabled: boolean;
  readonly ragEnabled?: boolean;
  readonly webSearch?: boolean;
  readonly history?: readonly ChatMessage[];
  readonly compactedSummary?: string;
  readonly compactedUpToMessageId?: string;
  readonly attachments?: readonly ChatAttachmentItem[];
  readonly attachmentNames: readonly string[];
  readonly variantIndex: number;
}

export interface ChatResponseCallbacks {
  readonly onStatusChange: (status: ChatSubmitStatus) => void;
  readonly onPatchBranch: (updater: (branch: ChatResponseBranch) => ChatResponseBranch) => void;
  readonly onComplete: () => void;
  readonly onError?: (userMessage: string, detail?: unknown) => void;
  readonly onTraceEvent?: (event: ChatTraceEvent) => void;
  readonly onUpdateResearchState?: (state: ResearchThreadState) => void;
}

/**
 * Abstraction for generating assistant responses so real on-device or API AI
 * providers can replace the default mock provider without changing UI components.
 */
export interface ChatResponseProvider {
  streamResponse(request: ChatResponseRequest, callbacks: ChatResponseCallbacks): () => void;
}

export const CHAT_RESPONSE_PROVIDER = new InjectionToken<ChatResponseProvider>(
  'CHAT_RESPONSE_PROVIDER',
);
