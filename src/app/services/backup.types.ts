import type { ChatMessage, ChatTrace } from '../features/chat/chat.models';
import type { ChatThreadMode, ResearchThreadState } from './research/research.models';
import type {
  AgentPersona,
  EngineOverridesConfig,
  HumanizerConfig,
} from './ai-persona/persona.types';
import type {
  ChildChunkInput,
  KnowledgeDocument,
  ParentSectionInput,
} from './rag/knowledge-base.types';
import type { ColorMode } from './theme.service';
import type { UsageEventRecord } from './usage-analytics.types';
import type { MemoryBackup, MemGptConfig } from './memory/memory.types';
import type { LabBackup } from './lab/lab.types';
import type { ClassroomBackup } from './classroom/classroom.types';

export const BACKUP_SCHEMA_VERSION = 1 as const;
export const MAX_BACKUP_FILE_BYTES = 50 * 1024 * 1024; // 50 MB
export const KB_EMBEDDING_DIMENSIONS = 768;

export type BackupCategory =
  | 'chats'
  | 'knowledgeBase'
  | 'memory'
  | 'lab'
  | 'classroom'
  | 'settings'
  | 'usage';
export type RestoreMode = 'merge' | 'replace';

export const ALL_BACKUP_CATEGORIES: readonly BackupCategory[] = [
  'chats',
  'knowledgeBase',
  'memory',
  'lab',
  'classroom',
  'settings',
  'usage',
];

export interface ChatBackupRecord {
  readonly id: string;
  readonly title: string;
  readonly modelId: string;
  readonly mode?: ChatThreadMode;
  readonly researchState?: ResearchThreadState | null;
  readonly messages: readonly ChatMessage[];
  readonly traces: readonly ChatTrace[];
  readonly compactedSummary: string | null;
  readonly compactedUpToMessageId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export type KbChunkBackupRecord = ChildChunkInput & {
  readonly embedding: readonly number[];
};

export interface KnowledgeBaseBackup {
  readonly documents: readonly KnowledgeDocument[];
  readonly parentSections: readonly ParentSectionInput[];
  readonly chunks: readonly KbChunkBackupRecord[];
}

export interface ThemeBackupPreferences {
  readonly mode?: ColorMode;
  readonly theme?: string;
  readonly style?: string;
  readonly bodyFont?: string;
  readonly headingFont?: string;
}

export interface SettingsBackup {
  readonly experimentalGemma4BuiltIn?: boolean;
  readonly experimentalSoftwareFactory?: boolean;
  readonly kbSimilarityThreshold?: number;
  readonly persona?: AgentPersona;
  readonly humanizer?: HumanizerConfig;
  readonly engineOverrides?: EngineOverridesConfig;
  readonly memGpt?: MemGptConfig;
  readonly theme?: ThemeBackupPreferences;
}

export interface BuddhiBackupV1 {
  readonly version: typeof BACKUP_SCHEMA_VERSION;
  readonly exportedAt: string;
  readonly chats?: readonly ChatBackupRecord[];
  readonly knowledgeBase?: KnowledgeBaseBackup;
  readonly memory?: MemoryBackup;
  readonly lab?: LabBackup;
  readonly classroom?: ClassroomBackup;
  readonly settings?: SettingsBackup;
  readonly usage?: readonly UsageEventRecord[];
}

export interface BackupCategoryCounts {
  readonly chats: number;
  readonly knowledgeDocuments: number;
  readonly knowledgeChunks: number;
  readonly memoryCoreBlocks?: number;
  readonly memoryArchivalEntries?: number;
  readonly memoryRecallMessages?: number;
  readonly labProjects?: number;
  readonly classroomSessions?: number;
  readonly hasSettings: boolean;
  readonly usageEvents: number;
}

export interface ParsedBackupPreview {
  readonly archive: BuddhiBackupV1;
  readonly version: number;
  readonly exportedAt: string;
  readonly availableCategories: Record<BackupCategory, boolean>;
  readonly counts: BackupCategoryCounts;
}

export interface RestoreCategoryOutcome {
  readonly category: BackupCategory;
  readonly restoredCount: number;
  readonly status: 'restored' | 'skipped' | 'failed';
  readonly error?: string;
}

export interface RestoreSummary {
  readonly mode: RestoreMode;
  readonly outcomes: readonly RestoreCategoryOutcome[];
  readonly hasErrors: boolean;
}
