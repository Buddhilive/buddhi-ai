import {
  probeCpu,
  probeMemory,
  probeStorage,
  probeSystemHardware,
  probeWebGpu,
  probeWebNn,
} from './hardware-profiler';

describe('hardware-profiler', () => {
  const originalGpuDescriptor = Object.getOwnPropertyDescriptor(navigator, 'gpu');
  const originalMlDescriptor = Object.getOwnPropertyDescriptor(navigator, 'ml');
  const originalStorageDescriptor = Object.getOwnPropertyDescriptor(navigator, 'storage');
  const originalMemoryDescriptor = Object.getOwnPropertyDescriptor(navigator, 'deviceMemory');
  const originalUadDescriptor = Object.getOwnPropertyDescriptor(navigator, 'userAgentData');
  const originalPerfMemoryDescriptor = Object.getOwnPropertyDescriptor(performance, 'memory');

  afterEach(() => {
    const restore = (
      target: object,
      prop: string,
      descriptor: PropertyDescriptor | undefined,
    ) => {
      if (descriptor) {
        Object.defineProperty(target, prop, descriptor);
      } else {
        delete (target as Record<string, unknown>)[prop];
      }
    };

    restore(navigator, 'gpu', originalGpuDescriptor);
    restore(navigator, 'ml', originalMlDescriptor);
    restore(navigator, 'storage', originalStorageDescriptor);
    restore(navigator, 'deviceMemory', originalMemoryDescriptor);
    restore(navigator, 'userAgentData', originalUadDescriptor);
    restore(performance, 'memory', originalPerfMemoryDescriptor);
    vi.restoreAllMocks();
  });

  it('returns safe empty defaults when isBrowser is false', async () => {
    const profile = await probeSystemHardware(false);
    expect(profile.isBrowser).toBe(false);
    expect(profile.webgpu.available).toBe(false);
    expect(profile.webnn.supported).toBe(false);
    expect(profile.memory.deviceMemoryGb).toBeNull();
  });

  it('extracts WebGPU adapter info, limits, and shader-f16 without throwing', async () => {
    const requestAdapter = vi.fn(async () => ({
      info: {
        vendor: 'nvidia',
        architecture: 'ada',
        device: 'rtx-4070',
        description: 'NVIDIA GeForce RTX 4070',
        isFallbackAdapter: false,
      },
      limits: {
        maxBufferSize: 1024 * 1024 * 1024,
        maxStorageBufferBindingSize: 512 * 1024 * 1024,
        maxComputeWorkgroupStorageSize: 32768,
      },
      features: { has: (f: string) => f === 'shader-f16' },
    }));
    Object.defineProperty(navigator, 'gpu', {
      value: { requestAdapter },
      configurable: true,
    });

    const gpu = await probeWebGpu();
    expect(requestAdapter).toHaveBeenCalledWith({ powerPreference: 'high-performance' });
    expect(gpu.available).toBe(true);
    expect(gpu.isFallbackAdapter).toBe(false);
    expect(gpu.vendor).toBe('nvidia');
    expect(gpu.shaderF16Supported).toBe(true);
    expect(gpu.maxBufferSize).toBe(1024 * 1024 * 1024);
  });

  it('flags software fallback WebGPU adapters (SwiftShader/WARP)', async () => {
    Object.defineProperty(navigator, 'gpu', {
      value: {
        requestAdapter: vi.fn(async () => ({
          info: { description: 'Google SwiftShader', isFallbackAdapter: true },
          limits: { maxBufferSize: 256 * 1024 * 1024 },
          features: { has: () => false },
        })),
      },
      configurable: true,
    });

    const gpu = await probeWebGpu();
    expect(gpu.available).toBe(true);
    expect(gpu.isFallbackAdapter).toBe(true);
  });

  it('tests WebNN NPU and GPU contexts and releases them immediately', async () => {
    const npuDestroy = vi.fn();
    const gpuDestroy = vi.fn();
    const createContext = vi.fn(async (opts: { deviceType: string }) => {
      if (opts.deviceType === 'npu') return { destroy: npuDestroy };
      return { destroy: gpuDestroy };
    });

    Object.defineProperty(navigator, 'ml', {
      value: { createContext },
      configurable: true,
    });

    const webnn = await probeWebNn();
    expect(webnn.supported).toBe(true);
    expect(webnn.npuAvailable).toBe(true);
    expect(webnn.gpuAvailable).toBe(true);
    expect(npuDestroy).toHaveBeenCalledTimes(1);
    expect(gpuDestroy).toHaveBeenCalledTimes(1);
  });

  it('handles privacy-blocked or throwing WebNN/WebGPU/Storage/CPU APIs gracefully', async () => {
    Object.defineProperty(navigator, 'gpu', {
      value: {
        requestAdapter: vi.fn(async () => {
          throw new Error('Blocked by privacy policy');
        }),
      },
      configurable: true,
    });
    Object.defineProperty(navigator, 'ml', {
      value: {
        createContext: vi.fn(async () => {
          throw new Error('No NPU driver');
        }),
      },
      configurable: true,
    });
    Object.defineProperty(navigator, 'storage', {
      value: {
        estimate: vi.fn(async () => {
          throw new Error('Quota error');
        }),
      },
      configurable: true,
    });
    Object.defineProperty(navigator, 'userAgentData', {
      value: {
        getHighEntropyValues: vi.fn(async () => {
          throw new Error('Denied');
        }),
      },
      configurable: true,
    });

    const [gpu, webnn, storage, cpu] = await Promise.all([
      probeWebGpu(),
      probeWebNn(),
      probeStorage(),
      probeCpu(),
    ]);

    expect(gpu.available).toBe(false);
    expect(webnn.npuAvailable).toBe(false);
    expect(storage.availableBytes).toBeNull();
    expect(cpu.architecture).toBeNull();
  });

  it('detects Chromium 8 GB deviceMemory cap and jsHeapSizeLimit', () => {
    Object.defineProperty(navigator, 'deviceMemory', { value: 8, configurable: true });
    Object.defineProperty(performance, 'memory', {
      value: { jsHeapSizeLimit: 4_294_705_152 },
      configurable: true,
    });

    const mem = probeMemory();
    expect(mem.deviceMemoryGb).toBe(8);
    expect(mem.isDeviceMemoryCapped).toBe(true);
    expect(mem.jsHeapSizeLimitBytes).toBe(4_294_705_152);
  });
});
