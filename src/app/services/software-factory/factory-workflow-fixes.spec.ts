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
import {
  deriveTestPathForSourceFile,
  findInvalidTypeRuntimeAssertions,
  isTypeOnlySourcePath,
  parseBaChatResponse,
} from './factory-protocol';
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

  it('routes direct PM chat (Ask PM) to product_manager for task status & Kanban updates', async () => {
    const savedMessages: FactoryMessageRecord[] = [];
    const existingTasks: FactoryTaskRecord[] = [
      {
        id: 't1',
        projectId: 'proj-pm',
        displayKey: 'T-01',
        title: 'Build Header',
        description: 'Header component',
        status: 'in_review',
        priority: 'high',
        assigneeRole: 'engineer',
        phase: 'coding',
        linkedFilePaths: ['src/components/Header.tsx'],
        dependsOnTaskIds: [],
        acceptanceCriteria: ['Renders nav'],
        qaAttempts: 1,
        position: 0,
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const mockPersistence = {
      listMessages: vi.fn(async () => savedMessages),
      appendMessage: vi.fn(async (m: FactoryMessageRecord) => {
        savedMessages.push(m);
        return m;
      }),
      listTasks: vi.fn(async () => existingTasks),
      updateTaskStatus: vi.fn(async ({ id, status }: { id: string; status: string }) => ({
        ...existingTasks[0],
        id,
        status,
      })),
    };

    const mockHarness = {
      searchEpisodicNotes: vi.fn(async () => []),
      hydrateCapabilities: vi.fn(async () => ({ nodes: [] })),
      packContext: vi.fn(async (req: { items: readonly { content: string }[] }) => ({
        prompt: req.items.map((i) => i.content).join('\n\n'),
        sections: [],
        total_tokens: 180,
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
            message: {
              role: 'assistant',
              content: JSON.stringify({
                reply: 'T-01 is currently in review. I reopened it for updates.',
                intent: 'status',
                newTasks: [],
                reopenTaskKeys: ['T-01'],
              }),
            },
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
      ],
    });

    const service = TestBed.inject(FactoryPmChatService);
    const project: FactoryProject = {
      id: 'proj-pm',
      title: 'Demo',
      brief: 'Demo app',
      preset: 'quick',
      modelId: 'test-model',
      computeMode: 'auto',
      status: 'running',
      currentPhase: 'coding',
      createdAt: 1,
      updatedAt: 1,
    };

    const res = await service.sendCustomerMessage({
      project,
      text: 'Regarding T-01 (Build Header): what is the status?',
      prd: null,
      blueprint: null,
      targetAgent: 'product_manager',
    });

    expect(res.pmMessage.sender).toBe('product_manager');
    expect(res.pmMessage.channel).toBe('product_manager');
    expect(res.customerMessage.channel).toBe('product_manager');
    expect(res.pmMessage.intent).toBe('status');
    expect(res.reopenedTasks.length).toBe(1);
    expect(res.pmMessage.linkedTaskIds).toEqual(['T-01']);
  });

  it('isolates BA and PM chat history and auto-compacts older turns into a rolling summary', async () => {
    const savedMessages: FactoryMessageRecord[] = [
      {
        id: 'ba-1',
        projectId: 'proj-compact',
        channel: 'business_analyst',
        sender: 'customer',
        content: 'BA_SECRET_REQUIREMENT: Must support offline IndexedDB sync.',
        linkedTaskIds: [],
        createdAt: 1,
      },
      {
        id: 'pm-1',
        projectId: 'proj-compact',
        channel: 'product_manager',
        sender: 'customer',
        content: 'PM turn 1: Check T-01 priority.',
        linkedTaskIds: [],
        createdAt: 2,
      },
      {
        id: 'pm-2',
        projectId: 'proj-compact',
        channel: 'product_manager',
        sender: 'product_manager',
        content: 'PM reply 1: T-01 is high priority.',
        linkedTaskIds: [],
        createdAt: 3,
      },
      {
        id: 'pm-3',
        projectId: 'proj-compact',
        channel: 'product_manager',
        sender: 'customer',
        content: 'PM turn 2: Mark T-02 blocked until API ready.',
        linkedTaskIds: [],
        createdAt: 4,
      },
      {
        id: 'pm-4',
        projectId: 'proj-compact',
        channel: 'product_manager',
        sender: 'product_manager',
        content: 'PM reply 2: Noted T-02 dependency.',
        linkedTaskIds: [],
        createdAt: 5,
      },
      {
        id: 'pm-5',
        projectId: 'proj-compact',
        channel: 'product_manager',
        sender: 'customer',
        content: 'PM turn 3: Keep T-03 in backlog.',
        linkedTaskIds: [],
        createdAt: 6,
      },
      {
        id: 'pm-6',
        projectId: 'proj-compact',
        channel: 'product_manager',
        sender: 'product_manager',
        content: 'PM reply 3: T-03 remains in backlog.',
        linkedTaskIds: [],
        createdAt: 7,
      },
    ];
    const savedArtifacts: Array<{
      id: string;
      projectId: string;
      kind: string;
      version: number;
      content: Record<string, unknown>;
      createdAt: number;
    }> = [];

    const mockPersistence = {
      listMessages: vi.fn(
        async (_projectId: string, _limit?: number, channel?: 'business_analyst' | 'product_manager') =>
          channel ? savedMessages.filter((m) => m.channel === channel) : savedMessages,
      ),
      appendMessage: vi.fn(async (m: FactoryMessageRecord) => {
        savedMessages.push(m);
        return m;
      }),
      listTasks: vi.fn(async () => []),
      listArtifacts: vi.fn(async () => savedArtifacts),
      upsertArtifact: vi.fn(async (art: (typeof savedArtifacts)[number]) => {
        const idx = savedArtifacts.findIndex((a) => a.id === art.id);
        if (idx >= 0) savedArtifacts[idx] = art;
        else savedArtifacts.push(art);
        return art;
      }),
    };

    const packedPrompts: string[] = [];
    const mockHarness = {
      searchEpisodicNotes: vi.fn(async () => []),
      hydrateCapabilities: vi.fn(async () => ({ nodes: [] })),
      packContext: vi.fn(async (req: { items: readonly { content: string }[] }) => {
        const prompt = req.items.map((i) => i.content).join('\n\n');
        packedPrompts.push(prompt);
        return {
          prompt,
          sections: [],
          total_tokens: 200,
          max_tokens: 5600,
          bucket_tokens: {},
          dropped_ids: [],
          truncated_ids: [],
        };
      }),
      upsertEpisodicNote: vi.fn(async () => undefined),
    };

    let llmCall = 0;
    const mockLlm = {
      ensureModelReady: vi.fn(async () => undefined),
      complete: vi.fn(async () => {
        llmCall++;
        // Call 1: auto-compaction turn for aged-out pm-1 & pm-2
        if (llmCall === 1) {
          return {
            id: 'compact-1',
            object: 'chat.completion',
            created: Date.now(),
            model: 'test-model',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: '- T-01 confirmed high priority by PM.',
                },
                finish_reason: 'stop',
              },
            ],
          };
        }
        // Call 2: actual PM response turn
        return {
          id: 'pm-resp',
          object: 'chat.completion',
          created: Date.now(),
          model: 'test-model',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  reply: 'All tasks tracked.',
                  intent: 'status',
                  newTasks: [],
                  reopenTaskKeys: [],
                }),
              },
              finish_reason: 'stop',
            },
          ],
        };
      }),
      flushConversation: vi.fn(async () => undefined),
    };

    TestBed.configureTestingModule({
      providers: [
        FactoryPmChatService,
        { provide: FactoryPersistenceService, useValue: mockPersistence },
        { provide: FactoryHarnessService, useValue: mockHarness },
        { provide: FactoryOrchestratorService, useValue: { isRunning: () => false, tasks: { set: vi.fn() } } },
        { provide: FACTORY_LLM_ADAPTER, useValue: mockLlm },
      ],
    });

    const service = TestBed.inject(FactoryPmChatService);
    const project: FactoryProject = {
      id: 'proj-compact',
      title: 'Compact Demo',
      brief: 'Demo app',
      preset: 'quick',
      modelId: 'test-model',
      computeMode: 'auto',
      status: 'running',
      currentPhase: 'coding',
      createdAt: 1,
      updatedAt: 1,
    };

    await service.sendCustomerMessage({
      project,
      text: 'Give me an update',
      prd: null,
      blueprint: null,
      targetAgent: 'product_manager',
    });

    // Compaction artifact was persisted for the PM channel
    expect(savedArtifacts.length).toBe(1);
    expect(savedArtifacts[0].kind).toBe('chat_compaction_pm');
    expect(savedArtifacts[0].content['summary']).toContain('T-01 confirmed high priority');

    // PM prompt received the compacted summary and did NOT leak BA channel messages
    const pmPrompt = packedPrompts[packedPrompts.length - 1];
    expect(pmPrompt).toContain('COMPACTED EARLIER PM CONVERSATION:');
    expect(pmPrompt).toContain('T-01 confirmed high priority');
    expect(pmPrompt).not.toContain('BA_SECRET_REQUIREMENT');
  });

  it('skips runtime TDD test derivation for TypeScript type-only modules while keeping runtime modules', () => {
    expect(isTypeOnlySourcePath('src/lib/types.ts')).toBe(true);
    expect(isTypeOnlySourcePath('src/types/menu.ts')).toBe(true);
    expect(isTypeOnlySourcePath('src/interfaces/menu.ts')).toBe(true);
    expect(isTypeOnlySourcePath('src/lib/coffee.types.ts')).toBe(true);
    expect(isTypeOnlySourcePath('src/lib/coffee.interface.ts')).toBe(true);
    expect(isTypeOnlySourcePath('src/lib/interfaces.ts')).toBe(true);
    expect(isTypeOnlySourcePath('src/env.d.ts')).toBe(true);
    expect(isTypeOnlySourcePath('src/lib/menu.ts')).toBe(false);
    expect(isTypeOnlySourcePath('src/components/Hero.tsx')).toBe(false);

    expect(deriveTestPathForSourceFile('src/lib/types.ts')).toBeNull();
    expect(deriveTestPathForSourceFile('src/types/menu.ts')).toBeNull();
    expect(deriveTestPathForSourceFile('src/interfaces/menu.ts')).toBeNull();
    expect(deriveTestPathForSourceFile('src/lib/coffee.types.ts')).toBeNull();
    expect(deriveTestPathForSourceFile('src/lib/coffee.interface.ts')).toBeNull();
    expect(deriveTestPathForSourceFile('src/lib/interfaces.ts')).toBeNull();
    expect(deriveTestPathForSourceFile('src/env.d.ts')).toBeNull();
    expect(deriveTestPathForSourceFile('src/app/layout.tsx')).toBeNull();
    expect(deriveTestPathForSourceFile('src/app/globals.css')).toBeNull();

    expect(deriveTestPathForSourceFile('src/lib/menu.ts')).toBe('src/lib/menu.test.ts');
    expect(deriveTestPathForSourceFile('src/components/Hero.tsx')).toBe('src/components/Hero.test.tsx');
  });

  it('detects impossible runtime assertions on erased TypeScript types/interfaces in QA specs', () => {
    const broken = `
      const { ContactInfo } = require('./types');
      expect(typeof ContactInfo).toBe('interface');
    `;
    const issues = findInvalidTypeRuntimeAssertions(broken);
    expect(issues.length).toBe(2);

    const valid = `
      import { getMenuItems } from './menu';
      expect(typeof getMenuItems).toBe('function');
    `;
    expect(findInvalidTypeRuntimeAssertions(valid)).toEqual([]);
  });
});
