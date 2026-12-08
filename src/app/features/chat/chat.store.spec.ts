import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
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

  streamResponse(request: ChatResponseRequest, callbacks: ChatResponseCallbacks): () => void {
    this.lastRequest = request;
    callbacks.onStatusChange('streaming');
    callbacks.onPatchBranch((b) => ({
      ...b,
      reasoning: 'Test reasoning',
      isReasoningStreaming: false,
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

  beforeEach(() => {
    provider = new StubChatResponseProvider();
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
    store.setMessageBranch('msg-2', 1);
    expect(store.activeThread().messages[1].activeBranchIndex).toBe(1);

    const created = store.createNewChat();
    const nextId = store.deleteThread(created.id);
    expect(nextId).toBe(firstId);
    expect(store.activeThreadId()).toBe(firstId);
  });
});
