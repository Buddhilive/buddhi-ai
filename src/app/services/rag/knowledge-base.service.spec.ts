import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiteRtEmbeddingEngineService } from '../ai-engines/litert-embedding-engine.service';
import { ModelManagementService } from '../model-management.service';
import { LkToastService } from '../toast.service';
import {
  escapeKbLikePattern,
  GET_DOCUMENT_BY_ID_SQL,
  GET_DOCUMENT_PARENT_SECTIONS_SQL,
  HYBRID_SEARCH_RRF_SQL,
  KB_SCHEMA_SQL,
  LIST_DOCUMENTS_SQL,
  serializeVectorLiteral,
} from './knowledge-base-db.sql';
import {
  KB_EMBEDDING_MODEL_ID,
  KB_MAX_BATCH_BYTES,
  KB_WORKER_FACTORY,
  KnowledgeBaseService,
  type KbWorkerLike,
} from './knowledge-base.service';
import type { KbWorkerRequest, KbWorkerResponse } from './knowledge-base.types';

function makeUnitVector(dim: number, hotIndex: number, secondaryIndex?: number): number[] {
  const vec = new Array<number>(dim).fill(0);
  vec[hotIndex] = 1;
  if (secondaryIndex !== undefined) {
    vec[secondaryIndex] = 0.5;
  }
  const norm = Math.sqrt(vec.reduce((sum, x) => sum + x * x, 0));
  return vec.map((x) => x / norm);
}

