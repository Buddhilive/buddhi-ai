/// <reference lib="webworker" />

import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import initEdgeParse, { convert, convert_to_string, init as initPanicHook } from 'edgeparse-wasm';
import {
  escapeKbLikePattern,
  GET_DOCUMENT_BY_ID_SQL,
  GET_DOCUMENT_PARENT_SECTIONS_SQL,
  HYBRID_SEARCH_RRF_SQL,
  KB_DB_DATA_DIR,
  KB_SCHEMA_SQL,
  LIST_DOCUMENTS_SQL,
  serializeVectorLiteral,
} from './knowledge-base-db.sql';
import type { KbChunkBackupRecord, KnowledgeBaseBackup, RestoreMode } from '../backup.types';
import type {
  DocumentListPage,
  HybridSearchPayload,
  KbWorkerRequest,
  KbWorkerResponse,
  KnowledgeDocument,
  KnowledgeDocumentContent,
  ListDocumentsPayload,
  ParentSectionInput,
  ParseAndChunkPayload,
  ParseAndChunkResult,
  PersistDocumentPayload,
  RetrievedContext,
} from './knowledge-base.types';
import {
  buildParentAndChildChunks,
  parseEdgeParseJsonToBlocks,
  parseMarkdownToBlocks,
  stripNullBytes,
} from './rag-chunker.utils';
import { MEMORY_SCHEMA_SQL } from '../memory/memory-db.sql';
import { LAB_SCHEMA_SQL } from '../lab/lab-db.sql';
import { CLASSROOM_SCHEMA_SQL } from '../classroom/classroom-db.sql';
import {
  handleClassroomAppendTrace,
  handleClassroomCreateSession,
  handleClassroomDeleteSession,
  handleClassroomExportAll,
  handleClassroomGetSession,
  handleClassroomListSessions,
  handleClassroomRestoreAll,
  handleClassroomSampleChunks,
  handleClassroomSearchChunksForDocs,
  handleClassroomUpdateSession,
  handleClassroomUpsertMastery,
} from '../classroom/classroom-db-handlers';
import {
  handleLabDeleteProject,
  handleLabExportAll,
  handleLabGetLatestCheckpoint,
  handleLabGetProject,
  handleLabListArtifacts,
  handleLabListProjects,
  handleLabRestoreAll,
  handleLabSaveCheckpoint,
  handleLabUpsertArtifact,
  handleLabUpsertProject,
} from '../lab/lab-worker-handlers';
import {
  handleMemApplyMem0Batch,
  handleMemDeleteArchival,
  handleMemExportAll,
  handleMemGetCoreBlocks,
  handleMemGetHistory,
  handleMemGetPendingEmbeddings,
  handleMemGetStats,
  handleMemInsertArchival,
  handleMemListEntities,
  handleMemListRelations,
  handleMemMarkRecallEvicted,
  handleMemRestoreAll,
  handleMemSearchArchival,
  handleMemSearchGraph,
  handleMemSearchRecall,
  handleMemSetEmbeddings,
  handleMemToggleFactActive,
  handleMemUpdateArchival,
  handleMemUpsertCoreBlock,
  handleMemUpsertRecallMessages,
} from '../memory/memory-worker-handlers';

function sanitizeBboxJson(bbox: Record<string, unknown> | null | undefined): string | null {
  if (!bbox) return null;
  // JSON.stringify escapes NUL bytes as \u0000, which PostgreSQL JSONB also rejects.
  return JSON.stringify(bbox).replace(/\\u0000/g, '');
}

let dbPromise: Promise<PGlite> | null = null;
let edgeParseReady = false;

async function ensureDb(): Promise<PGlite> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await PGlite.create(KB_DB_DATA_DIR, {
        extensions: { vector },
      });
      await db.exec(KB_SCHEMA_SQL);
      await db.exec(MEMORY_SCHEMA_SQL);
      await db.exec(LAB_SCHEMA_SQL);
      await db.exec(CLASSROOM_SCHEMA_SQL);
      return db;
    })();
  }
  return dbPromise;
}

async function ensureEdgeParse(): Promise<void> {
  if (edgeParseReady) return;
  await initEdgeParse();
  initPanicHook();
  edgeParseReady = true;
}

