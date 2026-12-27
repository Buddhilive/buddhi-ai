import { inject, Injectable } from '@angular/core';
import { SettingsService } from '../settings.service';
import type {
  ComputeExecutionBackend,
  ComputeExecutionRequest,
  ComputeExecutionResult,
} from './lab.types';

/**
 * Provisioned stub for an optional 127.0.0.1 local compute bridge (PyTorch/CUDA/native Python).
 * Future implementations will dispatch HTTP/SSE execution jobs to the configured loopback daemon.
 */
@Injectable({ providedIn: 'root' })
export class LocalBridgeComputeBackend implements ComputeExecutionBackend {
  readonly id = 'local-bridge' as const;
  readonly label = 'Local Compute Bridge (127.0.0.1 — Coming Soon)';

  private readonly settings = inject(SettingsService);

  async isAvailable(): Promise<boolean> {
    // Provisioned stub: remains unavailable until the local bridge daemon is wired in a future release.
    const url = this.settings.localComputeBridgeUrl().trim();
    return Boolean(url) && false;
  }

  async execute(_request: ComputeExecutionRequest): Promise<ComputeExecutionResult> {
    return {
      ok: false,
      stdout: '',
      stderr: '',
      metricsJson: null,
      figures: [],
      durationMs: 0,
      backendId: this.id,
      error:
        'Local Compute Bridge (127.0.0.1) is provisioned for future PyTorch/CUDA workloads and is not enabled yet. Experiments currently run in the in-browser Pyodide WASM sandbox.',
    };
  }
}
