/// <reference lib="webworker" />

import {
  AutoToolChat,
  Backend,
  Engine,
  type Conversation,
  type ConversationConfig,
  type JsonValue,
  type Message,
  type ModelInput,
  type Schema,
  type ToolWithImplementation,
} from '@litert-lm/core';
import type {
  OpenAiChatCompletionChunk,
  OpenAiChatCompletionRequest,
  OpenAiChatCompletionResponse,
  OpenAiChatMessage,
} from './ai-engine.types';
import {
  extractTextFromContent,
  toLiteRtContentParts,
  toLiteRtPrefaceContentParts,
} from './multimodal.utils';
import { ensureLiteRtLmWasmLoaded, resolveLiteRtModelInput } from './litert-model-input.utils';

export interface LiteRtWorkerInitPayload {
  readonly modelId: string;
  readonly cacheName: string;
  readonly downloadUrl?: string;
  readonly huggingfaceRepo?: string;
  readonly enableVision?: boolean;
  readonly enableAudio?: boolean;
}

export type LiteRtWorkerRequest =
  | { readonly id: number; readonly type: 'init'; readonly payload: LiteRtWorkerInitPayload }
  | {
      readonly id: number;
      readonly type: 'complete';
      readonly payload: OpenAiChatCompletionRequest;
    }
  | {
      readonly id: number;
      readonly type: 'completeStream';
      readonly payload: OpenAiChatCompletionRequest;
    }
  | { readonly id: number; readonly type: 'cancel'; readonly targetId: number }
  | {
      readonly id: number;
      readonly type: 'toolResult';
      readonly callId: string;
      readonly result?: unknown;
      readonly error?: string;
    }
  | { readonly id: number; readonly type: 'resetConversation' }
  | { readonly id: number; readonly type: 'destroy' };

export type LiteRtWorkerResponse =
  | { readonly id: number; readonly type: 'chunk'; readonly payload: OpenAiChatCompletionChunk }
  | {
      readonly id: number;
      readonly type: 'toolCall';
      readonly callId: string;
      readonly name: string;
      readonly arguments: Readonly<Record<string, unknown>>;
    }
  | { readonly id: number; readonly type: 'ok'; readonly payload?: unknown }
  | {
      readonly id: number;
      readonly type: 'error';
      readonly error: { readonly message: string; readonly name: string };
    };

let activeEngine: Engine | null = null;
let activeConversation: Conversation | null = null;
let activeStreamRpcId: number | null = null;
let activeStreamConversation: { cancel(): void; delete(): Promise<void> } | null = null;
let activeStreamReader: ReadableStreamDefaultReader<Message> | null = null;
let workerToolCallSeq = 0;
const pendingWorkerToolCalls = new Map<
  string,
  { readonly resolve: (val: unknown) => void; readonly reject: (err: Error) => void }
>();

function executeToolOnMainThread(
  rpcId: number,
  name: string,
  args: Record<string, JsonValue>,
): Promise<JsonValue> {
  const callId = `tc-${++workerToolCallSeq}`;
  return new Promise((resolve, reject) => {
    pendingWorkerToolCalls.set(callId, {
      resolve: (val) => resolve(val as JsonValue),
      reject,
    });
    postMessage({
      id: rpcId,
      type: 'toolCall',
      callId,
      name,
      arguments: args,
    } satisfies LiteRtWorkerResponse);
  });
}

async function resolveModelInput(payload: LiteRtWorkerInitPayload): Promise<ModelInput> {
  return resolveLiteRtModelInput(payload);
}

async function closeConversationSafely(
  conversation: Conversation | AutoToolChat | null | undefined,
): Promise<void> {
  if (!conversation) return;
  const closable = conversation as (Conversation | AutoToolChat) & {
    close?: () => Promise<void> | void;
  };
  try {
    if (typeof closable.close === 'function') {
      await closable.close();
    } else {
      await conversation.delete();
    }
  } catch {
    // Ignore cleanup errors during teardown
  }
}

