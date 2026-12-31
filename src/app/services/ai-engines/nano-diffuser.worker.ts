/// <reference lib="webworker" />

import type * as OrtWebGpu from 'onnxruntime-web/webgpu';
import type { NanoDiffuserManifest } from '../onnx/onnx-model-management.types';
import {
  createClipTokenizer,
  type ClipTokenizer,
  type ClipTokenizerConfigJson,
  type ClipTokenizerJson,
} from './clip-tokenizer.utils';
import type {
  ImageGenStage,
  NanoDiffuserWorkerGeneratePayload,
  NanoDiffuserWorkerInitPayload,
  NanoDiffuserWorkerRequest,
  NanoDiffuserWorkerResponse,
} from './nano-diffuser.types';

type OrtModule = typeof OrtWebGpu;

interface LoadedPipeline {
  readonly ort: OrtModule;
  readonly modelId: string;
  readonly manifest: NanoDiffuserManifest;
  readonly tokenizer: ClipTokenizer;
  readonly textEncoder: OrtWebGpu.InferenceSession;
  readonly unet: OrtWebGpu.InferenceSession;
  readonly decoder: OrtWebGpu.InferenceSession;
}

let pipeline: LoadedPipeline | null = null;
let cachedOrt: OrtModule | null = null;
const textDecoder = new TextDecoder();

function post(message: NanoDiffuserWorkerResponse): void {
  self.postMessage(message);
}

function emitStage(id: number, stage: ImageGenStage): void {
  post({ id, type: 'stage', stage });
}

async function loadOrt(): Promise<OrtModule> {
  if (cachedOrt) return cachedOrt;
  const ort = await import('onnxruntime-web/webgpu');
  ort.env.wasm.wasmPaths = '/onnxruntime-web/wasm/';
  cachedOrt = ort;
  return ort;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleGaussianLatent(
  shape: readonly [number, number, number, number],
  seed: number,
  sigma: number,
): Float32Array {
  const size = shape[0] * shape[1] * shape[2] * shape[3];
  const data = new Float32Array(size);
  const rand = mulberry32(seed);

  for (let i = 0; i < size; i += 2) {
    const u1 = Math.max(rand(), 1e-12);
    const u2 = rand();
    const mag = Math.sqrt(-2.0 * Math.log(u1)) * sigma;
    const angle = 2.0 * Math.PI * u2;
    data[i] = mag * Math.cos(angle);
    if (i + 1 < size) {
      data[i + 1] = mag * Math.sin(angle);
    }
  }
  return data;
}

function tensorToFloat32Array(tensor: OrtWebGpu.Tensor): Float32Array {
  const raw = tensor.data;
  if (raw instanceof Float32Array) {
    return raw;
  }
  if (raw instanceof Float64Array) {
    return Float32Array.from(raw);
  }
  // Handle float16 stored as Uint16Array in environments without Float16Array
  if (raw instanceof Uint16Array) {
    const out = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      out[i] = float16BitsToFloat32(raw[i]);
    }
    return out;
  }
  return Float32Array.from(raw as ArrayLike<number>);
}

function float16BitsToFloat32(bits: number): number {
  const sign = (bits & 0x8000) !== 0 ? -1 : 1;
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x03ff;

  if (exponent === 0) {
    return sign * Math.pow(2, -14) * (fraction / 1024);
  }
  if (exponent === 0x1f) {
    return fraction === 0 ? sign * Infinity : NaN;
  }
  return sign * Math.pow(2, exponent - 15) * (1 + fraction / 1024);
}

const f32ToF16Buffer = new ArrayBuffer(4);
const f32View = new Float32Array(f32ToF16Buffer);
const u32View = new Uint32Array(f32ToF16Buffer);

