import type { KnowledgeBaseBackup, RestoreMode } from '../backup.types';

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
    };

export type KbWorkerResponse =
  | { readonly id: number; readonly ok: true; readonly result: unknown }
  | { readonly id: number; readonly ok: false; readonly error: string; readonly code?: string };

