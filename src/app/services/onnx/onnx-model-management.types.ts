import type {
  CompatibilityStatus,
  DownloadAbilityResult,
  ModelAvailabilityStatus,
  ModelDownloadState,
} from '../model-management.types';

export interface OnnxModelFileSpec {
  readonly key:
    | 'manifest'
    | 'textEncoder'
    | 'textEncoderData'
    | 'unet'
    | 'unetData'
    | 'decoder'
    | 'decoderData'
    | 'tokenizer'
    | 'tokenizerConfig';
  readonly repoPath: string;
  readonly url: string;
  readonly sizeBytes: number;
  readonly externalDataFor?: 'textEncoder' | 'unet' | 'decoder';
}

export interface OnnxModelDefinition {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly description: string;
  readonly category: 'image-generation';
  readonly runtime: 'onnxruntime-web';
  readonly huggingfaceRepo: string;
  readonly repoRevision: string;
  readonly license: string;
  readonly licenseNotice: string;
  readonly files: readonly OnnxModelFileSpec[];
  readonly estimatedSizeBytes: number;
  readonly estimatedRuntimeOverheadMb: number;
  readonly minMemoryGb: number;
  readonly minMaxBufferSizeBytes: number;
  readonly requiresWebGpu: true;
  readonly requiresShaderF16: true;
  readonly capabilities: readonly string[];
}

export interface OnnxModelCompatibilityDiagnostic {
  readonly status: CompatibilityStatus;
  readonly recommendedAccelerator: 'webgpu' | 'none';
  readonly estimatedMemoryMB: number;
  readonly warnings: readonly string[];
}

export interface OnnxModelView extends OnnxModelDefinition {
  readonly status: ModelAvailabilityStatus;
  readonly isSupported: boolean;
  readonly downloadAbility: DownloadAbilityResult;
  readonly downloadState: ModelDownloadState;
  readonly cachedBytes: number;
  readonly cachedFileCount: number;
  readonly totalFileCount: number;
  readonly compatibility: OnnxModelCompatibilityDiagnostic;
  readonly activeFileLabel?: string;
}

export interface NanoDiffuserManifest {
  readonly format: 'sdxs-webgpu-v1';
  readonly modelId: string;
  readonly width: number;
  readonly height: number;
  readonly latentShape: readonly [number, number, number, number];
  readonly maxPromptTokens: number;
  readonly models: {
    readonly textEncoder: string;
    readonly unet: string;
    readonly decoder: string;
  };
  readonly scheduler: {
    readonly timestep: number;
    readonly initNoiseSigma: number;
    readonly modelInputScale: number;
    readonly sampleCoefficient: number;
    readonly outputCoefficient: number;
  };
}
