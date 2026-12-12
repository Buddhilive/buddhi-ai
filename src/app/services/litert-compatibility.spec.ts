import { evaluateModelCompatibility, selectOptimalBackendForModel } from './litert-compatibility';
import { MODEL_CATALOG } from './model-catalog';
import type { HardwareProfile } from './model-management.types';

function makeHardware(overrides: Partial<HardwareProfile> = {}): HardwareProfile {
  return {
    isBrowser: true,
    webgpu: {
      available: true,
      isFallbackAdapter: false,
      vendor: 'nvidia',
      architecture: 'ada',
      device: 'rtx',
      description: 'RTX GPU',
      maxBufferSize: 1024 * 1024 * 1024,
      maxStorageBufferBindingSize: 512 * 1024 * 1024,
      maxComputeWorkgroupStorageSize: 32768,
      shaderF16Supported: true,
      webglFallbackRenderer: null,
    },
    webnn: {
      supported: false,
      npuAvailable: false,
      gpuAvailable: false,
    },
    memory: {
      deviceMemoryGb: 8,
      isDeviceMemoryCapped: true,
      jsHeapSizeLimitBytes: 4_000_000_000,
    },
    storage: {
      quotaBytes: 50_000_000_000,
      usageBytes: 0,
      availableBytes: 50_000_000_000,
    },
    cpu: {
      hardwareConcurrency: 16,
      architecture: 'x86',
      bitness: '64',
    },
    ...overrides,
  };
}

describe('litert-compatibility', () => {
  const gemma4E4B = MODEL_CATALOG.find((m) => m.id === 'litert-gemma-4-e4b-it')!;
  const gemma4E2B = MODEL_CATALOG.find((m) => m.id === 'litert-gemma-4-e2b-it')!;
  const embeddingGemma = MODEL_CATALOG.find((m) => m.id === 'litert-embeddinggemma-2-740m')!;

  it('marks Gemma 4 E4B as optimal on hardware WebGPU with shader-f16, 8+ GB RAM, and ample storage', () => {
    const result = evaluateModelCompatibility(gemma4E4B, makeHardware());
    expect(result.status).toBe('optimal');
    expect(result.recommendedAccelerator).toBe('webgpu');
    expect(result.warnings).toEqual([]);
  });

  it('rejects software WebGPU fallback (SwiftShader/WARP) and switches to WASM with warning', () => {
    const hw = makeHardware({
      webgpu: {
        ...makeHardware().webgpu,
        isFallbackAdapter: true,
      },
    });
    const backendChoice = selectOptimalBackendForModel(gemma4E2B, hw);
    expect(backendChoice.backend).toBe('wasm');
    expect(backendChoice.warnings).toContain(
      'Software WebGPU fallback detected; switching to WASM CPU',
    );

    const diag = evaluateModelCompatibility(gemma4E2B, hw);
    expect(diag.status).toBe('unsupported');
  });

  it('selects webnn when WebGPU is unavailable, NPU is available, and model supports WebNN', () => {
    const hw = makeHardware({
      webgpu: { ...makeHardware().webgpu, available: false, maxBufferSize: null },
      webnn: { supported: true, npuAvailable: true, gpuAvailable: false },
    });
    const diag = evaluateModelCompatibility(embeddingGemma, hw);
    expect(diag.recommendedAccelerator).toBe('webnn');
    expect(diag.status).toBe('optimal');
  });

  it('blocks models > 1.6 GB on CPU-only WASM fallback to prevent tab OOM', () => {
    const hw = makeHardware({
      webgpu: { ...makeHardware().webgpu, available: false, maxBufferSize: null },
    });
    const diag = evaluateModelCompatibility(gemma4E2B, hw);
    expect(diag.recommendedAccelerator).toBe('wasm');
    expect(diag.status).toBe('unsupported');
    expect(diag.warnings.some((w) => w.includes('1.6 GB'))).toBe(true);

    const embDiag = evaluateModelCompatibility(embeddingGemma, hw);
    expect(embDiag.recommendedAccelerator).toBe('wasm');
    expect(embDiag.status).toBe('marginal');
  });

  it('marks models unsupported when available storage is <= 1.2x model size', () => {
    const hw = makeHardware({
      storage: {
        quotaBytes: 5_000_000_000,
        usageBytes: 0,
        availableBytes: 5_000_000_000, // 4.5 GB * 1.2 = 5.4 GB required
      },
    });
    const diag = evaluateModelCompatibility(gemma4E4B, hw);
    expect(diag.status).toBe('unsupported');
    expect(diag.warnings).toContain('Insufficient browser storage quota');
  });

  it('marks WebGPU without shader-f16 as marginal with higher VRAM warning', () => {
    const hw = makeHardware({
      webgpu: {
        ...makeHardware().webgpu,
        shaderF16Supported: false,
      },
    });
    const diag = evaluateModelCompatibility(gemma4E2B, hw);
    expect(diag.status).toBe('marginal');
    expect(diag.recommendedAccelerator).toBe('webgpu');
    expect(diag.warnings.some((w) => w.includes('shader-f16'))).toBe(true);
  });
});
