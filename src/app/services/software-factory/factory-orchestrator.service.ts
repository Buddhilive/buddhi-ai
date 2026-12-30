import { inject, Injectable, InjectionToken, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { createActor } from 'xstate';
import type {
  EngineToolDefinition,
  OpenAiChatCompletionRequest,
  OpenAiChatCompletionResponse,
} from '../ai-engines/ai-engine.types';
import {
  isWebGpuRecoverableError,
  LiteRtLmEngineService,
} from '../ai-engines/litert-lm-engine.service';
import {
  buildBuddhiDocPath,
  computeNextRequirementFolder,
  formatArchitectureMarkdown,
  formatPrdMarkdown,
  formatQaReportMarkdown,
  formatTasksMarkdown,
  isBuddhiDocPath,
} from './factory-buddhi-docs';
import {
  FactoryComputeRouter,
  isMissingVerificationScriptError,
} from './factory-compute-router';
import { getFixToolsForMode } from './factory-action-tools';
import { createFactoryFixMachine, type FixActionOutcome, type FixVerifyResult } from './factory-fix-machine';
import {
  EvidenceLedger,
  FuzzyReplaceEngine,
  looksLikeToolEnvelope,
  normalizePatchText,
  RepeatCallTracker,
  stripLineNumberPrefixes,
} from './factory-guardrails';
import { FactoryHarnessService } from './factory-harness.service';
import { FactoryPersistenceService } from './factory-persistence.service';
import { FactoryTraceStoreService } from './factory-trace-store.service';
import {
  eventToSpanKind,
  makeFactoryTraceId,
  toIsoTimestamp,
  toPackBudgetView,
} from './factory-trace.utils';
import {
  assertStrictContextBudget,
  buildArchitecturePackItems,
  buildCodingPackItems,
  buildCodingTddRetryPackItems,
  buildDeveloperQaFixPackItems,
  buildDocumentationPackItems,
  buildKanbanTasksFromBlueprint,
  buildRequirementsPackItems,
  buildSyntaxRepairPackItems,
  buildTddSpecPackItems,
  deriveTestPathForSourceFile,
  describeBlueprintDagCycleEdges,
  FACTORY_MAX_ACTIVE_INPUT_TOKENS,
  FACTORY_MAX_CONTEXT_WINDOW,
  FACTORY_MAX_DEV_SELF_FIX_RETRIES,
  FACTORY_MAX_QA_RETRIES,
  FACTORY_MAX_SKILL_LOAD_HOPS,
  FACTORY_MAX_TDD_DEV_RETRIES,
  extractVerifyChecksFromCapabilities,
  findInvalidTypeRuntimeAssertions,
  formatActiveTaskForPrompt,
  formatAstSignaturesForPrompt,
  formatCapabilitiesForPrompt,
  formatEpisodicNotesForPrompt,
  formatProgressiveCapabilitiesForPrompt,
  inferLanguageFromPath,
  isTestFilePath,
  normalizeTestRelativeImports,
  parseBlueprintDag,
  parseCodingResponse,
  parseLoadSkillAction,
  parsePrdArtifact,
  parseQaActionResponse,
  repairCyclicBlueprintDag,
  unwrapJsonFileEnvelope,
  validateAndSortBlueprintDag,
} from './factory-protocol';
import {
  FACTORY_PHASE_LABELS,
  FACTORY_ROLE_LABELS,
  type FactoryAstSymbolRecord,
  type FactoryBlueprintDag,
  type FactoryBlueprintFileNode,
  type FactoryCapabilityHydratedNode,
  type FactoryCheckpointRecord,
  type FactoryEpisodicNote,
  type FactoryFileRecord,
  type FactoryLoadedSkillResult,
  type FactoryMessageFileArtifact,
  type FactoryMessageIntent,
  type FactoryMessageMeta,
  type FactoryMessageRecord,
  type FactoryMessageSender,
  type FactoryOrchestratorCheckpointState,
  type FactoryOrchestratorEvent,
  type FactoryOrchestratorEventKind,
  type FactoryOrchestratorRunOptions,
  type FactoryPackItem,
  type FactoryPackResult,
  type FactoryPauseStage,
  type FactoryPhase,
  type FactoryPrdArtifact,
  type FactoryProject,
  type FactoryProjectStatus,
  type FactoryQaReportArtifact,
  type FactoryRole,
  type FactoryTaskRecord,
  type FactoryTaskStatus,
  type FactoryTurnTelemetry,
  type FactoryVerificationResult,
  type SandboxCommandChunk,
} from './factory.types';

export interface FactoryLlmAdapter {
  ensureModelReady(modelId: string, signal?: AbortSignal): Promise<void>;
  complete(
    request: OpenAiChatCompletionRequest,
    options?: {
      readonly signal?: AbortSignal;
      readonly onChunk?: (text: string) => void;
    },
  ): Promise<OpenAiChatCompletionResponse>;
  flushConversation(signal?: AbortSignal): Promise<void>;
  recycleModel?(modelId: string, signal?: AbortSignal): Promise<void>;
}

export interface FactoryEmbeddingAdapter {
  embed(text: string): Promise<readonly number[] | undefined>;
}

export const FACTORY_LLM_ADAPTER = new InjectionToken<FactoryLlmAdapter>('FACTORY_LLM_ADAPTER');
export const FACTORY_EMBEDDING_ADAPTER = new InjectionToken<FactoryEmbeddingAdapter>(
  'FACTORY_EMBEDDING_ADAPTER',
);

const MAX_FORMAT_REPAIR_RETRIES = 1;
const MAX_CONSOLE_LOG_CHUNKS = 200;

function makeId(prefix: string): string {
  return `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
}

function isAbortError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}

function extractResponseText(res: OpenAiChatCompletionResponse): string {
  return res.choices[0]?.message?.content ?? '';
}

function extractFilePointerCandidate(
  pointers: readonly string[],
  files: readonly FactoryFileRecord[],
): FactoryFileRecord | null {
  if (pointers.length === 0 || files.length === 0) return null;
  for (const rawPointer of pointers) {
    const cleaned = rawPointer
      .replaceAll('\\', '/')
      .replace(/\(\d+(?:,\s*\d+)?\)$/, '')
      .replace(/:\d+(?::\d+)?$/, '')
      .replace(/^\.\/+/, '')
      .replace(/^\/+/, '');
    const exact = files.find((f) => f.path === cleaned);
    if (exact) return exact;
    const suffix = files.find((f) => cleaned.endsWith(f.path) || f.path.endsWith(cleaned));
    if (suffix) return suffix;
  }
  return null;
}

/**
 * MetaGPT + ChatDev SOP DAG Orchestrator with bounded Depth-1 RLM inspection,
 * strict <= 5,600 active input token U-curve packing, per-file PGlite checkpoints,
 * inline episodic memory, and bounded QA verification guardrails.
 */
@Injectable({ providedIn: 'root' })
export class FactoryOrchestratorService {
  private readonly persistence = inject(FactoryPersistenceService);
  private readonly harness = inject(FactoryHarnessService);
  private readonly computeRouter = inject(FactoryComputeRouter);
  private readonly traceStore = inject(FactoryTraceStoreService);
  private readonly liteRt = inject(LiteRtLmEngineService);
  private readonly customLlm = inject(FACTORY_LLM_ADAPTER, { optional: true });
  private readonly embeddingAdapter = inject(FACTORY_EMBEDDING_ADAPTER, { optional: true });

  // ---- Reactive UI Signals (consumed by Phase 5 Agentopia UI & factoryActiveRunGuard) ----
  readonly activeProject = signal<FactoryProject | null>(null);
  readonly phase = signal<FactoryPhase>('idle');
  readonly status = signal<FactoryProjectStatus>('idle');
  readonly activeRole = signal<FactoryRole | null>(null);
  readonly currentFilePath = signal<string | null>(null);
  readonly isTurnActive = signal<boolean>(false);
  readonly isRunning = signal<boolean>(false);
  readonly lastPackResult = signal<FactoryPackResult | null>(null);
  readonly lastTelemetry = signal<FactoryTurnTelemetry | null>(null);
  readonly streamingText = signal<string>('');
  readonly consoleLogs = signal<readonly SandboxCommandChunk[]>([]);
  readonly prd = signal<FactoryPrdArtifact | null>(null);
  readonly blueprint = signal<FactoryBlueprintDag | null>(null);
  readonly qaReport = signal<FactoryQaReportArtifact | null>(null);
  readonly tasks = signal<readonly FactoryTaskRecord[]>([]);
  readonly activeTask = signal<FactoryTaskRecord | null>(null);
  readonly pausedStage = signal<FactoryPauseStage | null>(null);
  readonly pauseReason = signal<string | null>(null);
  readonly errorMessage = signal<string | null>(null);
  readonly enableCheatsheetCurator = signal(true);

  private readonly eventSubject = new Subject<FactoryOrchestratorEvent>();
  readonly events$ = this.eventSubject.asObservable();

  private activeAbortController: AbortController | null = null;
  private latestState: FactoryOrchestratorCheckpointState | null = null;
  private activeRunOptions: FactoryOrchestratorRunOptions | undefined;
  private recoveryAttemptsInRun = 0;
  private activePhaseTrace: {
    readonly id: string;
    readonly projectId: string;
    readonly startedAtMs: number;
    inputTokens: number;
    outputTokens: number;
    maxRlmDepth: number;
  } | null = null;
  private readonly fuzzyReplace = new FuzzyReplaceEngine();
  private readonly lastKnownGoodFiles = new Map<string, string>();
  /** Feature flag for the XState v5 dev-fix statechart (legacy loop retained as fallback). */
  useFixStatechart = true;

  private readonly defaultLlmAdapter: FactoryLlmAdapter = {
    ensureModelReady: async (modelId: string, signal?: AbortSignal) => {
      if (this.liteRt.activeModelId() === modelId && this.liteRt.status() === 'ready') {
        return;
      }
      await this.liteRt.initialize(modelId, signal, {
        maxNumTokens: FACTORY_MAX_CONTEXT_WINDOW,
        textOnly: true,
      });
    },
    complete: async (request, options) => {
      if (options?.onChunk) {
        return this.liteRt.chat.completionStream(request, {
          signal: options.signal,
          onChunk: (chunk) => {
            if (chunk.delta.content) {
              options.onChunk?.(chunk.delta.content);
            }
          },
        });
      }
      return this.liteRt.chat.completion(request, { signal: options?.signal });
    },
    flushConversation: async (signal?: AbortSignal) => {
      await this.liteRt.flushConversation(signal);
    },
    recycleModel: async (modelId: string, signal?: AbortSignal) => {
      await this.liteRt.recycleEngine(modelId, signal, {
        maxNumTokens: FACTORY_MAX_CONTEXT_WINDOW,
        textOnly: true,
      });
    },
  };

  private get llm(): FactoryLlmAdapter {
    return this.customLlm ?? this.defaultLlmAdapter;
  }

  /**
   * Starts a fresh or idle Software Factory project from Phase 1 (Requirements),
   * pausing at Phase 2.5 (`waiting_plan`) for human Plan Gate review unless `autoApprovePlanGate` is set.
   */
  async startProject(
    projectId: string,
    options?: FactoryOrchestratorRunOptions,
  ): Promise<FactoryProject> {
    const project = await this.requireProject(projectId);
    const state: FactoryOrchestratorCheckpointState = {
      nextFileIndex: 0,
      qaAttempts: 0,
    };
    return this.executeLifecycle(project, 'requirements', state, options);
  }

  /**
   * Called when the customer approves a BA-drafted PRD in chat.
   * Persists the approved PRD into `.buddhi/<NNN>-<slug>/prd.md`, then runs:
   * Architect (SOLID/SRP breakdown) -> PM (8K-token Kanban tasks) -> Developer -> QA <-> Dev loop -> BA Docs.
   * Auto-starts Developer without blocking on the legacy Phase 2.5 Plan Gate.
   */
  async approvePrdAndStartBuild(
    projectId: string,
    prd: FactoryPrdArtifact,
    requirementFolder?: string,
    options?: FactoryOrchestratorRunOptions,
  ): Promise<FactoryProject> {
    const project = await this.requireProject(projectId);
    const existingFiles = await this.persistence.listFiles(projectId);
    const folder =
      requirementFolder || computeNextRequirementFolder(existingFiles, project.title);

    const prdPath = buildBuddhiDocPath(folder, 'prd.md');
    if (!existingFiles.some((f) => f.path === prdPath)) {
      await this.saveFactoryFile(
        projectId,
        prdPath,
        'markdown',
        formatPrdMarkdown({ requirementFolder: folder, projectTitle: project.title, prd }),
        'valid',
        true,
      );
    }

    const existingArtifacts = await this.persistence.listArtifacts(projectId);
    const prdVersion =
      existingArtifacts
        .filter((a) => a.kind === 'prd')
        .reduce((m, a) => Math.max(m, a.version), 0) + 1;
    await this.persistence.upsertArtifact({
      id: makeId('art'),
      projectId,
      kind: 'prd',
      version: prdVersion,
      content: prd as unknown as Record<string, unknown>,
      createdAt: Date.now(),
    });

    const state: FactoryOrchestratorCheckpointState = {
      prd,
      requirementFolder: folder,
      nextFileIndex: 0,
      qaAttempts: 0,
    };
    this.prd.set(prd);
    this.emitEvent(
      'plan_approved',
      projectId,
      'requirements',
      'business_analyst',
      `PRD approved (${folder}). Handing off to Architect -> PM -> Developer.`,
    );
    await this.saveCheckpoint(projectId, 'architecture', null, state);

    return this.executeLifecycle(project, 'architecture', state, {
      ...options,
      autoApprovePlanGate: true,
    });
  }

  /**
   * Resumes a project from its exact latest PGlite checkpoint (including mid-Phase 3 file index `i`).
   * If the project is waiting at the Plan Gate, restores UI state and returns without advancing.
   */
  async resumeProject(
    projectId: string,
    options?: FactoryOrchestratorRunOptions,
  ): Promise<FactoryProject> {
    const project = await this.requireProject(projectId);
    const [checkpoint, artifacts, tasks] = await Promise.all([
      this.persistence.getLatestCheckpoint(projectId),
      this.persistence.listArtifacts(projectId),
      typeof this.persistence.listTasks === 'function'
        ? this.persistence.listTasks(projectId)
        : Promise.resolve([] as readonly FactoryTaskRecord[]),
    ]);

    let restoredState = this.hydrateStateFromCheckpoint(checkpoint, artifacts);
    this.tasks.set(tasks);

    if (project.status === 'completed' || project.currentPhase === 'completed') {
      this.syncUiFromProject(project, restoredState);
      return project;
    }

    if (project.status === 'waiting_plan' || project.currentPhase === 'plan_gate') {
      this.syncUiFromProject(project, restoredState);
      return project;
    }

    // When resuming after a paused checkpoint (including post-reload), automatically reopen
    // any blocked tasks and reset retry budgets so the Developer can recover cleanly.
    const blockedTasks = tasks.filter((t) => t.status === 'blocked');
    if (blockedTasks.length > 0) {
      for (const task of blockedTasks) {
        await this.moveTaskStatus(
          projectId,
          task.id,
          'in_progress',
          'engineer',
          'Unblocked on Resume — retrying with fresh attempt budget.',
          0,
        );
      }
      const nextState: FactoryOrchestratorCheckpointState = {
        ...restoredState,
        devFixAttempts: 0,
        qaAttempts: 0,
        pendingDeveloperFix: true,
        activeTaskId: blockedTasks[0].id,
        pauseReason: undefined,
        pausedStage: undefined,
      };
      restoredState = nextState;
      const resumePhase: FactoryPhase = 'coding';
      await this.saveCheckpoint(projectId, resumePhase, this.currentFilePath(), nextState);
      this.syncUiFromProject(project, nextState);
      this.activeRole.set('engineer');
      return this.executeLifecycle(project, resumePhase, nextState, options);
    }

    this.syncUiFromProject(project, restoredState);

    const startPhase: FactoryPhase =
      checkpoint?.phase && checkpoint.phase !== 'idle'
        ? checkpoint.phase
        : project.currentPhase !== 'idle'
          ? project.currentPhase
          : 'requirements';

    return this.executeLifecycle(project, startPhase, restoredState, options);
  }

  /**
   * Unblocks a specific blocked Kanban task from the board UI, resets its retry budget,
   * and resumes execution directly into the Developer agent on that task.
   */
  async retryBlockedTask(
    projectId: string,
    taskId: string,
    options?: FactoryOrchestratorRunOptions,
  ): Promise<FactoryProject> {
    if (this.isRunning()) {
      throw new Error('Software Factory orchestrator is already running an active project.');
    }
    const project = await this.requireProject(projectId);
    const [checkpoint, artifacts, tasks] = await Promise.all([
      this.persistence.getLatestCheckpoint(projectId),
      this.persistence.listArtifacts(projectId),
      typeof this.persistence.listTasks === 'function'
        ? this.persistence.listTasks(projectId)
        : Promise.resolve([] as readonly FactoryTaskRecord[]),
    ]);

    const target = tasks.find((t) => t.id === taskId);
    if (!target) {
      throw new Error(`Task "${taskId}" not found in project "${projectId}".`);
    }

    await this.moveTaskStatus(
      projectId,
      target.id,
      'in_progress',
      'engineer',
      `Unblocked ${target.displayKey} — retrying with fresh attempt budget.`,
      0,
    );

    const state = this.hydrateStateFromCheckpoint(checkpoint, artifacts);
    let nextFileIndex = state.nextFileIndex;
    if (state.blueprint && target.linkedFilePaths.length > 0) {
      const idx = state.blueprint.files.findIndex((f) =>
        target.linkedFilePaths.includes(f.path),
      );
      if (idx >= 0) {
        nextFileIndex = idx;
      }
    }

    const nextState: FactoryOrchestratorCheckpointState = {
      ...state,
      nextFileIndex,
      activeTaskId: target.id,
      devFixAttempts: 0,
      qaAttempts: 0,
      pendingDeveloperFix: true,
      pauseReason: undefined,
      pausedStage: undefined,
    };

    const resumePhase: FactoryPhase = 'coding';
    await this.saveCheckpoint(projectId, resumePhase, target.linkedFilePaths[0] ?? null, nextState);
    this.pausedStage.set(null);
    this.pauseReason.set(null);
    this.activeRole.set('engineer');
    this.emitEvent(
      'role_changed',
      projectId,
      resumePhase,
      'engineer',
      `Retrying unblocked task ${target.displayKey} (${target.title}).`,
    );

    return this.executeLifecycle(project, resumePhase, nextState, options);
  }

  /**
   * Approves the Blueprint DAG at Phase 2.5 (`waiting_plan`), optionally applying
   * user-edited file lists or verification commands, and executes Phases 3 -> 4 -> 5.
   */
  async approvePlan(
    projectId: string,
    editedBlueprint?: FactoryBlueprintDag,
    options?: FactoryOrchestratorRunOptions,
  ): Promise<FactoryProject> {
    const project = await this.requireProject(projectId);
    const [checkpoint, artifacts] = await Promise.all([
      this.persistence.getLatestCheckpoint(projectId),
      this.persistence.listArtifacts(projectId),
    ]);

    const state = this.hydrateStateFromCheckpoint(checkpoint, artifacts);
    const candidateDag = editedBlueprint ?? state.blueprint;
    if (!candidateDag) {
      throw new Error(`Cannot approve plan for project "${projectId}": no Blueprint DAG found.`);
    }

    const validation = validateAndSortBlueprintDag(candidateDag);
    if (!validation.ok || !validation.dag) {
      throw new Error(validation.error || 'Edited Blueprint DAG is invalid.');
    }

    const approvedDag = validation.dag;
    if (editedBlueprint) {
      const prevVersion =
        artifacts.filter((a) => a.kind === 'blueprint_dag').reduce((m, a) => Math.max(m, a.version), 0);
      await this.persistence.upsertArtifact({
        id: makeId('art'),
        projectId,
        kind: 'blueprint_dag',
        version: prevVersion + 1,
        content: approvedDag as unknown as Record<string, unknown>,
        createdAt: Date.now(),
      });
    }

    const nextState: FactoryOrchestratorCheckpointState = {
      ...state,
      blueprint: approvedDag,
      nextTestIndex: 0,
      tddSpecsGenerated: false,
      nextFileIndex: 0,
      activeTaskIndex: 0,
      activeTaskId: undefined,
      pausedStage: undefined,
      devFixAttempts: 0,
      qaAttempts: 0,
      pendingDeveloperFix: false,
      lastFailureSummary: undefined,
      lastFailurePointers: undefined,
      lastDeveloperNote: undefined,
      lastQaDigest: undefined,
      lastQaStderr: undefined,
      pauseReason: undefined,
      lastError: undefined,
    };

    const nextPhase: FactoryPhase = 'coding';
    this.blueprint.set(approvedDag);
    await this.syncKanbanTasksFromBlueprint(projectId, approvedDag, nextState.prd);
    this.emitEvent('plan_approved', projectId, 'plan_gate', 'product_manager', 'Blueprint plan approved by user.');
    await this.saveCheckpoint(projectId, nextPhase, null, nextState);

    return this.executeLifecycle(project, nextPhase, nextState, options);
  }

  /**
   * Executes only pending (`todo` / `backlog`) coding Kanban tasks created or reopened
   * via Customer <-> PM Chat, then runs browser WebContainer QA verification.
   */
  async runPendingTasks(
    projectId: string,
    _options?: FactoryOrchestratorRunOptions,
  ): Promise<FactoryProject> {
    if (this.isRunning()) {
      throw new Error('Software Factory orchestrator is already running an active project.');
    }
    const project = await this.requireProject(projectId);
    const [checkpoint, artifacts, allTasks] = await Promise.all([
      this.persistence.getLatestCheckpoint(projectId),
      this.persistence.listArtifacts(projectId),
      this.persistence.listTasks(projectId),
    ]);
    this.tasks.set(allTasks);

    const pendingCodingTasks = allTasks.filter(
      (t) =>
        (t.status === 'todo' || t.status === 'backlog') &&
        t.phase === 'coding' &&
        t.linkedFilePaths.length > 0,
    );
    if (pendingCodingTasks.length === 0) {
      return project;
    }

    const baseState = this.hydrateStateFromCheckpoint(checkpoint, artifacts);
    const existingFiles = baseState.blueprint?.files ?? [];
    const existingPathSet = new Set(existingFiles.map((f) => f.path));

    const deltaNodes: FactoryBlueprintFileNode[] = [];
    for (const task of pendingCodingTasks) {
      for (const filePath of task.linkedFilePaths) {
        if (!existingPathSet.has(filePath)) {
          existingPathSet.add(filePath);
          deltaNodes.push({
            path: filePath,
            language: inferLanguageFromPath(filePath),
            purpose: task.description || task.title,
            dependencies: [],
          });
        }
      }
    }

    const mergedBlueprint: FactoryBlueprintDag = {
      files: [...existingFiles, ...deltaNodes],
      interfaces: baseState.blueprint?.interfaces ?? [],
      verificationCommand: baseState.blueprint?.verificationCommand ?? 'npx tsc --noEmit',
      decisions: baseState.blueprint?.decisions ?? [],
    };

    const controller = new AbortController();
    this.activeAbortController = controller;
    this.isRunning.set(true);
    this.pauseReason.set(null);
    this.errorMessage.set(null);
    this.syncUiFromProject(project, { ...baseState, blueprint: mergedBlueprint });

    let activeProject = project;
    try {
      await this.harness.seedCapabilities().catch(() => undefined);
      await this.llm.ensureModelReady(project.modelId, controller.signal);
      activeProject = await this.updateProjectState(project, 'running', 'coding');

      const pendingFilePaths = new Set<string>();
      for (const task of pendingCodingTasks) {
        for (const fp of task.linkedFilePaths) {
          pendingFilePaths.add(fp);
        }
      }
      const targetUnits: FactoryBlueprintFileNode[] = [...pendingFilePaths].map(
        (fp) =>
          mergedBlueprint.files.find((f) => f.path === fp) ?? {
            path: fp,
            language: inferLanguageFromPath(fp),
            purpose:
              pendingCodingTasks.find((t) => t.linkedFilePaths.includes(fp))?.description ||
              `Implement ${fp}`,
            dependencies: [],
          },
      );

      const initialTaskState: FactoryOrchestratorCheckpointState = {
        ...baseState,
        blueprint: mergedBlueprint,
        activeTaskIndex: 0,
        nextFileIndex: 0,
        devFixAttempts: 0,
        qaAttempts: 0,
        pendingDeveloperFix: false,
        pausedStage: undefined,
        pauseReason: undefined,
      };

      const outcome = await this.runTaskByTaskPipeline({
        project: activeProject,
        blueprint: mergedBlueprint,
        targetFiles: targetUnits,
        state: initialTaskState,
        signal: controller.signal,
        enablePrefixCache: false,
        rlmEnabled: false,
        tddEnabled: _options?.tddEnabled ?? true,
      });

      if (outcome.paused) {
        const pausedPhase: FactoryPhase =
          outcome.pausedStage === 'dev_self_check' ? 'coding' : 'verification';
        this.pausedStage.set(outcome.pausedStage ?? 'qa_verification');
        this.pauseReason.set(outcome.pauseReason ?? 'Verification paused.');
        await this.saveCheckpoint(activeProject.id, pausedPhase, this.currentFilePath(), outcome.state);
        activeProject = await this.updateProjectState(activeProject, 'paused', pausedPhase);
        this.emitEvent(
          'project_paused',
          activeProject.id,
          pausedPhase,
          outcome.pausedStage === 'dev_self_check' ? 'engineer' : 'qa_engineer',
          outcome.pauseReason ?? 'Task paused for user review.',
        );
        return activeProject;
      }

      activeProject = await this.updateProjectState(activeProject, 'completed', 'completed');
      this.setPhaseAndRole('completed', null, project.id);
      this.emitEvent('project_completed', project.id, 'completed', null, 'Incremental tasks completed.');
      return activeProject;
    } finally {
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
      }
      if (this.activePhaseTrace) {
        this.closeActivePhaseTrace('aborted', 'Pipeline exited with an open phase trace.');
      }
      this.isTurnActive.set(false);
      this.isRunning.set(false);
      this.currentFilePath.set(null);
      this.activeTask.set(null);
    }
  }

  /**
   * Requests a revision at Phase 2.5 (`waiting_plan`). Re-runs Phase 2 (Architect) by default,
   * or re-runs from Phase 1 (Requirements) when `rerunPrd` is true, returning to `waiting_plan`.
   */
  async revisePlan(
    projectId: string,
    feedback: string,
    options?: FactoryOrchestratorRunOptions & { readonly rerunPrd?: boolean },
  ): Promise<FactoryProject> {
    const project = await this.requireProject(projectId);
    const [checkpoint, artifacts] = await Promise.all([
      this.persistence.getLatestCheckpoint(projectId),
      this.persistence.listArtifacts(projectId),
    ]);

    const state = this.hydrateStateFromCheckpoint(checkpoint, artifacts);
    const startPhase: FactoryPhase = options?.rerunPrd ? 'requirements' : 'architecture';
    this.emitEvent(
      'plan_revision_requested',
      projectId,
      'plan_gate',
      'product_manager',
      `Plan revision requested (${options?.rerunPrd ? 'PRD + Architecture' : 'Architecture'}).`,
    );

    return this.executeLifecycle(project, startPhase, state, options, feedback);
  }

  /**
   * Directs a paused Dev self-check or QA failure back to the Developer (`engineer`) agent:
   * resets per-task retry budgets, records `pendingDeveloperFix = true` + optional guidance
   * in the checkpoint, reopens blocked/in-review tasks for the engineer, and resumes directly
   * into a Developer fix turn + Dev self-check before QA re-runs.
   */
  async sendQaFailureToDeveloper(
    projectId: string,
    developerNote?: string,
    options?: FactoryOrchestratorRunOptions,
  ): Promise<FactoryProject> {
    const trimmedNote = developerNote?.trim() ?? '';
    if (trimmedNote) {
      await this.harness
        .upsertEpisodicNote({
          projectId,
          kind: 'customer_instruction',
          summary: `Developer fix guidance: ${trimmedNote}`,
          importance: 9.5,
        })
        .catch(() => undefined);
    }

    const [checkpoint, artifacts, tasks] = await Promise.all([
      this.persistence.getLatestCheckpoint(projectId),
      this.persistence.listArtifacts(projectId),
      typeof this.persistence.listTasks === 'function'
        ? this.persistence.listTasks(projectId)
        : Promise.resolve([] as readonly FactoryTaskRecord[]),
    ]);
    const state = this.hydrateStateFromCheckpoint(checkpoint, artifacts);
    this.tasks.set(tasks);

    const note = trimmedNote
      ? `Sent to Developer to fix: ${trimmedNote.slice(0, 180)}`
      : 'Sent to Developer for root-cause fix and self-check before QA.';
    for (const task of tasks) {
      if (task.status === 'blocked' || task.status === 'in_review') {
        await this.moveTaskStatus(projectId, task.id, 'in_progress', 'engineer', note, 0);
      }
    }

    const nextState: FactoryOrchestratorCheckpointState = {
      ...state,
      devFixAttempts: 0,
      qaAttempts: 0,
      pendingDeveloperFix: true,
      lastDeveloperNote: trimmedNote || state.lastDeveloperNote,
      pauseReason: undefined,
      pausedStage: undefined,
    };

    const resumePhase: FactoryPhase = 'coding';
    await this.saveCheckpoint(projectId, resumePhase, this.currentFilePath(), nextState);
    this.pausedStage.set(null);
    this.pauseReason.set(null);
    this.activeRole.set('engineer');
    this.emitEvent('role_changed', projectId, resumePhase, 'engineer', note);

    return this.resumeProject(projectId, options);
  }

  /**
   * Proceeds directly to Phase 5 (Documentation) after a Phase 4 QA pause so the user
   * can still package and export the project.
   */
  async continueToDocumentation(
    projectId: string,
    options?: FactoryOrchestratorRunOptions,
  ): Promise<FactoryProject> {
    const project = await this.requireProject(projectId);
    const [checkpoint, artifacts] = await Promise.all([
      this.persistence.getLatestCheckpoint(projectId),
      this.persistence.listArtifacts(projectId),
    ]);
    const state = this.hydrateStateFromCheckpoint(checkpoint, artifacts);
    return this.executeLifecycle(project, 'documentation', state, options);
  }

  /**
   * Cancels the currently active turn and transitions the orchestrator cleanly to `paused`.
   */
  pause(): void {
    if (this.activeAbortController && !this.activeAbortController.signal.aborted) {
      this.activeAbortController.abort(new DOMException('Paused by user.', 'AbortError'));
    }
  }

  /**
   * Main state-machine driver executing phases sequentially until `waiting_plan`, `paused`, or `completed`.
   */
  private async executeLifecycle(
    initialProject: FactoryProject,
    startPhase: FactoryPhase,
    initialState: FactoryOrchestratorCheckpointState,
    options?: FactoryOrchestratorRunOptions,
    revisionFeedback?: string,
  ): Promise<FactoryProject> {
    if (this.isRunning()) {
      throw new Error('Software Factory orchestrator is already running an active project.');
    }

    const controller = new AbortController();
    this.activeAbortController = controller;
    const externalAbortHandler = () => {
      controller.abort(options?.signal?.reason ?? new DOMException('Aborted.', 'AbortError'));
    };
    if (options?.signal) {
      if (options.signal.aborted) {
        controller.abort(options.signal.reason);
      } else {
        options.signal.addEventListener('abort', externalAbortHandler, { once: true });
      }
    }

    let project = initialProject;
    let state = { ...initialState };
    let currentPhase = startPhase;
    this.latestState = state;
    this.activeRunOptions = options;
    this.recoveryAttemptsInRun = 0;

    this.isRunning.set(true);
    this.pauseReason.set(null);
    this.errorMessage.set(null);
    this.syncUiFromProject(project, state);

    try {
      await this.harness.seedCapabilities().catch(() => undefined);
      await this.llm.ensureModelReady(project.modelId, controller.signal);

      project = await this.updateProjectState(project, 'running', currentPhase);

      // Phase 1: Requirements (PRD — Business Analyst)
      if (currentPhase === 'requirements') {
        this.setPhaseAndRole('requirements', 'business_analyst', project.id);
        const prdArtifact = await this.runRequirementsPhase(
          project,
          controller.signal,
          revisionFeedback,
        );
        const existingFiles = await this.persistence.listFiles(project.id);
        const folder =
          state.requirementFolder || computeNextRequirementFolder(existingFiles, project.title);
        await this.saveFactoryFile(
          project.id,
          buildBuddhiDocPath(folder, 'prd.md'),
          'markdown',
          formatPrdMarkdown({
            requirementFolder: folder,
            projectTitle: project.title,
            prd: prdArtifact,
          }),
          'valid',
          true,
        );
        state = { ...state, prd: prdArtifact, requirementFolder: folder };
        this.prd.set(prdArtifact);
        await this.saveCheckpoint(project.id, 'architecture', null, state);
        await this.llm.flushConversation(controller.signal);
        currentPhase = 'architecture';
      }

      // Phase 2: Architecture (SOLID/SRP Blueprint DAG) -> PM Task Breakdown
      if (currentPhase === 'architecture') {
        this.setPhaseAndRole('architecture', 'architect', project.id);
        if (!state.prd) {
          throw new Error('Cannot run Architecture phase without a PRD artifact.');
        }
        const existingFiles = await this.persistence.listFiles(project.id);
        const folder =
          state.requirementFolder || computeNextRequirementFolder(existingFiles, project.title);
        const blueprintDag = await this.runArchitecturePhase(
          project,
          state.prd,
          controller.signal,
          revisionFeedback,
        );
        await this.saveFactoryFile(
          project.id,
          buildBuddhiDocPath(folder, 'architecture.md'),
          'markdown',
          formatArchitectureMarkdown({
            requirementFolder: folder,
            projectTitle: project.title,
            blueprint: blueprintDag,
          }),
          'valid',
          true,
        );
        state = {
          ...state,
          blueprint: blueprintDag,
          requirementFolder: folder,
          nextFileIndex: 0,
          qaAttempts: 0,
        };
        this.blueprint.set(blueprintDag);
        await this.appendAgentMessage({
          projectId: project.id,
          sender: 'architect',
          intent: 'architecture_plan',
          content: `Designed a **${blueprintDag.files.length}-file** Architecture Blueprint DAG with verification command \`${blueprintDag.verificationCommand}\`.`,
          meta: {
            blueprintSummary: blueprintDag,
            requirementFolder: folder,
            fileArtifacts: [
              {
                path: buildBuddhiDocPath(folder, 'architecture.md'),
                language: 'markdown',
                astStatus: 'valid',
                verified: true,
                action: 'created',
              },
            ],
            traceId: this.activePhaseTrace?.id,
            modelId: project.modelId,
          },
        });
        await this.syncKanbanTasksFromBlueprint(project.id, blueprintDag, state.prd, folder);

        // Phase 2.5: Plan Review Gate (auto-proceeds when PRD was approved in BA Chat)
        currentPhase = 'plan_gate';
        this.setPhaseAndRole('plan_gate', 'product_manager', project.id);
        await this.saveCheckpoint(project.id, 'plan_gate', null, state);
        await this.llm.flushConversation(controller.signal);

        if (options?.autoApprovePlanGate) {
          const nextPhase: FactoryPhase = 'coding';
          this.emitEvent(
            'plan_approved',
            project.id,
            'plan_gate',
            'product_manager',
            options?.tddEnabled === false
              ? `Architect & PM decomposed ${blueprintDag.files.length} SOLID/SRP tasks. Starting task-by-task build.`
              : `Architect & PM decomposed ${blueprintDag.files.length} SOLID/SRP tasks. Starting task-by-task TDD build.`,
          );
          currentPhase = nextPhase;
          await this.saveCheckpoint(project.id, nextPhase, null, state);
        } else {
          project = await this.updateProjectState(project, 'waiting_plan', 'plan_gate');
          this.emitEvent(
            'plan_gate_waiting',
            project.id,
            'plan_gate',
            'product_manager',
            `Blueprint ready (${blueprintDag.files.length} files). Awaiting user approval.`,
          );
          this.closeActivePhaseTrace('success');
          return project;
        }
      }

      // Legacy Phase 2.8 resume compatibility: advance straight into task-by-task coding + TDD
      if (currentPhase === 'tdd_specs') {
        currentPhase = 'coding';
        await this.saveCheckpoint(project.id, 'coding', null, state);
      }

      // Phase 3 + 4 Unified: Strict One-Task-at-a-Time (TDD Red -> Dev Code -> Dev Self-Check -> Per-Task QA -> Done)
      if (currentPhase === 'coding') {
        if (!state.blueprint) {
          throw new Error('Cannot run Coding phase without an approved Blueprint DAG.');
        }
        const taskOutcome = await this.runTaskByTaskPipeline({
          project,
          blueprint: state.blueprint,
          targetFiles: state.blueprint.files,
          state,
          signal: controller.signal,
          enablePrefixCache: options?.enablePrefixCache === true,
          rlmEnabled: options?.rlmEnabled ?? true,
          tddEnabled: options?.tddEnabled ?? true,
        });
        state = taskOutcome.state;
        if (taskOutcome.paused) {
          const pausedPhase: FactoryPhase =
            taskOutcome.pausedStage === 'dev_self_check' ? 'coding' : 'verification';
          this.pausedStage.set(taskOutcome.pausedStage ?? 'qa_verification');
          this.pauseReason.set(taskOutcome.pauseReason ?? 'Verification paused.');
          await this.saveCheckpoint(project.id, pausedPhase, this.currentFilePath(), state);
          project = await this.updateProjectState(project, 'paused', pausedPhase);
          this.emitEvent(
            'project_paused',
            project.id,
            pausedPhase,
            taskOutcome.pausedStage === 'dev_self_check' ? 'engineer' : 'qa_engineer',
            taskOutcome.pauseReason ?? 'Task paused for user review.',
          );
          this.closeActivePhaseTrace(
            'error',
            taskOutcome.pauseReason ?? 'Task paused for user review.',
          );
          return project;
        }
        currentPhase = 'documentation';
        await this.saveCheckpoint(project.id, 'documentation', null, state);
      }

      // Phase 4: Standalone Verification (legacy checkpoints resumed directly in verification)
      if (currentPhase === 'verification') {
        this.setPhaseAndRole('verification', 'qa_engineer', project.id);
        if (!state.blueprint) {
          throw new Error('Cannot run Verification phase without a Blueprint DAG.');
        }
        const qaOutcome = await this.runVerificationPhase(project, state, controller.signal);
        state = qaOutcome.state;
        if (state.qaReport) {
          await this.appendAgentMessage({
            projectId: project.id,
            sender: 'qa_engineer',
            intent: 'qa_report',
            content: state.qaReport.verified
              ? `Verification **passed** on tier \`${state.qaReport.tier}\` after ${state.qaReport.attempts} ${state.qaReport.attempts === 1 ? 'attempt' : 'attempts'}.`
              : `Verification **${state.qaReport.status}** (${state.qaReport.haltedReason || 'review required'}).`,
            meta: {
              qaSummary: state.qaReport,
              traceId: this.activePhaseTrace?.id,
              modelId: project.modelId,
            },
          });
        }
        if (qaOutcome.paused) {
          this.pausedStage.set('qa_verification');
          this.pauseReason.set(qaOutcome.pauseReason ?? 'Verification paused.');
          await this.saveCheckpoint(project.id, 'verification', null, state);
          project = await this.updateProjectState(project, 'paused', 'verification');
          this.emitEvent(
            'project_paused',
            project.id,
            'verification',
            'qa_engineer',
            qaOutcome.pauseReason ?? 'Verification paused for user review.',
          );
          this.closeActivePhaseTrace(
            'error',
            qaOutcome.pauseReason ?? 'Verification paused for user review.',
          );
          return project;
        }
        currentPhase = 'documentation';
        await this.saveCheckpoint(project.id, 'documentation', null, state);
      }

      // Phase 5: Documentation & Packaging (owned by Business Analyst — no approval gate)
      if (currentPhase === 'documentation') {
        this.setPhaseAndRole('documentation', 'business_analyst', project.id);
        if (!state.blueprint) {
          throw new Error('Cannot run Documentation phase without a Blueprint DAG.');
        }
        await this.runDocumentationPhase(project, state, controller.signal);
        await this.llm.flushConversation(controller.signal);
        await this.appendAgentMessage({
          projectId: project.id,
          sender: 'system',
          intent: 'checkpoint',
          content: 'Software Factory build completed and checkpointed. Live Preview is ready.',
          meta: {
            checkpointPhase: 'completed',
            traceId: this.activePhaseTrace?.id,
          },
        });
        this.closeActivePhaseTrace('success');
        currentPhase = 'completed';
        await this.saveCheckpoint(project.id, 'completed', null, state);
        project = await this.updateProjectState(project, 'completed', 'completed');
        this.setPhaseAndRole('completed', null, project.id);
        this.emitEvent(
          'project_completed',
          project.id,
          'completed',
          null,
          'Software Factory run completed.',
        );
        return project;
      }

      return project;
    } catch (err) {
      const latest = this.latestState ?? state;
      if (isAbortError(err) || controller.signal.aborted) {
        const reason = 'Paused by user.';
        state = { ...latest, pauseReason: reason };
        this.pauseReason.set(reason);
        await this.saveCheckpoint(project.id, currentPhase, this.currentFilePath(), state).catch(
          () => undefined,
        );
        project = await this.updateProjectState(project, 'paused', currentPhase).catch(
          () => project,
        );
        this.closeActivePhaseTrace('aborted', reason);
        this.emitEvent('project_paused', project.id, currentPhase, this.activeRole(), reason);
        return project;
      }

      const message = err instanceof Error ? err.message : String(err);
      this.closeActivePhaseTrace('error', message);
      state = { ...latest, lastError: message };
      this.errorMessage.set(message);
      await this.saveCheckpoint(project.id, currentPhase, this.currentFilePath(), state).catch(
        () => undefined,
      );
      project = await this.updateProjectState(project, 'error', currentPhase).catch(() => project);
      this.emitEvent('project_error', project.id, currentPhase, this.activeRole(), message);
      throw err;
    } finally {
      if (options?.signal) {
        options.signal.removeEventListener('abort', externalAbortHandler);
      }
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
      }
      if (this.activePhaseTrace) {
        this.closeActivePhaseTrace('aborted', 'Pipeline exited with an open phase trace.');
      }
      this.isTurnActive.set(false);
      this.isRunning.set(false);
      this.currentFilePath.set(null);
    }
  }

  // ============================================================================
  // Phase 1: Requirements (PRD)
  // ============================================================================
  private async runRequirementsPhase(
    project: FactoryProject,
    signal: AbortSignal,
    revisionFeedback?: string,
  ): Promise<FactoryPrdArtifact> {
    const capText = await this.hydrateCapabilityText({
      query: `prd requirements ${project.title} ${project.brief}`,
      phase: 'requirements',
      role: 'business_analyst',
      computeMode: project.computeMode,
    });

    const baseItems = buildRequirementsPackItems({
      project,
      capabilitiesText: capText,
      revisionFeedback,
    });

    let lastError = '';
    for (let attempt = 0; attempt <= MAX_FORMAT_REPAIR_RETRIES; attempt++) {
      const items: FactoryPackItem[] =
        attempt === 0
          ? baseItems
          : [
              ...baseItems,
              {
                id: 'work:format_repair',
                bucket: 'working',
                required: true,
                priority: 100,
                content: `FORMAT REPAIR: Previous output was invalid (${lastError}). Return ONLY valid JSON with non-empty "goals" and "acceptanceCriteria" arrays.`,
              },
            ];

      const raw = await this.runPackedTurn({
        project,
        phase: 'requirements',
        role: 'business_analyst',
        items,
        rlmDepth: 0,
        signal,
      });

      const parsed = parsePrdArtifact(raw);
      if (parsed.ok) {
        const existing = await this.persistence.listArtifacts(project.id);
        const version =
          existing.filter((a) => a.kind === 'prd').reduce((m, a) => Math.max(m, a.version), 0) + 1;
        await this.persistence.upsertArtifact({
          id: makeId('art'),
          projectId: project.id,
          kind: 'prd',
          version,
          content: parsed.value as unknown as Record<string, unknown>,
          createdAt: Date.now(),
        });

        // Persist key PRD constraints inline into episodic memory (zero auxiliary LLM)
        for (const constraint of parsed.value.constraints.slice(0, 3)) {
          await this.saveEpisodicNote(project.id, 'constraint', constraint, 7.0);
        }
        return parsed.value;
      }
      lastError = parsed.error;
    }

    throw new Error(`Phase 1 (Requirements) failed to produce valid PRD JSON: ${lastError}`);
  }

  // ============================================================================
  // Phase 2: Architecture (Blueprint DAG)
  // ============================================================================
  private async runArchitecturePhase(
    project: FactoryProject,
    prd: FactoryPrdArtifact,
    signal: AbortSignal,
    revisionFeedback?: string,
  ): Promise<FactoryBlueprintDag> {
    const [capText, episodicNotes] = await Promise.all([
      this.hydrateCapabilityText({
        query: `architecture blueprint dag nextjs app router ${project.title} ${prd.goals.join(' ')}`,
        phase: 'architecture',
        role: 'architect',
        language: 'tsx',
        computeMode: project.computeMode,
        progressive: true,
      }),
      this.fetchTopEpisodicNotes(project.id, `${project.title} ${prd.constraints.join(' ')}`, 3),
    ]);

    const episodicText = formatEpisodicNotesForPrompt(episodicNotes);
    let activeCapText = capText;
    const loadedSkillIds = new Set<string>();
    const loadedSkillMap = new Map<string, FactoryCapabilityHydratedNode>();
    let skillLoadHops = 0;

    let lastError = '';
    let lastCycleHint = '';
    let lastParsedCyclicDag: FactoryBlueprintDag | null = null;
    let validDag: FactoryBlueprintDag | null = null;

    for (let attempt = 0; attempt <= MAX_FORMAT_REPAIR_RETRIES; ) {
      const baseItems = buildArchitecturePackItems({
        project,
        prd,
        capabilitiesText: activeCapText,
        episodicText,
        revisionFeedback,
      });

      const items: FactoryPackItem[] =
        attempt === 0
          ? baseItems
          : [
              ...baseItems,
              {
                id: 'work:dag_repair',
                bucket: 'working',
                required: true,
                priority: 100,
                content: [
                  `DAG / FORMAT REPAIR: Previous output was invalid (${lastError}).`,
                  lastCycleHint
                    ? `Cyclic edges detected: ${lastCycleHint}. Break these cycles: "dependencies" must ONLY list earlier files in files[] that THIS file imports. Leaf files (e.g. src/lib/types.ts, src/lib/data.ts) MUST have "dependencies": [].`
                    : '',
                  'Use ONLY Next.js 16 App Router paths under src/app/ (never src/pages/*). Return ONLY valid JSON with an acyclic "files" array ordered dependencies-first.',
                ]
                  .filter(Boolean)
                  .join(' '),
              },
            ];

      const raw = await this.runPackedTurn({
        project,
        phase: 'architecture',
        role: 'architect',
        items,
        rlmDepth: 0,
        signal,
      });

      // Optional bounded progressive-disclosure load_skill hops for Architect
      const requestedSkillIds = parseLoadSkillAction(raw);
      if (
        requestedSkillIds &&
        requestedSkillIds.length > 0 &&
        skillLoadHops < FACTORY_MAX_SKILL_LOAD_HOPS
      ) {
        skillLoadHops++;
        const freshIds = requestedSkillIds.filter((id) => !loadedSkillIds.has(id));
        if (freshIds.length > 0) {
          freshIds.forEach((id) => loadedSkillIds.add(id));
          try {
            const loaded = await this.harness.loadAgentSkills('architect', freshIds);
            for (const node of loaded.loadedNodes) {
              loadedSkillMap.set(node.id, node);
            }
            const combined: FactoryLoadedSkillResult = {
              loadedNodes: [...loadedSkillMap.values()],
              unlockedChildren: loaded.unlockedChildren,
              totalTokens: loaded.totalTokens,
            };
            activeCapText = [capText, formatProgressiveCapabilitiesForPrompt([], combined)]
              .filter(Boolean)
              .join('\n\n');
            this.emitEvent(
              'rlm_inspected',
              project.id,
              'architecture',
              'architect',
              `Architect loaded skills: ${freshIds.join(', ')}`,
            );
          } catch {
            // Non-fatal: continue with existing capabilities
          }
          continue;
        }
      }

      const parsed = parseBlueprintDag(raw);
      if (!parsed.ok) {
        lastError = parsed.error;
        lastCycleHint = '';
        attempt++;
        continue;
      }

      const dagCheck = validateAndSortBlueprintDag(parsed.value);
      if (!dagCheck.ok || !dagCheck.dag) {
        lastError = dagCheck.error ?? 'Blueprint DAG validation failed.';
        lastCycleHint = describeBlueprintDagCycleEdges(parsed.value, dagCheck.cyclePaths);
        lastParsedCyclicDag = parsed.value;
        attempt++;
        continue;
      }

      validDag = dagCheck.dag;
      break;
    }

    // Deterministic fallback: if a small model still emitted a cyclic dependency list after retry,
    // break only the minimal layer-violating / back-pointing edges so Phase 2 succeeds cleanly.
    if (!validDag && lastParsedCyclicDag) {
      const repaired = repairCyclicBlueprintDag(lastParsedCyclicDag);
      const recheck = validateAndSortBlueprintDag(repaired.dag);
      if (recheck.ok && recheck.dag) {
        const edgeSummary = repaired.removedEdges
          .slice(0, 6)
          .map((e) => `${e.from} -> ${e.to}`)
          .join(', ');
        const repairDecision = `Auto-repaired ${repaired.removedEdges.length} cyclic Blueprint DAG edge(s)${edgeSummary ? ` (${edgeSummary})` : ''} to enforce acyclic topological order.`;
        this.emitEvent(
          'guardrail_nudge',
          project.id,
          'architecture',
          'architect',
          repairDecision,
        );
        validDag = {
          ...recheck.dag,
          decisions: [...recheck.dag.decisions, repairDecision],
        };
      }
    }

    if (!validDag) {
      throw new Error(`Phase 2 (Architecture) failed to produce an acyclic Blueprint DAG: ${lastError}`);
    }

    const existing = await this.persistence.listArtifacts(project.id);
    const version =
      existing
        .filter((a) => a.kind === 'blueprint_dag')
        .reduce((m, a) => Math.max(m, a.version), 0) + 1;

    await this.persistence.upsertArtifact({
      id: makeId('art'),
      projectId: project.id,
      kind: 'blueprint_dag',
      version,
      content: validDag as unknown as Record<string, unknown>,
      createdAt: Date.now(),
    });

    // Persist architecture decisions inline into factory_episodic_notes (zero auxiliary LLM)
    for (const decision of validDag.decisions.slice(0, 5)) {
      await this.saveEpisodicNote(project.id, 'decision', decision, 8.0);
    }

    return validDag;
  }

  // ============================================================================
  // Unified Task-by-Task Pipeline:
  //   Per Task: TDD Red (optional) -> Dev Code (Green) -> Dev Self-Check Gate
  //             -> Per-Task QA Verification -> Done (before next task starts)
  // ============================================================================
  private async runTaskByTaskPipeline(params: {
    readonly project: FactoryProject;
    readonly blueprint: FactoryBlueprintDag;
    readonly targetFiles: readonly FactoryBlueprintFileNode[];
    readonly state: FactoryOrchestratorCheckpointState;
    readonly signal: AbortSignal;
    readonly enablePrefixCache: boolean;
    readonly rlmEnabled: boolean;
    readonly tddEnabled: boolean;
  }): Promise<{
    readonly state: FactoryOrchestratorCheckpointState;
    readonly paused: boolean;
    readonly pausedStage?: FactoryPauseStage;
    readonly pauseReason?: string;
  }> {
    const { project, blueprint, targetFiles, signal, enablePrefixCache, rlmEnabled, tddEnabled } =
      params;
    let state: FactoryOrchestratorCheckpointState = { ...params.state };
    const startIndex = Math.max(0, state.activeTaskIndex ?? state.nextFileIndex ?? 0);
    const prefixCacheKey = enablePrefixCache ? `factory:${project.id}:coding` : undefined;
    const pendingLessons: string[] = [];

    // Prune any stale malformed QA test files persisted from earlier runs/checkpoints
    // so they cannot poison Dev Self-Check or full QA verification on resume.
    if (typeof this.persistence.deleteFile === 'function') {
      const existingAtEntry = await this.persistence.listFiles(project.id);
      for (const f of existingAtEntry) {
        if (
          isTestFilePath(f.path) &&
          (f.astStatus === 'syntax_error' || findInvalidTypeRuntimeAssertions(f.content).length > 0)
        ) {
          await this.persistence.deleteFile(project.id, f.path).catch(() => undefined);
          this.emitEvent(
            'guardrail_nudge',
            project.id,
            'tdd_specs',
            'qa_engineer',
            `Pruned stale malformed test spec ${f.path} before task-by-task execution.`,
            f.path,
            { astStatus: f.astStatus, prunedOnResume: true },
          );
        }
      }
    }

    for (let i = startIndex; i < targetFiles.length; i++) {
      if (signal.aborted) {
        throw new DOMException('Aborted during task-by-task execution.', 'AbortError');
      }

      const targetFile = targetFiles[i];
      this.currentFilePath.set(targetFile.path);
      const linkedTask =
        this.tasks().find((t) => t.linkedFilePaths.includes(targetFile.path)) ?? null;
      this.activeTask.set(linkedTask);

      let pendingDevFix = state.pendingDeveloperFix === true && i === startIndex;
      let skipInitialCode = false;

      if (pendingDevFix) {
        skipInitialCode = true;
        this.setPhaseAndRole('coding', 'engineer', project.id);
        if (linkedTask) {
          await this.moveTaskStatus(
            project.id,
            linkedTask.id,
            'in_progress',
            'engineer',
            state.lastDeveloperNote
              ? `Fixing issue: ${state.lastDeveloperNote.slice(0, 180)}`
              : 'Applying Developer fix before re-running self-check',
            0,
          );
        }
        const allFiles = await this.persistence.listFiles(project.id);
        const appFiles = allFiles.filter((f) => !isBuddhiDocPath(f.path));
        const existingTarget = appFiles.find((f) => f.path === targetFile.path);
        const isStaleMissingScriptFailure =
          !state.lastDeveloperNote?.trim() &&
          Boolean(existingTarget) &&
          existingTarget?.astStatus !== 'syntax_error' &&
          (isMissingVerificationScriptError(state.lastQaStderr) ||
            isMissingVerificationScriptError(state.lastQaDigest?.digest));

        if (isStaleMissingScriptFailure) {
          this.emitEvent(
            'guardrail_nudge',
            project.id,
            'coding',
            'engineer',
            `Skipped redundant Developer patch on ${targetFile.path} because the prior QA failure was a missing verification script now handled automatically; re-running verification directly.`,
            targetFile.path,
            { skippedStaleMissingScriptFix: true },
          );
          pendingDevFix = false;
          state = {
            ...state,
            activeTaskIndex: i,
            activeTaskId: linkedTask?.id,
            nextFileIndex: i,
            pendingDeveloperFix: false,
            devFixAttempts: 0,
            qaAttempts: 0,
            lastFailureSummary: undefined,
            lastFailurePointers: undefined,
            lastQaDigest: undefined,
            lastQaStderr: undefined,
          };
          await this.saveCheckpoint(project.id, 'coding', targetFile.path, state);
        } else {
          const pointerTarget = extractFilePointerCandidate(
            state.lastFailurePointers ?? [],
            appFiles,
          );
          const fallbackTarget = existingTarget ?? appFiles[appFiles.length - 1];
          const fixTarget = pointerTarget ?? fallbackTarget;

          if (fixTarget) {
            const fixRes = await this.runDeveloperFixTurn({
              project,
              blueprint,
              targetFile: fixTarget,
              allFiles: appFiles,
              failureComment:
                state.lastFailureSummary ||
                'Previous check failed — inspect and fix root cause.',
              digest: state.lastQaDigest,
              fallbackStderr: state.lastQaStderr || state.lastFailureSummary || '',
              developerNote: state.lastDeveloperNote,
              stageLabel: 'Task Fix',
              maxAttempts: FACTORY_MAX_DEV_SELF_FIX_RETRIES,
              attempt: 1,
              rlmEnabled,
              signal,
            });
            if (fixRes.lesson) pendingLessons.push(fixRes.lesson);
            await this.llm.flushConversation(signal);
          }

          pendingDevFix = false;
          state = {
            ...state,
            activeTaskIndex: i,
            activeTaskId: linkedTask?.id,
            nextFileIndex: i,
            pendingDeveloperFix: false,
            devFixAttempts: 0,
            qaAttempts: 0,
          };
          await this.saveCheckpoint(project.id, 'coding', targetFile.path, state);
        }
      }

      // Skip test files as standalone implementation targets if already authored in TDD
      const preFiles = await this.persistence.listFiles(project.id);
      const derivedTestPath = deriveTestPathForSourceFile(targetFile.path);
      const explicitTestInFiles = preFiles.find(
        (f) => isTestFilePath(f.path) && f.path === targetFile.path,
      );
      if (!skipInitialCode && tddEnabled && isTestFilePath(targetFile.path) && explicitTestInFiles?.content.trim()) {
        if (linkedTask) {
          await this.moveTaskStatus(
            project.id,
            linkedTask.id,
            'done',
            'qa_engineer',
            `TDD spec ready (${explicitTestInFiles.astStatus})`,
          );
        }
        state = {
          ...state,
          activeTaskIndex: i + 1,
          nextFileIndex: i + 1,
          devFixAttempts: 0,
          qaAttempts: 0,
          pendingDeveloperFix: false,
        };
        await this.saveCheckpoint(project.id, 'coding', targetFile.path, state);
        continue;
      }

      // Step 1: Per-Task TDD Red Phase (QA authors paired test spec right before Dev codes)
      let pairedTestFile = tddEnabled
        ? preFiles.find(
            (f) =>
              isTestFilePath(f.path) &&
              f.astStatus !== 'syntax_error' &&
              (f.path === derivedTestPath ||
                (derivedTestPath !== null && f.path.endsWith(derivedTestPath))),
          )
        : undefined;

      if (!skipInitialCode && tddEnabled && !isTestFilePath(targetFile.path) && !pairedTestFile && derivedTestPath) {
        pairedTestFile = await this.authorPerTaskTddSpec({
          project,
          prd: state.prd,
          blueprint,
          sourceNode: targetFile,
          testPath: derivedTestPath,
          linkedTask,
          signal,
        });
        await this.llm.flushConversation(signal);
      }

      // Step 2: Developer Coding (Green Phase)
      if (!skipInitialCode) {
        this.setPhaseAndRole('coding', 'engineer', project.id);
        if (linkedTask) {
          await this.moveTaskStatus(
            project.id,
            linkedTask.id,
            'in_progress',
            'engineer',
            pairedTestFile
              ? `Implementing ${targetFile.path} against TDD spec ${pairedTestFile.path}`
              : `Writing ${targetFile.path}`,
          );
        }

        const [capText, episodicNotes, depSignaturesText] = await Promise.all([
          this.hydrateCapabilityText({
            query: `implement solid tdd ${targetFile.path} ${targetFile.language} ${targetFile.purpose}`,
            phase: 'coding',
            role: 'engineer',
            language: targetFile.language,
            computeMode: project.computeMode,
          }),
          this.fetchTopEpisodicNotes(project.id, `${targetFile.path} ${targetFile.purpose}`, 3),
          this.collectDependencyAstSignatures(project.id, targetFile),
        ]);

        const allowRlm =
          rlmEnabled && project.preset === 'standard' && targetFile.dependencies.length > 0;
        let rlmDepth = 0;
        let rlmSliceText: string | undefined;

        const firstItems = buildCodingPackItems({
          project,
          blueprint,
          targetFile,
          capabilitiesText: capText,
          episodicText: formatEpisodicNotesForPrompt(episodicNotes),
          dependencySignaturesText: depSignaturesText,
          allowRlm,
          failingTestSpecText: pairedTestFile?.content,
        });
        if (linkedTask) {
          firstItems.push({
            id: 'work:active_task',
            bucket: 'working',
            priority: 85,
            content: formatActiveTaskForPrompt(linkedTask),
          });
        }

        const firstRaw = await this.runPackedTurn({
          project,
          phase: 'coding',
          role: 'engineer',
          items: firstItems,
          rlmDepth: 0,
          prefixCacheKey,
          signal,
        });

        let activeCapText = capText;
        let skillLoadHops = 0;
        const loadedSkillIds = new Set<string>();
        const accumulatedLoaded: FactoryCapabilityHydratedNode[] = [];
        let parsedCoding = parseCodingResponse(firstRaw, allowRlm, true);

        while (
          parsedCoding.ok &&
          parsedCoding.value.kind === 'load_skill' &&
          skillLoadHops < FACTORY_MAX_SKILL_LOAD_HOPS
        ) {
          skillLoadHops++;
          const requestedIds = parsedCoding.value.skillIds.filter((id) => !loadedSkillIds.has(id));
          if (requestedIds.length > 0) {
            const loaded = await this.harness
              .loadAgentSkills('engineer', requestedIds)
              .catch(() => null);
            if (loaded) {
              for (const n of loaded.loadedNodes) {
                if (!loadedSkillIds.has(n.id)) {
                  loadedSkillIds.add(n.id);
                  accumulatedLoaded.push(n);
                }
              }
              const combined: FactoryLoadedSkillResult = {
                loadedNodes: accumulatedLoaded,
                unlockedChildren: loaded.unlockedChildren,
                totalTokens: accumulatedLoaded.reduce((sum, n) => sum + n.tokenCost, 0),
              };
              activeCapText = [capText, formatProgressiveCapabilitiesForPrompt([], combined)]
                .filter(Boolean)
                .join('\n\n');
            }
          }
          const hopItems = buildCodingPackItems({
            project,
            blueprint,
            targetFile,
            capabilitiesText: activeCapText,
            episodicText: formatEpisodicNotesForPrompt(episodicNotes),
            dependencySignaturesText: depSignaturesText,
            allowRlm,
            rlmSliceText,
            failingTestSpecText: pairedTestFile?.content,
          });
          if (linkedTask) {
            hopItems.push({
              id: 'work:active_task',
              bucket: 'working',
              priority: 85,
              content: formatActiveTaskForPrompt(linkedTask),
            });
          }
          const hopRaw = await this.runPackedTurn({
            project,
            phase: 'coding',
            role: 'engineer',
            items: hopItems,
            rlmDepth,
            prefixCacheKey,
            signal,
          });
          parsedCoding = parseCodingResponse(
            hopRaw,
            allowRlm,
            skillLoadHops < FACTORY_MAX_SKILL_LOAD_HOPS,
          );
        }

        if (parsedCoding.ok && parsedCoding.value.kind === 'search_memory') {
          const memQuery = parsedCoding.value.query;
          const queryEmbedding = await this.tryEmbed(memQuery);
          const memResult =
            typeof this.harness.searchProjectMemory === 'function'
              ? await this.harness.searchProjectMemory({
                  projectId: project.id,
                  query: memQuery,
                  queryEmbedding,
                  limit: 6,
                })
              : { facts: [], relations: [], formatted: '', totalHits: 0 };
          rlmDepth = 1;
          rlmSliceText = memResult.formatted || `(No project memory hits for "${memQuery}")`;
          this.emitEvent(
            'rlm_inspected',
            project.id,
            'coding',
            'engineer',
            `Depth-1 memory search for "${memQuery}" (${memResult.totalHits} hits)`,
            targetFile.path,
            { kind: 'search_memory', query: memQuery, hits: memResult.totalHits, rlmDepth },
          );
          const secondItems = buildCodingPackItems({
            project,
            blueprint,
            targetFile,
            capabilitiesText: activeCapText,
            episodicText: formatEpisodicNotesForPrompt(episodicNotes),
            dependencySignaturesText: depSignaturesText,
            allowRlm: false,
            rlmSliceText,
            failingTestSpecText: pairedTestFile?.content,
          });
          if (linkedTask) {
            secondItems.push({
              id: 'work:active_task',
              bucket: 'working',
              priority: 85,
              content: formatActiveTaskForPrompt(linkedTask),
            });
          }
          const secondRaw = await this.runPackedTurn({
            project,
            phase: 'coding',
            role: 'engineer',
            items: secondItems,
            rlmDepth: 1,
            prefixCacheKey,
            signal,
          });
          parsedCoding = parseCodingResponse(secondRaw, false, false);
        } else if (parsedCoding.ok && parsedCoding.value.kind === 'inspect_ast') {
          const rlmResult = await this.harness.executeRlmQuery({
            current_depth: 0,
            project_id: project.id,
            query: parsedCoding.value.query,
          });
          rlmDepth = Math.min(1, rlmResult.nextDepth);
          rlmSliceText = rlmResult.allowed
            ? rlmResult.content
            : `(RLM query denied: ${rlmResult.reason ?? 'policy'})`;
          this.emitEvent(
            'rlm_inspected',
            project.id,
            'coding',
            'engineer',
            `RLM depth-${rlmDepth} inspection for ${targetFile.path}`,
            targetFile.path,
            { allowed: rlmResult.allowed, tokens: rlmResult.tokens, rlmDepth },
          );
          const secondItems = buildCodingPackItems({
            project,
            blueprint,
            targetFile,
            capabilitiesText: activeCapText,
            episodicText: formatEpisodicNotesForPrompt(episodicNotes),
            dependencySignaturesText: depSignaturesText,
            allowRlm: false,
            rlmSliceText,
            failingTestSpecText: pairedTestFile?.content,
          });
          if (linkedTask) {
            secondItems.push({
              id: 'work:active_task',
              bucket: 'working',
              priority: 85,
              content: formatActiveTaskForPrompt(linkedTask),
            });
          }
          const secondRaw = await this.runPackedTurn({
            project,
            phase: 'coding',
            role: 'engineer',
            items: secondItems,
            rlmDepth,
            prefixCacheKey,
            signal,
          });
          parsedCoding = parseCodingResponse(secondRaw, false, false);
        }

        if (!parsedCoding.ok || parsedCoding.value.kind !== 'code') {
          const repairItems: FactoryPackItem[] = [
            ...buildCodingPackItems({
              project,
              blueprint,
              targetFile,
              capabilitiesText: activeCapText,
              episodicText: formatEpisodicNotesForPrompt(episodicNotes),
              dependencySignaturesText: depSignaturesText,
              allowRlm: false,
              rlmSliceText,
              failingTestSpecText: pairedTestFile?.content,
            }),
            ...(linkedTask
              ? [
                  {
                    id: 'work:active_task',
                    bucket: 'working' as const,
                    priority: 85,
                    content: formatActiveTaskForPrompt(linkedTask),
                  },
                ]
              : []),
            {
              id: 'work:coding_format_repair',
              bucket: 'working',
              required: true,
              priority: 100,
              content: `FORMAT REPAIR: Return ONLY the complete source code for ${targetFile.path} inside a single fenced code block.`,
            },
          ];
          const repairedRaw = await this.runPackedTurn({
            project,
            phase: 'coding',
            role: 'engineer',
            items: repairItems,
            rlmDepth,
            prefixCacheKey,
            signal,
          });
          parsedCoding = parseCodingResponse(repairedRaw, false);
        }

        if (!parsedCoding.ok || parsedCoding.value.kind !== 'code') {
          throw new Error(
            `Task coding failed to produce valid code for "${targetFile.path}".`,
          );
        }

        let codeContent = parsedCoding.value.content;
        let fileRecord = await this.saveFactoryFile(
          project.id,
          targetFile.path,
          targetFile.language,
          codeContent,
          'pending',
          false,
        );
        let astResult = await this.harness.indexFileAst(project.id, fileRecord);
        let hasSyntaxError = astResult.syntaxErrorFiles.includes(targetFile.path);

        if (hasSyntaxError) {
          const fileSyntaxErrors = (astResult.syntaxErrors ?? []).filter(
            (e) => e.filePath === targetFile.path,
          );
          const repairRaw = await this.runPackedTurn({
            project,
            phase: 'coding',
            role: 'engineer',
            items: buildSyntaxRepairPackItems({
              targetFile,
              brokenContent: codeContent,
              syntaxErrors: fileSyntaxErrors,
            }),
            rlmDepth,
            prefixCacheKey,
            signal,
          });
          const repairedParsed = parseCodingResponse(repairRaw, false);
          if (repairedParsed.ok && repairedParsed.value.kind === 'code') {
            codeContent = repairedParsed.value.content;
            fileRecord = await this.saveFactoryFile(
              project.id,
              targetFile.path,
              targetFile.language,
              codeContent,
              'pending',
              false,
            );
            astResult = await this.harness.indexFileAst(project.id, fileRecord);
            hasSyntaxError = astResult.syntaxErrorFiles.includes(targetFile.path);
          }
        }

        fileRecord = await this.saveFactoryFile(
          project.id,
          targetFile.path,
          targetFile.language,
          codeContent,
          hasSyntaxError ? 'syntax_error' : 'valid',
          false,
        );

        this.emitEvent(
          'file_written',
          project.id,
          'coding',
          'engineer',
          linkedTask
            ? `[${linkedTask.displayKey}] Wrote ${targetFile.path} (${fileRecord.astStatus})`
            : `Wrote ${targetFile.path} (${fileRecord.astStatus})`,
          targetFile.path,
          { index: i, total: targetFiles.length, astStatus: fileRecord.astStatus },
        );

        if (!enablePrefixCache) {
          await this.llm.flushConversation(signal);
        }
      }

      // Step 3: Mandatory Developer Self-Check Gate (AST + tsc --noEmit + task tests + verifyAppRuntime)
      const taskTestPaths = pairedTestFile ? [pairedTestFile.path] : [];
      const selfCheck = await this.runDeveloperSelfCheckLoop({
        project,
        blueprint,
        targetFile,
        linkedTask,
        taskTestPaths,
        developerNote: state.lastDeveloperNote,
        initialAttempts: state.devFixAttempts ?? 0,
        rlmEnabled,
        signal,
      });
      if (selfCheck.lessons.length > 0) {
        pendingLessons.push(...selfCheck.lessons);
      }

      // Dynamic Cheatsheet post-task Curator + Memento episodic case recording
      const verifierStatus: 'pass' | 'recovered' | 'fail' = selfCheck.passed
        ? selfCheck.attempts > 0
          ? 'recovered'
          : 'pass'
        : 'fail';
      await this.runPostTaskCuratorTurn({
        project,
        taskId: linkedTask?.id,
        taskTitle: linkedTask?.title ?? `Implement ${targetFile.path}`,
        targetFile: targetFile.path,
        language: targetFile.language || 'typescript',
        framework: 'nextjs',
        verifierStatus,
        verifierDigest:
          selfCheck.lastResult?.digest?.digest ||
          selfCheck.lastResult?.stderr?.slice(0, 800) ||
          selfCheck.pauseReason ||
          'All checks passed cleanly.',
        errorText: selfCheck.lastResult?.stderr || selfCheck.pauseReason || '',
        compilerPassed: selfCheck.passed,
        testsPassed: selfCheck.passed,
        signal,
      }).catch(() => undefined);

      if (!selfCheck.passed) {
        const pausedReason = selfCheck.pauseReason ?? `Dev self-check failed for ${targetFile.path}.`;
        const report = await this.persistQaReport(
          project.id,
          {
            tier: selfCheck.lastResult?.tier ?? 'webcontainer',
            status: selfCheck.lastResult?.status ?? 'failed',
            verified: false,
            exitCode: selfCheck.lastResult?.exitCode ?? 1,
            attempts: selfCheck.attempts,
            stdout: selfCheck.lastResult?.stdout ?? '',
            stderr: selfCheck.lastResult?.stderr ?? pausedReason,
            digest: selfCheck.lastResult?.digest,
            runtimeCheck: selfCheck.lastResult?.runtimeCheck,
            haltedReason: pausedReason,
            updatedAt: Date.now(),
          },
          project.title,
          state.requirementFolder,
        );
        this.qaReport.set(report);
        if (linkedTask) {
          await this.moveTaskStatus(
            project.id,
            linkedTask.id,
            'blocked',
            'engineer',
            pausedReason.slice(0, 240),
            selfCheck.attempts,
          );
        }
        state = {
          ...state,
          activeTaskIndex: i,
          activeTaskId: linkedTask?.id,
          nextFileIndex: i,
          pausedStage: 'dev_self_check',
          devFixAttempts: selfCheck.attempts,
          pendingDeveloperFix: false,
          lastFailureSummary: pausedReason,
          lastFailurePointers: selfCheck.lastResult?.digest?.file_pointers ?? [],
          lastQaDigest: selfCheck.lastResult?.digest,
          lastQaStderr: selfCheck.lastResult?.stderr,
          qaReport: report,
          pauseReason: pausedReason,
        };
        this.emitEvent('guardrail_pause', project.id, 'coding', 'engineer', pausedReason, targetFile.path);
        return { state, paused: true, pausedStage: 'dev_self_check', pauseReason: pausedReason };
      }

      // Developer self-check PASSED -> NOW mark task Ready for QA (`in_review`)
      if (linkedTask) {
        await this.moveTaskStatus(
          project.id,
          linkedTask.id,
          'in_review',
          'engineer',
          selfCheck.status === 'ast_only'
            ? `AST valid · Ready for QA`
            : `Dev self-check passed (AST + tsc + app runtime) — Ready for QA`,
        );
      }

      // Step 4: Per-Task QA Verification (full project verification + runtime check)
      let qaPassed = false;
      let lastQaResult: FactoryVerificationResult | undefined;
      for (let qaAttempt = state.qaAttempts; qaAttempt <= FACTORY_MAX_QA_RETRIES; qaAttempt++) {
        if (signal.aborted) {
          throw new DOMException('Aborted during per-task QA verification.', 'AbortError');
        }
        this.setPhaseAndRole('verification', 'qa_engineer', project.id);
        this.emitEvent(
          'verification_started',
          project.id,
          'verification',
          'qa_engineer',
          linkedTask
            ? `[${linkedTask.displayKey}] QA verifying full app & tests (cycle ${qaAttempt + 1})...`
            : `QA verifying ${targetFile.path} (cycle ${qaAttempt + 1})...`,
          targetFile.path,
        );

        const allFiles = await this.persistence.listFiles(project.id);
        const appFiles = allFiles.filter((f) => !isBuddhiDocPath(f.path));
        let extraVerifyChecks: readonly string[] = [];
        try {
          const capRes = await this.harness.hydrateCapabilities({
            query: `nextjs verify ${blueprint.verificationCommand}`,
            context: {
              phase: 'verification',
              role: 'qa_engineer',
              language: 'typescript',
              compute_mode: 'webcontainer',
              flags: [],
            },
            tokenBudget: 1200,
          });
          extraVerifyChecks = extractVerifyChecksFromCapabilities(capRes.nodes);
        } catch {
          extraVerifyChecks = [];
        }

        const verifyRes = await this.computeRouter.verifyProject({
          projectId: project.id,
          files: appFiles,
          command: blueprint.verificationCommand,
          computeMode: project.computeMode,
          extraVerifyChecks,
          signal,
          onChunk: (chunk) => this.appendConsoleChunk(chunk),
        });
        lastQaResult = verifyRes;

        this.emitEvent(
          'verification_finished',
          project.id,
          'verification',
          'qa_engineer',
          `Verification ${verifyRes.status} (tier=${verifyRes.tier}, exitCode=${verifyRes.exitCode ?? 'n/a'})`,
          targetFile.path,
          { tier: verifyRes.tier, status: verifyRes.status, exitCode: verifyRes.exitCode },
        );

        if (verifyRes.verified || verifyRes.status === 'ast_only') {
          if (verifyRes.verified) {
            for (const file of appFiles) {
              await this.saveFactoryFile(
                project.id,
                file.path,
                file.language,
                file.content,
                'valid',
                true,
              );
            }
          }
          for (const lesson of pendingLessons) {
            await this.saveEpisodicNote(project.id, 'bug_lesson', lesson, 8.5);
          }
          pendingLessons.length = 0;

          const report = await this.persistQaReport(
            project.id,
            {
              tier: verifyRes.tier,
              status: verifyRes.status,
              verified: verifyRes.verified,
              exitCode: verifyRes.exitCode,
              attempts: qaAttempt + 1,
              stdout: verifyRes.stdout,
              stderr: verifyRes.stderr,
              digest: verifyRes.digest,
              runtimeCheck: verifyRes.runtimeCheck,
              fallbackReason: verifyRes.fallbackReason,
              updatedAt: Date.now(),
            },
            project.title,
            state.requirementFolder,
          );
          this.qaReport.set(report);
          if (linkedTask) {
            await this.moveTaskStatus(
              project.id,
              linkedTask.id,
              'done',
              'qa_engineer',
              verifyRes.verified ? 'QA Passed (full suite + runtime)' : 'AST verified',
              qaAttempt + 1,
            );
          }
          state = {
            ...state,
            activeTaskIndex: i + 1,
            activeTaskId: undefined,
            nextFileIndex: i + 1,
            devFixAttempts: 0,
            qaAttempts: 0,
            pendingDeveloperFix: false,
            pausedStage: undefined,
            lastFailureSummary: undefined,
            lastFailurePointers: undefined,
            lastDeveloperNote: undefined,
            lastQaDigest: undefined,
            lastQaStderr: undefined,
            qaReport: report,
            pauseReason: undefined,
          };
          await this.saveCheckpoint(project.id, 'coding', targetFile.path, state);
          qaPassed = true;
          break;
        }

        // QA failed — check retry cap
        if (qaAttempt >= FACTORY_MAX_QA_RETRIES) {
          const haltedReason = linkedTask
            ? `[${linkedTask.displayKey}] QA failed after ${FACTORY_MAX_QA_RETRIES} QA → Developer fix cycles.`
            : `QA failed after ${FACTORY_MAX_QA_RETRIES} QA → Developer fix cycles.`;
          const report = await this.persistQaReport(
            project.id,
            {
              tier: verifyRes.tier,
              status: verifyRes.status,
              verified: false,
              exitCode: verifyRes.exitCode,
              attempts: qaAttempt,
              stdout: verifyRes.stdout,
              stderr: verifyRes.stderr,
              digest: verifyRes.digest,
              runtimeCheck: verifyRes.runtimeCheck,
              haltedReason,
              updatedAt: Date.now(),
            },
            project.title,
            state.requirementFolder,
          );
          this.qaReport.set(report);
          if (linkedTask) {
            await this.moveTaskStatus(
              project.id,
              linkedTask.id,
              'blocked',
              'qa_engineer',
              haltedReason,
              qaAttempt,
            );
          }
          state = {
            ...state,
            activeTaskIndex: i,
            activeTaskId: linkedTask?.id,
            nextFileIndex: i,
            pausedStage: 'qa_verification',
            qaAttempts: qaAttempt,
            pendingDeveloperFix: false,
            lastFailureSummary: haltedReason,
            lastFailurePointers: verifyRes.digest?.file_pointers ?? [],
            lastQaDigest: verifyRes.digest,
            lastQaStderr: verifyRes.stderr,
            qaReport: report,
            pauseReason: haltedReason,
          };
          this.emitEvent('guardrail_pause', project.id, 'verification', 'qa_engineer', haltedReason, targetFile.path);
          return { state, paused: true, pausedStage: 'qa_verification', pauseReason: haltedReason };
        }

        // QA hands failing task back to Developer to fix + re-run Dev self-check before QA re-runs
        const pointerTarget = extractFilePointerCandidate(
          verifyRes.digest?.file_pointers ?? [],
          appFiles,
        );
        const syntaxTarget =
          verifyRes.syntaxErrorFiles.length > 0
            ? (appFiles.find((f) => f.path === verifyRes.syntaxErrorFiles[0]) ?? null)
            : null;
        const runtimeTarget =
          verifyRes.runtimeCheck && !verifyRes.runtimeCheck.ok && verifyRes.runtimeCheck.entryPath
            ? (appFiles.find((f) => f.path === verifyRes.runtimeCheck!.entryPath) ?? null)
            : null;
        const fixTarget =
          pointerTarget ??
          syntaxTarget ??
          runtimeTarget ??
          appFiles.find((f) => f.path === targetFile.path) ??
          appFiles[appFiles.length - 1];

        const qaErrorSummary = [
          verifyRes.runtimeCheck && !verifyRes.runtimeCheck.ok
            ? `Runtime/Console errors: ${[...verifyRes.runtimeCheck.errors, ...verifyRes.runtimeCheck.consoleErrors].join(' | ')}`
            : '',
          verifyRes.digest?.digest || verifyRes.stderr || verifyRes.error || '',
        ]
          .filter((s) => s.trim().length > 0)
          .join('\n')
          .slice(0, 500);

        const qaComment = `QA Failed (cycle ${qaAttempt + 1}/${FACTORY_MAX_QA_RETRIES}) on ${fixTarget?.path ?? targetFile.path}: ${qaErrorSummary || 'Verification failed — inspect and fix root cause.'}`;

        if (linkedTask) {
          await this.moveTaskStatus(
            project.id,
            linkedTask.id,
            'in_progress',
            'engineer',
            qaComment.slice(0, 240),
            qaAttempt + 1,
          );
        }
        this.emitEvent('task_updated', project.id, 'verification', 'qa_engineer', qaComment.slice(0, 200), targetFile.path);
        this.activeRole.set('engineer');

        if (fixTarget) {
          const fixRes = await this.runDeveloperFixTurn({
            project,
            blueprint,
            targetFile: fixTarget,
            allFiles: appFiles,
            failureComment: qaComment,
            digest: verifyRes.digest,
            fallbackStderr: verifyRes.stderr || verifyRes.error || '',
            developerNote: state.lastDeveloperNote,
            maxAttempts: FACTORY_MAX_QA_RETRIES,
            attempt: qaAttempt + 1,
            rlmEnabled,
            signal,
          });
          if (fixRes.lesson) pendingLessons.push(fixRes.lesson);
        }

        // Re-run Developer self-check before handing back to QA
        const postFixSelfCheck = await this.runDeveloperSelfCheckLoop({
          project,
          blueprint,
          targetFile,
          linkedTask,
          taskTestPaths,
          developerNote: state.lastDeveloperNote,
          initialAttempts: 0,
          rlmEnabled,
          signal,
        });
        if (postFixSelfCheck.lessons.length > 0) {
          pendingLessons.push(...postFixSelfCheck.lessons);
        }
        if (!postFixSelfCheck.passed) {
          const haltedReason =
            postFixSelfCheck.pauseReason ?? `Dev self-check failed after QA fix for ${targetFile.path}.`;
          if (linkedTask) {
            await this.moveTaskStatus(
              project.id,
              linkedTask.id,
              'blocked',
              'engineer',
              haltedReason.slice(0, 240),
              postFixSelfCheck.attempts,
            );
          }
          state = {
            ...state,
            activeTaskIndex: i,
            activeTaskId: linkedTask?.id,
            nextFileIndex: i,
            pausedStage: 'dev_self_check',
            devFixAttempts: postFixSelfCheck.attempts,
            qaAttempts: qaAttempt + 1,
            pendingDeveloperFix: false,
            lastFailureSummary: haltedReason,
            lastFailurePointers: postFixSelfCheck.lastResult?.digest?.file_pointers ?? [],
            lastQaDigest: postFixSelfCheck.lastResult?.digest,
            lastQaStderr: postFixSelfCheck.lastResult?.stderr,
            pauseReason: haltedReason,
          };
          this.emitEvent('guardrail_pause', project.id, 'coding', 'engineer', haltedReason, targetFile.path);
          return { state, paused: true, pausedStage: 'dev_self_check', pauseReason: haltedReason };
        }

        if (linkedTask) {
          await this.moveTaskStatus(
            project.id,
            linkedTask.id,
            'in_review',
            'engineer',
            `Fix verified by Dev self-check — resubmitted to QA`,
            qaAttempt + 1,
          );
        }

        state = {
          ...state,
          activeTaskIndex: i,
          nextFileIndex: i,
          qaAttempts: qaAttempt + 1,
          lastFailureSummary: qaComment,
          lastFailurePointers: verifyRes.digest?.file_pointers ?? [],
          lastQaDigest: verifyRes.digest,
          lastQaStderr: verifyRes.stderr,
        };
        await this.saveCheckpoint(project.id, 'verification', targetFile.path, state);
        await this.llm.flushConversation(signal);
      }

      if (!qaPassed && lastQaResult) {
        return {
          state,
          paused: true,
          pausedStage: 'qa_verification',
          pauseReason: state.pauseReason ?? 'QA verification did not pass.',
        };
      }
    }

    // Mark any leftover verification/in_review tasks done once all target tasks passed
    for (const t of this.tasks()) {
      if (t.status === 'in_review' || t.phase === 'verification') {
        await this.moveTaskStatus(
          project.id,
          t.id,
          'done',
          'qa_engineer',
          'All tasks verified in Browser WebContainer',
        );
      }
    }

    this.currentFilePath.set(null);
    this.activeTask.set(null);
    return { state, paused: false };
  }

  private async authorPerTaskTddSpec(params: {
    readonly project: FactoryProject;
    readonly prd?: FactoryPrdArtifact;
    readonly blueprint: FactoryBlueprintDag;
    readonly sourceNode: FactoryBlueprintFileNode;
    readonly testPath: string;
    readonly linkedTask: FactoryTaskRecord | null;
    readonly signal: AbortSignal;
  }): Promise<FactoryFileRecord | undefined> {
    const { project, prd, blueprint, sourceNode, testPath, signal } = params;
    this.setPhaseAndRole('tdd_specs', 'qa_engineer', project.id);
    this.currentFilePath.set(testPath);
    const testLang = inferLanguageFromPath(testPath);
    const [capText, episodicNotes] = await Promise.all([
      this.hydrateCapabilityText({
        query: `tdd vitest rtl test spec ${sourceNode.path} ${sourceNode.purpose}`,
        phase: 'tdd_specs',
        role: 'qa_engineer',
        language: testLang,
        computeMode: project.computeMode,
      }),
      this.fetchTopEpisodicNotes(project.id, `${sourceNode.path} ${sourceNode.purpose}`, 3),
    ]);
    const items = buildTddSpecPackItems({
      project,
      prd,
      blueprint,
      targetSourceFile: sourceNode,
      targetTestPath: testPath,
      capabilitiesText: capText,
      episodicText: formatEpisodicNotesForPrompt(episodicNotes),
    });
    const raw = await this.runPackedTurn({
      project,
      phase: 'tdd_specs',
      role: 'qa_engineer',
      items,
      rlmDepth: 0,
      signal,
    });
    const parsed = parseCodingResponse(raw, false, false);
    if (!parsed.ok || parsed.value.kind !== 'code') {
      return undefined;
    }
    let normalizedTestContent = normalizeTestRelativeImports(
      parsed.value.content,
      testPath,
      blueprint.files.map((f) => f.path),
    );
    let testRecord = await this.saveFactoryFile(
      project.id,
      testPath,
      testLang,
      normalizedTestContent,
      'pending',
      false,
    );
    let astRes = await this.harness.indexFileAst(project.id, testRecord);
    let hasSyntaxError = astRes.syntaxErrorFiles.includes(testPath);
    let semanticIssues = findInvalidTypeRuntimeAssertions(normalizedTestContent);

    if (hasSyntaxError || semanticIssues.length > 0) {
      const fileSyntaxErrors = [
        ...(astRes.syntaxErrors ?? []).filter((e) => e.filePath === testPath),
        ...semanticIssues.map((msg) => ({
          filePath: testPath,
          line: 1,
          column: 1,
          kind: 'ERROR' as const,
          message: msg,
          snippet: msg,
        })),
      ];
      const repairRaw = await this.runPackedTurn({
        project,
        phase: 'tdd_specs',
        role: 'qa_engineer',
        items: buildSyntaxRepairPackItems({
          targetFile: {
            path: testPath,
            language: testLang,
            purpose: `TDD test spec for ${sourceNode.path}`,
            dependencies: [sourceNode.path],
          },
          brokenContent: normalizedTestContent,
          syntaxErrors: fileSyntaxErrors,
        }),
        rlmDepth: 0,
        signal,
      });
      const repairedParsed = parseCodingResponse(repairRaw, false, false);
      if (repairedParsed.ok && repairedParsed.value.kind === 'code') {
        normalizedTestContent = normalizeTestRelativeImports(
          repairedParsed.value.content,
          testPath,
          blueprint.files.map((f) => f.path),
        );
        testRecord = await this.saveFactoryFile(
          project.id,
          testPath,
          testLang,
          normalizedTestContent,
          'pending',
          false,
        );
        astRes = await this.harness.indexFileAst(project.id, testRecord);
        hasSyntaxError = astRes.syntaxErrorFiles.includes(testPath);
        semanticIssues = findInvalidTypeRuntimeAssertions(normalizedTestContent);
      }
    }

    if (hasSyntaxError || semanticIssues.length > 0) {
      if (typeof this.persistence.deleteFile === 'function') {
        await this.persistence.deleteFile(project.id, testPath).catch(() => undefined);
      }
      this.emitEvent(
        'guardrail_nudge',
        project.id,
        'tdd_specs',
        'qa_engineer',
        `Discarded malformed QA TDD spec ${testPath} (${hasSyntaxError ? 'AST syntax_error' : semanticIssues[0]} after repair) so it does not block Dev Self-Check.`,
        testPath,
        { astStatus: hasSyntaxError ? 'syntax_error' : 'semantic_error', discarded: true },
      );
      return undefined;
    }

    testRecord = await this.saveFactoryFile(
      project.id,
      testPath,
      testLang,
      normalizedTestContent,
      'valid',
      false,
    );
    this.emitEvent(
      'file_written',
      project.id,
      'tdd_specs',
      'qa_engineer',
      `QA authored per-task TDD spec ${testPath} (${testRecord.astStatus})`,
      testPath,
      { astStatus: testRecord.astStatus },
    );
    return testRecord;
  }

  private async runDeveloperSelfCheckLoop(params: {
    readonly project: FactoryProject;
    readonly blueprint: FactoryBlueprintDag;
    readonly targetFile: FactoryBlueprintFileNode;
    readonly linkedTask: FactoryTaskRecord | null;
    readonly taskTestPaths: readonly string[];
    readonly developerNote?: string;
    readonly initialAttempts: number;
    readonly rlmEnabled: boolean;
    readonly signal: AbortSignal;
  }): Promise<{
    readonly passed: boolean;
    readonly status?: FactoryVerificationResult['status'];
    readonly attempts: number;
    readonly pauseReason?: string;
    readonly lastResult?: FactoryVerificationResult;
    readonly lessons: readonly string[];
  }> {
    const { project, blueprint, targetFile, linkedTask, taskTestPaths, developerNote, rlmEnabled, signal } =
      params;

    const verifyOnce = async (attempt: number): Promise<{
      readonly raw: FactoryVerificationResult;
      readonly machine: FixVerifyResult;
      readonly appFiles: FactoryFileRecord[];
    }> => {
      if (signal.aborted) {
        throw new DOMException('Aborted during Developer self-check.', 'AbortError');
      }
      this.setPhaseAndRole('coding', 'engineer', project.id);
      const allFiles = await this.persistence.listFiles(project.id);
      const appFiles = allFiles.filter((f) => !isBuddhiDocPath(f.path));

      const verifyRes =
        typeof this.computeRouter.verifyDeveloperSmokeCheck === 'function'
          ? await this.computeRouter.verifyDeveloperSmokeCheck({
              projectId: project.id,
              files: appFiles,
              command: blueprint.verificationCommand,
              taskTestPaths,
              targetFilePath: targetFile.path,
              dependencyPaths: targetFile.dependencies,
              computeMode: project.computeMode,
              signal,
              onChunk: (chunk) => this.appendConsoleChunk(chunk),
            })
          : await this.computeRouter.verifyProject({
              projectId: project.id,
              files: appFiles,
              command: blueprint.verificationCommand,
              computeMode: project.computeMode,
              signal,
              onChunk: (chunk) => this.appendConsoleChunk(chunk),
            });

      const passed = verifyRes.verified || verifyRes.status === 'ast_only';
      if (passed) {
        for (const f of appFiles) {
          if (f.astStatus === 'valid' && !looksLikeToolEnvelope(f.content)) {
            this.lastKnownGoodFiles.set(`${project.id}::${f.path}`, f.content);
          }
        }
      } else {
        // Snapshot any clean sibling files so rollback always has a valid base.
        const errFiles = new Set(verifyRes.syntaxErrorFiles);
        for (const f of appFiles) {
          if (f.astStatus === 'valid' && !errFiles.has(f.path) && !looksLikeToolEnvelope(f.content)) {
            this.lastKnownGoodFiles.set(`${project.id}::${f.path}`, f.content);
          }
        }
      }

      const targetRecord = appFiles.find((f) => f.path === targetFile.path);
      const isCorrupt =
        Boolean(targetRecord && !targetRecord.path.endsWith('.json') && looksLikeToolEnvelope(targetRecord.content)) ||
        (verifyRes.digest?.digest ?? '').includes('FACTORY_JSON_ENVELOPE');

      const summary = [
        verifyRes.runtimeCheck && !verifyRes.runtimeCheck.ok
          ? `Runtime/Console errors: ${[...verifyRes.runtimeCheck.errors, ...verifyRes.runtimeCheck.consoleErrors].join(' | ')}`
          : '',
        verifyRes.digest?.digest || verifyRes.stderr || verifyRes.error || '',
      ]
        .filter((s) => s.trim().length > 0)
        .join('\n')
        .slice(0, 500);

      return {
        raw: verifyRes,
        appFiles,
        machine: {
          passed,
          corrupt: isCorrupt,
          errorSignature: summary.slice(0, 200),
          errorSummary: summary,
          astValidCount: appFiles.filter((f) => f.astStatus === 'valid').length,
          status: verifyRes.status,
        },
      };
    };

    if (this.useFixStatechart) {
      let latestRaw: FactoryVerificationResult | undefined;
      let latestAppFiles: FactoryFileRecord[] = [];
      const machine = createFactoryFixMachine({
        verify: async ({ attempt }) => {
          const res = await verifyOnce(attempt);
          latestRaw = res.raw;
          latestAppFiles = res.appFiles;
          return res.machine;
        },
        restore: async ({ targetPath, reason }) => {
          const key = `${project.id}::${targetPath}`;
          const saved = this.lastKnownGoodFiles.get(key);
          if (!saved) {
            return { restored: false, reason: 'No last-known-good snapshot available.' };
          }
          const existing = latestAppFiles.find((f) => f.path === targetPath);
          const restored = await this.saveFactoryFile(
            project.id,
            targetPath,
            existing?.language ?? inferLanguageFromPath(targetPath),
            saved,
            'valid',
            false,
          );
          await this.harness.indexFileAst(project.id, restored).catch(() => undefined);
          this.emitEvent(
            'guardrail_nudge',
            project.id,
            'coding',
            'engineer',
            `Restored ${targetPath} from last-known-good snapshot (${reason}).`,
            targetPath,
          );
          return { restored: true };
        },
        fixStep: async ({ targetPath, mode, attempt, maxAttempts, errorSummary, nudgeMessage }) => {
          const allFiles = await this.persistence.listFiles(project.id);
          const appFiles = allFiles.filter((f) => !isBuddhiDocPath(f.path));
          const pointerTarget = latestRaw
            ? extractFilePointerCandidate(latestRaw.digest?.file_pointers ?? [], appFiles)
            : null;
          const syntaxTarget =
            latestRaw && latestRaw.syntaxErrorFiles.length > 0
              ? (appFiles.find((f) => f.path === latestRaw!.syntaxErrorFiles[0]) ?? null)
              : null;
          const fixTarget =
            pointerTarget ??
            syntaxTarget ??
            appFiles.find((f) => f.path === targetPath) ??
            appFiles.find((f) => f.path === targetFile.path) ??
            appFiles[appFiles.length - 1];
          if (!fixTarget) {
            return { kind: 'abort', message: `Target file ${targetPath} not found.` } satisfies FixActionOutcome;
          }
          const pairedTestFile =
            taskTestPaths.length > 0
              ? (appFiles.find((f) => taskTestPaths.includes(f.path)) ?? null)
              : null;
          const selfCheckComment = `Dev self-check failed (${attempt}/${maxAttempts}) on ${fixTarget.path}: ${errorSummary}`;
          this.emitEvent(
            'guardrail_nudge',
            project.id,
            'coding',
            'engineer',
            selfCheckComment.slice(0, 200),
            fixTarget.path,
          );
          const fixRes = await this.runDeveloperFixTurn({
            project,
            blueprint,
            targetFile: fixTarget,
            allFiles: appFiles,
            failureComment: selfCheckComment,
            digest: latestRaw?.digest,
            fallbackStderr: latestRaw?.stderr || latestRaw?.error || '',
            developerNote: nudgeMessage
              ? [developerNote, nudgeMessage].filter(Boolean).join('\n')
              : developerNote,
            stageLabel: 'Dev Self-Check',
            maxAttempts,
            attempt,
            rlmEnabled,
            failingTestSpecText: pairedTestFile?.content,
            fixMode: mode,
            signal,
          });
          await this.llm.flushConversation(signal);
          if (fixRes.mutated) {
            return { kind: 'applied', mutated: true, lesson: fixRes.lesson };
          }
          return {
            kind: mode === 'rewrite' ? 'invalid' : 'repeat',
            message: `Fix step (${mode}) did not mutate ${fixTarget.path}.`,
          };
        },
        onTransition: (label) => {
          this.emitEvent(
            'guardrail_nudge',
            project.id,
            'coding',
            'engineer',
            `Fix statechart: ${label} (${targetFile.path})`,
            targetFile.path,
          );
        },
      });

      const actor = createActor(machine, {
        input: {
          targetPath: targetFile.path,
          maxAttempts: Math.max(1, FACTORY_MAX_DEV_SELF_FIX_RETRIES - params.initialAttempts),
          maxPatchAttempts: 2,
          maxRewriteAttempts: 1,
          maxZeroProgressTurns: 3,
        },
      });
      const output = await new Promise<ReturnType<typeof actor.getSnapshot>['output']>((resolve, reject) => {
        actor.subscribe({
          complete: () => resolve(actor.getSnapshot().output),
          error: (err) => reject(err),
        });
        actor.start();
      });
      const passed = Boolean(output?.passed);
      const totalAttempts = params.initialAttempts + (output?.attempts ?? 0);
      const pauseReason = !passed
        ? linkedTask
          ? `[${linkedTask.displayKey}] ${output?.pauseReason ?? `Dev self-check failed after ${totalAttempts} attempt(s).`}`
          : output?.pauseReason ?? `Dev self-check failed on ${targetFile.path}.`
        : undefined;
      return {
        passed,
        status: latestRaw?.status,
        attempts: totalAttempts,
        pauseReason,
        lastResult: latestRaw,
        lessons: output?.lessons ?? [],
      };
    }

    const lessons: string[] = [];
    let lastResult: FactoryVerificationResult | undefined;
    const evidenceLedger = new EvidenceLedger(3);
    const loopRepeatTracker = new RepeatCallTracker();

    for (let attempt = params.initialAttempts; attempt <= FACTORY_MAX_DEV_SELF_FIX_RETRIES; attempt++) {
      if (signal.aborted) {
        throw new DOMException('Aborted during Developer self-check.', 'AbortError');
      }
      this.setPhaseAndRole('coding', 'engineer', project.id);
      const allFiles = await this.persistence.listFiles(project.id);
      const appFiles = allFiles.filter((f) => !isBuddhiDocPath(f.path));

      const verifyRes =
        typeof this.computeRouter.verifyDeveloperSmokeCheck === 'function'
          ? await this.computeRouter.verifyDeveloperSmokeCheck({
              projectId: project.id,
              files: appFiles,
              command: blueprint.verificationCommand,
              taskTestPaths,
              targetFilePath: targetFile.path,
              dependencyPaths: targetFile.dependencies,
              computeMode: project.computeMode,
              signal,
              onChunk: (chunk) => this.appendConsoleChunk(chunk),
            })
          : await this.computeRouter.verifyProject({
              projectId: project.id,
              files: appFiles,
              command: blueprint.verificationCommand,
              computeMode: project.computeMode,
              signal,
              onChunk: (chunk) => this.appendConsoleChunk(chunk),
            });
      lastResult = verifyRes;

      if (verifyRes.verified || verifyRes.status === 'ast_only') {
        return { passed: true, status: verifyRes.status, attempts: attempt, lastResult: verifyRes, lessons };
      }

      const astValidCount = appFiles.filter((f) => f.astStatus === 'valid').length;
      const errorSig = (verifyRes.digest?.digest || verifyRes.stderr || verifyRes.error || '').slice(0, 200);
      const repeatVerify = loopRepeatTracker.record('dev_self_check', {
        target: targetFile.path,
        errorSig,
      });

      if (attempt >= FACTORY_MAX_DEV_SELF_FIX_RETRIES || repeatVerify.action === 'abort') {
        const errorPreview = [
          verifyRes.runtimeCheck && !verifyRes.runtimeCheck.ok
            ? `Runtime errors: ${[...verifyRes.runtimeCheck.errors, ...verifyRes.runtimeCheck.consoleErrors].join(' | ')}`
            : '',
          verifyRes.digest?.digest || verifyRes.stderr || verifyRes.error || '',
        ]
          .filter((s) => s.trim().length > 0)
          .join(' — ')
          .slice(0, 260);
        const loopNote =
          repeatVerify.action === 'abort' ? ` (repeated identical failure: ${repeatVerify.pattern})` : '';
        const pauseReason = linkedTask
          ? `[${linkedTask.displayKey}] Dev self-check failed after ${attempt} attempt(s)${loopNote}: ${errorPreview || 'App failed to build or render.'}`
          : `Dev self-check failed on ${targetFile.path} after ${attempt} attempt(s)${loopNote}: ${errorPreview || 'App failed to build or render.'}`;
        return {
          passed: false,
          status: verifyRes.status,
          attempts: attempt,
          pauseReason,
          lastResult: verifyRes,
          lessons: [],
        };
      }

      const pointerTarget = extractFilePointerCandidate(
        verifyRes.digest?.file_pointers ?? [],
        appFiles,
      );
      const syntaxTarget =
        verifyRes.syntaxErrorFiles.length > 0
          ? (appFiles.find((f) => f.path === verifyRes.syntaxErrorFiles[0]) ?? null)
          : null;
      const runtimeTarget =
        verifyRes.runtimeCheck && !verifyRes.runtimeCheck.ok && verifyRes.runtimeCheck.entryPath
          ? (appFiles.find((f) => f.path === verifyRes.runtimeCheck!.entryPath) ?? null)
          : null;
      const fixTarget =
        pointerTarget ??
        syntaxTarget ??
        runtimeTarget ??
        appFiles.find((f) => f.path === targetFile.path) ??
        appFiles[appFiles.length - 1];

      const summary = [
        verifyRes.runtimeCheck && !verifyRes.runtimeCheck.ok
          ? `Runtime/Console errors: ${[...verifyRes.runtimeCheck.errors, ...verifyRes.runtimeCheck.consoleErrors].join(' | ')}`
          : '',
        verifyRes.digest?.digest || verifyRes.stderr || verifyRes.error || '',
      ]
        .filter((s) => s.trim().length > 0)
        .join('\n')
        .slice(0, 500);

      const selfCheckComment = `Dev self-check failed (${attempt + 1}/${FACTORY_MAX_DEV_SELF_FIX_RETRIES}) on ${fixTarget?.path ?? targetFile.path}: ${summary}`;
      this.emitEvent(
        'guardrail_nudge',
        project.id,
        'coding',
        'engineer',
        selfCheckComment.slice(0, 200),
        fixTarget?.path ?? targetFile.path,
      );

      let mutatedFilesThisAttempt: { path: string; content: string }[] = [];
      if (fixTarget) {
        const pairedTestFile =
          taskTestPaths.length > 0
            ? (appFiles.find((f) => taskTestPaths.includes(f.path)) ?? null)
            : null;
        const fixRes = await this.runDeveloperFixTurn({
          project,
          blueprint,
          targetFile: fixTarget,
          allFiles: appFiles,
          failureComment: selfCheckComment,
          digest: verifyRes.digest,
          fallbackStderr: verifyRes.stderr || verifyRes.error || '',
          developerNote,
          stageLabel: 'Dev Self-Check',
          maxAttempts: FACTORY_MAX_DEV_SELF_FIX_RETRIES,
          attempt: attempt + 1,
          rlmEnabled,
          failingTestSpecText: pairedTestFile?.content,
          signal,
        });
        if (fixRes.lesson) lessons.push(fixRes.lesson);
        if (fixRes.mutated) {
          const refreshed = await this.persistence.listFiles(project.id);
          const updatedTarget = refreshed.find((f) => f.path === fixTarget.path);
          if (updatedTarget) {
            mutatedFilesThisAttempt = [{ path: updatedTarget.path, content: updatedTarget.content }];
          }
        }
      }
      const evidenceRes = evidenceLedger.recordTurn({
        filesWritten: mutatedFilesThisAttempt,
        astValidCount,
      });
      if (evidenceRes.shouldPause) {
        return {
          passed: false,
          status: verifyRes.status,
          attempts: attempt,
          pauseReason: `Zero-progress stall detected on ${targetFile.path} after ${evidenceRes.consecutiveZeroProgressTurns} consecutive turns without real progress.`,
          lastResult: verifyRes,
          lessons,
        };
      }
      await this.llm.flushConversation(signal);
    }

    return { passed: false, attempts: FACTORY_MAX_DEV_SELF_FIX_RETRIES, lastResult, lessons: [] };
  }

  private async runDeveloperFixTurn(params: {
    readonly project: FactoryProject;
    readonly blueprint: FactoryBlueprintDag;
    readonly targetFile: FactoryFileRecord;
    readonly allFiles: readonly FactoryFileRecord[];
    readonly failureComment: string;
    readonly digest?: FactoryVerificationResult['digest'];
    readonly fallbackStderr: string;
    readonly developerNote?: string;
    readonly stageLabel?: string;
    readonly maxAttempts?: number;
    readonly attempt: number;
    readonly rlmEnabled: boolean;
    readonly failingTestSpecText?: string;
    readonly fixMode?: 'patch' | 'rewrite';
    readonly signal: AbortSignal;
  }): Promise<{ readonly mutated: boolean; readonly lesson?: string }> {
    const {
      project,
      blueprint,
      targetFile,
      allFiles,
      failureComment,
      digest,
      fallbackStderr,
      developerNote,
      stageLabel,
      maxAttempts,
      attempt,
      rlmEnabled,
      failingTestSpecText,
      fixMode,
      signal,
    } = params;

    const targetNode = blueprint.files.find((f) => f.path === targetFile.path);
    const [capText, episodicNotes, depSignaturesText] = await Promise.all([
      this.hydrateCapabilityText({
        query: `fix error ${targetFile.path} ${failureComment.slice(0, 200)}`,
        phase: 'verification',
        role: 'engineer',
        language: targetFile.language,
        computeMode: project.computeMode,
      }),
      this.fetchTopEpisodicNotes(project.id, `${targetFile.path} ${failureComment.slice(0, 120)}`, 3),
      targetNode && targetNode.dependencies.length > 0
        ? this.collectDependencyAstSignatures(project.id, targetNode)
        : Promise.resolve(''),
    ]);

    const repeatTracker = new RepeatCallTracker();
    let activeTargetFile = targetFile;
    const mutableFiles = [...allFiles];
    const updateMutableFile = (updated: FactoryFileRecord) => {
      const idx = mutableFiles.findIndex((f) => f.path === updated.path);
      if (idx >= 0) mutableFiles[idx] = updated;
      else mutableFiles.push(updated);
      if (updated.path === activeTargetFile.path) {
        activeTargetFile = updated;
      }
    };
    const quickContentHash = (text: string): number => {
      let h = 2166136261;
      for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return h >>> 0;
    };
    let rlmDepth = 0;
    let skillLoads = 0;
    let rlmSliceText: string | undefined;
    let nudgeMessage: string | undefined;
    const MAX_INNER_FIX_STEPS = 4;

    for (let step = 0; step < MAX_INNER_FIX_STEPS; step++) {
      // Re-evaluate each step so if step 0 triggers `constrainedUnsupported`,
      // subsequent retries immediately switch to explicit JSON action SOP instructions.
      const useConstrained =
        typeof this.liteRt?.supportsConstrainedTools === 'function' &&
        this.liteRt.supportsConstrainedTools();
      const fixTools = getFixToolsForMode(fixMode ?? 'patch', {
        allowRlm: rlmEnabled && rlmDepth === 0,
        allowLoadSkill: skillLoads < 1,
      });
      const fixItems = buildDeveloperQaFixPackItems({
        blueprint,
        targetFile: activeTargetFile,
        existingFilePaths: mutableFiles.map((f) => f.path),
        dependencySignaturesText: depSignaturesText,
        failingTestSpecText,
        qaComment: failureComment,
        digest,
        fallbackStderr,
        capabilitiesText: capText,
        episodicText: formatEpisodicNotesForPrompt(episodicNotes),
        allowRlm: rlmEnabled && rlmDepth === 0,
        rlmSliceText,
        nudgeMessage,
        developerNote,
        stageLabel,
        maxAttempts,
        attempt,
        constrainedMode: useConstrained,
      });

      const fixRaw = await this.runPackedTurn({
        project,
        phase: stageLabel === 'Dev Self-Check' ? 'coding' : 'verification',
        role: 'engineer',
        items: fixItems,
        rlmDepth,
        tools: fixTools,
        signal,
      });

      const parsedAction = parseQaActionResponse(fixRaw);
      let action = parsedAction.ok ? parsedAction.value : null;

      // Safe fenced-code fallback when JSON parsing fails on a single complete code block.
      // NEVER write a raw JSON tool-call envelope into a non-JSON source file.
      if (!action) {
        const fenced = parseCodingResponse(fixRaw, false, false);
        const isJsonTarget = activeTargetFile.path.toLowerCase().endsWith('.json');
        if (
          fenced.ok &&
          fenced.value.kind === 'code' &&
          fenced.value.content.trim().length > 0 &&
          (isJsonTarget || !looksLikeToolEnvelope(fenced.value.content))
        ) {
          action = {
            action: 'write_file',
            path: activeTargetFile.path,
            language: activeTargetFile.language,
            content: fenced.value.content,
          };
        } else {
          const envelopeHint =
            fenced.ok && fenced.value.kind === 'code' && looksLikeToolEnvelope(fenced.value.content)
              ? ' Do not output raw JSON envelopes with "context" or unescaped quotes.'
              : '';
          nudgeMessage = `Previous fix response was invalid (${parsedAction.ok ? 'unknown error' : parsedAction.error}).${envelopeHint} Return a single valid JSON object with only action/path/search/replace/bugLesson.`;
          continue;
        }
      }

      const repeatPayload =
        action.action === 'write_file'
          ? { path: action.path, len: action.content.length, hash: quickContentHash(action.content) }
          : action.action === 'patch_file'
            ? {
                path: action.path,
                search: normalizePatchText(action.search),
                replace: normalizePatchText(action.replace),
              }
            : action;
      const repeatDecision = repeatTracker.record(action.action, repeatPayload);
      if (repeatDecision.action === 'abort') {
        this.emitEvent(
          'guardrail_nudge',
          project.id,
          stageLabel === 'Dev Self-Check' ? 'coding' : 'verification',
          'engineer',
          repeatDecision.message ?? 'Repeat call loop detected in fix turn.',
          targetFile.path,
        );
        return { mutated: false };
      }
      if (repeatDecision.action === 'nudge' && step < MAX_INNER_FIX_STEPS - 1) {
        nudgeMessage = repeatDecision.message ?? 'Repeated tool call detected. Try a different fix.';
        continue;
      }

      if (action.action === 'load_skill') {
        if (skillLoads >= 1) {
          nudgeMessage = 'You already loaded skills in this turn. Apply a patch_file or write_file fix now.';
          continue;
        }
        skillLoads++;
        const loaded = await this.harness
          .loadAgentSkills('engineer', action.skillIds)
          .catch(() => null);
        if (loaded && loaded.loadedNodes.length > 0) {
          rlmSliceText = [rlmSliceText, formatProgressiveCapabilitiesForPrompt([], loaded)]
            .filter(Boolean)
            .join('\n\n');
        }
        continue;
      }

      if (action.action === 'inspect_ast') {
        if (rlmDepth > 0) {
          nudgeMessage = 'You already inspected AST in this turn. Apply a patch_file or write_file fix now.';
          continue;
        }
        const rlmRes = await this.harness.executeRlmQuery({
          current_depth: 0,
          project_id: project.id,
          query: action.query,
        });
        rlmDepth = Math.min(1, rlmRes.nextDepth);
        rlmSliceText = rlmRes.allowed
          ? rlmRes.content
          : `(RLM query denied: ${rlmRes.reason ?? 'policy'})`;
        continue;
      }

      if (action.action === 'patch_file') {
        const cleanSearch = stripLineNumberPrefixes(action.search);
        const cleanReplace = stripLineNumberPrefixes(action.replace);
        if (cleanSearch.trim() === cleanReplace.trim()) {
          nudgeMessage = `patch_file was a no-op (search and replace are identical). Provide an actual code change for "${activeTargetFile.path}" without "N|" prefixes.`;
          if (step < MAX_INNER_FIX_STEPS - 1) continue;
          return { mutated: false };
        }
        const fileToPatch = mutableFiles.find((f) => f.path === action.path);
        if (!fileToPatch) {
          nudgeMessage = `File "${action.path}" does not exist in the workspace. Only edit existing project files (prefer "${activeTargetFile.path}").`;
          if (step < MAX_INNER_FIX_STEPS - 1) continue;
          return { mutated: false };
        }
        const patchRes = this.fuzzyReplace.replace(
          fileToPatch.content,
          cleanSearch,
          cleanReplace,
        );
        if (patchRes.ok) {
          const updated = await this.saveFactoryFile(
            project.id,
            fileToPatch.path,
            fileToPatch.language,
            patchRes.content,
            'pending',
            false,
          );
          const astRes = await this.harness.indexFileAst(project.id, updated);
          const astOk = !astRes.syntaxErrorFiles.includes(updated.path);
          const finalized = await this.saveFactoryFile(
            project.id,
            updated.path,
            updated.language,
            updated.content,
            astOk ? 'valid' : 'syntax_error',
            false,
          );
          updateMutableFile(finalized);
          if (!astOk && step < MAX_INNER_FIX_STEPS - 1) {
            const errs = (astRes.syntaxErrors ?? [])
              .filter((e) => e.filePath === updated.path)
              .slice(0, 3)
              .map((e) => `Line ${e.line}:${e.column} ${e.message}${e.snippet ? ` (${e.snippet})` : ''}`)
              .join(' | ');
            nudgeMessage = `Your patch introduced an AST syntax error in ${updated.path}${errs ? `: ${errs}` : '.'} Fix the syntax error right now.`;
            continue;
          }
          this.emitEvent(
            'file_patched',
            project.id,
            stageLabel === 'Dev Self-Check' ? 'coding' : 'verification',
            'engineer',
            `Developer patched ${updated.path} via ${patchRes.stage}`,
            updated.path,
            { stage: patchRes.stage },
          );
          return { mutated: astOk, lesson: action.bugLesson };
        }
        nudgeMessage = `patch_file failed (${patchRes.reason}). Use write_file or provide a unique search block.`;
        if (step < MAX_INNER_FIX_STEPS - 1) continue;
        return { mutated: false };
      }

      if (action.action === 'write_file') {
        const isJsonTarget = action.path.toLowerCase().endsWith('.json');
        if (!isJsonTarget && looksLikeToolEnvelope(action.content)) {
          nudgeMessage = `Rejected write_file for "${action.path}": content looks like a JSON tool-call envelope, not source code.`;
          if (step < MAX_INNER_FIX_STEPS - 1) continue;
          return { mutated: false };
        }
        const allowedWritePaths = new Set<string>([
          ...mutableFiles.map((f) => f.path),
          ...blueprint.files.map((f) => f.path),
          activeTargetFile.path,
        ]);
        if (!allowedWritePaths.has(action.path)) {
          nudgeMessage = `Cannot create unrecognized file "${action.path}". Fix "${activeTargetFile.path}" or an existing project file instead.`;
          if (step < MAX_INNER_FIX_STEPS - 1) continue;
          return { mutated: false };
        }
        const existing = mutableFiles.find((f) => f.path === action.path);
        if (existing && existing.content.trim() === action.content.trim()) {
          nudgeMessage = `write_file for "${action.path}" was a no-op (identical to current source). Make an actual code change that fixes the error.`;
          if (step < MAX_INNER_FIX_STEPS - 1) continue;
          return { mutated: false };
        }
        const lang = action.language ?? existing?.language ?? inferLanguageFromPath(action.path);
        const updated = await this.saveFactoryFile(
          project.id,
          action.path,
          lang,
          action.content,
          'pending',
          false,
        );
        const astRes = await this.harness.indexFileAst(project.id, updated);
        const astOk = !astRes.syntaxErrorFiles.includes(updated.path);
        const finalized = await this.saveFactoryFile(
          project.id,
          updated.path,
          updated.language,
          updated.content,
          astOk ? 'valid' : 'syntax_error',
          false,
        );
        updateMutableFile(finalized);
        if (!astOk && step < MAX_INNER_FIX_STEPS - 1) {
          const errs = (astRes.syntaxErrors ?? [])
            .filter((e) => e.filePath === updated.path)
            .slice(0, 3)
            .map((e) => `Line ${e.line}:${e.column} ${e.message}${e.snippet ? ` (${e.snippet})` : ''}`)
            .join(' | ');
          nudgeMessage = `Your write_file introduced an AST syntax error in ${updated.path}${errs ? `: ${errs}` : '.'} Fix the syntax error right now.`;
          continue;
        }
        this.emitEvent(
          'file_written',
          project.id,
          stageLabel === 'Dev Self-Check' ? 'coding' : 'verification',
          'engineer',
          `Developer rewrote ${updated.path} to resolve failure`,
          updated.path,
        );
        return { mutated: astOk, lesson: action.bugLesson };
      }
    }

    return { mutated: false };
  }

  // ============================================================================
  // Phase 2.8 (Legacy): QA-in-the-Loop TDD Test Specification Authoring
  // ============================================================================
  private async runTddSpecsPhase(
    project: FactoryProject,
    initialState: FactoryOrchestratorCheckpointState,
    signal: AbortSignal,
  ): Promise<FactoryOrchestratorCheckpointState> {
    const blueprint = initialState.blueprint!;
    let state = { ...initialState };
    const startIndex = Math.max(0, state.nextTestIndex ?? 0);

    // Collect TDD spec targets: explicit blueprint test files + derived colocated specs for core source modules
    const explicitTestPaths = new Set(
      blueprint.files.filter((f) => isTestFilePath(f.path)).map((f) => f.path),
    );
    const tddTargets: { readonly testPath: string; readonly sourceNode: FactoryBlueprintFileNode }[] = [];

    for (const node of blueprint.files) {
      if (isTestFilePath(node.path)) {
        const linkedSource =
          blueprint.files.find(
            (candidate) =>
              !isTestFilePath(candidate.path) &&
              (node.dependencies.includes(candidate.path) ||
                deriveTestPathForSourceFile(candidate.path) === node.path),
          ) ?? node;
        tddTargets.push({ testPath: node.path, sourceNode: linkedSource });
      } else {
        const derivedTestPath = deriveTestPathForSourceFile(node.path);
        if (derivedTestPath && !explicitTestPaths.has(derivedTestPath) && tddTargets.length < 4) {
          tddTargets.push({ testPath: derivedTestPath, sourceNode: node });
        }
      }
    }

    const writtenSpecs: FactoryMessageFileArtifact[] = [];

    for (let i = startIndex; i < tddTargets.length; i++) {
      if (signal.aborted) {
        throw new DOMException('Aborted during TDD specs phase.', 'AbortError');
      }

      const { testPath, sourceNode } = tddTargets[i];
      this.currentFilePath.set(testPath);

      const linkedTask = this.tasks().find((t) => t.linkedFilePaths.includes(testPath));
      if (linkedTask) {
        await this.moveTaskStatus(
          project.id,
          linkedTask.id,
          'in_progress',
          'qa_engineer',
          `Authoring TDD spec ${testPath}`,
        );
      }

      const testLang = inferLanguageFromPath(testPath);
      const [capText, episodicNotes] = await Promise.all([
        this.hydrateCapabilityText({
          query: `tdd vitest rtl test spec ${sourceNode.path} ${sourceNode.purpose}`,
          phase: 'tdd_specs',
          role: 'qa_engineer',
          language: testLang,
          computeMode: project.computeMode,
        }),
        this.fetchTopEpisodicNotes(project.id, `${sourceNode.path} ${sourceNode.purpose}`, 3),
      ]);

      const items = buildTddSpecPackItems({
        project,
        prd: state.prd,
        blueprint,
        targetSourceFile: sourceNode,
        targetTestPath: testPath,
        capabilitiesText: capText,
        episodicText: formatEpisodicNotesForPrompt(episodicNotes),
      });

      const raw = await this.runPackedTurn({
        project,
        phase: 'tdd_specs',
        role: 'qa_engineer',
        items,
        rlmDepth: 0,
        signal,
      });

      const parsed = parseCodingResponse(raw, false, false);
      if (parsed.ok && parsed.value.kind === 'code') {
        let normalizedTestContent = normalizeTestRelativeImports(
          parsed.value.content,
          testPath,
          blueprint.files.map((f) => f.path),
        );
        let testRecord = await this.saveFactoryFile(
          project.id,
          testPath,
          testLang,
          normalizedTestContent,
          'pending',
          false,
        );
        let astRes = await this.harness.indexFileAst(project.id, testRecord);
        let hasSyntaxError = astRes.syntaxErrorFiles.includes(testPath);
        let semanticIssues = findInvalidTypeRuntimeAssertions(normalizedTestContent);

        if (hasSyntaxError || semanticIssues.length > 0) {
          const fileSyntaxErrors = [
            ...(astRes.syntaxErrors ?? []).filter((e) => e.filePath === testPath),
            ...semanticIssues.map((msg) => ({
              filePath: testPath,
              line: 1,
              column: 1,
              kind: 'ERROR' as const,
              message: msg,
              snippet: msg,
            })),
          ];
          const repairRaw = await this.runPackedTurn({
            project,
            phase: 'tdd_specs',
            role: 'qa_engineer',
            items: buildSyntaxRepairPackItems({
              targetFile: {
                path: testPath,
                language: testLang,
                purpose: `TDD test spec for ${sourceNode.path}`,
                dependencies: [sourceNode.path],
              },
              brokenContent: normalizedTestContent,
              syntaxErrors: fileSyntaxErrors,
            }),
            rlmDepth: 0,
            signal,
          });
          const repairedParsed = parseCodingResponse(repairRaw, false, false);
          if (repairedParsed.ok && repairedParsed.value.kind === 'code') {
            normalizedTestContent = normalizeTestRelativeImports(
              repairedParsed.value.content,
              testPath,
              blueprint.files.map((f) => f.path),
            );
            testRecord = await this.saveFactoryFile(
              project.id,
              testPath,
              testLang,
              normalizedTestContent,
              'pending',
              false,
            );
            astRes = await this.harness.indexFileAst(project.id, testRecord);
            hasSyntaxError = astRes.syntaxErrorFiles.includes(testPath);
            semanticIssues = findInvalidTypeRuntimeAssertions(normalizedTestContent);
          }
        }

        if (hasSyntaxError || semanticIssues.length > 0) {
          if (typeof this.persistence.deleteFile === 'function') {
            await this.persistence.deleteFile(project.id, testPath).catch(() => undefined);
          }
          this.emitEvent(
            'guardrail_nudge',
            project.id,
            'tdd_specs',
            'qa_engineer',
            `Discarded malformed QA TDD spec ${testPath} (${hasSyntaxError ? 'AST syntax_error' : semanticIssues[0]} after repair).`,
            testPath,
            {
              index: i,
              total: tddTargets.length,
              astStatus: hasSyntaxError ? 'syntax_error' : 'semantic_error',
              discarded: true,
            },
          );
          continue;
        }

        testRecord = await this.saveFactoryFile(
          project.id,
          testPath,
          testLang,
          normalizedTestContent,
          'valid',
          false,
        );

        writtenSpecs.push({
          path: testPath,
          language: testLang,
          astStatus: testRecord.astStatus,
          verified: false,
          action: 'created',
        });

        this.emitEvent(
          'file_written',
          project.id,
          'tdd_specs',
          'qa_engineer',
          `QA authored failing TDD spec ${testPath} (${testRecord.astStatus})`,
          testPath,
          { index: i, total: tddTargets.length, astStatus: testRecord.astStatus },
        );

        if (linkedTask) {
          await this.moveTaskStatus(
            project.id,
            linkedTask.id,
            'done',
            'qa_engineer',
            `TDD spec ready (${testRecord.astStatus})`,
          );
        }
      }

      state = { ...state, nextTestIndex: i + 1 };
      await this.saveCheckpoint(project.id, 'tdd_specs', testPath, state);
      await this.llm.flushConversation(signal);
    }

    if (writtenSpecs.length > 0) {
      await this.appendAgentMessage({
        projectId: project.id,
        sender: 'qa_engineer',
        intent: 'tdd_specs',
        content: `Authored **${writtenSpecs.length} failing Vitest/RTL TDD spec(s)** from the SOLID blueprint. Handing off to Engineer for Red → Green → Refactor implementation.`,
        meta: {
          fileArtifacts: writtenSpecs,
          requirementFolder: state.requirementFolder,
          traceId: this.activePhaseTrace?.id,
          modelId: project.modelId,
        },
      });
    }

    this.currentFilePath.set(null);
    return { ...state, tddSpecsGenerated: true };
  }

  // ============================================================================
  // Phase 3: Isolated Per-File Coding (SOLID + TDD Green-Refactor + Optional Depth-1 RLM)
  // ============================================================================
  private async runCodingPhase(
    project: FactoryProject,
    initialState: FactoryOrchestratorCheckpointState,
    signal: AbortSignal,
    enablePrefixCache: boolean,
    rlmEnabled = true,
    tddEnabled = true,
  ): Promise<FactoryOrchestratorCheckpointState> {
    const blueprint = initialState.blueprint!;
    let state = { ...initialState };
    const startIndex = Math.max(0, state.nextFileIndex);
    const prefixCacheKey = enablePrefixCache ? `factory:${project.id}:coding` : undefined;

    for (let i = startIndex; i < blueprint.files.length; i++) {
      if (signal.aborted) {
        throw new DOMException('Aborted during coding phase.', 'AbortError');
      }

      const targetFile = blueprint.files[i];
      this.currentFilePath.set(targetFile.path);

      // Skip test files already authored by QA in Phase 2.8 (tdd_specs)
      const existingFiles = await this.persistence.listFiles(project.id);
      if (tddEnabled && isTestFilePath(targetFile.path)) {
        const existingSpec = existingFiles.find((f) => f.path === targetFile.path);
        if (existingSpec && existingSpec.content.trim().length > 0) {
          state = { ...state, nextFileIndex: i + 1 };
          await this.saveCheckpoint(project.id, 'coding', targetFile.path, state);
          continue;
        }
      }

      // Locate paired QA TDD test spec for this target source module (if any)
      const derivedTestPath = deriveTestPathForSourceFile(targetFile.path);
      const pairedTestFile = tddEnabled
        ? existingFiles.find(
            (f) =>
              isTestFilePath(f.path) &&
              (f.path === derivedTestPath ||
                (derivedTestPath !== null && f.path.endsWith(derivedTestPath))),
          )
        : undefined;

      const linkedTask = this.tasks().find((t) => t.linkedFilePaths.includes(targetFile.path));
      if (linkedTask) {
        await this.moveTaskStatus(
          project.id,
          linkedTask.id,
          'in_progress',
          'engineer',
          pairedTestFile
            ? `Implementing ${targetFile.path} against TDD spec ${pairedTestFile.path}`
            : `Writing ${targetFile.path}`,
        );
      }

      const [capText, episodicNotes, depSignaturesText] = await Promise.all([
        this.hydrateCapabilityText({
          query: `implement solid tdd ${targetFile.path} ${targetFile.language} ${targetFile.purpose}`,
          phase: 'coding',
          role: 'engineer',
          language: targetFile.language,
          computeMode: project.computeMode,
        }),
        this.fetchTopEpisodicNotes(project.id, `${targetFile.path} ${targetFile.purpose}`, 3),
        this.collectDependencyAstSignatures(project.id, targetFile),
      ]);

      // Leaf files, 'quick' preset, or rlmEnabled=false (V3 arm) run strictly at depth = 0.
      const allowRlm =
        rlmEnabled && project.preset === 'standard' && targetFile.dependencies.length > 0;
      let rlmDepth = 0;
      let rlmSliceText: string | undefined;

      // Exchange 1 (either direct code or optional depth-1 inspect_ast)
      const firstItems = buildCodingPackItems({
        project,
        blueprint,
        targetFile,
        capabilitiesText: capText,
        episodicText: formatEpisodicNotesForPrompt(episodicNotes),
        dependencySignaturesText: depSignaturesText,
        allowRlm,
        failingTestSpecText: pairedTestFile?.content,
      });

      const firstRaw = await this.runPackedTurn({
        project,
        phase: 'coding',
        role: 'engineer',
        items: firstItems,
        rlmDepth: 0,
        prefixCacheKey,
        signal,
      });

      let activeCapText = capText;
      let skillLoadHops = 0;
      const loadedSkillIds = new Set<string>();
      const accumulatedLoaded: FactoryCapabilityHydratedNode[] = [];

      let parsedCoding = parseCodingResponse(firstRaw, allowRlm, true);

      // Optional bounded progressive-disclosure load_skill hops (max FACTORY_MAX_SKILL_LOAD_HOPS)
      while (
        parsedCoding.ok &&
        parsedCoding.value.kind === 'load_skill' &&
        skillLoadHops < FACTORY_MAX_SKILL_LOAD_HOPS
      ) {
        skillLoadHops++;
        const requestedIds = parsedCoding.value.skillIds.filter((id) => !loadedSkillIds.has(id));
        if (requestedIds.length > 0) {
          const loaded = await this.harness
            .loadAgentSkills('engineer', requestedIds)
            .catch(() => null);
          if (loaded) {
            for (const n of loaded.loadedNodes) {
              if (!loadedSkillIds.has(n.id)) {
                loadedSkillIds.add(n.id);
                accumulatedLoaded.push(n);
              }
            }
            const combined: FactoryLoadedSkillResult = {
              loadedNodes: accumulatedLoaded,
              unlockedChildren: loaded.unlockedChildren,
              totalTokens: accumulatedLoaded.reduce((sum, n) => sum + n.tokenCost, 0),
            };
            activeCapText = [
              capText,
              formatProgressiveCapabilitiesForPrompt([], combined),
            ]
              .filter(Boolean)
              .join('\n\n');
          }
        }

        const hopItems = buildCodingPackItems({
          project,
          blueprint,
          targetFile,
          capabilitiesText: activeCapText,
          episodicText: formatEpisodicNotesForPrompt(episodicNotes),
          dependencySignaturesText: depSignaturesText,
          allowRlm,
          rlmSliceText,
        });
        const hopRaw = await this.runPackedTurn({
          project,
          phase: 'coding',
          role: 'engineer',
          items: hopItems,
          rlmDepth,
          prefixCacheKey,
          signal,
        });
        parsedCoding = parseCodingResponse(
          hopRaw,
          allowRlm,
          skillLoadHops < FACTORY_MAX_SKILL_LOAD_HOPS,
        );
      }

      // Optional Depth-1 RLM Inspection or Mem0 search_memory -> Exchange 2 (final code)
      if (parsedCoding.ok && parsedCoding.value.kind === 'search_memory') {
        const memQuery = parsedCoding.value.query;
        const queryEmbedding = await this.tryEmbed(memQuery);
        const memResult =
          typeof this.harness.searchProjectMemory === 'function'
            ? await this.harness.searchProjectMemory({
                projectId: project.id,
                query: memQuery,
                queryEmbedding,
                limit: 6,
              })
            : { facts: [], relations: [], formatted: '', totalHits: 0 };
        rlmDepth = 1;
        rlmSliceText = memResult.formatted || `(No project memory hits for "${memQuery}")`;
        this.emitEvent(
          'rlm_inspected',
          project.id,
          'coding',
          'engineer',
          `Depth-1 memory search for "${memQuery}" (${memResult.totalHits} hits)`,
          targetFile.path,
          { kind: 'search_memory', query: memQuery, hits: memResult.totalHits, rlmDepth },
        );

        const secondItems = buildCodingPackItems({
          project,
          blueprint,
          targetFile,
          capabilitiesText: activeCapText,
          episodicText: formatEpisodicNotesForPrompt(episodicNotes),
          dependencySignaturesText: depSignaturesText,
          allowRlm: false,
          rlmSliceText,
        });
        const secondRaw = await this.runPackedTurn({
          project,
          phase: 'coding',
          role: 'engineer',
          items: secondItems,
          rlmDepth: 1,
          prefixCacheKey,
          signal,
        });
        parsedCoding = parseCodingResponse(secondRaw, false, false);
      } else if (parsedCoding.ok && parsedCoding.value.kind === 'inspect_ast') {
        const rlmResult = await this.harness.executeRlmQuery({
          current_depth: 0,
          project_id: project.id,
          query: parsedCoding.value.query,
        });
        rlmDepth = Math.min(1, rlmResult.nextDepth);
        rlmSliceText = rlmResult.allowed
          ? rlmResult.content
          : `(RLM query denied: ${rlmResult.reason ?? 'policy'})`;
        this.emitEvent(
          'rlm_inspected',
          project.id,
          'coding',
          'engineer',
          `RLM depth-${rlmDepth} inspection for ${targetFile.path}`,
          targetFile.path,
          { allowed: rlmResult.allowed, tokens: rlmResult.tokens, rlmDepth },
        );

        const secondItems = buildCodingPackItems({
          project,
          blueprint,
          targetFile,
          capabilitiesText: activeCapText,
          episodicText: formatEpisodicNotesForPrompt(episodicNotes),
          dependencySignaturesText: depSignaturesText,
          allowRlm: false, // Hard depth <= 1 cap
          rlmSliceText,
        });

        const secondRaw = await this.runPackedTurn({
          project,
          phase: 'coding',
          role: 'engineer',
          items: secondItems,
          rlmDepth,
          prefixCacheKey,
          signal,
        });
        parsedCoding = parseCodingResponse(secondRaw, false, false);
      }

      if (!parsedCoding.ok || parsedCoding.value.kind !== 'code') {
        // 1 format-repair retry
        const repairItems: FactoryPackItem[] = [
          ...buildCodingPackItems({
            project,
            blueprint,
            targetFile,
            capabilitiesText: capText,
            episodicText: formatEpisodicNotesForPrompt(episodicNotes),
            dependencySignaturesText: depSignaturesText,
            allowRlm: false,
            rlmSliceText,
          }),
          {
            id: 'work:coding_format_repair',
            bucket: 'working',
            required: true,
            priority: 100,
            content: `FORMAT REPAIR: Return ONLY the complete source code for ${targetFile.path} inside a single fenced code block.`,
          },
        ];
        const repairedRaw = await this.runPackedTurn({
          project,
          phase: 'coding',
          role: 'engineer',
          items: repairItems,
          rlmDepth,
          prefixCacheKey,
          signal,
        });
        parsedCoding = parseCodingResponse(repairedRaw, false);
      }

      if (!parsedCoding.ok || parsedCoding.value.kind !== 'code') {
        throw new Error(
          `Phase 3 (Coding) failed to produce valid code for "${targetFile.path}".`,
        );
      }

      let codeContent = parsedCoding.value.content;
      let fileRecord = await this.saveFactoryFile(
        project.id,
        targetFile.path,
        targetFile.language,
        codeContent,
        'pending',
        false,
      );

      // Deterministic web-tree-sitter AST indexing + max 1 immediate syntax repair
      let astResult = await this.harness.indexFileAst(project.id, fileRecord);
      let hasSyntaxError = astResult.syntaxErrorFiles.includes(targetFile.path);

      if (hasSyntaxError) {
        const repairRaw = await this.runPackedTurn({
          project,
          phase: 'coding',
          role: 'engineer',
          items: buildSyntaxRepairPackItems({
            targetFile,
            brokenContent: codeContent,
          }),
          rlmDepth,
          prefixCacheKey,
          signal,
        });
        const repairedParsed = parseCodingResponse(repairRaw, false);
        if (repairedParsed.ok && repairedParsed.value.kind === 'code') {
          codeContent = repairedParsed.value.content;
          fileRecord = await this.saveFactoryFile(
            project.id,
            targetFile.path,
            targetFile.language,
            codeContent,
            'pending',
            false,
          );
          astResult = await this.harness.indexFileAst(project.id, fileRecord);
          hasSyntaxError = astResult.syntaxErrorFiles.includes(targetFile.path);
        }
      }

      fileRecord = await this.saveFactoryFile(
        project.id,
        targetFile.path,
        targetFile.language,
        codeContent,
        hasSyntaxError ? 'syntax_error' : 'valid',
        false,
      );

      // Bounded TDD Red -> Green -> Refactor verification loop against QA spec (max 3 retries)
      let tddPassed = true;
      if (tddEnabled && pairedTestFile && !hasSyntaxError) {
        for (let tddAttempt = 1; tddAttempt <= FACTORY_MAX_TDD_DEV_RETRIES; tddAttempt++) {
          if (signal.aborted) {
            throw new DOMException('Aborted during TDD retry loop.', 'AbortError');
          }
          const currentFiles = await this.persistence.listFiles(project.id);
          const tddVerify = await this.computeRouter.verifyProject({
            projectId: project.id,
            files: currentFiles,
            command: `npx vitest run ${pairedTestFile.path}`,
            computeMode: project.computeMode,
            signal,
          });
          if (tddVerify.verified || tddVerify.exitCode === 0) {
            tddPassed = true;
            break;
          }
          tddPassed = false;
          if (tddAttempt === FACTORY_MAX_TDD_DEV_RETRIES) {
            await this.harness
              .upsertEpisodicNote({
                projectId: project.id,
                kind: 'bug_lesson',
                summary: `TDD spec ${pairedTestFile.path} still failing for ${targetFile.path} after ${FACTORY_MAX_TDD_DEV_RETRIES} Dev-fix cycles; escalated to QA.`,
                importance: 8.5,
              })
              .catch(() => undefined);
            break;
          }

          const retryRaw = await this.runPackedTurn({
            project,
            phase: 'coding',
            role: 'engineer',
            items: buildCodingTddRetryPackItems({
              targetFile,
              currentContent: codeContent,
              testPath: pairedTestFile.path,
              testContent: pairedTestFile.content,
              testFailureOutput: tddVerify.digest?.digest || tddVerify.stderr || tddVerify.stdout,
              attempt: tddAttempt,
            }),
            rlmDepth: 0,
            prefixCacheKey,
            signal,
          });
          const retryParsed = parseCodingResponse(retryRaw, false, false);
          if (retryParsed.ok && retryParsed.value.kind === 'code') {
            codeContent = retryParsed.value.content;
            fileRecord = await this.saveFactoryFile(
              project.id,
              targetFile.path,
              targetFile.language,
              codeContent,
              'pending',
              false,
            );
            astResult = await this.harness.indexFileAst(project.id, fileRecord);
            hasSyntaxError = astResult.syntaxErrorFiles.includes(targetFile.path);
            fileRecord = await this.saveFactoryFile(
              project.id,
              targetFile.path,
              targetFile.language,
              codeContent,
              hasSyntaxError ? 'syntax_error' : 'valid',
              false,
            );
          }
        }
      }

      this.emitEvent(
        'file_written',
        project.id,
        'coding',
        'engineer',
        linkedTask
          ? `[${linkedTask.displayKey}] Wrote ${targetFile.path} (${fileRecord.astStatus}${pairedTestFile ? (tddPassed ? ', TDD green' : ', TDD escalated to QA') : ''})`
          : `Wrote ${targetFile.path} (${fileRecord.astStatus})`,
        targetFile.path,
        { index: i, total: blueprint.files.length, astStatus: fileRecord.astStatus, tddPassed },
      );

      if (linkedTask) {
        await this.moveTaskStatus(
          project.id,
          linkedTask.id,
          'in_review',
          'engineer',
          pairedTestFile
            ? tddPassed
              ? `AST ${fileRecord.astStatus} · TDD green — awaiting QA`
              : `AST ${fileRecord.astStatus} · TDD still red after ${FACTORY_MAX_TDD_DEV_RETRIES} retries — escalated to QA`
            : `AST ${fileRecord.astStatus} — awaiting QA`,
        );
      }

      // Persist durable per-file checkpoint so crash/reload resumes at exact file i + 1
      state = { ...state, nextFileIndex: i + 1 };
      await this.saveCheckpoint(project.id, 'coding', targetFile.path, state);

      // Strict KV flush between sibling file turns unless prefix caching is explicitly enabled
      if (!enablePrefixCache) {
        await this.llm.flushConversation(signal);
      }
    }

    if (enablePrefixCache) {
      await this.llm.flushConversation(signal);
    }

    this.currentFilePath.set(null);
    return state;
  }

  // ============================================================================
  // Phase 4: Mechanical Verification & Bounded QA Loop (max 3 retries)
  // ============================================================================
  private async runVerificationPhase(
    project: FactoryProject,
    initialState: FactoryOrchestratorCheckpointState,
    signal: AbortSignal,
  ): Promise<{
    readonly state: FactoryOrchestratorCheckpointState;
    readonly paused: boolean;
    readonly pauseReason?: string;
  }> {
    const blueprint = initialState.blueprint!;
    let state = { ...initialState };
    const repeatTracker = new RepeatCallTracker();
    const evidenceLedger = new EvidenceLedger(3);
    const pendingLessons: string[] = [];

    // Seed EvidenceLedger with initial file hashes so identical no-op writes count as zero progress
    const initialFiles = await this.persistence.listFiles(project.id);
    evidenceLedger.recordTurn({
      filesWritten: initialFiles.map((f) => ({ path: f.path, content: f.content })),
      astValidCount: initialFiles.filter((f) => f.astStatus === 'valid').length,
    });

    for (let attempt = state.qaAttempts; attempt <= FACTORY_MAX_QA_RETRIES; attempt++) {
      if (signal.aborted) {
        throw new DOMException('Aborted during verification phase.', 'AbortError');
      }

      const allFiles = await this.persistence.listFiles(project.id);
      const files = allFiles.filter((f) => !isBuddhiDocPath(f.path));
      this.setPhaseAndRole('verification', 'qa_engineer', project.id);
      this.emitEvent(
        'verification_started',
        project.id,
        'verification',
        'qa_engineer',
        `QA verifying build, tests & app runtime (attempt ${attempt + 1})...`,
      );

      let extraVerifyChecks: readonly string[] = [];
      try {
        const capRes = await this.harness.hydrateCapabilities({
          query: `nextjs verify ${blueprint.verificationCommand}`,
          context: {
            phase: 'verification',
            role: 'qa_engineer',
            language: 'typescript',
            compute_mode: 'webcontainer',
            flags: [],
          },
          tokenBudget: 1200,
        });
        extraVerifyChecks = extractVerifyChecksFromCapabilities(capRes.nodes);
      } catch {
        extraVerifyChecks = [];
      }

      const verifyRes = await this.computeRouter.verifyProject({
        projectId: project.id,
        files,
        command: blueprint.verificationCommand,
        computeMode: project.computeMode,
        extraVerifyChecks,
        signal,
        onChunk: (chunk) => this.appendConsoleChunk(chunk),
      });

      this.emitEvent(
        'verification_finished',
        project.id,
        'verification',
        'qa_engineer',
        `Verification ${verifyRes.status} (tier=${verifyRes.tier}, exitCode=${verifyRes.exitCode ?? 'n/a'})`,
        undefined,
        { tier: verifyRes.tier, status: verifyRes.status, exitCode: verifyRes.exitCode },
      );

      // Case 1: Verified (exitCode === 0)
      if (verifyRes.verified) {
        for (const file of files) {
          await this.saveFactoryFile(
            project.id,
            file.path,
            file.language,
            file.content,
            'valid',
            true,
          );
        }
        for (const t of this.tasks()) {
          if (t.status === 'in_review' || t.phase === 'verification') {
            await this.moveTaskStatus(
              project.id,
              t.id,
              'done',
              'qa_engineer',
              'Verified in Browser WebContainer',
              attempt + 1,
            );
          }
        }
        for (const lesson of pendingLessons) {
          await this.saveEpisodicNote(project.id, 'bug_lesson', lesson, 8.5);
        }
        const report = await this.persistQaReport(
          project.id,
          {
            tier: verifyRes.tier,
            status: verifyRes.status,
            verified: true,
            exitCode: verifyRes.exitCode,
            attempts: attempt + 1,
            stdout: verifyRes.stdout,
            stderr: verifyRes.stderr,
            digest: verifyRes.digest,
            runtimeCheck: verifyRes.runtimeCheck,
            fallbackReason: verifyRes.fallbackReason,
            updatedAt: Date.now(),
          },
          project.title,
          state.requirementFolder,
        );
        state = { ...state, qaAttempts: attempt + 1, qaReport: report };
        this.qaReport.set(report);
        await this.llm.flushConversation(signal);
        return { state, paused: false };
      }

      // Case 2: Tier 1 Offline AST-only (non-Python project, syntax valid, OpenSandbox unavailable)
      if (verifyRes.status === 'ast_only') {
        for (const file of files) {
          await this.saveFactoryFile(
            project.id,
            file.path,
            file.language,
            file.content,
            'valid',
            false,
          );
        }
        const report = await this.persistQaReport(project.id, {
          tier: verifyRes.tier,
          status: 'ast_only',
          verified: false,
          exitCode: null,
          attempts: attempt + 1,
          stdout: verifyRes.stdout,
          stderr: verifyRes.stderr,
          fallbackReason: verifyRes.fallbackReason,
          updatedAt: Date.now(),
        });
        state = { ...state, qaAttempts: attempt + 1, qaReport: report };
        this.qaReport.set(report);
        await this.llm.flushConversation(signal);
        return { state, paused: false };
      }

      // Case 3: Failed or error — check retry budget (max 3 QA -> Dev fix cycles)
      if (attempt >= FACTORY_MAX_QA_RETRIES) {
        const haltedReason = `Verification failed after ${FACTORY_MAX_QA_RETRIES} QA -> Developer fix cycles.`;
        const report = await this.persistQaReport(
          project.id,
          {
            tier: verifyRes.tier,
            status: verifyRes.status,
            verified: false,
            exitCode: verifyRes.exitCode,
            attempts: attempt,
            stdout: verifyRes.stdout,
            stderr: verifyRes.stderr,
            digest: verifyRes.digest,
            runtimeCheck: verifyRes.runtimeCheck,
            fallbackReason: verifyRes.fallbackReason,
            haltedReason,
            updatedAt: Date.now(),
          },
          project.title,
          state.requirementFolder,
        );
        state = { ...state, qaAttempts: attempt, qaReport: report, pauseReason: haltedReason };
        this.qaReport.set(report);
        const qaTask = this.tasks().find((t) => t.phase === 'verification');
        if (qaTask) {
          await this.moveTaskStatus(
            project.id,
            qaTask.id,
            'blocked',
            'qa_engineer',
            haltedReason,
            attempt,
          );
        }
        this.emitEvent('guardrail_pause', project.id, 'verification', 'qa_engineer', haltedReason);
        return { state, paused: true, pauseReason: haltedReason };
      }

      // Select failing target file (pointer -> syntax error -> runtime entry -> last app file)
      const pointerTarget = extractFilePointerCandidate(
        verifyRes.digest?.file_pointers ?? [],
        files,
      );
      const syntaxTarget =
        verifyRes.syntaxErrorFiles.length > 0
          ? (files.find((f) => f.path === verifyRes.syntaxErrorFiles[0]) ?? null)
          : null;
      const runtimeTarget =
        verifyRes.runtimeCheck && !verifyRes.runtimeCheck.ok && verifyRes.runtimeCheck.entryPath
          ? (files.find((f) => f.path === verifyRes.runtimeCheck!.entryPath) ?? null)
          : null;
      const targetFile = pointerTarget ?? syntaxTarget ?? runtimeTarget ?? files[files.length - 1];

      if (!targetFile) {
        const haltedReason = 'Verification failed and no project files exist to repair.';
        const report = await this.persistQaReport(
          project.id,
          {
            tier: verifyRes.tier,
            status: 'error',
            verified: false,
            exitCode: verifyRes.exitCode,
            attempts: attempt + 1,
            stdout: verifyRes.stdout,
            stderr: verifyRes.stderr,
            runtimeCheck: verifyRes.runtimeCheck,
            haltedReason,
            updatedAt: Date.now(),
          },
          project.title,
          state.requirementFolder,
        );
        state = { ...state, qaReport: report, pauseReason: haltedReason };
        this.qaReport.set(report);
        return { state, paused: true, pauseReason: haltedReason };
      }

      // QA is strictly verification-only: fail the task, post structured comment, and hand back to Developer
      const qaErrorSummary = [
        verifyRes.runtimeCheck && !verifyRes.runtimeCheck.ok
          ? `Runtime/Console errors: ${[...verifyRes.runtimeCheck.errors, ...verifyRes.runtimeCheck.consoleErrors].join(' | ')}`
          : '',
        verifyRes.digest?.digest || verifyRes.stderr || verifyRes.error || '',
      ]
        .filter((s) => s.trim().length > 0)
        .join('\n')
        .slice(0, 500);

      const qaComment = `QA Failed (cycle ${attempt + 1}/${FACTORY_MAX_QA_RETRIES}) on ${targetFile.path}: ${qaErrorSummary || 'Verification failed — inspect and fix root cause.'}`;

      this.currentFilePath.set(targetFile.path);
      const failingTask = this.tasks().find((t) => t.linkedFilePaths.includes(targetFile.path));
      if (failingTask) {
        await this.moveTaskStatus(
          project.id,
          failingTask.id,
          'in_progress',
          'engineer',
          qaComment.slice(0, 240),
          attempt + 1,
        );
      }
      this.emitEvent(
        'task_updated',
        project.id,
        'verification',
        'qa_engineer',
        qaComment.slice(0, 200),
        targetFile.path,
      );

      // Hand off to Developer (engineer) to apply the fix
      this.activeRole.set('engineer');
      this.emitEvent(
        'role_changed',
        project.id,
        'verification',
        'engineer',
        `Developer fixing QA failure in ${targetFile.path} (cycle ${attempt + 1}/${FACTORY_MAX_QA_RETRIES})`,
        targetFile.path,
      );

      const [capText, episodicNotes] = await Promise.all([
        this.hydrateCapabilityText({
          query: `fix error ${targetFile.path} ${qaErrorSummary.slice(0, 200)}`,
          phase: 'verification',
          role: 'engineer',
          language: targetFile.language,
          computeMode: project.computeMode,
        }),
        this.fetchTopEpisodicNotes(project.id, `${targetFile.path} ${qaErrorSummary.slice(0, 120)}`, 3),
      ]);

      let rlmDepth = 0;
      let rlmSliceText: string | undefined;
      let nudgeMessage: string | undefined;
      let mutatedFiles: { readonly path: string; readonly content: string }[] = [];

      // Up to 2 inner exchanges: optional depth-1 inspect_ast (or 1 repeat nudge), then patch/write by Developer
      for (let step = 0; step < 2; step++) {
        const devFixItems = buildDeveloperQaFixPackItems({
          blueprint,
          targetFile,
          existingFilePaths: files.map((f) => f.path),
          qaComment,
          digest: verifyRes.digest,
          fallbackStderr: verifyRes.stderr || verifyRes.error || '',
          capabilitiesText: capText,
          episodicText: formatEpisodicNotesForPrompt(episodicNotes),
          allowRlm: rlmDepth === 0,
          rlmSliceText,
          nudgeMessage,
          attempt: attempt + 1,
        });

        const fixRaw = await this.runPackedTurn({
          project,
          phase: 'verification',
          role: 'engineer',
          items: devFixItems,
          rlmDepth,
          signal,
        });

        const parsedAction = parseQaActionResponse(fixRaw);
        if (!parsedAction.ok) {
          nudgeMessage = `Previous fix response was invalid (${parsedAction.error}). Return valid JSON.`;
          continue;
        }

        const action = parsedAction.value;
        const repeatDecision = repeatTracker.record(action.action, action);
        if (repeatDecision.action === 'abort') {
          const haltedReason = repeatDecision.message ?? 'RepeatCallTracker halted QA -> Dev fix loop.';
          const report = await this.persistQaReport(
            project.id,
            {
              tier: verifyRes.tier,
              status: verifyRes.status,
              verified: false,
              exitCode: verifyRes.exitCode,
              attempts: attempt + 1,
              stdout: verifyRes.stdout,
              stderr: verifyRes.stderr,
              digest: verifyRes.digest,
              runtimeCheck: verifyRes.runtimeCheck,
              haltedReason,
              updatedAt: Date.now(),
            },
            project.title,
            state.requirementFolder,
          );
          state = { ...state, qaAttempts: attempt + 1, qaReport: report, pauseReason: haltedReason };
          this.qaReport.set(report);
          this.emitEvent('guardrail_pause', project.id, 'verification', 'qa_engineer', haltedReason);
          return { state, paused: true, pauseReason: haltedReason };
        }
        if (repeatDecision.action === 'nudge') {
          nudgeMessage = repeatDecision.message ?? undefined;
          this.emitEvent(
            'guardrail_nudge',
            project.id,
            'verification',
            'engineer',
            repeatDecision.message ?? 'Injected repeat-call corrective nudge.',
            targetFile.path,
          );
          if (step === 0) continue;
        }

        if (action.action === 'load_skill') {
          const loaded = await this.harness
            .loadAgentSkills('engineer', action.skillIds)
            .catch(() => null);
          if (loaded && loaded.loadedNodes.length > 0) {
            rlmSliceText = [
              rlmSliceText,
              formatProgressiveCapabilitiesForPrompt([], loaded),
            ]
              .filter(Boolean)
              .join('\n\n');
          }
          continue;
        }

        if (action.action === 'inspect_ast' && rlmDepth === 0) {
          const rlmRes = await this.harness.executeRlmQuery({
            current_depth: 0,
            project_id: project.id,
            query: action.query,
          });
          rlmDepth = Math.min(1, rlmRes.nextDepth);
          rlmSliceText = rlmRes.allowed
            ? rlmRes.content
            : `(RLM query denied: ${rlmRes.reason ?? 'policy'})`;
          this.emitEvent(
            'rlm_inspected',
            project.id,
            'verification',
            'engineer',
            `Developer RLM depth-${rlmDepth} inspection for ${targetFile.path}`,
            targetFile.path,
            { allowed: rlmRes.allowed, tokens: rlmRes.tokens, rlmDepth },
          );
          continue;
        }

        if (action.action === 'patch_file') {
          if (action.search.trim() === action.replace.trim()) {
            nudgeMessage = `patch_file was a no-op (search and replace are identical). Provide an actual code change for "${targetFile.path}".`;
            if (step === 0) continue;
            break;
          }
          const fileToPatch = files.find((f) => f.path === action.path);
          if (!fileToPatch) {
            nudgeMessage = `File "${action.path}" does not exist in the workspace. Only edit existing project files (prefer "${targetFile.path}").`;
            if (step === 0) continue;
            break;
          }
          const patchRes = this.fuzzyReplace.replace(
            fileToPatch.content,
            action.search,
            action.replace,
          );
          if (patchRes.ok) {
            const updated = await this.saveFactoryFile(
              project.id,
              fileToPatch.path,
              fileToPatch.language,
              patchRes.content,
              'pending',
              false,
            );
            const astRes = await this.harness.indexFileAst(project.id, updated);
            const astOk = !astRes.syntaxErrorFiles.includes(updated.path);
            await this.saveFactoryFile(
              project.id,
              updated.path,
              updated.language,
              updated.content,
              astOk ? 'valid' : 'syntax_error',
              false,
            );
            mutatedFiles = [{ path: updated.path, content: updated.content }];
            if (action.bugLesson) pendingLessons.push(action.bugLesson);
            this.emitEvent(
              'file_patched',
              project.id,
              'verification',
              'engineer',
              `Developer patched ${updated.path} via ${patchRes.stage}`,
              updated.path,
              { stage: patchRes.stage },
            );
          } else {
            nudgeMessage = `patch_file failed (${patchRes.reason}). Use write_file or provide a unique search block.`;
            if (step === 0) continue;
          }
          break;
        }

        if (action.action === 'write_file') {
          const allowedWritePaths = new Set<string>([
            ...files.map((f) => f.path),
            ...blueprint.files.map((f) => f.path),
            targetFile.path,
          ]);
          if (!allowedWritePaths.has(action.path)) {
            nudgeMessage = `Cannot create unrecognized file "${action.path}". Fix "${targetFile.path}" or an existing project file instead.`;
            if (step === 0) continue;
            break;
          }
          const existing = files.find((f) => f.path === action.path);
          const lang = action.language ?? existing?.language ?? inferLanguageFromPath(action.path);
          const updated = await this.saveFactoryFile(
            project.id,
            action.path,
            lang,
            action.content,
            'pending',
            false,
          );
          const astRes = await this.harness.indexFileAst(project.id, updated);
          const astOk = !astRes.syntaxErrorFiles.includes(updated.path);
          await this.saveFactoryFile(
            project.id,
            updated.path,
            updated.language,
            updated.content,
            astOk ? 'valid' : 'syntax_error',
            false,
          );
          mutatedFiles = [{ path: updated.path, content: updated.content }];
          if (action.bugLesson) pendingLessons.push(action.bugLesson);
          this.emitEvent(
            'file_written',
            project.id,
            'verification',
            'engineer',
            `Developer rewrote ${updated.path} to resolve QA feedback`,
            updated.path,
          );
          break;
        }
      }

      if (failingTask && mutatedFiles.length > 0) {
        await this.moveTaskStatus(
          project.id,
          failingTask.id,
          'in_review',
          'engineer',
          `Developer fixed ${targetFile.path} — resubmitted to QA`,
          attempt + 1,
        );
      }

      const refreshedFiles = await this.persistence.listFiles(project.id);
      const ledgerRes = evidenceLedger.recordTurn({
        filesWritten: mutatedFiles,
        astValidCount: refreshedFiles.filter((f) => f.astStatus === 'valid').length,
      });

      state = { ...state, qaAttempts: attempt + 1 };
      await this.saveCheckpoint(project.id, 'verification', targetFile.path, state);
      await this.llm.flushConversation(signal);

      if (ledgerRes.shouldPause) {
        const haltedReason = `EvidenceLedger paused QA loop after ${ledgerRes.consecutiveZeroProgressTurns} consecutive zero-progress turns.`;
        const report = await this.persistQaReport(project.id, {
          tier: verifyRes.tier,
          status: verifyRes.status,
          verified: false,
          exitCode: verifyRes.exitCode,
          attempts: attempt + 1,
          stdout: verifyRes.stdout,
          stderr: verifyRes.stderr,
          digest: verifyRes.digest,
          haltedReason,
          updatedAt: Date.now(),
        });
        state = { ...state, qaReport: report, pauseReason: haltedReason };
        this.qaReport.set(report);
        this.emitEvent('guardrail_pause', project.id, 'verification', 'qa_engineer', haltedReason);
        return { state, paused: true, pauseReason: haltedReason };
      }
    }

    return { state, paused: false };
  }

  // ============================================================================
  // Phase 5: Documentation & Packaging (Business Analyst — automatic, no approval gate)
  // ============================================================================
  private async runDocumentationPhase(
    project: FactoryProject,
    state: FactoryOrchestratorCheckpointState,
    signal: AbortSignal,
  ): Promise<void> {
    const [files, capText] = await Promise.all([
      this.persistence.listFiles(project.id),
      this.hydrateCapabilityText({
        query: `business analyst documentation readme ${project.title}`,
        phase: 'documentation',
        role: 'business_analyst',
        computeMode: project.computeMode,
      }),
    ]);

    const appFiles = files.filter((f) => !isBuddhiDocPath(f.path));
    const items = buildDocumentationPackItems({
      project,
      prd: state.prd,
      blueprint: state.blueprint!,
      files: appFiles,
      qaReport: state.qaReport,
      capabilitiesText: capText,
    });

    const rawReadme = await this.runPackedTurn({
      project,
      phase: 'documentation',
      role: 'business_analyst',
      items,
      rlmDepth: 0,
      signal,
    });

    const trimmed = rawReadme.trim();
    const unwrappedReadme = unwrapJsonFileEnvelope(trimmed, true) ?? (trimmed.length > 0 ? trimmed + '\n' : '');
    const readmeContent =
      unwrappedReadme.trim().length > 0
        ? unwrappedReadme
        : `# ${project.title}\n\n${project.brief}\n\n## Verification\n\n\`${state.blueprint!.verificationCommand}\`\n`;

    await this.saveFactoryFile(
      project.id,
      'README.md',
      'markdown',
      readmeContent,
      'valid',
      state.qaReport?.verified ?? false,
    );

    if (state.requirementFolder) {
      await this.saveFactoryFile(
        project.id,
        buildBuddhiDocPath(state.requirementFolder, 'docs.md'),
        'markdown',
        readmeContent,
        'valid',
        true,
      );
    }

    const existing = await this.persistence.listArtifacts(project.id);
    const version =
      existing.filter((a) => a.kind === 'readme').reduce((m, a) => Math.max(m, a.version), 0) + 1;
    await this.persistence.upsertArtifact({
      id: makeId('art'),
      projectId: project.id,
      kind: 'readme',
      version,
      content: { markdown: readmeContent },
      createdAt: Date.now(),
    });
  }

  // ============================================================================
  // Test-Time Learning: Dynamic Cheatsheet + Memento Case Bank + SkillNet Gate
  // ============================================================================
  private async buildTtlCheatsheetCasesItem(
    project: FactoryProject,
    items: readonly FactoryPackItem[],
  ): Promise<FactoryPackItem | null> {
    if (
      typeof this.harness.getCheatsheet !== 'function' ||
      typeof this.harness.retrieveMementoCases !== 'function'
    ) {
      return null;
    }

    const workingText = items
      .filter((i) => i.bucket === 'working')
      .map((i) => i.content)
      .join('\n')
      .slice(0, 600);
    const isRetry =
      /fix|retry|error|fail|MODULE_NOT_FOUND|TS\d{4}/i.test(workingText);
    const targetFile = this.currentFilePath() ?? '';
    const language = targetFile.endsWith('.py') ? 'python' : 'typescript';
    const framework = 'nextjs';

    const [cheatsheet, memento] = await Promise.all([
      this.harness.getCheatsheet(project.id).catch(() => null),
      this.harness
        .retrieveMementoCases({
          language,
          framework,
          query: `${targetFile} ${workingText}`.slice(0, 400),
          errorText: isRetry ? workingText : '',
          isRetry,
          maxCases: 2,
          maxTokens: 450,
        })
        .catch(() => null),
    ]);

    const parts: string[] = [];
    if (cheatsheet?.contentMd?.trim()) {
      parts.push(`#### Project Dynamic Cheatsheet (v${cheatsheet.version})\n${cheatsheet.contentMd.trim()}`);
    }
    if (memento?.formattedMd?.trim()) {
      parts.push(memento.formattedMd.trim());
    }
    if (parts.length === 0) return null;

    return {
      id: 'ttl:cheatsheet_and_cases',
      bucket: 'cheatsheet_cases',
      required: false,
      priority: 85,
      content: parts.join('\n\n'),
    };
  }

  private async runPostTaskCuratorTurn(params: {
    readonly project: FactoryProject;
    readonly taskId?: string;
    readonly taskTitle: string;
    readonly targetFile: string;
    readonly language: string;
    readonly framework: string;
    readonly verifierStatus: 'pass' | 'recovered' | 'fail';
    readonly verifierDigest: string;
    readonly errorText: string;
    readonly compilerPassed: boolean;
    readonly testsPassed: boolean;
    readonly signal: AbortSignal;
  }): Promise<void> {
    if (params.signal.aborted) return;
    if (
      typeof this.harness.getCheatsheet !== 'function' ||
      typeof this.harness.buildCuratorInput !== 'function' ||
      typeof this.harness.saveCheatsheetVersion !== 'function'
    ) {
      return;
    }

    // 1. Record Memento episodic case on failure recovery or failure
    if (
      typeof this.harness.recordMementoCase === 'function' &&
      (params.verifierStatus === 'recovered' || params.verifierStatus === 'fail') &&
      params.errorText.trim().length > 0
    ) {
      const recorded = await this.harness
        .recordMementoCase({
          language: params.language,
          framework: params.framework,
          taskKind: params.targetFile.endsWith('.test.ts') ? 'test' : 'code',
          errorText: params.errorText.slice(0, 600),
          problemSummary: `${params.taskTitle} (${params.targetFile}) hit verifier ${params.verifierStatus}.`,
          verifiedSolution:
            params.verifierStatus === 'recovered'
              ? params.verifierDigest.slice(0, 400)
              : `Avoid repeating error in ${params.targetFile}: ${params.errorText.slice(0, 260)}`,
          outcome: params.verifierStatus,
          sourceProjectId: params.project.id,
        })
        .catch(() => null);

      if (
        recorded &&
        params.verifierStatus === 'recovered' &&
        recorded.reuseCount >= 3 &&
        typeof this.harness.evaluateAndPromoteCase === 'function'
      ) {
        await this.harness
          .evaluateAndPromoteCase({
            caseId: recorded.id,
            compilerPassed: params.compilerPassed,
            testsPassed: params.testsPassed,
            forbiddenProjectTerms: [params.project.title],
          })
          .catch(() => null);
      }
    }

    // 2. Dynamic Cheatsheet LLM Curator turn (toggleable per project/run)
    if (!this.enableCheatsheetCurator()) return;

    const curatorSpanId = makeFactoryTraceId('span-curator');
    const startedMs = Date.now();
    const current = await this.harness.getCheatsheet(params.project.id);
    const curatorInput = await this.harness.buildCuratorInput({
      currentCheatsheetMd: current.contentMd,
      taskTitle: params.taskTitle,
      targetFile: params.targetFile,
      verifierStatus: params.verifierStatus,
      verifierDigest: params.verifierDigest,
      maxDigestTokens: 400,
      maxCheatsheetTokens: 350,
    });

    let responseText = '';
    try {
      const completion = await this.llm.complete(
        {
          model: params.project.modelId,
          messages: [
            {
              role: 'system',
              content:
                'You are the Dynamic Cheatsheet Curator. Output ONLY a compact markdown bullet list (<= 350 tokens). Tag proven rules with [verified] and uncertain notes with [unverified]. Merge duplicates, remove obsolete notes, preserve valid [verified] rules, and NEVER copy raw stack traces.',
            },
            { role: 'user', content: curatorInput.promptContext },
          ],
          temperature: 0.1,
          max_tokens: 420,
        },
        { signal: params.signal },
      );
      responseText = completion.choices?.[0]?.message?.content ?? '';
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError' || params.signal.aborted) {
        return;
      }
      return;
    }

    if (!responseText.trim()) return;
    const saved = await this.harness.saveCheatsheetVersion({
      projectId: params.project.id,
      candidateMd: responseText,
      taskId: params.taskId,
      verifierStatus: params.verifierStatus,
      maxTokens: 350,
    });

    if (this.activePhaseTrace && this.activePhaseTrace.projectId === params.project.id) {
      const endedMs = Date.now();
      this.traceStore.appendSpan(params.project.id, this.activePhaseTrace.id, {
        id: curatorSpanId,
        kind: 'llm_turn',
        name: `CURATOR · Dynamic Cheatsheet (v${saved.cheatsheet.version}, ${saved.cheatsheet.tokenCount} tok)`,
        role: 'engineer',
        phase: 'coding',
        status: saved.ok ? 'success' : 'skipped',
        startedAt: toIsoTimestamp(startedMs),
        endedAt: toIsoTimestamp(endedMs),
        durationMs: Math.max(0, endedMs - startedMs),
        metadata: {
          keptBullets: saved.keptBullets,
          droppedDuplicates: saved.droppedDuplicates,
          usedFallbackPrevious: saved.usedFallbackPrevious,
          rejectedReason: saved.rejectedReason,
        },
      });
    }
  }

  // ============================================================================
  // Core Packed Turn Helper (Enforces <= 5,600 active input tokens + telemetry)
  // ============================================================================
  private async runPackedTurn(params: {
    readonly project: FactoryProject;
    readonly phase: FactoryPhase;
    readonly role: FactoryRole;
    readonly items: readonly FactoryPackItem[];
    readonly rlmDepth: number;
    readonly prefixCacheKey?: string;
    readonly tools?: readonly EngineToolDefinition[];
    readonly signal: AbortSignal;
  }): Promise<string> {
    // Update MemGPT Core Project Blocks deterministically at phase boundaries
    await this.syncCoreProjectBlocks(params.project, params.phase).catch(() => undefined);

    const hasCoreBucket = params.items.some((i) => i.bucket === 'core_memory');
    let packItems: readonly FactoryPackItem[] = params.items;
    let coreBlocksLoaded = 0;
    if (!hasCoreBucket) {
      const coreBlockText = await this.buildCoreProjectBlockPrompt(params.project.id);
      if (coreBlockText) {
        coreBlocksLoaded = 1;
        packItems = [
          {
            id: 'core:project_blocks',
            bucket: 'core_memory',
            required: true,
            priority: 95,
            content: coreBlockText,
          },
          ...params.items,
        ];
      }
    }

    // Test-Time Learning: inject dedicated `cheatsheet_cases` slot (<= 800 tok)
    const hasTtlBucket = packItems.some((i) => i.bucket === 'cheatsheet_cases');
    if (
      !hasTtlBucket &&
      (params.phase === 'coding' ||
        params.phase === 'verification' ||
        params.phase === 'tdd_specs')
    ) {
      const ttlItem = await this.buildTtlCheatsheetCasesItem(
        params.project,
        packItems,
      ).catch(() => null);
      if (ttlItem) {
        packItems = [...packItems, ttlItem];
      }
    }

    const packResult = await this.harness.packContext({
      max_tokens: FACTORY_MAX_ACTIVE_INPUT_TOKENS,
      items: packItems,
    });
    assertStrictContextBudget(packResult, `${params.phase}/${params.role}`);
    this.lastPackResult.set(packResult);
    this.streamingText.set('');
    this.isTurnActive.set(true);

    if (this.activePhaseTrace && this.activePhaseTrace.projectId === params.project.id) {
      this.traceStore.appendSpan(params.project.id, this.activePhaseTrace.id, {
        id: makeFactoryTraceId('span-pack'),
        kind: 'context_pack',
        name: `U-Curve Context Pack (${packResult.total_tokens} / ${packResult.max_tokens} tok)`,
        role: params.role,
        phase: params.phase,
        status: 'success',
        startedAt: toIsoTimestamp(),
        endedAt: toIsoTimestamp(),
        durationMs: 0,
        metadata: {
          packBudget: toPackBudgetView(packResult),
          coreBlocksLoaded,
          coreMemoryTokens: packResult.bucket_tokens['core_memory'] ?? 0,
        },
      });
    }

    const llmSpanId = makeFactoryTraceId('span-llm');
    if (this.activePhaseTrace && this.activePhaseTrace.projectId === params.project.id) {
      this.traceStore.appendSpan(params.project.id, this.activePhaseTrace.id, {
        id: llmSpanId,
        kind: 'llm_turn',
        name: `${FACTORY_ROLE_LABELS[params.role]} LLM Turn${this.currentFilePath() ? ` · ${this.currentFilePath()}` : ''}`,
        role: params.role,
        phase: params.phase,
        status: 'running',
        startedAt: toIsoTimestamp(),
        input: {
          inputTokens: packResult.total_tokens,
          rlmDepth: params.rlmDepth,
          filePath: this.currentFilePath(),
          modelId: params.project.modelId,
        },
      });
    }

    this.emitEvent(
      'turn_started',
      params.project.id,
      params.phase,
      params.role,
      `Running ${params.role} turn (${packResult.total_tokens} input tokens, depth=${params.rlmDepth})`,
      this.currentFilePath() ?? undefined,
      { inputTokens: packResult.total_tokens, rlmDepth: params.rlmDepth },
    );

    const started = performance.now();
    const maxRecoveries = Math.max(0, this.activeRunOptions?.maxWebGpuRecoveries ?? 2);
    const turnTimeoutMs = this.activeRunOptions?.turnTimeoutMs ?? 0;

    try {
      let response: OpenAiChatCompletionResponse | null = null;
      while (response === null) {
        this.streamingText.set('');
        const turnController = new AbortController();
        const onParentAbort = () => turnController.abort(params.signal.reason);
        if (params.signal.aborted) {
          turnController.abort(params.signal.reason);
        } else {
          params.signal.addEventListener('abort', onParentAbort, { once: true });
        }

        let timedOut = false;
        const timeoutHandle =
          turnTimeoutMs > 0
            ? setTimeout(() => {
                timedOut = true;
                turnController.abort(new Error(`WebGPU turn timed out after ${turnTimeoutMs}ms`));
              }, turnTimeoutMs)
            : null;

        try {
          const useConstrainedTools =
            Boolean(params.tools?.length) &&
            typeof this.liteRt?.supportsConstrainedTools === 'function' &&
            this.liteRt.supportsConstrainedTools();
          response = await this.llm.complete(
            {
              model: params.project.modelId,
              rawMode: true,
              temperature: useConstrainedTools
                ? 0.1
                : params.phase === 'coding' || params.phase === 'verification'
                  ? 0.2
                  : 0.3,
              messages: [{ role: 'user', content: packResult.prompt }],
              ...(useConstrainedTools
                ? {
                    toolDefinitions: params.tools,
                    litertConfig: {
                      ...(params.prefixCacheKey ? { prefixCacheKey: params.prefixCacheKey } : {}),
                      constrainedToolCall: true,
                    },
                  }
                : params.prefixCacheKey
                  ? { litertConfig: { prefixCacheKey: params.prefixCacheKey } }
                  : {}),
            },
            {
              signal: turnController.signal,
              onChunk: (chunk) => {
                this.streamingText.update((prev) => prev + chunk);
              },
            },
          );
        } catch (err) {
          const normalizedErr = timedOut
            ? new Error(`WebGPU inference timeout after ${turnTimeoutMs}ms`)
            : err;

          if (params.signal.aborted && !timedOut) {
            throw err;
          }

          if (
            isWebGpuRecoverableError(normalizedErr) &&
            this.recoveryAttemptsInRun < maxRecoveries
          ) {
            this.recoveryAttemptsInRun++;
            const reason =
              normalizedErr instanceof Error ? normalizedErr.message : String(normalizedErr);
            this.activeRunOptions?.onWebGpuRecovery?.({
              reason,
              attempt: this.recoveryAttemptsInRun,
            });
            this.emitEvent(
              'guardrail_nudge',
              params.project.id,
              params.phase,
              params.role,
              `WebGPU recovery attempt ${this.recoveryAttemptsInRun}/${maxRecoveries}: ${reason}`,
              this.currentFilePath() ?? undefined,
              { webgpuRecovery: true, attempt: this.recoveryAttemptsInRun, reason },
            );
            if (this.llm.recycleModel) {
              await this.llm.recycleModel(params.project.modelId, params.signal);
            } else {
              await this.llm.flushConversation(params.signal).catch(() => undefined);
              await this.llm.ensureModelReady(params.project.modelId, params.signal);
            }
            continue;
          }

          throw normalizedErr;
        } finally {
          if (timeoutHandle !== null) {
            clearTimeout(timeoutHandle);
          }
          params.signal.removeEventListener('abort', onParentAbort);
        }
      }

      const text = extractResponseText(response);
      const elapsedMs = Math.max(1, Math.round(performance.now() - started));
      const inputTokens =
        response.telemetry?.inputTokens ?? response.usage?.prompt_tokens ?? packResult.total_tokens;
      const outputTokens =
        response.telemetry?.outputTokens ??
        response.usage?.completion_tokens ??
        Math.max(1, Math.ceil(text.length / 4));
      const prefillMs = response.telemetry?.prefillMs ?? Math.round(elapsedMs * 0.3);
      const decodeMs = response.telemetry?.decodeMs ?? Math.max(1, elapsedMs - prefillMs);

      const telemetry: FactoryTurnTelemetry = {
        id: makeId('metric'),
        projectId: params.project.id,
        phase: params.phase,
        role: params.role,
        inputTokens,
        outputTokens,
        prefillMs,
        decodeMs,
        rlmDepth: Math.min(1, Math.max(0, params.rlmDepth)),
        createdAt: Date.now(),
      };
      this.lastTelemetry.set(telemetry);
      await this.persistence.recordTurnMetric(telemetry);

      if (this.activePhaseTrace && this.activePhaseTrace.projectId === params.project.id) {
        this.activePhaseTrace.inputTokens += inputTokens;
        this.activePhaseTrace.outputTokens += outputTokens;
        this.activePhaseTrace.maxRlmDepth = Math.max(
          this.activePhaseTrace.maxRlmDepth,
          telemetry.rlmDepth,
        );
        const decTps = decodeMs > 0 ? Number(((outputTokens * 1000) / decodeMs).toFixed(1)) : 0;
        this.traceStore.finishSpan(params.project.id, this.activePhaseTrace.id, llmSpanId, {
          status: 'success',
          durationMs: elapsedMs,
          output: text.slice(0, 1200),
          metadata: {
            inputTokens,
            outputTokens,
            prefillMs,
            decodeMs,
            decodeTokPerSec: decTps,
            rlmDepth: telemetry.rlmDepth,
          },
        });
      }

      this.emitEvent(
        'turn_completed',
        params.project.id,
        params.phase,
        params.role,
        `Completed ${params.role} turn (${inputTokens} in / ${outputTokens} out)`,
        this.currentFilePath() ?? undefined,
        { inputTokens, outputTokens, prefillMs, decodeMs, rlmDepth: telemetry.rlmDepth },
      );

      return text;
    } catch (err) {
      if (this.activePhaseTrace && this.activePhaseTrace.projectId === params.project.id) {
        const elapsedMs = Math.max(1, Math.round(performance.now() - started));
        const errorMessage = err instanceof Error ? err.message : String(err);
        const partial = this.streamingText().slice(0, 1200);
        this.traceStore.finishSpan(params.project.id, this.activePhaseTrace.id, llmSpanId, {
          status: 'error',
          durationMs: elapsedMs,
          error: errorMessage,
          ...(partial ? { output: partial } : {}),
        });
      }
      throw err;
    } finally {
      this.isTurnActive.set(false);
    }
  }

  // ============================================================================
  // Context & Persistence Helpers
  // ============================================================================
  private async hydrateCapabilityText(params: {
    readonly query: string;
    readonly phase: FactoryPhase;
    readonly role: FactoryRole;
    readonly language?: string;
    readonly computeMode: FactoryProject['computeMode'];
    readonly progressive?: boolean;
  }): Promise<string> {
    try {
      // In raw-code / raw-markdown phases, exclude JSON tool schemas for file/command tools
      // BEFORE gating so they don't consume token budget or confuse raw-code output.
      const omitJsonFileToolSchemas =
        params.phase === 'coding' ||
        params.phase === 'tdd_specs' ||
        params.phase === 'documentation';
      const excludeIds = omitJsonFileToolSchemas
        ? ['tool:write_file', 'tool:patch_file', 'tool:run_sandbox_cmd']
        : undefined;
      const useProgressive =
        params.progressive ??
        (params.phase === 'architecture' ||
          params.phase === 'coding' ||
          params.phase === 'verification');

      const res = await this.harness.hydrateCapabilities({
        query: params.query,
        context: {
          phase: params.phase,
          role: params.role,
          language: params.language ?? null,
          compute_mode: 'webcontainer',
          flags: [],
        },
        tokenBudget: 1200,
        progressive: useProgressive,
        excludeIds,
      });
      const promptNodes = omitJsonFileToolSchemas
        ? res.nodes.filter(
            (n) =>
              n.id !== 'tool:write_file' &&
              n.id !== 'tool:patch_file' &&
              n.id !== 'tool:run_sandbox_cmd',
          )
        : res.nodes;
      return useProgressive
        ? formatProgressiveCapabilitiesForPrompt(promptNodes)
        : formatCapabilitiesForPrompt(promptNodes);
    } catch {
      return '';
    }
  }

  private async fetchTopEpisodicNotes(
    projectId: string,
    query: string,
    limit: number,
  ): Promise<readonly FactoryEpisodicNote[]> {
    try {
      const queryEmbedding = await this.tryEmbed(query);
      if (typeof this.harness.searchProjectMemory === 'function') {
        const mem = await this.harness.searchProjectMemory({
          projectId,
          query,
          queryEmbedding,
          limit,
        });
        if (mem.facts.length > 0) {
          return mem.facts.map((f) => ({
            id: f.id,
            projectId,
            kind: (f.tags[0] as FactoryEpisodicNote['kind']) ?? 'decision',
            summary: f.content,
            importance: Number((f.metadata as Record<string, unknown> | undefined)?.['importance'] ?? 6),
            createdAt: f.createdAt,
            lastUsedAt: f.updatedAt,
          }));
        }
      }
      const hits = await this.harness.searchEpisodicNotes({
        projectId,
        query,
        queryEmbedding,
        limit,
      });
      const notes = hits.map((h) => h.note);
      if (notes.length > 0) {
        await this.harness
          .touchEpisodicNotes(
            projectId,
            notes.map((n) => n.id),
          )
          .catch(() => undefined);
      }
      return notes;
    } catch {
      return [];
    }
  }

  private async saveEpisodicNote(
    projectId: string,
    kind: FactoryEpisodicNote['kind'],
    summary: string,
    importance: number,
  ): Promise<void> {
    const trimmed = summary.trim();
    if (!trimmed) return;
    try {
      // Primary path: unified Mem0 deterministic reconciliation with superseded_by invalidation
      if (typeof this.harness.reconcileMem0 === 'function') {
        const tripletMatch = trimmed.match(/^([A-Za-z0-9_./ -]{2,40}):\s+(.{3,120})$/);
        const triplets = tripletMatch
          ? [
              {
                source: tripletMatch[1].trim(),
                sourceType: 'component',
                relation: kind === 'bug_lesson' ? 'FIXED_BY' : kind === 'constraint' ? 'REQUIRES' : 'DECIDED',
                target: tripletMatch[2].trim().slice(0, 80),
                targetType: 'fact',
                scope: 'thread' as const,
              },
            ]
          : [];
        await this.harness.reconcileMem0({
          projectId,
          facts: [{ text: trimmed, scope: 'thread', tags: [kind] }],
          triplets,
          importance,
          phase: this.phase(),
        });
        if (kind === 'bug_lesson' || kind === 'constraint') {
          await this.syncCoreProjectBlocks(
            this.activeProject() ?? { id: projectId, title: '', brief: '', preset: 'quick', modelId: '', computeMode: 'auto', status: 'running', currentPhase: this.phase(), createdAt: 0, updatedAt: 0 },
            this.phase(),
          ).catch(() => undefined);
        }
        return;
      }
      const embedding = await this.tryEmbed(trimmed);
      await this.harness.upsertEpisodicNote({
        projectId,
        kind,
        summary: trimmed,
        importance,
        embedding,
      });
    } catch {
      // Non-fatal: memory reconciliation failure should not abort the SOP run
    }
  }

  private async buildCoreProjectBlockPrompt(projectId: string): Promise<string> {
    try {
      if (typeof this.harness.getCoreProjectBlocks !== 'function') return '';
      const blocks = await this.harness.getCoreProjectBlocks(projectId);
      const nonEmpty = blocks.filter((b) => b.content.trim().length > 0);
      if (nonEmpty.length === 0) return '';
      return nonEmpty
        .map((b) => `<${b.label}>\n${b.content.trim()}\n</${b.label}>`)
        .join('\n');
    } catch {
      return '';
    }
  }

  private async syncCoreProjectBlocks(project: FactoryProject, phase: FactoryPhase): Promise<void> {
    if (typeof this.harness.upsertCoreProjectBlock !== 'function') return;

    const prd = this.prd();
    const briefLines: string[] = [];
    if (project.title) briefLines.push(`Project: ${project.title}`);
    if (prd?.goals?.length) briefLines.push(`Goals: ${prd.goals.slice(0, 3).join('; ').slice(0, 180)}`);
    else if (project.brief) briefLines.push(`Brief: ${project.brief.slice(0, 180)}`);
    if (prd?.constraints?.length) {
      briefLines.push(`Constraints: ${prd.constraints.slice(0, 3).join('; ').slice(0, 180)}`);
    }
    if (briefLines.length > 0) {
      await this.harness.upsertCoreProjectBlock({
        projectId: project.id,
        label: 'project_brief',
        content: briefLines.join('\n'),
      });
    }

    const bp = this.blueprint();
    if (bp && bp.files.length > 0) {
      const topFiles = bp.files
        .slice(0, 10)
        .map((f) => `${f.path} (${f.dependencies.length > 0 ? 'deps:' + f.dependencies.slice(0, 2).join(',') : 'leaf'})`)
        .join('\n');
      await this.harness.upsertCoreProjectBlock({
        projectId: project.id,
        label: 'architecture_contracts',
        content: `Files (${bp.files.length}):\n${topFiles}`,
      });
    }

    if (typeof this.harness.searchProjectMemory === 'function') {
      const mem = await this.harness.searchProjectMemory({
        projectId: project.id,
        query: phase === 'verification' ? 'bug_lesson error fix' : 'convention constraint',
        limit: 4,
      });
      const rules = mem.facts
        .filter((f) => f.tags.includes('bug_lesson') || f.tags.includes('constraint'))
        .slice(0, 4)
        .map((f) => `- ${f.content.slice(0, 100)}`);
      if (rules.length > 0) {
        await this.harness.upsertCoreProjectBlock({
          projectId: project.id,
          label: 'conventions_pitfalls',
          content: rules.join('\n'),
        });
      }
    }
  }

  private async collectDependencyAstSignatures(
    projectId: string,
    targetFile: FactoryBlueprintFileNode,
  ): Promise<string> {
    if (targetFile.dependencies.length === 0) return '';
    try {
      const collected: FactoryAstSymbolRecord[] = [];
      const seen = new Set<string>();
      for (const depPath of targetFile.dependencies) {
        const hits = await this.harness.searchAstHybrid({
          projectId,
          query: depPath,
          limit: 12,
        });
        for (const hit of hits) {
          if (hit.symbol.filePath === depPath && !seen.has(hit.symbol.id)) {
            seen.add(hit.symbol.id);
            collected.push(hit.symbol);
          }
        }
      }
      return formatAstSignaturesForPrompt(collected);
    } catch {
      return '';
    }
  }

  private async tryEmbed(text: string): Promise<readonly number[] | undefined> {
    if (!this.embeddingAdapter) return undefined;
    try {
      return await this.embeddingAdapter.embed(text);
    } catch {
      return undefined;
    }
  }

  private async saveFactoryFile(
    projectId: string,
    path: string,
    language: string,
    content: string,
    astStatus: FactoryFileRecord['astStatus'],
    verified: boolean,
  ): Promise<FactoryFileRecord> {
    const file: FactoryFileRecord = {
      id: `file:${projectId}:${path}`,
      projectId,
      path,
      language,
      content,
      astStatus,
      verified,
      updatedAt: Date.now(),
    };
    return this.persistence.upsertFile(file);
  }

  private async persistQaReport(
    projectId: string,
    report: FactoryQaReportArtifact,
    projectTitle?: string,
    requirementFolder?: string,
  ): Promise<FactoryQaReportArtifact> {
    const existing = await this.persistence.listArtifacts(projectId);
    const version =
      existing.filter((a) => a.kind === 'qa_report').reduce((m, a) => Math.max(m, a.version), 0) +
      1;
    await this.persistence.upsertArtifact({
      id: makeId('art'),
      projectId,
      kind: 'qa_report',
      version,
      content: report as unknown as Record<string, unknown>,
      createdAt: Date.now(),
    });
    if (requirementFolder && projectTitle) {
      await this.saveFactoryFile(
        projectId,
        buildBuddhiDocPath(requirementFolder, 'qa-report.md'),
        'markdown',
        formatQaReportMarkdown({ requirementFolder, projectTitle, report }),
        'valid',
        report.verified,
      ).catch(() => undefined);
    }
    return report;
  }

  private async saveCheckpoint(
    projectId: string,
    phase: FactoryPhase,
    nodeId: string | null,
    state: FactoryOrchestratorCheckpointState,
  ): Promise<FactoryCheckpointRecord> {
    this.latestState = state;
    return this.persistence.saveCheckpoint({
      id: makeId('chk'),
      projectId,
      phase,
      nodeId,
      state: state as unknown as Record<string, unknown>,
      createdAt: Date.now(),
    });
  }

  private async updateProjectState(
    project: FactoryProject,
    status: FactoryProjectStatus,
    currentPhase: FactoryPhase,
  ): Promise<FactoryProject> {
    const updated: FactoryProject = {
      ...project,
      status,
      currentPhase,
      updatedAt: Date.now(),
    };
    const saved = await this.persistence.upsertProject(updated);
    this.activeProject.set(saved);
    this.status.set(saved.status);
    this.phase.set(saved.currentPhase);
    return saved;
  }

  private hydrateStateFromCheckpoint(
    checkpoint: FactoryCheckpointRecord | null,
    artifacts: readonly { readonly kind: string; readonly version: number; readonly content: Record<string, unknown> }[],
  ): FactoryOrchestratorCheckpointState {
    const raw = (checkpoint?.state ?? {}) as Partial<FactoryOrchestratorCheckpointState>;
    const latestPrd = artifacts
      .filter((a) => a.kind === 'prd')
      .sort((a, b) => b.version - a.version)[0]?.content as unknown as FactoryPrdArtifact | undefined;
    const latestDag = artifacts
      .filter((a) => a.kind === 'blueprint_dag')
      .sort((a, b) => b.version - a.version)[0]?.content as unknown as FactoryBlueprintDag | undefined;
    const latestQa = artifacts
      .filter((a) => a.kind === 'qa_report')
      .sort((a, b) => b.version - a.version)[0]?.content as unknown as FactoryQaReportArtifact | undefined;

    return {
      prd: raw.prd ?? latestPrd,
      blueprint: raw.blueprint ?? latestDag,
      requirementFolder: raw.requirementFolder,
      nextFileIndex: typeof raw.nextFileIndex === 'number' ? raw.nextFileIndex : 0,
      activeTaskIndex: typeof raw.activeTaskIndex === 'number' ? raw.activeTaskIndex : undefined,
      activeTaskId: raw.activeTaskId,
      pausedStage: raw.pausedStage,
      devFixAttempts: typeof raw.devFixAttempts === 'number' ? raw.devFixAttempts : 0,
      qaAttempts: typeof raw.qaAttempts === 'number' ? raw.qaAttempts : 0,
      pendingDeveloperFix: raw.pendingDeveloperFix === true,
      lastFailureSummary: raw.lastFailureSummary,
      lastFailurePointers: raw.lastFailurePointers,
      lastDeveloperNote: raw.lastDeveloperNote,
      lastQaDigest: raw.lastQaDigest,
      lastQaStderr: raw.lastQaStderr,
      qaReport: raw.qaReport ?? latestQa,
      pauseReason: raw.pauseReason,
      lastError: raw.lastError,
    };
  }

  private syncUiFromProject(
    project: FactoryProject,
    state: FactoryOrchestratorCheckpointState,
  ): void {
    this.activeProject.set(project);
    this.phase.set(project.currentPhase);
    this.status.set(project.status);
    this.prd.set(state.prd ?? null);
    this.blueprint.set(state.blueprint ?? null);
    this.qaReport.set(state.qaReport ?? null);
    this.pausedStage.set(state.pausedStage ?? null);
    this.pauseReason.set(state.pauseReason ?? null);
    this.errorMessage.set(state.lastError ?? null);
  }

  private setPhaseAndRole(
    phase: FactoryPhase,
    role: FactoryRole | null,
    projectId: string,
  ): void {
    this.phase.set(phase);
    this.activeRole.set(role);
    if (phase !== 'idle' && phase !== 'completed') {
      this.closeActivePhaseTrace('success');
      const started = this.traceStore.startTrace({
        projectId,
        name: `${FACTORY_PHASE_LABELS[phase]}${role ? ` · ${FACTORY_ROLE_LABELS[role]}` : ''}`,
        phase,
        role,
        modelId: this.activeProject()?.modelId,
      });
      this.activePhaseTrace = {
        id: started.id,
        projectId,
        startedAtMs: Date.now(),
        inputTokens: 0,
        outputTokens: 0,
        maxRlmDepth: 0,
      };
    }
    this.emitEvent('phase_changed', projectId, phase, role, `Entered phase "${phase}"`);
    if (role) {
      this.emitEvent('role_changed', projectId, phase, role, `Active role: ${role}`);
    }
  }

  private closeActivePhaseTrace(
    status: 'success' | 'error' | 'aborted',
    error?: string,
  ): void {
    const active = this.activePhaseTrace;
    if (!active) return;
    this.activePhaseTrace = null;
    this.traceStore.finishTrace(active.projectId, active.id, {
      status,
      durationMs: Math.max(0, Date.now() - active.startedAtMs),
      inputTokens: active.inputTokens || undefined,
      outputTokens: active.outputTokens || undefined,
      rlmDepth: active.maxRlmDepth || undefined,
      error,
    });
  }

  private async appendAgentMessage(params: {
    readonly projectId: string;
    readonly sender: FactoryMessageSender;
    readonly intent: FactoryMessageIntent;
    readonly content: string;
    readonly linkedTaskIds?: readonly string[];
    readonly meta?: FactoryMessageMeta;
  }): Promise<void> {
    if (typeof this.persistence.appendMessage !== 'function') return;
    try {
      const msg: FactoryMessageRecord = {
        id: makeId(`msg-${params.sender}`),
        projectId: params.projectId,
        channel: params.sender === 'business_analyst' ? 'business_analyst' : 'pipeline',
        sender: params.sender,
        intent: params.intent,
        content: params.content,
        linkedTaskIds: params.linkedTaskIds ?? [],
        meta: params.meta,
        createdAt: Date.now(),
      };
      await this.persistence.appendMessage(msg);
      this.emitEvent(
        'pm_message',
        params.projectId,
        this.phase(),
        this.activeRole(),
        params.content.slice(0, 120),
      );
    } catch {
      // Non-fatal UI timeline update
    }
  }

  private appendConsoleChunk(chunk: SandboxCommandChunk): void {
    this.consoleLogs.update((prev) => {
      const next = [...prev, chunk];
      return next.length > MAX_CONSOLE_LOG_CHUNKS
        ? next.slice(next.length - MAX_CONSOLE_LOG_CHUNKS)
        : next;
    });
  }

  private emitEvent(
    kind: FactoryOrchestratorEventKind,
    projectId: string,
    phase: FactoryPhase,
    role: FactoryRole | null,
    message: string,
    filePath?: string,
    detail?: Readonly<Record<string, unknown>>,
  ): void {
    const timestamp = Date.now();
    const spanKind = eventToSpanKind(kind);
    if (
      spanKind &&
      spanKind !== 'llm_turn' &&
      this.activePhaseTrace &&
      this.activePhaseTrace.projectId === projectId
    ) {
      this.traceStore.appendSpan(projectId, this.activePhaseTrace.id, {
        id: makeFactoryTraceId(`span-${spanKind}`),
        kind: spanKind,
        name: message,
        role: role ?? undefined,
        phase,
        status: kind === 'guardrail_pause' ? 'error' : 'success',
        startedAt: toIsoTimestamp(timestamp),
        endedAt: toIsoTimestamp(timestamp),
        durationMs: 0,
        metadata: { ...(filePath ? { filePath } : {}), ...(detail ?? {}) },
      });
    }
    this.eventSubject.next({
      kind,
      projectId,
      phase,
      role,
      message,
      filePath,
      timestamp,
      detail,
    });
  }

  private async syncKanbanTasksFromBlueprint(
    projectId: string,
    blueprint: FactoryBlueprintDag,
    prd?: FactoryPrdArtifact,
    requirementFolder?: string,
  ): Promise<void> {
    if (typeof this.persistence.listTasks !== 'function') return;
    try {
      const existing = await this.persistence.listTasks(projectId);
      const tasks = buildKanbanTasksFromBlueprint({
        projectId,
        blueprint,
        prd,
        existingTasks: existing,
      });
      await this.persistence.upsertTasks(tasks);
      this.tasks.set(tasks);
      if (requirementFolder) {
        const proj = this.activeProject();
        await this.saveFactoryFile(
          projectId,
          buildBuddhiDocPath(requirementFolder, 'tasks.md'),
          'markdown',
          formatTasksMarkdown({
            requirementFolder,
            projectTitle: proj?.title ?? projectId,
            tasks,
          }),
          'valid',
          true,
        ).catch(() => undefined);
      }
      this.emitEvent(
        'task_created',
        projectId,
        this.phase(),
        'product_manager',
        `PM created ${tasks.length} SOLID/SRP Kanban tasks from Architect Blueprint.`,
      );
      await this.appendAgentMessage({
        projectId,
        sender: 'product_manager',
        intent: 'task_breakdown',
        content: `Decomposed the Architecture Blueprint into **${tasks.length} Kanban tasks** ready for implementation and QA.`,
        linkedTaskIds: tasks.map((t) => t.displayKey),
        meta: {
          taskItems: tasks.map((t) => ({
            displayKey: t.displayKey,
            title: t.title,
            status: t.status,
            priority: t.priority,
            filePaths: t.linkedFilePaths,
          })),
          ...(requirementFolder ? { requirementFolder } : {}),
          traceId: this.activePhaseTrace?.id,
        },
      });
    } catch {
      // Keep build resilient if task persistence is mocked in legacy unit tests
    }
  }

  private async moveTaskStatus(
    projectId: string,
    taskId: string,
    status: FactoryTaskStatus,
    assigneeRole?: FactoryRole,
    lastAgentNote?: string,
    qaAttempts?: number,
  ): Promise<void> {
    if (typeof this.persistence.updateTaskStatus !== 'function') return;
    try {
      const updated = await this.persistence.updateTaskStatus({
        id: taskId,
        status,
        assigneeRole,
        lastAgentNote,
        qaAttempts,
      });
      if (!updated) return;
      this.tasks.update((list) => list.map((t) => (t.id === updated.id ? updated : t)));
      if (status === 'in_progress') {
        this.activeTask.set(updated);
      } else if (this.activeTask()?.id === updated.id) {
        this.activeTask.set(null);
      }
      this.emitEvent(
        'task_moved',
        projectId,
        this.phase(),
        assigneeRole ?? updated.assigneeRole,
        `[${updated.displayKey}] Moved to ${status}`,
        updated.linkedFilePaths[0],
        { taskId: updated.id, displayKey: updated.displayKey, status },
      );
    } catch {
      // Non-fatal in minimal test mocks
    }
  }

  private async requireProject(projectId: string): Promise<FactoryProject> {
    const project = await this.persistence.getProject(projectId);
    if (!project) {
      throw new Error(`Software Factory project "${projectId}" was not found.`);
    }
    return project;
  }
}
