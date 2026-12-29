import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { KnowledgeBaseService } from '../rag/knowledge-base.service';
import { OpenAlexSearchService } from '../search/openalex-search.service';
import { WebContainerService } from '../webcontainer/webcontainer.service';
import {
  buildBuddhiDocPath,
  computeNextRequirementFolder,
  isBuddhiDocPath,
} from './factory-buddhi-docs';
import { FactoryComputeRouter } from './factory-compute-router';
import { FactoryHarnessService } from './factory-harness.service';
import { FACTORY_LLM_ADAPTER, FactoryOrchestratorService } from './factory-orchestrator.service';
import { FactoryPersistenceService } from './factory-persistence.service';
import { FactoryPmChatService } from './factory-pm-chat.service';
import { parseBaChatResponse } from './factory-protocol';
import { FACTORY_RUNTIME_VERIFIER } from './factory-runtime-verifier.service';
import type {
  FactoryFileRecord,
  FactoryMessageRecord,
  FactoryProject,
  FactoryTaskRecord,
} from './factory.types';

describe('Software Factory BA / SOLID / QA-Dev Workflow Fixes', () => {
  it('auto-increments .buddhi/NNN-slug requirement folders and detects .buddhi doc paths', () => {
    expect(isBuddhiDocPath('.buddhi/001-auth/prd.md')).toBe(true);
    expect(isBuddhiDocPath('src/app/page.tsx')).toBe(false);

    const first = computeNextRequirementFolder([], 'User Authentication');
    expect(first).toBe('.buddhi/001-user-authentication');

    const second = computeNextRequirementFolder(
      [{ path: buildBuddhiDocPath(first, 'prd.md') }],
      'Analytics Dashboard!',
    );
    expect(second).toBe('.buddhi/002-analytics-dashboard');
  });

  it('parses BA tool calls and PRD drafts cleanly', () => {
    const toolRes = parseBaChatResponse(
      JSON.stringify({ tool: 'search_knowledge_base', query: 'design system tokens' }),
    );
    expect(toolRes.toolCall).toEqual({
      tool: 'search_knowledge_base',
      query: 'design system tokens',
    });

    const prdRes = parseBaChatResponse(
      JSON.stringify({
        reply: 'Here is the PRD draft for approval.',
        intent: 'prd_draft',
        requirementName: 'todo-app',
        prdDraft: {
          goals: ['Build a fast Todo app'],
          userStories: ['As a user, I can add todos'],
          acceptanceCriteria: ['Todos persist in state'],
          constraints: ['Single-responsibility modules'],
        },
      }),
    );
    expect(prdRes.intent).toBe('prd_draft');
    expect(prdRes.requirementName).toBe('todo-app');
    expect(prdRes.prdDraft?.goals).toEqual(['Build a fast Todo app']);
  });

  it('BA chat executes Knowledge Base & OpenAlex research tools and saves .buddhi PRD draft', async () => {
    const savedFiles = new Map<string, FactoryFileRecord>();
    const savedMessages: FactoryMessageRecord[] = [];
    const savedArtifacts: unknown[] = [];

    const llmResponses = [
      JSON.stringify({ tool: 'search_knowledge_base', query: 'kanban rules' }),
      JSON.stringify({
        reply: 'I reviewed your Knowledge Base and drafted the PRD.',
        intent: 'prd_draft',
        requirementName: 'kanban-board',
        prdDraft: {
          goals: ['Implement Kanban board'],
          userStories: ['Move cards between columns'],
          acceptanceCriteria: ['Cards persist across reloads'],
          constraints: ['SRP modules'],
        },
      }),
    ];

    const mockKb = {
      hybridSearch: vi.fn(async () => [
        {
          citationIndex: 1,
          parentId: 'p1',
          documentId: 'd1',
          documentTitle: 'Kanban Spec',
          filename: 'kanban.md',
          headingPath: 'Columns',
          pageStart: 1,
          pageEnd: 1,
          pageNumber: 1,
          parentContent: 'Use Todo, In Progress, Done columns.',
          matchedExcerpt: 'Use Todo, In Progress, Done columns.',
          rrfScore: 0.9,
        },
      ]),
    };

    const mockOpenAlex = {
      search: vi.fn(async () => ({ query: '', works: [], rateLimited: false })),
    };

    const mockPersistence = {
      listMessages: vi.fn(async () => savedMessages),
      appendMessage: vi.fn(async (m: FactoryMessageRecord) => {
        savedMessages.push(m);
        return m;
      }),
      listTasks: vi.fn(async () => [] as FactoryTaskRecord[]),
      listFiles: vi.fn(async () => Array.from(savedFiles.values())),
      upsertFile: vi.fn(async (f: FactoryFileRecord) => {
        savedFiles.set(f.path, f);
        return f;
      }),
      listArtifacts: vi.fn(async () => []),
      upsertArtifact: vi.fn(async (a: unknown) => {
        savedArtifacts.push(a);
        return a;
      }),
    };

    const mockHarness = {
      searchEpisodicNotes: vi.fn(async () => []),
      hydrateCapabilities: vi.fn(async () => ({ nodes: [] })),
      packContext: vi.fn(async (req: { items: readonly { content: string }[] }) => ({
        prompt: req.items.map((i) => i.content).join('\n\n'),
        sections: [],
        total_tokens: 200,
        max_tokens: 5600,
        bucket_tokens: {},
        dropped_ids: [],
        truncated_ids: [],
      })),
      upsertEpisodicNote: vi.fn(async () => undefined),
    };

    const mockLlm = {
      ensureModelReady: vi.fn(async () => undefined),
      complete: vi.fn(async () => ({
        id: 'resp',
        object: 'chat.completion',
        created: Date.now(),
        model: 'test-model',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: llmResponses.shift() ?? '' },
            finish_reason: 'stop',
          },
        ],
      })),
      flushConversation: vi.fn(async () => undefined),
    };

    TestBed.configureTestingModule({
      providers: [
        FactoryPmChatService,
        { provide: FactoryPersistenceService, useValue: mockPersistence },
        { provide: FactoryHarnessService, useValue: mockHarness },
        { provide: FactoryOrchestratorService, useValue: { isRunning: () => false, tasks: { set: vi.fn() } } },
        { provide: FACTORY_LLM_ADAPTER, useValue: mockLlm },
        { provide: KnowledgeBaseService, useValue: mockKb },
        { provide: OpenAlexSearchService, useValue: mockOpenAlex },
      ],
    });

    const service = TestBed.inject(FactoryPmChatService);
    const project: FactoryProject = {
      id: 'proj-ba',
      title: 'Kanban App',
      brief: 'Build a Kanban app',
      preset: 'quick',
      modelId: 'test-model',
      computeMode: 'auto',
      status: 'idle',
      currentPhase: 'idle',
      createdAt: 1,
      updatedAt: 1,
    };

    const result = await service.sendCustomerMessage({
      project,
      text: 'Build a Kanban board using our internal spec',
      prd: null,
      blueprint: null,
      customerMessageId: 'cust-1',
    });

    expect(mockKb.hybridSearch).toHaveBeenCalledWith('kanban rules', 4, { silent: true });
    expect(result.customerMessage.id).toBe('cust-1');
    expect(result.pmMessage.sender).toBe('business_analyst');
    expect(result.pmMessage.intent).toBe('prd_draft');
    expect(result.requirementFolder).toBe('.buddhi/001-kanban-board');
    expect(result.pmMessage.meta?.researchSources).toEqual(['KB: Kanban Spec']);
    expect(savedFiles.has('.buddhi/001-kanban-board/prd.md')).toBe(true);
    expect(savedArtifacts.length).toBe(1);
  });

  it('QA ComputeRouter fails verification when hidden iframe runtime check reports console/runtime errors', async () => {
    const mockWebContainer = {
      syncFiles: vi.fn(async () => undefined),
      executeCommand: vi.fn(async () => ({
        exitCode: 0,
        stdout: 'OK',
        stderr: '',
        durationMs: 10,
        timedOut: false,
        sandboxId: 'wc',
      })),
    };

    const mockHarness = {
      indexProjectAst: vi.fn(async () => ({
        projectId: 'p1',
        filesIndexed: 1,
        symbolCount: 1,
        edgeCount: 0,
        syntaxErrorFiles: [],
        durationMs: 5,
      })),
      digestLog: vi.fn(async () => ({
        digest: 'ReferenceError: foo is not defined',
        tokens: 20,
        file_pointers: ['src/app/page.tsx'],
        error_line_count: 1,
        truncated: false,
      })),
    };

    const mockRuntimeVerifier = {
      verifyAppRuntime: vi.fn(async () => ({
        ok: false,
        entryPath: 'src/app/page.tsx',
        errors: [],
        consoleErrors: ['ReferenceError: foo is not defined'],
        durationMs: 25,
      })),
    };

    TestBed.configureTestingModule({
      providers: [
        FactoryComputeRouter,
        { provide: WebContainerService, useValue: mockWebContainer },
        { provide: FactoryHarnessService, useValue: mockHarness },
        { provide: FACTORY_RUNTIME_VERIFIER, useValue: mockRuntimeVerifier },
      ],
    });

    const router = TestBed.inject(FactoryComputeRouter);
    const res = await router.verifyProject({
      projectId: 'p1',
      files: [
        { path: 'src/app/page.tsx', language: 'tsx', content: 'export default function Page(){ return <div>{foo}</div>; }' },
        { path: '.buddhi/001-demo/prd.md', language: 'markdown', content: '# PRD' },
      ],
      command: 'npx tsc --noEmit',
      computeMode: 'auto',
    });

    // .buddhi docs excluded from WebContainer sync
    expect(mockWebContainer.syncFiles).toHaveBeenCalledWith('p1', [
      {
        path: 'src/app/page.tsx',
        content: 'export default function Page(){ return <div>{foo}</div>; }',
      },
    ]);
    expect(res.verified).toBe(false);
    expect(res.status).toBe('failed');
    expect(res.runtimeCheck?.ok).toBe(false);
    expect(res.stderr).toContain('ReferenceError: foo is not defined');
  });
});
