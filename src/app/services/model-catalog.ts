import type { EngineModalityCapabilities, ManagedModelDefinition } from './model-management.types';

export const BUILT_IN_AI_IMAGE_MIME_TYPES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
];

export const BUILT_IN_AI_AUDIO_MIME_TYPES: readonly string[] = [
  'audio/wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/webm',
];

// Matches @litert-lm/core SUPPORTED_IMAGE_MIME_TYPES without pulling @litert-lm/core into the initial bundle
export const LITERT_IMAGE_MIME_TYPES: readonly string[] = [
  'image/jpeg',
  'image/png',
  'image/bmp',
  'image/gif',
  'image/x-tga',
  'image/vnd.adobe.photoshop',
  'image/vnd.radiance',
  'image/x-portable-pixmap',
  'image/x-portable-graymap',
];

// Matches @litert-lm/core SUPPORTED_AUDIO_MIME_TYPES without pulling @litert-lm/core into the initial bundle
export const LITERT_AUDIO_MIME_TYPES: readonly string[] = [
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp3',
  'audio/mpeg',
  'audio/flac',
  'audio/x-flac',
];

const BUILT_IN_MULTIMODAL_CAPABILITIES: EngineModalityCapabilities = {
  modalities: ['text', 'image', 'audio'],
  acceptedImageMimeTypes: BUILT_IN_AI_IMAGE_MIME_TYPES,
  acceptedAudioMimeTypes: BUILT_IN_AI_AUDIO_MIME_TYPES,
};

const LITERT_MULTIMODAL_CAPABILITIES: EngineModalityCapabilities = {
  modalities: ['text', 'image', 'audio'],
  acceptedImageMimeTypes: LITERT_IMAGE_MIME_TYPES,
  acceptedAudioMimeTypes: LITERT_AUDIO_MIME_TYPES,
};

export const MODEL_CACHE_NAME = 'buddhi-ai-models-v1';

export const MODEL_CATALOG: readonly ManagedModelDefinition[] = [
  {
    id: 'gemini-nano-prompt',
    name: 'Gemini Nano (Prompt API)',
    provider: 'Google Chrome Built-in AI',
    description:
      'On-device general-purpose language model managed by Chrome for private chat, reasoning, and Q&A.',
    sourceType: 'built-in',
    category: 'built-in',
    apiKind: 'language-model',
    estimatedSizeBytes: 1_700_000_000,
    minMemoryGb: 4,
    capabilities: ['Chat', 'Reasoning', 'Offline-ready'],
    modalityCapabilities: BUILT_IN_MULTIMODAL_CAPABILITIES,
  },
  {
    id: 'gemini-nano-summarizer',
    name: 'Gemini Nano (Summarizer API)',
    provider: 'Google Chrome Built-in AI',
    description:
      'Task-tuned on-device summarization model for condensing papers, notes, and long transcripts.',
    sourceType: 'built-in',
    category: 'built-in',
    apiKind: 'summarizer',
    estimatedSizeBytes: 1_700_000_000,
    minMemoryGb: 4,
    capabilities: ['Summarization', 'Key Points', 'Offline-ready'],
  },
  {
    id: 'gemini-nano-translator',
    name: 'Gemini Nano (Translate API)',
    provider: 'Google Chrome Built-in AI',
    description:
      'On-device language translation model managed by Chrome for fast, private multilingual text translation.',
    sourceType: 'built-in',
    category: 'built-in',
    apiKind: 'translator',
    estimatedSizeBytes: 500_000_000,
    minMemoryGb: 4,
    capabilities: ['Translation', 'Multilingual', 'Offline-ready'],
  },
  {
    id: 'litert-gemma-4-e4b-it',
    name: 'Gemma 4 E4B Instruct (LiteRT-LM)',
    provider: 'Hugging Face / Web LLM',
    description:
      'High-capability 4B instruction-tuned Gemma 4 LiteRT-LM model cached locally from Hugging Face for WebGPU inference.',
    sourceType: 'cache-api',
    category: 'llm',
    huggingfaceRepo: 'litert-community/gemma-4-E4B-it-litert-lm',
    downloadUrl:
      'https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm/resolve/main/gemma-4-E4B-it.litertlm',
    estimatedSizeBytes: 4_500_000_000,
    minMemoryGb: 8,
    minMaxBufferSizeBytes: 256 * 1024 * 1024,
    supportsWebNn: false,
    estimatedRuntimeOverheadMb: 1200,
    requiresWebGpu: true,
    capabilities: ['Chat', 'WebGPU', 'LiteRT-LM'],
    modalityCapabilities: LITERT_MULTIMODAL_CAPABILITIES,
  },
  {
    id: 'litert-gemma-4-e2b-it',
    name: 'Gemma 4 E2B Instruct (LiteRT-LM)',
    provider: 'Hugging Face / Web LLM',
    description:
      'Balanced 2B instruction-tuned Gemma 4 LiteRT-LM model cached locally from Hugging Face for responsive browser chat.',
    sourceType: 'cache-api',
    category: 'llm',
    huggingfaceRepo: 'litert-community/gemma-4-E2B-it-litert-lm',
    downloadUrl:
      'https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it.litertlm',
    estimatedSizeBytes: 2_500_000_000,
    minMemoryGb: 4,
    minMaxBufferSizeBytes: 256 * 1024 * 1024,
    supportsWebNn: false,
    estimatedRuntimeOverheadMb: 800,
    requiresWebGpu: true,
    capabilities: ['Chat', 'WebGPU', 'LiteRT-LM'],
    modalityCapabilities: LITERT_MULTIMODAL_CAPABILITIES,
  },
  {
    id: 'litert-embeddinggemma-2-740m',
    name: 'EmbeddingGemma 2 740M (LiteRT-LM)',
    provider: 'Hugging Face / Web LLM',
    description:
      'Compact 740M LiteRT-LM embedding model from Hugging Face for local semantic search and document retrieval.',
    sourceType: 'cache-api',
    category: 'embedding',
    huggingfaceRepo: 'litert-community/embeddinggemma-2-740m-litert-lm',
    downloadUrl:
      'https://huggingface.co/litert-community/embeddinggemma-2-740m-litert-lm/resolve/main/embeddinggemma-2-740m.litertlm',
    estimatedSizeBytes: 750_000_000,
    minMemoryGb: 2,
    minMaxBufferSizeBytes: 128 * 1024 * 1024,
    supportsWebNn: true,
    estimatedRuntimeOverheadMb: 350,
    requiresWebGpu: false,
    capabilities: ['Embeddings', 'Semantic Search', 'LiteRT-LM'],
  },
];
