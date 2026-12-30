import type { OnnxModelDefinition, OnnxModelFileSpec } from './onnx-model-management.types';

export const ONNX_MODEL_CACHE_NAME = 'buddhi-ai-onnx-models-v1';

export const NANO_DIFFUSER_MODEL_ID = 'nano-diffuser-sdxs-512';
export const NANO_DIFFUSER_REPO = 'utkucoban/NanoDiffuser';
export const NANO_DIFFUSER_REVISION = '898f6af2888da8329a5cf3d87851c6741cd1a3dc';

function buildHfResolveUrl(repo: string, revision: string, repoPath: string): string {
  return `https://huggingface.co/${repo}/resolve/${revision}/${repoPath}`;
}

function makeNanoDiffuserFile(
  key: OnnxModelFileSpec['key'],
  repoPath: string,
  sizeBytes: number,
  externalDataFor?: OnnxModelFileSpec['externalDataFor'],
): OnnxModelFileSpec {
  return {
    key,
    repoPath,
    url: buildHfResolveUrl(NANO_DIFFUSER_REPO, NANO_DIFFUSER_REVISION, repoPath),
    sizeBytes,
    ...(externalDataFor ? { externalDataFor } : {}),
  };
}

export const ONNX_MODEL_CATALOG: readonly OnnxModelDefinition[] = [
  {
    id: NANO_DIFFUSER_MODEL_ID,
    name: 'NanoDiffuser (SDXS-512)',
    provider: 'utkucoban / IDKiro',
    description:
      '1-step local text-to-image diffusion model (512×512) running entirely in-browser on WebGPU.',
    category: 'image-generation',
    runtime: 'onnxruntime-web',
    huggingfaceRepo: NANO_DIFFUSER_REPO,
    repoRevision: NANO_DIFFUSER_REVISION,
    license: 'CreativeML Open RAIL++-M',
    licenseNotice:
      'Licensed under CreativeML Open RAIL++-M. Do not generate unlawful, harmful, deceptive, or non-consensual content.',
    files: [
      makeNanoDiffuserFile('manifest', 'manifest.json', 679),
      makeNanoDiffuserFile('textEncoder', 'text_encoder_q4.onnx', 165_000),
      makeNanoDiffuserFile(
        'textEncoderData',
        'text_encoder_q4.onnx.data',
        66_300_000,
        'textEncoder',
      ),
      makeNanoDiffuserFile('unet', 'unet_mixed_q4q8.onnx', 58_600_000),
      makeNanoDiffuserFile('unetData', 'unet_mixed_q4q8.onnx.data', 269_000_000, 'unet'),
      makeNanoDiffuserFile('decoder', 'vae_decoder_fp16.onnx', 29_900),
      makeNanoDiffuserFile('decoderData', 'vae_decoder_fp16.onnx.data', 2_440_000, 'decoder'),
      makeNanoDiffuserFile('tokenizer', 'tokenizer/tokenizer.json', 3_640_000),
      makeNanoDiffuserFile('tokenizerConfig', 'tokenizer/tokenizer_config.json', 391),
    ],
    estimatedSizeBytes: 400_500_000,
    estimatedRuntimeOverheadMb: 256,
    minMemoryGb: 4,
    minMaxBufferSizeBytes: 256 * 1024 * 1024,
    requiresWebGpu: true,
    requiresShaderF16: true,
    capabilities: ['text-to-image', '512x512', '1-step', 'webgpu-fp16'],
  },
];
