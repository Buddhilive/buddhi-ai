import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { merge } from 'rxjs';
import { MODEL_CATALOG } from '../model-catalog';
import type { EngineLifecycleStatus, ModelInferenceEngine } from './ai-engine.types';
import { BuiltInAiEngineService } from './built-in-ai-engine.service';
import { LiteRtLmEngineService } from './litert-lm-engine.service';

@Injectable({ providedIn: 'root' })
export class ModelEngineCoordinatorService {
  private readonly builtInEngine = inject(BuiltInAiEngineService);
  private readonly litertEngine = inject(LiteRtLmEngineService);
  private readonly destroyRef = inject(DestroyRef);

  readonly activeEngine = signal<ModelInferenceEngine | null>(null);
  readonly activeModelId = signal<string | null>(null);
  readonly isSwitching = signal<boolean>(false);
  readonly switchingMessage = signal<string | null>(null);

  readonly engineStatus = computed<EngineLifecycleStatus>(() => {
    if (this.isSwitching()) return 'initializing';
    return this.activeEngine()?.status() ?? 'idle';
  });

  readonly errors$ = merge(this.builtInEngine.errors$, this.litertEngine.errors$);

  private switchSequence = 0;
  private activeAbortController: AbortController | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.activeAbortController?.abort();
      void this.destroyActiveEngine();
    });
  }

  async switchModel(modelId: string): Promise<void> {
    const targetEngine = this.resolveEngineForModel(modelId);
    if (!targetEngine) return;

    const currentEngine = this.activeEngine();
    if (
      currentEngine === targetEngine &&
      targetEngine.status() === 'ready' &&
      targetEngine.activeModelId() === modelId &&
      !this.isSwitching()
    ) {
      return;
    }

    const seq = ++this.switchSequence;
    this.activeAbortController?.abort();
    const controller = new AbortController();
    this.activeAbortController = controller;

    const modelName = MODEL_CATALOG.find((m) => m.id === modelId)?.name ?? modelId;
    this.isSwitching.set(true);
    this.switchingMessage.set(`Initializing ${modelName}…`);

    try {
      if (currentEngine && currentEngine !== targetEngine) {
        await currentEngine.destroy();
      } else if (currentEngine && currentEngine.activeModelId() !== modelId) {
        await currentEngine.destroy();
      }

      if (controller.signal.aborted || seq !== this.switchSequence) return;

      await targetEngine.initialize(modelId, controller.signal);

      if (seq === this.switchSequence) {
        this.activeEngine.set(targetEngine);
        this.activeModelId.set(modelId);
      }
    } catch (err) {
      if (seq === this.switchSequence && !(err instanceof DOMException && err.name === 'AbortError')) {
        this.activeEngine.set(null);
        this.activeModelId.set(null);
      }
    } finally {
      if (seq === this.switchSequence) {
        this.isSwitching.set(false);
        this.switchingMessage.set(null);
        if (this.activeAbortController === controller) {
          this.activeAbortController = null;
        }
      }
    }
  }

  async destroyActiveEngine(): Promise<void> {
    const current = this.activeEngine();
    this.activeEngine.set(null);
    this.activeModelId.set(null);
    if (current) {
      await current.destroy();
    }
  }

  private resolveEngineForModel(modelId: string): ModelInferenceEngine | null {
    const def = MODEL_CATALOG.find((m) => m.id === modelId);
    if (!def) return null;
    if (def.sourceType === 'built-in' && def.apiKind === 'language-model') {
      return this.builtInEngine;
    }
    if (def.sourceType === 'cache-api' && def.capabilities.includes('Chat')) {
      return this.litertEngine;
    }
    return null;
  }
}
