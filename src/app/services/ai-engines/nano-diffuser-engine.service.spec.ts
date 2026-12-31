import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NANO_DIFFUSER_MODEL_ID } from '../onnx/onnx-model-catalog';
import { OnnxModelManagementService } from '../onnx/onnx-model-management.service';
import type {
  NanoDiffuserManifest,
  OnnxModelFileSpec,
} from '../onnx/onnx-model-management.types';
import {
  NANO_DIFFUSER_IDLE_TIMEOUT_MS,
  NanoDiffuserEngineService,
} from './nano-diffuser-engine.service';
import {
  NANO_DIFFUSER_WORKER_FACTORY,
  type NanoDiffuserWorkerLike,
  type NanoDiffuserWorkerRequest,
  type NanoDiffuserWorkerResponse,
} from './nano-diffuser.types';

const TEST_MANIFEST: NanoDiffuserManifest = {
  format: 'sdxs-webgpu-v1',
  modelId: NANO_DIFFUSER_MODEL_ID,
  width: 512,
  height: 512,
  latentShape: [1, 4, 64, 64],
  maxPromptTokens: 77,
  models: {
    textEncoder: 'text_encoder_q4.onnx',
    unet: 'unet_mixed_q4q8.onnx',
    decoder: 'vae_decoder_fp16.onnx',
  },
  scheduler: {
    timestep: 999,
    initNoiseSigma: 1,
    modelInputScale: 1,
    sampleCoefficient: 1,
    outputCoefficient: -1,
  },
};

function makeFakeCachedFiles(): Record<OnnxModelFileSpec['key'], ArrayBuffer> {
  const enc = new TextEncoder();
  return {
    manifest: enc.encode(JSON.stringify(TEST_MANIFEST)).buffer.slice(0),
    textEncoder: new ArrayBuffer(8),
    textEncoderData: new ArrayBuffer(8),
    unet: new ArrayBuffer(8),
    unetData: new ArrayBuffer(8),
    decoder: new ArrayBuffer(8),
    decoderData: new ArrayBuffer(8),
    tokenizer: enc.encode('{}').buffer.slice(0),
    tokenizerConfig: enc.encode('{}').buffer.slice(0),
  };
}

class MockNanoDiffuserWorker implements NanoDiffuserWorkerLike {
  readonly sent: { message: NanoDiffuserWorkerRequest; transfer?: Transferable[] }[] = [];
  terminated = false;
  private readonly messageListeners: ((event: MessageEvent<NanoDiffuserWorkerResponse>) => void)[] =
    [];
  private readonly errorListeners: ((event: ErrorEvent) => void)[] = [];

  postMessage(message: NanoDiffuserWorkerRequest, transfer?: Transferable[]): void {
    this.sent.push({ message, transfer });
  }

  terminate(): void {
    this.terminated = true;
  }

  addEventListener(
    type: 'message' | 'error',
    listener: (event: MessageEvent<NanoDiffuserWorkerResponse> | ErrorEvent) => void,
  ): void {
    if (type === 'message') {
      this.messageListeners.push(
        listener as (event: MessageEvent<NanoDiffuserWorkerResponse>) => void,
      );
    } else {
      this.errorListeners.push(listener as (event: ErrorEvent) => void);
    }
  }

  emit(data: NanoDiffuserWorkerResponse): void {
    const event = { data } as MessageEvent<NanoDiffuserWorkerResponse>;
    for (const listener of this.messageListeners) {
      listener(event);
    }
  }
}

