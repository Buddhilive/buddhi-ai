import type { ContentPart } from '@litert-lm/core';
import type { OpenAiChatMessage, OpenAiContentPart } from './ai-engine.types';

export function extractTextFromContent(
  content: string | readonly OpenAiContentPart[],
): string {
  if (typeof content === 'string') return content;
  return content
    .filter((part): part is Extract<OpenAiContentPart, { type: 'text' }> => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
}

export function detectModalities(messages: readonly OpenAiChatMessage[]): {
  readonly hasImage: boolean;
  readonly hasAudio: boolean;
} {
  let hasImage = false;
  let hasAudio = false;

  for (const msg of messages) {
    if (typeof msg.content === 'string') continue;
    for (const part of msg.content) {
      if (part.type === 'image_url') hasImage = true;
      if (part.type === 'input_audio') hasAudio = true;
    }
  }

  return { hasImage, hasAudio };
}

export function decodeBase64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function resolveUrlToBlob(url: string): Promise<Blob> {
  if (url.startsWith('data:')) {
    const commaIdx = url.indexOf(',');
    if (commaIdx === -1) {
      throw new Error('Invalid data URL in multimodal content.');
    }
    const header = url.slice(5, commaIdx);
    const data = url.slice(commaIdx + 1);
    const mimeType = header.split(';')[0] || 'application/octet-stream';
    if (header.includes(';base64')) {
      return decodeBase64ToBlob(data, mimeType);
    }
    return new Blob([decodeURIComponent(data)], { type: mimeType });
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch multimodal media (${response.status}): ${url}`);
  }
  return response.blob();
}

export async function toLiteRtContentParts(
  content: string | readonly OpenAiContentPart[],
): Promise<ContentPart[]> {
  if (typeof content === 'string') {
    return [{ type: 'text', text: content }];
  }

  const parts: ContentPart[] = [];
  for (const part of content) {
    if (part.type === 'text') {
      parts.push({ type: 'text', text: part.text });
    } else if (part.type === 'image_url') {
      const blob = await resolveUrlToBlob(part.image_url.url);
      parts.push({ type: 'image', data: blob });
    } else if (part.type === 'input_audio') {
      const mime = part.input_audio.format === 'mp3' ? 'audio/mpeg' : `audio/${part.input_audio.format}`;
      const blob = decodeBase64ToBlob(part.input_audio.data, mime);
      parts.push({ type: 'audio', data: blob });
    }
  }
  return parts;
}
