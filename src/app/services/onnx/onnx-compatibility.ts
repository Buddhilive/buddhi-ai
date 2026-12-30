import type { HardwareProfile } from '../model-management.types';
import { STORAGE_QUOTA_HEADROOM_FACTOR } from '../litert-compatibility';
import type {
  OnnxModelCompatibilityDiagnostic,
  OnnxModelDefinition,
} from './onnx-model-management.types';

function toMb(bytes: number): number {
  return Math.round(bytes / (1024 * 1024));
}

function estimateOnnxMemoryMb(model: OnnxModelDefinition): number {
  const baseWeightMb = toMb(model.estimatedSizeBytes);
  return Math.round(baseWeightMb * 0.85 + model.estimatedRuntimeOverheadMb);
}

/**
 * Evaluates hardware compatibility for WebGPU shader-f16 ONNX image generation models.
 * Missing WebGPU, software fallback adapters, missing shader-f16, insufficient maxBufferSize,
 * insufficient storage quota, or insufficient deviceMemory are strict hard blockers.
 */
export function evaluateOnnxCompatibility(
  model: OnnxModelDefinition,
  hardware: HardwareProfile,
): OnnxModelCompatibilityDiagnostic {
  const warnings: string[] = [];
  const estimatedMemoryMB = estimateOnnxMemoryMb(model);

  if (!hardware.isBrowser) {
    return {
      status: 'unsupported',
      recommendedAccelerator: 'none',
      estimatedMemoryMB,
      warnings: ['Browser environment required for WebGPU ONNX inference.'],
    };
  }

  let hasHardBlocker = false;
  let webgpuUsable = true;

  if (!hardware.webgpu.available) {
    warnings.push('WebGPU is required for NanoDiffuser but is not available in this browser.');
    hasHardBlocker = true;
    webgpuUsable = false;
  } else if (hardware.webgpu.isFallbackAdapter) {
    warnings.push(
      'Software WebGPU fallback adapter detected; hardware GPU acceleration is required.',
    );
    hasHardBlocker = true;
    webgpuUsable = false;
  } else {
    if (!hardware.webgpu.shaderF16Supported) {
      warnings.push('WebGPU shader-f16 feature is required for NanoDiffuser.');
      hasHardBlocker = true;
      webgpuUsable = false;
    }

    if (
      hardware.webgpu.maxBufferSize === null ||
      hardware.webgpu.maxBufferSize < model.minMaxBufferSizeBytes
    ) {
      const detectedLabel =
        hardware.webgpu.maxBufferSize === null
          ? 'unknown'
          : `${toMb(hardware.webgpu.maxBufferSize)} MB`;
      warnings.push(
        `WebGPU maxBufferSize (${detectedLabel}) is below the ${toMb(model.minMaxBufferSizeBytes)} MB requirement.`,
      );
      hasHardBlocker = true;
      webgpuUsable = false;
    }
  }

  if (hardware.storage.availableBytes === null) {
    warnings.push('Browser did not report storage quota; ensure sufficient disk space is free.');
  } else if (
    hardware.storage.availableBytes <=
    model.estimatedSizeBytes * STORAGE_QUOTA_HEADROOM_FACTOR
  ) {
    warnings.push('Insufficient browser storage quota for model download and caching.');
    hasHardBlocker = true;
  }

  if (hardware.memory.deviceMemoryGb !== null && hardware.memory.deviceMemoryGb < model.minMemoryGb) {
    warnings.push(
      `Reported device memory (${hardware.memory.deviceMemoryGb} GB) is below the ${model.minMemoryGb} GB minimum.`,
    );
    hasHardBlocker = true;
  }

  return {
    status: hasHardBlocker ? 'unsupported' : 'optimal',
    recommendedAccelerator: webgpuUsable ? 'webgpu' : 'none',
    estimatedMemoryMB,
    warnings,
  };
}
