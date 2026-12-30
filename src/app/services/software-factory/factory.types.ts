export const FACTORY_DEFAULT_MODEL_ID = 'litert-gemma-4-e4b-it';
export const FACTORY_E2B_MODEL_ID = 'litert-gemma-4-e2b-it';
export const FACTORY_DEFAULT_BRIDGE_URL = 'http://localhost:8080';

export type FactoryRole =
  | 'business_analyst'
  | 'product_manager'
  | 'architect'
  | 'engineer'
  | 'qa_engineer';

export type FactoryPhase =
  | 'idle'
  | 'requirements'
  | 'architecture'
  | 'plan_gate'
  | 'tdd_specs'
  | 'coding'
  | 'verification'
  | 'documentation'
  | 'completed';

export type FactoryPreset = 'quick' | 'standard';

export type FactoryComputeMode = 'auto' | 'offline' | 'sandbox';

export type FactoryProjectStatus =
  | 'idle'
  | 'running'
  | 'waiting_plan'
  | 'paused'
  | 'completed'
  | 'error';

export type FactoryArtifactKind =
  | 'prd'
  | 'blueprint_dag'
  | 'qa_report'
  | 'readme'
  | 'chat_compaction_ba'
  | 'chat_compaction_pm';

export type FactoryChatChannel = 'business_analyst' | 'product_manager' | 'pipeline';

export interface FactoryChatCompactionArtifact {
  readonly channel: FactoryChatChannel;
  readonly summary: string;
  readonly compactedUpToMessageId: string;
  readonly compactedCount: number;
  readonly updatedAt: number;
}

export type FactoryAstStatus = 'pending' | 'valid' | 'syntax_error';

export type FactoryEpisodicNoteKind = 'decision' | 'bug_lesson' | 'constraint' | 'customer_instruction';

export type FactoryTaskStatus =
  | 'backlog'
  | 'todo'
  | 'in_progress'
  | 'in_review'
  | 'done'
  | 'blocked';

export type FactoryTaskPriority = 'high' | 'medium' | 'low';

