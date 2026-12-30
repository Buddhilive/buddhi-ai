import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { describe, expect, it } from 'vitest';
import { MEMORY_SCHEMA_SQL } from '../memory/memory-db.sql';
import { KB_SCHEMA_SQL } from '../rag/knowledge-base-db.sql';
import { CLASSROOM_SCHEMA_SQL } from './classroom-db.sql';

describe('CLASSROOM_SCHEMA_SQL', () => {
  it('initializes idempotently alongside KB and Memory schemas without duplicating mem0_triplets', async () => {
    const db = await PGlite.create({ extensions: { vector } });
    try {
      await db.exec(KB_SCHEMA_SQL);
      await db.exec(MEMORY_SCHEMA_SQL);
      await db.exec(CLASSROOM_SCHEMA_SQL);
      // Verify idempotency on repeated startup
      await db.exec(CLASSROOM_SCHEMA_SQL);

      const res = await db.query<{ tablename: string }>(`
        SELECT tablename
        FROM pg_tables
        WHERE schemaname = 'public'
          AND tablename IN (
            'classroom_sessions',
            'concept_graph_nodes',
            'learner_mastery',
            'trace_forest_nodes',
            'mem0_triplets',
            'mem_entities',
            'mem_relations'
          )
        ORDER BY tablename;
      `);

      const names = res.rows.map((r) => r.tablename);
      expect(names).toEqual([
        'classroom_sessions',
        'concept_graph_nodes',
        'learner_mastery',
        'mem_entities',
        'mem_relations',
        'trace_forest_nodes',
      ]);
      expect(names).not.toContain('mem0_triplets');
    } finally {
      await db.close();
    }
  });

  it('supports basic inserts and enforces trace_forest_nodes level check', async () => {
    const db = await PGlite.create({ extensions: { vector } });
    try {
      await db.exec(KB_SCHEMA_SQL);
      await db.exec(MEMORY_SCHEMA_SQL);
      await db.exec(CLASSROOM_SCHEMA_SQL);

      const now = Date.now();
      await db.query(
        `INSERT INTO classroom_sessions (id, title, topic, document_ids, created_at, updated_at)
         VALUES ($1, $2, $3, $4::text[], $5, $5);`,
        ['sess-1', 'Intro to Graphs', 'Graphs', ['doc-a', 'doc-b'], now],
      );
      await db.query(
        `INSERT INTO concept_graph_nodes (id, session_id, label, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $4);`,
        ['c-1', 'sess-1', 'BFS', now],
      );
      await db.query(
        `INSERT INTO learner_mastery (id, concept_id, session_id, mastery, updated_at)
         VALUES ($1, $2, $3, $4, $5);`,
        ['m-1', 'c-1', 'sess-1', 0.4, now],
      );
      await db.query(
        `INSERT INTO trace_forest_nodes (id, session_id, level, role, content, created_at)
         VALUES ($1, $2, $3, $4, $5, $6);`,
        ['t-1', 'sess-1', 1, 'system', 'Session started', now],
      );

      await expect(
        db.query(
          `INSERT INTO trace_forest_nodes (id, session_id, level, role, content, created_at)
           VALUES ($1, $2, $3, $4, $5, $6);`,
          ['t-bad', 'sess-1', 4, 'system', 'Invalid level', now],
        ),
      ).rejects.toThrow();
    } finally {
      await db.close();
    }
  });
});
