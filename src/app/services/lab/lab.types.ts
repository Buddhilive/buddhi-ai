import type { OpenAlexWork } from '../search/openalex.types';

export type LabAgentRole = 'professor' | 'postdoc' | 'phd_student' | 'engineer' | 'reviewer';

export type LabStationId =
  | 'library'
  | 'whiteboard'
  | 'workbench'
  | 'critique_desk';

export type LabPhase =
  | 'idle'
  | 'literature_review'
  | 'planning'
  | 'data_preparation'
  | 'experimentation'
  | 'analysis'
  | 'writing'
  | 'peer_review'
  | 'report_refinement'
  | 'completed';

export type LabRunMode = 'checkpoint' | 'autonomous';

export type LabComputeTier = 'pyodide' | 'heavy_external';

export type LabComputePreference = 'auto' | LabComputeTier;

export type LabSolverPreset = 'auto' | 'quick' | 'deep';

export type LabProjectStatus =
  | 'idle'
  | 'running'
  | 'paused_checkpoint'
  | 'awaiting_external_compute'
  | 'completed'
  | 'error';

export const LAB_PHASE_ORDER: readonly LabPhase[] = [
  'literature_review',
  'planning',
  'data_preparation',
  'experimentation',
  'analysis',
  'writing',
  'peer_review',
  'report_refinement',
  'completed',
] as const;

export const LAB_PHASE_LABELS: Record<LabPhase, string> = {
  idle: 'Idle (Awaiting Hypothesis)',
  literature_review: 'Literature Review',
  planning: 'Plan Formulation',
  data_preparation: 'Data Preparation',
  experimentation: 'Experiment Execution (mle-solver)',
  analysis: 'Results & Figure Analysis',
  writing: 'Manuscript Writing (paper-solver)',
  peer_review: 'Automated Peer Review',
  report_refinement: 'Report Refinement',
  completed: 'Completed',
};

export interface LabAgentProfile {
  readonly role: LabAgentRole;
  readonly name: string;
  readonly title: string;
  readonly homeStation: LabStationId;
  readonly colorHex: string;
  readonly personaId: string;
  readonly systemInstruction: string;
}

export const LAB_AGENT_PROFILES: Record<LabAgentRole, LabAgentProfile> = {
  professor: {
    role: 'professor',
    name: 'Dr. Aris Chen',
    title: 'Professor / PI',
    homeStation: 'whiteboard',
    colorHex: '#6366f1',
    personaId: 'lab_professor',
    systemInstruction:
      'You are the Principal Investigator (Professor) of an AI Research Laboratory. You guide research direction, synthesize findings into cohesive scientific prose section by section, address peer-review critiques thoroughly, and ensure all claims are strictly grounded in observed data and verified citations.',
  },
  postdoc: {
    role: 'postdoc',
    name: 'Dr. Maya Patel',
    title: 'Postdoctoral Researcher',
    homeStation: 'whiteboard',
    colorHex: '#14b8a6',
    personaId: 'lab_postdoc',
    systemInstruction:
      'You are a Postdoctoral Researcher specializing in experimental design, hypothesis formulation, baseline selection, compute feasibility assessment, and quantitative analysis. Design clean, reproducible experiments that directly test the hypothesis and honestly flag when GPU/heavy compute is required.',
  },
  phd_student: {
    role: 'phd_student',
    name: 'Liam Okafor',
    title: 'PhD Student',
    homeStation: 'library',
    colorHex: '#f59e0b',
    personaId: 'lab_phd_student',
    systemInstruction:
      'You are a PhD Student researcher. You conduct thorough multi-query literature reviews across OpenAlex (including arXiv preprints) and local knowledge bases, identify genuine research gaps, extract key findings with accurate author-year citations, and formulate testable sub-hypotheses.',
  },
  engineer: {
    role: 'engineer',
    name: 'Sora Takahashi',
    title: 'ML & Software Engineer',
    homeStation: 'workbench',
    colorHex: '#ec4899',
    personaId: 'lab_engineer',
    systemInstruction:
      'You are an ML & Software Engineer responsible for Data Preparation and iterative Experimentation (mle-solver). For lightweight browser tasks you write self-contained, deterministic Pyodide Python (numpy, scipy, scikit-learn, matplotlib, pandas). For heavy GPU/ML tasks you produce clean, well-documented Google Colab Python scripts. Always print structured METRICS_JSON and save clear Matplotlib figures. Never fabricate numbers.',
  },
  reviewer: {
    role: 'reviewer',
    name: 'Dr. Elena Vance',
    title: 'Peer Reviewer',
    homeStation: 'critique_desk',
    colorHex: '#8b5cf6',
    personaId: 'lab_reviewer',
    systemInstruction:
      'You are an independent, rigorous Academic Peer Reviewer (NeurIPS/ICLR standards). Evaluate novelty, empirical soundness, clarity, reproducibility, and citation grounding. Provide actionable section-level critiques and flag any unsupported claims or hallucinated metrics ruthlessly.',
  },
};

