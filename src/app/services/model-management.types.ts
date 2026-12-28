export type ModelAvailabilityStatus =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable'
  | 'error';

export type ModelSourceType = 'built-in' | 'cache-api';

export type ModelCategory = 'built-in' | 'llm' | 'embedding';

export type BuiltInApiKind = 'language-model' | 'summarizer' | 'translator';

export type ModalityKind = 'text' | 'image' | 'audio';

export type AcceleratorBackend = 'webgpu' | 'webnn' | 'wasm';

export type CompatibilityStatus = 'optimal' | 'supported' | 'marginal' | 'unsupported';

export interface WebGpuProbeResult {
  readonly available: boolean;
  readonly isFallbackAdapter: boolean;
  readonly vendor: string | null;
  readonly architecture: string | null;
  readonly device: string | null;
  readonly description: string | null;
  readonly maxBufferSize: number | null;
  readonly maxStorageBufferBindingSize: number | null;
  readonly maxComputeWorkgroupStorageSize: number | null;
  readonly shaderF16Supported: boolean;
  readonly webglFallbackRenderer: string | null;
}

export interface WebNnProbeResult {
  readonly supported: boolean;
  readonly npuAvailable: boolean;
  readonly gpuAvailable: boolean;
}

export interface MemoryProbeResult {
  readonly deviceMemoryGb: number | null;
  readonly isDeviceMemoryCapped: boolean;
  readonly jsHeapSizeLimitBytes: number | null;
}

export interface StorageProbeResult {
  readonly quotaBytes: number | null;
  readonly usageBytes: number | null;
  readonly availableBytes: number | null;
}

export interface CpuProbeResult {
  readonly hardwareConcurrency: number | null;
  readonly architecture: string | null;
  readonly bitness: string | null;
}

export interface HardwareProfile {
  readonly isBrowser: boolean;
  readonly webgpu: WebGpuProbeResult;
  readonly webnn: WebNnProbeResult;
  readonly memory: MemoryProbeResult;
  readonly storage: StorageProbeResult;
  readonly cpu: CpuProbeResult;
}

export interface ModelCompatibilityDiagnostic {
  readonly status: CompatibilityStatus;
  readonly recommendedAccelerator: AcceleratorBackend;
  readonly estimatedMemoryMB: number;
  readonly warnings: readonly string[];
}

export interface EngineModalityCapabilities {
  readonly modalities: readonly ModalityKind[];
  readonly acceptedImageMimeTypes: readonly string[];
  readonly acceptedAudioMimeTypes: readonly string[];
}

export interface ManagedModelDefinition {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly description: string;
  readonly sourceType: ModelSourceType;
  readonly category?: ModelCategory;
  readonly apiKind?: BuiltInApiKind;
  readonly huggingfaceRepo?: string;
  readonly downloadUrl?: string;
  readonly estimatedSizeBytes: number;
  readonly minMemoryGb?: number;
  readonly minMaxBufferSizeBytes?: number;
  readonly supportsWebNn?: boolean;
  readonly estimatedRuntimeOverheadMb?: number;
  readonly requiresWebGpu?: boolean;
  readonly capabilities: readonly string[];
  readonly modalityCapabilities?: EngineModalityCapabilities;
}

export type ModelTransferMode = 'download' | 'upload';

export interface ModelDownloadState {
  readonly modelId: string;
  readonly mode?: ModelTransferMode;
  readonly status: 'idle' | 'downloading' | 'completed' | 'cancelled' | 'error';
  readonly loadedBytes: number;
  readonly totalBytes: number;
  readonly percentage: number;
  readonly indeterminate: boolean;
  readonly isBackgroundSync?: boolean;
  readonly errorMessage?: string;
  readonly startedAt?: number;
}

export interface DownloadAbilityResult {
  readonly allowed: boolean;
  readonly reasons: readonly string[];
}

export interface ManagedModelView extends ManagedModelDefinition {
  readonly status: ModelAvailabilityStatus;
  readonly isSupported: boolean;
  readonly downloadAbility: DownloadAbilityResult;
  readonly uploadAbility: DownloadAbilityResult;
  readonly expectedFilename?: string;
  readonly downloadState: ModelDownloadState;
  readonly isRecommended: boolean;
  readonly cachedBytes?: number;
  readonly compatibility?: ModelCompatibilityDiagnostic;
}

export interface SystemCapabilityProfile {
  readonly isBrowser: boolean;
  readonly builtInAiSupported: boolean;
  readonly promptApiSupported: boolean;
  readonly promptApiStatus: ModelAvailabilityStatus;
  readonly summarizerSupported: boolean;
  readonly summarizerStatus: ModelAvailabilityStatus;
  readonly translatorSupported: boolean;
  readonly translatorStatus: ModelAvailabilityStatus;
  readonly webGpuAvailable: boolean;
  readonly deviceMemoryGb: number | null;
  readonly hardwareConcurrency: number | null;
  readonly availableStorageBytes: number | null;
  readonly storageQuotaBytes: number | null;
  readonly online: boolean;
  readonly recommendedModelId: string | null;
  readonly recommendationReason: string;
  readonly activeBackend?: AcceleratorBackend;
  readonly hardwareProfile?: HardwareProfile;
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
  readonly samplingMode?: 'most-predictable' | 'default';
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

export interface TranslatorSessionLike {
  translate?(input: string): Promise<string>;
  destroy?(): void;
}

export interface TranslatorCreateOptions {
  readonly sourceLanguage: string;
  readonly targetLanguage: string;
  readonly signal?: AbortSignal;
  readonly monitor?: (monitor: LanguageModelMonitor) => void;
}

export interface TranslatorApiLike {
  availability(options?: {
    sourceLanguage: string;
    targetLanguage: string;
  }): Promise<ModelAvailabilityStatus>;
  create(options: TranslatorCreateOptions): Promise<TranslatorSessionLike>;
}
