import type { EmbeddingInput } from '@litert-lm/core';
import type {
  EmbeddingTaskType,
  OpenAiContentPart,
  OpenAiEmbeddingInput,
  OpenAiEmbeddingInputItem,
} from './ai-engine.types';
import { toLiteRtContentParts } from './multimodal.utils';

const EMBEDDING_TASK_PREFIXES: Readonly<Record<EmbeddingTaskType, string>> = {
  search_document: 'task: search result | text: ',
  search_query: 'task: search query | text: ',
  classification: 'task: classification | text: ',
  clustering: 'task: clustering | text: ',
  similarity: 'task: sentence similarity | text: ',
};

function isOpenAiContentPart(value: unknown): value is OpenAiContentPart {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { type?: unknown };
  return (
    candidate.type === 'text' ||
    candidate.type === 'image_url' ||
    candidate.type === 'input_audio'
  );
}

function isOpenAiContentPartArray(value: unknown): value is readonly OpenAiContentPart[] {
  return Array.isArray(value) && value.length > 0 && isOpenAiContentPart(value[0]);
}

function validateEmbeddingItem(item: OpenAiEmbeddingInputItem): void {
  if (typeof item === 'string') {
    if (item.trim().length === 0) {
      throw new Error('Embedding text input cannot be empty.');
    }
    return;
  }

  if (item instanceof Blob) {
    if (item.size === 0) {
      throw new Error('Embedding Blob input cannot be empty.');
    }
    return;
  }

  if (Array.isArray(item)) {
    if (item.length === 0) {
      throw new Error('Embedding multimodal input cannot be empty.');
    }
    for (const part of item) {
      if (part.type === 'text' && part.text.trim().length === 0) {
        throw new Error('Embedding text content part cannot be empty.');
      }
    }
  }
}

/**
 * Normalizes single or batch embedding inputs into an ordered item list and validates each item.
 */
export function normalizeEmbeddingInputs(input: OpenAiEmbeddingInput): {
  readonly items: readonly OpenAiEmbeddingInputItem[];
  readonly isBatch: boolean;
} {
  if (typeof input === 'string' || input instanceof Blob) {
    validateEmbeddingItem(input);
    return { items: [input], isBatch: false };
  }

  if (!Array.isArray(input) || input.length === 0) {
    throw new Error('Embedding input cannot be empty.');
  }

  if (isOpenAiContentPartArray(input)) {
    validateEmbeddingItem(input);
    return { items: [input], isBatch: false };
  }

  const items = input as readonly OpenAiEmbeddingInputItem[];
  for (const item of items) {
    validateEmbeddingItem(item);
  }
  return { items, isBatch: true };
}

/**
 * Detects whether any embedding input item requires vision or audio encoders.
 */
export function detectEmbeddingModalities(items: readonly OpenAiEmbeddingInputItem[]): {
  readonly hasVision: boolean;
  readonly hasAudio: boolean;
} {
  let hasVision = false;
  let hasAudio = false;

  for (const item of items) {
    if (typeof item === 'string') continue;

    if (item instanceof Blob) {
      if (item.type.startsWith('image/')) hasVision = true;
      if (item.type.startsWith('audio/')) hasAudio = true;
      continue;
    }

    if (Array.isArray(item)) {
      for (const part of item) {
        if (part.type === 'image_url') hasVision = true;
        if (part.type === 'input_audio') hasAudio = true;
      }
    }
  }

  return { hasVision, hasAudio };
}

/**
 * Prepends the EmbeddingGemma 2 task instruction prefix when `taskType` is specified.
 */
export function applyEmbeddingTaskPrefix(text: string, taskType?: EmbeddingTaskType): string {
  const trimmed = text.trim();
  if (!taskType) return trimmed;
  return `${EMBEDDING_TASK_PREFIXES[taskType]}${trimmed}`;
}

/**
 * Converts an OpenAI-style embedding input item into a LiteRT-LM `EmbeddingInput`.
 */
export async function toLiteRtEmbeddingInput(
  item: OpenAiEmbeddingInputItem,
  taskType?: EmbeddingTaskType,
): Promise<EmbeddingInput> {
  if (typeof item === 'string') {
    return applyEmbeddingTaskPrefix(item, taskType);
  }

  if (item instanceof Blob) {
    return item;
  }

  const parts = await toLiteRtContentParts(item);
  if (!taskType) {
    return parts;
  }

  return parts.map((part) =>
    part.type === 'text' ? { ...part, text: applyEmbeddingTaskPrefix(part.text, taskType) } : part,
  );
}

/**
 * Encodes an embedding vector as a base64 string of little-endian IEEE 754 32-bit floats.
 */
export function encodeEmbeddingBase64(vector: readonly number[]): string {
  const buffer = new ArrayBuffer(vector.length * 4);
  const view = new DataView(buffer);
  for (let i = 0; i < vector.length; i += 1) {
    view.setFloat32(i * 4, vector[i], true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
