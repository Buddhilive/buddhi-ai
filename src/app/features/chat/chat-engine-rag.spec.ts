import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ModelEngineCoordinatorService } from '../../services/ai-engines/model-engine-coordinator.service';
import { KnowledgeBaseService } from '../../services/rag/knowledge-base.service';
import { ChatEngineProvider } from './chat-engine.provider';
import type { ChatResponseBranch, ChatResponseRequest } from './chat.models';

describe('ChatEngineProvider (RAG Grounding & Citations)', () => {
  let completionStreamSpy: ReturnType<typeof vi.fn>;
  let hybridSearchSpy: ReturnType<typeof vi.fn>;
  let provider: ChatEngineProvider;

  beforeEach(() => {
    completionStreamSpy = vi.fn(async (req, opts) => {
      opts.onChunk({
        id: 'chunk-1',
        model: req.model,
        delta: { content: 'Entropy increases in isolated systems [1].' },
      });
      return { id: 'resp-1', model: req.model, usage: { completion_tokens: 8 } };
    });

    hybridSearchSpy = vi.fn(async () => [
      {
        citationIndex: 1,
        parentId: 'p-1',
        documentId: 'doc-1',
        documentTitle: 'Physics 101',
        filename: 'physics.pdf',
        headingPath: 'Chapter 3 > Thermodynamics',
        pageStart: 12,
        pageEnd: 13,
        pageNumber: 12,
        parentContent: 'Entropy always increases in an isolated system.\n| T | S |\n| --- | --- |\n| 300K | 10 J/K |',
        matchedExcerpt: 'Entropy always increases in an isolated system.',
        rrfScore: 0.032,
      },
    ]);

    TestBed.configureTestingModule({
      providers: [
        ChatEngineProvider,
        {
          provide: ModelEngineCoordinatorService,
          useValue: {
            ensureEngineReady: vi.fn(async () => ({
              chat: { completionStream: completionStreamSpy },
            })),
          },
        },
        {
          provide: KnowledgeBaseService,
          useValue: {
            hybridSearch: hybridSearchSpy,
          },
        },
      ],
    });

    provider = TestBed.inject(ChatEngineProvider);
  });

  it('injects native system-role grounding instructions and patches branch citations when ragEnabled is true', async () => {
    let branch: ChatResponseBranch = { id: 'b-1', sources: [], content: '' };
    const req: ChatResponseRequest = {
      threadId: 't-1',
      messageId: 'm-1',
      branchId: 'b-1',
      prompt: 'What happens to entropy?',
      model: { id: 'litert-gemma-4-e2b-it', name: 'Gemma 4 E2B', provider: 'google', group: 'Local', summary: '' },
      reasoningEnabled: false,
      ragEnabled: true,
      attachmentNames: [],
      variantIndex: 0,
    };

    await new Promise<void>((resolve) => {
      provider.streamResponse(req, {
        onStatusChange: vi.fn(),
        onPatchBranch: (updater) => {
          branch = updater(branch);
        },
        onComplete: () => resolve(),
        onError: (msg) => {
          throw new Error(msg);
        },
      });
    });

    expect(hybridSearchSpy).toHaveBeenCalledWith('What happens to entropy?', 4, { silent: true });
    const sentMessages = completionStreamSpy.mock.calls[0][0].messages;
    expect(sentMessages[0].role).toBe('system');
    expect(sentMessages[0].content).toContain(
      'Answer exclusively using the provided context blocks. Cite the source heading/page. If the answer is not in the context, say so.',
    );
    expect(sentMessages[0].content).toContain('Physics 101');
    expect(branch.sources).toHaveLength(1);
    expect(branch.sources[0]).toMatchObject({
      title: 'Physics 101',
      documentId: 'doc-1',
      sectionTitle: 'Chapter 3 > Thermodynamics',
      pageNumber: 12,
      href: '/app/knowledge-base?doc=doc-1&page=12&section=Chapter+3+%3E+Thermodynamics',
    });
  });

  it('skips RAG gracefully without failing when the embedding model is not downloaded', async () => {
    const kb = TestBed.inject(KnowledgeBaseService) as unknown as {
      isEmbeddingModelAvailable?: () => boolean;
    };
    kb.isEmbeddingModelAvailable = vi.fn(() => false);

    let branch: ChatResponseBranch = { id: 'b-2', sources: [], content: '', isPending: true };
    const req: ChatResponseRequest = {
      threadId: 't-1',
      messageId: 'm-2',
      branchId: 'b-2',
      prompt: 'Hello without embeddings',
      model: { id: 'litert-gemma-4-e2b-it', name: 'Gemma 4 E2B', provider: 'google', group: 'Local', summary: '' },
      reasoningEnabled: false,
      ragEnabled: true,
      attachmentNames: [],
      variantIndex: 0,
    };

    await new Promise<void>((resolve) => {
      provider.streamResponse(req, {
        onStatusChange: vi.fn(),
        onPatchBranch: (updater) => {
          branch = updater(branch);
        },
        onComplete: () => resolve(),
        onError: (msg) => {
          throw new Error(msg);
        },
      });
    });

    expect(hybridSearchSpy).not.toHaveBeenCalled();
    expect(branch.isPending).toBe(false);
    expect(branch.steps?.some((s) => s.id === 'rag' && s.label === 'Skipped Knowledge Base')).toBe(
      true,
    );
  });
});

