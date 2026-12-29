import { isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID } from '@angular/core';
import { strToU8, zipSync } from 'fflate';
import { FactoryHarnessService } from './factory-harness.service';
import type {
  FactoryArtifactRecord,
  FactoryBenchmarkResultRecord,
  FactoryBenchmarkRunRecord,
  FactoryChatChannel,
  FactoryCheckpointRecord,
  FactoryFileRecord,
  FactoryMessageRecord,
  FactoryProject,
  FactoryProjectPage,
  FactoryRole,
  FactoryTaskRecord,
  FactoryTaskStatus,
  FactoryTurnTelemetry,
  FactoryZipExportOptions,
} from './factory.types';

/**
 * Normalizes a relative VFS path for safe ZIP export.
 * Rejects absolute paths, drive letters, NUL bytes, and parent directory (`..`) traversal.
 */
export function sanitizeFactoryZipPath(rawPath: string): string {
  const cleaned = rawPath.replaceAll('\\', '/').replace(/\0/g, '').trim();
  const stripped = cleaned.replace(/^\.\/+/, '').replace(/^\/+/, '');
  if (!stripped || /^[a-zA-Z]:/.test(cleaned)) {
    throw new Error(`Invalid project file path: "${rawPath}"`);
  }
  const segments = stripped.split('/').filter((s) => s.length > 0 && s !== '.');
  if (segments.length === 0 || segments.some((s) => s === '..')) {
    throw new Error(`Unsafe project file path (path traversal blocked): "${rawPath}"`);
  }
  return segments.join('/');
}

/**
 * Packs a Software Factory project's virtual filesystem into a ZIP byte array using `fflate`.
 */
export function buildFactoryProjectZipBytes(params: {
  readonly project: FactoryProject;
  readonly files: readonly FactoryFileRecord[];
  readonly artifacts?: readonly FactoryArtifactRecord[];
  readonly options?: FactoryZipExportOptions;
}): Uint8Array {
  const entries: Record<string, Uint8Array> = {};

  for (const file of params.files) {
    const safePath = sanitizeFactoryZipPath(file.path);
    entries[safePath] = strToU8(file.content);
  }

  if (params.options?.includeMetadata && params.artifacts && params.artifacts.length > 0) {
    for (const artifact of params.artifacts) {
      const safeName = sanitizeFactoryZipPath(
        `factory-artifacts/${artifact.kind}-v${artifact.version}.json`,
      );
      entries[safeName] = strToU8(JSON.stringify(artifact.content, null, 2));
    }
  }

  return zipSync(entries, { level: 6 });
}

