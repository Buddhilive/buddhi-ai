import { TestBed } from '@angular/core/testing';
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

describe('ChatStore', () => {
  let store: ChatStore;
  let provider: StubChatResponseProvider;

  beforeEach(() => {
    provider = new StubChatResponseProvider();
    TestBed.configureTestingModule({
      providers: [
        ChatStore,
        { provide: CHAT_RESPONSE_PROVIDER, useValue: provider },
      ],
    });
    store = TestBed.inject(ChatStore);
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