export interface LabResearchRewards {
  readonly novelty: number; // 0-10
  readonly rigor: number; // 0-10
  readonly peerReview: number; // 0-10
  readonly citationImpact: number; // count / normalized score
}

export interface LabReviewSectionCritique {
  readonly section: string;
  readonly issue: string;
  readonly suggestion: string;
}

export interface LabPeerReview {
  readonly overallScore: number; // 1-10
  readonly noveltyScore: number; // 1-10
  readonly soundnessScore: number; // 1-10
  readonly clarityScore: number; // 1-10
  readonly decision: 'accept' | 'revise' | 'reject';
  readonly strengths: readonly string[];
  readonly weaknesses: readonly string[];
  readonly sectionCritiques?: readonly LabReviewSectionCritique[];
  readonly summary: string;
  readonly revisionRound?: number;
  readonly createdAt: number;
}

export interface LabSourceItem {
  readonly id: string;
  readonly title: string;
  readonly citationKey: string;
  readonly authors: string;
  readonly year: number | null;
  readonly url: string;
  readonly abstract: string;
  readonly origin: 'openalex' | 'knowledge_base';
  readonly isArxiv?: boolean;
  readonly citedByCount?: number;
}

export interface LabDatasetCandidate {
  readonly id: string;
  readonly author: string;
  readonly description: string;
  readonly downloads: number;
  readonly likes: number;
  readonly tags: readonly string[];
  readonly url: string;
}

export interface LabComputeAssessment {
  readonly tier: LabComputeTier;
  readonly reasons: readonly string[];
  readonly recommendedHardware: 'browser-wasm' | 'colab-cpu' | 'colab-t4-gpu' | 'colab-a100-gpu';
  readonly detectedPackages: readonly string[];
  readonly overriddenByUser?: boolean;
}

export interface LabMleCandidate {
  readonly attempt: number;
  readonly code: string;
  readonly ok: boolean;
  readonly score: number; // 0-10
  readonly metricsJson: string | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error?: string;
  readonly figureCount: number;
  readonly durationMs: number;
  readonly reflection: string;
}

export interface LabExternalResultsPayload {
  readonly metricsJson?: string;
  readonly stdout?: string;
  readonly figures?: readonly { readonly filename: string; readonly dataUrl: string }[];
  readonly notes?: string;
}

export interface LabStepLog {
  readonly id: string;
  readonly phase: LabPhase;
  readonly role: LabAgentRole;
  readonly title: string;
  readonly status: 'pending' | 'active' | 'complete' | 'error';
  readonly reasoning?: string;
  readonly output?: string;
  readonly sources?: readonly LabSourceItem[];
  readonly startedAt: number;
  readonly endedAt?: number;
}

export interface LabMemoryEntry {
  readonly id: string;
  readonly role: LabAgentRole;
  readonly content: string;
  readonly kind: 'observation' | 'reflection' | 'plan';
  readonly importance: number; // 1-10
  readonly createdAt: number;
}

export interface LabArtifact {
  readonly id: string;
  readonly projectId: string;
  readonly phase: LabPhase;
  readonly kind:
    | 'literature'
    | 'plan'
    | 'dataset'
    | 'code'
    | 'notebook'
    | 'stdout'
    | 'figure'
    | 'analysis'
    | 'manuscript'
    | 'review';
  readonly title: string;
  readonly content: string; // text, python code, ipynb json, markdown, or data:image/png;base64,...
  readonly mimeType: string;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdAt: number;
}

export interface LabCheckpointState {
  readonly phase: LabPhase;
  readonly computePreference: LabComputePreference;
  readonly solverPreset: LabSolverPreset;
  readonly computeAssessment: LabComputeAssessment | null;
  readonly awaitingExternalCompute: boolean;
  readonly literatureSummary: string;
  readonly sources: readonly LabSourceItem[];
  readonly openAlexWorks: readonly OpenAlexWork[];
  readonly experimentalPlan: string;
  readonly datasets: readonly LabDatasetCandidate[];
  readonly dataPrepCode: string;
  readonly experimentCode: string;
  readonly colabNotebookJson: string;
  readonly mleCandidates: readonly LabMleCandidate[];
  readonly experimentStdout: string;
  readonly experimentMetricsJson: string;
  readonly figureArtifactIds: readonly string[];
  readonly analysisSummary: string;
  readonly manuscriptMarkdown: string;
  readonly peerReview: LabPeerReview | null;
  readonly peerReviewHistory: readonly LabPeerReview[];
  readonly refinementRoundsCompleted: number;
  readonly humanSteeringNotes: readonly { readonly phase: LabPhase; readonly note: string; readonly createdAt: number }[];
  readonly stepLogs: readonly LabStepLog[];
  readonly agentMemories: readonly LabMemoryEntry[];
  readonly rewards: LabResearchRewards;
}

