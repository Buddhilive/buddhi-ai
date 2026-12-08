import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { vi } from 'vitest';
import type { EngineErrorEvent } from '../../services/ai-engines/ai-engine.types';
import { ModelEngineCoordinatorService } from '../../services/ai-engines/model-engine-coordinator.service';
import { MODEL_CATALOG } from '../../services/model-catalog';
import { ModelManagementService } from '../../services/model-management.service';
import type { ManagedModelView, ModelAvailabilityStatus } from '../../services/model-management.types';
import {
  CHAT_RESPONSE_PROVIDER,
  type ChatResponseCallbacks,
  type ChatResponseProvider,
  type ChatResponseRequest,
} from './chat.models';
import { ChatStore } from './chat.store';

class StubChatResponseProvider implements ChatResponseProvider {
  lastRequest: ChatResponseRequest | null = null;
  nextErrorMessage: string | null = null;

  streamResponse(request: ChatResponseRequest, callbacks: ChatResponseCallbacks): () => void {
    this.lastRequest = request;
    if (this.nextErrorMessage) {
      const msg = this.nextErrorMessage;
      this.nextErrorMessage = null;
      callbacks.onStatusChange('ready');
      callbacks.onError?.(msg, new Error(msg));
      return () => {};
    }
    callbacks.onStatusChange('streaming');
    callbacks.onPatchBranch((b) => ({
      ...b,
      reasoning: request.reasoningEnabled ? 'Test reasoning' : undefined,
      isReasoningStreaming: false,
      tokensGenerated: 42,
      durationMs: 1200,
      sources: [{ title: 'Test Source', href: 'https://example.com' }],
      content: `Echo: ${request.prompt}`,
      isStreaming: false,
    }));
    callbacks.onStatusChange('ready');
    callbacks.onComplete();
    return () => {};
  }
}

function makeManagedModel(
  id: string,
  status: ModelAvailabilityStatus,
): ManagedModelView {
  const def = MODEL_CATALOG.find((m) => m.id === id) ?? MODEL_CATALOG[0];
  return {
    ...def,
    status,
    isSupported: status !== 'unavailable',
    downloadAbility: { allowed: true, reasons: [] },
    downloadState: {
      modelId: id,
      status: 'idle',
      loadedBytes: 0,
      totalBytes: 0,
      percentage: 0,
      indeterminate: false,
    },
    isRecommended: false,
  };
}