export function triggerFactoryZipDownload(bytes: Uint8Array, filename: string): void {
  const safeName = filename
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const finalName = (safeName || 'software-factory-project').endsWith('.zip')
    ? safeName || 'software-factory-project.zip'
    : `${safeName || 'software-factory-project'}.zip`;

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = finalName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

@Injectable({ providedIn: 'root' })
export class FactoryPersistenceService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly harness = inject(FactoryHarnessService);

  async upsertProject(project: FactoryProject): Promise<FactoryProject> {
    if (!this.isBrowser) return project;
    return this.harness.executeWorkerRpc<FactoryProject>({
      id: 0,
      type: 'factoryUpsertProject',
      payload: { project },
    });
  }

  async listProjects(params: {
    readonly search?: string;
    readonly page: number;
    readonly pageSize: number;
  }): Promise<FactoryProjectPage> {
    if (!this.isBrowser) {
      return { items: [], totalCount: 0, page: params.page, pageSize: params.pageSize };
    }
    return this.harness.executeWorkerRpc<FactoryProjectPage>({
      id: 0,
      type: 'factoryListProjects',
      payload: params,
    });
  }

  async getProject(id: string): Promise<FactoryProject | null> {
    if (!this.isBrowser) return null;
    return this.harness.executeWorkerRpc<FactoryProject | null>({
      id: 0,
      type: 'factoryGetProject',
      payload: { id },
    });
  }

  async deleteProject(id: string): Promise<boolean> {
    if (!this.isBrowser) return false;
    return this.harness.executeWorkerRpc<boolean>({
      id: 0,
      type: 'factoryDeleteProject',
      payload: { id },
    });
  }

  async saveCheckpoint(record: FactoryCheckpointRecord): Promise<FactoryCheckpointRecord> {
    if (!this.isBrowser) return record;
    return this.harness.executeWorkerRpc<FactoryCheckpointRecord>({
      id: 0,
      type: 'factorySaveCheckpoint',
      payload: { record },
    });
  }

  async getLatestCheckpoint(projectId: string): Promise<FactoryCheckpointRecord | null> {
    if (!this.isBrowser) return null;
    return this.harness.executeWorkerRpc<FactoryCheckpointRecord | null>({
      id: 0,
      type: 'factoryGetLatestCheckpoint',
      payload: { projectId },
    });
  }

  async listCheckpoints(
    projectId: string,
    limit = 20,
  ): Promise<readonly FactoryCheckpointRecord[]> {
    if (!this.isBrowser) return [];
    return this.harness.executeWorkerRpc<readonly FactoryCheckpointRecord[]>({
      id: 0,
      type: 'factoryListCheckpoints',
      payload: { projectId, limit },
    });
  }

  async upsertArtifact(artifact: FactoryArtifactRecord): Promise<FactoryArtifactRecord> {
    if (!this.isBrowser) return artifact;
    return this.harness.executeWorkerRpc<FactoryArtifactRecord>({
      id: 0,
      type: 'factoryUpsertArtifact',
      payload: { artifact },
    });
  }

  async listArtifacts(projectId: string): Promise<readonly FactoryArtifactRecord[]> {
    if (!this.isBrowser) return [];
    return this.harness.executeWorkerRpc<readonly FactoryArtifactRecord[]>({
      id: 0,
      type: 'factoryListArtifacts',
      payload: { projectId },
    });
  }

  async upsertFile(file: FactoryFileRecord): Promise<FactoryFileRecord> {
    if (!this.isBrowser) return file;
    return this.harness.executeWorkerRpc<FactoryFileRecord>({
      id: 0,
      type: 'factoryUpsertFile',
      payload: { file },
    });
  }

  async listFiles(projectId: string): Promise<readonly FactoryFileRecord[]> {
    if (!this.isBrowser) return [];
    return this.harness.executeWorkerRpc<readonly FactoryFileRecord[]>({
      id: 0,
      type: 'factoryListFiles',
      payload: { projectId },
    });
  }

  async deleteFile(projectId: string, path: string): Promise<boolean> {
    if (!this.isBrowser) return false;
    return this.harness.executeWorkerRpc<boolean>({
      id: 0,
      type: 'factoryDeleteFile',
      payload: { projectId, path },
    });
  }

  async recordTurnMetric(metric: FactoryTurnTelemetry): Promise<FactoryTurnTelemetry> {
    if (!this.isBrowser) return metric;
    return this.harness.executeWorkerRpc<FactoryTurnTelemetry>({
      id: 0,
      type: 'factoryRecordTurnMetric',
      payload: { metric },
    });
  }

  async listTurnMetrics(
    projectId: string,
    limit = 100,
  ): Promise<readonly FactoryTurnTelemetry[]> {
    if (!this.isBrowser) return [];
    return this.harness.executeWorkerRpc<readonly FactoryTurnTelemetry[]>({
      id: 0,
      type: 'factoryListTurnMetrics',
      payload: { projectId, limit },
    });
  }

  async exportProjectZip(
    projectId: string,
    options?: FactoryZipExportOptions,
  ): Promise<{ filename: string; bytes: Uint8Array }> {
    const [project, files, artifacts] = await Promise.all([
      this.getProject(projectId),
      this.listFiles(projectId),
      options?.includeMetadata ? this.listArtifacts(projectId) : Promise.resolve([]),
    ]);
    if (!project) {
      throw new Error(`Software Factory project "${projectId}" was not found.`);
    }
    const bytes = buildFactoryProjectZipBytes({ project, files, artifacts, options });
    const slug = project.title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return {
      filename: `${slug || project.id}.zip`,
      bytes,
    };
  }

  async upsertBenchmarkRun(run: FactoryBenchmarkRunRecord): Promise<FactoryBenchmarkRunRecord> {
    if (!this.isBrowser) return run;
    return this.harness.executeWorkerRpc<FactoryBenchmarkRunRecord>({
      id: 0,
      type: 'factoryUpsertBenchmarkRun',
      payload: { run },
    });
  }

  async listBenchmarkRuns(limit = 20): Promise<readonly FactoryBenchmarkRunRecord[]> {
    if (!this.isBrowser) return [];
    return this.harness.executeWorkerRpc<readonly FactoryBenchmarkRunRecord[]>({
      id: 0,
      type: 'factoryListBenchmarkRuns',
      payload: { limit },
    });
  }

  async getBenchmarkRun(id: string): Promise<FactoryBenchmarkRunRecord | null> {
    if (!this.isBrowser) return null;
    return this.harness.executeWorkerRpc<FactoryBenchmarkRunRecord | null>({
      id: 0,
      type: 'factoryGetBenchmarkRun',
      payload: { id },
    });
  }

  async deleteBenchmarkRun(id: string): Promise<boolean> {
    if (!this.isBrowser) return false;
    return this.harness.executeWorkerRpc<boolean>({
      id: 0,
      type: 'factoryDeleteBenchmarkRun',
      payload: { id },
    });
  }

  async upsertBenchmarkResult(
    result: FactoryBenchmarkResultRecord,
  ): Promise<FactoryBenchmarkResultRecord> {
    if (!this.isBrowser) return result;
    return this.harness.executeWorkerRpc<FactoryBenchmarkResultRecord>({
      id: 0,
      type: 'factoryUpsertBenchmarkResult',
      payload: { result },
    });
  }

  async listBenchmarkResults(runId: string): Promise<readonly FactoryBenchmarkResultRecord[]> {
    if (!this.isBrowser) return [];
    return this.harness.executeWorkerRpc<readonly FactoryBenchmarkResultRecord[]>({
      id: 0,
      type: 'factoryListBenchmarkResults',
      payload: { runId },
    });
  }

  async upsertTask(task: FactoryTaskRecord): Promise<FactoryTaskRecord> {
    if (!this.isBrowser) return task;
    return this.harness.executeWorkerRpc<FactoryTaskRecord>({
      id: 0,
      type: 'factoryUpsertTask',
      payload: { task },
    });
  }

  async upsertTasks(tasks: readonly FactoryTaskRecord[]): Promise<readonly FactoryTaskRecord[]> {
    if (!this.isBrowser) return tasks;
    return this.harness.executeWorkerRpc<readonly FactoryTaskRecord[]>({
      id: 0,
      type: 'factoryUpsertTasks',
      payload: { tasks },
    });
  }

  async listTasks(projectId: string): Promise<readonly FactoryTaskRecord[]> {
    if (!this.isBrowser) return [];
    return this.harness.executeWorkerRpc<readonly FactoryTaskRecord[]>({
      id: 0,
      type: 'factoryListTasks',
      payload: { projectId },
    });
  }

  async updateTaskStatus(params: {
    readonly id: string;
    readonly status: FactoryTaskStatus;
    readonly assigneeRole?: FactoryRole;
    readonly lastAgentNote?: string;
    readonly qaAttempts?: number;
  }): Promise<FactoryTaskRecord | null> {
    if (!this.isBrowser) return null;
    return this.harness.executeWorkerRpc<FactoryTaskRecord | null>({
      id: 0,
      type: 'factoryUpdateTaskStatus',
      payload: params,
    });
  }

  async deleteTask(id: string): Promise<boolean> {
    if (!this.isBrowser) return false;
    return this.harness.executeWorkerRpc<boolean>({
      id: 0,
      type: 'factoryDeleteTask',
      payload: { id },
    });
  }

  async appendMessage(message: FactoryMessageRecord): Promise<FactoryMessageRecord> {
    if (!this.isBrowser) return message;
    return this.harness.executeWorkerRpc<FactoryMessageRecord>({
      id: 0,
      type: 'factoryAppendMessage',
      payload: { message },
    });
  }

  async listMessages(
    projectId: string,
    limit = 100,
    channel?: FactoryChatChannel,
  ): Promise<readonly FactoryMessageRecord[]> {
    if (!this.isBrowser) return [];
    return this.harness.executeWorkerRpc<readonly FactoryMessageRecord[]>({
      id: 0,
      type: 'factoryListMessages',
      payload: { projectId, limit, ...(channel ? { channel } : {}) },
    });
  }
}
