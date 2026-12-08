import { computed, DestroyRef, inject, Injectable, OnDestroy, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { ConversationMessageExport } from '../../components/ui/conversation';
import type {
  ChatSubmitStatus,
  PromptAttachmentFile,
} from '../../components/ui/prompt-input';
import { ModelEngineCoordinatorService } from '../../services/ai-engines/model-engine-coordinator.service';
import { ModelManagementService } from '../../services/model-management.service';
import type { ManagedModelView } from '../../services/model-management.types';
import { ChatMockProvider } from './chat-mock.provider';
import { CHAT_MODELS, CHAT_SUGGESTIONS, INITIAL_CHAT_THREADS } from './chat.data';
import {
  CHAT_RESPONSE_PROVIDER,
  type ChatAttachmentItem,
  type ChatMessage,
  type ChatModelOption,
  type ChatResponseBranch,
  type ChatThread,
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

@Injectable({ providedIn: 'root' })
export class ChatStore implements OnDestroy {
  private readonly responseProvider =
    inject(CHAT_RESPONSE_PROVIDER, { optional: true }) ?? inject(ChatMockProvider);
  private readonly modelManagement = inject(ModelManagementService);
  private readonly engineCoordinator = inject(ModelEngineCoordinatorService);
  private readonly destroyRef = inject(DestroyRef);

  readonly isSwitchingEngine = this.engineCoordinator.isSwitching;
  readonly switchingEngineMessage = this.engineCoordinator.switchingMessage;

  readonly models = computed<readonly ChatModelOption[]>(() => {
    const active = this.modelManagement.models().filter(isChatCapableModel);
    const builtIn = active.filter((m) => m.sourceType === 'built-in').map(toChatModelOption);
    const webLlm = active.filter((m) => m.sourceType === 'cache-api').map(toChatModelOption);
    return [...builtIn, ...webLlm];
  });
  readonly hasActiveChatModels = computed<boolean>(() => this.models().length > 0);
  readonly suggestions = CHAT_SUGGESTIONS;

  readonly threads = signal<readonly ChatThread[]>(INITIAL_CHAT_THREADS);
  readonly activeThreadId = signal<string>(INITIAL_CHAT_THREADS[0].id);
  readonly selectedModelId = signal<string>('');
  readonly reasoningEnabled = signal<boolean>(true);
  readonly chatStatus = signal<ChatSubmitStatus>('ready');
  readonly copiedMessageId = signal<string | null>(null);

  private cancelStreamFn: (() => void) | null = null;
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.engineCoordinator.errors$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((err) => {
        if (this.chatStatus() === 'ready') {
          this.appendEngineError(err.userMessage, err.modelId ?? undefined);
        }
      });
  }

  readonly activeThread = computed<ChatThread>(
    () =>
      this.threads().find((t) => t.id === this.activeThreadId()) ??
      this.threads()[0] ?? {
        id: 'empty',
        title: 'New Chat',
        updatedAt: 'Just now',
        modelId: this.selectedModelId(),
        messages: [],
      },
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
    if (this.copyTimer !== null) {
      clearTimeout(this.copyTimer);
    }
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
    this.selectedModelId.set(modelId);
    const currentId = this.activeThreadId();
    this.threads.update((list) =>
      list.map((t) => (t.id === currentId ? { ...t, modelId } : t)),
    );
    void this.engineCoordinator.switchModel(modelId);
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
    const targetThreadId = this.activeThread().id;
    this.threads.update((list) =>
      list.map((t) =>
        t.id === targetThreadId
          ? { ...t, updatedAt: 'Just now', messages: [...t.messages, errorMsg] }
          : t,
      ),
    );
  }

  toggleReasoning(): void {
    this.reasoningEnabled.update((prev) => !prev);
  }

  selectThread(threadId: string): boolean {
    const target = this.threads().find((t) => t.id === threadId);
    if (!target) return false;
    if (threadId === this.activeThreadId()) return true;
    this.cancelActiveStream();
    this.chatStatus.set('ready');
    this.activeThreadId.set(threadId);
    this.selectedModelId.set(target.modelId);
    const resolvedId = this.activeModel()?.id;
    if (resolvedId) {
      void this.engineCoordinator.switchModel(resolvedId);
    }
    return true;
  }

  createNewChat(): ChatThread {
    this.cancelActiveStream();
    this.chatStatus.set('ready');
    const newThread: ChatThread = {
      id: uid('thread'),
      title: 'New Chat',
      updatedAt: 'Just now',
      modelId: this.selectedModelId(),
      messages: [],
    };
    this.threads.update((list) => [newThread, ...list]);
    this.activeThreadId.set(newThread.id);
    return newThread;
  }

  deleteThread(threadId: string): string {
    if (threadId === this.activeThreadId()) {
      this.cancelActiveStream();
      this.chatStatus.set('ready');
    }

    const remaining = this.threads().filter((t) => t.id !== threadId);
    if (remaining.length === 0) {
      const fresh: ChatThread = {
        id: uid('thread'),
        title: 'New Chat',
        updatedAt: 'Just now',
        modelId: this.selectedModelId(),
        messages: [],
      };
      this.threads.set([fresh]);
      this.activeThreadId.set(fresh.id);
      return fresh.id;
    }

    this.threads.set(remaining);
    if (this.activeThreadId() === threadId) {
      this.activeThreadId.set(remaining[0].id);
      this.selectedModelId.set(remaining[0].modelId);
      const resolvedId = this.activeModel()?.id;
      if (resolvedId) {
        void this.engineCoordinator.switchModel(resolvedId);
      }
    }
    return this.activeThreadId();
  }

  clearActiveThread(): void {
    this.cancelActiveStream();
    this.chatStatus.set('ready');
    const targetId = this.activeThreadId();
    this.threads.update((list) =>
      list.map((t) =>
        t.id === targetId
          ? { ...t, title: 'New Chat', updatedAt: 'Just now', messages: [] }
          : t,
      ),
    );
  }

  sendMessage(text: string, files: readonly PromptAttachmentFile[]): void {
    const trimmed = text.trim();
    if (!trimmed && files.length === 0) return;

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
    }));

    const promptText = trimmed || `Analyze ${files.length} attached file(s)`;
    const userMessage: ChatMessage = {
      id: uid('msg'),
      role: 'user',
      timestamp: formatTime(),
      content: promptText,
      attachments,
    };

    const assistantMsgId = uid('msg');
    const branchId = uid('branch');
    const priorHistory = this.activeThread().messages;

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
          sources: [],
          content: '',
          isStreaming: false,
        },
      ],
    };

    const targetThreadId = this.activeThread().id;
    this.threads.update((list) =>
      list.map((t) => {
        if (t.id !== targetThreadId) return t;
        const isFirstMessage = t.messages.length === 0;
        const derivedTitle = isFirstMessage
          ? promptText.length > 44
            ? `${promptText.slice(0, 44)}...`
            : promptText
          : t.title;
        return {
          ...t,
          title: derivedTitle,
          updatedAt: 'Just now',
          modelId: model.id,
          messages: [...t.messages, userMessage, assistantMessage],
        };
      }),
    );

    this.startStream(
      targetThreadId,
      assistantMsgId,
      branchId,
      promptText,
      model,
      attachments,
      priorHistory,
      0,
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
    );
  }

  setMessageBranch(messageId: string, branchIndex: number): void {
    const threadId = this.activeThreadId();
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
  }

  setFeedback(messageId: string, vote: 'up' | 'down'): void {
    const threadId = this.activeThreadId();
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
    this.threads.update((list) =>
      list.map((t) => ({
        ...t,
        messages: t.messages.map((m) =>
          m.role === 'assistant'
            ? {
                ...m,
                branches: m.branches?.map((b) =>
                  b.isStreaming || b.isReasoningStreaming
                    ? {
                        ...b,
                        isReasoningStreaming: false,
                        isStreaming: false,
                        content: b.content || '_Generation stopped._',
                      }
                    : b,
                ),
              }
            : m,
        ),
      })),
    );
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
  ): void {
    this.cancelStreamFn = this.responseProvider.streamResponse(
      {
        threadId,
        messageId,
        branchId,
        prompt,
        model,
        reasoningEnabled: this.reasoningEnabled(),
        history,
        attachments,
        attachmentNames: attachments.map((a) => a.filename),
        variantIndex,
      },
      {
        onStatusChange: (status) => this.chatStatus.set(status),
        onPatchBranch: (updater) => this.patchBranch(threadId, messageId, branchId, updater),
        onComplete: () => {
          this.cancelStreamFn = null;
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

  private cancelActiveStream(): void {
    if (this.cancelStreamFn !== null) {
      this.cancelStreamFn();
      this.cancelStreamFn = null;
    }
  }
}