function float32ToFloat16Bits(value: number): number {
  f32View[0] = value;
  const x = u32View[0];

  const sign = (x >>> 16) & 0x8000;
  let exponent = ((x >>> 23) & 0xff) - 127 + 15;
  let mantissa = x & 0x007fffff;

  if (exponent <= 0) {
    if (exponent < -10) {
      return sign;
    }
    mantissa |= 0x00800000;
    const shift = 14 - exponent;
    let halfMantissa = mantissa >>> shift;
    const remainder = mantissa & ((1 << shift) - 1);
    const half = 1 << (shift - 1);
    if (remainder > half || (remainder === half && (halfMantissa & 1) !== 0)) {
      halfMantissa += 1;
    }
    return sign | halfMantissa;
  }

  if (exponent >= 31) {
    if (((x >>> 23) & 0xff) === 0xff && mantissa !== 0) {
      return sign | 0x7e00;
    }
    return sign | 0x7c00;
  }

  let halfMantissa = mantissa >>> 13;
  const remainder = mantissa & 0x1fff;
  if (remainder > 0x1000 || (remainder === 0x1000 && (halfMantissa & 1) !== 0)) {
    halfMantissa += 1;
    if (halfMantissa === 0x0400) {
      halfMantissa = 0;
      exponent += 1;
      if (exponent >= 31) {
        return sign | 0x7c00;
      }
    }
  }

  return sign | (exponent << 10) | halfMantissa;
}

function float32ArrayToFloat16Bits(src: Float32Array): Uint16Array {
  const out = new Uint16Array(src.length);
  for (let i = 0; i < src.length; i++) {
    out[i] = float32ToFloat16Bits(src[i]);
  }
  return out;
}

function getInputType(
  session: OrtWebGpu.InferenceSession,
  inputName: string,
): OrtWebGpu.Tensor.Type | undefined {
  const index = session.inputNames.indexOf(inputName);
  if (index < 0) return undefined;
  const meta = session.inputMetadata[index];
  return meta && meta.isTensor ? meta.type : undefined;
}

function createFloatTensor(
  ort: OrtModule,
  data: Float32Array,
  dims: readonly number[],
  expectedType?: OrtWebGpu.Tensor.Type,
): OrtWebGpu.Tensor {
  if (expectedType === 'float16') {
    return new ort.Tensor('float16', float32ArrayToFloat16Bits(data), dims);
  }
  return new ort.Tensor('float32', data, dims);
}

function ensureTensorDtype(
  ort: OrtModule,
  tensor: OrtWebGpu.Tensor,
  expectedType?: OrtWebGpu.Tensor.Type,
): OrtWebGpu.Tensor {
  if (!expectedType || tensor.type === expectedType) {
    return tensor;
  }
  if (expectedType === 'float16' || expectedType === 'float32') {
    return createFloatTensor(ort, tensorToFloat32Array(tensor), tensor.dims, expectedType);
  }
  return tensor;
}

function decodeChwToRgba(
  decoded: Float32Array,
  width: number,
  height: number,
): Uint8ClampedArray {
  const planeSize = width * height;
  const rgba = new Uint8ClampedArray(planeSize * 4);

  for (let i = 0; i < planeSize; i++) {
    // SDXS / TAESD outputs normalized values in [-1, 1] or [0, 1]; clamp [-1,1]->[0,255]
    const r = Math.min(1, Math.max(0, decoded[i] * 0.5 + 0.5));
    const g = Math.min(1, Math.max(0, decoded[planeSize + i] * 0.5 + 0.5));
    const b = Math.min(1, Math.max(0, decoded[planeSize * 2 + i] * 0.5 + 0.5));

    const offset = i * 4;
    rgba[offset] = Math.round(r * 255);
    rgba[offset + 1] = Math.round(g * 255);
    rgba[offset + 2] = Math.round(b * 255);
    rgba[offset + 3] = 255;
  }

  return rgba;
}

