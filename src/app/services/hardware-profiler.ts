import type {
  CpuProbeResult,
  HardwareProfile,
  MemoryProbeResult,
  StorageProbeResult,
  WebGpuProbeResult,
  WebNnProbeResult,
} from './model-management.types';

interface GpuAdapterInfoLike {
  readonly vendor?: string;
  readonly architecture?: string;
  readonly device?: string;
  readonly description?: string;
  readonly isFallbackAdapter?: boolean;
}

interface GpuAdapterLimitsLike {
  readonly maxBufferSize?: number;
  readonly maxStorageBufferBindingSize?: number;
  readonly maxComputeWorkgroupStorageSize?: number;
}

interface GpuAdapterLike {
  readonly info?: GpuAdapterInfoLike;
  readonly isFallbackAdapter?: boolean;
  readonly limits?: GpuAdapterLimitsLike;
  readonly features?: { has(feature: string): boolean };
  requestAdapterInfo?(): Promise<GpuAdapterInfoLike>;
}

interface NavigatorWithCapabilities {
  readonly gpu?: {
    requestAdapter?(options?: { powerPreference?: 'high-performance' | 'low-power' }): Promise<GpuAdapterLike | null>;
  };
  readonly ml?: {
    createContext?(options?: { deviceType?: 'npu' | 'gpu' | 'cpu' }): Promise<{ destroy?(): void } | null>;
  };
  readonly deviceMemory?: number;
  readonly hardwareConcurrency?: number;
  readonly userAgentData?: {
    getHighEntropyValues?(hints: readonly string[]): Promise<{
      readonly architecture?: string;
      readonly bitness?: string;
    }>;
  };
}

interface PerformanceWithMemory extends Performance {
  memory?: {
    readonly jsHeapSizeLimit?: number;
  };
}

const DEFAULT_WEBGPU_RESULT: WebGpuProbeResult = {
  available: false,
  isFallbackAdapter: false,
  vendor: null,
  architecture: null,
  device: null,
  description: null,
  maxBufferSize: null,
  maxStorageBufferBindingSize: null,
  maxComputeWorkgroupStorageSize: null,
  shaderF16Supported: false,
  webglFallbackRenderer: null,
};

const DEFAULT_WEBNN_RESULT: WebNnProbeResult = {
  supported: false,
  npuAvailable: false,
  gpuAvailable: false,
};

const DEFAULT_MEMORY_RESULT: MemoryProbeResult = {
  deviceMemoryGb: null,
  isDeviceMemoryCapped: false,
  jsHeapSizeLimitBytes: null,
};

const DEFAULT_STORAGE_RESULT: StorageProbeResult = {
  quotaBytes: null,
  usageBytes: null,
  availableBytes: null,
};

const DEFAULT_CPU_RESULT: CpuProbeResult = {
  hardwareConcurrency: null,
  architecture: null,
  bitness: null,
};

export function createEmptyHardwareProfile(isBrowser = false): HardwareProfile {
  return {
    isBrowser,
    webgpu: { ...DEFAULT_WEBGPU_RESULT },
    webnn: { ...DEFAULT_WEBNN_RESULT },
    memory: { ...DEFAULT_MEMORY_RESULT },
    storage: { ...DEFAULT_STORAGE_RESULT },
    cpu: { ...DEFAULT_CPU_RESULT },
  };
}

function normalizeNonEmpty(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Probes WebGL `WEBGL_debug_renderer_info` purely for display identification when WebGPU
 * is unavailable, immediately releasing the temporary offscreen context.
 */
export function probeWebGlRendererFallback(): string | null {
  try {
    const doc = globalThis.document;
    if (!doc || typeof doc.createElement !== 'function') return null;

    const canvas = doc.createElement('canvas');
    const gl =
      (canvas.getContext('webgl2') as WebGLRenderingContext | null) ??
      (canvas.getContext('webgl') as WebGLRenderingContext | null);
    if (!gl) return null;

    try {
      const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
      if (debugInfo) {
        const unmasked = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
        const normalized = normalizeNonEmpty(unmasked);
        if (normalized) return normalized;
      }
      return normalizeNonEmpty(gl.getParameter(gl.RENDERER));
    } finally {
      const loseContext = gl.getExtension('WEBGL_lose_context');
      loseContext?.loseContext();
    }
  } catch {
    return null;
  }
}

export async function probeWebGpu(): Promise<WebGpuProbeResult> {
  try {
    const nav = globalThis.navigator as NavigatorWithCapabilities | undefined;
    if (!nav?.gpu?.requestAdapter) {
      return {
        ...DEFAULT_WEBGPU_RESULT,
        webglFallbackRenderer: probeWebGlRendererFallback(),
      };
    }

    const adapter = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) {
      return {
        ...DEFAULT_WEBGPU_RESULT,
        webglFallbackRenderer: probeWebGlRendererFallback(),
      };
    }

    let info: GpuAdapterInfoLike | undefined = adapter.info;
    if (!info && typeof adapter.requestAdapterInfo === 'function') {
      try {
        info = await adapter.requestAdapterInfo();
      } catch {
        info = undefined;
      }
    }

    const description = normalizeNonEmpty(info?.description);
    const vendor = normalizeNonEmpty(info?.vendor);
    const architecture = normalizeNonEmpty(info?.architecture);
    const device = normalizeNonEmpty(info?.device);
    const isFallbackAdapter = Boolean(
      info?.isFallbackAdapter ?? adapter.isFallbackAdapter ?? false,
    );

    return {
      available: true,
      isFallbackAdapter,
      vendor,
      architecture,
      device,
      description,
      maxBufferSize: normalizeFiniteNumber(adapter.limits?.maxBufferSize),
      maxStorageBufferBindingSize: normalizeFiniteNumber(
        adapter.limits?.maxStorageBufferBindingSize,
      ),
      maxComputeWorkgroupStorageSize: normalizeFiniteNumber(
        adapter.limits?.maxComputeWorkgroupStorageSize,
      ),
      shaderF16Supported: Boolean(adapter.features?.has?.('shader-f16')),
      webglFallbackRenderer: null,
    };
  } catch {
    return {
      ...DEFAULT_WEBGPU_RESULT,
      webglFallbackRenderer: probeWebGlRendererFallback(),
    };
  }
}

