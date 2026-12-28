import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { ChatResponseBranch, ChatResponseRequest } from '../../features/chat/chat.models';
import { LiteRtEmbeddingEngineService } from '../ai-engines/litert-embedding-engine.service';
import { ModelEngineCoordinatorService } from '../ai-engines/model-engine-coordinator.service';
import { KnowledgeBaseService } from '../rag/knowledge-base.service';
import { OpenAlexSearchService } from '../search/openalex-search.service';
import type { OpenAlexWork } from '../search/openalex.types';
import { LitLlmPipelineService } from './litllm-pipeline.service';
import type { ResearchThreadState } from './research.models';

function makeWork(id: string, title: string, year: number, lastName: string): OpenAlexWork {
  return {
    id,
    title,
    authors: [{ displayName: `First ${lastName}`, lastName }],
    year,
    venue: 'NeurIPS',
    citedByCount: 50,
    url: `https://openalex.org/${id}`,
    doi: null,
    abstract: `Abstract about ${title}.`,
    baseCitationKey: `${lastName}, ${year}`,
    citationKey: `${lastName}, ${year}`,
  };
}

describe('LitLlmPipelineService', () => {
  function setup(executionMode: 'auto' | 'guided') {
    const works = [
      makeWork('W1', 'Retrieval Augmented Literature Reviews', 2025, 'Agarwal'),
      makeWork('W2', 'Citation Grounded Generation', 2024, 'Smith'),
    ];

    const completionMock = vi
      .fn()
      .mockResolvedValueOnce({
        choices: [{ message: { content: '{"queries": ["litllm", "citation grounded"]}' } }],
      })
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({
                rankings: [
                  { index: 1, score: 9.5, rationale: 'Core LitLLM paper.' },
                  { index: 2, score: 8.0, rationale: 'Strong grounding method.' },
                ],
              }),
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        choices: [{ message: { content: '### 1. Core Methods\n- Compare [Agarwal, 2025] and [Smith, 2024].' } }],
      });

    const completionStreamMock = vi.fn().mockImplementation(async (_req, opts) => {
      opts?.onChunk?.({
        id: 'chunk-1',
        model: 'litert-gemma-4-e2b-it',
        delta: {
          content: '## Related Work\nRecent systems [Agarwal, 2025] improve grounding [Smith, 2024].',
        },
      });
    });

    const mockEngine = {
      chat: {
        completion: completionMock,
        completionStream: completionStreamMock,
      },
    };

    const coordinatorMock = {
      ensureEngineReady: vi.fn().mockResolvedValue(mockEngine),
    };
    const openAlexMock = {
      searchMultiQuery: vi.fn().mockResolvedValue({ query: 'litllm', works, rateLimited: false }),
      search: vi.fn().mockResolvedValue({ query: 'extra', works: [], rateLimited: false }),
    };
    const kbMock = {
      readyDocumentCount: signal(0),
      hybridSearch: vi.fn().mockResolvedValue([]),
    };
    const embeddingMock = {
      status: signal('idle'),
      activeModelId: signal(null),
      embeddings: { create: vi.fn() },
    };

    TestBed.configureTestingModule({
      providers: [
        LitLlmPipelineService,
        { provide: ModelEngineCoordinatorService, useValue: coordinatorMock },
        { provide: OpenAlexSearchService, useValue: openAlexMock },
        { provide: KnowledgeBaseService, useValue: kbMock },
        { provide: LiteRtEmbeddingEngineService, useValue: embeddingMock },
      ],
    });

    const service = TestBed.inject(LitLlmPipelineService);

    const request: ChatResponseRequest = {
      threadId: 'thread-1',
      messageId: 'msg-1',
      branchId: 'branch-1',
      prompt: 'Literature review on LLM-assisted related work generation',
      model: {
        id: 'litert-gemma-4-e2b-it',
        name: 'Gemma 4 E2B',
        provider: 'google',
        group: 'Web LLM',
        summary: 'Local',
        engineKind: 'litert-lm',
      },
      mode: 'research',
      researchState: {
        executionMode,
        options: { maxPapers: 8, arxivOnly: false },
        originalQuery: 'Literature review on LLM-assisted related work generation',
        extractedQueries: [],
        paperPool: [],
        checkpoint: null,
        hasGeneratedReview: false,
      },
      reasoningEnabled: true,
      ragEnabled: false,
      webSearch: true,
      attachmentNames: [],
      variantIndex: 0,
    };

    return { service, request, completionStreamMock };
  }

  it('runs full 4-stage pipeline in auto mode and streams grounded review', async () => {
    const { service, request, completionStreamMock } = setup('auto');
    let branch: ChatResponseBranch = { id: 'branch-1', sources: [], content: '' };
    let updatedState: ResearchThreadState | undefined;

    await new Promise<void>((resolve, reject) => {
      service.runTurn(request, {
        onStatusChange: () => {},
        onPatchBranch: (updater) => {
          branch = updater(branch);
        },
        onUpdateResearchState: (state) => {
          updatedState = state;
        },
        onComplete: () => resolve(),
        onError: (msg) => reject(new Error(msg)),
      });
    });

    expect(completionStreamMock).toHaveBeenCalledTimes(1);
    expect(branch.isResearchReview).toBe(true);
    expect(branch.sources.length).toBe(2);
    expect(branch.content).toContain('[Agarwal, 2025]');
    expect(updatedState?.hasGeneratedReview).toBe(true);
    expect(updatedState?.paperPool.length).toBe(2);
  });

  it('pauses at checkpoint in guided mode without streaming final review yet', async () => {
    const { service, request, completionStreamMock } = setup('guided');
    let branch: ChatResponseBranch = { id: 'branch-1', sources: [], content: '' };
    let updatedState: ResearchThreadState | undefined;

    await new Promise<void>((resolve, reject) => {
      service.runTurn(request, {
        onStatusChange: () => {},
        onPatchBranch: (updater) => {
          branch = updater(branch);
        },
        onUpdateResearchState: (state) => {
          updatedState = state;
        },
        onComplete: () => resolve(),
        onError: (msg) => reject(new Error(msg)),
      });
    });

    expect(completionStreamMock).not.toHaveBeenCalled();
    expect(branch.researchCheckpoint?.status).toBe('awaiting_confirmation');
    expect(branch.researchCheckpoint?.candidates.length).toBe(2);
    expect(updatedState?.hasGeneratedReview).toBe(false);
    expect(updatedState?.checkpoint?.status).toBe('awaiting_confirmation');
  });
});
