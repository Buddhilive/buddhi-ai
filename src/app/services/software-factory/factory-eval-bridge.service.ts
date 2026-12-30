import { inject, Injectable, isDevMode } from '@angular/core';
import { createStarterFileRecords } from './factory-nextjs-starter';
import { FactoryOrchestratorService } from './factory-orchestrator.service';
import { FactoryPersistenceService } from './factory-persistence.service';
import {
  FACTORY_DEFAULT_MODEL_ID,
  type FactoryFileRecord,
  type FactoryProject,
} from './factory.types';

interface FactoryEvalBridge {
  importFixture(input: {
    readonly evalName: string;
    readonly prompt: string;
    readonly visibleFiles: Readonly<Record<string, string>>;
    readonly modelId?: string;
  }): Promise<string>;
  runFactory(projectId: string): Promise<void>;
  exportFiles(projectId: string): Promise<Readonly<Record<string, string>>>;
}

declare global {
  interface Window {
    __BUDDHI_FACTORY_EVAL__?: FactoryEvalBridge;
  }
}

@Injectable({ providedIn: 'root' })
export class FactoryEvalBridgeService {
  private readonly persistence = inject(FactoryPersistenceService);
  private readonly orchestrator = inject(FactoryOrchestratorService);

  initialize(): void {
    if (!isDevMode()) return;
    window.__BUDDHI_FACTORY_EVAL__ = {
      importFixture: (input) => this.importFixture(input),
      runFactory: (projectId) => this.runFactory(projectId),
      exportFiles: (projectId) => this.exportFiles(projectId),
    };
  }

  private async importFixture(input: {
    readonly evalName: string;
    readonly prompt: string;
    readonly visibleFiles: Readonly<Record<string, string>>;
    readonly modelId?: string;
  }): Promise<string> {
    const now = Date.now();
    const projectId = `eval-${crypto.randomUUID()}`;
    const project: FactoryProject = {
      id: projectId,
      title: input.evalName,
      brief: input.prompt,
      preset: 'quick',
      modelId: input.modelId ?? FACTORY_DEFAULT_MODEL_ID,
      computeMode: 'auto',
      status: 'idle',
      currentPhase: 'idle',
      createdAt: now,
      updatedAt: now,
    };
    await this.persistence.upsertProject(project);

    const starterRecords = createStarterFileRecords(projectId, input.evalName, now);
    const starterByPath = new Map(starterRecords.map((file) => [file.path, file]));
    for (const file of starterRecords) {
      await this.persistence.upsertFile(file);
    }

    for (const [rawPath, content] of Object.entries(input.visibleFiles)) {
      const path = rawPath.replaceAll('\\', '/').replace(/^\.\/+/, '').replace(/^\/+/, '');
      if (!path || path === 'PROMPT.md' || path === 'EVAL.ts' || path === 'EVAL.tsx') continue;
      const starter = starterByPath.get(path);
      const file: FactoryFileRecord = {
        id: starter?.id ?? `file-${projectId}-${path.replace(/[^a-zA-Z0-9]+/g, '-')}`,
        projectId,
        path,
        language: starter?.language ?? inferLanguage(path),
        content,
        astStatus: 'pending',
        verified: false,
        updatedAt: now,
      };
      await this.persistence.upsertFile(file);
    }
    return projectId;
  }

  private async runFactory(projectId: string): Promise<void> {
    await this.orchestrator.startProject(projectId, {
      autoApprovePlanGate: true,
      rlmEnabled: true,
      maxWebGpuRecoveries: 2,
    });
  }

  private async exportFiles(projectId: string): Promise<Readonly<Record<string, string>>> {
    const files = await this.persistence.listFiles(projectId);
    return Object.fromEntries(files.map((file) => [file.path, file.content]));
  }
}

function inferLanguage(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'javascript';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.md')) return 'markdown';
  return 'text';
}
