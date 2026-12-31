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
  EngineTurnTelemetry,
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
import {
  ensureLiteRtLmWasmLoaded,
  resolveLiteRtModelInput,
  toLiteRtFunctionTools,
} from './litert-model-input.utils';

export const LITERT_DEFAULT_MAX_NUM_TOKENS = 8192;

export interface LiteRtWorkerInitPayload {
  readonly modelId: string;
  readonly cacheName: string;
  readonly downloadUrl?: string;
  readonly huggingfaceRepo?: string;
  readonly enableVision?: boolean;
  readonly enableAudio?: boolean;
  readonly maxNumTokens?: number;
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
  | { readonly id: number; readonly type: 'flushConversation' }
  | { readonly id: number; readonly type: 'resetConversation' }
  | { readonly id: number; readonly type: 'destroy' };

export type LiteRtWorkerResponse =
  | { readonly id: number; readonly type: 'chunk'; readonly payload: OpenAiChatCompletionChunk }
  | {
      readonly id: number;
      readonly type: 'constrainedUnsupported';
      readonly reason?: string;
    }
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
let cachedPrefixKey: string | null = null;
let cachedPrefixConversation: Conversation | null = null;
let activeStreamRpcId: number | null = null;
let activeStreamConversation: { cancel(): void; delete(): Promise<void> } | null = null;
let activeStreamReader: ReadableStreamDefaultReader<Message> | null = null;
let workerToolCallSeq = 0;
const pendingWorkerToolCalls = new Map<
  string,
  { readonly resolve: (val: unknown) => void; readonly reject: (err: Error) => void }
>();

async function clearPrefixCache(): Promise<void> {
  const prev = cachedPrefixConversation;
  cachedPrefixKey = null;
  cachedPrefixConversation = null;
  await closeConversationSafely(prev);
}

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
  await clearPrefixCache();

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

function extractCompletionTokens(message: Message | null | undefined): number {
  const metrics = message?.executor_stats?.metrics;
  if (!metrics) return 0;
  return (
    metrics['decode_tokens'] ??
    metrics['completion_tokens'] ??
    metrics['plain_steps'] ??
    metrics['total_tokens'] ??
    0
  );
}

async function collectTurnTelemetry(params: {
  readonly conversation: Conversation | AutoToolChat;
  readonly finalMessage?: Message | null;
  readonly fallbackOutputTokens?: number;
  readonly wallStartMs: number;
  readonly firstTokenMs: number | null;
  readonly wallEndMs: number;
  readonly prefixCacheHit: boolean;
}): Promise<EngineTurnTelemetry> {
  const { conversation, finalMessage, wallStartMs, firstTokenMs, wallEndMs, prefixCacheHit } =
    params;

  const benchConv = conversation as Partial<Conversation>;
  const bench =
    typeof benchConv.getBenchmarkInfo === 'function'
      ? await benchConv.getBenchmarkInfo().catch(() => null)
      : null;
  const totalConvTokens =
    typeof benchConv.getTokenCount === 'function'
      ? await benchConv.getTokenCount().catch(() => 0)
      : 0;

  let outputTokens =
    (bench && bench.lastDecodeTokenCount > 0 ? bench.lastDecodeTokenCount : 0) ||
    extractCompletionTokens(finalMessage) ||
    (params.fallbackOutputTokens ?? 0);

  let inputTokens =
    bench && bench.lastPrefillTokenCount > 0
      ? bench.lastPrefillTokenCount
      : Math.max(0, totalConvTokens - outputTokens);

  if (outputTokens === 0 && totalConvTokens > 0 && inputTokens === 0) {
    outputTokens = totalConvTokens;
  }

  let prefillMs = 0;
  if (bench && bench.lastPrefillTokenCount > 0 && bench.lastPrefillTokensPerSecond > 0) {
    prefillMs = Math.round((bench.lastPrefillTokenCount / bench.lastPrefillTokensPerSecond) * 1000);
  } else if (bench && bench.timeToFirstTokenInSecond > 0) {
    prefillMs = Math.round(bench.timeToFirstTokenInSecond * 1000);
  } else if (firstTokenMs !== null) {
    prefillMs = Math.max(0, Math.round(firstTokenMs - wallStartMs));
  }

  let decodeMs = 0;
  if (bench && bench.lastDecodeTokenCount > 0 && bench.lastDecodeTokensPerSecond > 0) {
    decodeMs = Math.round((bench.lastDecodeTokenCount / bench.lastDecodeTokensPerSecond) * 1000);
  } else if (firstTokenMs !== null) {
    decodeMs = Math.max(0, Math.round(wallEndMs - firstTokenMs));
  } else {
    decodeMs = Math.max(0, Math.round(wallEndMs - wallStartMs - prefillMs));
  }

  const prefillTokPerSec =
    bench && bench.lastPrefillTokensPerSecond > 0
      ? Math.round(bench.lastPrefillTokensPerSecond * 100) / 100
      : prefillMs > 0 && inputTokens > 0
        ? Math.round((inputTokens / (prefillMs / 1000)) * 100) / 100
        : 0;

  const decodeTokPerSec =
    bench && bench.lastDecodeTokensPerSecond > 0
      ? Math.round(bench.lastDecodeTokensPerSecond * 100) / 100
      : decodeMs > 0 && outputTokens > 0
        ? Math.round((outputTokens / (decodeMs / 1000)) * 100) / 100
        : 0;

  return {
    inputTokens,
    outputTokens,
    prefillMs,
    decodeMs,
    prefillTokPerSec,
    decodeTokPerSec,
    prefixCacheHit,
  };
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

  const useConstrainedTools =
    Boolean(req.litertConfig?.constrainedToolCall) &&
    Array.isArray(req.toolDefinitions) &&
    req.toolDefinitions.length > 0;

  return {
    ...(req.litertConfig?.samplerParams
      ? { sessionConfig: { samplerParams: req.litertConfig.samplerParams } }
      : {}),
    ...(useConstrainedTools ? { enableConstrainedDecoding: true } : {}),
    preface: {
      ...(prefaceMessages.length > 0 ? { messages: prefaceMessages } : {}),
      ...(useConstrainedTools
        ? {
            tools: toLiteRtFunctionTools(req.toolDefinitions!),
          }
        : {}),
      extra_context: { enable_thinking: enableThinking },
    },
    filterChannelContentFromKvCache: true,
  };
}

function formatConstrainedToolReply(message: Message): string {
  const firstCall = message.tool_calls?.[0];
  if (firstCall?.function?.name) {
    const args =
      firstCall.function.arguments && typeof firstCall.function.arguments === 'object'
        ? firstCall.function.arguments
        : {};
    return JSON.stringify({
      action: firstCall.function.name,
      ...args,
    });
  }
  return extractTextContent(message);
}

async function createConfiguredConversation(
  engine: Engine,
  req: OpenAiChatCompletionRequest,
): Promise<{ readonly conversation: Conversation; readonly prefixCacheHit: boolean }> {
  const prefixCacheKey = req.litertConfig?.prefixCacheKey?.trim();
  if (!prefixCacheKey) {
    return {
      conversation: await engine.createConversation(await buildConversationConfig(req)),
      prefixCacheHit: false,
    };
  }

  if (cachedPrefixKey === prefixCacheKey && cachedPrefixConversation) {
    try {
      const cloned = await cachedPrefixConversation.clone();
      return { conversation: cloned, prefixCacheHit: true };
    } catch {
      await clearPrefixCache();
    }
  }

  await clearPrefixCache();
  const config = await buildConversationConfig(req);
  const baseConversation = await engine.createConversation({
    ...config,
    prefillPrefaceOnInit: true,
  });

  try {
    const cloned = await baseConversation.clone();
    cachedPrefixKey = prefixCacheKey;
    cachedPrefixConversation = baseConversation;
    return { conversation: cloned, prefixCacheHit: false };
  } catch {
    return { conversation: baseConversation, prefixCacheHit: false };
  }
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
      const maxNumTokens = data.payload.maxNumTokens ?? LITERT_DEFAULT_MAX_NUM_TOKENS;
      try {
        activeEngine = await Engine.create({
          model: modelInput,
          ...(enableVision ? { visionBackend: Backend.GPU } : {}),
          ...(enableAudio ? { audioBackend: Backend.CPU } : {}),
          mainExecutorSettings: { maxNumTokens },
          benchmarkEnabled: true,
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
          mainExecutorSettings: { maxNumTokens },
          benchmarkEnabled: true,
        });
      }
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
      const isConstrainedCall = hasTools && Boolean(req.litertConfig?.constrainedToolCall);

      let conversation: Conversation | AutoToolChat | null = null;
      let prefixCacheHit = false;
      let usedConstrained = false;
      try {
        const contentParts = await buildContentParts(req);
        const wallStartMs = performance.now();
        let reply: Message;

        if (isConstrainedCall) {
          try {
            conversation = await activeEngine.createConversation(await buildConversationConfig(req));
            reply = await conversation.sendMessage({
              role: 'user',
              content: contentParts,
            });
            usedConstrained = true;
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              throw err;
            }
            await closeConversationSafely(conversation);
            conversation = null;
            postMessage({
              id,
              type: 'constrainedUnsupported',
              reason: err instanceof Error ? err.message : String(err),
            } satisfies LiteRtWorkerResponse);
            const fallbackReq: OpenAiChatCompletionRequest = {
              ...req,
              toolDefinitions: undefined,
              litertConfig: { ...req.litertConfig, constrainedToolCall: false },
            };
            const fb = await createConfiguredConversation(activeEngine, fallbackReq);
            conversation = fb.conversation;
            prefixCacheHit = fb.prefixCacheHit;
            reply = await conversation.sendMessage({
              role: 'user',
              content: contentParts,
            });
          }
        } else {
          const acquired = hasTools
            ? { conversation: await createAutoToolChat(activeEngine, req, id), prefixCacheHit: false }
            : await createConfiguredConversation(activeEngine, req);
          conversation = acquired.conversation;
          prefixCacheHit = acquired.prefixCacheHit;
          reply = await conversation.sendMessage({
            role: 'user',
            content: contentParts,
          });
        }

        const wallEndMs = performance.now();
        const reasoning = (req.reasoning?.enabled ?? false) ? extractThoughtContent(reply) : '';
        const telemetry = await collectTurnTelemetry({
          conversation,
          finalMessage: reply,
          wallStartMs,
          firstTokenMs: null,
          wallEndMs,
          prefixCacheHit,
        });
        const responseContent = usedConstrained
          ? formatConstrainedToolReply(reply)
          : extractTextContent(reply);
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
                content: responseContent,
                reasoning: reasoning || null,
              },
              finish_reason: 'stop',
            },
          ],
          usage: {
            prompt_tokens: telemetry.inputTokens,
            completion_tokens: telemetry.outputTokens,
            total_tokens: telemetry.inputTokens + telemetry.outputTokens,
          },
          telemetry,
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
      const isConstrainedCall = hasTools && Boolean(req.litertConfig?.constrainedToolCall);
      // Constrained tool capture uses a single non-streaming sendMessage so tool_calls are captured cleanly.
      if (isConstrainedCall) {
        let conversation: Conversation | null = null;
        let prefixCacheHit = false;
        try {
          const contentParts = await buildContentParts(req);
          const wallStartMs = performance.now();
          let reply: Message;
          try {
            conversation = await activeEngine.createConversation(await buildConversationConfig(req));
            reply = await conversation.sendMessage({ role: 'user', content: contentParts });
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              throw err;
            }
            await closeConversationSafely(conversation);
            conversation = null;
            postMessage({
              id,
              type: 'constrainedUnsupported',
              reason: err instanceof Error ? err.message : String(err),
            } satisfies LiteRtWorkerResponse);
            const fallbackReq: OpenAiChatCompletionRequest = {
              ...req,
              toolDefinitions: undefined,
              litertConfig: { ...req.litertConfig, constrainedToolCall: false },
            };
            const fb = await createConfiguredConversation(activeEngine, fallbackReq);
            conversation = fb.conversation;
            prefixCacheHit = fb.prefixCacheHit;
            reply = await conversation.sendMessage({ role: 'user', content: contentParts });
          }
          const wallEndMs = performance.now();
          const telemetry = await collectTurnTelemetry({
            conversation,
            finalMessage: reply,
            wallStartMs,
            firstTokenMs: null,
            wallEndMs,
            prefixCacheHit,
          });
          const text = formatConstrainedToolReply(reply);
          const completionId = `chatcmpl-litert-${Date.now()}`;
          if (text) {
            postMessage({
              id,
              type: 'chunk',
              payload: { id: completionId, model: req.model, delta: { content: text } },
            } satisfies LiteRtWorkerResponse);
          }
          postMessage({
            id,
            type: 'ok',
            payload: {
              id: completionId,
              object: 'chat.completion',
              created: Math.floor(Date.now() / 1000),
              model: req.model,
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: text, reasoning: null },
                  finish_reason: 'stop',
                },
              ],
              usage: {
                prompt_tokens: telemetry.inputTokens,
                completion_tokens: telemetry.outputTokens,
                total_tokens: telemetry.inputTokens + telemetry.outputTokens,
              },
              telemetry,
            } satisfies OpenAiChatCompletionResponse,
          } satisfies LiteRtWorkerResponse);
        } finally {
          await closeConversationSafely(conversation);
        }
        return;
      }
      const acquired = hasTools
        ? { conversation: await createAutoToolChat(activeEngine, req, id), prefixCacheHit: false }
        : await createConfiguredConversation(activeEngine, req);
      const { conversation, prefixCacheHit } = acquired;
      const completionId = `chatcmpl-litert-${Date.now()}`;
      let fullContent = '';
      let fullReasoning = '';
      let completionTokens = 0;
      let finalChunk: Message | null = null;
      let firstTokenMs: number | null = null;

      const contentParts = await buildContentParts(req);
      const wallStartMs = performance.now();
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

          if ((reasoningDelta || contentDelta) && firstTokenMs === null) {
            firstTokenMs = performance.now();
          }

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
            finalChunk = chunk;
            completionTokens = extractCompletionTokens(chunk);
          }
        }

        if (activeStreamRpcId !== id) {
          return;
        }

        const wallEndMs = performance.now();
        const telemetry = await collectTurnTelemetry({
          conversation,
          finalMessage: finalChunk,
          fallbackOutputTokens: completionTokens,
          wallStartMs,
          firstTokenMs,
          wallEndMs,
          prefixCacheHit,
        });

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
          usage: {
            prompt_tokens: telemetry.inputTokens,
            completion_tokens: telemetry.outputTokens,
            total_tokens: telemetry.inputTokens + telemetry.outputTokens,
          },
          telemetry,
        };
        postMessage({ id, type: 'ok', payload: response } satisfies LiteRtWorkerResponse);
      } finally {
        if (activeStreamRpcId === id) {
          activeStreamRpcId = null;
          activeStreamConversation = null;
          activeStreamReader = null;
        }
        await closeConversationSafely(conversation);
      }
      return;
    }

    if (type === 'flushConversation' || type === 'resetConversation') {
      await clearPrefixCache();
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
