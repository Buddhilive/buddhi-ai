import { isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID } from '@angular/core';
import type { RestoreMode } from '../backup.types';
import { LiteRtEmbeddingEngineService } from '../ai-engines/litert-embedding-engine.service';
import { KB_EMBEDDING_MODEL_ID, KnowledgeBaseService } from '../rag/knowledge-base.service';
import type {
  LabArtifact,
  LabBackup,
  LabCheckpointRecord,
  LabPreprint,
  LabProject,
  LabProjectPage,
} from './lab.types';

@Injectable({ providedIn: 'root' })
export class LabPersistenceService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly kb = inject(KnowledgeBaseService);
  private readonly embeddingEngine = inject(LiteRtEmbeddingEngineService);

  async upsertProject(project: LabProject): Promise<LabProject> {
    if (!this.isBrowser) return project;
    return this.kb.executeWorkerRpc<LabProject>({
      id: 0,
      type: 'labUpsertProject',
      payload: { project },
    });
  }

  async listProjects(params: {
    readonly search?: string;
    readonly page: number;
    readonly pageSize: number;
  }): Promise<LabProjectPage> {
    if (!this.isBrowser) {
      return { items: [], totalCount: 0, page: params.page, pageSize: params.pageSize };
    }
    return this.kb.executeWorkerRpc<LabProjectPage>({
      id: 0,
      type: 'labListProjects',
      payload: params,
    });
  }

  async getProject(id: string): Promise<LabProject | null> {
    if (!this.isBrowser) return null;
    return this.kb.executeWorkerRpc<LabProject | null>({
      id: 0,
      type: 'labGetProject',
      payload: { id },
    });
  }

  async deleteProject(id: string): Promise<boolean> {
    if (!this.isBrowser) return false;
    return this.kb.executeWorkerRpc<boolean>({
      id: 0,
      type: 'labDeleteProject',
      payload: { id },
    });
  }

  async saveCheckpoint(record: LabCheckpointRecord): Promise<LabCheckpointRecord> {
    if (!this.isBrowser) return record;
    return this.kb.executeWorkerRpc<LabCheckpointRecord>({
      id: 0,
      type: 'labSaveCheckpoint',
      payload: { record },
    });
  }

  async getLatestCheckpoint(projectId: string): Promise<LabCheckpointRecord | null> {
    if (!this.isBrowser) return null;
    return this.kb.executeWorkerRpc<LabCheckpointRecord | null>({
      id: 0,
      type: 'labGetLatestCheckpoint',
      payload: { projectId },
    });
  }

  async upsertArtifact(artifact: LabArtifact): Promise<LabArtifact> {
    if (!this.isBrowser) return artifact;
    return this.kb.executeWorkerRpc<LabArtifact>({
      id: 0,
      type: 'labUpsertArtifact',
      payload: { artifact },
    });
  }

  async listArtifacts(projectId: string): Promise<readonly LabArtifact[]> {
    if (!this.isBrowser) return [];
    return this.kb.executeWorkerRpc<readonly LabArtifact[]>({
      id: 0,
      type: 'labListArtifacts',
      payload: { projectId },
    });
  }

  async publishPreprint(preprint: LabPreprint): Promise<LabPreprint> {
    if (!this.isBrowser) return preprint;
    const embedding = await this.tryComputeEmbedding(
      `${preprint.title}\n\n${preprint.abstract}`,
      'search_document',
    );
    return this.kb.executeWorkerRpc<LabPreprint>({
      id: 0,
      type: 'labPublishPreprint',
      payload: { preprint, embedding },
    });
  }

  async searchPreprints(params: {
    readonly query: string;
    readonly excludeProjectId?: string | null;
    readonly limit?: number;
  }): Promise<readonly LabPreprint[]> {
    if (!this.isBrowser) return [];
    const queryEmbedding = await this.tryComputeEmbedding(params.query, 'search_query');
    return this.kb.executeWorkerRpc<readonly LabPreprint[]>({
      id: 0,
      type: 'labSearchPreprints',
      payload: {
        query: params.query,
        queryEmbedding,
        excludeProjectId: params.excludeProjectId ?? null,
        limit: params.limit ?? 5,
      },
    });
  }

  async incrementPreprintCitations(preprintIds: readonly string[]): Promise<void> {
    if (!this.isBrowser || preprintIds.length === 0) return;
    await this.kb.executeWorkerRpc<boolean>({
      id: 0,
      type: 'labIncrementPreprintCitations',
      payload: { preprintIds },
    });
  }

  async exportAllForBackup(): Promise<LabBackup> {
    if (!this.isBrowser) {
      return { projects: [], checkpoints: [], artifacts: [], preprints: [] };
    }
    return this.kb.executeWorkerRpc<LabBackup>({
      id: 0,
      type: 'labExportAll',
    });
  }

  async restoreFromBackup(backup: LabBackup, mode: RestoreMode): Promise<number> {
    if (!this.isBrowser) return 0;
    return this.kb.executeWorkerRpc<number>({
      id: 0,
      type: 'labRestoreAll',
      payload: { backup, mode },
    });
  }

  private async tryComputeEmbedding(
    text: string,
    taskType: 'search_document' | 'search_query',
  ): Promise<readonly number[] | null> {
    const trimmed = text.trim();
    if (!trimmed) return null;
    try {
      const ready = await this.kb.ensureEmbeddingEngineReady({ silent: true });
      if (!ready) return null;
      const res = await this.embeddingEngine.embeddings.create({
        model: KB_EMBEDDING_MODEL_ID,
        input: trimmed.slice(0, 4000),
        taskType,
        normalize: true,
      });
      const first = res.data[0]?.embedding;
      return Array.isArray(first) ? first : null;
    } catch {
      return null;
    }
  }
}
