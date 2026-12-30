import { inject, Injectable } from '@angular/core';
import { KnowledgeBaseService } from '../rag/knowledge-base.service';
import type {
  ClassroomBackup,
  ClassroomCreateSessionInput,
  ClassroomSampledChunk,
  ClassroomSessionBundle,
  ClassroomSessionRecord,
  ClassroomUpdateSessionInput,
  LearnerMasteryRecord,
  TraceForestNodeRecord,
} from './classroom.types';

@Injectable({ providedIn: 'root' })
export class ClassroomDbService {
  private readonly kb = inject(KnowledgeBaseService);

  sampleChunks(documentIds: readonly string[], maxChunks = 12): Promise<ClassroomSampledChunk[]> {
    return this.kb.executeWorkerRpc<ClassroomSampledChunk[]>({
      id: 0,
      type: 'classroomSampleChunks',
      payload: { documentIds, maxChunks },
    });
  }

  searchChunksForDocs(
    documentIds: readonly string[],
    query: string,
    limit = 4,
  ): Promise<ClassroomSampledChunk[]> {
    return this.kb.executeWorkerRpc<ClassroomSampledChunk[]>({
      id: 0,
      type: 'classroomSearchChunksForDocs',
      payload: { documentIds, query, limit },
    });
  }

  createSession(input: ClassroomCreateSessionInput): Promise<ClassroomSessionBundle> {
    return this.kb.executeWorkerRpc<ClassroomSessionBundle>({
      id: 0,
      type: 'classroomCreateSession',
      payload: input,
    });
  }

  listSessions(search?: string, limit = 50): Promise<ClassroomSessionRecord[]> {
    return this.kb.executeWorkerRpc<ClassroomSessionRecord[]>({
      id: 0,
      type: 'classroomListSessions',
      payload: { search, limit },
    });
  }

  getSession(id: string): Promise<ClassroomSessionBundle | null> {
    return this.kb.executeWorkerRpc<ClassroomSessionBundle | null>({
      id: 0,
      type: 'classroomGetSession',
      payload: { id },
    });
  }

  updateSession(input: ClassroomUpdateSessionInput): Promise<ClassroomSessionRecord | null> {
    return this.kb.executeWorkerRpc<ClassroomSessionRecord | null>({
      id: 0,
      type: 'classroomUpdateSession',
      payload: input,
    });
  }

  deleteSession(id: string): Promise<boolean> {
    return this.kb.executeWorkerRpc<boolean>({
      id: 0,
      type: 'classroomDeleteSession',
      payload: { id },
    });
  }

  appendTrace(node: Omit<TraceForestNodeRecord, 'hasEmbedding'>): Promise<TraceForestNodeRecord> {
    return this.kb.executeWorkerRpc<TraceForestNodeRecord>({
      id: 0,
      type: 'classroomAppendTrace',
      payload: { node },
    });
  }

  upsertMastery(rows: readonly LearnerMasteryRecord[]): Promise<LearnerMasteryRecord[]> {
    return this.kb.executeWorkerRpc<LearnerMasteryRecord[]>({
      id: 0,
      type: 'classroomUpsertMastery',
      payload: { rows },
    });
  }

  exportAllForBackup(): Promise<ClassroomBackup> {
    return this.kb.executeWorkerRpc<ClassroomBackup>({
      id: 0,
      type: 'classroomExportAll',
    });
  }

  restoreFromBackup(backup: ClassroomBackup, mode: 'merge' | 'replace'): Promise<number> {
    return this.kb.executeWorkerRpc<number>({
      id: 0,
      type: 'classroomRestoreAll',
      payload: { backup, mode },
    });
  }
}
