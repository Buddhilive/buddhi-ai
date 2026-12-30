import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { describe, expect, it } from 'vitest';
import { MEMORY_SCHEMA_SQL } from '../memory/memory-db.sql';
import { KB_SCHEMA_SQL } from '../rag/knowledge-base-db.sql';
import {
  handleClassroomAppendTrace,
  handleClassroomCreateSession,
  handleClassroomDeleteSession,
  handleClassroomGetSession,
  handleClassroomListSessions,
  handleClassroomSampleChunks,
  handleClassroomSearchChunksForDocs,
  handleClassroomUpdateSession,
} from './classroom-db-handlers';
import { CLASSROOM_SCHEMA_SQL } from './classroom-db.sql';
import {
  buildHeuristicLesson,
  extractJsonObject,
  formatChunksWithinBudget,
  parseLessonJson,
} from './classroom-synthesizer.utils';
import type { ClassroomSampledChunk } from './classroom.types';

const SAMPLE_CHUNKS: ClassroomSampledChunk[] = Array.from({ length: 6 }, (_, i) => ({
  chunkId: `c-${i}`,
  parentId: `p-${i}`,
  documentId: 'doc-1',
  documentTitle: 'Algorithms 101',
  headingPath: `Chapter ${i + 1} > Topic ${i + 1}`,
  pageNumber: i + 1,
  content: `Topic ${i + 1} explains an essential concept in algorithm design. It balances time and space complexity cleanly for learners.`,
  orderIndex: i,
}));

describe('classroom-synthesizer helpers', () => {
  it('extracts JSON from markdown fences or prose', () => {
    expect(extractJsonObject('```json\n{"slides":[1]}\n```')).toBe('{"slides":[1]}');
    expect(extractJsonObject('Here you go: {"overview":"ok","slides":[]}')).toBe(
      '{"overview":"ok","slides":[]}',
    );
    expect(extractJsonObject('no json here')).toBeNull();
  });

  it('parses valid SLM lesson JSON and resolves chunk citations', () => {
    const raw = JSON.stringify({
      overview: 'Intro overview',
      slides: [
        {
          title: 'Big-O Basics',
          summary: 'Describes growth rates.',
          keyPoints: ['Constant vs linear', 'Drop lower terms'],
          teacherIntro: 'Welcome to Big-O!',
          checkQuestion: 'What is O(1)?',
          difficulty: 0.3,
          chunkIndices: [0, 1],
        },
      ],
    });
    const plan = parseLessonJson(raw, SAMPLE_CHUNKS, 'Algorithms', 'gemma-4');
    expect(plan).not.toBeNull();
    expect(plan!.generatedBy).toBe('slm');
    expect(plan!.slides).toHaveLength(1);
    expect(plan!.slides[0].citations).toHaveLength(2);
    expect(plan!.slides[0].sourceChunkIds).toEqual(['c-0', 'c-1']);
  });

  it('falls back to deterministic heuristic lesson plan', () => {
    const plan = buildHeuristicLesson(SAMPLE_CHUNKS, 'Complexity');
    expect(plan.generatedBy).toBe('heuristic');
    expect(plan.slides.length).toBeGreaterThanOrEqual(3);
    expect(plan.slides.length).toBeLessThanOrEqual(6);
    expect(plan.slides[0].citations.length).toBeGreaterThan(0);
  });

  it('caps formatted chunk context within character budget', () => {
    const out = formatChunksWithinBudget(SAMPLE_CHUNKS, 400);
    expect(out.length).toBeLessThanOrEqual(450);
    expect(out).toContain('[Chunk 0]');
  });
});