describe('PGlite KB Schema, RRF Hybrid Search, Pagination & Cascade', () => {
  let db: PGlite;

  beforeEach(async () => {
    db = new PGlite({ extensions: { vector } });
    await db.exec(KB_SCHEMA_SQL);
  });

  afterEach(async () => {
    await db.close();
  });

  async function seedDocument(params: {
    id: string;
    title: string;
    createdAt?: number;
    parents: {
      id: string;
      headingPath: string;
      content: string;
      chunks: { id: string; content: string; pageNumber: number; embedding: number[] }[];
    }[];
  }) {
    const totalChunks = params.parents.reduce((sum, p) => sum + p.chunks.length, 0);
    const now = params.createdAt ?? Date.now();
    await db.query(
      `INSERT INTO documents (id, title, filename, mime_type, size_bytes, status, parent_count, chunk_count, created_at, updated_at)
       VALUES ($1, $2, $3, 'application/pdf', 1024, 'ready', $4, $5, $6, $6)`,
      [params.id, params.title, `${params.title}.pdf`, params.parents.length, totalChunks, now],
    );

    for (let i = 0; i < params.parents.length; i++) {
      const p = params.parents[i];
      await db.query(
        `INSERT INTO parent_sections (id, document_id, heading_path, page_start, page_end, content, token_count, section_order)
         VALUES ($1, $2, $3, 1, 2, $4, 300, $5)`,
        [p.id, params.id, p.headingPath, p.content, i],
      );
      for (const c of p.chunks) {
        await db.query(
          `INSERT INTO chunks (id, document_id, parent_id, breadcrumb, content, page_number, embedding)
           VALUES ($1, $2, $3, $4, $5, $6, $7::vector)`,
          [
            c.id,
            params.id,
            p.id,
            `[Doc: ${params.title} > ${p.headingPath}]`,
            c.content,
            c.pageNumber,
            serializeVectorLiteral(c.embedding),
          ],
        );
      }
    }
  }

  it('fuses vector and FTS results via SQL RRF (1/(60+rank)) and deduplicates parent sections', async () => {
    await seedDocument({
      id: 'doc-1',
      title: 'Physics 101',
      parents: [
        {
          id: 'p-thermo',
          headingPath: 'Chapter 3 > Thermodynamics',
          content: 'Parent section on entropy and Carnot cycle efficiency.\n\n| Cycle | Efficiency |\n| --- | --- |\n| Carnot | 1 - Tc/Th |',
          chunks: [
            {
              id: 'c-thermo-1',
              content: '[Doc: Physics 101 > Chapter 3 > Thermodynamics]\nCarnot entropy measures unavailable thermal energy.',
              pageNumber: 12,
              embedding: makeUnitVector(768, 0),
            },
            {
              id: 'c-thermo-2',
              content: '[Doc: Physics 101 > Chapter 3 > Thermodynamics]\nCarnot efficiency formula and reversible heat engines.',
              pageNumber: 13,
              embedding: makeUnitVector(768, 0, 1),
            },
          ],
        },
        {
          id: 'p-optics',
          headingPath: 'Chapter 5 > Optics',
          content: 'Parent section on Snell law refraction.',
          chunks: [
            {
              id: 'c-optics-1',
              content: '[Doc: Physics 101 > Chapter 5 > Optics]\nSnell law governs light refraction.',
              pageNumber: 40,
              embedding: makeUnitVector(768, 5),
            },
          ],
        },
      ],
    });

    const queryVec = serializeVectorLiteral(makeUnitVector(768, 0));
    const res = await db.query<{
      parent_id: string;
      document_title: string;
      heading_path: string;
      parent_content: string;
      rrf_score: number;
    }>(HYBRID_SEARCH_RRF_SQL, [queryVec, 'Carnot entropy', 4]);

    // p-thermo has 2 matching chunks, but deduped_parents returns it once with highest RRF score
    expect(res.rows.length).toBe(2);
    expect(res.rows[0].parent_id).toBe('p-thermo');
    expect(res.rows[0].document_title).toBe('Physics 101');
    expect(res.rows[0].parent_content).toContain('| Carnot | 1 - Tc/Th |');
    // Both vector rank 1 and FTS rank 1 -> 1/61 + 1/61 = 2/61 (~0.03278)
    expect(res.rows[0].rrf_score).toBeGreaterThan(1 / 61);
  });

  it('handles stop-word-only FTS queries and empty tables gracefully', async () => {
    const emptyRes = await db.query(HYBRID_SEARCH_RRF_SQL, [
      serializeVectorLiteral(makeUnitVector(768, 0)),
      'thermodynamics',
      4,
    ]);
    expect(emptyRes.rows).toEqual([]);

    await seedDocument({
      id: 'doc-stop',
      title: 'Notes',
      parents: [
        {
          id: 'p-1',
          headingPath: 'Intro',
          content: 'General notes.',
          chunks: [
            { id: 'c-1', content: 'General notes.', pageNumber: 1, embedding: makeUnitVector(768, 0) },
          ],
        },
      ],
    });

    const stopWordRes = await db.query(HYBRID_SEARCH_RRF_SQL, [
      serializeVectorLiteral(makeUnitVector(768, 0)),
      'the and or',
      4,
    ]);
    expect(stopWordRes.rows.length).toBe(1);
  });

  it('supports paginated search and ON DELETE CASCADE cleanup', async () => {
    for (let i = 1; i <= 12; i++) {
      await seedDocument({
        id: `doc-${i}`,
        title: i % 2 === 0 ? `Biology ${i}` : `Physics ${i}`,
        createdAt: 1000 + i,
        parents: [
          {
            id: `p-${i}`,
            headingPath: 'Section 1',
            content: 'Content',
            chunks: [
              { id: `c-${i}`, content: 'Content', pageNumber: 1, embedding: makeUnitVector(768, i % 10) },
            ],
          },
        ],
      });
    }

    const page1 = await db.query<{ id: string; total_count: number }>(LIST_DOCUMENTS_SQL, [
      `%${escapeKbLikePattern('Physics')}%`,
      4,
      0,
    ]);
    expect(page1.rows).toHaveLength(4);
    expect(page1.rows[0].total_count).toBe(6);

    await db.query('DELETE FROM documents WHERE id = $1', ['doc-1']);
    const remainingParents = await db.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM parent_sections WHERE document_id = 'doc-1'",
    );
    const remainingChunks = await db.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM chunks WHERE document_id = 'doc-1'",
    );
    expect(remainingParents.rows[0].count).toBe(0);
    expect(remainingChunks.rows[0].count).toBe(0);
  });

  it('fetches document metadata and parent sections ordered by section_order ASC', async () => {
    await db.query(
      `INSERT INTO documents (id, title, filename, mime_type, size_bytes, status, parent_count, chunk_count, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'ready', 3, 0, $6, $6)`,
      ['doc-ord', 'Ordered Paper', 'ordered.pdf', 'application/pdf', 2048, 1700000000000],
    );

    const insertSection = `
      INSERT INTO parent_sections (id, document_id, heading_path, page_start, page_end, content, token_count, section_order)
      VALUES ($1, 'doc-ord', $2, $3, $4, $5, 10, $6)
    `;
    await db.query(insertSection, ['sec-2', 'Conclusion', 5, 6, 'End text', 2]);
    await db.query(insertSection, ['sec-0', 'Abstract', 1, 1, 'Start text', 0]);
    await db.query(insertSection, ['sec-1', 'Methods', 2, 4, 'Middle text', 1]);

    const docRes = await db.query<{ id: string; title: string }>(GET_DOCUMENT_BY_ID_SQL, ['doc-ord']);
    expect(docRes.rows).toHaveLength(1);
    expect(docRes.rows[0].title).toBe('Ordered Paper');

    const secRes = await db.query<{ id: string; section_order: number; heading_path: string }>(
      GET_DOCUMENT_PARENT_SECTIONS_SQL,
      ['doc-ord'],
    );
    expect(secRes.rows.map((r) => r.section_order)).toEqual([0, 1, 2]);
    expect(secRes.rows.map((r) => r.heading_path)).toEqual(['Abstract', 'Methods', 'Conclusion']);

    const missingRes = await db.query(GET_DOCUMENT_BY_ID_SQL, ['missing-doc']);
    expect(missingRes.rows).toHaveLength(0);
  });
});

