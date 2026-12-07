import type { ManagedModelDefinition } from './model-management.types';

export const MODEL_CACHE_NAME = 'buddhi-ai-models-v1';

export const MODEL_CATALOG: readonly ManagedModelDefinition[] = [
  {
    id: 'gemini-nano-prompt',
    name: 'Gemini Nano (Prompt API)',
    provider: 'Google Chrome Built-in AI',
    description:
      'On-device general-purpose language model managed by Chrome for private chat, reasoning, and Q&A.',
    sourceType: 'built-in',
    apiKind: 'language-model',
    estimatedSizeBytes: 1_700_000_000,
    minMemoryGb: 4,
    capabilities: ['Chat', 'Reasoning', 'Offline-ready'],
  },
  {
    id: 'gemini-nano-summarizer',
    name: 'Gemini Nano (Summarizer API)',
    provider: 'Google Chrome Built-in AI',
    description:
      'Task-tuned on-device summarization model for condensing papers, notes, and long transcripts.',
    sourceType: 'built-in',
    apiKind: 'summarizer',
    estimatedSizeBytes: 1_700_000_000,
    minMemoryGb: 4,
    capabilities: ['Summarization', 'Key Points', 'Offline-ready'],
  },
  {
    id: 'all-minilm-l6-v2-onnx',
    name: 'all-MiniLM-L6-v2 (Embeddings)',
    provider: 'Hugging Face / WebML Cache',
    description:
      'Compact 384-dim sentence embedding ONNX weights cached in the browser Cache API for local semantic search.',
    sourceType: 'cache-api',
    downloadUrl:
      'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/onnx/model_quantized.onnx',
    estimatedSizeBytes: 23_000_000,
    minMemoryGb: 2,
    capabilities: ['Embeddings', 'Semantic Search', 'Cache API'],
  },
  {
    id: 'smollm2-360m-instruct-onnx',
    name: 'SmolLM2-360M-Instruct (WebGPU)',
    provider: 'Hugging Face / WebML Cache',
    description:
      'Lightweight quantized local instruct model stored in the Cache API for WebGPU-accelerated fallback inference.',
    sourceType: 'cache-api',
    downloadUrl:
      'https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct/resolve/main/onnx/model_q4.onnx',
    estimatedSizeBytes: 260_000_000,
    minMemoryGb: 4,
    requiresWebGpu: true,
    capabilities: ['Text Generation', 'WebGPU', 'Cache API'],
  },
];
