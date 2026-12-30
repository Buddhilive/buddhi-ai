import type { KnowledgeBaseBackup, RestoreMode } from '../backup.types';
import type {
  ClassroomBackup,
  ClassroomCreateSessionInput,
  ClassroomUpdateSessionInput,
  LearnerMasteryRecord,
  TraceForestNodeRecord,
} from '../classroom/classroom.types';
import type {
  LabArtifact,
  LabBackup,
  LabCheckpointRecord,
  LabProject,
} from '../lab/lab.types';
import type {
  ArchivalMemorySource,
  ArchivalSearchOptions,
  CoreMemoryBlock,
  Mem0FactOperation,
  Mem0RelationOperation,
  MemoryBackup,
  MemoryScope,
  RecallMemoryMessage,
  RecallSearchOptions,
} from '../memory/memory.types';

export type KnowledgeDocumentStatus = 'indexing' | 'ready' | 'failed';

export type IngestionStage =
  | 'queued'
  | 'parsing'
  | 'chunking'
  | 'embedding'
  | 'saving'
  | 'ready'
  | 'failed';

export interface KnowledgeDocument {
  readonly id: string;
  readonly title: string;
  readonly filename: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly status: KnowledgeDocumentStatus;
  readonly errorMessage: string | null;
  readonly parentCount: number;
  readonly chunkCount: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ParentSectionInput {
  readonly id: string;
  readonly documentId: string;
  readonly headingPath: string;
  readonly pageStart: number;
  readonly pageEnd: number;
  readonly content: string;
  readonly tokenCount: number;
  readonly sectionOrder: number;
}

export interface ChildChunkInput {
  readonly id: string;
  readonly documentId: string;
  readonly parentId: string;
  readonly breadcrumb: string;
  readonly content: string;
  readonly pageNumber: number;
  readonly bbox: Record<string, unknown> | null;
  readonly embedding?: readonly number[];
}

export interface RetrievedContext {
  readonly citationIndex: number;
  readonly parentId: string;
  readonly documentId: string;
  readonly documentTitle: string;
  readonly filename: string;
  readonly headingPath: string;
  readonly pageStart: number;
  readonly pageEnd: number;
  readonly pageNumber: number;
  readonly parentContent: string;
  readonly matchedExcerpt: string;
  readonly rrfScore: number;
  readonly cosineSimilarity?: number;
}

export interface DocumentListPage {
  readonly documents: readonly KnowledgeDocument[];
  readonly totalCount: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface KnowledgeDocumentContent {
  readonly document: KnowledgeDocument;
  readonly sections: readonly ParentSectionInput[];
}

export interface IngestionFileProgress {
  readonly fileId: string;
  readonly filename: string;
  readonly sizeBytes: number;
  readonly stage: IngestionStage;
  readonly progressPercent: number;
  readonly chunkCount: number;
  readonly embeddedChunks: number;
  readonly errorMessage?: string;
}

export interface IngestionJobState {
  readonly jobId: string;
  readonly isActive: boolean;
  readonly overallProgress: number;
  readonly files: readonly IngestionFileProgress[];
}

export interface ParseAndChunkPayload {
  readonly documentId: string;
  readonly title: string;
  readonly filename: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly bytes: ArrayBuffer;
}

export interface ParseAndChunkResult {
  readonly document: Omit<KnowledgeDocument, 'status' | 'errorMessage' | 'createdAt' | 'updatedAt'>;
  readonly parents: readonly ParentSectionInput[];
  readonly chunks: readonly ChildChunkInput[];
}

export interface PersistDocumentPayload {
  readonly document: KnowledgeDocument;
  readonly parents: readonly ParentSectionInput[];
  readonly chunks: readonly (ChildChunkInput & { readonly embedding: readonly number[] })[];
}

export interface HybridSearchPayload {
  readonly queryText: string;
  readonly queryEmbedding: readonly number[];
  readonly topK: number;
}

export interface ListDocumentsPayload {
  readonly query: string;
  readonly page: number;
  readonly pageSize: number;
}

export interface GetDocumentContentPayload {
  readonly documentId: string;
}

export type KbWorkerRequest =
  | { readonly id: number; readonly type: 'init' }
  | { readonly id: number; readonly type: 'parseAndChunk'; readonly payload: ParseAndChunkPayload }
  | { readonly id: number; readonly type: 'persistDocument'; readonly payload: PersistDocumentPayload }
  | { readonly id: number; readonly type: 'hybridSearch'; readonly payload: HybridSearchPayload }
  | { readonly id: number; readonly type: 'listDocuments'; readonly payload: ListDocumentsPayload }
  | { readonly id: number; readonly type: 'getDocumentContent'; readonly payload: GetDocumentContentPayload }
  | { readonly id: number; readonly type: 'deleteDocument'; readonly payload: { readonly documentId: string } }
  | { readonly id: number; readonly type: 'countReadyDocuments' }
  | { readonly id: number; readonly type: 'exportAll' }
  | {
      readonly id: number;
      readonly type: 'restoreAll';
      readonly payload: { readonly backup: KnowledgeBaseBackup; readonly mode: RestoreMode };
    }
  | {
      readonly id: number;
      readonly type: 'memGetCoreBlocks';
      readonly payload: { readonly personaId?: string };
    }
  | {
      readonly id: number;
      readonly type: 'memUpsertCoreBlock';
      readonly payload: {
        readonly id: string;
        readonly personaId: string;
        readonly label: string;
        readonly content: string;
        readonly charLimit: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'memUpsertRecallMessages';
      readonly payload: {
        readonly messages: readonly (Omit<RecallMemoryMessage, 'hasEmbedding' | 'score'> & {
          readonly embedding?: readonly number[] | null;
        })[];
      };
    }
  | {
      readonly id: number;
      readonly type: 'memMarkRecallEvicted';
      readonly payload: { readonly threadId: string; readonly messageIds: readonly string[] };
    }
  | {
      readonly id: number;
      readonly type: 'memSearchRecall';
      readonly payload: RecallSearchOptions & { readonly queryEmbedding?: readonly number[] | null };
    }
  | {
      readonly id: number;
      readonly type: 'memInsertArchival';
      readonly payload: {
        readonly id: string;
        readonly threadId: string | null;
        readonly scope?: MemoryScope;
        readonly personaId?: string;
        readonly tags: readonly string[];
        readonly content: string;
        readonly source: ArchivalMemorySource;
        readonly embedding?: readonly number[] | null;
      };
    }
  | {
      readonly id: number;
      readonly type: 'memUpdateArchival';
      readonly payload: {
        readonly id: string;
        readonly content: string;
        readonly tags: readonly string[];
        readonly embedding?: readonly number[] | null;
      };
    }
  | {
      readonly id: number;
      readonly type: 'memDeleteArchival';
      readonly payload: { readonly id: string };
    }
  | {
      readonly id: number;
      readonly type: 'memSearchArchival';
      readonly payload: ArchivalSearchOptions & { readonly queryEmbedding?: readonly number[] | null };
    }
  | { readonly id: number; readonly type: 'memGetStats' }
  | {
      readonly id: number;
      readonly type: 'memGetPendingEmbeddings';
      readonly payload: { readonly limit: number };
    }
  | {
      readonly id: number;
      readonly type: 'memSetEmbeddings';
      readonly payload: {
        readonly table: 'recall' | 'archival' | 'entities';
        readonly updates: readonly { readonly id: string; readonly embedding: readonly number[] }[];
      };
    }
  | {
      readonly id: number;
      readonly type: 'memApplyMem0Batch';
      readonly payload: {
        readonly threadId: string | null;
        readonly personaId: string;
        readonly factOps: readonly (Mem0FactOperation & {
          readonly newId?: string;
          readonly embedding?: readonly number[] | null;
        })[];
        readonly relationOps: readonly (Mem0RelationOperation & {
          readonly newId?: string;
          readonly sourceEntityId?: string;
          readonly targetEntityId?: string;
          readonly sourceEmbedding?: readonly number[] | null;
          readonly targetEmbedding?: readonly number[] | null;
          readonly factId?: string | null;
        })[];
      };
    }
  | {
      readonly id: number;
      readonly type: 'memSearchGraph';
      readonly payload: {
        readonly query: string;
        readonly queryEmbedding?: readonly number[] | null;
        readonly personaId: string;
        readonly threadId: string | null;
        readonly maxHops?: number;
        readonly limit?: number;
        readonly seedLimit?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'memListEntities';
      readonly payload: {
        readonly query?: string;
        readonly scope?: MemoryScope | null;
        readonly personaId?: string | null;
        readonly threadId?: string | null;
        readonly limit?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'memListRelations';
      readonly payload: {
        readonly query?: string;
        readonly scope?: MemoryScope | null;
        readonly includeInactive?: boolean;
        readonly limit?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'memGetHistory';
      readonly payload: { readonly targetId: string };
    }
  | {
      readonly id: number;
      readonly type: 'memToggleFactActive';
      readonly payload: { readonly id: string; readonly active: boolean };
    }
  | { readonly id: number; readonly type: 'memExportAll' }
  | {
      readonly id: number;
      readonly type: 'memRestoreAll';
      readonly payload: { readonly backup: MemoryBackup; readonly mode: RestoreMode };
    }
  | { readonly id: number; readonly type: 'labUpsertProject'; readonly payload: { readonly project: LabProject } }
  | {
      readonly id: number;
      readonly type: 'labListProjects';
      readonly payload: { readonly search?: string; readonly page: number; readonly pageSize: number };
    }
  | { readonly id: number; readonly type: 'labGetProject'; readonly payload: { readonly id: string } }
  | { readonly id: number; readonly type: 'labDeleteProject'; readonly payload: { readonly id: string } }
  | {
      readonly id: number;
      readonly type: 'labSaveCheckpoint';
      readonly payload: { readonly record: LabCheckpointRecord };
    }
  | {
      readonly id: number;
      readonly type: 'labGetLatestCheckpoint';
      readonly payload: { readonly projectId: string };
    }
  | {
      readonly id: number;
      readonly type: 'labUpsertArtifact';
      readonly payload: { readonly artifact: LabArtifact };
    }
  | {
      readonly id: number;
      readonly type: 'labListArtifacts';
      readonly payload: { readonly projectId: string };
    }
  | { readonly id: number; readonly type: 'labExportAll' }
  | {
      readonly id: number;
      readonly type: 'labRestoreAll';
      readonly payload: { readonly backup: LabBackup; readonly mode: RestoreMode };
    }
  | {
      readonly id: number;
      readonly type: 'classroomSampleChunks';
      readonly payload: { readonly documentIds: readonly string[]; readonly maxChunks?: number };
    }
  | {
      readonly id: number;
      readonly type: 'classroomSearchChunksForDocs';
      readonly payload: {
        readonly documentIds: readonly string[];
        readonly query: string;
        readonly limit?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'classroomCreateSession';
      readonly payload: ClassroomCreateSessionInput;
    }
  | {
      readonly id: number;
      readonly type: 'classroomListSessions';
      readonly payload: { readonly search?: string; readonly limit?: number };
    }
  | {
      readonly id: number;
      readonly type: 'classroomGetSession';
      readonly payload: { readonly id: string };
    }
  | {
      readonly id: number;
      readonly type: 'classroomUpdateSession';
      readonly payload: ClassroomUpdateSessionInput;
    }
  | {
      readonly id: number;
      readonly type: 'classroomDeleteSession';
      readonly payload: { readonly id: string };
    }
  | {
      readonly id: number;
      readonly type: 'classroomAppendTrace';
      readonly payload: { readonly node: Omit<TraceForestNodeRecord, 'hasEmbedding'> };
    }
  | {
      readonly id: number;
      readonly type: 'classroomUpsertMastery';
      readonly payload: { readonly rows: readonly LearnerMasteryRecord[] };
    }
  | {
      readonly id: number;
      readonly type: 'classroomExportAll';
    }
  | {
      readonly id: number;
      readonly type: 'classroomRestoreAll';
      readonly payload: {
        readonly backup: ClassroomBackup;
        readonly mode: 'merge' | 'replace';
      };
    };

export type KbWorkerResponse =
  | { readonly id: number; readonly ok: true; readonly result: unknown }
  | { readonly id: number; readonly ok: false; readonly error: string; readonly code?: string };

