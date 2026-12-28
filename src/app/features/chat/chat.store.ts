import { isPlatformBrowser } from '@angular/common';
import { computed, DestroyRef, effect, inject, Injectable, OnDestroy, PLATFORM_ID, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import type { ConversationMessageExport } from '../../components/ui/conversation';
import type {
  ChatSubmitStatus,
  PromptAttachmentFile,
} from '../../components/ui/prompt-input';
import { ModelEngineCoordinatorService } from '../../services/ai-engines/model-engine-coordinator.service';
import { getDefaultThinkingForModel } from '../../services/ai-persona';
import { ChatDbService } from '../../services/chat-db.service';
import { SettingsService } from '../../services/settings.service';
import { UsageAnalyticsService } from '../../services/usage-analytics.service';
import type { ChatThreadSummary } from '../../services/chat-db.types';
import {
  DEFAULT_RESEARCH_OPTIONS,
  type ChatThreadMode,
  type ResearchExecutionMode,
  type ResearchOptions,
  type ResearchThreadState,
} from '../../services/research/research.models';
import { ModelManagementService } from '../../services/model-management.service';
import { KnowledgeBaseService } from '../../services/rag/knowledge-base.service';
import { MemoryService } from '../../services/memory/memory.service';
import { Mem0ConsolidatorService } from '../../services/memory/mem0-consolidator.service';
import type {
  ManagedModelView,
  SummarizerApiLike,
  SummarizerSessionLike,
} from '../../services/model-management.types';
import { ChatCompactionService, type EffectiveContextUsage } from './chat-compaction.service';
import { ChatMockProvider } from './chat-mock.provider';
import { applyTraceEvent, sanitizeAttachmentsForTrace } from './chat-trace.utils';
import { CHAT_MODELS, CHAT_SUGGESTIONS } from './chat.data';
import {
  CHAT_RESPONSE_PROVIDER,
  type ChatAttachmentItem,
  type ChatMessage,
  type ChatModelOption,
  type ChatResponseBranch,
  type ChatThread,
  type ChatTrace,
  type ChatTraceEvent,
} from './chat.models';

function isChatCapableModel(model: ManagedModelView): boolean {
  if (model.status !== 'available') return false;
  if (model.sourceType === 'built-in') {
    return model.apiKind === 'language-model';
  }
  return model.sourceType === 'cache-api' && model.capabilities.includes('Chat');
}

function toChatModelOption(model: ManagedModelView): ChatModelOption {
  const isBuiltIn = model.sourceType === 'built-in';
  return {
    id: model.id,
    name: model.name,
    provider: isBuiltIn ? 'gemini' : 'google',
    group: isBuiltIn ? 'Built-in AI' : 'Web LLM',
    summary: isBuiltIn
      ? 'Chrome Built-in AI · On-device'
      : 'LiteRT-LM · Local WebGPU',
    engineKind: isBuiltIn ? 'built-in-ai' : 'litert-lm',
    modalityCapabilities: model.modalityCapabilities,
  };
}

let nextUid = 1000;
function uid(prefix: string): string {
  nextUid += 1;
  return `${prefix}-${Date.now()}-${nextUid}`;
}

function formatTime(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const MAX_TITLE_LENGTH = 50;

export function truncateChatTitle(prompt: string, maxLength = MAX_TITLE_LENGTH): string {
  const normalized = prompt.replace(/\s+/g, ' ').trim();
  if (!normalized) return 'New Chat';
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function summaryToThreadStub(summary: ChatThreadSummary): ChatThread {
  return {
    id: summary.id,
    title: summary.title,
    updatedAt: summary.updatedAt,
    modelId: summary.modelId,
    mode: summary.mode,
    messages: [],
  };
}

function getGlobalSummarizerApi(): SummarizerApiLike | null {
  const g = globalThis as Record<string, unknown>;
  const direct = g['Summarizer'] as SummarizerApiLike | undefined;
  if (direct && typeof direct.availability === 'function' && typeof direct.create === 'function') {
    return direct;
  }
  const aiNs = g['ai'] as { summarizer?: SummarizerApiLike } | undefined;
  const legacy = aiNs?.summarizer;
  if (legacy && typeof legacy.availability === 'function' && typeof legacy.create === 'function') {
    return legacy;
  }
  return null;
}

@Injectable({ providedIn: 'root' })
export class ChatStore implements OnDestroy {
  private readonly responseProvider =
    inject(CHAT_RESPONSE_PROVIDER, { optional: true }) ?? inject(ChatMockProvider);
  private readonly modelManagement = inject(ModelManagementService);
  private readonly knowledgeBase = inject(KnowledgeBaseService);
  private readonly engineCoordinator = inject(ModelEngineCoordinatorService);
  private readonly compaction = inject(ChatCompactionService);
  private readonly memory = inject(MemoryService);
  private readonly mem0Consolidator = inject(Mem0ConsolidatorService);
  private readonly chatDb = inject(ChatDbService);
  private readonly settings = inject(SettingsService);
  private readonly usageAnalytics = inject(UsageAnalyticsService);
  private readonly router = inject(Router);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);

  readonly isSwitchingEngine = this.engineCoordinator.isSwitching;
  readonly switchingEngineMessage = this.engineCoordinator.switchingMessage;
  readonly isCompacting = signal<boolean>(false);
  readonly compactionMessage = signal<string | null>(null);

  readonly models = computed<readonly ChatModelOption[]>(() => {
    const active = this.modelManagement.models().filter(isChatCapableModel);
    const builtIn = active.filter((m) => m.sourceType === 'built-in').map(toChatModelOption);
    const webLlm = active.filter((m) => m.sourceType === 'cache-api').map(toChatModelOption);
    return [...builtIn, ...webLlm];
  });
  readonly hasActiveChatModels = computed<boolean>(() => this.models().length > 0);
  readonly suggestions = CHAT_SUGGESTIONS;

  readonly threads = signal<readonly ChatThread[]>([]);
  readonly totalThreadCount = signal<number>(0);
  readonly hasMoreThreads = computed<boolean>(() => this.totalThreadCount() > 12);
  readonly isHistoryLoaded = signal<boolean>(false);
  readonly activeThreadId = signal<string | null>(null);
  readonly selectedModelId = signal<string>('');
  readonly reasoningEnabled = signal<boolean>(true);
  readonly ragEnabled = signal<boolean>(true);
  readonly searchEnabled = signal<boolean>(true);
  readonly draftMode = signal<ChatThreadMode>('chat');
  readonly researchExecutionMode = signal<ResearchExecutionMode>('auto');
  readonly researchOptions = signal<ResearchOptions>({ ...DEFAULT_RESEARCH_OPTIONS });
  readonly hasKnowledgeDocs = computed<boolean>(() => this.knowledgeBase.readyDocumentCount() > 0);
  readonly chatStatus = signal<ChatSubmitStatus>('ready');
  readonly copiedMessageId = signal<string | null>(null);

  private readonly loadedThreadIds = new Set<string>();
  private cancelStreamFn: (() => void) | null = null;
  private compactionAbortController: AbortController | null = null;
  private pendingSelectThread: { id: string; promise: Promise<boolean> } | null = null;
  private copyTimer: ReturnType<typeof setTimeout> | null = null;
  private reasoningOverriddenInSession = false;
  private lastAppliedSettingsVersion = -1;

  constructor() {
    effect(() => {
      const modelId = this.activeModel()?.id ?? '';
      const overrides = this.settings.engineOverrides();
      const version = this.settings.aiSettingsVersion();
      if (this.lastAppliedSettingsVersion !== version) {
        this.lastAppliedSettingsVersion = version;
        this.reasoningOverriddenInSession = false;
      }
      if (!this.reasoningOverriddenInSession) {
        this.reasoningEnabled.set(getDefaultThinkingForModel(modelId, overrides));
      }
    });

    this.engineCoordinator.errors$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((err) => {
        if (this.chatStatus() === 'ready') {
          this.appendEngineError(err.userMessage, err.modelId ?? undefined);
        }
      });

    void this.hydrateRecentChats();
  }

  readonly activeThread = computed<ChatThread>(() => {
    const currentId = this.activeThreadId();
    if (currentId !== null) {
      const found = this.threads().find((t) => t.id === currentId);
      if (found) return found;
    }
    return {
      id: 'draft',
      title: this.draftMode() === 'research' ? 'New Research' : 'New Chat',
      updatedAt: 'Just now',
      modelId: this.selectedModelId(),
      mode: this.draftMode(),
      messages: [],
    };
  });

  readonly activeMode = computed<ChatThreadMode>(() => this.activeThread().mode ?? this.draftMode());
  readonly isResearchMode = computed<boolean>(() => this.activeMode() === 'research');
  readonly modelSupportsReasoning = computed<boolean>(
    () => this.activeModel()?.engineKind !== 'built-in-ai',
  );
  readonly effectiveReasoningEnabled = computed<boolean>(() =>
    this.isResearchMode() ? this.modelSupportsReasoning() : this.reasoningEnabled(),
  );
  readonly effectiveRagEnabled = computed<boolean>(() =>
    this.isResearchMode() ? this.hasKnowledgeDocs() : this.ragEnabled(),
  );
  readonly effectiveSearchEnabled = computed<boolean>(() =>
    this.isResearchMode() ? true : this.searchEnabled(),
  );

  readonly contextUsage = computed<EffectiveContextUsage>(() =>
    this.compaction.computeEffectiveContextTokens(this.activeThread()),
  );

  readonly activeModel = computed<ChatModelOption | null>(() => {
    const available = this.models();
    if (available.length === 0) return null;
    const selected = available.find((m) => m.id === this.selectedModelId());
    if (selected) return selected;
    const builtIn = available.find((m) => m.engineKind === 'built-in-ai');
    return builtIn ?? available[0];
  });

  readonly exportableMessages = computed<readonly ConversationMessageExport[]>(() =>
    this.activeThread().messages.map((msg) => {
      if (msg.role === 'user') {
        return {
          role: 'User',
          content: msg.content ?? '',
          timestamp: msg.timestamp,
        };
      }
      const branches = msg.branches ?? [];
      const activeIdx = msg.activeBranchIndex ?? 0;
      const activeBranch = branches[activeIdx] ?? branches[0];
      return {
        role: `Assistant (${this.modelNameFor(msg.modelId)})`,
        content: activeBranch?.content ?? '',
        timestamp: msg.timestamp,
      };
    }),
  );

  ngOnDestroy(): void {
    this.cancelActiveStream();
    this.cancelActiveCompaction();
    if (this.copyTimer !== null) {
      clearTimeout(this.copyTimer);
    }
  }

  async hydrateRecentChats(): Promise<void> {
    try {
      const recent = await this.chatDb.getRecentChats(12);
      this.totalThreadCount.set(recent.totalCount);

      const existingById = new Map(this.threads().map((t) => [t.id, t]));
      const merged = recent.items.map((summary) => {
        const cached = existingById.get(summary.id);
        if (cached && this.loadedThreadIds.has(summary.id)) {
          return { ...cached, title: summary.title, updatedAt: summary.updatedAt };
        }
        return summaryToThreadStub(summary);
      });

      const activeId = this.activeThreadId();
      if (activeId && !merged.some((t) => t.id === activeId)) {
        const activeCached = existingById.get(activeId);
        if (activeCached) {
          merged.unshift(activeCached);
        }
      }

      this.threads.set(merged);
    } finally {
      this.isHistoryLoaded.set(true);
    }
  }

  async resetAfterRestore(): Promise<void> {
    this.loadedThreadIds.clear();
    this.threads.set([]);
    await this.hydrateRecentChats();
  }

  hasThread(threadId: string): boolean {
    return this.threads().some((t) => t.id === threadId);
  }

  modelNameFor(modelId?: string): string {
    return (
      this.models().find((m) => m.id === modelId)?.name ??
      CHAT_MODELS.find((m) => m.id === modelId)?.name ??
      this.activeModel()?.name ??
      'Local AI'
    );
  }

  selectModel(modelId: string): void {
    this.reasoningOverriddenInSession = false;
    this.selectedModelId.set(modelId);
    this.reasoningEnabled.set(
      getDefaultThinkingForModel(modelId, this.settings.engineOverrides()),
    );
    const currentId = this.activeThreadId();
    if (!currentId) {
      void this.engineCoordinator.switchModel(modelId);
      return;
    }
    this.threads.update((list) =>
      list.map((t) => (t.id === currentId ? { ...t, modelId } : t)),
    );
    this.persistThread(currentId);
    void this.engineCoordinator.switchModel(modelId);
  }

  toggleRag(): void {
    if (this.isResearchMode()) return;
    this.ragEnabled.update((v) => !v);
  }

  toggleSearch(): void {
    if (this.isResearchMode()) return;
    this.searchEnabled.update((v) => !v);
  }

  setDraftMode(mode: ChatThreadMode): void {
    if (this.activeThread().messages.length > 0) return;
    this.draftMode.set(mode);
  }

  setResearchExecutionMode(mode: ResearchExecutionMode): void {
    this.researchExecutionMode.set(mode);
  }

  updateResearchOptions(patch: Partial<ResearchOptions>): void {
    this.researchOptions.update((prev) => ({ ...prev, ...patch }));
  }

  toggleReasoning(): void {
    if (this.isResearchMode()) return;
    this.reasoningOverriddenInSession = true;
    this.reasoningEnabled.update((prev) => !prev);
  }

  async selectThread(threadId: string): Promise<boolean> {
    if (this.pendingSelectThread?.id === threadId) {
      return this.pendingSelectThread.promise;
    }
    if (threadId === this.activeThreadId() && this.loadedThreadIds.has(threadId)) {
      const existing = this.threads().find((t) => t.id === threadId);
      if (existing && this.compaction.needsCompaction(existing)) {
        const resolvedId = this.activeModel()?.id ?? existing.modelId ?? null;
        await this.runAutoCompaction(threadId, resolvedId);
      }
      return true;
    }

    const run = this.executeSelectThread(threadId).finally(() => {
      if (this.pendingSelectThread?.id === threadId) {
        this.pendingSelectThread = null;
      }
    });
    this.pendingSelectThread = { id: threadId, promise: run };
    return run;
  }

  private async executeSelectThread(threadId: string): Promise<boolean> {
    let target: ChatThread | undefined = this.threads().find((t) => t.id === threadId);
    if (!target || !this.loadedThreadIds.has(threadId)) {
      const loaded = await this.chatDb.getChatById(threadId);
      if (!loaded) return false;
      target = loaded;
      this.loadedThreadIds.add(threadId);
      this.threads.update((list) => {
        const exists = list.some((t) => t.id === threadId);
        return exists ? list.map((t) => (t.id === threadId ? loaded : t)) : [loaded, ...list];
      });
    }

    this.cancelActiveStream();
    this.cancelActiveCompaction();
    this.chatStatus.set('ready');
    this.activeThreadId.set(threadId);
    if (target.modelId) {
      this.selectedModelId.set(target.modelId);
    }
    const resolvedId = this.activeModel()?.id;
    const needs = this.compaction.needsCompaction(target);
    if (needs) {
      await this.runAutoCompaction(threadId, resolvedId ?? target.modelId ?? null);
    }
    if (resolvedId) {
      void this.engineCoordinator.switchModel(resolvedId);
    }
    return true;
  }

  createNewChat(): void {
    this.cancelActiveStream();
    this.chatStatus.set('ready');
    this.activeThreadId.set(null);
    this.draftMode.set('chat');
    this.reasoningOverriddenInSession = false;
    this.reasoningEnabled.set(
      getDefaultThinkingForModel(this.activeModel()?.id ?? '', this.settings.engineOverrides()),
    );
  }

  appendEngineError(message: string, modelId?: string): void {
    const errorMsg: ChatMessage = {
      id: uid('err'),
      role: 'assistant',
      timestamp: formatTime(),
      content: message,
      isError: true,
      modelId: modelId ?? this.activeModel()?.id,
    };
    const targetThreadId = this.activeThreadId();
    if (!targetThreadId) return;
    this.threads.update((list) =>
      list.map((t) =>
        t.id === targetThreadId
          ? { ...t, updatedAt: 'Just now', messages: [...t.messages, errorMsg] }
          : t,
      ),
    );
    this.persistThread(targetThreadId);
  }

  async renameThread(threadId: string, newTitle: string): Promise<void> {
    const trimmed = newTitle.trim();
    if (!trimmed) return;

    this.threads.update((list) =>
      list.map((t) => (t.id === threadId ? { ...t, title: trimmed, updatedAt: 'Just now' } : t)),
    );
    await this.chatDb.renameChat(threadId, trimmed);
    await this.hydrateRecentChats();
  }

  async deleteThread(threadId: string): Promise<boolean> {
    const wasActive = this.activeThreadId() === threadId;
    if (wasActive) {
      this.cancelActiveStream();
      this.chatStatus.set('ready');
      this.activeThreadId.set(null);
    }

    this.loadedThreadIds.delete(threadId);
    this.threads.update((list) => list.filter((t) => t.id !== threadId));
    await this.chatDb.deleteChat(threadId);
    await this.hydrateRecentChats();
    return wasActive;
  }

  clearActiveThread(): void {
    this.cancelActiveStream();
    this.chatStatus.set('ready');
    const targetId = this.activeThreadId();
    if (!targetId) return;
    this.threads.update((list) =>
      list.map((t) =>
        t.id === targetId
          ? { ...t, title: 'New Chat', updatedAt: 'Just now', messages: [] }
          : t,
      ),
    );
    this.persistThread(targetId);
  }

  async sendMessage(text: string, files: readonly PromptAttachmentFile[]): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed && files.length === 0) return;
    if (this.isCompacting()) return;

    const model = this.activeModel();
    if (!model) {
      console.error('[ChatStore] Cannot send message: no active AI model available.');
      this.appendEngineError(
        'No active AI model is available. Please enable or download a model in Models.',
      );
      return;
    }

    this.cancelActiveStream();

    const attachments: readonly ChatAttachmentItem[] = files.map((file) => ({
      id: file.id,
      filename: file.filename,
      mediaType: file.mediaType,
      size: file.size,
      url: file.url,
      kind: file.kind ?? (file.mediaType.startsWith('audio/') ? 'audio' : 'image'),
      state: file.state ?? 'done',
      ...(file.durationSeconds !== undefined ? { durationSeconds: file.durationSeconds } : {}),
    }));

    const promptText = trimmed || `Analyze ${files.length} attached file(s)`;
    const currentId = this.activeThreadId();
    const isDraft = currentId === null;

    if (!isDraft && this.compaction.needsCompaction(this.activeThread(), promptText)) {
      await this.runAutoCompaction(currentId, model.id);
      if (this.compaction.needsCompaction(this.activeThread(), promptText)) {
        this.appendEngineError(
          'Unable to compact conversation history to fit the context window. Please switch models or start a new chat.',
          model.id,
        );
        return;
      }
    }

    const userMessage: ChatMessage = {
      id: uid('msg'),
      role: 'user',
      timestamp: formatTime(),
      content: promptText,
      attachments,
    };

    const assistantMsgId = uid('msg');
    const branchId = uid('branch');
    const currentThread = this.activeThread();
    const priorHistory = currentThread.messages;
    const compactedSummary = currentThread.compactedSummary;
    const compactedUpToMessageId = currentThread.compactedUpToMessageId;

    const assistantMessage: ChatMessage = {
      id: assistantMsgId,
      role: 'assistant',
      timestamp: formatTime(),
      modelId: model.id,
      activeBranchIndex: 0,
      feedback: null,
      branches: [
        {
          id: branchId,
          reasoning: '',
          isReasoningStreaming: false,
          isPending: true,
          steps: [],
          sources: [],
          content: '',
          isStreaming: false,
        },
      ],
    };

    const targetThreadId = isDraft ? this.chatDb.createChatId() : currentId;
    const threadMode: ChatThreadMode = isDraft
      ? this.draftMode()
      : (currentThread.mode ?? 'chat');
    const initialResearchState: ResearchThreadState | undefined =
      isDraft && threadMode === 'research'
        ? {
            executionMode: this.researchExecutionMode(),
            options: { ...this.researchOptions() },
            originalQuery: promptText,
            extractedQueries: [],
            paperPool: [],
            checkpoint: null,
            hasGeneratedReview: false,
          }
        : currentThread.researchState;

    if (isDraft) {
      const newThread: ChatThread = {
        id: targetThreadId,
        title: truncateChatTitle(promptText),
        updatedAt: 'Just now',
        modelId: model.id,
        mode: threadMode,
        ...(initialResearchState ? { researchState: initialResearchState } : {}),
        messages: [userMessage, assistantMessage],
      };
      this.loadedThreadIds.add(targetThreadId);
      this.threads.update((list) => [newThread, ...list]);
      this.totalThreadCount.update((c) => c + 1);
      this.activeThreadId.set(targetThreadId);
      void this.chatDb.upsertChat(newThread);
      void this.router.navigate(['/app/chat', targetThreadId], { replaceUrl: true });
      if (promptText.length > MAX_TITLE_LENGTH) {
        void this.trySummarizeTitle(targetThreadId, promptText);
      }
    } else {
      this.threads.update((list) =>
        list.map((t) => {
          if (t.id !== targetThreadId) return t;
          const isFirstMessage = t.messages.length === 0;
          const derivedTitle = isFirstMessage ? truncateChatTitle(promptText) : t.title;
          return {
            ...t,
            title: derivedTitle,
            updatedAt: 'Just now',
            modelId: model.id,
            messages: [...t.messages, userMessage, assistantMessage],
          };
        }),
      );
      this.persistThread(targetThreadId);
    }

    this.startStream(
      targetThreadId,
      assistantMsgId,
      branchId,
      promptText,
      model,
      attachments,
      priorHistory,
      0,
      compactedSummary,
      compactedUpToMessageId,
      false,
    );
  }

  confirmResearchCheckpoint(
    checkpointMsgId: string,
    checkpointBranchId: string,
    selectedPaperIds: readonly string[],
    editedOutline: string,
  ): void {
    const thread = this.activeThread();
    if (!thread.id || thread.id === 'draft' || !thread.researchState?.checkpoint) return;

    const model = this.activeModel();
    if (!model) {
      this.appendEngineError(
        'No active AI model is available. Please enable or download a model in Models.',
      );
      return;
    }

    this.cancelActiveStream();

    const selectedSet = new Set(selectedPaperIds);
    const updatedPool = thread.researchState.paperPool.map((p) => ({
      ...p,
      selected: selectedSet.has(p.id),
    }));
    const confirmedCheckpoint = {
      ...thread.researchState.checkpoint,
      status: 'confirmed' as const,
      candidates: updatedPool,
      outlineMarkdown: editedOutline.trim() || thread.researchState.checkpoint.outlineMarkdown,
    };
    const updatedState: ResearchThreadState = {
      ...thread.researchState,
      paperPool: updatedPool,
      outlineMarkdown: confirmedCheckpoint.outlineMarkdown,
      checkpoint: confirmedCheckpoint,
    };

    const assistantMsgId = uid('msg');
    const branchId = uid('branch');
    const reviewMessage: ChatMessage = {
      id: assistantMsgId,
      role: 'assistant',
      timestamp: formatTime(),
      modelId: model.id,
      activeBranchIndex: 0,
      feedback: null,
      branches: [
        {
          id: branchId,
          reasoning: '',
          isReasoningStreaming: false,
          isPending: true,
          steps: [],
          sources: [],
          content: '',
          isStreaming: false,
          isResearchReview: true,
        },
      ],
    };

    const priorHistory = thread.messages;

    this.threads.update((list) =>
      list.map((t) => {
        if (t.id !== thread.id) return t;
        return {
          ...t,
          updatedAt: 'Just now',
          researchState: updatedState,
          messages: [
            ...t.messages.map((m) =>
              m.id !== checkpointMsgId
                ? m
                : {
                    ...m,
                    branches: m.branches?.map((b) =>
                      b.id !== checkpointBranchId
                        ? b
                        : { ...b, researchCheckpoint: confirmedCheckpoint },
                    ),
                  },
            ),
            reviewMessage,
          ],
        };
      }),
    );
    this.persistThread(thread.id);

    this.startStream(
      thread.id,
      assistantMsgId,
      branchId,
      thread.researchState.originalQuery,
      model,
      [],
      priorHistory,
      0,
      thread.compactedSummary,
      thread.compactedUpToMessageId,
      true,
    );
  }

  regenerateResponse(assistantMsgId: string): void {
    const thread = this.activeThread();
    const msgIdx = thread.messages.findIndex((m) => m.id === assistantMsgId);
    if (msgIdx < 0) return;

    const assistantMsg = thread.messages[msgIdx];
    if (assistantMsg.role !== 'assistant') return;

    const model = this.activeModel();
    if (!model) {
      console.error('[ChatStore] Cannot regenerate response: no active AI model available.');
      this.appendEngineError(
        'No active AI model is available. Please enable or download a model in Models.',
      );
      return;
    }

    let promptText = 'Continue conversation';
    let attachments: readonly ChatAttachmentItem[] = [];
    let historyEndIdx = msgIdx;

    for (let i = msgIdx - 1; i >= 0; i -= 1) {
      const candidate = thread.messages[i];
      if (candidate.role === 'user') {
        promptText = candidate.content ?? promptText;
        attachments = candidate.attachments ?? [];
        historyEndIdx = i;
        break;
      }
    }

    const priorHistory = thread.messages.slice(0, historyEndIdx);

    this.cancelActiveStream();

    const newBranchId = uid('branch');
    const isErrorRetry = Boolean(assistantMsg.isError);
    const existingBranches = isErrorRetry ? [] : (assistantMsg.branches ?? []);
    const nextVariantIdx = existingBranches.length;

    this.threads.update((list) =>
      list.map((t) => {
        if (t.id !== thread.id) return t;
        return {
          ...t,
          messages: t.messages.map((m) => {
            if (m.id !== assistantMsgId) return m;
            const nextBranches: readonly ChatResponseBranch[] = [
              ...existingBranches,
              {
                id: newBranchId,
                reasoning: '',
                isReasoningStreaming: false,
                isPending: true,
                steps: [],
                sources: [],
                content: '',
                isStreaming: false,
              },
            ];
            return {
              ...m,
              isError: false,
              content: undefined,
              modelId: model.id,
              activeBranchIndex: nextBranches.length - 1,
              branches: nextBranches,
            };
          }),
        };
      }),
    );

    this.startStream(
      thread.id,
      assistantMsgId,
      newBranchId,
      promptText,
      model,
      attachments,
      priorHistory,
      nextVariantIdx,
      thread.compactedSummary,
      thread.compactedUpToMessageId,
    );
  }

  setMessageBranch(messageId: string, branchIndex: number): void {
    const threadId = this.activeThreadId();
    if (!threadId) return;
    this.threads.update((list) =>
      list.map((t) => {
        if (t.id !== threadId) return t;
        return {
          ...t,
          messages: t.messages.map((m) =>
            m.id === messageId ? { ...m, activeBranchIndex: branchIndex } : m,
          ),
        };
      }),
    );
    this.persistThread(threadId);
  }

  setFeedback(messageId: string, vote: 'up' | 'down'): void {
    const threadId = this.activeThreadId();
    if (!threadId) return;
    this.threads.update((list) =>
      list.map((t) => {
        if (t.id !== threadId) return t;
        return {
          ...t,
          messages: t.messages.map((m) => {
            if (m.id !== messageId) return m;
            return { ...m, feedback: m.feedback === vote ? null : vote };
          }),
        };
      }),
    );
    this.persistThread(threadId);
  }

  copyBranchContent(messageId: string, content: string): void {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(content);
    }
    this.copiedMessageId.set(messageId);
    if (this.copyTimer !== null) {
      clearTimeout(this.copyTimer);
    }
    this.copyTimer = setTimeout(() => {
      this.copiedMessageId.set(null);
      this.copyTimer = null;
    }, 1600);
  }

  stopStreaming(): void {
    this.cancelActiveStream();
    this.chatStatus.set('ready');
    const threadId = this.activeThreadId();
    const abortedAt = new Date().toISOString();
    this.threads.update((list) =>
      list.map((t) => ({
        ...t,
        traces: t.traces?.map((trace) =>
          trace.status === 'running'
            ? applyTraceEvent(trace, {
                type: 'trace-finish',
                status: 'aborted',
                endedAt: abortedAt,
                durationMs: Math.max(1, Date.now() - Date.parse(trace.startedAt)),
              })
            : trace,
        ),
        messages: t.messages.map((m) =>
          m.role === 'assistant'
            ? {
                ...m,
                branches: m.branches?.map((b) =>
                  b.isStreaming || b.isReasoningStreaming || b.isPending
                    ? {
                        ...b,
                        isPending: false,
                        isReasoningStreaming: false,
                        isStreaming: false,
                        steps: b.steps?.map((step) =>
                          step.status === 'active' ? { ...step, status: 'complete' as const } : step,
                        ),
                        content: b.content || '_Generation stopped._',
                      }
                    : b,
                ),
              }
            : m,
        ),
      })),
    );
    if (threadId) {
      this.persistThread(threadId);
    }
  }

  private startStream(
    threadId: string,
    messageId: string,
    branchId: string,
    prompt: string,
    model: ChatModelOption,
    attachments: readonly ChatAttachmentItem[],
    history: readonly ChatMessage[],
    variantIndex: number,
    compactedSummary?: string,
    compactedUpToMessageId?: string,
    researchResumeCheckpoint = false,
  ): void {
    const traceId = uid('trace');
    const thread = this.threads().find((t) => t.id === threadId);
    const threadMode: ChatThreadMode = thread?.mode ?? 'chat';
    const isResearch = threadMode === 'research';
    const ragActive = isResearch
      ? this.hasKnowledgeDocs()
      : this.ragEnabled() && this.hasKnowledgeDocs();
    const searchActive = isResearch ? true : this.searchEnabled();
    const reasoningActive = isResearch
      ? model.engineKind !== 'built-in-ai'
      : this.reasoningEnabled();
    const initialTrace: ChatTrace = {
      id: traceId,
      threadId,
      messageId,
      branchId,
      kind: 'turn',
      name: variantIndex > 0 ? `Regenerate: ${truncateChatTitle(prompt, 40)}` : truncateChatTitle(prompt, 48),
      status: 'running',
      startedAt: new Date().toISOString(),
      modelId: model.id,
      modelName: model.name,
      input: {
        prompt,
        mode: threadMode,
        attachments: sanitizeAttachmentsForTrace(attachments),
        ragEnabled: ragActive,
        webSearch: searchActive,
        reasoningEnabled: reasoningActive,
        variantIndex,
      },
      spans: [],
    };
    this.appendTraceToThread(threadId, initialTrace);

    this.cancelStreamFn = this.responseProvider.streamResponse(
      {
        threadId,
        messageId,
        branchId,
        prompt,
        model,
        mode: threadMode,
        researchState: thread?.researchState,
        researchResumeCheckpoint,
        reasoningEnabled: reasoningActive,
        ragEnabled: ragActive,
        webSearch: searchActive,
        history,
        compactedSummary,
        compactedUpToMessageId,
        attachments,
        attachmentNames: attachments.map((a) => a.filename),
        variantIndex,
      },
      {
        onStatusChange: (status) => this.chatStatus.set(status),
        onPatchBranch: (updater) => this.patchBranch(threadId, messageId, branchId, updater),
        onTraceEvent: (event) => this.applyTraceEventToThread(threadId, traceId, event),
        onUpdateResearchState: (nextState) => {
          this.threads.update((list) =>
            list.map((t) => (t.id === threadId ? { ...t, researchState: nextState } : t)),
          );
          this.persistThread(threadId);
        },
        onComplete: () => {
          this.cancelStreamFn = null;
          this.finalizeOpenTrace(threadId, traceId, 'success');
          this.persistThread(threadId);
          const completedThread = this.threads().find((t) => t.id === threadId);
          if (completedThread && this.compaction.needsCompaction(completedThread)) {
            void this.runAutoCompaction(threadId, model.id);
          }
        },
        onError: (userMessage, detail) => {
          console.error('[ChatStore] Inference error', {
            threadId,
            messageId,
            modelId: model.id,
            engineKind: model.engineKind,
            detail,
          });
          this.cancelStreamFn = null;
          this.chatStatus.set('ready');
          this.finalizeOpenTrace(threadId, traceId, 'error', userMessage);
          this.markMessageAsError(threadId, messageId, userMessage);
        },
      },
    );
  }

  private markMessageAsError(threadId: string, messageId: string, userMessage: string): void {
    this.threads.update((list) =>
      list.map((t) => {
        if (t.id !== threadId) return t;
        return {
          ...t,
          updatedAt: 'Just now',
          messages: t.messages.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  isError: true,
                  content: userMessage,
                  branches: undefined,
                }
              : m,
          ),
        };
      }),
    );
    this.persistThread(threadId);
  }

  private patchBranch(
    threadId: string,
    messageId: string,
    branchId: string,
    updater: (branch: ChatResponseBranch) => ChatResponseBranch,
  ): void {
    this.threads.update((list) =>
      list.map((t) => {
        if (t.id !== threadId) return t;
        return {
          ...t,
          messages: t.messages.map((m) => {
            if (m.id !== messageId) return m;
            return {
              ...m,
              branches: m.branches?.map((b) => (b.id === branchId ? updater(b) : b)),
            };
          }),
        };
      }),
    );
  }

  private appendTraceToThread(threadId: string, trace: ChatTrace): void {
    this.threads.update((list) =>
      list.map((t) =>
        t.id === threadId ? { ...t, traces: [...(t.traces ?? []), trace] } : t,
      ),
    );
  }

  private applyTraceEventToThread(threadId: string, traceId: string, event: ChatTraceEvent): void {
    let finishedTrace: ChatTrace | null = null;
    this.threads.update((list) =>
      list.map((t) => {
        if (t.id !== threadId) return t;
        return {
          ...t,
          traces: (t.traces ?? []).map((trace) => {
            if (trace.id !== traceId) return trace;
            const updated = applyTraceEvent(trace, event);
            if (event.type === 'trace-finish') {
              finishedTrace = updated;
            }
            return updated;
          }),
        };
      }),
    );

    if (event.type === 'trace-finish' && finishedTrace) {
      const tr: ChatTrace = finishedTrace;
      const modelId = tr.modelId ?? 'unknown';
      const matchedModel = this.models().find((m) => m.id === modelId);
      const inputTokens = Math.max(0, event.inputTokens ?? 0);
      const outputTokens = Math.max(0, event.outputTokens ?? event.tokensGenerated ?? tr.tokensGenerated ?? 0);
      const parsedMs = Date.parse(event.endedAt);
      void this.usageAnalytics.recordEvent({
        id: uid('usage'),
        timestamp: event.endedAt,
        timestampMs: Number.isFinite(parsedMs) ? parsedMs : Date.now(),
        modelId,
        modelName: tr.modelName ?? matchedModel?.name ?? modelId,
        engineKind: matchedModel?.engineKind ?? 'unknown',
        operation: tr.kind,
        status: event.status,
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        durationMs: Math.max(0, event.durationMs),
        ...(event.error ? { errorMessage: event.error } : {}),
        threadId,
        traceId: tr.id,
      });
    }
  }

  private finalizeOpenTrace(
    threadId: string,
    traceId: string,
    status: 'success' | 'error' | 'aborted',
    error?: string,
  ): void {
    const thread = this.threads().find((t) => t.id === threadId);
    const trace = thread?.traces?.find((tr) => tr.id === traceId);
    if (!trace || trace.status !== 'running') return;
    const endedAt = new Date().toISOString();
    const durationMs = Math.max(1, Date.now() - Date.parse(trace.startedAt));
    this.applyTraceEventToThread(threadId, traceId, {
      type: 'trace-finish',
      status,
      endedAt,
      durationMs,
      ...(error ? { error } : {}),
    });
  }

  private persistThread(threadId: string): void {
    const thread = this.threads().find((t) => t.id === threadId);
    if (!thread) return;
    void this.chatDb.upsertChat(thread);
  }

  private async trySummarizeTitle(threadId: string, promptText: string): Promise<void> {
    if (!this.isBrowser) return;
    const api = getGlobalSummarizerApi();
    if (!api) return;

    let session: SummarizerSessionLike | null = null;
    try {
      const availability = await api.availability();
      if (availability !== 'available') return;

      session = await api.create();
      if (!session?.summarize) return;

      const summary = await session.summarize(
        `Generate a concise chat title (under 50 characters, no quotes): ${promptText}`,
      );
      const cleaned = truncateChatTitle(summary.replace(/^["']|["']$/g, '').trim(), MAX_TITLE_LENGTH);
      if (cleaned && cleaned !== 'New Chat') {
        await this.renameThread(threadId, cleaned);
      }
    } catch {
      // Keep the 50-character truncated fallback title when Summarizer fails or is unsupported.
    } finally {
      session?.destroy?.();
    }
  }

  private async runAutoCompaction(threadId: string, modelId: string | null): Promise<void> {
    const target = this.threads().find((t) => t.id === threadId);
    if (!target) return;

    this.cancelActiveCompaction();
    const controller = new AbortController();
    this.compactionAbortController = controller;
    this.isCompacting.set(true);
    this.compactionMessage.set('Compacting conversation history to fit context window…');

    const traceId = uid('trace-compact');
    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    const spanId = `${traceId}-compaction`;
    this.appendTraceToThread(threadId, {
      id: traceId,
      threadId,
      kind: 'compaction',
      name: 'Context Compaction',
      status: 'running',
      startedAt,
      modelId: modelId ?? undefined,
      input: { messageCount: target.messages.length },
      spans: [
        {
          id: spanId,
          kind: 'compaction',
          name: 'Summarize History',
          status: 'running',
          startedAt,
          input: { messageCount: target.messages.length },
        },
      ],
    });

    try {
      const result = await this.compaction.compactThread(target, modelId, controller.signal);
      if (controller.signal.aborted) {
        this.finalizeOpenTrace(threadId, traceId, 'aborted');
        this.persistThread(threadId);
        return;
      }
      if (!result) {
        const endedAt = new Date().toISOString();
        const durationMs = Math.max(1, Date.now() - startedAtMs);
        this.applyTraceEventToThread(threadId, traceId, {
          type: 'span-end',
          spanId,
          status: 'skipped',
          endedAt,
          durationMs,
          metadata: { reason: 'No messages eligible for compaction.' },
        });
        this.finalizeOpenTrace(threadId, traceId, 'success');
        this.persistThread(threadId);
        return;
      }

      const endedAt = new Date().toISOString();
      const durationMs = Math.max(1, Date.now() - startedAtMs);
      this.applyTraceEventToThread(threadId, traceId, {
        type: 'span-end',
        spanId,
        status: 'success',
        endedAt,
        durationMs,
        output: {
          compactedUpToMessageId: result.compactedUpToMessageId,
          compactedSummary: result.compactedSummary,
        },
      });
      const memoryMode = this.settings.memGpt().mode ?? (this.settings.memGpt().enabled ? 'memgpt' : 'off');
      if (memoryMode !== 'off') {
        const upToIdx = target.messages.findIndex((m) => m.id === result.compactedUpToMessageId);
        const evictedMessages = upToIdx >= 0 ? target.messages.slice(0, upToIdx + 1) : [];
        const evictedIds = evictedMessages.map((m) => m.id);
        if (evictedIds.length > 0 && (memoryMode === 'memgpt' || memoryMode === 'hybrid')) {
          const evictSpanId = `${traceId}-mem-evict`;
          const evictStart = performance.now();
          this.applyTraceEventToThread(threadId, traceId, {
            type: 'span-start',
            span: {
              id: evictSpanId,
              kind: 'memory_evict',
              name: 'FIFO Evict to Recall',
              status: 'running',
              startedAt: new Date().toISOString(),
              input: { evictedCount: evictedIds.length, upToMessageId: result.compactedUpToMessageId },
            },
          });
          try {
            const marked = await this.memory.markRecallEvicted(threadId, evictedIds);
            this.applyTraceEventToThread(threadId, traceId, {
              type: 'span-end',
              spanId: evictSpanId,
              status: 'success',
              endedAt: new Date().toISOString(),
              durationMs: Math.max(1, Math.round(performance.now() - evictStart)),
              output: { markedEvicted: marked },
            });
          } catch (evictErr) {
            this.applyTraceEventToThread(threadId, traceId, {
              type: 'span-end',
              spanId: evictSpanId,
              status: 'error',
              endedAt: new Date().toISOString(),
              durationMs: Math.max(1, Math.round(performance.now() - evictStart)),
              error: evictErr instanceof Error ? evictErr.message : String(evictErr),
            });
          }
        }
        if (evictedMessages.length > 0 && (memoryMode === 'mem0' || memoryMode === 'hybrid')) {
          void this.mem0Consolidator.consolidateThread({
            threadId,
            messages: evictedMessages,
            activeModelId: target.modelId,
            rollingSummary: result.compactedSummary,
          });
        }
      }
      this.applyTraceEventToThread(threadId, traceId, {
        type: 'trace-finish',
        status: 'success',
        endedAt,
        durationMs,
        output: {
          compactedUpToMessageId: result.compactedUpToMessageId,
          compactedSummary: result.compactedSummary,
        },
      });

      this.threads.update((list) =>
        list.map((t) =>
          t.id === threadId
            ? {
                ...t,
                compactedSummary: result.compactedSummary,
                compactedUpToMessageId: result.compactedUpToMessageId,
              }
            : t,
        ),
      );
      this.persistThread(threadId);
    } catch (err) {
      if (controller.signal.aborted) {
        this.finalizeOpenTrace(threadId, traceId, 'aborted');
        this.persistThread(threadId);
      } else {
        const errMsg = err instanceof Error ? err.message : 'Compaction failed';
        this.finalizeOpenTrace(threadId, traceId, 'error', errMsg);
        this.persistThread(threadId);
        console.warn('[ChatStore] Auto-compaction failed:', err);
      }
    } finally {
      if (this.compactionAbortController === controller) {
        this.compactionAbortController = null;
        this.isCompacting.set(false);
        this.compactionMessage.set(null);
      }
    }
  }

  private cancelActiveCompaction(): void {
    if (this.compactionAbortController) {
      this.compactionAbortController.abort();
      this.compactionAbortController = null;
    }
    this.isCompacting.set(false);
    this.compactionMessage.set(null);
  }

  private cancelActiveStream(): void {
    if (this.cancelStreamFn !== null) {
      this.cancelStreamFn();
      this.cancelStreamFn = null;
    }
  }
}
