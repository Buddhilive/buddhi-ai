import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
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
      providers: [provideRouter([])],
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
    expect(el.querySelectorAll('lk-chain-of-thought').length).toBe(1);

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

  it('renders Thinking shimmer and Chain of Thought steps while engine is initializing or RAG is running', () => {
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
            isPending: true,
            steps: [
              {
                id: 'init',
                kind: 'init',
                label: 'Initializing model engine',
                status: 'active',
              },
            ],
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

    const el = fixture.nativeElement as HTMLElement;
    const renderedMessages = el.querySelectorAll('lk-message');
    expect(renderedMessages.length).toBe(2);
    expect(el.querySelector('[data-testid="thinking-shimmer"]')?.textContent).toContain(
      'Thinking...',
    );
    expect(el.querySelectorAll('lk-chain-of-thought-step').length).toBe(1);
    expect(el.textContent).toContain('Initializing model engine');
  });

  it('renders inline citations inside the assistant paragraph at [1] while keeping lk-sources above and skipping code spans', () => {
    const messages: readonly ChatMessage[] = [
      { id: 'u1', role: 'user', timestamp: '10:00', content: 'What happened?' },
      {
        id: 'a1',
        role: 'assistant',
        timestamp: '10:00',
        modelId: 'litert-gemma-4-e2b-it',
        activeBranchIndex: 0,
        branches: [
          {
            id: 'b1',
            sources: [
              {
                title: 'Formal Grievance Report',
                href: '#citation-1',
                citationIndex: 1,
                pageNumber: 1,
                sectionTitle: 'Summary',
                snippet: 'Abdul Kareem reached out to the Form Builder team.',
              },
              {
                title: 'Meeting Notes',
                href: '#citation-2',
                citationIndex: 2,
                pageNumber: 3,
              },
            ],
            content:
              'They implemented a simpler solution [1].\n\nCheck `items[1]` in code and [1, 2] together.',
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
    expect(el.textContent).not.toContain('Grounded sources');
    expect(el.querySelector('lk-sources')?.textContent).toContain('Used 2 sources');

    const responseEl = el.querySelector('lk-message-response');
    expect(responseEl).toBeTruthy();
    const paragraphs = Array.from(responseEl!.querySelectorAll('p'));
    expect(paragraphs.length).toBe(2);

    const firstInline = paragraphs[0].querySelector('lk-inline-citation');
    expect(firstInline).toBeTruthy();
    expect(firstInline?.textContent).toContain('Formal Grievance Report (p. 1)');
    expect(paragraphs[0].textContent).toContain('They implemented a simpler solution');
    expect(paragraphs[0].textContent).not.toContain('[1]');

    const codeEl = paragraphs[1].querySelector('code');
    expect(codeEl?.textContent).toBe('items[1]');
    expect(codeEl?.querySelector('lk-inline-citation')).toBeNull();

    const multiInline = paragraphs[1].querySelector('lk-inline-citation');
    expect(multiInline?.textContent).toContain('Formal Grievance Report (p. 1) +1');
  });

  it('registers direct scroller items on lk-conversation-content with scrollAnchor on user messages', () => {
    const messages: readonly ChatMessage[] = [
      { id: 'u1', role: 'user', timestamp: '10:00', content: 'Hello' },
      {
        id: 'a1',
        role: 'assistant',
        timestamp: '10:00',
        modelId: 'litert-gemma-4-e2b-it',
        activeBranchIndex: 0,
        branches: [{ id: 'b1', sources: [], content: 'Hi there!' }],
      },
    ];

    const fixture = TestBed.createComponent(ChatMessageThreadComponent);
    fixture.componentRef.setInput('messages', messages);
    fixture.componentRef.setInput('models', MODELS);
    fixture.componentRef.setInput('fallbackModelName', 'Local AI');
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const contentEl = el.querySelector('lk-conversation-content');
    expect(contentEl).toBeTruthy();
    const directMessages = Array.from(contentEl!.children).filter(
      (child) => child.getAttribute('data-slot') === 'message-scroller-item',
    );
    expect(directMessages.length).toBe(2);
    expect(directMessages[0].getAttribute('data-message-id')).toBe('u1');
    expect(directMessages[0].getAttribute('data-scroll-anchor')).toBe('true');
    expect(directMessages[1].getAttribute('data-message-id')).toBe('a1');
    expect(directMessages[1].getAttribute('data-scroll-anchor')).toBeNull();
  });

  it('renders image thumbnails and audio chips with inline play/pause above user sent messages', () => {
    const messages: readonly ChatMessage[] = [
      {
        id: 'u-media',
        role: 'user',
        timestamp: '10:05',
        content: 'Check these attachments',
        attachments: [
          {
            id: 'att-img',
            filename: 'photo.png',
            mediaType: 'image/png',
            size: 2048,
            kind: 'image',
            state: 'done',
            url: 'data:image/png;base64,iVBORw0KGgo=',
          },
          {
            id: 'att-aud',
            filename: 'voice.wav',
            mediaType: 'audio/wav',
            size: 4096,
            kind: 'audio',
            state: 'done',
            durationSeconds: 12,
            url: 'data:audio/wav;base64,UklGRg==',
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
    const img = el.querySelector('lk-attachment-media[data-variant="image"] img') as HTMLImageElement;
    expect(img).toBeTruthy();
    expect(img.alt).toContain('photo.png');

    const playBtn = el.querySelector('button[aria-label="Play audio voice.wav"]') as HTMLButtonElement;
    expect(playBtn).toBeTruthy();
    expect(el.textContent).toContain('0:12');
  });

  it('formats markdown RAG snippets inside the inline citation popover and strips [Doc: ...] and unsafe HTML', () => {
    const snippet = [
      '[Doc: edukopathways]',
      '* **Page / Area:** Site-wide \\- legal pages  ',
      '* **Issue:** One legal document carries three different names.',
      '',
      '---',
      '',
      '**13\\. EPB-022**<script>alert(1)</script>',
    ].join('\n');

    const messages: readonly ChatMessage[] = [
      { id: 'u1', role: 'user', timestamp: '10:00', content: 'What are the legal issues?' },
      {
        id: 'a1',
        role: 'assistant',
        timestamp: '10:00',
        modelId: 'litert-gemma-4-e2b-it',
        activeBranchIndex: 0,
        branches: [
          {
            id: 'b1',
            sources: [
              {
                title: 'edukopathways',
                href: '#citation-1',
                citationIndex: 1,
                snippet,
              },
            ],
            content: 'Legal naming is inconsistent across the site [1].',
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
    const trigger = el.querySelector(
      'button[aria-label="View inline citation sources"]',
    ) as HTMLButtonElement | null;
    expect(trigger).toBeTruthy();
    trigger!.click();
    fixture.detectChanges();

    const quoteEl = document.querySelector('lk-inline-citation-quote') as HTMLElement | null;
    expect(quoteEl).toBeTruthy();
    expect(quoteEl!.className).toContain('wrap-anywhere');
    expect(quoteEl!.className).toContain('overflow-x-hidden');
    expect(quoteEl!.textContent).not.toContain('[Doc: edukopathways]');
    expect(quoteEl!.textContent).toContain('Site-wide - legal pages');
    expect(quoteEl!.textContent).toContain('13. EPB-022');
    expect(quoteEl!.querySelectorAll('ul > li').length).toBe(2);
    expect(quoteEl!.querySelector('strong')?.textContent).toContain('Page / Area:');
    expect(quoteEl!.querySelector('hr')).toBeTruthy();
    expect(quoteEl!.querySelector('script')).toBeNull();

    trigger!.click();
    fixture.detectChanges();
  });

  it('renders internal Knowledge Base router links without target="_blank" for grounded sources and preserves target="_blank" for external links', () => {
    const messages: readonly ChatMessage[] = [
      { id: 'u1', role: 'user', timestamp: '10:00', content: 'Explain entropy' },
      {
        id: 'a1',
        role: 'assistant',
        timestamp: '10:00',
        modelId: 'litert-gemma-4-e2b-it',
        activeBranchIndex: 0,
        branches: [
          {
            id: 'b1',
            sources: [
              {
                title: 'Physics 101',
                href: '/app/knowledge-base?doc=doc-1&page=12&section=Thermodynamics',
                citationIndex: 1,
                documentId: 'doc-1',
                pageNumber: 12,
                sectionTitle: 'Thermodynamics',
              },
              {
                title: 'External Reference',
                href: 'https://example.com/paper',
                citationIndex: 2,
              },
            ],
            content: 'Entropy increases [1]. See also [2].',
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
    const trigger = el.querySelector('[data-slot="sources-trigger"]') as HTMLButtonElement | null;
    expect(trigger).toBeTruthy();
    trigger!.click();
    fixture.detectChanges();

    const sourceAnchors = Array.from(el.querySelectorAll('lk-source a')) as HTMLAnchorElement[];
    expect(sourceAnchors).toHaveLength(2);

    const kbAnchor = sourceAnchors[0];
    expect(kbAnchor.getAttribute('target')).toBeNull();
    const kbHref = kbAnchor.getAttribute('href') ?? '';
    expect(kbHref).toContain('/app/knowledge-base');
    expect(kbHref).toContain('doc=doc-1');
    expect(kbHref).toContain('page=12');
    expect(kbHref).toContain('section=Thermodynamics');

    const extAnchor = sourceAnchors[1];
    expect(extAnchor.getAttribute('target')).toBe('_blank');
    expect(extAnchor.getAttribute('href')).toBe('https://example.com/paper');
  });

  it('makes inline citation sources and legacy #citation links clickable toward Knowledge Base', () => {
    const messages: readonly ChatMessage[] = [
      { id: 'u1', role: 'user', timestamp: '10:00', content: 'Explain entropy' },
      {
        id: 'a1',
        role: 'assistant',
        timestamp: '10:00',
        modelId: 'litert-gemma-4-e2b-it',
        activeBranchIndex: 0,
        branches: [
          {
            id: 'b1',
            sources: [
              {
                title: 'Physics 101',
                href: '/app/knowledge-base?doc=doc-1&page=12&section=Thermodynamics',
                citationIndex: 1,
                documentId: 'doc-1',
                pageNumber: 12,
                sectionTitle: 'Thermodynamics',
                snippet: 'Entropy increases.',
              },
              {
                title: 'Legacy Paper',
                href: '#citation-2',
                citationIndex: 2,
                pageNumber: 3,
                sectionTitle: 'Intro',
              },
            ],
            content: 'Entropy increases [1].',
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
    const inlineTrigger = el.querySelector(
      'button[aria-label="View inline citation sources"]',
    ) as HTMLButtonElement | null;
    expect(inlineTrigger).toBeTruthy();
    inlineTrigger?.click();
    fixture.detectChanges();

    const inlineAnchor = document.querySelector('lk-inline-citation-source a') as HTMLAnchorElement | null;
    expect(inlineAnchor).toBeTruthy();
    expect(inlineAnchor?.getAttribute('target')).toBeNull();
    expect(inlineAnchor?.getAttribute('href')).toContain('/app/knowledge-base');
    expect(inlineAnchor?.getAttribute('href')).toContain('doc=doc-1');
    inlineTrigger?.click();
    fixture.detectChanges();

    const trigger = el.querySelector('[data-slot="sources-trigger"]') as HTMLButtonElement | null;
    trigger?.click();
    fixture.detectChanges();

    const sourceAnchors = Array.from(el.querySelectorAll('lk-source a')) as HTMLAnchorElement[];
    expect(sourceAnchors).toHaveLength(2);
    expect(sourceAnchors[1].getAttribute('href')).toContain('/app/knowledge-base');
    expect(sourceAnchors[1].getAttribute('href')).toContain('q=Legacy%20Paper');
  });
});
