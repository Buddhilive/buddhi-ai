import { InjectionToken } from '@angular/core';
import type { NanoDiffuserManifest } from '../onnx/onnx-model-management.types';

export type ImageGenStatus = 'idle' | 'initializing' | 'ready' | 'generating' | 'error';

export type ImageGenStage =
  | 'loading-models'
  | 'tokenizing'
  | 'text-encoding'
  | 'denoising'
  | 'decoding'
  | 'done';

export interface ImageGenerationRequest {
  readonly prompt: string;
  readonly seed?: number;
  readonly width?: number;
  readonly height?: number;
}

export interface ImageGenerationResult {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
  readonly seed: number;
  readonly durationMs: number;
  readonly prompt: string;
  readonly modelId: string;
}

export interface NanoDiffuserWorkerInitPayload {
  readonly modelId: string;
  readonly manifest: NanoDiffuserManifest;
  readonly textEncoder: ArrayBuffer;
  readonly textEncoderData: ArrayBuffer;
  readonly unet: ArrayBuffer;
  readonly unetData: ArrayBuffer;
  readonly decoder: ArrayBuffer;
  readonly decoderData: ArrayBuffer;
  readonly tokenizer: ArrayBuffer;
  readonly tokenizerConfig: ArrayBuffer;
  readonly externalDataPaths: {
    readonly textEncoderData: string;
    readonly unetData: string;
    readonly decoderData: string;
  };
}

export interface NanoDiffuserWorkerGeneratePayload {
  readonly prompt: string;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
}

export interface NanoDiffuserWorkerGenerateResult {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
  readonly seed: number;
  readonly durationMs: number;
}

export type NanoDiffuserWorkerRequest =
  | {
      readonly id: number;
      readonly type: 'init';
      readonly payload: NanoDiffuserWorkerInitPayload;
    }
  | {
      readonly id: number;
      readonly type: 'generate';
      readonly payload: NanoDiffuserWorkerGeneratePayload;
    }
  | {
      readonly id: number;
      readonly type: 'unload';
    };

export type NanoDiffuserWorkerResponse =
  | {
      readonly id: number;
      readonly type: 'stage';
      readonly stage: ImageGenStage;
    }
  | {
      readonly id: number;
      readonly type: 'result';
      readonly payload: NanoDiffuserWorkerGenerateResult | { readonly ok: true };
    }
  | {
      readonly id: number;
      readonly type: 'error';
      readonly error: string;
    };

export interface NanoDiffuserWorkerLike {
  postMessage(message: NanoDiffuserWorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
  addEventListener(
    type: 'message' | 'error',
    listener: (event: MessageEvent<NanoDiffuserWorkerResponse> | ErrorEvent) => void,
  ): void;
}

export const NANO_DIFFUSER_WORKER_FACTORY = new InjectionToken<
  () => NanoDiffuserWorkerLike | null
>('NANO_DIFFUSER_WORKER_FACTORY');
