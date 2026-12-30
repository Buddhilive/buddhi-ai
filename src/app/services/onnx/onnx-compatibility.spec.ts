import { evaluateOnnxCompatibility } from './onnx-compatibility';
import { NANO_DIFFUSER_MODEL_ID, ONNX_MODEL_CATALOG } from './onnx-model-catalog';
import type { HardwareProfile } from '../model-management.types';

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

describe('onnx-compatibility', () => {
  const nanoDiffuser = ONNX_MODEL_CATALOG.find((m) => m.id === NANO_DIFFUSER_MODEL_ID)!;

  it('marks NanoDiffuser as optimal when hardware WebGPU, shader-f16, buffer, storage, and RAM meet requirements', () => {
    const result = evaluateOnnxCompatibility(nanoDiffuser, makeHardware());
    expect(result.status).toBe('optimal');
    expect(result.recommendedAccelerator).toBe('webgpu');
    expect(result.warnings).toEqual([]);
  });

  it('marks non-browser environments as unsupported', () => {
    const result = evaluateOnnxCompatibility(nanoDiffuser, makeHardware({ isBrowser: false }));
    expect(result.status).toBe('unsupported');
    expect(result.recommendedAccelerator).toBe('none');
  });

  it('marks missing WebGPU as unsupported', () => {
    const hw = makeHardware({
      webgpu: { ...makeHardware().webgpu, available: false, shaderF16Supported: false },
    });
    const result = evaluateOnnxCompatibility(nanoDiffuser, hw);
    expect(result.status).toBe('unsupported');
    expect(result.recommendedAccelerator).toBe('none');
  });

  it('marks fallback WebGPU adapters as unsupported', () => {
    const hw = makeHardware({
      webgpu: { ...makeHardware().webgpu, isFallbackAdapter: true },
    });
    const result = evaluateOnnxCompatibility(nanoDiffuser, hw);
    expect(result.status).toBe('unsupported');
    expect(result.recommendedAccelerator).toBe('none');
  });

  it('enforces hard shader-f16 gate', () => {
    const hw = makeHardware({
      webgpu: { ...makeHardware().webgpu, shaderF16Supported: false },
    });
    const result = evaluateOnnxCompatibility(nanoDiffuser, hw);
    expect(result.status).toBe('unsupported');
    expect(result.recommendedAccelerator).toBe('none');
    expect(result.warnings.some((w) => w.includes('shader-f16'))).toBe(true);
  });

  it('blocks when maxBufferSize is null or below minimum', () => {
    const hwLow = makeHardware({
      webgpu: { ...makeHardware().webgpu, maxBufferSize: 128 * 1024 * 1024 },
    });
    const resLow = evaluateOnnxCompatibility(nanoDiffuser, hwLow);
    expect(resLow.status).toBe('unsupported');
    expect(resLow.warnings.some((w) => w.includes('maxBufferSize'))).toBe(true);

    const hwNull = makeHardware({
      webgpu: { ...makeHardware().webgpu, maxBufferSize: null },
    });
    const resNull = evaluateOnnxCompatibility(nanoDiffuser, hwNull);
    expect(resNull.status).toBe('unsupported');
    expect(resNull.recommendedAccelerator).toBe('none');
  });

  it('blocks when storage quota is insufficient for 1.2x headroom', () => {
    const hw = makeHardware({
      storage: { quotaBytes: 450_000_000, usageBytes: 0, availableBytes: 450_000_000 },
    });
    const result = evaluateOnnxCompatibility(nanoDiffuser, hw);
    expect(result.status).toBe('unsupported');
    expect(result.warnings.some((w) => w.includes('storage quota'))).toBe(true);
  });

  it('allows with warning when storage estimate is null', () => {
    const hw = makeHardware({
      storage: { quotaBytes: null, usageBytes: null, availableBytes: null },
    });
    const result = evaluateOnnxCompatibility(nanoDiffuser, hw);
    expect(result.status).toBe('optimal');
    expect(result.recommendedAccelerator).toBe('webgpu');
    expect(result.warnings.some((w) => w.includes('did not report storage quota'))).toBe(true);
  });

  it('blocks when deviceMemory is below minimum', () => {
    const hw = makeHardware({
      memory: { deviceMemoryGb: 2, isDeviceMemoryCapped: false, jsHeapSizeLimitBytes: null },
    });
    const result = evaluateOnnxCompatibility(nanoDiffuser, hw);
    expect(result.status).toBe('unsupported');
    expect(result.warnings.some((w) => w.includes('device memory'))).toBe(true);
  });
});