function isPdfFile(filename: string, mimeType: string): boolean {
  return mimeType.toLowerCase() === 'application/pdf' || filename.toLowerCase().endsWith('.pdf');
}

async function handleParseAndChunk(payload: ParseAndChunkPayload): Promise<ParseAndChunkResult> {
  const { documentId, title, filename, mimeType, sizeBytes, bytes } = payload;

  let blocks;
  if (isPdfFile(filename, mimeType)) {
    await ensureEdgeParse();
    const uint8 = new Uint8Array(bytes);
    const parsedJson = convert(uint8, 'json', 'all', 'auto', 'default');
    blocks = parseEdgeParseJsonToBlocks(parsedJson);

    if (blocks.length === 0) {
      const shape =
        parsedJson && typeof parsedJson === 'object'
          ? Array.isArray(parsedJson)
            ? `array(${parsedJson.length})`
            : Object.keys(parsedJson as Record<string, unknown>)
          : typeof parsedJson;
      console.warn(
        `[KnowledgeBaseWorker] EdgeParse JSON yielded 0 blocks for "${filename}" (shape: ${JSON.stringify(shape)}). Falling back to Markdown/text extraction.`,
      );

      const markdownFallback = convert_to_string(uint8, 'markdown', 'all', 'auto', 'default');
      blocks = parseMarkdownToBlocks(markdownFallback, 1);

      if (blocks.length === 0) {
        const textFallback = convert_to_string(uint8, 'text', 'all', 'auto', 'default');
        blocks = parseMarkdownToBlocks(textFallback, 1);
      }
    }
  } else {
    const text = new TextDecoder('utf-8').decode(bytes);
    blocks = parseMarkdownToBlocks(text, 1);
  }

  const { parents, chunks } = buildParentAndChildChunks({
    documentId,
    title,
    blocks,
  });

  if (parents.length === 0 || chunks.length === 0) {
    throw new Error(
      `No extractable text found in "${filename}". If this is a scanned PDF without a text layer, please run OCR first.`,
    );
  }

  return {
    document: {
      id: documentId,
      title,
      filename,
      mimeType,
      sizeBytes,
      parentCount: parents.length,
      chunkCount: chunks.length,
    },
    parents,
    chunks,
  };
}