export interface FactoryTaskRecord {
  readonly id: string;
  readonly projectId: string;
  readonly displayKey: string;
  readonly title: string;
  readonly description: string;
  readonly status: FactoryTaskStatus;
  readonly priority: FactoryTaskPriority;
  readonly assigneeRole: FactoryRole;
  readonly phase: FactoryPhase;
  readonly linkedFilePaths: readonly string[];
  readonly dependsOnTaskIds: readonly string[];
  readonly acceptanceCriteria: readonly string[];
  readonly qaAttempts: number;
  readonly lastAgentNote?: string;
  readonly position: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export type FactoryMessageSender =
  | 'customer'
  | 'business_analyst'
  | 'product_manager'
  | 'architect'
  | 'engineer'
  | 'qa_engineer'
  | 'system';

export type FactoryMessageIntent =
  | 'brief'
  | 'clarification'
  | 'change_request'
  | 'status'
  | 'plan_delta'
  | 'delivery'
  | 'prd_draft'
  | 'prd_approved'
  | 'prd_revision'
  | 'architecture_plan'
  | 'task_breakdown'
  | 'tdd_specs'
  | 'code_update'
  | 'qa_report'
  | 'checkpoint';

export interface FactoryMessageToolCall {
  readonly id: string;
  readonly tool: string;
  readonly label: string;
  readonly state: 'input-available' | 'output-available' | 'output-error';
  readonly input?: unknown;
  readonly output?: unknown;
  readonly errorText?: string;
  readonly durationMs?: number;
}

export interface FactoryMessageTaskSummary {
  readonly displayKey: string;
  readonly title: string;
  readonly status: FactoryTaskStatus;
  readonly priority: FactoryTaskPriority;
  readonly filePaths: readonly string[];
}

export interface FactoryMessageFileArtifact {
  readonly path: string;
  readonly language: string;
  readonly astStatus: FactoryAstStatus;
  readonly verified: boolean;
  readonly action: 'created' | 'patched';
}

export interface FactoryMessageMeta {
  readonly prdDraft?: FactoryPrdArtifact;
  readonly prdStatus?: 'draft' | 'approved' | 'revision_requested';
  readonly requirementFolder?: string;
  readonly researchSources?: readonly string[];
  readonly toolCalls?: readonly FactoryMessageToolCall[];
  readonly blueprintSummary?: FactoryBlueprintDag;
  readonly taskItems?: readonly FactoryMessageTaskSummary[];
  readonly fileArtifacts?: readonly FactoryMessageFileArtifact[];
  readonly qaSummary?: FactoryQaReportArtifact;
  readonly checkpointPhase?: FactoryPhase;
  readonly traceId?: string;
  readonly tokensGenerated?: number;
  readonly durationMs?: number;
  readonly modelId?: string;
}

export type FactoryTraceStatus = 'running' | 'success' | 'error' | 'aborted' | 'skipped';

export type FactoryTraceSpanKind =
  | 'capability_hydration'
  | 'context_pack'
  | 'research_tool'
  | 'rlm_inspect'
  | 'llm_turn'
  | 'file_op'
  | 'verification'
  | 'guardrail'
  | 'checkpoint';

export interface FactoryTraceSpan {
  readonly id: string;
  readonly parentSpanId?: string;
  readonly kind: FactoryTraceSpanKind;
  readonly name: string;
  readonly role?: FactoryRole;
  readonly phase?: FactoryPhase;
  readonly status: FactoryTraceStatus;
  readonly startedAt: string;
  readonly endedAt?: string;
  readonly durationMs?: number;
  readonly input?: unknown;
  readonly output?: unknown;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly error?: string;
}

export interface FactoryTrace {
  readonly id: string;
  readonly projectId: string;
  readonly name: string;
  readonly phase: FactoryPhase;
  readonly role: FactoryRole | null;
  readonly status: FactoryTraceStatus;
  readonly startedAt: string;
  readonly endedAt?: string;
  readonly durationMs?: number;
  readonly modelId?: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly rlmDepth?: number;
  readonly input?: unknown;
  readonly output?: unknown;
  readonly error?: string;
  readonly spans: readonly FactoryTraceSpan[];
}

export interface FactoryMessageRecord {
  readonly id: string;
  readonly projectId: string;
  readonly channel?: FactoryChatChannel;
  readonly sender: FactoryMessageSender;
  readonly intent?: FactoryMessageIntent;
  readonly content: string;
  readonly linkedTaskIds: readonly string[];
  readonly meta?: FactoryMessageMeta;
  readonly createdAt: number;
}

export type FactoryAstSymbolKind = 'function' | 'class' | 'interface' | 'type' | 'export';

export type FactoryAstRelation = 'IMPORTS' | 'CALLS' | 'IMPLEMENTS' | 'EXTENDS';

export type FactoryCapabilityKind = 'tool' | 'skill' | 'rule';

export type FactoryCapabilityRelation =
  | 'REQUIRES'
  | 'APPLIES_TO'
  | 'DEPENDS_ON'
  | 'CONFLICTS_WITH'
  | 'SIMILAR_TO'
  | 'COMPOSE_WITH';

export const FACTORY_PHASE_LABELS: Readonly<Record<FactoryPhase, string>> = {
  idle: 'Idle',
  requirements: 'Requirements (PRD)',
  architecture: 'Architecture Blueprint',
  plan_gate: 'Plan Review Gate',
  tdd_specs: 'TDD Test Specs',
  coding: 'Coding',
  verification: 'Verification & QA',
  documentation: 'Documentation',
  completed: 'Completed',
};

export const FACTORY_ROLES: readonly FactoryRole[] = [
  'business_analyst',
  'product_manager',
  'architect',
  'engineer',
  'qa_engineer',
];

export const FACTORY_ROLE_LABELS: Readonly<Record<FactoryRole, string>> = {
  business_analyst: 'Business Analyst',
  product_manager: 'Product Manager',
  architect: 'Architect',
  engineer: 'Engineer',
  qa_engineer: 'QA Engineer',
};

export interface FactoryAgentPromptSection {
  readonly id: string;
  readonly title: string;
  readonly phase: FactoryPhase;
  readonly description: string;
  readonly prompt: string;
}

export interface FactoryAgentProfile {
  readonly role: FactoryRole;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly stage: string;
  readonly handoffs: readonly string[];
  readonly defaultModelId: string;
  readonly maxContextTokens: number;
  readonly activeInputBudget: number;
  readonly capabilityTokenBudget: number;
  readonly prompts: readonly FactoryAgentPromptSection[];
}

export interface FactoryProject {
  readonly id: string;
  readonly title: string;
  readonly brief: string;
  readonly preset: FactoryPreset;
  readonly modelId: string;
  readonly computeMode: FactoryComputeMode;
  readonly status: FactoryProjectStatus;
  readonly currentPhase: FactoryPhase;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface FactoryProjectPage {
  readonly items: readonly FactoryProject[];
  readonly totalCount: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface FactoryCheckpointRecord {
  readonly id: string;
  readonly projectId: string;
  readonly phase: FactoryPhase;
  readonly nodeId: string | null;
  readonly state: Record<string, unknown>;
  readonly createdAt: number;
}

export interface FactoryArtifactRecord {
  readonly id: string;
  readonly projectId: string;
  readonly kind: FactoryArtifactKind;
  readonly version: number;
  readonly content: Record<string, unknown>;
  readonly createdAt: number;
}

export interface FactoryFileRecord {
  readonly id: string;
  readonly projectId: string;
  readonly path: string;
  readonly language: string;
  readonly content: string;
  readonly astStatus: FactoryAstStatus;
  readonly verified: boolean;
  readonly updatedAt: number;
}

export interface FactoryBlueprintFileNode {
  readonly path: string;
  readonly language: string;
  readonly purpose: string;
  readonly dependencies: readonly string[];
  readonly exports?: readonly string[];
}

export interface FactoryBlueprintDag {
  readonly files: readonly FactoryBlueprintFileNode[];
  readonly interfaces: readonly string[];
  readonly verificationCommand: string;
  readonly decisions: readonly string[];
}

export interface FactoryEpisodicNote {
  readonly id: string;
  readonly projectId: string;
  readonly kind: FactoryEpisodicNoteKind;
  readonly summary: string;
  readonly importance: number;
  readonly createdAt: number;
  readonly lastUsedAt: number;
}

export interface FactoryEpisodicNoteInput {
  readonly id?: string;
  readonly projectId: string;
  readonly kind: FactoryEpisodicNoteKind;
  readonly summary: string;
  readonly importance?: number;
  readonly createdAt?: number;
  readonly lastUsedAt?: number;
  readonly embedding?: readonly number[];
}

export interface FactoryEpisodicSearchHit {
  readonly note: FactoryEpisodicNote;
  readonly score: number;
}

export interface FactoryPrdArtifact {
  readonly goals: readonly string[];
  readonly userStories: readonly string[];
  readonly acceptanceCriteria: readonly string[];
  readonly constraints: readonly string[];
  readonly clarifyingQuestions?: readonly string[];
}

export interface FactoryQaRuntimeCheckResult {
  readonly ok: boolean;
  readonly entryPath: string | null;
  readonly errors: readonly string[];
  readonly consoleErrors: readonly string[];
  readonly renderSummary?: string;
  readonly durationMs: number;
}

export interface FactoryQaReportArtifact {
  readonly tier: FactoryComputeTier;
  readonly status: FactoryVerificationStatus;
  readonly verified: boolean;
  readonly exitCode: number | null;
  readonly attempts: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly digest?: FactoryLogDigestResult;
  readonly runtimeCheck?: FactoryQaRuntimeCheckResult;
  readonly fallbackReason?: string;
  readonly haltedReason?: string;
  readonly updatedAt: number;
}

export type FactoryPauseStage = 'dev_self_check' | 'qa_verification';

export interface FactoryOrchestratorCheckpointState {
  readonly prd?: FactoryPrdArtifact;
  readonly blueprint?: FactoryBlueprintDag;
  readonly requirementFolder?: string;
  readonly nextTestIndex?: number;
  readonly tddSpecsGenerated?: boolean;
  readonly nextFileIndex: number;
  readonly activeTaskIndex?: number;
  readonly activeTaskId?: string;
  readonly pausedStage?: FactoryPauseStage;
  readonly devFixAttempts?: number;
  readonly qaAttempts: number;
  readonly pendingDeveloperFix?: boolean;
  readonly lastFailureSummary?: string;
  readonly lastFailurePointers?: readonly string[];
  readonly lastDeveloperNote?: string;
  readonly lastQaDigest?: FactoryLogDigestResult;
  readonly lastQaStderr?: string;
  readonly qaReport?: FactoryQaReportArtifact;
  readonly pauseReason?: string;
  readonly lastError?: string;
  /** Serializable XState v5 snapshot for the dev-fix statechart. */
  readonly devFixSnapshot?: unknown;
  /** Last verified good content per workspace-relative file path for rollback. */
  readonly lastKnownGood?: Readonly<Record<string, string>>;
}

export type FactoryOrchestratorEventKind =
  | 'phase_changed'
  | 'role_changed'
  | 'turn_started'
  | 'turn_completed'
  | 'rlm_inspected'
  | 'file_written'
  | 'file_patched'
  | 'plan_gate_waiting'
  | 'plan_approved'
  | 'plan_revision_requested'
  | 'verification_started'
  | 'verification_finished'
  | 'guardrail_nudge'
  | 'guardrail_pause'
  | 'task_created'
  | 'task_updated'
  | 'task_moved'
  | 'pm_message'
  | 'project_completed'
  | 'project_paused'
  | 'project_error';

export interface FactoryOrchestratorEvent {
  readonly kind: FactoryOrchestratorEventKind;
  readonly projectId: string;
  readonly phase: FactoryPhase;
  readonly role: FactoryRole | null;
  readonly message: string;
  readonly filePath?: string;
  readonly timestamp: number;
  readonly detail?: Readonly<Record<string, unknown>>;
}

export interface FactoryOrchestratorRunOptions {
  /** Optional override to enable prefixCacheKey across sibling Phase 3 file turns (for Phase 6 ablation). */
  readonly enablePrefixCache?: boolean;
  /** Optional AbortSignal to cancel an active run cleanly. */
  readonly signal?: AbortSignal;
  /** Automatically approve Phase 2.5 plan_gate without waiting for human interaction (Phase 6 benchmarks). */
  readonly autoApprovePlanGate?: boolean;
  /** Toggle guarded Depth-1 RLM inspection (true for FULL, false for V3 ablation arm). Defaults to true. */
  readonly rlmEnabled?: boolean;
  /** Legacy toggle for QA-in-the-loop TDD spec generation (disabled by TDD_PHASE_ENABLED = false). */
  readonly tddEnabled?: boolean;
  /** Optional per-turn inference timeout in ms to detect WebGPU hangs. */
  readonly turnTimeoutMs?: number;
  /** Max WebGPU/worker crash auto-recovery attempts per run. Defaults to 2. */
  readonly maxWebGpuRecoveries?: number;
  /** Optional callback invoked whenever WebGPU/worker recovery triggers. */
  readonly onWebGpuRecovery?: (event: { readonly reason: string; readonly attempt: number }) => void;
}

export interface FactoryTurnTelemetry {
  readonly id: string;
  readonly projectId: string;
  readonly phase: FactoryPhase;
  readonly role: FactoryRole;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly prefillMs: number;
  readonly decodeMs: number;
  readonly rlmDepth: number;
  readonly createdAt: number;
}

export interface FactoryZipExportOptions {
  readonly includeMetadata?: boolean;
}

export interface FactoryTokenizerInfo {
  readonly mode: 'fallback' | 'bpe' | 'unigram' | string;
  readonly vocab_size: number;
  readonly special_tokens: number;
}

export type FactoryPackBucket =
  | 'sop'
  | 'core_memory'
  | 'capabilities'
  | 'episodic'
  | 'cheatsheet_cases'
  | 'ast_blueprint'
  | 'working';

export interface FactoryPackItem {
  readonly id: string;
  readonly bucket: FactoryPackBucket;
  readonly content: string;
  readonly priority?: number;
  readonly required?: boolean;
}

export interface FactoryPackRequest {
  readonly max_tokens?: number;
  readonly items: readonly FactoryPackItem[];
  readonly truncation_marker?: string;
}

export interface FactoryPackedSection {
  readonly bucket: FactoryPackBucket;
  readonly content: string;
  readonly tokens: number;
  readonly included_ids: readonly string[];
}

export interface FactoryPackResult {
  readonly prompt: string;
  readonly sections: readonly FactoryPackedSection[];
  readonly total_tokens: number;
  readonly max_tokens: number;
  readonly bucket_tokens: Readonly<Record<string, number>>;
  readonly dropped_ids: readonly string[];
  readonly truncated_ids: readonly string[];
}

export interface FactoryRankedEntry {
  readonly id: string;
  readonly rank: number;
  readonly score?: number;
}

export interface FactorySalienceEntry {
  readonly id: string;
  readonly importance: number;
  readonly last_used_at: number;
  readonly relevance?: number;
}

export interface FactoryRrfRequest {
  readonly k?: number;
  readonly vector_weight?: number;
  readonly fts_weight?: number;
  readonly salience_weight?: number;
  readonly now_ms?: number;
  readonly half_life_ms?: number;
  readonly vector_ranks?: readonly FactoryRankedEntry[];
  readonly fts_ranks?: readonly FactoryRankedEntry[];
  readonly salience?: readonly FactorySalienceEntry[];
  readonly limit?: number;
}

export interface FactoryRrfScoredItem {
  readonly id: string;
  readonly score: number;
  readonly vector_rank: number | null;
  readonly fts_rank: number | null;
  readonly salience_multiplier: number;
}

export type FactoryPredicateOp = 'eq' | 'neq' | 'in' | 'has';

export interface FactoryCapabilityPredicate {
  readonly key: string;
  readonly op: FactoryPredicateOp;
  readonly value: unknown;
}

export interface FactoryCapabilityNodeInput {
  readonly id: string;
  readonly kind: FactoryCapabilityKind;
  readonly name: string;
  readonly token_cost: number;
  readonly rrf_score: number;
  readonly preconditions: readonly FactoryCapabilityPredicate[];
  readonly enabled?: boolean;
}

export interface FactoryCapabilityEdgeInput {
  readonly source_id: string;
  readonly target_id: string;
  readonly relation: FactoryCapabilityRelation;
  readonly weight?: number;
}

export interface FactoryGateContext {
  readonly phase: FactoryPhase | string;
  readonly role: FactoryRole | string;
  readonly language?: string | null;
  readonly compute_mode: FactoryComputeMode | string;
  readonly flags?: readonly string[];
  readonly extra?: Readonly<Record<string, unknown>>;
}

export interface FactoryCapabilityGateRequest {
  readonly context: FactoryGateContext;
  readonly nodes: readonly FactoryCapabilityNodeInput[];
  readonly edges: readonly FactoryCapabilityEdgeInput[];
  readonly token_budget?: number;
}

export interface FactoryCapabilityGateResult {
  readonly selected_ids: readonly string[];
  readonly hydrated_dependency_ids: readonly string[];
  readonly pruned_by_precondition: readonly string[];
  readonly pruned_by_conflict: readonly string[];
  readonly pruned_by_budget: readonly string[];
  readonly total_tokens: number;
  readonly token_budget: number;
}

export type FactoryRlmQuery =
  | {
      readonly kind: 'find_symbol';
      readonly pattern: string;
      readonly file_path?: string;
      readonly symbol_kind?: FactoryAstSymbolKind;
      readonly limit?: number;
    }
  | {
      readonly kind: 'get_edges';
      readonly symbol_id: string;
      readonly relation?: FactoryAstRelation;
      readonly limit?: number;
    }
  | {
      readonly kind: 'read_file_slice';
      readonly file_path: string;
      readonly start_line: number;
      readonly end_line: number;
    }
  | {
      readonly kind: 'read_only_sql';
      readonly sql: string;
      readonly limit?: number;
    };

export interface FactoryDepthGateRequest {
  readonly current_depth: number;
  readonly project_id: string;
  readonly query: FactoryRlmQuery;
}

export interface FactoryValidatedSqlPlan {
  readonly allowed: boolean;
  readonly next_depth: number;
  readonly max_output_tokens: number;
  readonly sql: string | null;
  readonly params: readonly unknown[];
  readonly reason: string | null;
}

export interface FactoryRlmCappedOutput {
  readonly content: string;
  readonly tokens: number;
  readonly truncated: boolean;
}

export interface FactoryRlmExecResult {
  readonly allowed: boolean;
  readonly nextDepth: number;
  readonly content: string;
  readonly tokens: number;
  readonly truncated: boolean;
  readonly rowCount: number;
  readonly reason: string | null;
}

export interface FactoryLogDigestRequest {
  readonly stdout?: string;
  readonly stderr?: string;
  readonly max_tokens?: number;
}

export interface FactoryLogDigestResult {
  readonly digest: string;
  readonly tokens: number;
  readonly file_pointers: readonly string[];
  readonly error_line_count: number;
  readonly truncated: boolean;
}

export interface FactoryAstSymbolRecord {
  readonly id: string;
  readonly projectId: string;
  readonly filePath: string;
  readonly symbolName: string;
  readonly symbolKind: FactoryAstSymbolKind;
  readonly signature: string;
  readonly startLine: number;
  readonly endLine: number;
}

export interface FactoryAstEdgeRecord {
  readonly projectId: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly relation: FactoryAstRelation;
}

export interface FactoryAstSyntaxError {
  readonly filePath: string;
  readonly line: number;
  readonly column: number;
  readonly kind: 'ERROR' | 'MISSING';
  readonly message: string;
  readonly snippet: string;
}

export interface FactoryAstIndexResult {
  readonly projectId: string;
  readonly filesIndexed: number;
  readonly symbolCount: number;
  readonly edgeCount: number;
  readonly syntaxErrorFiles: readonly string[];
  readonly syntaxErrors?: readonly FactoryAstSyntaxError[];
  readonly durationMs: number;
}

export interface FactoryAstSearchHit {
  readonly symbol: FactoryAstSymbolRecord;
  readonly score: number;
  readonly edges: readonly FactoryAstEdgeRecord[];
}

export interface FactoryCapabilityHydratedNode {
  readonly id: string;
  readonly kind: FactoryCapabilityKind;
  readonly name: string;
  readonly description: string;
  readonly payload: Record<string, unknown>;
  readonly tokenCost: number;
  readonly score: number;
  readonly hydratedViaDependency: boolean;
}

export interface FactoryCapabilityHydrationResult {
  readonly nodes: readonly FactoryCapabilityHydratedNode[];
  readonly totalTokens: number;
  readonly tokenBudget: number;
  readonly prunedByPrecondition: readonly string[];
  readonly prunedByConflict: readonly string[];
  readonly prunedByBudget: readonly string[];
  readonly durationMs: number;
}

export type FactoryCapabilitySource = 'builtin' | 'user';

export interface FactoryCapabilityNodeRecord {
  readonly id: string;
  readonly kind: FactoryCapabilityKind;
  readonly name: string;
  readonly description: string;
  readonly payload: Record<string, unknown>;
  readonly preconditions: readonly FactoryCapabilityPredicate[];
  readonly tokenCost: number;
  readonly enabled: boolean;
  readonly tags: readonly string[];
  readonly source: FactoryCapabilitySource;
  readonly isCustomized: boolean;
  readonly updatedAt: number;
}

export interface FactoryCapabilityEdgeRecord {
  readonly sourceId: string;
  readonly targetId: string;
  readonly relation: FactoryCapabilityRelation;
  readonly weight: number;
}

export interface FactoryCapabilityGraphSnapshot {
  readonly nodes: readonly FactoryCapabilityNodeRecord[];
  readonly edges: readonly FactoryCapabilityEdgeRecord[];
}

export interface FactoryAgentCapabilityNodeRecord extends FactoryCapabilityNodeRecord {
  readonly role: FactoryRole;
  readonly agentSource: FactoryCapabilitySource;
  readonly attachedRoles: readonly FactoryRole[];
  readonly cascadedDisabled: boolean;
  readonly disabledByParentIds: readonly string[];
}

export interface FactoryAgentCapabilityGraphSnapshot {
  readonly role: FactoryRole;
  readonly nodes: readonly FactoryAgentCapabilityNodeRecord[];
  readonly edges: readonly FactoryCapabilityEdgeRecord[];
  readonly catalogNodes: readonly FactoryCapabilityNodeRecord[];
  readonly roleUsageMap: Readonly<Record<string, readonly FactoryRole[]>>;
}

export interface FactorySkillIndexEntry {
  readonly id: string;
  readonly name: string;
  readonly kind: FactoryCapabilityKind;
  readonly description: string;
  readonly tokenCost: number;
  readonly childIds: readonly string[];
}

export interface FactoryLoadedSkillResult {
  readonly loadedNodes: readonly FactoryCapabilityHydratedNode[];
  readonly unlockedChildren: readonly FactorySkillIndexEntry[];
  readonly totalTokens: number;
}

export interface FactoryCapabilityNodeUpsertInput {
  readonly id: string;
  readonly kind: FactoryCapabilityKind;
  readonly name: string;
  readonly description: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly preconditions: readonly FactoryCapabilityPredicate[];
  readonly tokenCost?: number;
  readonly enabled?: boolean;
  readonly tags?: readonly string[];
  readonly source?: FactoryCapabilitySource;
  readonly isCustomized?: boolean;
}

export interface FactoryCapabilitySeedNode {
  readonly id: string;
  readonly kind: FactoryCapabilityKind;
  readonly name: string;
  readonly description: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly preconditions: readonly FactoryCapabilityPredicate[];
  readonly tags?: readonly string[];
  readonly enabled?: boolean;
  readonly fallbackTokenCost?: number;
}

export interface FactoryCapabilitySeedEdge {
  readonly sourceId: string;
  readonly targetId: string;
  readonly relation: FactoryCapabilityRelation;
  readonly weight?: number;
}

export interface FactoryCapabilitySeedResult {
  readonly seededNodes: number;
  readonly seededEdges: number;
  readonly alreadySeeded: boolean;
}

export interface FactoryDocChunkInput {
  readonly url: string;
  readonly title: string;
  readonly chunkIndex: number;
  readonly content: string;
  readonly embedding?: readonly number[];
}

export interface FactoryDocRecord {
  readonly id: string;
  readonly projectId: string;
  readonly url: string;
  readonly title: string;
  readonly chunkIndex: number;
  readonly content: string;
  readonly tokenCount: number;
  readonly createdAt: number;
}

export interface FactoryDocSearchHit {
  readonly doc: FactoryDocRecord;
  readonly score: number;
}

export type SandboxBridgeStatus =
  | 'unknown'
  | 'disconnected'
  | 'reachable_no_sandbox'
  | 'ready';

export type SandboxServiceState =
  | 'not_installed'
  | 'installing'
  | 'running'
  | 'starting'
  | 'stopped'
  | 'unhealthy'
  | 'error';

export interface SandboxServiceInfo {
  readonly id: string;
  readonly displayName: string;
  readonly state: SandboxServiceState;
  readonly proxyPath: string;
  readonly supportsWebsocket: boolean;
}

export interface SandboxHealthSummary {
  readonly status: SandboxBridgeStatus;
  readonly bridgeUrl: string;
  readonly dockerConnected: boolean;
  readonly services: readonly SandboxServiceInfo[];
  readonly opensandboxReady: boolean;
  readonly crawl4aiReady: boolean;
  readonly searxngReady: boolean;
  readonly checkedAt: number;
  readonly error?: string;
}

export interface SandboxSessionInfo {
  readonly projectId: string;
  readonly sandboxId: string;
  readonly image: string;
  readonly createdAt: number;
  readonly lastUsedAt: number;
  readonly execdToken?: string;
}

export interface SandboxCommandChunk {
  readonly stream: 'stdout' | 'stderr' | 'status';
  readonly data: string;
  readonly timestamp: number;
}

export interface SandboxCommandOptions {
  readonly workdir?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly onChunk?: (chunk: SandboxCommandChunk) => void;
  readonly imageOverride?: string;
}

export interface SandboxCommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
  readonly timedOut?: boolean;
  readonly sandboxId: string;
}

export interface SandboxPtyOptions {
  readonly command?: string;
  readonly workdir?: string;
  readonly cols?: number;
  readonly rows?: number;
  readonly imageOverride?: string;
}

export interface SandboxPtySession {
  readonly sandboxId: string;
  readonly isOpen: () => boolean;
  sendInput(data: string): void;
  resize(cols: number, rows: number): void;
  onData(listener: (chunk: string) => void): () => void;
  onClose(listener: (code: number, reason: string) => void): () => void;
  close(): void;
}

export interface SandboxSearchResult {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
  readonly engine?: string;
}

export interface SandboxCrawlResult {
  readonly url: string;
  readonly title: string;
  readonly markdown: string;
  readonly success: boolean;
  readonly error?: string;
}

export type FactoryComputeTier = 'tier1_ast' | 'tier1_pyodide' | 'tier2_sandbox' | 'webcontainer';

export type FactoryVerificationStatus = 'verified' | 'ast_only' | 'failed' | 'error';

export interface FactoryVerificationRequest {
  readonly projectId: string;
  readonly files: readonly Pick<FactoryFileRecord, 'path' | 'language' | 'content'>[];
  readonly command?: string;
  readonly computeMode: FactoryComputeMode;
  readonly imageOverride?: string;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly onChunk?: (chunk: SandboxCommandChunk) => void;
}

export interface FactoryVerificationResult {
  readonly tier: FactoryComputeTier;
  readonly status: FactoryVerificationStatus;
  readonly verified: boolean;
  readonly exitCode: number | null;
  /** Raw exit code of the compiler/test command before runtime-preview check folding. */
  readonly commandExitCode?: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
  readonly syntaxErrorFiles: readonly string[];
  readonly digest?: FactoryLogDigestResult;
  readonly runtimeCheck?: FactoryQaRuntimeCheckResult;
  readonly fallbackReason?: string;
  readonly error?: string;
}

export type FactoryWorkerRequest =
  | { readonly id: number; readonly type: 'factoryPing' }
  | {
      readonly id: number;
      readonly type: 'factoryUpsertProject';
      readonly payload: { readonly project: FactoryProject };
    }
  | {
      readonly id: number;
      readonly type: 'factoryListProjects';
      readonly payload: { readonly search?: string; readonly page: number; readonly pageSize: number };
    }
  | {
      readonly id: number;
      readonly type: 'factoryGetProject';
      readonly payload: { readonly id: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryDeleteProject';
      readonly payload: { readonly id: string };
    }
  | {
      readonly id: number;
      readonly type: 'factorySaveCheckpoint';
      readonly payload: { readonly record: FactoryCheckpointRecord };
    }
  | {
      readonly id: number;
      readonly type: 'factoryGetLatestCheckpoint';
      readonly payload: { readonly projectId: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryListCheckpoints';
      readonly payload: { readonly projectId: string; readonly limit?: number };
    }
  | {
      readonly id: number;
      readonly type: 'factoryUpsertArtifact';
      readonly payload: { readonly artifact: FactoryArtifactRecord };
    }
  | {
      readonly id: number;
      readonly type: 'factoryListArtifacts';
      readonly payload: { readonly projectId: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryUpsertFile';
      readonly payload: { readonly file: FactoryFileRecord };
    }
  | {
      readonly id: number;
      readonly type: 'factoryListFiles';
      readonly payload: { readonly projectId: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryDeleteFile';
      readonly payload: { readonly projectId: string; readonly path: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryRecordTurnMetric';
      readonly payload: { readonly metric: FactoryTurnTelemetry };
    }
  | {
      readonly id: number;
      readonly type: 'factoryListTurnMetrics';
      readonly payload: { readonly projectId: string; readonly limit?: number };
    }
  | {
      readonly id: number;
      readonly type: 'factoryLoadTokenizer';
      readonly payload: { readonly rawJson: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryCountTokens';
      readonly payload: { readonly text: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryPackContext';
      readonly payload: FactoryPackRequest;
    }
  | {
      readonly id: number;
      readonly type: 'factoryDigestLog';
      readonly payload: FactoryLogDigestRequest;
    }
  | {
      readonly id: number;
      readonly type: 'factoryIndexFileAst';
      readonly payload: {
        readonly projectId: string;
        readonly file: Pick<FactoryFileRecord, 'path' | 'language' | 'content'>;
        readonly embeddings?: Readonly<Record<string, readonly number[]>>;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryIndexProjectAst';
      readonly payload: {
        readonly projectId: string;
        readonly files?: readonly Pick<FactoryFileRecord, 'path' | 'language' | 'content'>[];
        readonly embeddings?: Readonly<Record<string, readonly number[]>>;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factorySearchAstHybrid';
      readonly payload: {
        readonly projectId: string;
        readonly query: string;
        readonly queryEmbedding?: readonly number[];
        readonly limit?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryHydrateCapabilities';
      readonly payload: {
        readonly query: string;
        readonly queryEmbedding?: readonly number[];
        readonly context: FactoryGateContext;
        readonly tokenBudget?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factorySeedCapabilities';
      readonly payload?: {
        readonly force?: boolean;
        readonly nodes?: readonly FactoryCapabilitySeedNode[];
        readonly edges?: readonly FactoryCapabilitySeedEdge[];
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryListCapabilities';
    }
  | {
      readonly id: number;
      readonly type: 'factoryUpsertCapabilityNode';
      readonly payload: { readonly node: FactoryCapabilityNodeUpsertInput };
    }
  | {
      readonly id: number;
      readonly type: 'factoryDeleteCapabilityNode';
      readonly payload: { readonly id: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryToggleCapabilityNode';
      readonly payload: { readonly id: string; readonly enabled: boolean };
    }
  | {
      readonly id: number;
      readonly type: 'factoryUpsertCapabilityEdge';
      readonly payload: { readonly edge: FactoryCapabilityEdgeRecord };
    }
  | {
      readonly id: number;
      readonly type: 'factoryDeleteCapabilityEdge';
      readonly payload: {
        readonly sourceId: string;
        readonly targetId: string;
        readonly relation: FactoryCapabilityRelation;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryResetBuiltinCapabilities';
      readonly payload?: { readonly nodeId?: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryListAgentCapabilities';
      readonly payload: { readonly role: FactoryRole };
    }
  | {
      readonly id: number;
      readonly type: 'factoryAttachCapabilityToAgent';
      readonly payload: {
        readonly role: FactoryRole;
        readonly nodeId: string;
        readonly enabled?: boolean;
        readonly source?: FactoryCapabilitySource;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryDetachCapabilityFromAgent';
      readonly payload: { readonly role: FactoryRole; readonly nodeId: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryToggleAgentCapability';
      readonly payload: { readonly role: FactoryRole; readonly nodeId: string; readonly enabled: boolean };
    }
  | {
      readonly id: number;
      readonly type: 'factoryUpsertAgentCapabilityEdge';
      readonly payload: { readonly role: FactoryRole; readonly edge: FactoryCapabilityEdgeRecord };
    }
  | {
      readonly id: number;
      readonly type: 'factoryDeleteAgentCapabilityEdge';
      readonly payload: {
        readonly role: FactoryRole;
        readonly sourceId: string;
        readonly targetId: string;
        readonly relation: FactoryCapabilityRelation;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryResetAgentCapabilities';
      readonly payload: { readonly role: FactoryRole };
    }
  | {
      readonly id: number;
      readonly type: 'factoryLoadAgentSkills';
      readonly payload: { readonly role: FactoryRole; readonly skillIds: readonly string[] };
    }
  | {
      readonly id: number;
      readonly type: 'factoryUpsertCapabilityEmbeddings';
      readonly payload: {
        readonly embeddings: Readonly<Record<string, readonly number[]>>;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryExecuteRlmQuery';
      readonly payload: FactoryDepthGateRequest;
    }
  | {
      readonly id: number;
      readonly type: 'factoryUpsertDocs';
      readonly payload: {
        readonly projectId: string;
        readonly chunks: readonly FactoryDocChunkInput[];
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryListDocs';
      readonly payload: {
        readonly projectId: string;
        readonly url?: string;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryDeleteDocs';
      readonly payload: {
        readonly projectId: string;
        readonly url?: string;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factorySearchDocsHybrid';
      readonly payload: {
        readonly projectId: string;
        readonly query: string;
        readonly queryEmbedding?: readonly number[];
        readonly limit?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryUpsertEpisodicNote';
      readonly payload: { readonly note: FactoryEpisodicNoteInput };
    }
  | {
      readonly id: number;
      readonly type: 'factoryListEpisodicNotes';
      readonly payload: { readonly projectId: string; readonly limit?: number };
    }
  | {
      readonly id: number;
      readonly type: 'factorySearchEpisodicNotes';
      readonly payload: {
        readonly projectId: string;
        readonly query: string;
        readonly queryEmbedding?: readonly number[];
        readonly limit?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryTouchEpisodicNotes';
      readonly payload: {
        readonly projectId: string;
        readonly ids: readonly string[];
        readonly usedAt?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryGetCoreProjectBlocks';
      readonly payload: { readonly projectId: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryUpsertCoreProjectBlock';
      readonly payload: {
        readonly projectId: string;
        readonly label: 'project_brief' | 'architecture_contracts' | 'conventions_pitfalls';
        readonly content: string;
        readonly charLimit?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryReconcileMem0';
      readonly payload: {
        readonly projectId: string;
        readonly facts: readonly {
          readonly text: string;
          readonly scope: 'user' | 'persona' | 'thread';
          readonly tags: readonly string[];
        }[];
        readonly triplets: readonly {
          readonly source: string;
          readonly sourceType: string;
          readonly relation: string;
          readonly target: string;
          readonly targetType: string;
          readonly scope: 'user' | 'persona' | 'thread';
        }[];
        readonly importance?: number;
        readonly phase?: string;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factorySearchProjectMemory';
      readonly payload: {
        readonly projectId: string;
        readonly query: string;
        readonly queryEmbedding?: readonly number[];
        readonly limit?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryGetProjectMemorySnapshot';
      readonly payload: { readonly projectId: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryUpsertBenchmarkRun';
      readonly payload: { readonly run: FactoryBenchmarkRunRecord };
    }
  | {
      readonly id: number;
      readonly type: 'factoryListBenchmarkRuns';
      readonly payload?: { readonly limit?: number };
    }
  | {
      readonly id: number;
      readonly type: 'factoryGetBenchmarkRun';
      readonly payload: { readonly id: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryDeleteBenchmarkRun';
      readonly payload: { readonly id: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryUpsertBenchmarkResult';
      readonly payload: { readonly result: FactoryBenchmarkResultRecord };
    }
  | {
      readonly id: number;
      readonly type: 'factoryListBenchmarkResults';
      readonly payload: { readonly runId: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryUpsertTask';
      readonly payload: { readonly task: FactoryTaskRecord };
    }
  | {
      readonly id: number;
      readonly type: 'factoryUpsertTasks';
      readonly payload: { readonly tasks: readonly FactoryTaskRecord[] };
    }
  | {
      readonly id: number;
      readonly type: 'factoryListTasks';
      readonly payload: { readonly projectId: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryUpdateTaskStatus';
      readonly payload: {
        readonly id: string;
        readonly status: FactoryTaskStatus;
        readonly assigneeRole?: FactoryRole;
        readonly lastAgentNote?: string;
        readonly qaAttempts?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryDeleteTask';
      readonly payload: { readonly id: string };
    }
  | {
      readonly id: number;
      readonly type: 'factoryAppendMessage';
      readonly payload: { readonly message: FactoryMessageRecord };
    }
  | {
      readonly id: number;
      readonly type: 'factoryListMessages';
      readonly payload: {
        readonly projectId: string;
        readonly limit?: number;
        readonly channel?: FactoryChatChannel;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryGetCheatsheet';
      readonly payload: { readonly projectId: string };
    }
  | {
      readonly id: number;
      readonly type: 'factorySaveCheatsheetVersion';
      readonly payload: {
        readonly projectId: string;
        readonly candidateMd: string;
        readonly taskId?: string;
        readonly verifierStatus?: 'pass' | 'recovered' | 'fail';
        readonly maxTokens?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryBuildCuratorInput';
      readonly payload: {
        readonly currentCheatsheetMd: string;
        readonly taskTitle: string;
        readonly targetFile: string;
        readonly verifierStatus: 'pass' | 'recovered' | 'fail';
        readonly verifierDigest: string;
        readonly maxDigestTokens?: number;
        readonly maxCheatsheetTokens?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryRecordMementoCase';
      readonly payload: {
        readonly caseRecord: FactoryMementoCaseInput;
        readonly embedding?: readonly number[];
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryRetrieveMementoCases';
      readonly payload: {
        readonly language: string;
        readonly framework: string;
        readonly query: string;
        readonly errorText?: string;
        readonly isRetry?: boolean;
        readonly queryEmbedding?: readonly number[];
        readonly maxCases?: number;
        readonly maxTokens?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryEvaluateAndPromoteCase';
      readonly payload: {
        readonly caseId: string;
        readonly compilerPassed: boolean;
        readonly testsPassed: boolean;
        readonly observedRetryReduction?: number;
        readonly forbiddenProjectTerms?: readonly string[];
      };
    }
  | {
      readonly id: number;
      readonly type: 'factoryListMementoCases';
      readonly payload?: { readonly language?: string; readonly framework?: string; readonly limit?: number };
    };

export interface FactoryCheatsheetRecord {
  readonly projectId: string;
  readonly contentMd: string;
  readonly tokenCount: number;
  readonly version: number;
  readonly updatedAt: number;
}

export interface FactoryCheatsheetSaveResult {
  readonly ok: boolean;
  readonly cheatsheet: FactoryCheatsheetRecord;
  readonly keptBullets: number;
  readonly droppedDuplicates: number;
  readonly rejectedReason: string | null;
  readonly usedFallbackPrevious: boolean;
}

export type FactoryMementoOutcome = 'pass' | 'recovered' | 'fail';

export interface FactoryMementoCaseInput {
  readonly id?: string;
  readonly language: string;
  readonly framework: string;
  readonly taskKind?: string;
  readonly errorText?: string;
  readonly errorSignature?: string;
  readonly problemSummary: string;
  readonly verifiedSolution: string;
  readonly outcome: FactoryMementoOutcome;
  readonly sourceProjectId?: string;
}

export interface FactoryMementoCaseRecord {
  readonly id: string;
  readonly language: string;
  readonly framework: string;
  readonly taskKind: string;
  readonly errorSignature: string;
  readonly problemSummary: string;
  readonly verifiedSolution: string;
  readonly outcome: FactoryMementoOutcome;
  readonly reuseCount: number;
  readonly qualityScore: number;
  readonly promotedCapabilityId?: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface FactoryMementoSelectedCase {
  readonly id: string;
  readonly score: number;
  readonly role: 'exemplar' | 'error_recovery' | 'anti_pattern';
  readonly outcome: FactoryMementoOutcome;
  readonly errorSignature: string;
  readonly problemSummary: string;
  readonly verifiedSolution: string;
  readonly tokenCost: number;
}

export interface FactoryMementoRetrieveResult {
  readonly selected: readonly FactoryMementoSelectedCase[];
  readonly formattedMd: string;
  readonly totalTokens: number;
  readonly prunedByScope: number;
  readonly prunedByNegativeFilter: number;
}

export interface FactorySkillEvalRecord {
  readonly caseId: string;
  readonly safety: number;
  readonly completeness: number;
  readonly executability: number;
  readonly maintainability: number;
  readonly costAwareness: number;
  readonly compositeScore: number;
  readonly eligibleForPromotion: boolean;
  readonly promotedCapabilityId: string | null;
  readonly rejectionReasons: readonly string[];
  readonly tokenCost: number;
  readonly evaluatedAt: number;
}

export type FactoryAblationArm = 'B1' | 'B2' | 'V3' | 'FULL';

export type FactoryBenchmarkTier = 'tier_a' | 'tier_b';

export type FactoryBenchmarkRuntime = 'node' | 'python';

export type FactoryBenchmarkRunStatus = 'idle' | 'running' | 'paused' | 'completed' | 'error';

export interface FactoryBenchmarkOracleFile {
  readonly path: string;
  readonly language: string;
  readonly content: string;
}

export interface FactoryBenchmarkTask {
  readonly id: string;
  readonly title: string;
  readonly tier: FactoryBenchmarkTier;
  readonly runtime: FactoryBenchmarkRuntime;
  readonly preset: FactoryPreset;
  readonly expectedFileCountRange: readonly [number, number];
  readonly brief: string;
  readonly requiredExports: readonly string[];
  readonly oracleFiles: readonly FactoryBenchmarkOracleFile[];
  readonly oracleCommand: string;
}

export interface FactoryBenchmarkRunConfig {
  readonly modelId: string;
  readonly arms: readonly FactoryAblationArm[];
  readonly taskIds: readonly string[];
  readonly computeMode: FactoryComputeMode;
  readonly enablePrefixCache: boolean;
  readonly recycleEveryNTasks: number;
  readonly turnTimeoutMs: number;
}

export interface FactoryBenchmarkRunRecord {
  readonly id: string;
  readonly title: string;
  readonly status: FactoryBenchmarkRunStatus;
  readonly config: FactoryBenchmarkRunConfig;
  readonly completedCells: number;
  readonly totalCells: number;
  readonly lastError?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface FactoryBenchmarkResultRecord {
  readonly id: string;
  readonly runId: string;
  readonly taskId: string;
  readonly arm: FactoryAblationArm;
  readonly modelId: string;
  readonly projectId: string;
  readonly computeTier: FactoryComputeTier;
  readonly firstPassExitCode: number | null;
  readonly firstPassVerified: boolean;
  readonly finalExitCode: number | null;
  readonly finalVerified: boolean;
  readonly qaAttempts: number;
  readonly crossFileFixAttempted: boolean;
  readonly crossFileFixSucceeded: boolean;
  readonly turnCount: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly maxInputTokens: number;
  readonly tokenBudgetViolations: number;
  readonly rlmCalls: number;
  readonly maxRlmDepth: number;
  readonly webgpuRecoveries: number;
  readonly unrecoveredWebgpuCrashes: number;
  readonly durationMs: number;
  readonly prefillMs: number;
  readonly decodeMs: number;
  readonly filesGenerated: number;
  readonly oracleStdout?: string;
  readonly oracleStderr?: string;
  readonly error?: string;
  readonly completedAt: number;
}

export interface FactoryBenchmarkArmSummary {
  readonly arm: FactoryAblationArm;
  readonly totalTasks: number;
  readonly firstPassCount: number;
  readonly firstPassRate: number;
  readonly finalPassCount: number;
  readonly finalPassRate: number;
  readonly crossFileFixAttempts: number;
  readonly crossFileFixSuccesses: number;
  readonly crossFileFixRate: number;
  readonly avgDurationMs: number;
  readonly maxInputTokens: number;
  readonly tokenBudgetViolations: number;
  readonly totalRlmCalls: number;
  readonly maxRlmDepth: number;
  readonly webgpuRecoveries: number;
  readonly unrecoveredWebgpuCrashes: number;
}

export interface FactoryBenchmarkAcceptanceSummary {
  readonly v3OrFullPass1RatioVsB1: number | null;
  readonly meetsPass1RatioGate: boolean;
  readonly fullVsV3CrossFileFixDelta: number | null;
  readonly fullVsV3LatencyOverheadRatio: number | null;
  readonly meetsRlmLatencyGate: boolean;
  readonly meetsTokenBudgetGate: boolean;
  readonly meetsZeroCrashGate: boolean;
  readonly allGatesPassed: boolean;
}

export interface FactoryBenchmarkReport {
  readonly generatedAt: number;
  readonly run: FactoryBenchmarkRunRecord;
  readonly armSummaries: readonly FactoryBenchmarkArmSummary[];
  readonly acceptance: FactoryBenchmarkAcceptanceSummary;
  readonly results: readonly FactoryBenchmarkResultRecord[];
}

export type FactoryWorkerResponse =
  | { readonly id: number; readonly ok: true; readonly result: unknown }
  | { readonly id: number; readonly ok: false; readonly error: string };