export interface LabProject {
  readonly id: string;
  readonly title: string;
  readonly hypothesis: string;
  readonly modelId: string;
  readonly status: LabProjectStatus;
  readonly currentPhase: LabPhase;
  readonly runMode: LabRunMode;
  readonly rewards: LabResearchRewards;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface LabProjectPage {
  readonly items: readonly LabProject[];
  readonly totalCount: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface LabCheckpointRecord {
  readonly id: string;
  readonly projectId: string;
  readonly phase: LabPhase;
  readonly state: LabCheckpointState;
  readonly createdAt: number;
}

export interface LabBackup {
  readonly projects: readonly LabProject[];
  readonly checkpoints: readonly LabCheckpointRecord[];
  readonly artifacts: readonly LabArtifact[];
}

export type LabEvent =
  | { readonly type: 'agent_moved'; readonly role: LabAgentRole; readonly station: LabStationId; readonly label: string }
  | { readonly type: 'agent_thinking'; readonly role: LabAgentRole; readonly phase: LabPhase; readonly message: string }
  | { readonly type: 'token_chunk'; readonly role: LabAgentRole; readonly text: string }
  | { readonly type: 'code_run'; readonly role: LabAgentRole; readonly status: 'running' | 'success' | 'error'; readonly summary: string }
  | { readonly type: 'phase_complete'; readonly phase: LabPhase; readonly projectId: string }
  | { readonly type: 'checkpoint_paused'; readonly phase: LabPhase; readonly projectId: string }
  | { readonly type: 'external_compute_required'; readonly projectId: string; readonly reasons: readonly string[] }
  | { readonly type: 'lab_idle' };

export interface ComputeFigure {
  readonly filename: string;
  readonly dataUrl: string; // data:image/png;base64,...
}

export interface ComputeExecutionRequest {
  readonly code: string;
  readonly timeoutMs?: number;
  readonly packages?: readonly string[];
  readonly signal?: AbortSignal;
}

export interface ComputeExecutionResult {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly metricsJson: string | null;
  readonly figures: readonly ComputeFigure[];
  readonly durationMs: number;
  readonly backendId: 'pyodide' | 'local-bridge';
  readonly error?: string;
}

export interface ComputeExecutionBackend {
  readonly id: 'pyodide' | 'local-bridge';
  readonly label: string;
  isAvailable(): Promise<boolean>;
  execute(request: ComputeExecutionRequest): Promise<ComputeExecutionResult>;
  dispose?(): void;
}

export function createInitialCheckpointState(): LabCheckpointState {
  return {
    phase: 'idle',
    computePreference: 'auto',
    solverPreset: 'auto',
    computeAssessment: null,
    awaitingExternalCompute: false,
    literatureSummary: '',
    sources: [],
    openAlexWorks: [],
    experimentalPlan: '',
    datasets: [],
    dataPrepCode: '',
    experimentCode: '',
    colabNotebookJson: '',
    mleCandidates: [],
    experimentStdout: '',
    experimentMetricsJson: '',
    figureArtifactIds: [],
    analysisSummary: '',
    manuscriptMarkdown: '',
    peerReview: null,
    peerReviewHistory: [],
    refinementRoundsCompleted: 0,
    humanSteeringNotes: [],
    stepLogs: [],
    agentMemories: [],
    rewards: {
      novelty: 0,
      rigor: 0,
      peerReview: 0,
      citationImpact: 0,
    },
  };
}

/**
 * Safely hydrates older persisted checkpoints missing newer v2 fields.
 */
export function normalizeCheckpointState(
  raw: Partial<LabCheckpointState> | null | undefined,
): LabCheckpointState {
  const base = createInitialCheckpointState();
  if (!raw) return base;
  return {
    ...base,
    ...raw,
    computePreference: raw.computePreference ?? 'auto',
    solverPreset: raw.solverPreset ?? 'auto',
    computeAssessment: raw.computeAssessment ?? null,
    awaitingExternalCompute: Boolean(raw.awaitingExternalCompute),
    datasets: Array.isArray(raw.datasets) ? raw.datasets : [],
    dataPrepCode: raw.dataPrepCode ?? '',
    colabNotebookJson: raw.colabNotebookJson ?? '',
    mleCandidates: Array.isArray(raw.mleCandidates) ? raw.mleCandidates : [],
    peerReviewHistory: Array.isArray(raw.peerReviewHistory)
      ? raw.peerReviewHistory
      : raw.peerReview
        ? [raw.peerReview]
        : [],
    refinementRoundsCompleted:
      typeof raw.refinementRoundsCompleted === 'number' ? raw.refinementRoundsCompleted : 0,
    rewards: {
      ...base.rewards,
      ...(raw.rewards ?? {}),
    },
  };
}
