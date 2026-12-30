export type ClassroomSessionStatus = 'active' | 'paused' | 'completed' | 'archived';

export type ClassroomPedagogicalStage =
  | 'introduce'
  | 'explore'
  | 'practice'
  | 'reflect';

export type TraceForestLevel = 1 | 2 | 3;

export type ClassroomSpeakerRole = 'learner' | 'teacher' | 'peer_inquisitive' | 'peer_misconception' | 'system';

export interface ClassroomSessionRecord {
  readonly id: string;
  readonly title: string;
  readonly topic: string;
  readonly documentIds: readonly string[];
  readonly stage: ClassroomPedagogicalStage;
  readonly status: ClassroomSessionStatus;
  readonly activeConceptId: string | null;
  readonly lessonPlan: Record<string, unknown>;
  readonly metadata: Record<string, unknown>;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ConceptGraphNodeRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly label: string;
  readonly summary: string;
  readonly orderIndex: number;
  readonly prerequisiteIds: readonly string[];
  readonly difficulty: number;
  readonly sourceChunkIds: readonly string[];
  readonly metadata: Record<string, unknown>;
  readonly hasEmbedding: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface LearnerMasteryRecord {
  readonly id: string;
  readonly conceptId: string;
  readonly sessionId: string;
  readonly mastery: number;
  readonly confidence: number;
  readonly stability: number;
  readonly misconceptions: readonly string[];
  readonly attempts: number;
  readonly lastReviewedAt: number | null;
  readonly nextReviewAt: number | null;
  readonly updatedAt: number;
}

export interface TraceForestNodeRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly parentId: string | null;
  readonly level: TraceForestLevel;
  readonly role: ClassroomSpeakerRole;
  readonly speakerId: string;
  readonly conceptId: string | null;
  readonly content: string;
  readonly metadata: Record<string, unknown>;
  readonly hasEmbedding: boolean;
  readonly createdAt: number;
}

export interface ClassroomCitation {
  readonly index: number;
  readonly documentId: string;
  readonly documentTitle: string;
  readonly chunkId: string;
  readonly headingPath: string;
  readonly pageNumber: number;
  readonly excerpt: string;
}

export interface SlideMisconceptionCard {
  readonly id: string;
  readonly statement: string;
  readonly correctionHint: string;
  readonly triggerKeywords: readonly string[];
  readonly sourceChunkId: string | null;
}

export interface ClassroomSlideCard {
  readonly conceptId: string;
  readonly orderIndex: number;
  readonly title: string;
  readonly summary: string;
  readonly keyPoints: readonly string[];
  readonly teacherIntro: string;
  readonly checkQuestion: string;
  readonly difficulty: number;
  readonly sourceChunkIds: readonly string[];
  readonly citations: readonly ClassroomCitation[];
  readonly misconception?: SlideMisconceptionCard | null;
}

export interface ClassroomLessonPlan {
  readonly generatedBy: 'slm' | 'heuristic';
  readonly modelId: string | null;
  readonly overview: string;
  readonly slides: readonly ClassroomSlideCard[];
  readonly synthesizedAt: number;
}

export interface ClassroomSampledChunk {
  readonly chunkId: string;
  readonly parentId: string;
  readonly documentId: string;
  readonly documentTitle: string;
  readonly headingPath: string;
  readonly pageNumber: number;
  readonly content: string;
  readonly orderIndex: number;
}

export interface ClassroomSessionBundle {
  readonly session: ClassroomSessionRecord;
  readonly concepts: readonly ConceptGraphNodeRecord[];
  readonly mastery: readonly LearnerMasteryRecord[];
  readonly traces: readonly TraceForestNodeRecord[];
}

export interface ClassroomCreateSessionInput {
  readonly session: ClassroomSessionRecord;
  readonly concepts: readonly Omit<ConceptGraphNodeRecord, 'hasEmbedding'>[];
  readonly mastery: readonly LearnerMasteryRecord[];
  readonly traces: readonly Omit<TraceForestNodeRecord, 'hasEmbedding'>[];
}

export interface ClassroomUpdateSessionInput {
  readonly id: string;
  readonly stage?: ClassroomPedagogicalStage;
  readonly status?: ClassroomSessionStatus;
  readonly activeConceptId?: string | null;
  readonly metadata?: Record<string, unknown>;
  readonly updatedAt: number;
}

export type ClassroomAvatarRole = 'teacher' | 'peer_inquisitive' | 'peer_misconception';

export interface ClassroomPeerReaction {
  readonly role: ClassroomAvatarRole;
  readonly emote: 'alert' | 'thinking' | 'chat' | 'check' | 'spark';
  readonly label?: string;
}