async function cleanupResources(): Promise<void> {
  try {
    await closeConversationSafely(activeConversation);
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

function extractThoughtContent(message: {
  readonly channels?: Readonly<Record<string, string>>;
}): string {
  const thought = message.channels?.['thought'];
  return typeof thought === 'string' ? thought : '';
}

function extractCompletionTokens(message: Message): number {
  const metrics = message.executor_stats?.metrics;
  if (!metrics) return 0;
  return (
    metrics['decode_tokens'] ??
    metrics['completion_tokens'] ??
    metrics['plain_steps'] ??
    metrics['total_tokens'] ??
    0
  );
}

async function buildConversationConfig(
  req: OpenAiChatCompletionRequest,
): Promise<ConversationConfig> {
  const systemMessages = req.messages.filter((m) => m.role === 'system');
  const nonSystem = req.messages.filter((m) => m.role !== 'system');
  const priorMessages = nonSystem.slice(0, -1);
  const enableThinking = req.reasoning?.enabled ?? false;

  const prefaceMessages: { role: 'system' | 'user' | 'assistant'; content: Awaited<ReturnType<typeof toLiteRtContentParts>> }[] = [];
  if (req.litertConfig?.systemInstruction) {
    prefaceMessages.push({
      role: 'system',
      content: [{ type: 'text', text: req.litertConfig.systemInstruction }],
    });
  } else {
    for (const m of systemMessages) {
      prefaceMessages.push({
        role: 'system',
        content: [{ type: 'text', text: extractTextFromContent(m.content) }],
      });
    }
  }
  for (const turn of req.litertConfig?.fewShotTurns ?? []) {
    prefaceMessages.push({
      role: turn.role,
      content: [{ type: 'text', text: turn.text }],
    });
  }
  for (const m of priorMessages) {
    prefaceMessages.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: await toLiteRtPrefaceContentParts(m.content),
    });
  }

  return {
    ...(req.litertConfig?.samplerParams
      ? { sessionConfig: { samplerParams: req.litertConfig.samplerParams } }
      : {}),
    preface: {
      ...(prefaceMessages.length > 0 ? { messages: prefaceMessages } : {}),
      extra_context: { enable_thinking: enableThinking },
    },
    filterChannelContentFromKvCache: true,
  };
}

async function createConfiguredConversation(
  engine: Engine,
  req: OpenAiChatCompletionRequest,
): Promise<Conversation> {
  return engine.createConversation(await buildConversationConfig(req));
}

async function createAutoToolChat(
  engine: Engine,
  req: OpenAiChatCompletionRequest,
  rpcId: number,
): Promise<AutoToolChat> {
  const config = await buildConversationConfig(req);
  const toolDefs = req.toolDefinitions ?? [];
  const tools: ToolWithImplementation[] = toolDefs.map((def) => ({
    name: def.name,
    description: def.description,
    parameters: def.parameters as Schema,
    execute: (args: Record<string, JsonValue>) => executeToolOnMainThread(rpcId, def.name, args),
  }));
  return new AutoToolChat({
    engine,
    config,
    tools,
    recurringToolCallLimit: req.maxToolCalls ?? 2,
  });
}

async function buildContentParts(req: OpenAiChatCompletionRequest) {
  const nonSystem = req.messages.filter((m) => m.role !== 'system');
  const lastMessage = nonSystem[nonSystem.length - 1];
  if (!lastMessage) {
    return [{ type: 'text' as const, text: '' }];
  }
  return toLiteRtContentParts(lastMessage.content);
}

