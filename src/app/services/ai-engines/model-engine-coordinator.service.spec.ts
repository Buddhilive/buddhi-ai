import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { vi } from 'vitest';
import type { EngineErrorEvent, EngineLifecycleStatus } from './ai-engine.types';
import { BuiltInAiEngineService } from './built-in-ai-engine.service';
import { LiteRtLmEngineService } from './litert-lm-engine.service';
import { ModelEngineCoordinatorService } from './model-engine-coordinator.service';

function createStubEngine(engineId: 'built-in-ai' | 'litert-lm') {
  const status = signal<EngineLifecycleStatus>('idle');
  const activeModelId = signal<string | null>(null);
  const errors$ = new Subject<EngineErrorEvent>();

  return {
    engineId,
    status,
    activeModelId,
    errors$,
    chat: { completion: vi.fn() },
    initialize: vi.fn(async (modelId: string, _signal?: AbortSignal) => {
      status.set('ready');
      activeModelId.set(modelId);
    }),
    destroy: vi.fn(async () => {
      status.set('idle');
      activeModelId.set(null);
    }),
  };
}

describe('ModelEngineCoordinatorService', () => {
  it('destroys the inactive engine session before initializing the new engine on switch', async () => {
    const builtIn = createStubEngine('built-in-ai');
    const litert = createStubEngine('litert-lm');

    TestBed.configureTestingModule({
      providers: [
        ModelEngineCoordinatorService,
        { provide: BuiltInAiEngineService, useValue: builtIn },
        { provide: LiteRtLmEngineService, useValue: litert },
      ],
    });

    const coordinator = TestBed.inject(ModelEngineCoordinatorService);

    await coordinator.switchModel('gemini-nano-prompt');
    expect(builtIn.initialize).toHaveBeenCalledWith('gemini-nano-prompt', expect.any(AbortSignal));
    expect(coordinator.activeEngine()?.engineId).toBe('built-in-ai');
    expect(coordinator.isSwitching()).toBe(false);

    await coordinator.switchModel('litert-gemma-4-e2b-it');
    expect(builtIn.destroy).toHaveBeenCalledTimes(1);
    expect(litert.initialize).toHaveBeenCalledWith('litert-gemma-4-e2b-it', expect.any(AbortSignal));
    expect(coordinator.activeEngine()?.engineId).toBe('litert-lm');
    expect(coordinator.isSwitching()).toBe(false);
  });

  it('aborts superseded switch requests and unlocks UI even if initialization fails', async () => {
    const builtIn = createStubEngine('built-in-ai');
    const litert = createStubEngine('litert-lm');

    let rejectFirst!: (err: unknown) => void;
    litert.initialize.mockImplementationOnce(
      (_id: string, signal?: AbortSignal) =>
        new Promise<void>((_resolve, reject) => {
          rejectFirst = reject;
          signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        }),
    );

    TestBed.configureTestingModule({
      providers: [
        ModelEngineCoordinatorService,
        { provide: BuiltInAiEngineService, useValue: builtIn },
        { provide: LiteRtLmEngineService, useValue: litert },
      ],
    });

    const coordinator = TestBed.inject(ModelEngineCoordinatorService);

    const firstSwitch = coordinator.switchModel('litert-gemma-4-e2b-it');
    expect(coordinator.isSwitching()).toBe(true);

    const secondSwitch = coordinator.switchModel('gemini-nano-prompt');
    await secondSwitch;
    await firstSwitch.catch(() => {});

    expect(coordinator.activeEngine()?.engineId).toBe('built-in-ai');
    expect(coordinator.isSwitching()).toBe(false);
    expect(rejectFirst).toBeDefined();
  });

  it('clears isSwitching when target engine throws an initialization error', async () => {
    const builtIn = createStubEngine('built-in-ai');
    const litert = createStubEngine('litert-lm');
    litert.initialize.mockRejectedValueOnce(new Error('WebGPU failed'));

    TestBed.configureTestingModule({
      providers: [
        ModelEngineCoordinatorService,
        { provide: BuiltInAiEngineService, useValue: builtIn },
        { provide: LiteRtLmEngineService, useValue: litert },
      ],
    });

    const coordinator = TestBed.inject(ModelEngineCoordinatorService);

    await coordinator.switchModel('litert-gemma-4-e2b-it');
    expect(coordinator.isSwitching()).toBe(false);
    expect(coordinator.activeEngine()).toBeNull();
  });

  it('ensureEngineReady initializes and returns target engine or throws descriptive error on failure', async () => {
    const builtIn = createStubEngine('built-in-ai');
    const litert = createStubEngine('litert-lm');
    litert.initialize.mockRejectedValueOnce(new Error('No cached weights'));

    TestBed.configureTestingModule({
      providers: [
        ModelEngineCoordinatorService,
        { provide: BuiltInAiEngineService, useValue: builtIn },
        { provide: LiteRtLmEngineService, useValue: litert },
      ],
    });

    const coordinator = TestBed.inject(ModelEngineCoordinatorService);

    const ready = await coordinator.ensureEngineReady('gemini-nano-prompt');
    expect(ready.engineId).toBe('built-in-ai');

    await expect(coordinator.ensureEngineReady('litert-gemma-4-e2b-it')).rejects.toThrow(
      'No cached weights',
    );
  });
});