describe('NanoDiffuserEngineService', () => {
  let createdWorkers: MockNanoDiffuserWorker[];
  let registeredUnloadHook: (() => Promise<void> | void) | undefined;
  let readCachedModelFilesMock: ReturnType<typeof vi.fn>;
  let service: NanoDiffuserEngineService;

  beforeEach(() => {
    vi.useFakeTimers();
    createdWorkers = [];
    registeredUnloadHook = undefined;
    readCachedModelFilesMock = vi.fn().mockImplementation(async () => makeFakeCachedFiles());

    TestBed.configureTestingModule({
      providers: [
        NanoDiffuserEngineService,
        { provide: PLATFORM_ID, useValue: 'browser' },
        {
          provide: OnnxModelManagementService,
          useValue: {
            readCachedModelFiles: readCachedModelFilesMock,
            registerUnloadHook: vi.fn((modelId: string, hook: () => Promise<void> | void) => {
              if (modelId === NANO_DIFFUSER_MODEL_ID) {
                registeredUnloadHook = hook;
              }
              return vi.fn();
            }),
          },
        },
        {
          provide: NANO_DIFFUSER_WORKER_FACTORY,
          useValue: () => {
            const worker = new MockNanoDiffuserWorker();
            createdWorkers.push(worker);
            return worker;
          },
        },
      ],
    });

    service = TestBed.inject(NanoDiffuserEngineService);
  });

  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  async function initAndResolve(): Promise<MockNanoDiffuserWorker> {
    const initPromise = service.initialize();
    await vi.waitFor(() => {
      expect(createdWorkers.length).toBeGreaterThan(0);
    });
    const worker = createdWorkers[createdWorkers.length - 1];
    const initMsg = worker.sent[0].message;
    worker.emit({ id: initMsg.id, type: 'stage', stage: 'loading-models' });
    expect(service.activeStage()).toBe('loading-models');
    worker.emit({ id: initMsg.id, type: 'result', payload: { ok: true } });
    await initPromise;
    return worker;
  }

  it('initializes worker with zero-copy transferred buffers and sets ready status', async () => {
    const worker = await initAndResolve();

    expect(service.status()).toBe('ready');
    expect(service.activeModelId()).toBe(NANO_DIFFUSER_MODEL_ID);
    expect(service.activeStage()).toBeNull();
    expect(readCachedModelFilesMock).toHaveBeenCalledWith(NANO_DIFFUSER_MODEL_ID);
    expect(worker.sent[0].message.type).toBe('init');
    expect(worker.sent[0].transfer?.length).toBe(8);
  });

  it('rejects empty or whitespace-only prompts', async () => {
    await expect(service.generate({ prompt: '   ' })).rejects.toThrow('Prompt must not be empty.');
    expect(createdWorkers.length).toBe(0);
  });

  it('generates an image with random uint32 seed when omitted and tracks stages', async () => {
    const worker = await initAndResolve();
    const blob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });

    const genPromise = service.generate({ prompt: 'a glowing lotus' });
    await vi.waitFor(() => {
      expect(worker.sent.length).toBe(2);
    });

    const genMsg = worker.sent[1].message;
    expect(genMsg.type).toBe('generate');
    if (genMsg.type !== 'generate') throw new Error('expected generate message');
    expect(genMsg.payload.width).toBe(512);
    expect(genMsg.payload.height).toBe(512);
    expect(Number.isInteger(genMsg.payload.seed)).toBe(true);
    expect(genMsg.payload.seed).toBeGreaterThanOrEqual(0);

    worker.emit({ id: genMsg.id, type: 'stage', stage: 'denoising' });
    expect(service.activeStage()).toBe('denoising');

    worker.emit({
      id: genMsg.id,
      type: 'result',
      payload: {
        blob,
        width: 512,
        height: 512,
        seed: genMsg.payload.seed,
        durationMs: 320,
      },
    });

    const result = await genPromise;
    expect(result.blob).toBe(blob);
    expect(result.seed).toBe(genMsg.payload.seed);
    expect(result.prompt).toBe('a glowing lotus');
    expect(result.modelId).toBe(NANO_DIFFUSER_MODEL_ID);
    expect(result.durationMs).toBe(320);
    expect(service.status()).toBe('ready');
    expect(service.activeStage()).toBeNull();
  });

  it('throws when explicit width/height differ from manifest dimensions', async () => {
    await initAndResolve();
    await expect(
      service.generate({ prompt: 'mountains', width: 256, height: 256 }),
    ).rejects.toThrow('NanoDiffuser only supports 512×512 output');
  });

  it('serializes concurrent generate() calls via FIFO queue', async () => {
    const worker = await initAndResolve();
    const blob1 = new Blob(['one'], { type: 'image/png' });
    const blob2 = new Blob(['two'], { type: 'image/png' });

    const p1 = service.generate({ prompt: 'first', seed: 11 });
    const p2 = service.generate({ prompt: 'second', seed: 22 });

    await vi.waitFor(() => {
      expect(worker.sent.length).toBe(2);
    });
    // Second request must not be dispatched until first completes.
    const firstMsg = worker.sent[1].message;
    expect(worker.sent.length).toBe(2);

    worker.emit({
      id: firstMsg.id,
      type: 'result',
      payload: { blob: blob1, width: 512, height: 512, seed: 11, durationMs: 100 },
    });
    const r1 = await p1;
    expect(r1.seed).toBe(11);

    await vi.waitFor(() => {
      expect(worker.sent.length).toBe(3);
    });
    const secondMsg = worker.sent[2].message;
    worker.emit({
      id: secondMsg.id,
      type: 'result',
      payload: { blob: blob2, width: 512, height: 512, seed: 22, durationMs: 120 },
    });
    const r2 = await p2;
    expect(r2.seed).toBe(22);
  });

  it('terminates worker and resets state to idle when aborted mid-generation', async () => {
    const worker = await initAndResolve();
    const controller = new AbortController();

    const genPromise = service.generate({ prompt: 'forest', seed: 42 }, controller.signal);
    await vi.waitFor(() => {
      expect(worker.sent.length).toBe(2);
    });

    controller.abort();

    await expect(genPromise).rejects.toMatchObject({ name: 'AbortError' });
    expect(worker.terminated).toBe(true);
    expect(service.status()).toBe('idle');
    expect(service.activeModelId()).toBeNull();
  });

  it('unloads worker automatically after idle timeout', async () => {
    const worker = await initAndResolve();

    await vi.advanceTimersByTimeAsync(NANO_DIFFUSER_IDLE_TIMEOUT_MS);

    await vi.waitFor(() => {
      expect(worker.sent.some((s) => s.message.type === 'unload')).toBe(true);
    });
    const unloadMsg = worker.sent.find((s) => s.message.type === 'unload')!.message;
    worker.emit({ id: unloadMsg.id, type: 'result', payload: { ok: true } });

    await vi.waitFor(() => {
      expect(worker.terminated).toBe(true);
      expect(service.status()).toBe('idle');
    });
  });

  it('unloads when registered OnnxModelManagementService delete hook fires', async () => {
    const worker = await initAndResolve();
    expect(registeredUnloadHook).toBeDefined();

    const hookPromise = registeredUnloadHook!();
    await vi.waitFor(() => {
      expect(worker.sent.some((s) => s.message.type === 'unload')).toBe(true);
    });
    const unloadMsg = worker.sent.find((s) => s.message.type === 'unload')!.message;
    worker.emit({ id: unloadMsg.id, type: 'result', payload: { ok: true } });
    await hookPromise;

    expect(worker.terminated).toBe(true);
    expect(service.status()).toBe('idle');
  });
});
