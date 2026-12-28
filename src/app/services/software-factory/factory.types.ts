export const FACTORY_DEFAULT_MODEL_ID = 'litert-gemma-4-e4b-it';
export const FACTORY_DEFAULT_BRIDGE_URL = 'http://localhost:8080';

export type FactoryRole = 'product_manager' | 'architect' | 'engineer' | 'qa_engineer';

export type FactoryPhase =
  | 'idle'
  | 'requirements'
  | 'architecture'
  | 'plan_gate'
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

export type FactoryArtifactKind = 'prd' | 'blueprint_dag' | 'qa_report' | 'readme';

export type FactoryAstStatus = 'pending' | 'valid' | 'syntax_error';

export type FactoryEpisodicNoteKind = 'decision' | 'bug_lesson' | 'constraint';

export type FactoryAstSymbolKind = 'function' | 'class' | 'interface' | 'type' | 'export';

export type FactoryAstRelation = 'IMPORTS' | 'CALLS' | 'IMPLEMENTS' | 'EXTENDS';

export type FactoryCapabilityKind = 'tool' | 'skill' | 'rule';

export type FactoryCapabilityRelation = 'REQUIRES' | 'APPLIES_TO' | 'DEPENDS_ON' | 'CONFLICTS_WITH';

export const FACTORY_PHASE_LABELS: Readonly<Record<FactoryPhase, string>> = {
  idle: 'Idle',
  requirements: 'Requirements (PRD)',
  architecture: 'Architecture Blueprint',
  plan_gate: 'Plan Review Gate',
  coding: 'Coding',
  verification: 'Verification & QA',
  documentation: 'Documentation',
  completed: 'Completed',
};

export const FACTORY_ROLE_LABELS: Readonly<Record<FactoryRole, string>> = {
  product_manager: 'Product Manager',
  architect: 'Architect',
  engineer: 'Engineer',
  qa_engineer: 'QA Engineer',
};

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
    };

export type FactoryWorkerResponse =
  | { readonly id: number; readonly ok: true; readonly result: unknown }
  | { readonly id: number; readonly ok: false; readonly error: string };
