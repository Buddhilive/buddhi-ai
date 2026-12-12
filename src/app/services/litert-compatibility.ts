import type {
  AcceleratorBackend,
  CompatibilityStatus,
  HardwareProfile,
  ManagedModelDefinition,
  ModelCompatibilityDiagnostic,
} from './model-management.types';

export const MIN_WEBGPU_BUFFER_BYTES = 256 * 1024 * 1024; // 256 MB
export const MAX_WASM_MODEL_BYTES = 1_600_000_000; // 1.6 GB
export const STORAGE_QUOTA_HEADROOM_FACTOR = 1.2;

function toMb(bytes: number): number {
  return Math.round(bytes / (1024 * 1024));
}

export function isHardwareWebGpuReady(
  hardware: HardwareProfile,
  requiredBufferBytes = MIN_WEBGPU_BUFFER_BYTES,
): boolean {
  if (!hardware.webgpu.available || hardware.webgpu.isFallbackAdapter) {
    return false;
  }
  const maxBuffer = hardware.webgpu.maxBufferSize;
  if (maxBuffer === null) {
    return false;
  }
  return maxBuffer >= Math.max(MIN_WEBGPU_BUFFER_BYTES, requiredBufferBytes);
}

export function selectActiveBackend(hardware: HardwareProfile): AcceleratorBackend {
  if (isHardwareWebGpuReady(hardware, MIN_WEBGPU_BUFFER_BYTES)) {
    return 'webgpu';
  }
  if (hardware.webnn.npuAvailable) {
    return 'webnn';
  }
  return 'wasm';
}

export function selectOptimalBackendForModel(
  model: ManagedModelDefinition,
  hardware: HardwareProfile,
): { backend: AcceleratorBackend; warnings: string[] } {
  const warnings: string[] = [];
  const requiredBufferBytes = model.minMaxBufferSizeBytes ?? MIN_WEBGPU_BUFFER_BYTES;

  if (hardware.webgpu.available && hardware.webgpu.isFallbackAdapter) {
    warnings.push('Software WebGPU fallback detected; switching to WASM CPU');
  } else if (
    hardware.webgpu.available &&
    !hardware.webgpu.isFallbackAdapter &&
    hardware.webgpu.maxBufferSize !== null &&
    hardware.webgpu.maxBufferSize < requiredBufferBytes
  ) {
    warnings.push(
      `WebGPU maxBufferSize (${toMb(hardware.webgpu.maxBufferSize)} MB) is below the ${toMb(requiredBufferBytes)} MB requirement`,
    );
  }

  if (isHardwareWebGpuReady(hardware, requiredBufferBytes)) {
    return { backend: 'webgpu', warnings };
  }

  if (hardware.webnn.npuAvailable && model.supportsWebNn) {
    return { backend: 'webnn', warnings };
  }

  return { backend: 'wasm', warnings };
}

export function estimateModelMemoryMb(
  model: ManagedModelDefinition,
  backend: AcceleratorBackend,
  hardware: HardwareProfile,
): number {
  const baseWeightMb = toMb(model.estimatedSizeBytes);
  const overheadMb = model.estimatedRuntimeOverheadMb ?? Math.round(baseWeightMb * 0.25);

  if (backend === 'webgpu' && hardware.webgpu.shaderF16Supported) {
    // shader-f16 reduces working activation & weight footprint in VRAM.
    return Math.round(baseWeightMb * 0.85 + overheadMb * 0.8);
  }

  return Math.round(baseWeightMb + overheadMb);
}

/**
 * Evaluates whether a LiteRT-LM model can safely download, cache, and run on the detected
 * browser hardware without OOM or buffer-limit failures.
 */
export function evaluateModelCompatibility(
  model: ManagedModelDefinition,
  hardware: HardwareProfile,
): ModelCompatibilityDiagnostic {
  const { backend, warnings } = selectOptimalBackendForModel(model, hardware);
  const estimatedMemoryMB = estimateModelMemoryMb(model, backend, hardware);

  let hasHardBlocker = false;
  let hasMarginalSignal = false;

  if (!hardware.isBrowser) {
    return {
      status: 'unsupported',
      recommendedAccelerator: 'wasm',
      estimatedMemoryMB,
      warnings: ['Browser environment required for hardware profiling and inference.'],
    };
  }

  // Storage check: require 1.2x headroom for downloading + Cache API persistence.
  if (
    hardware.storage.availableBytes !== null &&
    hardware.storage.availableBytes <= model.estimatedSizeBytes * STORAGE_QUOTA_HEADROOM_FACTOR
  ) {
    warnings.push('Insufficient browser storage quota');
    hasHardBlocker = true;
  }

  // WASM CPU fallback size cap to prevent browser tab OOM crashes.
  if (backend === 'wasm' && model.estimatedSizeBytes > MAX_WASM_MODEL_BYTES) {
    warnings.push(
      `Model size (${(model.estimatedSizeBytes / 1_000_000_000).toFixed(1)} GB) exceeds the 1.6 GB safe limit for CPU-only WASM`,
    );
    hasHardBlocker = true;
  } else if (backend === 'wasm') {
    warnings.push('Running on CPU-only WASM fallback; inference will be slower than GPU/NPU');
    hasMarginalSignal = true;
  }

  // Device memory check (note: Chromium caps navigator.deviceMemory at 8 GB).
  const deviceMemoryGb = hardware.memory.deviceMemoryGb;
  if (model.minMemoryGb !== undefined && deviceMemoryGb !== null) {
    if (deviceMemoryGb < model.minMemoryGb) {
      warnings.push(
        `Reported device memory (${deviceMemoryGb} GB) is below the ${model.minMemoryGb} GB minimum`,
      );
      hasHardBlocker = true;
    } else if (deviceMemoryGb === model.minMemoryGb && !hardware.memory.isDeviceMemoryCapped) {
      warnings.push(
        `Device memory (${deviceMemoryGb} GB) is right at the ${model.minMemoryGb} GB minimum`,
      );
      hasMarginalSignal = true;
    }
  } else if (deviceMemoryGb === null && model.estimatedSizeBytes > MAX_WASM_MODEL_BYTES) {
    warnings.push('Browser did not report deviceMemory; memory headroom cannot be guaranteed');
    hasMarginalSignal = true;
  }

  if (backend === 'webgpu' && !hardware.webgpu.shaderF16Supported) {
    warnings.push('WebGPU shader-f16 is unavailable; higher VRAM usage expected');
    hasMarginalSignal = true;
  }

  let status: CompatibilityStatus;
  if (hasHardBlocker) {
    status = 'unsupported';
  } else if (hasMarginalSignal) {
    status = 'marginal';
  } else if (
    (backend === 'webgpu' && hardware.webgpu.shaderF16Supported) ||
    (backend === 'webnn' && hardware.webnn.npuAvailable)
  ) {
    status = 'optimal';
  } else {
    status = 'supported';
  }

  return {
    status,
    recommendedAccelerator: backend,
    estimatedMemoryMB,
    warnings,
  };
}
