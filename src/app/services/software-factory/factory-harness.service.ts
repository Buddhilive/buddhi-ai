import { isPlatformBrowser } from '@angular/common';
import { DestroyRef, inject, Injectable, InjectionToken, PLATFORM_ID } from '@angular/core';
import type { CoreMemoryBlock } from '../memory/memory.types';
import type {
  FactoryCoreBlockLabel,
  FactoryMem0ReconcileInput,
  FactoryMem0ReconcileResult,
  FactoryMemorySearchResult,
  FactoryProjectMemorySnapshot,
} from './factory-memory-handlers';
import type {
  FactoryAgentCapabilityGraphSnapshot,
  FactoryAstIndexResult,
  FactoryAstSearchHit,
  FactoryCapabilityEdgeRecord,
  FactoryCapabilityGraphSnapshot,
  FactoryCapabilityHydrationResult,
  FactoryCapabilityNodeRecord,
  FactoryCapabilityNodeUpsertInput,
  FactoryCapabilityRelation,
  FactoryCapabilitySeedEdge,
  FactoryCapabilitySeedNode,
  FactoryCapabilitySeedResult,
  FactoryCapabilitySource,
  FactoryCheatsheetRecord,
  FactoryCheatsheetSaveResult,
  FactoryDepthGateRequest,
  FactoryDocChunkInput,
  FactoryDocRecord,
  FactoryDocSearchHit,
  FactoryEpisodicNote,
  FactoryEpisodicNoteInput,
  FactoryEpisodicSearchHit,
  FactoryFileRecord,
  FactoryGateContext,
  FactoryLoadedSkillResult,
  FactoryLogDigestRequest,
  FactoryLogDigestResult,
  FactoryMementoCaseInput,
  FactoryMementoCaseRecord,
  FactoryMementoRetrieveResult,
  FactoryPackRequest,
  FactoryPackResult,
  FactoryRlmExecResult,
  FactoryRole,
  FactorySkillEvalRecord,
  FactoryTokenizerInfo,
  FactoryWorkerRequest,
  FactoryWorkerResponse,
} from './factory.types';

export interface FactoryWorkerLike {
  postMessage(message: FactoryWorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
  addEventListener(
    type: 'message' | 'error',
    listener: (event: MessageEvent<FactoryWorkerResponse> | ErrorEvent) => void,
  ): void;
}

export const FACTORY_WORKER_FACTORY = new InjectionToken<() => FactoryWorkerLike | null>(
  'FACTORY_WORKER_FACTORY',
);

interface PendingRpc {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
}

/**
 * Main-thread RPC client for the dedicated Software Factory Web Worker
 * (`factory-harness.worker.ts`), which owns the isolated `idb://buddhi-factory`
 * PGlite database and (in Phase 1+) the embedded Rust WASM core & web-tree-sitter.
 */
@Injectable({ providedIn: 'root' })
export class FactoryHarnessService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly customWorkerFactory = inject(FACTORY_WORKER_FACTORY, { optional: true });