async function testWebNnDevice(
  ml: NonNullable<NavigatorWithCapabilities['ml']>,
  deviceType: 'npu' | 'gpu',
): Promise<boolean> {
  if (typeof ml.createContext !== 'function') return false;
  let context: { destroy?(): void } | null = null;
  try {
    context = await ml.createContext({ deviceType });
    return context !== null && context !== undefined;
  } catch {
    return false;
  } finally {
    try {
      context?.destroy?.();
    } catch {
      // Ignore cleanup errors on partially initialized WebNN contexts.
    }
  }
}

export async function probeWebNn(): Promise<WebNnProbeResult> {
  try {
    const nav = globalThis.navigator as NavigatorWithCapabilities | undefined;
    if (!nav || !('ml' in nav) || !nav.ml) {
      return { ...DEFAULT_WEBNN_RESULT };
    }

    const [npuAvailable, gpuAvailable] = await Promise.all([
      testWebNnDevice(nav.ml, 'npu'),
      testWebNnDevice(nav.ml, 'gpu'),
    ]);

    return {
      supported: true,
      npuAvailable,
      gpuAvailable,
    };
  } catch {
    return { ...DEFAULT_WEBNN_RESULT };
  }
}

export function probeMemory(): MemoryProbeResult {
  try {
    const nav = globalThis.navigator as NavigatorWithCapabilities | undefined;
    const perf = globalThis.performance as PerformanceWithMemory | undefined;
    const deviceMemoryGb = normalizeFiniteNumber(nav?.deviceMemory);
    const jsHeapSizeLimitBytes = normalizeFiniteNumber(perf?.memory?.jsHeapSizeLimit);

    return {
      deviceMemoryGb,
      isDeviceMemoryCapped: deviceMemoryGb !== null && deviceMemoryGb >= 8,
      jsHeapSizeLimitBytes,
    };
  } catch {
    return { ...DEFAULT_MEMORY_RESULT };
  }
}

export async function probeStorage(): Promise<StorageProbeResult> {
  try {
    const estimate = await globalThis.navigator?.storage?.estimate?.();
    if (!estimate || typeof estimate.quota !== 'number' || !Number.isFinite(estimate.quota)) {
      return { ...DEFAULT_STORAGE_RESULT };
    }
    const usage =
      typeof estimate.usage === 'number' && Number.isFinite(estimate.usage) ? estimate.usage : 0;
    return {
      quotaBytes: estimate.quota,
      usageBytes: usage,
      availableBytes: Math.max(0, estimate.quota - usage),
    };
  } catch {
    return { ...DEFAULT_STORAGE_RESULT };
  }
}

export async function probeCpu(): Promise<CpuProbeResult> {
  try {
    const nav = globalThis.navigator as NavigatorWithCapabilities | undefined;
    const hardwareConcurrency = normalizeFiniteNumber(nav?.hardwareConcurrency);

    let architecture: string | null = null;
    let bitness: string | null = null;
    if (nav?.userAgentData?.getHighEntropyValues) {
      try {
        const highEntropy = await nav.userAgentData.getHighEntropyValues([
          'architecture',
          'bitness',
        ]);
        architecture = normalizeNonEmpty(highEntropy?.architecture);
        bitness = normalizeNonEmpty(highEntropy?.bitness);
      } catch {
        // Privacy settings may reject high-entropy UA hints.
      }
    }

    return {
      hardwareConcurrency,
      architecture,
      bitness,
    };
  } catch {
    return { ...DEFAULT_CPU_RESULT };
  }
}

/**
 * Runs all browser hardware and storage probes in parallel without throwing on missing
 * or privacy-blocked APIs.
 */
export async function probeSystemHardware(isBrowser = true): Promise<HardwareProfile> {
  if (!isBrowser || typeof globalThis.navigator === 'undefined') {
    return createEmptyHardwareProfile(false);
  }

  const [webgpu, webnn, storage, cpu] = await Promise.all([
    probeWebGpu(),
    probeWebNn(),
    probeStorage(),
    probeCpu(),
  ]);

  return {
    isBrowser: true,
    webgpu,
    webnn,
    memory: probeMemory(),
    storage,
    cpu,
  };
}
