/// <reference lib="webworker" />

import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { indexProjectFilesAst } from './factory-ast-indexer';
import {
  resetAgentCapabilities,
  resetBuiltinCapabilities,
  seedFactoryCapabilities,
} from './factory-capability-seed';
import { FACTORY_DB_DATA_DIR, FACTORY_SCHEMA_SQL } from './factory-db.sql';
import {
  handleFactoryGetCoreProjectBlocks,
  handleFactoryGetProjectMemorySnapshot,
  handleFactoryReconcileMem0,
  handleFactorySearchProjectMemory,
  handleFactoryUpsertCoreProjectBlock,
  migrateFactoryEpisodicToMem0,
} from './factory-memory-handlers';
import {
  handleFactoryEvaluateAndPromoteCase,
  handleFactoryGetCheatsheet,
  handleFactoryListMementoCases,
  handleFactoryRecordMementoCase,
  handleFactoryRetrieveMementoCases,
  handleFactorySaveCheatsheetVersion,
  seedStarterMementoCases,
} from './factory-ttl-handlers';
import { ensureFactoryWasm } from './factory-wasm-bridge';
import type { FactoryWorkerRequest, FactoryWorkerResponse } from './factory.types';
import {
  handleFactoryAppendMessage,
  handleFactoryAttachCapabilityToAgent,
  handleFactoryDeleteAgentCapabilityEdge,
  handleFactoryDeleteBenchmarkRun,
  handleFactoryDeleteCapabilityEdge,
  handleFactoryDeleteCapabilityNode,
  handleFactoryDeleteDocs,
  handleFactoryDeleteFile,
  handleFactoryDeleteProject,
  handleFactoryDeleteTask,
  handleFactoryDetachCapabilityFromAgent,
  handleFactoryExecuteRlmQuery,
  handleFactoryGetBenchmarkRun,
  handleFactoryGetLatestCheckpoint,
  handleFactoryGetProject,
  handleFactoryHydrateCapabilities,
  handleFactoryListAgentCapabilities,
  handleFactoryListArtifacts,
  handleFactoryListBenchmarkResults,
  handleFactoryListBenchmarkRuns,
  handleFactoryListCapabilities,
  handleFactoryListCheckpoints,
  handleFactoryListDocs,
  handleFactoryListEpisodicNotes,
  handleFactoryListFiles,
  handleFactoryListMessages,
  handleFactoryListProjects,
  handleFactoryListTasks,
  handleFactoryListTurnMetrics,
  handleFactoryLoadAgentSkills,
  handleFactoryRecordTurnMetric,
  handleFactorySaveCheckpoint,
  handleFactorySearchAstHybrid,
  handleFactorySearchDocsHybrid,
  handleFactorySearchEpisodicNotes,
  handleFactoryToggleAgentCapability,
  handleFactoryToggleCapabilityNode,
  handleFactoryTouchEpisodicNotes,
  handleFactoryUpdateTaskStatus,
  handleFactoryUpsertAgentCapabilityEdge,
  handleFactoryUpsertArtifact,
  handleFactoryUpsertBenchmarkResult,
  handleFactoryUpsertBenchmarkRun,
  handleFactoryUpsertCapabilityEdge,
  handleFactoryUpsertCapabilityEmbeddings,
  handleFactoryUpsertCapabilityNode,
  handleFactoryUpsertDocs,
  handleFactoryUpsertEpisodicNote,
  handleFactoryUpsertFile,
  handleFactoryUpsertProject,
  handleFactoryUpsertTask,
  handleFactoryUpsertTasks,
} from './factory-worker-handlers';

let dbPromise: Promise<PGlite> | null = null;

