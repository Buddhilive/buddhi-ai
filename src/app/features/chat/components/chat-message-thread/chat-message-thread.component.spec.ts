import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import type { ChatMessage, ChatModelOption } from '../../chat.models';
import { ChatMessageThreadComponent } from './chat-message-thread.component';

const MODELS: readonly ChatModelOption[] = [
  {
    id: 'litert-gemma-4-e2b-it',
    name: 'Gemma 4 E2B',
    provider: 'google',
    group: 'Web LLM',
    summary: 'Local',
    engineKind: 'litert-lm',
  },
];

describe('ChatMessageThreadComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ChatMessageThreadComponent],
    }).compileComponents();
  });

  it('shows token count and duration, renders lk-reasoning, hides Like/Dislike, and shows Regenerate only on the last message', () => {
    const messages: readonly ChatMessage[] = [
      { id: 'u1', role: 'user', timestamp: '10:00', content: 'First' },
      {
        id: 'a1',
        role: 'assistant',
        timestamp: '10:00',
        modelId: 'litert-gemma-4-e2b-it',
        activeBranchIndex: 0,
        branches: [
          {
            id: 'b1',
            reasoning: 'First thought',
            reasoningDuration: 2,
            tokensGenerated: 35,
            durationMs: 850,
            sources: [],
            content: 'First reply',
          },
        ],
      },
      { id: 'u2', role: 'user', timestamp: '10:01', content: 'Second' },
      {
        id: 'a2',
        role: 'assistant',
        timestamp: '10:01',
        modelId: 'litert-gemma-4-e2b-it',
        activeBranchIndex: 0,
        branches: [
          {
            id: 'b2',
            tokensGenerated: 142,
            durationMs: 1800,
            sources: [],
            content: 'Second reply',
          },
        ],
      },
    ];

    const fixture = TestBed.createComponent(ChatMessageThreadComponent);
    fixture.componentRef.setInput('messages', messages);
    fixture.componentRef.setInput('models', MODELS);
    fixture.componentRef.setInput('fallbackModelName', 'Local AI');
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('[data-testid="response-token-count"]').length).toBe(2);
    expect(el.textContent).toContain('142 tokens');
    expect(el.textContent).toContain('1.8s');
    expect(el.querySelectorAll('lk-reasoning').length).toBe(1);

    const regenButtons = el.querySelectorAll('[data-testid="regenerate-button"]');
    expect(regenButtons.length).toBe(1);

    const actionLabels = Array.from(el.querySelectorAll('button[lkMessageAction]')).map((b) =>
      b.getAttribute('aria-label') ?? b.getAttribute('title') ?? '',
    );
    expect(actionLabels.some((l) => l.toLowerCase().includes('helpful'))).toBe(false);
  });

  it('renders destructive lk-bubble with role="alert" and a Regenerate button for a failed last request', () => {
    const messages: readonly ChatMessage[] = [
      { id: 'u1', role: 'user', timestamp: '10:00', content: 'Run prompt' },
      {
        id: 'e1',
        role: 'assistant',
        timestamp: '10:00',
        modelId: 'litert-gemma-4-e2b-it',
        isError: true,
        content: 'WebGPU adapter unavailable.',
      },
    ];

    const fixture = TestBed.createComponent(ChatMessageThreadComponent);
    fixture.componentRef.setInput('messages', messages);
    fixture.componentRef.setInput('models', MODELS);
    fixture.componentRef.setInput('fallbackModelName', 'Local AI');
    fixture.detectChanges();

    const regenSpy = vi.fn();
    fixture.componentInstance.regenerate.subscribe(regenSpy);

    const el = fixture.nativeElement as HTMLElement;
    const errorBubble = el.querySelector('[data-testid="engine-error-bubble"]');
    expect(errorBubble).toBeTruthy();
    expect(errorBubble?.getAttribute('data-variant')).toBe('destructive');
    expect(errorBubble?.getAttribute('role')).toBe('alert');
    expect(errorBubble?.textContent).toContain('WebGPU adapter unavailable.');

    const regenBtn = el.querySelector('[data-testid="regenerate-button"]') as HTMLButtonElement | null;
    expect(regenBtn).toBeTruthy();
    regenBtn?.click();
    expect(regenSpy).toHaveBeenCalledWith('e1');
  });

  it('hides an empty unstarted assistant placeholder while engine is initializing', () => {
    const messages: readonly ChatMessage[] = [
      { id: 'u1', role: 'user', timestamp: '10:00', content: 'Hello' },
      {
        id: 'a1',
        role: 'assistant',
        timestamp: '10:00',
        modelId: 'gemini-nano-prompt',
        activeBranchIndex: 0,
        branches: [
          {
            id: 'b1',
            reasoning: '',
            isReasoningStreaming: false,
            sources: [],
            content: '',
            isStreaming: false,
          },
        ],
      },
    ];

    const fixture = TestBed.createComponent(ChatMessageThreadComponent);
    fixture.componentRef.setInput('messages', messages);
    fixture.componentRef.setInput('models', MODELS);
    fixture.componentRef.setInput('fallbackModelName', 'Local AI');
    fixture.componentRef.setInput('isSwitching', true);
    fixture.detectChanges();

    const renderedMessages = fixture.nativeElement.querySelectorAll('lk-message');
    expect(renderedMessages.length).toBe(1);
    expect(renderedMessages[0].textContent).toContain('Hello');
  });
});
