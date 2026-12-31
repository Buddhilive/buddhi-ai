import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { reconstructTracesFromHistory } from '../../../services/software-factory/factory-trace.utils';
import type {
  FactoryMessageRecord,
  FactoryTrace,
  FactoryTurnTelemetry,
} from '../../../services/software-factory/factory.types';
import { FactoryPmChatComponent } from './factory-pm-chat.component';
import { FactoryTracePanelComponent } from './factory-trace-panel.component';

describe('Software Factory Redesigned Chat UI & Trace Panel', () => {
  it('renders specialized angular.lk AI Elements for BA, Architect, PM, Engineer, QA, and Checkpoints', () => {
    TestBed.configureTestingModule({
      imports: [FactoryPmChatComponent],
    });
    const fixture = TestBed.createComponent(FactoryPmChatComponent);

    const messages: FactoryMessageRecord[] = [
      {
        id: 'm-ba',
        projectId: 'p1',
        sender: 'business_analyst',
        intent: 'prd_draft',
        content: 'Drafted the PRD after researching your Knowledge Base.',
        linkedTaskIds: [],
        meta: {
          requirementFolder: '001-task-app',
          researchSources: ['KB: Architecture Guide'],
          toolCalls: [
            {
              id: 'tc-1',
              tool: 'search_knowledge_base',
              label: 'Knowledge Base Search',
              state: 'output-available',
              input: { query: 'task app' },
              output: { sources: ['KB: Architecture Guide'] },
            },
          ],
          prdDraft: {
            goals: ['Ship responsive task board'],
            userStories: ['As a user, I can add tasks'],
            acceptanceCriteria: ['Tasks persist in state'],
            constraints: [],
          },
          prdStatus: 'draft',
          traceId: 'trace-ba-1',
        },
        createdAt: 1000,
      },
      {
        id: 'm-arch',
        projectId: 'p1',
        sender: 'architect',
        intent: 'architecture_plan',
        content: 'Designed a 2-file Blueprint DAG.',
        linkedTaskIds: [],
        meta: {
          blueprintSummary: {
            files: [
              {
                path: 'src/app/page.tsx',
                language: 'tsx',
                purpose: 'Main task board UI',
                dependencies: [],
              },
            ],
            interfaces: [],
            verificationCommand: 'npx tsc --noEmit',
            decisions: ['App Router'],
          },
        },
        createdAt: 2000,
      },
      {
        id: 'm-pm',
        projectId: 'p1',
        sender: 'product_manager',
        intent: 'task_breakdown',
        content: 'Created Kanban tasks.',
        linkedTaskIds: ['T-01'],
        meta: {
          taskItems: [
            {
              displayKey: 'T-01',
              title: 'Build main page',
              status: 'todo',
              priority: 'high',
              filePaths: ['src/app/page.tsx'],
            },
          ],
        },
        createdAt: 3000,
      },
      {
        id: 'm-qa',
        projectId: 'p1',
        sender: 'qa_engineer',
        intent: 'qa_report',
        content: 'Verification passed.',
        linkedTaskIds: [],
        meta: {
          qaSummary: {
            tier: 'webcontainer',
            status: 'verified',
            verified: true,
            exitCode: 0,
            attempts: 1,
            stdout: 'OK',
            stderr: '',
            updatedAt: 4000,
          },
        },
        createdAt: 4000,
      },
      {
        id: 'm-cp',
        projectId: 'p1',
        sender: 'system',
        intent: 'checkpoint',
        content: 'Build completed.',
        linkedTaskIds: [],
        meta: { checkpointPhase: 'completed', traceId: 'trace-done' },
        createdAt: 5000,
      },
    ];

    fixture.componentRef.setInput('messages', messages);
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    // Default BA channel shows BA elements only and excludes QA / pipeline clutter
    expect(host.querySelector('lk-tool')).toBeTruthy();
    expect(host.querySelector('lk-sources')).toBeTruthy();
    expect(host.querySelector('lk-plan')).toBeTruthy();
    expect(host.querySelector('lk-confirmation')).toBeTruthy();
    expect(host.querySelector('lk-test-results')).toBeNull();
    expect(host.querySelector('lk-subagent')).toBeNull();
    expect(host.querySelector('lk-task')).toBeNull();
    expect(host.querySelector('lk-checkpoint')).toBeNull();

    // Switching to 'all' renders every specialized element
    fixture.componentRef.setInput('activeAgent', 'all');
    fixture.detectChanges();
    expect(host.querySelector('lk-subagent')).toBeTruthy();
    expect(host.querySelector('lk-task')).toBeTruthy();
    expect(host.querySelector('lk-task-item-file')).toBeTruthy();
    expect(host.querySelector('lk-test-results')).toBeTruthy();
    expect(host.querySelector('lk-checkpoint')).toBeTruthy();

    const approveSpy = vi.fn();
    fixture.componentInstance.approvePrd.subscribe(approveSpy);
    const approveBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Approve PRD'),
    );
    expect(approveBtn).toBeTruthy();
    approveBtn!.click();
    expect(approveSpy).toHaveBeenCalledTimes(1);

    const openFileSpy = vi.fn();
    fixture.componentInstance.openFile.subscribe(openFileSpy);
    const fileChipBtn = host.querySelector('lk-task-item-file')?.closest('button');
    expect(fileChipBtn).toBeTruthy();
    fileChipBtn!.click();
    expect(openFileSpy).toHaveBeenCalledWith('src/app/page.tsx');
  });

  it('renders FactoryTracePanelComponent with role/error filters and 8K context pack budget bar', () => {
    TestBed.configureTestingModule({
      imports: [FactoryTracePanelComponent],
    });
    const fixture = TestBed.createComponent(FactoryTracePanelComponent);

    const traces: FactoryTrace[] = [
      {
        id: 't-ba',
        projectId: 'p1',
        name: 'BA Chat: Draft PRD',
        phase: 'requirements',
        role: 'business_analyst',
        status: 'success',
        startedAt: '2026-12-29T04:00:00.000Z',
        durationMs: 420,
        inputTokens: 2400,
        outputTokens: 320,
        spans: [
          {
            id: 'sp-pack',
            kind: 'context_pack',
            name: 'U-Curve Context Pack (2400 / 5600 tok)',
            role: 'business_analyst',
            phase: 'requirements',
            status: 'success',
            startedAt: '2026-12-29T04:00:00.000Z',
            durationMs: 12,
            metadata: {
              packBudget: {
                maxTokens: 5600,
                totalTokens: 2400,
                sop: 400,
                capabilities: 500,
                episodic: 200,
                astBlueprint: 600,
                working: 700,
                droppedCount: 0,
                truncatedCount: 0,
              },
            },
          },
        ],
      },
      {
        id: 't-qa',
        projectId: 'p1',
        name: 'Verification & QA · QA Engineer',
        phase: 'verification',
        role: 'qa_engineer',
        status: 'error',
        startedAt: '2026-12-29T04:01:00.000Z',
        durationMs: 950,
        error: 'TypeScript check failed',
        spans: [],
      },
    ];

    fixture.componentRef.setInput('traces', traces);
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('BA Chat: Draft PRD');
    expect(host.textContent).toContain('Verification & QA');

    // Click Errors filter -> only QA error trace remains
    const errBtn = host.querySelector('[data-testid="factory-trace-filter-errors"]') as HTMLButtonElement;
    errBtn.click();
    fixture.detectChanges();
    expect(host.textContent).toContain('TypeScript check failed');
    expect(host.textContent).not.toContain('BA Chat: Draft PRD');

    // Reset to All and select context_pack span -> 8K pack budget bar renders
    const allBtn = host.querySelector('[data-testid="factory-trace-filter-all"]') as HTMLButtonElement;
    allBtn.click();
    fixture.detectChanges();
    const packNode = host.querySelector('[data-node-id="sp-pack"]') as HTMLElement;
    expect(packNode).toBeTruthy();
    packNode.click();
    fixture.detectChanges();
    expect(host.querySelector('[data-testid="factory-pack-budget-bar"]')).toBeTruthy();
    expect(host.textContent).toContain('2400 / 5600 tok');
  });

  it('reconstructs historical traces from persisted turn telemetry', () => {
    const metrics: FactoryTurnTelemetry[] = [
      {
        id: 'm1',
        projectId: 'p1',
        phase: 'coding',
        role: 'engineer',
        inputTokens: 3100,
        outputTokens: 450,
        prefillMs: 300,
        decodeMs: 1500,
        rlmDepth: 1,
        createdAt: 10_000,
      },
    ];
    const reconstructed = reconstructTracesFromHistory({
      projectId: 'p1',
      turnMetrics: metrics,
      checkpoints: [],
      modelId: 'litert-gemma-4-e4b-it',
    });
    expect(reconstructed.length).toBe(1);
    expect(reconstructed[0].phase).toBe('coding');
    expect(reconstructed[0].spans.length).toBe(1);
    expect(reconstructed[0].outputTokens).toBe(450);
  });
});