async function handlePersistDocument(payload: PersistDocumentPayload): Promise<KnowledgeDocument> {
  const db = await ensureDb();
  const { document, parents, chunks } = payload;

  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO documents (
        id, title, filename, mime_type, size_bytes, status, error_message,
        parent_count, chunk_count, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        document.id,
        stripNullBytes(document.title),
        stripNullBytes(document.filename),
        stripNullBytes(document.mimeType),
        document.sizeBytes,
        'ready',
        null,
        parents.length,
        chunks.length,
        document.createdAt,
        Date.now(),
      ],
    );

    for (const parent of parents) {
      await tx.query(
        `INSERT INTO parent_sections (
          id, document_id, heading_path, page_start, page_end, content, token_count, section_order
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          parent.id,
          parent.documentId,
          stripNullBytes(parent.headingPath),
          parent.pageStart,
          parent.pageEnd,
          stripNullBytes(parent.content),
          parent.tokenCount,
          parent.sectionOrder,
        ],
      );
    }

    for (const chunk of chunks) {
      await tx.query(
        `INSERT INTO chunks (
          id, document_id, parent_id, breadcrumb, content, page_number, bbox, embedding
        ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::vector)`,
        [
          chunk.id,
          chunk.documentId,
          chunk.parentId,
          stripNullBytes(chunk.breadcrumb),
          stripNullBytes(chunk.content),
          chunk.pageNumber,
          sanitizeBboxJson(chunk.bbox),
          serializeVectorLiteral(chunk.embedding),
        ],
      );
    }
  });

  return {
    ...document,
    status: 'ready',
    errorMessage: null,
    parentCount: parents.length,
    chunkCount: chunks.length,
    updatedAt: Date.now(),
  };
}

async function handleHybridSearch(payload: HybridSearchPayload): Promise<readonly RetrievedContext[]> {
  const trimmed = payload.queryText.trim();
  if (!trimmed || payload.queryEmbedding.length === 0) {
    return [];
  }

  const db = await ensureDb();
  const vectorLiteral = serializeVectorLiteral(payload.queryEmbedding);
  const topK = Math.max(1, Math.min(10, payload.topK));

  const res = await db.query<{
    parent_id: string;
    document_id: string;
    document_title: string;
    filename: string;
    heading_path: string;
    page_start: number;
    page_end: number;
    page_number: number;
    parent_content: string;
    matched_excerpt: string;
    cosine_similarity?: number | null;
    rrf_score: number;
  }>(HYBRID_SEARCH_RRF_SQL, [vectorLiteral, trimmed, topK]);

  return res.rows.map((row, idx) => ({
    citationIndex: idx + 1,
    parentId: row.parent_id,
    documentId: row.document_id,
    documentTitle: row.document_title,
    filename: row.filename,
    headingPath: row.heading_path,
    pageStart: Number(row.page_start ?? 1),
    pageEnd: Number(row.page_end ?? 1),
    pageNumber: Number(row.page_number ?? 1),
    parentContent: row.parent_content,
    matchedExcerpt: row.matched_excerpt,
    rrfScore: Number(row.rrf_score ?? 0),
    cosineSimilarity: Number(row.cosine_similarity ?? 0),
  }));
}

async function handleListDocuments(payload: ListDocumentsPayload): Promise<DocumentListPage> {
  const db = await ensureDb();
  const pageSize = Math.max(1, payload.pageSize);
  const page = Math.max(1, payload.page);
  const offset = (page - 1) * pageSize;
  const trimmed = payload.query.trim();
  const pattern = trimmed ? `%${escapeKbLikePattern(trimmed)}%` : '';

  const res = await db.query<{
    id: string;
    title: string;
    filename: string;
    mime_type: string;
    size_bytes: number | string | bigint;
    status: KnowledgeDocument['status'];
    error_message: string | null;
    parent_count: number;
    chunk_count: number;
    created_at: number | string | bigint;
    updated_at: number | string | bigint;
    total_count: number;
  }>(LIST_DOCUMENTS_SQL, [pattern, pageSize, offset]);

  const totalCount = res.rows.length > 0 ? Number(res.rows[0].total_count) : 0;
  const documents: KnowledgeDocument[] = res.rows.map((row) => ({
    id: row.id,
    title: row.title,
    filename: row.filename,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    status: row.status,
    errorMessage: row.error_message,
    parentCount: Number(row.parent_count),
    chunkCount: Number(row.chunk_count),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }));

  return {
    documents,
    totalCount,
    page,
    pageSize,
  };
}

async function handleDeleteDocument(documentId: string): Promise<void> {
  const db = await ensureDb();
  await db.query('DELETE FROM documents WHERE id = $1', [documentId]);
}

async function handleGetDocumentContent(
  documentId: string,
): Promise<KnowledgeDocumentContent | null> {
  const db = await ensureDb();

  const docRes = await db.query<{
    id: string;
    title: string;
    filename: string;
    mime_type: string;
    size_bytes: number | string | bigint;
    status: KnowledgeDocument['status'];
    error_message: string | null;
    parent_count: number;
    chunk_count: number;
    created_at: number | string | bigint;
    updated_at: number | string | bigint;
  }>(GET_DOCUMENT_BY_ID_SQL, [documentId]);

  const row = docRes.rows[0];
  if (!row) {
    return null;
  }

  const document: KnowledgeDocument = {
    id: row.id,
    title: row.title,
    filename: row.filename,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    status: row.status,
    errorMessage: row.error_message,
    parentCount: Number(row.parent_count),
    chunkCount: Number(row.chunk_count),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };

  if (document.status !== 'ready') {
    return { document, sections: [] };
  }

  const secRes = await db.query<{
    id: string;
    document_id: string;
    heading_path: string;
    page_start: number;
    page_end: number;
    content: string;
    token_count: number;
    section_order: number;
  }>(GET_DOCUMENT_PARENT_SECTIONS_SQL, [documentId]);

  const sections: ParentSectionInput[] = secRes.rows.map((sec) => ({
    id: sec.id,
    documentId: sec.document_id,
    headingPath: sec.heading_path,
    pageStart: Number(sec.page_start),
    pageEnd: Number(sec.page_end),
    content: sec.content,
    tokenCount: Number(sec.token_count),
    sectionOrder: Number(sec.section_order),
  }));

  return { document, sections };
}

async function handleCountReadyDocuments(): Promise<number> {
  const db = await ensureDb();
  const res = await db.query<{ count: number | string }>(
    "SELECT COUNT(*)::int AS count FROM documents WHERE status = 'ready'",
  );
  return Number(res.rows[0]?.count ?? 0);
}

function parseVectorLiteral(raw: string): number[] {
  const trimmed = raw.trim();
  const inner = trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed;
  if (!inner) return [];
  return inner.split(',').map((part) => Number(part.trim()));
}

async function handleExportAll(): Promise<KnowledgeBaseBackup> {
  const db = await ensureDb();

  return db.transaction(async (tx) => {
    const docsRes = await tx.query<{
      readonly id: string;
      readonly title: string;
      readonly filename: string;
      readonly mime_type: string;
      readonly size_bytes: number | string;
      readonly status: KnowledgeDocument['status'];
      readonly error_message: string | null;
      readonly parent_count: number | string;
      readonly chunk_count: number | string;
      readonly created_at: number | string | bigint;
      readonly updated_at: number | string | bigint;
    }>(
      `SELECT id, title, filename, mime_type, size_bytes, status, error_message,
              parent_count, chunk_count, created_at, updated_at
       FROM documents
       ORDER BY created_at DESC`,
    );

    const parentsRes = await tx.query<{
      readonly id: string;
      readonly document_id: string;
      readonly heading_path: string;
      readonly page_start: number | string;
      readonly page_end: number | string;
      readonly content: string;
      readonly token_count: number | string;
      readonly section_order: number | string;
    }>(
      `SELECT id, document_id, heading_path, page_start, page_end, content, token_count, section_order
       FROM parent_sections
       ORDER BY document_id, section_order ASC`,
    );

    const chunksRes = await tx.query<{
      readonly id: string;
      readonly document_id: string;
      readonly parent_id: string;
      readonly breadcrumb: string;
      readonly content: string;
      readonly page_number: number | string;
      readonly bbox: Record<string, unknown> | string | null;
      readonly embedding_text: string;
    }>(
      `SELECT id, document_id, parent_id, breadcrumb, content, page_number, bbox,
              embedding::text AS embedding_text
       FROM chunks`,
    );

    const documents: KnowledgeDocument[] = docsRes.rows.map((row) => ({
      id: row.id,
      title: row.title,
      filename: row.filename,
      mimeType: row.mime_type,
      sizeBytes: Number(row.size_bytes),
      status: row.status,
      errorMessage: row.error_message,
      parentCount: Number(row.parent_count),
      chunkCount: Number(row.chunk_count),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }));

    const parentSections: ParentSectionInput[] = parentsRes.rows.map((row) => ({
      id: row.id,
      documentId: row.document_id,
      headingPath: row.heading_path,
      pageStart: Number(row.page_start),
      pageEnd: Number(row.page_end),
      content: row.content,
      tokenCount: Number(row.token_count),
      sectionOrder: Number(row.section_order),
    }));

    const chunks: KbChunkBackupRecord[] = chunksRes.rows.map((row) => ({
      id: row.id,
      documentId: row.document_id,
      parentId: row.parent_id,
      breadcrumb: row.breadcrumb,
      content: row.content,
      pageNumber: Number(row.page_number),
      bbox:
        typeof row.bbox === 'string'
          ? (JSON.parse(row.bbox) as Record<string, unknown>)
          : (row.bbox ?? null),
      embedding: parseVectorLiteral(row.embedding_text),
    }));

    return { documents, parentSections, chunks };
  });
}

async function handleRestoreAll(payload: {
  readonly backup: KnowledgeBaseBackup;
  readonly mode: RestoreMode;
}): Promise<number> {
  const db = await ensureDb();
  const { backup, mode } = payload;

  return db.transaction(async (tx) => {
    if (mode === 'replace') {
      await tx.query('DELETE FROM documents');
    }

    let restoredDocs = 0;
    for (const doc of backup.documents) {
      const res = await tx.query<{ id: string }>(
        `INSERT INTO documents (
           id, title, filename, mime_type, size_bytes, status, error_message,
           parent_count, chunk_count, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          doc.id,
          stripNullBytes(doc.title),
          stripNullBytes(doc.filename),
          stripNullBytes(doc.mimeType),
          doc.sizeBytes,
          doc.status,
          doc.errorMessage ? stripNullBytes(doc.errorMessage) : null,
          doc.parentCount,
          doc.chunkCount,
          doc.createdAt,
          doc.updatedAt,
        ],
      );
      if (res.rows.length > 0) {
        restoredDocs += 1;
      }
    }

    for (const parent of backup.parentSections) {
      await tx.query(
        `INSERT INTO parent_sections (
           id, document_id, heading_path, page_start, page_end, content, token_count, section_order
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO NOTHING`,
        [
          parent.id,
          parent.documentId,
          stripNullBytes(parent.headingPath),
          parent.pageStart,
          parent.pageEnd,
          stripNullBytes(parent.content),
          parent.tokenCount,
          parent.sectionOrder,
        ],
      );
    }

    for (const chunk of backup.chunks) {
      await tx.query(
        `INSERT INTO chunks (
           id, document_id, parent_id, breadcrumb, content, page_number, bbox, embedding
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::vector)
         ON CONFLICT (id) DO NOTHING`,
        [
          chunk.id,
          chunk.documentId,
          chunk.parentId,
          stripNullBytes(chunk.breadcrumb),
          stripNullBytes(chunk.content),
          chunk.pageNumber,
          sanitizeBboxJson(chunk.bbox),
          serializeVectorLiteral(chunk.embedding),
        ],
      );
    }

    return restoredDocs;
  });
}