export interface ClassroomDialogEntry {
  readonly id: string;
  readonly speaker: ClassroomSpeakerRole;
  readonly speakerLabel: string;
  readonly text: string;
  readonly conceptId: string | null;
  readonly citations: readonly ClassroomCitation[];
  readonly timestamp: number;
  readonly turnReason?: string | null;
  readonly stage?: ClassroomPedagogicalStage | null;
}

export interface ClassroomPhase2Metadata {
  readonly resolvedMisconceptionIds: readonly string[];
  readonly speakerCounts: {
    readonly teacher: number;
    readonly peerInquisitive: number;
    readonly peerMisconception: number;
    readonly learner: number;
  };
  readonly stageLearnerTurns: number;
  readonly autoNudgeEnabled: boolean;
}

// ---- Phase 3: Closed-Loop Memory, Mastery & Adaptive ZPD ----

export type ZpdBand = 'low' | 'mid' | 'high';

export type MasteryTransitionEvent =
  | 'learner_turn'
  | 'misconception_resolved'
  | 'strong_explanation'
  | 'struggled'
  | 'reflection_boost';

export interface EffectiveMasterySnapshot {
  readonly conceptId: string;
  readonly conceptLabel: string;
  readonly rawMastery: number;
  readonly effectiveMastery: number;
  readonly confidence: number;
  readonly stability: number;
  readonly retention: number;
  readonly daysElapsed: number;
  readonly isDue: boolean;
  readonly attempts: number;
  readonly misconceptions: readonly string[];
  readonly lastReviewedAt: number | null;
  readonly nextReviewAt: number | null;
  readonly zpdBand: ZpdBand;
  readonly zpdDirective: string;
}

export interface ClassroomLearnerProfile {
  readonly strengths: readonly string[];
  readonly weaknesses: readonly string[];
  readonly misconceptions: readonly string[];
  readonly source: 'slm' | 'heuristic';
  readonly lastAnalyzedAt: number | null;
  readonly analyzedTurnCount: number;
}

export interface ClassroomUpsertMasteryInput {
  readonly rows: readonly LearnerMasteryRecord[];
}

// ---- Phase 4: Cross-Session Intelligence & Evaluation ----

export interface ClassroomCrossSessionLink {
  readonly id: string;
  readonly sourceConceptId: string;
  readonly sourceConceptLabel: string;
  readonly targetSessionId: string;
  readonly targetSessionTitle: string;
  readonly targetConceptId: string | null;
  readonly targetLabel: string;
  readonly snippet: string;
  readonly relation: 'builds_on' | 'related_to' | 'revisits_weakness';
  readonly score: number;
  readonly source: 'vector' | 'hybrid' | 'lexical';
  readonly createdAt: number;
}

export type ClassroomQuizQuestionType = 'mcq' | 'short_answer';

export interface ClassroomQuizQuestion {
  readonly id: string;
  readonly conceptId: string;
  readonly conceptLabel: string;
  readonly type: ClassroomQuizQuestionType;
  readonly prompt: string;
  readonly options?: readonly string[];
  readonly correctOptionIndex?: number;
  readonly expectedAnswer: string;
  readonly keyTerms: readonly string[];
  readonly targetReason: string;
}

export interface ClassroomQuizAnswerRecord {
  readonly questionId: string;
  readonly conceptId: string;
  readonly userAnswer: string;
  readonly selectedOptionIndex: number | null;
  readonly isCorrect: boolean;
  readonly score: number;
  readonly feedback: string;
  readonly gradedBy: 'deterministic' | 'slm' | 'heuristic';
  readonly answeredAt: number;
}

export interface ClassroomQuizState {
  readonly id: string;
  readonly generatedBy: 'slm' | 'heuristic';
  readonly generatedAt: number;
  readonly questions: readonly ClassroomQuizQuestion[];
  readonly answers: readonly ClassroomQuizAnswerRecord[];
  readonly completedAt: number | null;
}

export interface ClassroomBackup {
  readonly sessions: readonly ClassroomSessionRecord[];
  readonly concepts: readonly Omit<ConceptGraphNodeRecord, 'hasEmbedding'>[];
  readonly mastery: readonly LearnerMasteryRecord[];
  readonly traces: readonly Omit<TraceForestNodeRecord, 'hasEmbedding'>[];
}

export interface ClassroomBenchmarkItem {
  readonly id: string;
  readonly category: 'ttft' | 'persona_alignment' | 'grounding_fidelity' | 'depth_guardrail' | 'prompt_budget';
  readonly label: string;
  readonly passed: boolean;
  readonly detail: string;
  readonly value: number;
  readonly target: number;
  readonly unit: string;
}

export interface ClassroomBenchmarkReport {
  readonly mode: 'deterministic' | 'live_slm';
  readonly modelId: string | null;
  readonly runAt: number;
  readonly ttftMs: number | null;
  readonly personaHoldRate: number;
  readonly groundingFidelity: number;
  readonly allPassed: boolean;
  readonly items: readonly ClassroomBenchmarkItem[];
}
