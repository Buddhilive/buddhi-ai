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