describe('classroom-db-handlers', () => {
  it('supports sampling chunks, creating sessions, updating slides, tracing, and deleting', async () => {
    const db = await PGlite.create({ extensions: { vector } });
    try {
      await db.exec(KB_SCHEMA_SQL);
      await db.exec(MEMORY_SCHEMA_SQL);
      await db.exec(CLASSROOM_SCHEMA_SQL);

      const now = Date.now();
      const zeroVec = `[${Array(768).fill(0).join(',')}]`;
      await db.query(
        `INSERT INTO documents (id, title, filename, mime_type, size_bytes, status, created_at, updated_at)
         VALUES ('doc-1', 'Algorithms 101', 'alg.pdf', 'application/pdf', 1000, 'ready', $1, $1);`,
        [now],
      );
      await db.query(
        `INSERT INTO parent_sections (id, document_id, heading_path, page_start, page_end, content, token_count, section_order)
         VALUES ('p-1', 'doc-1', 'Chapter 1 > Graphs', 1, 2, 'Graphs connect vertices with edges.', 10, 0);`,
      );
      await db.query(
        `INSERT INTO chunks (id, document_id, parent_id, breadcrumb, content, page_number, embedding)
         VALUES
           ('c-1', 'doc-1', 'p-1', 'Chapter 1 > Graphs', 'Breadth-first search explores level by level using a queue.', 1, $1::vector),
           ('c-2', 'doc-1', 'p-1', 'Chapter 1 > Graphs', 'Depth-first search explores deeply using recursion or a stack.', 2, $1::vector);`,
        [zeroVec],
      );

      const sampled = await handleClassroomSampleChunks(db, {
        documentIds: ['doc-1'],
        maxChunks: 12,
      });
      expect(sampled).toHaveLength(2);

      const searched = await handleClassroomSearchChunksForDocs(db, {
        documentIds: ['doc-1'],
        query: 'queue',
        limit: 2,
      });
      expect(searched[0].chunkId).toBe('c-1');

      const bundle = await handleClassroomCreateSession(db, {
        session: {
          id: 'sess-1',
          title: 'Graphs Lesson',
          topic: 'Graphs',
          documentIds: ['doc-1'],
          stage: 'introduce',
          status: 'active',
          activeConceptId: 'concept-1',
          lessonPlan: { generatedBy: 'heuristic', slides: [] },
          metadata: { slideCount: 1 },
          createdAt: now,
          updatedAt: now,
        },
        concepts: [
          {
            id: 'concept-1',
            sessionId: 'sess-1',
            label: 'BFS',
            summary: 'Level-order traversal',
            orderIndex: 0,
            prerequisiteIds: [],
            difficulty: 0.4,
            sourceChunkIds: ['c-1'],
            metadata: {},
            createdAt: now,
            updatedAt: now,
          },
        ],
        mastery: [
          {
            id: 'm-1',
            conceptId: 'concept-1',
            sessionId: 'sess-1',
            mastery: 0,
            confidence: 0,
            stability: 1,
            misconceptions: [],
            attempts: 0,
            lastReviewedAt: null,
            nextReviewAt: null,
            updatedAt: now,
          },
        ],
        traces: [
          {
            id: 't-1',
            sessionId: 'sess-1',
            parentId: null,
            level: 1,
            role: 'system',
            speakerId: 'system',
            conceptId: null,
            content: 'Session overview',
            metadata: {},
            createdAt: now,
          },
        ],
      });

      expect(bundle.session.id).toBe('sess-1');
      expect(bundle.concepts).toHaveLength(1);
      expect(bundle.mastery).toHaveLength(1);
      expect(bundle.traces).toHaveLength(1);

      const t2 = await handleClassroomAppendTrace(db, {
        id: 't-2',
        sessionId: 'sess-1',
        parentId: 't-1',
        level: 3,
        role: 'learner',
        speakerId: 'learner',
        conceptId: 'concept-1',
        content: 'How does BFS differ from DFS?',
        metadata: {},
        createdAt: now + 10,
      });
      expect(t2.role).toBe('learner');

      const updated = await handleClassroomUpdateSession(db, {
        id: 'sess-1',
        stage: 'explore',
        updatedAt: now + 20,
      });
      expect(updated?.stage).toBe('explore');

      const listed = await handleClassroomListSessions(db, { search: 'graphs' });
      expect(listed).toHaveLength(1);

      const reloaded = await handleClassroomGetSession(db, 'sess-1');
      expect(reloaded?.traces).toHaveLength(2);

      const deleted = await handleClassroomDeleteSession(db, 'sess-1');
      expect(deleted).toBe(true);
    } finally {
      await db.close();
    }
  });
});
