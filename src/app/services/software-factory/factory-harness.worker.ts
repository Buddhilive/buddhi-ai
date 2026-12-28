/// <reference lib="webworker" />

import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { FACTORY_DB_DATA_DIR, FACTORY_SCHEMA_SQL } from './factory-db.sql';
import type { FactoryWorkerRequest, FactoryWorkerResponse } from './factory.types';
import {
  handleFactoryDeleteFile,
  handleFactoryDeleteProject,
  handleFactoryGetLatestCheckpoint,
  handleFactoryGetProject,
  handleFactoryListArtifacts,
  handleFactoryListCheckpoints,
  handleFactoryListFiles,
  handleFactoryListProjects,
  handleFactoryListTurnMetrics,
  handleFactoryRecordTurnMetric,
  handleFactorySaveCheckpoint,
  handleFactoryUpsertArtifact,
  handleFactoryUpsertFile,
  handleFactoryUpsertProject,
} from './factory-worker-handlers';

let dbPromise: Promise<PGlite> | null = null;

async function ensureDb(): Promise<PGlite> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await PGlite.create(FACTORY_DB_DATA_DIR, {
        extensions: { vector },
      });
      await db.exec(FACTORY_SCHEMA_SQL);
      return db;
    })();
  }
  return dbPromise;
}

async function dispatch(req: FactoryWorkerRequest): Promise<unknown> {
  if (req.type === 'factoryPing') {
    await ensureDb();
    return { ready: true, db: FACTORY_DB_DATA_DIR };
  }

  const db = await ensureDb();
  switch (req.type) {
    case 'factoryUpsertProject':
      return handleFactoryUpsertProject(db, req.payload.project);
    case 'factoryListProjects':
      return handleFactoryListProjects(db, req.payload);
    case 'factoryGetProject':
      return handleFactoryGetProject(db, req.payload.id);
    case 'factoryDeleteProject':
      return handleFactoryDeleteProject(db, req.payload.id);
    case 'factorySaveCheckpoint':
      return handleFactorySaveCheckpoint(db, req.payload.record);
    case 'factoryGetLatestCheckpoint':
      return handleFactoryGetLatestCheckpoint(db, req.payload.projectId);
    case 'factoryListCheckpoints':
      return handleFactoryListCheckpoints(db, req.payload.projectId, req.payload.limit);
    case 'factoryUpsertArtifact':
      return handleFactoryUpsertArtifact(db, req.payload.artifact);
    case 'factoryListArtifacts':
      return handleFactoryListArtifacts(db, req.payload.projectId);
    case 'factoryUpsertFile':
      return handleFactoryUpsertFile(db, req.payload.file);
    case 'factoryListFiles':
      return handleFactoryListFiles(db, req.payload.projectId);
    case 'factoryDeleteFile':
      return handleFactoryDeleteFile(db, req.payload.projectId, req.payload.path);
    case 'factoryRecordTurnMetric':
      return handleFactoryRecordTurnMetric(db, req.payload.metric);
    case 'factoryListTurnMetrics':
      return handleFactoryListTurnMetrics(db, req.payload.projectId, req.payload.limit);
  }
}

addEventListener('message', (event: MessageEvent<FactoryWorkerRequest>) => {
  const req = event.data;
  if (!req || typeof req.id !== 'number') return;

  void dispatch(req)
    .then((result) => {
      const response: FactoryWorkerResponse = { id: req.id, ok: true, result };
      postMessage(response);
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      const response: FactoryWorkerResponse = { id: req.id, ok: false, error: message };
      postMessage(response);
    });
});
