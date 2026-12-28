import { TestBed } from '@angular/core/testing';
import type { ChatTrace } from '../../chat.models';
import { ChatTracePanelComponent } from './chat-trace-panel.component';

const SAMPLE_TRACES: readonly ChatTrace[] = [
  {
    id: 'trace-1',
    threadId: 'thread-1',
    messageId: 'msg-1',
    branchId: 'branch-1',
    kind: 'turn',
    name: 'Explain RAG pipeline',
    status: 'success',
    startedAt: '2026-12-11T02:00:00.000Z',
    endedAt: '2026-12-11T02:00:01.200Z',
    durationMs: 1200,
    modelId: 'gemma-4',
    modelName: 'Gemma 4',
    tokensGenerated: 42,
    input: { prompt: 'Explain RAG pipeline', ragEnabled: true },
    output: { content: 'RAG combines retrieval with generation.' },
    spans: [
      {
        id: 'span-init',
        kind: 'init',
        name: 'Engine Initialization',
        status: 'success',
        startedAt: '2026-12-11T02:00:00.000Z',
        endedAt: '2026-12-11T02:00:00.100Z',
        durationMs: 100,
      },
      {
        id: 'span-rag',
        kind: 'rag',
        name: 'RAG Retrieval',
        status: 'success',
        startedAt: '2026-12-11T02:00:00.100Z',
        endedAt: '2026-12-11T02:00:00.350Z',
        durationMs: 250,
        input: { query: 'Explain RAG pipeline', topK: 4 },
        output: {
          passages: [
            {
              citationIndex: 1,
              documentTitle: 'Architecture.pdf',
              headingPath: 'Retrieval',
              pageNumber: 3,
              score: 0.9123,
              snippet: 'Hybrid search merges vector and BM25.',
            },
          ],
        },
        metadata: { retrievedCount: 1, usedCount: 1 },
      },
    ],
  },
  {
    id: 'trace-2',
    threadId: 'thread-1',
    messageId: 'msg-2',
    branchId: 'branch-2',
    kind: 'turn',
    name: 'Failing prompt',
    status: 'error',
    startedAt: '2026-12-11T02:01:00.000Z',
    endedAt: '2026-12-11T02:01:00.500Z',
    durationMs: 500,
    modelId: 'gemma-4',
    modelName: 'Gemma 4',
    error: 'WebGPU device lost',
    spans: [
      {
        id: 'span-gen-err',
        kind: 'generation',
        name: 'LLM Generation',
        status: 'error',
        startedAt: '2026-12-11T02:01:00.100Z',
        endedAt: '2026-12-11T02:01:00.500Z',
        durationMs: 400,
        error: 'WebGPU device lost',
      },
    ],
  },
];

describe('ChatTracePanelComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ChatTracePanelComponent],
    }).compileComponents();
  });

  it('renders an empty state when no traces exist', () => {
    const fixture = TestBed.createComponent(ChatTracePanelComponent);
    fixture.componentRef.setInput('traces', []);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('[data-testid="trace-empty-state"]')).toBeTruthy();
  });

  it('renders hierarchical role="tree" with status badges, RAG passages, and keyboard navigation', () => {
    const fixture = TestBed.createComponent(ChatTracePanelComponent);
    fixture.componentRef.setInput('traces', SAMPLE_TRACES);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    const tree = compiled.querySelector('ul[aria-label="Execution traces"]');
    expect(tree).toBeTruthy();
    expect(tree?.getAttribute('role')).toBe('tree');

    const rootItem = compiled.querySelector('[data-node-id="trace-1"]') as HTMLElement;
    const leafSpan = compiled.querySelector('[data-node-id="span-rag"]') as HTMLElement;
    expect(rootItem.getAttribute('aria-expanded')).toBe('true');
    expect(leafSpan.hasAttribute('aria-expanded')).toBe(false);

    leafSpan.click();
    fixture.detectChanges();

    expect(leafSpan.getAttribute('aria-selected')).toBe('true');
    const inspectorText =
      compiled.querySelector('[data-testid="trace-inspector-detail"]')?.textContent ?? '';
    expect(inspectorText).toContain('Architecture.pdf');
    expect(inspectorText).toContain('0.9123');

    // Keyboard ArrowLeft from leaf moves focus to parent trace, ArrowLeft again collapses
    leafSpan.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    fixture.detectChanges();
    expect(rootItem.getAttribute('tabindex')).toBe('0');

    rootItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    fixture.detectChanges();
    expect(rootItem.getAttribute('aria-expanded')).toBe('false');
  });

  it('filters traces by Errors and copies selected trace JSON', () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const fixture = TestBed.createComponent(ChatTracePanelComponent);
    fixture.componentRef.setInput('traces', SAMPLE_TRACES);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    const errorsBtn = compiled.querySelector(
      '[data-testid="trace-filter-errors"]',
    ) as HTMLButtonElement;
    errorsBtn.click();
    fixture.detectChanges();

    expect(compiled.querySelector('[data-node-id="trace-1"]')).toBeNull();
    expect(compiled.querySelector('[data-node-id="trace-2"]')).toBeTruthy();
    expect(compiled.querySelector('[data-testid="inspector-error-box"]')?.textContent).toContain(
      'WebGPU device lost',
    );

    const copyBtn = compiled.querySelector(
      '[data-testid="copy-trace-json-button"]',
    ) as HTMLButtonElement;
    copyBtn.click();
    fixture.detectChanges();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('"id": "trace-2"');
    expect(copyBtn.textContent).toContain('Copied');
  });

  it('marks tool call spans (memory_tool and tool-mode search) with a wrench icon', () => {
    const toolTrace: ChatTrace = {
      id: 'trace-tools',
      threadId: 'thread-1',
      kind: 'turn',
      name: 'Tool calls turn',
      status: 'success',
      startedAt: '2026-12-11T02:02:00.000Z',
      endedAt: '2026-12-11T02:02:01.000Z',
      durationMs: 1000,
      spans: [
        {
          id: 'span-search-forced',
          kind: 'search',
          name: 'OpenAlex Search (Forced)',
          status: 'success',
          startedAt: '2026-12-11T02:02:00.000Z',
          durationMs: 200,
          input: { query: 'RAG', mode: 'forced' },
        },
        {
          id: 'span-search-tool',
          kind: 'search',
          name: 'OpenAlex Search (Tool)',
          status: 'success',
          startedAt: '2026-12-11T02:02:00.200Z',
          durationMs: 250,
          input: { query: 'RAG', mode: 'tool' },
        },
        {
          id: 'span-mem-tool',
          kind: 'memory_tool',
          name: 'Tool: archival_memory_insert',
          status: 'success',
          startedAt: '2026-12-11T02:02:00.450Z',
          durationMs: 50,
          input: { content: 'Prefers TypeScript' },
        },
      ],
    };

    const fixture = TestBed.createComponent(ChatTracePanelComponent);
    fixture.componentRef.setInput('traces', [toolTrace]);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(
      compiled.querySelector('[data-node-id="span-search-forced"] [data-testid="span-tool-icon"]'),
    ).toBeNull();
    expect(
      compiled.querySelector('[data-node-id="span-search-tool"] [data-testid="span-tool-icon"]'),
    ).toBeTruthy();
    expect(
      compiled.querySelector('[data-node-id="span-mem-tool"] [data-testid="span-tool-icon"]'),
    ).toBeTruthy();
  });
});