describe('ChatStore', () => {
  let store: ChatStore;
  let provider: StubChatResponseProvider;
  let modelsSignal: ReturnType<typeof signal<readonly ManagedModelView[]>>;
  let switchModelSpy: ReturnType<typeof vi.fn>;
  let coordinatorErrors$: Subject<EngineErrorEvent>;

  beforeEach(() => {
    provider = new StubChatResponseProvider();
    switchModelSpy = vi.fn().mockResolvedValue(undefined);
    coordinatorErrors$ = new Subject<EngineErrorEvent>();
    modelsSignal = signal<readonly ManagedModelView[]>([
      makeManagedModel('gemini-nano-prompt', 'available'),
      makeManagedModel('gemini-nano-summarizer', 'available'),
      makeManagedModel('gemini-nano-translator', 'available'),
      makeManagedModel('litert-gemma-4-e4b-it', 'available'),
      makeManagedModel('litert-gemma-4-e2b-it', 'downloadable'),
      makeManagedModel('litert-embeddinggemma-2-740m', 'available'),
    ]);

    TestBed.configureTestingModule({
      providers: [
        ChatStore,
        { provide: CHAT_RESPONSE_PROVIDER, useValue: provider },
        {
          provide: ModelEngineCoordinatorService,
          useValue: {
            isSwitching: signal(false).asReadonly(),
            switchingMessage: signal<string | null>(null).asReadonly(),
            errors$: coordinatorErrors$.asObservable(),
            switchModel: switchModelSpy,
          },
        },
        {
          provide: ModelManagementService,
          useValue: {
            models: modelsSignal.asReadonly(),
            hasActiveModels: () => modelsSignal().some((m) => m.status === 'available'),
            systemProfile: signal({ isBrowser: true }).asReadonly(),
            refreshStatus: async () => {},
          },
        },
      ],
    });
    store = TestBed.inject(ChatStore);
  });

  it('filters active chat-capable models and defaults to Built-in AI when available', () => {
    const activeIds = store.models().map((m) => m.id);
    expect(activeIds).toEqual(['gemini-nano-prompt', 'litert-gemma-4-e4b-it']);
    expect(store.models().map((m) => m.group)).toEqual(['Built-in AI', 'Web LLM']);
    expect(store.activeModel()?.id).toBe('gemini-nano-prompt');
  });

  it('falls back to the first available Web LLM chat model when Built-in AI is unavailable', () => {
    modelsSignal.set([
      makeManagedModel('gemini-nano-prompt', 'unavailable'),
      makeManagedModel('litert-gemma-4-e4b-it', 'downloadable'),
      makeManagedModel('litert-gemma-4-e2b-it', 'available'),
      makeManagedModel('litert-embeddinggemma-2-740m', 'available'),
    ]);

    expect(store.models().map((m) => m.id)).toEqual(['litert-gemma-4-e2b-it']);
    expect(store.activeModel()?.id).toBe('litert-gemma-4-e2b-it');
  });

  it('returns empty models and null activeModel when no chat-capable models are available', () => {
    modelsSignal.set([
      makeManagedModel('gemini-nano-prompt', 'unavailable'),
      makeManagedModel('litert-gemma-4-e2b-it', 'downloadable'),
      makeManagedModel('litert-embeddinggemma-2-740m', 'available'),
    ]);

    expect(store.models()).toEqual([]);
    expect(store.activeModel()).toBeNull();
  });

  it('creates and selects a new chat thread', () => {
    const initialCount = store.threads().length;
    const created = store.createNewChat();

    expect(store.threads().length).toBe(initialCount + 1);
    expect(store.activeThreadId()).toBe(created.id);
    expect(store.activeThread().messages.length).toBe(0);
  });

  it('sends a message through CHAT_RESPONSE_PROVIDER and updates thread title', () => {
    const thread = store.createNewChat();
    store.sendMessage('Explain Angular signals', []);

    expect(provider.lastRequest?.prompt).toBe('Explain Angular signals');
    expect(store.activeThread().id).toBe(thread.id);
    expect(store.activeThread().title).toBe('Explain Angular signals');
    expect(store.activeThread().messages.length).toBe(2);
    expect(store.activeThread().messages[1].branches?.[0].content).toBe(
      'Echo: Explain Angular signals',
    );
  });

  it('switches branches and deletes threads safely', () => {
    const firstId = store.activeThreadId();
    store.sendMessage('First question', []);
    const assistantMsg = store.activeThread().messages[1];
    store.regenerateResponse(assistantMsg.id);
    expect(store.activeThread().messages[1].branches?.length).toBe(2);

    store.setMessageBranch(assistantMsg.id, 0);
    expect(store.activeThread().messages[1].activeBranchIndex).toBe(0);
    store.setMessageBranch(assistantMsg.id, 1);
    expect(store.activeThread().messages[1].activeBranchIndex).toBe(1);

    const created = store.createNewChat();
    const nextId = store.deleteThread(created.id);
    expect(nextId).toBe(firstId);
    expect(store.activeThreadId()).toBe(firstId);
  });

  it('defaults reasoningEnabled to true and toggles it in ChatResponseRequest', () => {
    expect(store.reasoningEnabled()).toBe(true);
    store.createNewChat();
    store.sendMessage('With reasoning', []);
    expect(provider.lastRequest?.reasoningEnabled).toBe(true);

    store.toggleReasoning();
    expect(store.reasoningEnabled()).toBe(false);
    store.sendMessage('Without reasoning', []);
    expect(provider.lastRequest?.reasoningEnabled).toBe(false);
  });

  it('syncs engine switching when selecting a thread with a different model', () => {
    const firstId = store.activeThreadId();
    store.selectModel('litert-gemma-4-e4b-it');
    switchModelSpy.mockClear();

    const second = store.createNewChat();
    store.selectModel('gemini-nano-prompt');
    switchModelSpy.mockClear();

    store.selectThread(firstId);
    expect(switchModelSpy).toHaveBeenCalledWith('litert-gemma-4-e4b-it');
    expect(second.id).not.toBe(firstId);
  });

  it('converts failed inference into an error bubble and regenerates with the currently active model', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    store.createNewChat();
    provider.nextErrorMessage = 'Model weights missing';

    store.sendMessage('Hello world', []);
    const msgsAfterFail = store.activeThread().messages;
    expect(msgsAfterFail.length).toBe(2);
    expect(msgsAfterFail[1].isError).toBe(true);
    expect(msgsAfterFail[1].content).toBe('Model weights missing');
    expect(consoleSpy).toHaveBeenCalled();

    store.selectModel('litert-gemma-4-e4b-it');
    store.regenerateResponse(msgsAfterFail[1].id);

    const msgsAfterRetry = store.activeThread().messages;
    expect(msgsAfterRetry[1].isError).toBe(false);
    expect(msgsAfterRetry[1].modelId).toBe('litert-gemma-4-e4b-it');
    expect(msgsAfterRetry[1].branches?.[0].content).toBe('Echo: Hello world');
    expect(provider.lastRequest?.model.id).toBe('litert-gemma-4-e4b-it');
    consoleSpy.mockRestore();
  });
});