  private worker: FactoryWorkerLike | null = null;
  private rpcId = 0;
  private readonly pendingRpcs = new Map<number, PendingRpc>();

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.terminateWorker();
    });
  }

  async executeWorkerRpc<T>(request: FactoryWorkerRequest, transfer?: Transferable[]): Promise<T> {
    if (!this.isBrowser) {
      throw new Error('Software Factory worker is unavailable during server-side rendering.');
    }
    const worker = this.ensureWorker();
    const id = ++this.rpcId;
    const payload = { ...request, id } as FactoryWorkerRequest;

    return new Promise<T>((resolve, reject) => {
      this.pendingRpcs.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      worker.postMessage(payload, transfer);
    });
  }

  async ping(): Promise<{ ready: boolean; db: string }> {
    return this.executeWorkerRpc<{ ready: boolean; db: string }>({
      id: 0,
      type: 'factoryPing',
    });
  }

  async loadTokenizer(rawJson: string): Promise<FactoryTokenizerInfo> {
    return this.executeWorkerRpc<FactoryTokenizerInfo>({
      id: 0,
      type: 'factoryLoadTokenizer',
      payload: { rawJson },
    });
  }

  async countTokens(text: string): Promise<number> {
    return this.executeWorkerRpc<number>({
      id: 0,
      type: 'factoryCountTokens',
      payload: { text },
    });
  }

  async packContext(request: FactoryPackRequest): Promise<FactoryPackResult> {
    return this.executeWorkerRpc<FactoryPackResult>({
      id: 0,
      type: 'factoryPackContext',
      payload: request,
    });
  }

  async digestLog(request: FactoryLogDigestRequest): Promise<FactoryLogDigestResult> {
    return this.executeWorkerRpc<FactoryLogDigestResult>({
      id: 0,
      type: 'factoryDigestLog',
      payload: request,
    });
  }

  async indexFileAst(
    projectId: string,
    file: Pick<FactoryFileRecord, 'path' | 'language' | 'content'>,
    embeddings?: Readonly<Record<string, readonly number[]>>,
  ): Promise<FactoryAstIndexResult> {
    return this.executeWorkerRpc<FactoryAstIndexResult>({
      id: 0,
      type: 'factoryIndexFileAst',
      payload: { projectId, file, embeddings },
    });
  }

  async indexProjectAst(
    projectId: string,
    files?: readonly Pick<FactoryFileRecord, 'path' | 'language' | 'content'>[],
    embeddings?: Readonly<Record<string, readonly number[]>>,
  ): Promise<FactoryAstIndexResult> {
    return this.executeWorkerRpc<FactoryAstIndexResult>({
      id: 0,
      type: 'factoryIndexProjectAst',
      payload: { projectId, files, embeddings },
    });
  }

  async searchAstHybrid(params: {
    readonly projectId: string;
    readonly query: string;
    readonly queryEmbedding?: readonly number[];
    readonly limit?: number;
  }): Promise<readonly FactoryAstSearchHit[]> {
    return this.executeWorkerRpc<readonly FactoryAstSearchHit[]>({
      id: 0,
      type: 'factorySearchAstHybrid',
      payload: params,
    });
  }

  async hydrateCapabilities(params: {
    readonly query: string;
    readonly queryEmbedding?: readonly number[];
    readonly context: FactoryGateContext;
    readonly tokenBudget?: number;
    readonly progressive?: boolean;
    readonly excludeIds?: readonly string[];
  }): Promise<FactoryCapabilityHydrationResult> {
    return this.executeWorkerRpc<FactoryCapabilityHydrationResult>({
      id: 0,
      type: 'factoryHydrateCapabilities',
      payload: params,
    });
  }

  async seedCapabilities(options?: {
    readonly force?: boolean;
    readonly nodes?: readonly FactoryCapabilitySeedNode[];
    readonly edges?: readonly FactoryCapabilitySeedEdge[];
  }): Promise<FactoryCapabilitySeedResult> {
    return this.executeWorkerRpc<FactoryCapabilitySeedResult>({
      id: 0,
      type: 'factorySeedCapabilities',
      payload: options,
    });
  }

  async listCapabilities(): Promise<FactoryCapabilityGraphSnapshot> {
    return this.executeWorkerRpc<FactoryCapabilityGraphSnapshot>({
      id: 0,
      type: 'factoryListCapabilities',
    });
  }

  async upsertCapabilityNode(
    node: FactoryCapabilityNodeUpsertInput,
  ): Promise<FactoryCapabilityNodeRecord> {
    return this.executeWorkerRpc<FactoryCapabilityNodeRecord>({
      id: 0,
      type: 'factoryUpsertCapabilityNode',
      payload: { node },
    });
  }

  async deleteCapabilityNode(id: string): Promise<boolean> {
    return this.executeWorkerRpc<boolean>({
      id: 0,
      type: 'factoryDeleteCapabilityNode',
      payload: { id },
    });
  }

  async toggleCapabilityNode(
    id: string,
    enabled: boolean,
  ): Promise<FactoryCapabilityNodeRecord | null> {
    return this.executeWorkerRpc<FactoryCapabilityNodeRecord | null>({
      id: 0,
      type: 'factoryToggleCapabilityNode',
      payload: { id, enabled },
    });
  }

  async upsertCapabilityEdge(
    edge: FactoryCapabilityEdgeRecord,
  ): Promise<FactoryCapabilityEdgeRecord> {
    return this.executeWorkerRpc<FactoryCapabilityEdgeRecord>({
      id: 0,
      type: 'factoryUpsertCapabilityEdge',
      payload: { edge },
    });
  }

  async deleteCapabilityEdge(
    sourceId: string,
    targetId: string,
    relation: FactoryCapabilityRelation,
  ): Promise<boolean> {
    return this.executeWorkerRpc<boolean>({
      id: 0,
      type: 'factoryDeleteCapabilityEdge',
      payload: { sourceId, targetId, relation },
    });
  }

  async resetBuiltinCapabilities(nodeId?: string): Promise<FactoryCapabilitySeedResult> {
    return this.executeWorkerRpc<FactoryCapabilitySeedResult>({
      id: 0,
      type: 'factoryResetBuiltinCapabilities',
      payload: nodeId ? { nodeId } : undefined,
    });
  }

  async listAgentCapabilities(role: FactoryRole): Promise<FactoryAgentCapabilityGraphSnapshot> {
    return this.executeWorkerRpc<FactoryAgentCapabilityGraphSnapshot>({
      id: 0,
      type: 'factoryListAgentCapabilities',
      payload: { role },
    });
  }

  async attachCapabilityToAgent(params: {
    readonly role: FactoryRole;
    readonly nodeId: string;
    readonly enabled?: boolean;
    readonly source?: FactoryCapabilitySource;
  }): Promise<boolean> {
    return this.executeWorkerRpc<boolean>({
      id: 0,
      type: 'factoryAttachCapabilityToAgent',
      payload: params,
    });
  }

  async detachCapabilityFromAgent(role: FactoryRole, nodeId: string): Promise<boolean> {
    return this.executeWorkerRpc<boolean>({
      id: 0,
      type: 'factoryDetachCapabilityFromAgent',
      payload: { role, nodeId },
    });
  }

  async toggleAgentCapability(
    role: FactoryRole,
    nodeId: string,
    enabled: boolean,
  ): Promise<boolean> {
    return this.executeWorkerRpc<boolean>({
      id: 0,
      type: 'factoryToggleAgentCapability',
      payload: { role, nodeId, enabled },
    });
  }

  async upsertAgentCapabilityEdge(
    role: FactoryRole,
    edge: FactoryCapabilityEdgeRecord,
  ): Promise<FactoryCapabilityEdgeRecord> {
    return this.executeWorkerRpc<FactoryCapabilityEdgeRecord>({
      id: 0,
      type: 'factoryUpsertAgentCapabilityEdge',
      payload: { role, edge },
    });
  }

  async deleteAgentCapabilityEdge(
    role: FactoryRole,
    sourceId: string,
    targetId: string,
    relation: FactoryCapabilityRelation,
  ): Promise<boolean> {
    return this.executeWorkerRpc<boolean>({
      id: 0,
      type: 'factoryDeleteAgentCapabilityEdge',
      payload: { role, sourceId, targetId, relation },
    });
  }

  async resetAgentCapabilities(role: FactoryRole): Promise<FactoryCapabilitySeedResult> {
    return this.executeWorkerRpc<FactoryCapabilitySeedResult>({
      id: 0,
      type: 'factoryResetAgentCapabilities',
      payload: { role },
    });
  }

  async loadAgentSkills(
    role: FactoryRole,
    skillIds: readonly string[],
  ): Promise<FactoryLoadedSkillResult> {
    return this.executeWorkerRpc<FactoryLoadedSkillResult>({
      id: 0,
      type: 'factoryLoadAgentSkills',
      payload: { role, skillIds },
    });
  }

  async upsertCapabilityEmbeddings(
    embeddings: Readonly<Record<string, readonly number[]>>,
  ): Promise<{ readonly updatedCount: number }> {
    return this.executeWorkerRpc<{ readonly updatedCount: number }>({
      id: 0,
      type: 'factoryUpsertCapabilityEmbeddings',
      payload: { embeddings },
    });
  }

  async executeRlmQuery(request: FactoryDepthGateRequest): Promise<FactoryRlmExecResult> {
    return this.executeWorkerRpc<FactoryRlmExecResult>({
      id: 0,
      type: 'factoryExecuteRlmQuery',
      payload: request,
    });
  }

  async upsertDocs(
    projectId: string,
    chunks: readonly FactoryDocChunkInput[],
  ): Promise<{ readonly upsertedCount: number; readonly urls: readonly string[] }> {
    return this.executeWorkerRpc<{ readonly upsertedCount: number; readonly urls: readonly string[] }>({
      id: 0,
      type: 'factoryUpsertDocs',
      payload: { projectId, chunks },
    });
  }

  async listDocs(projectId: string, url?: string): Promise<readonly FactoryDocRecord[]> {
    return this.executeWorkerRpc<readonly FactoryDocRecord[]>({
      id: 0,
      type: 'factoryListDocs',
      payload: { projectId, url },
    });
  }

  async deleteDocs(projectId: string, url?: string): Promise<{ readonly deletedCount: number }> {
    return this.executeWorkerRpc<{ readonly deletedCount: number }>({
      id: 0,
      type: 'factoryDeleteDocs',
      payload: { projectId, url },
    });
  }

  async searchDocsHybrid(params: {
    readonly projectId: string;
    readonly query: string;
    readonly queryEmbedding?: readonly number[];
    readonly limit?: number;
  }): Promise<readonly FactoryDocSearchHit[]> {
    return this.executeWorkerRpc<readonly FactoryDocSearchHit[]>({
      id: 0,
      type: 'factorySearchDocsHybrid',
      payload: params,
    });
  }

  async upsertEpisodicNote(note: FactoryEpisodicNoteInput): Promise<FactoryEpisodicNote> {
    return this.executeWorkerRpc<FactoryEpisodicNote>({
      id: 0,
      type: 'factoryUpsertEpisodicNote',
      payload: { note },
    });
  }

  async listEpisodicNotes(
    projectId: string,
    limit = 20,
  ): Promise<readonly FactoryEpisodicNote[]> {
    return this.executeWorkerRpc<readonly FactoryEpisodicNote[]>({
      id: 0,
      type: 'factoryListEpisodicNotes',
      payload: { projectId, limit },
    });
  }

  async searchEpisodicNotes(params: {
    readonly projectId: string;
    readonly query: string;
    readonly queryEmbedding?: readonly number[];
    readonly limit?: number;
  }): Promise<readonly FactoryEpisodicSearchHit[]> {
    return this.executeWorkerRpc<readonly FactoryEpisodicSearchHit[]>({
      id: 0,
      type: 'factorySearchEpisodicNotes',
      payload: params,
    });
  }

  async touchEpisodicNotes(
    projectId: string,
    ids: readonly string[],
    usedAt?: number,
  ): Promise<{ readonly updatedCount: number }> {
    return this.executeWorkerRpc<{ readonly updatedCount: number }>({
      id: 0,
      type: 'factoryTouchEpisodicNotes',
      payload: { projectId, ids, usedAt },
    });
  }

  // ---- Test-Time Learning (Dynamic Cheatsheet + Memento + SkillNet) ----

  async getCheatsheet(projectId: string): Promise<FactoryCheatsheetRecord> {
    return this.executeWorkerRpc<FactoryCheatsheetRecord>({
      id: 0,
      type: 'factoryGetCheatsheet',
      payload: { projectId },
    });
  }

  async saveCheatsheetVersion(params: {
    readonly projectId: string;
    readonly candidateMd: string;
    readonly taskId?: string;
    readonly verifierStatus?: 'pass' | 'recovered' | 'fail';
    readonly maxTokens?: number;
  }): Promise<FactoryCheatsheetSaveResult> {
    return this.executeWorkerRpc<FactoryCheatsheetSaveResult>({
      id: 0,
      type: 'factorySaveCheatsheetVersion',
      payload: params,
    });
  }

  async buildCuratorInput(params: {
    readonly currentCheatsheetMd: string;
    readonly taskTitle: string;
    readonly targetFile: string;
    readonly verifierStatus: 'pass' | 'recovered' | 'fail';
    readonly verifierDigest: string;
    readonly maxDigestTokens?: number;
    readonly maxCheatsheetTokens?: number;
  }): Promise<{
    readonly promptContext: string;
    readonly digestTokens: number;
    readonly totalTokens: number;
  }> {
    return this.executeWorkerRpc({
      id: 0,
      type: 'factoryBuildCuratorInput',
      payload: params,
    });
  }

  async recordMementoCase(
    caseRecord: FactoryMementoCaseInput,
    embedding?: readonly number[],
  ): Promise<FactoryMementoCaseRecord> {
    return this.executeWorkerRpc<FactoryMementoCaseRecord>({
      id: 0,
      type: 'factoryRecordMementoCase',
      payload: { caseRecord, embedding },
    });
  }

  async retrieveMementoCases(params: {
    readonly language: string;
    readonly framework: string;
    readonly query: string;
    readonly errorText?: string;
    readonly isRetry?: boolean;
    readonly queryEmbedding?: readonly number[];
    readonly maxCases?: number;
    readonly maxTokens?: number;
  }): Promise<FactoryMementoRetrieveResult> {
    return this.executeWorkerRpc<FactoryMementoRetrieveResult>({
      id: 0,
      type: 'factoryRetrieveMementoCases',
      payload: params,
    });
  }

  async evaluateAndPromoteCase(params: {
    readonly caseId: string;
    readonly compilerPassed: boolean;
    readonly testsPassed: boolean;
    readonly observedRetryReduction?: number;
    readonly forbiddenProjectTerms?: readonly string[];
  }): Promise<FactorySkillEvalRecord | null> {
    return this.executeWorkerRpc<FactorySkillEvalRecord | null>({
      id: 0,
      type: 'factoryEvaluateAndPromoteCase',
      payload: params,
    });
  }

  async listMementoCases(params?: {
    readonly language?: string;
    readonly framework?: string;
    readonly limit?: number;
  }): Promise<readonly FactoryMementoCaseRecord[]> {
    return this.executeWorkerRpc<readonly FactoryMementoCaseRecord[]>({
      id: 0,
      type: 'factoryListMementoCases',
      payload: params,
    });
  }

  private ensureWorker(): FactoryWorkerLike {
    if (this.worker) return this.worker;

    const worker = this.customWorkerFactory
      ? this.customWorkerFactory()
      : typeof Worker !== 'undefined'
        ? new Worker(new URL('./factory-harness.worker', import.meta.url), {
            type: 'module',
          })
        : null;

    if (!worker) {
      throw new Error('Web Workers are not supported in this environment.');
    }

    worker.addEventListener('message', (event) => {
      const data = (event as MessageEvent<FactoryWorkerResponse>).data;
      if (!data || typeof data.id !== 'number') return;
      const pending = this.pendingRpcs.get(data.id);
      if (!pending) return;
      this.pendingRpcs.delete(data.id);
      if (data.ok) {
        pending.resolve(data.result);
      } else {
        pending.reject(new Error(data.error));
      }
    });

    worker.addEventListener('error', (event) => {
      const err =
        (event as ErrorEvent).error instanceof Error
          ? (event as ErrorEvent).error
          : new Error((event as ErrorEvent).message || 'Factory harness worker failed.');
      for (const [, pending] of this.pendingRpcs) {
        pending.reject(err);
      }
      this.pendingRpcs.clear();
      this.terminateWorker();
    });

    this.worker = worker;
    return worker;
  }

  private terminateWorker(): void {
    if (!this.worker) return;
    this.worker.terminate();
    this.worker = null;
    for (const [, pending] of this.pendingRpcs) {
      pending.reject(new Error('Factory harness worker terminated.'));
    }
    this.pendingRpcs.clear();
  }

  // ---- Unified MemGPT + Mem0/Mem0g Project Memory RPCs ----

  async getCoreProjectBlocks(projectId: string): Promise<readonly CoreMemoryBlock[]> {
    return this.executeWorkerRpc<readonly CoreMemoryBlock[]>({
      id: 0,
      type: 'factoryGetCoreProjectBlocks',
      payload: { projectId },
    });
  }

  async upsertCoreProjectBlock(params: {
    readonly projectId: string;
    readonly label: FactoryCoreBlockLabel;
    readonly content: string;
    readonly charLimit?: number;
  }): Promise<CoreMemoryBlock> {
    return this.executeWorkerRpc<CoreMemoryBlock>({
      id: 0,
      type: 'factoryUpsertCoreProjectBlock',
      payload: params,
    });
  }

  async reconcileMem0(input: FactoryMem0ReconcileInput): Promise<FactoryMem0ReconcileResult> {
    return this.executeWorkerRpc<FactoryMem0ReconcileResult>({
      id: 0,
      type: 'factoryReconcileMem0',
      payload: input,
    });
  }

  async searchProjectMemory(params: {
    readonly projectId: string;
    readonly query: string;
    readonly queryEmbedding?: readonly number[];
    readonly limit?: number;
  }): Promise<FactoryMemorySearchResult> {
    return this.executeWorkerRpc<FactoryMemorySearchResult>({
      id: 0,
      type: 'factorySearchProjectMemory',
      payload: params,
    });
  }

  async getProjectMemorySnapshot(projectId: string): Promise<FactoryProjectMemorySnapshot> {
    return this.executeWorkerRpc<FactoryProjectMemorySnapshot>({
      id: 0,
      type: 'factoryGetProjectMemorySnapshot',
      payload: { projectId },
    });
  }
}