async function ensureDb(): Promise<PGlite> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await PGlite.create(FACTORY_DB_DATA_DIR, {
        extensions: { vector },
      });
      await db.exec(FACTORY_SCHEMA_SQL);
      await migrateFactoryEpisodicToMem0(db).catch(() => 0);
      const wasm = await ensureFactoryWasm().catch(() => null);
      await seedFactoryCapabilities(db, wasm);
      await seedStarterMementoCases(db, wasm).catch(() => 0);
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
    case 'factoryLoadTokenizer': {
      const wasm = await ensureFactoryWasm();
      return wasm.loadTokenizerJson(req.payload.rawJson);
    }
    case 'factoryCountTokens': {
      const wasm = await ensureFactoryWasm();
      return wasm.countTokens(req.payload.text);
    }
    case 'factoryPackContext': {
      const wasm = await ensureFactoryWasm();
      return wasm.packContext(req.payload);
    }
    case 'factoryDigestLog': {
      const wasm = await ensureFactoryWasm();
      return wasm.digestLog(req.payload);
    }
    case 'factoryIndexFileAst':
      return indexProjectFilesAst(db, req.payload.projectId, [req.payload.file], {
        embeddings: req.payload.embeddings,
      });
    case 'factoryIndexProjectAst': {
      const files = req.payload.files ?? (await handleFactoryListFiles(db, req.payload.projectId));
      return indexProjectFilesAst(db, req.payload.projectId, files, {
        embeddings: req.payload.embeddings,
      });
    }
    case 'factorySearchAstHybrid': {
      const wasm = await ensureFactoryWasm();
      return handleFactorySearchAstHybrid(db, wasm, req.payload);
    }
    case 'factoryHydrateCapabilities': {
      const wasm = await ensureFactoryWasm();
      return handleFactoryHydrateCapabilities(db, wasm, req.payload);
    }
    case 'factorySeedCapabilities': {
      const wasm = await ensureFactoryWasm();
      return seedFactoryCapabilities(db, wasm, req.payload);
    }
    case 'factoryListCapabilities':
      return handleFactoryListCapabilities(db);
    case 'factoryUpsertCapabilityNode': {
      const wasm = await ensureFactoryWasm().catch(() => null);
      return handleFactoryUpsertCapabilityNode(db, wasm, req.payload.node);
    }
    case 'factoryDeleteCapabilityNode':
      return handleFactoryDeleteCapabilityNode(db, req.payload.id);
    case 'factoryToggleCapabilityNode':
      return handleFactoryToggleCapabilityNode(db, req.payload.id, req.payload.enabled);
    case 'factoryUpsertCapabilityEdge':
      return handleFactoryUpsertCapabilityEdge(db, req.payload.edge);
    case 'factoryDeleteCapabilityEdge':
      return handleFactoryDeleteCapabilityEdge(
        db,
        req.payload.sourceId,
        req.payload.targetId,
        req.payload.relation,
      );
    case 'factoryResetBuiltinCapabilities': {
      const wasm = await ensureFactoryWasm().catch(() => null);
      return resetBuiltinCapabilities(db, wasm, req.payload?.nodeId);
    }
    case 'factoryListAgentCapabilities':
      return handleFactoryListAgentCapabilities(db, req.payload.role);
    case 'factoryAttachCapabilityToAgent':
      return handleFactoryAttachCapabilityToAgent(db, req.payload);
    case 'factoryDetachCapabilityFromAgent':
      return handleFactoryDetachCapabilityFromAgent(db, req.payload.role, req.payload.nodeId);
    case 'factoryToggleAgentCapability':
      return handleFactoryToggleAgentCapability(
        db,
        req.payload.role,
        req.payload.nodeId,
        req.payload.enabled,
      );
    case 'factoryUpsertAgentCapabilityEdge':
      return handleFactoryUpsertAgentCapabilityEdge(db, req.payload.role, req.payload.edge);
    case 'factoryDeleteAgentCapabilityEdge':
      return handleFactoryDeleteAgentCapabilityEdge(
        db,
        req.payload.role,
        req.payload.sourceId,
        req.payload.targetId,
        req.payload.relation,
      );
    case 'factoryResetAgentCapabilities': {
      const wasm = await ensureFactoryWasm().catch(() => null);
      return resetAgentCapabilities(db, wasm, req.payload.role);
    }
    case 'factoryLoadAgentSkills':
      return handleFactoryLoadAgentSkills(db, req.payload.role, req.payload.skillIds);
    case 'factoryUpsertCapabilityEmbeddings':
      return handleFactoryUpsertCapabilityEmbeddings(db, req.payload.embeddings);
    case 'factoryExecuteRlmQuery': {
      const wasm = await ensureFactoryWasm();
      return handleFactoryExecuteRlmQuery(db, wasm, req.payload);
    }
    case 'factoryUpsertDocs': {
      const wasm = await ensureFactoryWasm().catch(() => null);
      return handleFactoryUpsertDocs(db, wasm, req.payload);
    }
    case 'factoryListDocs':
      return handleFactoryListDocs(db, req.payload.projectId, req.payload.url);
    case 'factoryDeleteDocs':
      return handleFactoryDeleteDocs(db, req.payload.projectId, req.payload.url);
    case 'factorySearchDocsHybrid': {
      const wasm = await ensureFactoryWasm();
      return handleFactorySearchDocsHybrid(db, wasm, req.payload);
    }
    case 'factoryUpsertEpisodicNote':
      return handleFactoryUpsertEpisodicNote(db, req.payload.note);
    case 'factoryListEpisodicNotes':
      return handleFactoryListEpisodicNotes(db, req.payload.projectId, req.payload.limit);
    case 'factorySearchEpisodicNotes': {
      const wasm = await ensureFactoryWasm().catch(() => null);
      return handleFactorySearchEpisodicNotes(db, wasm, req.payload);
    }
    case 'factoryTouchEpisodicNotes':
      return handleFactoryTouchEpisodicNotes(
        db,
        req.payload.projectId,
        req.payload.ids,
        req.payload.usedAt,
      );
    case 'factoryUpsertBenchmarkRun':
      return handleFactoryUpsertBenchmarkRun(db, req.payload.run);
    case 'factoryListBenchmarkRuns':
      return handleFactoryListBenchmarkRuns(db, req.payload?.limit);
    case 'factoryGetBenchmarkRun':
      return handleFactoryGetBenchmarkRun(db, req.payload.id);
    case 'factoryDeleteBenchmarkRun':
      return handleFactoryDeleteBenchmarkRun(db, req.payload.id);
    case 'factoryUpsertBenchmarkResult':
      return handleFactoryUpsertBenchmarkResult(db, req.payload.result);
    case 'factoryListBenchmarkResults':
      return handleFactoryListBenchmarkResults(db, req.payload.runId);
    case 'factoryUpsertTask':
      return handleFactoryUpsertTask(db, req.payload.task);
    case 'factoryUpsertTasks':
      return handleFactoryUpsertTasks(db, req.payload.tasks);
    case 'factoryListTasks':
      return handleFactoryListTasks(db, req.payload.projectId);
    case 'factoryUpdateTaskStatus':
      return handleFactoryUpdateTaskStatus(db, req.payload);
    case 'factoryDeleteTask':
      return handleFactoryDeleteTask(db, req.payload.id);
    case 'factoryAppendMessage':
      return handleFactoryAppendMessage(db, req.payload.message);
    case 'factoryListMessages':
      return handleFactoryListMessages(
        db,
        req.payload.projectId,
        req.payload.limit,
        req.payload.channel,
      );
    case 'factoryGetCoreProjectBlocks':
      return handleFactoryGetCoreProjectBlocks(db, req.payload.projectId);
    case 'factoryUpsertCoreProjectBlock':
      return handleFactoryUpsertCoreProjectBlock(
        db,
        await ensureFactoryWasm().catch(() => null),
        req.payload,
      );
    case 'factoryReconcileMem0':
      return handleFactoryReconcileMem0(
        db,
        await ensureFactoryWasm().catch(() => null),
        req.payload,
      );
    case 'factorySearchProjectMemory':
      return handleFactorySearchProjectMemory(
        db,
        await ensureFactoryWasm().catch(() => null),
        req.payload,
      );
    case 'factoryGetProjectMemorySnapshot':
      return handleFactoryGetProjectMemorySnapshot(db, req.payload.projectId);
    case 'factoryGetCheatsheet':
      return handleFactoryGetCheatsheet(db, req.payload.projectId);
    case 'factorySaveCheatsheetVersion': {
      const wasm = await ensureFactoryWasm();
      return handleFactorySaveCheatsheetVersion(db, wasm, req.payload);
    }
    case 'factoryBuildCuratorInput': {
      const wasm = await ensureFactoryWasm();
      return wasm.buildCuratorInput(req.payload);
    }
    case 'factoryRecordMementoCase': {
      const wasm = await ensureFactoryWasm();
      return handleFactoryRecordMementoCase(db, wasm, req.payload);
    }
    case 'factoryRetrieveMementoCases': {
      const wasm = await ensureFactoryWasm();
      return handleFactoryRetrieveMementoCases(db, wasm, req.payload);
    }
    case 'factoryEvaluateAndPromoteCase': {
      const wasm = await ensureFactoryWasm();
      return handleFactoryEvaluateAndPromoteCase(db, wasm, req.payload);
    }
    case 'factoryListMementoCases':
      return handleFactoryListMementoCases(db, req.payload);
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