addEventListener('message', async ({ data }: MessageEvent<LiteRtWorkerRequest>) => {
  const { id, type } = data;
  try {
    if (type === 'init') {
      await cleanupResources();
      await ensureLiteRtLmWasmLoaded();
      const modelInput = await resolveModelInput(data.payload);
      const enableVision = data.payload.enableVision ?? false;
      const enableAudio = data.payload.enableAudio ?? false;
      try {
        activeEngine = await Engine.create({
          model: modelInput,
          ...(enableVision ? { visionBackend: Backend.GPU } : {}),
          ...(enableAudio ? { audioBackend: Backend.CPU } : {}),
          mainExecutorSettings: { maxNumTokens: 8192 },
        });
      } catch (multimodalErr) {
        if (!enableVision && !enableAudio) {
          throw multimodalErr;
        }
        console.warn(
          '[LiteRtLmWorker] Multimodal backend init failed, falling back to text-only engine:',
          multimodalErr,
        );
        activeEngine = await Engine.create({
          model: modelInput,
          mainExecutorSettings: { maxNumTokens: 8192 },
        });
      }
      activeConversation = await activeEngine.createConversation();
      postMessage({ id, type: 'ok' } satisfies LiteRtWorkerResponse);
      return;
    }

    if (type === 'toolResult') {
      const pending = pendingWorkerToolCalls.get(data.callId);
      if (pending) {
        pendingWorkerToolCalls.delete(data.callId);
        if (data.error) {
          pending.reject(new Error(data.error));
        } else {
          pending.resolve(data.result);
        }
      }
      return;
    }

    if (type === 'cancel') {
      if (data.targetId === activeStreamRpcId) {
        const conv = activeStreamConversation;
        const reader = activeStreamReader;
        activeStreamRpcId = null;
        activeStreamConversation = null;
        activeStreamReader = null;
        try {
          conv?.cancel();
          await reader?.cancel();
        } catch {
          // Ignore cancel errors
        } finally {
          await conv?.delete().catch(() => {});
        }
        postMessage({
          id: data.targetId,
          type: 'error',
          error: { name: 'AbortError', message: 'Generation aborted.' },
        } satisfies LiteRtWorkerResponse);
      }
      return;
    }

    if (type === 'complete') {
      if (!activeEngine) {
        throw new Error('LiteRT-LM engine is not initialized.');
      }
      const req = data.payload;
      const hasTools = Array.isArray(req.toolDefinitions) && req.toolDefinitions.length > 0;
      const conversation = hasTools
        ? await createAutoToolChat(activeEngine, req, id)
        : await createConfiguredConversation(activeEngine, req);
      try {
        const contentParts = await buildContentParts(req);
        const reply = await conversation.sendMessage({
          role: 'user',
          content: contentParts,
        });
        const reasoning = (req.reasoning?.enabled ?? false) ? extractThoughtContent(reply) : '';
        const completionTokens = extractCompletionTokens(reply);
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
                reasoning: reasoning || null,
              },
              finish_reason: 'stop',
            },
          ],
          ...(completionTokens > 0
            ? {
                usage: {
                  prompt_tokens: 0,
                  completion_tokens: completionTokens,
                  total_tokens: completionTokens,
                },
              }
            : {}),
        };
        postMessage({ id, type: 'ok', payload: response } satisfies LiteRtWorkerResponse);
      } finally {
        await closeConversationSafely(conversation);
      }
      return;
    }

    if (type === 'completeStream') {
      if (!activeEngine) {
        throw new Error('LiteRT-LM engine is not initialized.');
      }
      const req = data.payload;
      const enableThinking = req.reasoning?.enabled ?? false;
      const hasTools = Array.isArray(req.toolDefinitions) && req.toolDefinitions.length > 0;
      const conversation = hasTools
        ? await createAutoToolChat(activeEngine, req, id)
        : await createConfiguredConversation(activeEngine, req);
      const completionId = `chatcmpl-litert-${Date.now()}`;
      let fullContent = '';
      let fullReasoning = '';
      let completionTokens = 0;

      const contentParts = await buildContentParts(req);
      const stream = conversation.sendMessageStreaming({
        role: 'user',
        content: contentParts,
      });
      const reader = stream.getReader();
      activeStreamRpcId = id;
      activeStreamConversation = conversation;
      activeStreamReader = reader;

      try {
        while (true) {
          const { done, value: chunk } = await reader.read();
          if (done || activeStreamRpcId !== id) break;
          if (!chunk) continue;

          const reasoningDelta = enableThinking ? extractThoughtContent(chunk) : '';
          const contentDelta = extractTextContent(chunk);

          if (reasoningDelta) fullReasoning += reasoningDelta;
          if (contentDelta) fullContent += contentDelta;

          if (reasoningDelta || contentDelta) {
            postMessage({
              id,
              type: 'chunk',
              payload: {
                id: completionId,
                model: req.model,
                delta: {
                  ...(reasoningDelta ? { reasoning: reasoningDelta } : {}),
                  ...(contentDelta ? { content: contentDelta } : {}),
                },
              },
            } satisfies LiteRtWorkerResponse);
          }

          if (chunk.finish_reason) {
            completionTokens = extractCompletionTokens(chunk);
          }
        }

        if (activeStreamRpcId !== id) {
          return;
        }

        if (completionTokens === 0) {
          completionTokens = await conversation.getTokenCount().catch(() => 0);
        }

        const response: OpenAiChatCompletionResponse = {
          id: completionId,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: req.model,
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: fullContent,
                reasoning: fullReasoning || null,
              },
              finish_reason: 'stop',
            },
          ],
          ...(completionTokens > 0
            ? {
                usage: {
                  prompt_tokens: 0,
                  completion_tokens: completionTokens,
                  total_tokens: completionTokens,
                },
              }
            : {}),
        };
        postMessage({ id, type: 'ok', payload: response } satisfies LiteRtWorkerResponse);
      } finally {
        if (activeStreamRpcId === id) {
          activeStreamRpcId = null;
          activeStreamConversation = null;
          activeStreamReader = null;
        }
        await conversation.delete().catch(() => {});
      }
      return;
    }

    if (type === 'resetConversation') {
      await closeConversationSafely(activeConversation);
      activeConversation = activeEngine ? await activeEngine.createConversation() : null;
      postMessage({ id, type: 'ok' } satisfies LiteRtWorkerResponse);
      return;
    }

    if (type === 'destroy') {
      await cleanupResources();
      postMessage({ id, type: 'ok' } satisfies LiteRtWorkerResponse);
    }
  } catch (err) {
    if (activeStreamRpcId === id) {
      activeStreamRpcId = null;
      activeStreamConversation = null;
      activeStreamReader = null;
    }
    const error =
      err instanceof Error
        ? { message: err.message, name: err.name }
        : { message: String(err), name: 'Error' };
    postMessage({ id, type: 'error', error } satisfies LiteRtWorkerResponse);
  }
});