addEventListener('message', async (event: MessageEvent<KbWorkerRequest>) => {
  const req = event.data;
  try {
    let result: unknown;
    switch (req.type) {
      case 'init':
        await ensureDb();
        result = true;
        break;
      case 'parseAndChunk':
        result = await handleParseAndChunk(req.payload);
        break;
      case 'persistDocument':
        result = await handlePersistDocument(req.payload);
        break;
      case 'hybridSearch':
        result = await handleHybridSearch(req.payload);
        break;
      case 'listDocuments':
        result = await handleListDocuments(req.payload);
        break;
      case 'getDocumentContent':
        result = await handleGetDocumentContent(req.payload.documentId);
        break;
      case 'deleteDocument':
        await handleDeleteDocument(req.payload.documentId);
        result = true;
        break;
      case 'countReadyDocuments':
        result = await handleCountReadyDocuments();
        break;
      case 'exportAll':
        result = await handleExportAll();
        break;
      case 'restoreAll':
        result = await handleRestoreAll(req.payload);
        break;
      case 'memGetCoreBlocks':
        result = await handleMemGetCoreBlocks(await ensureDb(), req.payload.personaId);
        break;
      case 'memUpsertCoreBlock':
        result = await handleMemUpsertCoreBlock(await ensureDb(), req.payload);
        break;
      case 'memUpsertRecallMessages':
        result = await handleMemUpsertRecallMessages(await ensureDb(), req.payload.messages);
        break;
      case 'memMarkRecallEvicted':
        result = await handleMemMarkRecallEvicted(
          await ensureDb(),
          req.payload.threadId,
          req.payload.messageIds,
        );
        break;
      case 'memSearchRecall':
        result = await handleMemSearchRecall(await ensureDb(), req.payload);
        break;
      case 'memInsertArchival':
        result = await handleMemInsertArchival(await ensureDb(), req.payload);
        break;
      case 'memUpdateArchival':
        result = await handleMemUpdateArchival(await ensureDb(), req.payload);
        break;
      case 'memDeleteArchival':
        await handleMemDeleteArchival(await ensureDb(), req.payload.id);
        result = true;
        break;
      case 'memSearchArchival':
        result = await handleMemSearchArchival(await ensureDb(), req.payload);
        break;
      case 'memGetStats':
        result = await handleMemGetStats(await ensureDb());
        break;
      case 'memGetPendingEmbeddings':
        result = await handleMemGetPendingEmbeddings(await ensureDb(), req.payload.limit);
        break;
      case 'memSetEmbeddings':
        result = await handleMemSetEmbeddings(
          await ensureDb(),
          req.payload.table,
          req.payload.updates,
        );
        break;
      case 'memExportAll':
        result = await handleMemExportAll(await ensureDb());
        break;
      case 'memRestoreAll':
        result = await handleMemRestoreAll(
          await ensureDb(),
          req.payload.backup,
          req.payload.mode,
        );
        break;
      case 'memApplyMem0Batch':
        result = await handleMemApplyMem0Batch(await ensureDb(), req.payload);
        break;
      case 'memSearchGraph':
        result = await handleMemSearchGraph(await ensureDb(), req.payload);
        break;
      case 'memListEntities':
        result = await handleMemListEntities(await ensureDb(), req.payload);
        break;
      case 'memListRelations':
        result = await handleMemListRelations(await ensureDb(), req.payload);
        break;
      case 'memGetHistory':
        result = await handleMemGetHistory(await ensureDb(), req.payload.targetId);
        break;
      case 'memToggleFactActive':
        await handleMemToggleFactActive(
          await ensureDb(),
          req.payload.id,
          req.payload.active,
        );
        result = true;
        break;
      case 'labUpsertProject':
        result = await handleLabUpsertProject(await ensureDb(), req.payload.project);
        break;
      case 'labListProjects':
        result = await handleLabListProjects(await ensureDb(), req.payload);
        break;
      case 'labGetProject':
        result = await handleLabGetProject(await ensureDb(), req.payload.id);
        break;
      case 'labDeleteProject':
        result = await handleLabDeleteProject(await ensureDb(), req.payload.id);
        break;
      case 'labSaveCheckpoint':
        result = await handleLabSaveCheckpoint(await ensureDb(), req.payload.record);
        break;
      case 'labGetLatestCheckpoint':
        result = await handleLabGetLatestCheckpoint(await ensureDb(), req.payload.projectId);
        break;
      case 'labUpsertArtifact':
        result = await handleLabUpsertArtifact(await ensureDb(), req.payload.artifact);
        break;
      case 'labListArtifacts':
        result = await handleLabListArtifacts(await ensureDb(), req.payload.projectId);
        break;
      case 'labExportAll':
        result = await handleLabExportAll(await ensureDb());
        break;
      case 'labRestoreAll':
        result = await handleLabRestoreAll(
          await ensureDb(),
          req.payload.backup,
          req.payload.mode,
        );
        break;
      case 'classroomSampleChunks':
        result = await handleClassroomSampleChunks(await ensureDb(), req.payload);
        break;
      case 'classroomSearchChunksForDocs':
        result = await handleClassroomSearchChunksForDocs(await ensureDb(), req.payload);
        break;
      case 'classroomCreateSession':
        result = await handleClassroomCreateSession(await ensureDb(), req.payload);
        break;
      case 'classroomListSessions':
        result = await handleClassroomListSessions(await ensureDb(), req.payload);
        break;
      case 'classroomGetSession':
        result = await handleClassroomGetSession(await ensureDb(), req.payload.id);
        break;
      case 'classroomUpdateSession':
        result = await handleClassroomUpdateSession(await ensureDb(), req.payload);
        break;
      case 'classroomDeleteSession':
        result = await handleClassroomDeleteSession(await ensureDb(), req.payload.id);
        break;
      case 'classroomAppendTrace':
        result = await handleClassroomAppendTrace(await ensureDb(), req.payload.node);
        break;
      case 'classroomUpsertMastery':
        result = await handleClassroomUpsertMastery(await ensureDb(), req.payload.rows);
        break;
      case 'classroomExportAll':
        result = await handleClassroomExportAll(await ensureDb());
        break;
      case 'classroomRestoreAll':
        result = await handleClassroomRestoreAll(
          await ensureDb(),
          req.payload.backup,
          req.payload.mode,
        );
        break;
    }

    const response: KbWorkerResponse = { id: req.id, ok: true, result };
    postMessage(response);
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    const code = (error as { name?: string })?.name;
    const response: KbWorkerResponse = {
      id: req.id,
      ok: false,
      error: err.message,
      code,
    };
    postMessage(response);
  }
});
