export type ModelAvailabilityStatus =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable'
  | 'error';

export type ModelSourceType = 'built-in' | 'cache-api';

export type BuiltInApiKind = 'language-model' | 'summarizer';

export interface ManagedModelDefinition {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly description: string;
  readonly sourceType: ModelSourceType;
  readonly apiKind?: BuiltInApiKind;
  readonly downloadUrl?: string;
  readonly estimatedSizeBytes: number;
  readonly minMemoryGb?: number;
  readonly requiresWebGpu?: boolean;
  readonly capabilities: readonly string[];
}

export interface ModelDownloadState {
  readonly modelId: string;
  readonly status: 'idle' | 'downloading' | 'completed' | 'cancelled' | 'error';
  readonly loadedBytes: number;
  readonly totalBytes: number;
  readonly percentage: number;
  readonly indeterminate: boolean;
  readonly errorMessage?: string;
  readonly startedAt?: number;
}

export interface DownloadAbilityResult {
  readonly allowed: boolean;
  readonly reasons: readonly string[];
}

export interface ManagedModelView extends ManagedModelDefinition {
  readonly status: ModelAvailabilityStatus;
  readonly downloadAbility: DownloadAbilityResult;
  readonly downloadState: ModelDownloadState;
  readonly isRecommended: boolean;
  readonly cachedBytes?: number;
}

export interface SystemCapabilityProfile {
  readonly isBrowser: boolean;
  readonly promptApiSupported: boolean;
  readonly promptApiStatus: ModelAvailabilityStatus;
  readonly summarizerSupported: boolean;
  readonly summarizerStatus: ModelAvailabilityStatus;
  readonly webGpuAvailable: boolean;
  readonly deviceMemoryGb: number | null;
  readonly hardwareConcurrency: number | null;
  readonly availableStorageBytes: number | null;
  readonly storageQuotaBytes: number | null;
  readonly online: boolean;
  readonly recommendedModelId: string | null;
  readonly recommendationReason: string;
}

export interface DownloadProgressEventLike extends Event {
  readonly loaded: number;
  readonly total: number;
}

export interface LanguageModelMonitor {
  addEventListener(
    type: 'downloadprogress',
    listener: (event: DownloadProgressEventLike) => void,
  ): void;
}

export interface LanguageModelSessionLike {
  prompt?(input: string): Promise<string>;
  destroy?(): void;
}

export interface LanguageModelCreateOptions {
  readonly expectedInputs?: readonly { type: string; languages?: readonly string[] }[];
  readonly expectedOutputs?: readonly { type: string; languages?: readonly string[] }[];
  readonly signal?: AbortSignal;
  readonly monitor?: (monitor: LanguageModelMonitor) => void;
}

export interface LanguageModelApiLike {
  availability(options?: LanguageModelCreateOptions): Promise<ModelAvailabilityStatus>;
  create(options?: LanguageModelCreateOptions): Promise<LanguageModelSessionLike>;
}

export interface SummarizerSessionLike {
  summarize?(input: string): Promise<string>;
  destroy?(): void;
}

export interface SummarizerApiLike {
  availability(options?: { signal?: AbortSignal }): Promise<ModelAvailabilityStatus>;
  create(options?: {
    signal?: AbortSignal;
    monitor?: (monitor: LanguageModelMonitor) => void;
  }): Promise<SummarizerSessionLike>;
}
