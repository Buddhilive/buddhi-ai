import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { buildFactoryLivePreview } from '../../services/software-factory/factory-live-preview.utils';
import {
  buildKanbanTasksFromBlueprint,
  buildPmChatPackItems,
  parsePmChatResponse,
} from '../../services/software-factory/factory-protocol';
import { buildNextJsStarterFiles } from '../../services/software-factory/factory-nextjs-starter';
import type {
  FactoryBlueprintDag,
  FactoryFileRecord,
  FactoryMessageRecord,
  FactoryProject,
  FactoryTaskRecord,
} from '../../services/software-factory/factory.types';
import { runBrowserTypecheck } from '../../services/webcontainer/browser-ts-compiler';
import type { WebContainerWasmKernelLike } from '../../services/webcontainer/webcontainer-wasm-bridge';
import { FactoryKanbanBoardComponent } from './components/factory-kanban-board.component';
import { FactoryPmChatComponent } from './components/factory-pm-chat.component';
import { FactoryWorkbenchComponent } from './components/factory-workbench.component';

describe('Software Factory Revamp (PM Chat, Kanban, Side-Panel Plan Gate & Next.js Browser Preview)', () => {
  const sampleProject: FactoryProject = {
    id: 'proj-revamp',
    title: 'Next.js Task App',
    brief: 'Build a Next.js 16 task manager with Tailwind CSS',
    preset: 'quick',
    modelId: 'litert-gemma-4-e4b-it',
    computeMode: 'auto',
    status: 'waiting_plan',
    currentPhase: 'plan_gate',
    createdAt: 1000,
    updatedAt: 1000,
  };

  const sampleBlueprint: FactoryBlueprintDag = {
    files: [
      {
        path: 'src/lib/tasks.ts',
        language: 'typescript',
        purpose: 'Task store helpers',
        dependencies: [],
        exports: ['createTask'],
      },
      {
        path: 'src/app/page.tsx',
        language: 'tsx',
        purpose: 'Main task board UI',
        dependencies: ['src/lib/tasks.ts'],
      },
    ],
    interfaces: ['export interface Task { id: string; title: string; }'],
    verificationCommand: 'npx tsc --noEmit',
    decisions: ['Use Next.js 16 App Router'],
  };

  it('decomposes Blueprint DAG into PM Kanban tasks + final QA task', () => {
    const tasks = buildKanbanTasksFromBlueprint({
      projectId: sampleProject.id,
      blueprint: sampleBlueprint,
    });
    expect(tasks.length).toBe(3);
    expect(tasks[0].displayKey).toBe('T-01');
    expect(tasks[0].linkedFilePaths).toEqual(['src/lib/tasks.ts']);
    expect(tasks[1].displayKey).toBe('T-02');
    expect(tasks[1].dependsOnTaskIds).toEqual([tasks[0].id]);
    expect(tasks[2].phase).toBe('verification');
    expect(tasks[2].assigneeRole).toBe('qa_engineer');
  });

  it('parses structured PM Chat JSON responses into new Kanban tasks and reopened keys', () => {
    const raw = JSON.stringify({
      reply: 'Added a dark mode toggle task to the Kanban board.',
      intent: 'change_request',
      customerInstruction: 'Always support dark mode toggle in header',
      newTasks: [
        {
          title: 'Add Dark Mode Toggle',
          description: 'Create ThemeToggle client component',
          priority: 'high',
          filePath: 'src/components/ThemeToggle.tsx',
          language: 'tsx',
          acceptanceCriteria: ['Toggles dark class on html'],
        },
      ],
      reopenTaskKeys: ['T-02'],
      shouldRunPendingTasks: true,
    });

    const parsed = parsePmChatResponse(raw);
    expect(parsed.intent).toBe('change_request');
    expect(parsed.newTasks.length).toBe(1);
    expect(parsed.newTasks[0].filePath).toBe('src/components/ThemeToggle.tsx');
    expect(parsed.reopenTaskKeys).toEqual(['T-02']);
    expect(parsed.shouldRunPendingTasks).toBe(true);

    const packItems = buildPmChatPackItems({
      project: sampleProject,
      prd: null,
      blueprint: sampleBlueprint,
      tasks: [],
      recentMessages: [],
      customerMessage: 'Add dark mode',
      episodicText: '',
      capabilitiesText: '',
    });
    expect(packItems.some((i) => i.bucket === 'sop')).toBe(true);
    expect(packItems.some((i) => i.bucket === 'working')).toBe(true);
  });

  it('renders Plan Gate inside the right-hand FactoryWorkbenchComponent Plan tab', () => {
    TestBed.configureTestingModule({
      imports: [FactoryWorkbenchComponent],
    });
    const fixture = TestBed.createComponent(FactoryWorkbenchComponent);
    fixture.componentRef.setInput('activeTab', 'plan');
    fixture.componentRef.setInput('planGateMode', 'plan_gate');
    fixture.componentRef.setInput('planAttention', true);
    fixture.componentRef.setInput('blueprint', sampleBlueprint);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Phase 2.5 Plan Gate');
    expect(text).toContain('Approve & Build');
  });

  it('renders Kanban columns and emits Ask PM and file selection from FactoryKanbanBoardComponent', () => {
    TestBed.configureTestingModule({
      imports: [FactoryKanbanBoardComponent],
    });
    const fixture = TestBed.createComponent(FactoryKanbanBoardComponent);
    const tasks: FactoryTaskRecord[] = [
      {
        id: 't1',
        projectId: sampleProject.id,
        displayKey: 'T-01',
        title: 'Implement src/app/page.tsx',
        description: 'Main page',
        status: 'in_progress',
        priority: 'high',
        assigneeRole: 'engineer',
        phase: 'coding',
        linkedFilePaths: ['src/app/page.tsx'],
        dependsOnTaskIds: [],
        acceptanceCriteria: [],
        qaAttempts: 0,
        position: 0,
        createdAt: 1000,
        updatedAt: 1000,
      },
    ];
    fixture.componentRef.setInput('tasks', tasks);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('T-01');
    expect(text).toContain('In Progress');

    const askSpy = vi.fn();
    fixture.componentInstance.askPmAboutTask.subscribe(askSpy);
    const askBtn = Array.from(
      fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
    ).find((b) => b.textContent?.includes('Ask PM'));
    expect(askBtn).toBeTruthy();
    askBtn!.click();
    expect(askSpy).toHaveBeenCalledWith(tasks[0]);
  });

  it('renders Customer <-> PM Chat messages and emits sendMessage', () => {
    TestBed.configureTestingModule({
      imports: [FactoryPmChatComponent],
    });
    const fixture = TestBed.createComponent(FactoryPmChatComponent);
    const messages: FactoryMessageRecord[] = [
      {
        id: 'm1',
        projectId: sampleProject.id,
        sender: 'product_manager',
        intent: 'change_request',
        content: 'Created task T-03 for dark mode.',
        linkedTaskIds: ['T-03'],
        createdAt: 1000,
      },
    ];
    fixture.componentRef.setInput('activeAgent', 'product_manager');
    fixture.componentRef.setInput('messages', messages);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Created task T-03');
    expect(fixture.nativeElement.textContent).toContain('T-03');

    const sendSpy = vi.fn();
    fixture.componentInstance.sendMessage.subscribe(sendSpy);
    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = 'Add priority filter';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit'));
    expect(sendSpy).toHaveBeenCalledWith('Add priority filter');
  });

  it('detects Next.js 16 App Router preview mode and passes browser TypeScript check on starter', () => {
    const starter = buildNextJsStarterFiles('Demo Next App');
    const records: FactoryFileRecord[] = starter.map((f, i) => ({
      id: `f-${i}`,
      projectId: sampleProject.id,
      path: f.path,
      language: f.language,
      content: f.content,
      astStatus: 'valid',
      verified: false,
      updatedAt: 1000,
    }));

    const preview = buildFactoryLivePreview(records);
    expect(preview.mode).toBe('nextjs-app');
    expect(preview.entryPath).toBe('src/app/page.tsx');
    expect(preview.srcdoc).toContain('Next.js 16 Live Preview');

    // Run zero-network browser typechecker against starter VFS
    const fakeKernel = {
      snapshotWorkspaceFiles: () =>
        starter.map((f) => ({ path: `/workspace/${f.path}`, content: f.content })),
      exists: (p: string) => p === '/workspace/package.json',
      readFile: () =>
        new TextEncoder().encode(starter.find((f) => f.path === 'package.json')!.content),
    } as unknown as WebContainerWasmKernelLike;

    const tcRes = runBrowserTypecheck(fakeKernel);
    expect(tcRes.exitCode).toBe(0);
    expect(tcRes.diagnostics).toEqual([]);
  });
});
