/// <reference lib="webworker" />

import { Engine, type Conversation, type ModelInput } from '@litert-lm/core';
import type {
  OpenAiChatCompletionRequest,
  OpenAiChatCompletionResponse,
  OpenAiChatMessage,
} from './ai-engine.types';
import { extractTextFromContent, toLiteRtContentParts } from './multimodal.utils';

export interface LiteRtWorkerInitPayload {
  readonly modelId: string;
  readonly cacheName: string;
  readonly downloadUrl?: string;
  readonly huggingfaceRepo?: string;
}

export type LiteRtWorkerRequest =
  | { readonly id: number; readonly type: 'init'; readonly payload: LiteRtWorkerInitPayload }
  | {
      readonly id: number;
      readonly type: 'complete';
      readonly payload: OpenAiChatCompletionRequest;
    }
  | { readonly id: number; readonly type: 'destroy' };

export type LiteRtWorkerResponse =
  | { readonly id: number; readonly type: 'ok'; readonly payload?: unknown }
  | {
      readonly id: number;
      readonly type: 'error';
      readonly error: { readonly message: string; readonly name: string };
    };

let activeEngine: Engine | null = null;
let activeConversation: Conversation | null = null;

async function resolveModelInput(payload: LiteRtWorkerInitPayload): Promise<ModelInput> {
  if (payload.downloadUrl && typeof caches !== 'undefined') {
    const cache = await caches.open(payload.cacheName);
    const cachedResponse = await cache.match(payload.downloadUrl);
    if (cachedResponse) {
      return await cachedResponse.blob();
    }
  }
  if (payload.huggingfaceRepo) {
    return `hf://${payload.huggingfaceRepo}`;
  }
  if (payload.downloadUrl) {
    return payload.downloadUrl;
  }
  throw new Error(`No cached model or source URL available for "${payload.modelId}".`);
}

async function cleanupResources(): Promise<void> {
  try {
    await activeConversation?.delete();
  } catch {
    // Ignore cleanup errors during teardown
  } finally {
    activeConversation = null;
  }

  try {
    await activeEngine?.delete();
  } catch {
    // Ignore cleanup errors during teardown
  } finally {
    activeEngine = null;
  }
}

function formatMessagesPrompt(messages: readonly OpenAiChatMessage[]): string {
  const nonSystem = messages.filter((m) => m.role !== 'system');
  if (nonSystem.length === 1 && nonSystem[0].role === 'user') {
    return extractTextFromContent(nonSystem[0].content);
  }
  return nonSystem
    .map(
      (m) =>
        `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${extractTextFromContent(m.content)}`,
    )
    .join('\n\n');
}

function extractTextContent(message: { readonly content?: unknown }): string {
  const content = message.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part) {
          return String((part as { text: unknown }).text ?? '');
        }
        return '';
      })
      .join('');
  }
  return '';
}

addEventListener('message', async ({ data }: MessageEvent<LiteRtWorkerRequest>) => {
  const { id, type } = data;
  try {
    if (type === 'init') {
      await cleanupResources();
      const modelInput = await resolveModelInput(data.payload);
      activeEngine = await Engine.create({
        model: modelInput,
        mainExecutorSettings: { maxNumTokens: 4096 },
      });
      activeConversation = await activeEngine.createConversation();
      postMessage({ id, type: 'ok' } satisfies LiteRtWorkerResponse);
      return;
    }

    if (type === 'complete') {
      if (!activeEngine) {
        throw new Error('LiteRT-LM engine is not initialized.');
      }
      const req = data.payload;
      const systemMessages = req.messages.filter((m) => m.role === 'system');
      let conversation = activeConversation;
      let ephemeralConversation = false;

      if (systemMessages.length > 0 || !conversation) {
        conversation = await activeEngine.createConversation(
          systemMessages.length > 0
            ? {
                preface: {
                  messages: systemMessages.map((m) => ({
                    role: 'system',
                    content: [{ type: 'text', text: extractTextFromContent(m.content) }],
                  })),
                },
              }
            : undefined,
        );
        ephemeralConversation = true;
      }

      try {
        const nonSystem = req.messages.filter((m) => m.role !== 'system');
        const lastMessage = nonSystem[nonSystem.length - 1];
        const hasMultimodalLast = lastMessage && typeof lastMessage.content !== 'string';
        const contentParts = hasMultimodalLast
          ? await toLiteRtContentParts(lastMessage.content)
          : [{ type: 'text' as const, text: formatMessagesPrompt(req.messages) }];
        const reply = await conversation.sendMessage({
          role: 'user',
          content: contentParts,
        });
        const response: OpenAiChatCompletionResponse = {
          id: `chatcmpl-litert-${Date.now()}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: req.model,
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: extractTextContent(reply),
              },
              finish_reason: 'stop',
            },
          ],
        };
        postMessage({ id, type: 'ok', payload: response } satisfies LiteRtWorkerResponse);
      } finally {
        if (ephemeralConversation) {
          await conversation.delete().catch(() => {});
        }
      }
      return;
    }

    if (type === 'destroy') {
      await cleanupResources();
      postMessage({ id, type: 'ok' } satisfies LiteRtWorkerResponse);
    }
  } catch (err) {
    const error =
      err instanceof Error
        ? { message: err.message, name: err.name }
        : { message: String(err), name: 'Error' };
    postMessage({ id, type: 'error', error } satisfies LiteRtWorkerResponse);
  }
});