describe('KnowledgeBaseService', () => {
  let toastSpy: { error: ReturnType<typeof vi.fn>; success: ReturnType<typeof vi.fn>; warning: ReturnType<typeof vi.fn> };
  let embeddingSpy: {
    status: ReturnType<typeof vi.fn>;
    initialize: ReturnType<typeof vi.fn>;
    embeddings: { create: ReturnType<typeof vi.fn> };
  };
  let mockWorkerHandler: (req: KbWorkerRequest) => unknown;
  let mockModelStatus: 'available' | 'unavailable' | 'downloadable' | 'downloading';
  let refreshStatusSpy: ReturnType<typeof vi.fn<() => Promise<void>>>;

  beforeEach(() => {
    mockModelStatus = 'available';
    refreshStatusSpy = vi.fn(async () => undefined);
    toastSpy = { error: vi.fn(), success: vi.fn(), warning: vi.fn() };
    embeddingSpy = {
      status: vi.fn(() => 'ready'),
      initialize: vi.fn(async () => undefined),
      embeddings: {
        create: vi.fn(async ({ input }: { input: string[] | string }) => {
          const arr = Array.isArray(input) ? input : [input];
          return {
            data: arr.map((_, i) => ({ index: i, embedding: makeUnitVector(768, 0) })),
          };
        }),
      },
    };

    mockWorkerHandler = (req) => {
      switch (req.type) {
        case 'init':
        case 'deleteDocument':
          return true;
        case 'countReadyDocuments':
          return 1;
        case 'parseAndChunk':
          return {
            document: {
              id: req.payload.documentId,
              title: req.payload.title,
              filename: req.payload.filename,
              mimeType: req.payload.mimeType,
              sizeBytes: req.payload.sizeBytes,
              parentCount: 1,
              chunkCount: 1,
            },
            parents: [
              {
                id: 'p-1',
                documentId: req.payload.documentId,
                headingPath: 'Intro',
                pageStart: 1,
                pageEnd: 1,
                content: 'Parent content',
                tokenCount: 10,
                sectionOrder: 0,
              },
            ],
            chunks: [
              {
                id: 'c-1',
                documentId: req.payload.documentId,
                parentId: 'p-1',
                breadcrumb: `[Doc: ${req.payload.title} > Intro]`,
                content: `[Doc: ${req.payload.title} > Intro]\nChild content`,
                pageNumber: 1,
                bbox: null,
              },
            ],
          };
        case 'persistDocument':
          return req.payload.document;
        case 'getDocumentContent':
          if (req.payload.documentId === 'doc-ready') {
            return {
              document: {
                id: 'doc-ready',
                title: 'Ready Doc',
                filename: 'ready.md',
                mimeType: 'text/markdown',
                sizeBytes: 512,
                status: 'ready',
                errorMessage: null,
                parentCount: 2,
                chunkCount: 2,
                createdAt: 1700000000000,
                updatedAt: 1700000000000,
              },
              sections: [
                {
                  id: 's-1',
                  documentId: 'doc-ready',
                  headingPath: 'Intro',
                  pageStart: 1,
                  pageEnd: 1,
                  content: 'Hello world',
                  tokenCount: 4,
                  sectionOrder: 0,
                },
                {
                  id: 's-2',
                  documentId: 'doc-ready',
                  headingPath: 'Details',
                  pageStart: 2,
                  pageEnd: 3,
                  content: 'More details',
                  tokenCount: 5,
                  sectionOrder: 1,
                },
              ],
            };
          }
          if (req.payload.documentId === 'doc-indexing') {
            return {
              document: {
                id: 'doc-indexing',
                title: 'Indexing Doc',
                filename: 'indexing.pdf',
                mimeType: 'application/pdf',
                sizeBytes: 512,
                status: 'indexing',
                errorMessage: null,
                parentCount: 0,
                chunkCount: 0,
                createdAt: 1700000000000,
                updatedAt: 1700000000000,
              },
              sections: [],
            };
          }
          return null;
        default:
          return [];
      }
    };

    const mockWorker: KbWorkerLike = {
      postMessage(message: KbWorkerRequest) {
        queueMicrotask(() => {
          const listeners = messageListeners;
          try {
            const result = mockWorkerHandler(message);
            const resp: KbWorkerResponse = { id: message.id, ok: true, result };
            listeners.forEach((fn) => fn({ data: resp } as MessageEvent<KbWorkerResponse>));
          } catch (err) {
            const resp: KbWorkerResponse = {
              id: message.id,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            };
            listeners.forEach((fn) => fn({ data: resp } as MessageEvent<KbWorkerResponse>));
          }
        });
      },
      terminate: vi.fn(),
      addEventListener(type, listener) {
        if (type === 'message') {
          messageListeners.push(listener as (e: MessageEvent<KbWorkerResponse>) => void);
        }
      },
    };
    const messageListeners: ((e: MessageEvent<KbWorkerResponse>) => void)[] = [];

    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: KB_WORKER_FACTORY, useValue: () => mockWorker },
        { provide: LkToastService, useValue: toastSpy },
        { provide: LiteRtEmbeddingEngineService, useValue: embeddingSpy },
        {
          provide: ModelManagementService,
          useValue: {
            models: () => [{ id: KB_EMBEDDING_MODEL_ID, status: mockModelStatus }],
            refreshStatus: () => refreshStatusSpy(),
          },
        },
      ],
    });
  });

  it('rejects batches exceeding 5 files or 25 MB with a Sonner error', async () => {
    const service = TestBed.inject(KnowledgeBaseService);
    const sixFiles = Array.from({ length: 6 }, (_, i) => new File(['hi'], `doc-${i}.md`));
    await service.ingestFiles(sixFiles);
    expect(toastSpy.error).toHaveBeenCalledWith(
      'Upload rejected',
      expect.objectContaining({ description: expect.stringContaining('at most 5 files') }),
    );

    toastSpy.error.mockClear();
    const bigFile = new File(['x'], 'huge.pdf');
    Object.defineProperty(bigFile, 'size', { value: KB_MAX_BATCH_BYTES + 1024 });
    await service.ingestFiles([bigFile]);
    expect(toastSpy.error).toHaveBeenCalledWith(
      'Upload rejected',
      expect.objectContaining({ description: expect.stringContaining('25 MB') }),
    );
  });

  it('attaches beforeunload while active and isolates per-file errors', async () => {
    const service = TestBed.inject(KnowledgeBaseService);
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    let sawActiveBeforeUnload = false;
    mockWorkerHandler = (req) => {
      if (req.type === 'parseAndChunk') {
        const evt = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(evt);
        sawActiveBeforeUnload = evt.defaultPrevented;
        if (req.payload.filename === 'bad.pdf') {
          throw new Error('Encrypted PDF');
        }
        return {
          document: {
            id: req.payload.documentId,
            title: req.payload.title,
            filename: req.payload.filename,
            mimeType: req.payload.mimeType,
            sizeBytes: req.payload.sizeBytes,
            parentCount: 1,
            chunkCount: 1,
          },
          parents: [
            {
              id: 'p-1',
              documentId: req.payload.documentId,
              headingPath: 'Intro',
              pageStart: 1,
              pageEnd: 1,
              content: 'Parent',
              tokenCount: 5,
              sectionOrder: 0,
            },
          ],
          chunks: [
            {
              id: 'c-1',
              documentId: req.payload.documentId,
              parentId: 'p-1',
              breadcrumb: '[Doc: good > Intro]',
              content: '[Doc: good > Intro]\nChild',
              pageNumber: 1,
              bbox: null,
            },
          ],
        };
      }
      if (req.type === 'persistDocument') return req.payload.document;
      if (req.type === 'countReadyDocuments') return 1;
      return true;
    };

    const bad = new File(['bad'], 'bad.pdf', { type: 'application/pdf' });
    const good = new File(['# Good'], 'good.md', { type: 'text/markdown' });
    await service.ingestFiles([bad, good]);

    expect(sawActiveBeforeUnload).toBe(true);
    expect(service.isActive()).toBe(false);
    expect(service.jobState()?.files[0].stage).toBe('failed');
    expect(service.jobState()?.files[1].stage).toBe('ready');
    expect(toastSpy.error).toHaveBeenCalled();
    expect(toastSpy.success).toHaveBeenCalled();

    const idleEvt = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(idleEvt);
    expect(idleEvt.defaultPrevented).toBe(false);
    consoleSpy.mockRestore();
  });

  it('refreshes model status when EmbeddingGemma 2 is initially unavailable before initializing', async () => {
    embeddingSpy.status.mockReturnValue('idle');
    mockModelStatus = 'unavailable';
    refreshStatusSpy.mockImplementation(async () => {
      mockModelStatus = 'available';
    });

    const service = TestBed.inject(KnowledgeBaseService);
    const ready = await service.ensureEmbeddingEngineReady();

    expect(refreshStatusSpy).toHaveBeenCalledTimes(1);
    expect(ready).toBe(true);
    expect(embeddingSpy.initialize).toHaveBeenCalledWith(KB_EMBEDDING_MODEL_ID);
    expect(toastSpy.error).not.toHaveBeenCalled();
  });

  it('loads document content and ordered sections via worker RPC and handles missing/non-ready docs', async () => {
    const service = TestBed.inject(KnowledgeBaseService);

    const readyDoc = await service.getDocumentContent('doc-ready');
    expect(readyDoc?.document.title).toBe('Ready Doc');
    expect(readyDoc?.sections.map((s) => s.sectionOrder)).toEqual([0, 1]);
    expect(toastSpy.warning).not.toHaveBeenCalled();

    const missingSilent = await service.getDocumentContent('does-not-exist', { silent: true });
    expect(missingSilent).toBeNull();
    expect(toastSpy.warning).not.toHaveBeenCalled();

    const indexingDoc = await service.getDocumentContent('doc-indexing');
    expect(indexingDoc).toBeNull();
    expect(toastSpy.warning).toHaveBeenCalled();
  });
});