async function encodeRgbaToPngBlob(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<Blob> {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new Error('OffscreenCanvas is unavailable in this worker environment.');
  }
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D context on OffscreenCanvas.');
  }
  const imageData = new ImageData(new Uint8ClampedArray(rgba), width, height);
  ctx.putImageData(imageData, 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

async function releasePipeline(): Promise<void> {
  const current = pipeline;
  pipeline = null;
  if (!current) return;

  await Promise.allSettled([
    current.textEncoder.release(),
    current.unet.release(),
    current.decoder.release(),
  ]);
}

async function handleInit(id: number, payload: NanoDiffuserWorkerInitPayload): Promise<void> {
  emitStage(id, 'loading-models');
  await releasePipeline();

  const ort = await loadOrt();

  const tokenizerJson = JSON.parse(textDecoder.decode(payload.tokenizer)) as ClipTokenizerJson;
  const tokenizerConfigJson = JSON.parse(
    textDecoder.decode(payload.tokenizerConfig),
  ) as ClipTokenizerConfigJson;
  const tokenizer = createClipTokenizer(
    tokenizerJson,
    tokenizerConfigJson,
    payload.manifest.maxPromptTokens,
  );

  // WebGPU EP only allows one InferenceSession.create() call in flight at a time.
  let textEncoder: OrtWebGpu.InferenceSession | null = null;
  let unet: OrtWebGpu.InferenceSession | null = null;
  let decoder: OrtWebGpu.InferenceSession | null = null;
  try {
    textEncoder = await ort.InferenceSession.create(new Uint8Array(payload.textEncoder), {
      executionProviders: ['webgpu'],
      externalData: [
        {
          path: payload.externalDataPaths.textEncoderData,
          data: new Uint8Array(payload.textEncoderData),
        },
      ],
    });
    unet = await ort.InferenceSession.create(new Uint8Array(payload.unet), {
      executionProviders: ['webgpu'],
      externalData: [
        {
          path: payload.externalDataPaths.unetData,
          data: new Uint8Array(payload.unetData),
        },
      ],
    });
    decoder = await ort.InferenceSession.create(new Uint8Array(payload.decoder), {
      executionProviders: ['webgpu'],
      externalData: [
        {
          path: payload.externalDataPaths.decoderData,
          data: new Uint8Array(payload.decoderData),
        },
      ],
    });

    pipeline = {
      ort,
      modelId: payload.modelId,
      manifest: payload.manifest,
      tokenizer,
      textEncoder,
      unet,
      decoder,
    };
  } catch (err) {
    await Promise.allSettled([
      textEncoder?.release(),
      unet?.release(),
      decoder?.release(),
    ]);
    throw err;
  }

  post({ id, type: 'result', payload: { ok: true } });
}

function buildTimestepTensor(
  ort: OrtModule,
  timestep: number,
  expectedType?: OrtWebGpu.Tensor.Type,
): OrtWebGpu.Tensor {
  // SDXS UNet accepts scalar or 1D timestep tensor depending on export.
  if (expectedType === 'int64') {
    return new ort.Tensor('int64', BigInt64Array.from([BigInt(Math.round(timestep))]), [1]);
  }
  if (expectedType === 'int32') {
    return new ort.Tensor('int32', Int32Array.from([Math.round(timestep)]), [1]);
  }
  return createFloatTensor(ort, Float32Array.from([timestep]), [1], expectedType);
}

async function handleGenerate(
  id: number,
  payload: NanoDiffuserWorkerGeneratePayload,
): Promise<void> {
  if (!pipeline) {
    throw new Error('NanoDiffuser worker pipeline is not initialized.');
  }

  const startedAt = performance.now();
  const { ort, manifest, tokenizer, textEncoder, unet, decoder } = pipeline;
  const { scheduler, latentShape } = manifest;

  emitStage(id, 'tokenizing');
  const tokenIds = tokenizer.encode(payload.prompt);
  const inputIdsTensor = new ort.Tensor('int32', tokenIds, [1, tokenIds.length]);

  emitStage(id, 'text-encoding');
  const textEncoderInputName = textEncoder.inputNames[0] ?? 'input_ids';
  const textEncoderOutputs = await textEncoder.run({
    [textEncoderInputName]: inputIdsTensor,
  });
  const textEncoderOutputName = textEncoder.outputNames[0];
  const promptEmbeds = textEncoderOutputs[textEncoderOutputName];
  if (!promptEmbeds) {
    throw new Error('Text encoder produced no output tensor.');
  }

  emitStage(id, 'denoising');
  const latentNoise = sampleGaussianLatent(latentShape, payload.seed, scheduler.initNoiseSigma);
  const scaledInput = new Float32Array(latentNoise.length);
  for (let i = 0; i < latentNoise.length; i++) {
    scaledInput[i] = latentNoise[i] * scheduler.modelInputScale;
  }

  const sampleInputName = unet.inputNames.find((n) => n.includes('sample')) ?? unet.inputNames[0];
  const timestepInputName =
    unet.inputNames.find((n) => n.includes('time')) ?? unet.inputNames[1];
  const encoderHiddenStatesName =
    unet.inputNames.find((n) => n.includes('encoder') || n.includes('hidden')) ??
    unet.inputNames[2];

  const unetFeeds: Record<string, OrtWebGpu.Tensor> = {
    [sampleInputName]: createFloatTensor(
      ort,
      scaledInput,
      [...latentShape],
      getInputType(unet, sampleInputName),
    ),
    [timestepInputName]: buildTimestepTensor(
      ort,
      scheduler.timestep,
      getInputType(unet, timestepInputName),
    ),
    [encoderHiddenStatesName]: ensureTensorDtype(
      ort,
      promptEmbeds,
      getInputType(unet, encoderHiddenStatesName),
    ),
  };

  const unetOutputs = await unet.run(unetFeeds);
  const unetOutputTensor = unetOutputs[unet.outputNames[0]];
  if (!unetOutputTensor) {
    throw new Error('UNet produced no output tensor.');
  }

  const noisePred = tensorToFloat32Array(unetOutputTensor);
  const denoisedLatents = new Float32Array(latentNoise.length);
  for (let i = 0; i < latentNoise.length; i++) {
    denoisedLatents[i] =
      latentNoise[i] * scheduler.sampleCoefficient +
      noisePred[i] * scheduler.outputCoefficient;
  }

  emitStage(id, 'decoding');
  const decoderInputName = decoder.inputNames[0] ?? 'latent_sample';
  const decoderOutputs = await decoder.run({
    [decoderInputName]: createFloatTensor(
      ort,
      denoisedLatents,
      [...latentShape],
      getInputType(decoder, decoderInputName),
    ),
  });
  const decoderOutputTensor = decoderOutputs[decoder.outputNames[0]];
  if (!decoderOutputTensor) {
    throw new Error('VAE decoder produced no output tensor.');
  }

  const decodedPixels = tensorToFloat32Array(decoderOutputTensor);
  const rgba = decodeChwToRgba(decodedPixels, payload.width, payload.height);
  const blob = await encodeRgbaToPngBlob(rgba, payload.width, payload.height);
  const durationMs = Math.max(0, Math.round(performance.now() - startedAt));

  emitStage(id, 'done');
  post({
    id,
    type: 'result',
    payload: {
      blob,
      width: payload.width,
      height: payload.height,
      seed: payload.seed,
      durationMs,
    },
  });
}

self.addEventListener('message', async (event: MessageEvent<NanoDiffuserWorkerRequest>) => {
  const message = event.data;
  try {
    switch (message.type) {
      case 'init':
        await handleInit(message.id, message.payload);
        break;
      case 'generate':
        await handleGenerate(message.id, message.payload);
        break;
      case 'unload':
        await releasePipeline();
        post({ id: message.id, type: 'result', payload: { ok: true } });
        break;
    }
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    post({ id: message.id, type: 'error', error: errorMessage });
  }
});
