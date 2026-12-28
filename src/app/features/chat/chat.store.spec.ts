import { PLATFORM_ID, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { PGlite } from '@electric-sql/pglite';
import { Subject } from 'rxjs';
import { afterEach, vi } from 'vitest';
import type { EngineErrorEvent } from '../../services/ai-engines/ai-engine.types';
import { ModelEngineCoordinatorService } from '../../services/ai-engines/model-engine-coordinator.service';
import { ChatDbService, PGLITE_FACTORY } from '../../services/chat-db.service';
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
    callbacks.onTraceEvent?.({
      type: 'span-start',
      span: {
        id: `${request.branchId}-generation`,
        kind: 'generation',
        name: 'LLM Generation',
        status: 'running',
        startedAt: new Date().toISOString(),
      },
    });
    callbacks.onTraceEvent?.({
      type: 'span-end',
      spanId: `${request.branchId}-generation`,
      status: 'success',
      endedAt: new Date().toISOString(),
      durationMs: 10,
      output: { content: `Mocked reply to ${request.prompt}` },
    });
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
    uploadAbility: { allowed: true, reasons: [] },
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
  let systemProfileSignal: ReturnType<typeof signal<Record<string, unknown>>>;
  let switchModelSpy: ReturnType<typeof vi.fn>;
  let coordinatorErrors$: Subject<EngineErrorEvent>;

  beforeEach(() => {
    provider = new StubChatResponseProvider();
    switchModelSpy = vi.fn().mockResolvedValue(undefined);
    coordinatorErrors$ = new Subject<EngineErrorEvent>();
    systemProfileSignal = signal<Record<string, unknown>>({ isBrowser: true });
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
        provideRouter([]),
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: PGLITE_FACTORY, useValue: () => Promise.resolve(new PGlite()) },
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
            systemProfile: systemProfileSignal.asReadonly(),
            refreshStatus: async () => {},
          },
        },
      ],
    });
    store = TestBed.inject(ChatStore);
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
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

  afterEach(async () => {
    delete (globalThis as Record<string, unknown>)['Summarizer'];
    await TestBed.inject(ChatDbService).close();
  });

  it('starts in draft mode without persisting until the first prompt is sent', () => {
    store.createNewChat();

    expect(store.threads()).toEqual([]);
    expect(store.activeThreadId()).toBeNull();
    expect(store.activeThread().id).toBe('draft');
    expect(store.activeThread().title).toBe('New Chat');
    expect(store.activeThread().messages.length).toBe(0);
  });

  it('sends a message through CHAT_RESPONSE_PROVIDER, assigns nanoid, updates URL, and truncates long titles to 50 chars', () => {
    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const longPrompt =
      'Explain Angular signals and fine-grained reactivity in large client-side applications';
    store.sendMessage(longPrompt, []);

    const createdId = store.activeThreadId();
    expect(createdId).toBeTruthy();
    expect(createdId).not.toBe('draft');
    expect(navSpy).toHaveBeenCalledWith(['/app/chat', createdId], { replaceUrl: true });
    expect(provider.lastRequest?.prompt).toBe(longPrompt);
    expect(store.activeThread().title.length).toBeLessThanOrEqual(50);
    expect(store.activeThread().messages.length).toBe(2);
    expect(store.activeThread().messages[1].branches?.[0].content).toBe(`Echo: ${longPrompt}`);
  });

  it('upgrades chat title asynchronously via Chrome Summarizer API when prompt exceeds 50 chars', async () => {
    const summarizeSpy = vi.fn().mockResolvedValue('Angular Signals Guide');
    const destroySpy = vi.fn();
    (globalThis as Record<string, unknown>)['Summarizer'] = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({ summarize: summarizeSpy, destroy: destroySpy }),
    };

    const longPrompt =
      'Please summarize how Angular signals and computed values improve rendering performance in modern web apps';
    store.sendMessage(longPrompt, []);
    await vi.waitFor(
      () => {
        expect(store.activeThread().title).toBe('Angular Signals Guide');
        expect(destroySpy).toHaveBeenCalled();
      },
      { timeout: 8000 },
    );
  }, 15000);

  it('switches branches, renames, and deletes threads safely', async () => {
    store.sendMessage('First question', []);
    const firstId = store.activeThreadId()!;
    const assistantMsg = store.activeThread().messages[1];
    store.regenerateResponse(assistantMsg.id);
    expect(store.activeThread().messages[1].branches?.length).toBe(2);

    store.setMessageBranch(assistantMsg.id, 0);
    expect(store.activeThread().messages[1].activeBranchIndex).toBe(0);
    store.setMessageBranch(assistantMsg.id, 1);
    expect(store.activeThread().messages[1].activeBranchIndex).toBe(1);

    await store.renameThread(firstId, 'Renamed Chat');
    expect(store.activeThread().title).toBe('Renamed Chat');

    const wasActive = await store.deleteThread(firstId);
    expect(wasActive).toBe(true);
    expect(store.activeThreadId()).toBeNull();
  }, 15000);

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

  it('uses Customizations thinking default when selecting a LiteRT-LM model', async () => {
    const { SettingsService } = await import('../../services/settings.service');
    const { DEFAULT_ENGINE_OVERRIDES } = await import('../../services/ai-persona');
    const settings = TestBed.inject(SettingsService);

    await settings.saveEngineOverrides({
      ...DEFAULT_ENGINE_OVERRIDES,
      litertE2b: { ...DEFAULT_ENGINE_OVERRIDES.litertE2b, thinkingEnabled: false },
      litertE4b: { ...DEFAULT_ENGINE_OVERRIDES.litertE4b, thinkingEnabled: true },
    });

    store.selectModel('litert-gemma-4-e2b-it');
    expect(store.reasoningEnabled()).toBe(false);

    store.selectModel('litert-gemma-4-e4b-it');
    expect(store.reasoningEnabled()).toBe(true);
  });

  it('syncs engine switching when selecting a thread with a different model', async () => {
    store.selectModel('litert-gemma-4-e4b-it');
    store.sendMessage('Thread one', []);
    const firstId = store.activeThreadId()!;
    switchModelSpy.mockClear();

    store.createNewChat();
    store.selectModel('gemini-nano-prompt');
    store.sendMessage('Thread two', []);
    const secondId = store.activeThreadId()!;
    switchModelSpy.mockClear();

    await store.selectThread(firstId);
    expect(switchModelSpy).toHaveBeenCalledWith('litert-gemma-4-e4b-it');
    expect(secondId).not.toBe(firstId);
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

  it('auto-compacts an old thread loaded from DB when it exceeds 8000 tokens without altering UI messages', async () => {
    const db = TestBed.inject(ChatDbService);
    const oldMessages = Array.from({ length: 8 }, (_, i) => ({
      id: `old-${i + 1}`,
      role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
      timestamp: '09:00',
      content: `Turn ${i + 1} ` + 'a'.repeat(4500),
    }));

    await db.upsertChat({
      id: 'old-long-thread',
      title: 'Long Old Chat',
      updatedAt: 'Yesterday',
      modelId: 'litert-gemma-4-e2b-it',
      messages: oldMessages,
    });

    const originalSummarizer = (globalThis as Record<string, unknown>)['Summarizer'];
    const summarize = vi.fn(async () => 'Compacted summary of old thread.');
    (globalThis as Record<string, unknown>)['Summarizer'] = {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({ summarize, destroy: vi.fn() })),
    };

    try {
      systemProfileSignal.set({
        isBrowser: true,
        builtInAiSupported: true,
        promptApiSupported: false,
        promptApiStatus: 'unavailable',
        summarizerSupported: true,
        summarizerStatus: 'available',
        translatorSupported: false,
        translatorStatus: 'unavailable',
        webGpuAvailable: true,
        deviceMemoryGb: 8,
        hardwareConcurrency: 8,
        availableStorageBytes: 10_000_000_000,
        storageQuotaBytes: 20_000_000_000,
        online: true,
        recommendedModelId: null,
        recommendationReason: 'Test',
      });

      const found = await store.selectThread('old-long-thread');
      expect(found).toBe(true);
      expect(store.isCompacting()).toBe(false);
      expect(store.activeThread().messages.length).toBe(8);
      expect(store.activeThread().compactedSummary).toBe('Compacted summary of old thread.');
      expect(store.activeThread().compactedUpToMessageId).toBe('old-6');
      expect(store.contextUsage().totalTokens).toBeLessThan(8000);

      // Sending a follow-up message should reuse the compacted summary without re-compacting.
      summarize.mockClear();
      await store.sendMessage('Follow-up question', []);
      expect(summarize).not.toHaveBeenCalled();
    } finally {
      if (originalSummarizer === undefined) {
        delete (globalThis as Record<string, unknown>)['Summarizer'];
      } else {
        (globalThis as Record<string, unknown>)['Summarizer'] = originalSummarizer;
      }
    }
  }, 15000);

  it('records thread-scoped traces for turns and error outcomes', async () => {
    const store = TestBed.inject(ChatStore);
    const provider = TestBed.inject(CHAT_RESPONSE_PROVIDER) as StubChatResponseProvider;
    store.createNewChat();
    await store.sendMessage('Trace this prompt', []);

    provider.nextErrorMessage = 'Simulated failure';
    await store.sendMessage('Failing prompt', []);

    const tracesAfterSend = store.activeThread().traces ?? [];
    expect(tracesAfterSend.length).toBe(2);
    expect(tracesAfterSend[0].kind).toBe('turn');
    expect(tracesAfterSend[0].status).toBe('success');
    expect(tracesAfterSend[0].spans.some((s) => s.kind === 'generation')).toBe(true);
    expect(tracesAfterSend[1].status).toBe('error');
    expect(tracesAfterSend[1].error).toBe('Simulated failure');
  });
});
