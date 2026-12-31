import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { LkSidebarService } from '../../services/sidebar.service';
import { FactoryOrchestratorService } from '../../services/software-factory/factory-orchestrator.service';
import { FactoryPersistenceService } from '../../services/software-factory/factory-persistence.service';
import {
  FACTORY_DEFAULT_MODEL_ID,
  type FactoryBlueprintDag,
  type FactoryFileRecord,
  type FactoryOrchestratorEvent,
  type FactoryPackResult,
  type FactoryProject,
  type FactoryTurnTelemetry,
  type SandboxHealthSummary,
} from '../../services/software-factory/factory.types';
import { SandboxBridgeService } from '../../services/software-factory/sandbox-bridge.service';
import { FactoryPlanGateComponent } from './components/factory-plan-gate.component';
import { findFactoryGridPath } from './components/factory-simulation-canvas.component';
import { FactoryWhiteboardComponent } from './components/factory-whiteboard.component';
import { FactoryWorkbenchComponent } from './components/factory-workbench.component';
import { FactoryNewProjectPageComponent } from './factory-new-project-page.component';
import { FactoryWorkspacePageComponent } from './factory-workspace-page.component';
import { signal } from '@angular/core';

describe('Phase 5 Software Factory UI Components', () => {
  describe('findFactoryGridPath (2D A* pathfinding)', () => {
    it('returns an empty path when start equals goal', () => {
      expect(findFactoryGridPath({ col: 8, row: 7 }, { col: 8, row: 7 })).toEqual([]);
    });

    it('finds a contiguous 4-directional path from PM desk to foreground approval desk', () => {
      const path = findFactoryGridPath({ col: 5, row: 6 }, { col: 10, row: 11 });
      expect(path.length).toBeGreaterThan(0);
      expect(path[path.length - 1]).toEqual({ col: 10, row: 11 });
      // Every step must be orthogonal (Manhattan distance 1)
      let prev = { col: 5, row: 6 };
      for (const step of path) {
        const dist = Math.abs(step.col - prev.col) + Math.abs(step.row - prev.row);
        expect(dist).toBe(1);
        prev = step;
      }
    });
  });

  describe('FactoryWhiteboardComponent', () => {
    it('renders 8K context budget, >70% warning, tok/s, and Sandbox tier pill', () => {
      TestBed.configureTestingModule({
        imports: [FactoryWhiteboardComponent],
      });
      const fixture = TestBed.createComponent(FactoryWhiteboardComponent);

      const pack: FactoryPackResult = {
        prompt: '',
        sections: [],
        total_tokens: 5800,
        max_tokens: 5600,
        bucket_tokens: {
          sop: 600,
          capabilities: 700,
          episodic: 300,
          ast_blueprint: 1700,
          working: 2500,
        },
        dropped_ids: [],
        truncated_ids: [],
      };
      const telemetry: FactoryTurnTelemetry = {
        id: 't1',
        projectId: 'p1',
        phase: 'coding',
        role: 'engineer',
        inputTokens: 4000,
        outputTokens: 400,
        prefillMs: 1000,
        decodeMs: 20000,
        rlmDepth: 1,
        createdAt: Date.now(),
      };
      const health: SandboxHealthSummary = {
        status: 'ready',
        bridgeUrl: 'http://localhost:8080',
        dockerConnected: true,
        services: [],
        opensandboxReady: true,
        crawl4aiReady: false,
        searxngReady: false,
        checkedAt: Date.now(),
      };

      fixture.componentRef.setInput('phase', 'coding');
      fixture.componentRef.setInput('packResult', pack);
      fixture.componentRef.setInput('telemetry', telemetry);
      fixture.componentRef.setInput('sandboxHealth', health);
      fixture.detectChanges();

      const text = fixture.nativeElement.textContent as string;
      expect(text).toContain('5800 / 8000 tok');
      expect(text).toContain('>70% active cap');
      expect(text).toContain('4000 pref');
      expect(text).toContain('20.0 dec tok/s');
      expect(text).toContain('RLM d1');
      expect(text).toContain('Browser WebContainer');

      const refreshSpy = vi.fn();
      fixture.componentInstance.refreshSandbox.subscribe(refreshSpy);
      const pillBtn = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
      pillBtn.click();
      expect(refreshSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('FactoryPlanGateComponent', () => {
    const sampleDag: FactoryBlueprintDag = {
      files: [
        { path: 'src/types.ts', language: 'typescript', purpose: 'Core types', dependencies: [] },
        {
          path: 'src/store.ts',
          language: 'typescript',
          purpose: 'State store',
          dependencies: ['src/types.ts'],
        },
      ],
      interfaces: ['export interface Store'],
      verificationCommand: 'vitest run',
      decisions: ['Use immutable state'],
    };

    it('supports reordering, removing, adding files and emits pruned Blueprint on approve', () => {
      TestBed.configureTestingModule({
        imports: [FactoryPlanGateComponent],
      });
      const fixture = TestBed.createComponent(FactoryPlanGateComponent);
      fixture.componentRef.setInput('mode', 'plan_gate');
      fixture.componentRef.setInput('blueprint', sampleDag);
      fixture.detectChanges();

      const approveSpy = vi.fn();
      fixture.componentInstance.approvePlan.subscribe(approveSpy);

      // Remove first file (src/types.ts) -> src/store.ts should have dangling dependency pruned
      const removeButtons = fixture.nativeElement.querySelectorAll(
        'button[aria-label="Remove file"]',
      ) as NodeListOf<HTMLButtonElement>;
      expect(removeButtons.length).toBe(2);
      removeButtons[0].click();
      fixture.detectChanges();

      const approveBtn = Array.from(
        fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
      ).find((b) => b.textContent?.includes('Approve & Build'));
      expect(approveBtn).toBeTruthy();
      approveBtn!.click();

      expect(approveSpy).toHaveBeenCalledTimes(1);
      const emitted = approveSpy.mock.calls[0][0] as FactoryBlueprintDag;
      expect(emitted.files.map((f) => f.path)).toEqual(['src/store.ts']);
      expect(emitted.files[0].dependencies).toEqual([]);
      expect(emitted.verificationCommand).toBe('vitest run');
    });

    it('renders QA stall mode directing errors to Developer without Continue to Docs button', () => {
      TestBed.configureTestingModule({
        imports: [FactoryPlanGateComponent],
      });
      const fixture = TestBed.createComponent(FactoryPlanGateComponent);
      fixture.componentRef.setInput('mode', 'qa_stall');
      fixture.componentRef.setInput('pauseReason', 'Max QA retries reached');
      fixture.detectChanges();

      const sendToDevSpy = vi.fn();
      fixture.componentInstance.sendToDeveloperRequested.subscribe(sendToDevSpy);

      const buttons = Array.from(
        fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
      );
      expect(buttons.find((b) => b.textContent?.includes('Continue to Docs'))).toBeUndefined();

      const input = fixture.nativeElement.querySelector('#qa-dev-note') as HTMLInputElement;
      input.value = 'Fix missing Header import';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      const devBtn = buttons.find((b) => b.textContent?.includes('Send to Developer to Fix'));
      expect(devBtn).toBeTruthy();
      devBtn!.click();
      expect(sendToDevSpy).toHaveBeenCalledWith('Fix missing Header import');
    });
  });

  describe('FactoryWorkbenchComponent', () => {
    it('displays VFS files, offers Live Preview instead of raw zip download, and renders sandboxed iframe', () => {
      TestBed.configureTestingModule({
        imports: [FactoryWorkbenchComponent],
      });
      const fixture = TestBed.createComponent(FactoryWorkbenchComponent);

      const files: FactoryFileRecord[] = [
        {
          id: 'f1',
          projectId: 'p1',
          path: 'index.html',
          language: 'html',
          content: '<!doctype html><html><body><h1>Live App</h1></body></html>',
          astStatus: 'valid',
          verified: true,
          updatedAt: Date.now(),
        },
        {
          id: 'f2',
          projectId: 'p1',
          path: 'src/index.ts',
          language: 'typescript',
          content: 'export const answer = 42;\n',
          astStatus: 'valid',
          verified: true,
          updatedAt: Date.now(),
        },
      ];
      fixture.componentRef.setInput('files', files);
      fixture.componentRef.setInput('activeTab', 'files');
      fixture.detectChanges();

      const text = fixture.nativeElement.textContent as string;
      expect(text).toContain('index.html');
      expect(text).toContain('AST: valid');
      expect(text).toContain('Verified');
      expect(text).not.toContain('Export .zip');

      const tabSpy = vi.fn();
      fixture.componentInstance.tabChange.subscribe(tabSpy);
      const previewBtn = Array.from(
        fixture.nativeElement.querySelectorAll('button[role="tab"]') as NodeListOf<HTMLButtonElement>,
      ).find((b) => b.textContent?.includes('Preview'));
      expect(previewBtn).toBeTruthy();
      previewBtn!.click();
      expect(tabSpy).toHaveBeenCalledWith('preview');

      // Switch to preview tab and verify sandboxed iframe renders with srcdoc
      fixture.componentRef.setInput('activeTab', 'preview');
      fixture.detectChanges();
      const iframe = fixture.nativeElement.querySelector('iframe') as HTMLIFrameElement | null;
      expect(iframe).toBeTruthy();
      expect(iframe!.getAttribute('sandbox')).toBe('allow-scripts allow-forms allow-modals');
      expect(iframe!.srcdoc).toContain('<h1>Live App</h1>');
    });
  });

  describe('FactoryNewProjectPageComponent', () => {
    it('defaults to Gemma 4 E4B and displays warning when E2B is selected', async () => {
      const persistenceMock = {
        upsertProject: vi.fn().mockResolvedValue(undefined),
        upsertFile: vi.fn().mockResolvedValue(undefined),
      };

      TestBed.configureTestingModule({
        imports: [FactoryNewProjectPageComponent],
        providers: [
          provideRouter([]),
          LkSidebarService,
          { provide: FactoryPersistenceService, useValue: persistenceMock },
        ],
      });

      const fixture = TestBed.createComponent(FactoryNewProjectPageComponent);
      fixture.detectChanges();

      const select = fixture.nativeElement.querySelector(
        '#factory-model-select',
      ) as HTMLSelectElement;
      expect(select.value).toBe(FACTORY_DEFAULT_MODEL_ID);
      expect(fixture.nativeElement.textContent).not.toContain('Gemma 4 E2B is recommended only');

      select.value = 'litert-gemma-4-e2b-it';
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain('Gemma 4 E2B is recommended only');

      const router = TestBed.inject(Router);
      const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

      const titleInput = fixture.nativeElement.querySelector(
        '#factory-title-input',
      ) as HTMLInputElement;
      titleInput.value = 'Demo App';
      titleInput.dispatchEvent(new Event('input'));

      // Initial prompt/brief input should no longer be rendered at project creation
      expect(fixture.nativeElement.querySelector('#factory-brief-input')).toBeNull();
      fixture.detectChanges();

      const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
      form.dispatchEvent(new Event('submit'));
      await fixture.whenStable();

      expect(persistenceMock.upsertProject).toHaveBeenCalledTimes(1);
      expect(persistenceMock.upsertProject).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Demo App', brief: '' }),
      );
      expect(navSpy).toHaveBeenCalledWith(['/app/factory/project', expect.any(String)]);
    });
  });

  describe('FactoryWorkspacePageComponent active-run guard', () => {
    it('opens LkAlertDialog and pauses orchestrator when leaving during an active run', async () => {
      const sampleProject: FactoryProject = {
        id: 'proj-1',
        title: 'Test Factory',
        brief: 'Build a counter',
        preset: 'quick',
        modelId: FACTORY_DEFAULT_MODEL_ID,
        computeMode: 'auto',
        status: 'running',
        currentPhase: 'coding',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      const isRunningSig = signal(true);
      const pauseSpy = vi.fn(() => isRunningSig.set(false));

      const orchestratorMock = {
        activeProject: signal<FactoryProject | null>(sampleProject),
        phase: signal('coding'),
        status: signal('running'),
        activeRole: signal('engineer'),
        currentFilePath: signal('src/index.ts'),
        isTurnActive: signal(true),
        isRunning: isRunningSig,
        lastPackResult: signal(null),
        lastTelemetry: signal(null),
        streamingText: signal(''),
        consoleLogs: signal([]),
        prd: signal(null),
        blueprint: signal(null),
        qaReport: signal(null),
        pauseReason: signal(null),
        errorMessage: signal(null),
        events$: new Subject<FactoryOrchestratorEvent>().asObservable(),
        pause: pauseSpy,
        startProject: vi.fn(),
        resumeProject: vi.fn(),
        approvePlan: vi.fn(),
        revisePlan: vi.fn(),
        continueToDocumentation: vi.fn(),
      };

      const persistenceMock = {
        getProject: vi.fn().mockResolvedValue(sampleProject),
        listFiles: vi.fn().mockResolvedValue([]),
        listCheckpoints: vi.fn().mockResolvedValue([]),
        listArtifacts: vi.fn().mockResolvedValue([]),
        listTurnMetrics: vi.fn().mockResolvedValue([]),
      };

      const sandboxMock = {
        health: signal(null),
        isSandboxReady: signal(false),
        checkHealth: vi.fn().mockResolvedValue(null),
      };

      TestBed.configureTestingModule({
        imports: [FactoryWorkspacePageComponent],
        providers: [
          provideRouter([]),
          LkSidebarService,
          {
            provide: ActivatedRoute,
            useValue: {
              snapshot: {
                paramMap: convertToParamMap({ id: 'proj-1' }),
                queryParamMap: convertToParamMap({}),
              },
            },
          },
          { provide: FactoryOrchestratorService, useValue: orchestratorMock },
          { provide: FactoryPersistenceService, useValue: persistenceMock },
          { provide: SandboxBridgeService, useValue: sandboxMock },
        ],
      });

      const fixture = TestBed.createComponent(FactoryWorkspacePageComponent);
      fixture.detectChanges();

      const pendingDecision = fixture.componentInstance.canDeactivateFactory();
      expect(pendingDecision).toBeInstanceOf(Promise);
      fixture.detectChanges();

      // Confirm "Pause & Leave"
      (fixture.componentInstance as unknown as { resolveLeaveDialog(allow: boolean): void }).resolveLeaveDialog(
        true,
      );
      const allowed = await pendingDecision;
      expect(allowed).toBe(true);
      expect(pauseSpy).toHaveBeenCalledTimes(1);

      // Once paused, leaving is immediately allowed
      expect(fixture.componentInstance.canDeactivateFactory()).toBe(true);
    });
  });
});
