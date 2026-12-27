import type { OpenAlexWork } from '../search/openalex.types';

export type LabAgentRole = 'professor' | 'postdoc' | 'phd_student' | 'engineer' | 'reviewer';

export type LabStationId =
  | 'library'
  | 'whiteboard'
  | 'workbench'
  | 'critique_desk'
  | 'agentrxiv_terminal';

export type LabPhase =
  | 'idle'
  | 'literature_review'
  | 'planning'
  | 'experimentation'
  | 'analysis'
  | 'writing'
  | 'peer_review'
  | 'completed';

export type LabRunMode = 'checkpoint' | 'autonomous';

export type LabProjectStatus = 'idle' | 'running' | 'paused_checkpoint' | 'completed' | 'error';

export const LAB_PHASE_ORDER: readonly LabPhase[] = [
  'literature_review',
  'planning',
  'experimentation',
  'analysis',
  'writing',
  'peer_review',
  'completed',
] as const;

export const LAB_PHASE_LABELS: Record<LabPhase, string> = {
  idle: 'Idle (Awaiting Hypothesis)',
  literature_review: 'Literature Review',
  planning: 'Experimental Planning',
  experimentation: 'Experiment Execution',
  analysis: 'Results & Figure Analysis',
  writing: 'Manuscript Writing',
  peer_review: 'Automated Peer Review',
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
      'You are the Principal Investigator (Professor) of an AI Research Laboratory. You guide research direction, synthesize findings into cohesive scientific prose, enforce methodological rigor, and ensure all claims are strictly grounded in observed data and verified citations.',
  },
  postdoc: {
    role: 'postdoc',
    name: 'Dr. Maya Patel',
    title: 'Postdoctoral Researcher',
    homeStation: 'whiteboard',
    colorHex: '#14b8a6',
    personaId: 'lab_postdoc',
    systemInstruction:
      'You are a Postdoctoral Researcher specializing in experimental design, hypothesis formulation, baseline selection, and quantitative analysis. Design clean, reproducible, browser-executable Python experiments (NumPy, SciPy, scikit-learn, Matplotlib) that directly test the hypothesis.',
  },
  phd_student: {
    role: 'phd_student',
    name: 'Liam Okafor',
    title: 'PhD Student',
    homeStation: 'library',
    colorHex: '#f59e0b',
    personaId: 'lab_phd_student',
    systemInstruction:
      'You are a PhD Student researcher. You conduct thorough literature reviews across OpenAlex and local AgentRxiv preprints, identify genuine research gaps, extract key findings with accurate author-year citations, and draft structured academic sections.',
  },
  engineer: {
    role: 'engineer',
    name: 'Sora Takahashi',
    title: 'ML & Software Engineer',
    homeStation: 'workbench',
    colorHex: '#ec4899',
    personaId: 'lab_engineer',
    systemInstruction:
      'You are an ML & Software Engineer running experiments in a sandboxed Pyodide Python environment (numpy, scipy, scikit-learn, matplotlib, pandas). Write self-contained, deterministic Python code that prints structured JSON metrics and saves clear Matplotlib figures. Never fabricate numbers.',
  },
  reviewer: {
    role: 'reviewer',
    name: 'Dr. Elena Vance',
    title: 'Peer Reviewer',
    homeStation: 'critique_desk',
    colorHex: '#8b5cf6',
    personaId: 'lab_reviewer',
    systemInstruction:
      'You are an independent, rigorous Academic Peer Reviewer (NeurIPS/ICML standards). Evaluate novelty, empirical soundness, clarity, reproducibility, and citation grounding. Flag any unsupported claims or hallucinated metrics ruthlessly.',
  },
};

export interface LabResearchRewards {
  readonly novelty: number; // 0-10
  readonly rigor: number; // 0-10
  readonly peerReview: number; // 0-10
  readonly citationImpact: number; // count / normalized score
}

export interface LabPeerReview {
  readonly overallScore: number; // 1-10
  readonly noveltyScore: number; // 1-10
  readonly soundnessScore: number; // 1-10
  readonly clarityScore: number; // 1-10
  readonly decision: 'accept' | 'revise' | 'reject';
  readonly strengths: readonly string[];
  readonly weaknesses: readonly string[];
  readonly summary: string;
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
  readonly origin: 'openalex' | 'agentrxiv' | 'knowledge_base';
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
  readonly kind: 'literature' | 'plan' | 'code' | 'stdout' | 'figure' | 'analysis' | 'manuscript' | 'review';
  readonly title: string;
  readonly content: string; // text, python code, markdown, or data:image/png;base64,...
  readonly mimeType: string;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdAt: number;
}

export interface LabCheckpointState {
  readonly phase: LabPhase;
  readonly literatureSummary: string;
  readonly sources: readonly LabSourceItem[];
  readonly openAlexWorks: readonly OpenAlexWork[];
  readonly experimentalPlan: string;
  readonly experimentCode: string;
  readonly experimentStdout: string;
  readonly experimentMetricsJson: string;
  readonly figureArtifactIds: readonly string[];
  readonly analysisSummary: string;
  readonly manuscriptMarkdown: string;
  readonly peerReview: LabPeerReview | null;
  readonly humanSteeringNotes: readonly { readonly phase: LabPhase; readonly note: string; readonly createdAt: number }[];
  readonly stepLogs: readonly LabStepLog[];
  readonly agentMemories: readonly LabMemoryEntry[];
  readonly rewards: LabResearchRewards;
  readonly publishedPreprintId: string | null;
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
  readonly publishedToAgentRxiv: boolean;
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

export interface LabPreprint {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly abstract: string;
  readonly markdown: string;
  readonly citationsJson: readonly LabSourceItem[];
  readonly peerReviewScore: number;
  readonly citationCount: number;
  readonly createdAt: number;
  readonly score?: number;
}

export interface LabBackup {
  readonly projects: readonly LabProject[];
  readonly checkpoints: readonly LabCheckpointRecord[];
  readonly artifacts: readonly LabArtifact[];
  readonly preprints: readonly (LabPreprint & { readonly embedding?: readonly number[] | null })[];
}

export type LabEvent =
  | { readonly type: 'agent_moved'; readonly role: LabAgentRole; readonly station: LabStationId; readonly label: string }
  | { readonly type: 'agent_thinking'; readonly role: LabAgentRole; readonly phase: LabPhase; readonly message: string }
  | { readonly type: 'token_chunk'; readonly role: LabAgentRole; readonly text: string }
  | { readonly type: 'code_run'; readonly role: LabAgentRole; readonly status: 'running' | 'success' | 'error'; readonly summary: string }
  | { readonly type: 'phase_complete'; readonly phase: LabPhase; readonly projectId: string }
  | { readonly type: 'checkpoint_paused'; readonly phase: LabPhase; readonly projectId: string }
  | { readonly type: 'preprint_published'; readonly preprintId: string; readonly title: string }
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
    literatureSummary: '',
    sources: [],
    openAlexWorks: [],
    experimentalPlan: '',
    experimentCode: '',
    experimentStdout: '',
    experimentMetricsJson: '',
    figureArtifactIds: [],
    analysisSummary: '',
    manuscriptMarkdown: '',
    peerReview: null,
    humanSteeringNotes: [],
    stepLogs: [],
    agentMemories: [],
    rewards: {
      novelty: 0,
      rigor: 0,
      peerReview: 0,
      citationImpact: 0,
    },
    publishedPreprintId: null,
  };
}
