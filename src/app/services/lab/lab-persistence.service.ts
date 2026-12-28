import { isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID } from '@angular/core';
import type { RestoreMode } from '../backup.types';
import { KnowledgeBaseService } from '../rag/knowledge-base.service';
import type {
  LabArtifact,
  LabBackup,
  LabCheckpointRecord,
  LabProject,
  LabProjectPage,
} from './lab.types';

@Injectable({ providedIn: 'root' })
export class LabPersistenceService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly kb = inject(KnowledgeBaseService);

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

  async exportAllForBackup(): Promise<LabBackup> {
    if (!this.isBrowser) {
      return { projects: [], checkpoints: [], artifacts: [] };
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
}
