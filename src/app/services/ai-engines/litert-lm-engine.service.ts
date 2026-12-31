import { isPlatformBrowser } from '@angular/common';
import { DestroyRef, inject, Injectable, InjectionToken, PLATFORM_ID, signal } from '@angular/core';
import { Subject } from 'rxjs';
import type { Conversation, Engine, JsonValue, Schema, ToolWithImplementation } from '@litert-lm/core';
import { MODEL_CACHE_NAME, MODEL_CATALOG } from '../model-catalog';
import { buildLiteRtAdapterConfig, trimConversationHistory } from '../ai-persona';
import type { ManagedModelDefinition } from '../model-management.types';
import { SettingsService } from '../settings.service';
import type {
  EngineCallOptions,
  EngineErrorEvent,
  EngineLifecycleStatus,
  EngineStreamOptions,
  EngineTurnTelemetry,
  ModelInferenceEngine,
  OpenAiChatCompletionChunk,
  OpenAiChatCompletionRequest,
  OpenAiChatCompletionResponse,
  OpenAiChatMessage,
} from './ai-engine.types';
import {
  LITERT_DEFAULT_MAX_NUM_TOKENS,
  type LiteRtWorkerInitPayload,
  type LiteRtWorkerRequest,
  type LiteRtWorkerResponse,
} from './litert-lm.worker';
import {
  extractTextFromContent,
  toLiteRtContentParts,
  toLiteRtPrefaceContentParts,
} from './multimodal.utils';
import {
  ensureLiteRtLmWasmLoaded,
  extractLiteRtMessageText,
  resolveLiteRtModelInput,
  toLiteRtFunctionTools,
} from './litert-model-input.utils';

export interface LiteRtWorkerLike {
  postMessage(message: LiteRtWorkerRequest): void;
  terminate(): void;
  addEventListener(
    type: 'message' | 'error',
    listener: (event: MessageEvent<LiteRtWorkerResponse> | ErrorEvent) => void,
  ): void;
}

export const LITERT_WORKER_FACTORY = new InjectionToken<() => LiteRtWorkerLike | null>(
  'LITERT_WORKER_FACTORY',
);

/**
 * Classifies whether an inference error is a recoverable WebGPU device-loss,
 * worker termination/crash, VRAM allocation failure, or turn hang timeout.
 */
export function isWebGpuRecoverableError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DOMException && err.name === 'AbortError') return false;
  if (err instanceof Error && err.name === 'AbortError') return false;

  const raw =
    err instanceof Error
      ? `${err.name} ${err.message}`
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message?: unknown }).message ?? '')
        : String(err);
  const lower = raw.toLowerCase();

  return (
    lower.includes('device lost') ||
    lower.includes('gpudevice') ||
    lower.includes('webgpu') ||
    lower.includes('worker error') ||
    lower.includes('worker crashed') ||
    lower.includes('worker terminated') ||
    lower.includes('out of memory') ||
    lower.includes('oom') ||
    lower.includes('allocation failed') ||
    lower.includes('turn timed out') ||
    lower.includes('inference timeout')
  );
}

interface PendingRpc {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
  readonly onChunk?: (chunk: OpenAiChatCompletionChunk) => void;
  readonly onToolCall?: (
    name: string,
    args: Readonly<Record<string, unknown>>,
  ) => Promise<unknown>;
}

@Injectable({ providedIn: 'root' })
export class LiteRtLmEngineService implements ModelInferenceEngine {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly settings = inject(SettingsService);
  private readonly customWorkerFactory = inject(LITERT_WORKER_FACTORY, { optional: true });
  private appliedSettingsVersion = -1;

  readonly engineId = 'litert-lm' as const;
  readonly status = signal<EngineLifecycleStatus>('idle');
  /** Flipped to false automatically if the loaded LiteRT-LM model rejects constrained tool decoding. */
  readonly supportsConstrainedTools = signal<boolean>(true);
  readonly activeModelId = signal<string | null>(null);
  readonly lastError = signal<EngineErrorEvent | null>(null);
  readonly usingWorker = signal<boolean>(false);

  private readonly errorSubject = new Subject<EngineErrorEvent>();
  readonly errors$ = this.errorSubject.asObservable();

  private worker: LiteRtWorkerLike | null = null;
  private rpcId = 0;
  private readonly pendingRpcs = new Map<number, PendingRpc>();
  private lastInitOptions:
    | { readonly maxNumTokens?: number; readonly textOnly?: boolean }
    | undefined;
  private inferenceQueue: Promise<void> = Promise.resolve();
  private inFlightCalls = 0;

  private mainThreadEngine: Engine | null = null;
  private mainThreadPrefixKey: string | null = null;
  private mainThreadPrefixConversation: Conversation | null = null;

  readonly chat = {
    completion: (
      request: OpenAiChatCompletionRequest,
      options?: EngineCallOptions,
    ): Promise<OpenAiChatCompletionResponse> => this.runCompletion(request, options),
    completionStream: (
      request: OpenAiChatCompletionRequest,
      options?: EngineStreamOptions,
    ): Promise<OpenAiChatCompletionResponse> => this.runCompletionStream(request, options),
  };

  constructor() {
    this.destroyRef.onDestroy(() => {
      void this.destroy();
    });
  }

  private runSerialized<T>(fn: () => Promise<T>, label: string): Promise<T> {
    const run = async () => {
      this.inFlightCalls++;
      if (this.inFlightCalls > 1) {
        console.error(
          `[LiteRtLmEngine][invariant] Concurrent inference detected (${this.inFlightCalls}) during ${label}.`,
        );
      }
      try {
        return await fn();
      } finally {
        this.inFlightCalls = Math.max(0, this.inFlightCalls - 1);
      }
    };
    const next = this.inferenceQueue.then(run, run);
    this.inferenceQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async initialize(
    modelId: string,
    signal?: AbortSignal,
    options?: { readonly maxNumTokens?: number; readonly textOnly?: boolean },
  ): Promise<void> {
    return this.runSerialized(
      () => this.initializeInternal(modelId, signal, options),
      `initialize(${modelId})`,
    );
  }

  private async initializeInternal(
    modelId: string,
    signal?: AbortSignal,
    options?: { readonly maxNumTokens?: number; readonly textOnly?: boolean },
  ): Promise<void> {
    this.lastInitOptions = options;
    if (!this.isBrowser) {
      throw this.reportError(
        modelId,
        'LiteRT-LM Web LLM is only available in a browser environment.',
        'Attempted to initialize LiteRtLmEngineService outside browser platform.',
      );
    }

    const definition = this.findChatModelDefinition(modelId);
    if (!definition) {
      throw this.reportError(
        modelId,
        `Model "${modelId}" is not a supported Web LLM chat model.`,
        `Model "${modelId}" not found or not chat-capable in MODEL_CATALOG.`,
      );
    }

    this.status.set('initializing');
    this.lastError.set(null);

    try {
      if (signal?.aborted) {
        throw new DOMException('Engine initialization aborted.', 'AbortError');
      }

      await this.releaseResources();

      const maxNumTokens = options?.maxNumTokens ?? LITERT_DEFAULT_MAX_NUM_TOKENS;
      const worker = this.createWorker();
      if (worker) {
        this.worker = worker;
        this.usingWorker.set(true);
        this.attachWorkerListeners(worker);
        const modalities = options?.textOnly
          ? []
          : (definition.modalityCapabilities?.modalities ?? []);
        const initPayload: LiteRtWorkerInitPayload = {
          modelId,
          cacheName: MODEL_CACHE_NAME,
          downloadUrl: definition.downloadUrl,
          huggingfaceRepo: definition.huggingfaceRepo,
          enableVision: modalities.includes('image'),
          enableAudio: modalities.includes('audio'),
          maxNumTokens,
        };
        await this.sendWorkerRpc({ id: 0, type: 'init', payload: initPayload }, signal);
      } else {
        this.usingWorker.set(false);
        await this.initializeMainThread(definition, signal, maxNumTokens);
      }

      this.activeModelId.set(modelId);
      this.appliedSettingsVersion = this.settings.aiSettingsVersion();
      this.status.set('ready');
    } catch (err) {
      await this.releaseResources();
      this.activeModelId.set(null);
      if (this.isAbortError(err)) {
        this.status.set('idle');
        throw err;
      }
      throw this.reportError(
        modelId,
        this.mapUserError(err, `Failed to load ${definition.name} with LiteRT-LM.`),
        `Failed to initialize LiteRT-LM engine for "${modelId}".`,
        err,
      );
    }
  }

  async flushConversation(signal?: AbortSignal): Promise<void> {
    if (this.worker) {
      await this.sendWorkerRpc({ id: 0, type: 'flushConversation' }, signal);
      return;
    }
    await this.clearMainThreadPrefixCache();
  }

  /**
   * Tears down the active LiteRT-LM worker / WebGPU context and re-initializes
   * the target model cleanly to recover from GPU device loss or prevent VRAM fragmentation.
   */
  async recycleEngine(
    modelId?: string,
    signal?: AbortSignal,
    options?: { readonly maxNumTokens?: number; readonly textOnly?: boolean },
  ): Promise<void> {
    return this.runSerialized(async () => {
      const targetModelId = modelId ?? this.activeModelId();
      await this.destroy();
      if (targetModelId) {
        await this.initializeInternal(targetModelId, signal, options ?? this.lastInitOptions);
      }
    }, `recycleEngine(${modelId ?? this.activeModelId() ?? 'unknown'})`);
  }

  async destroy(): Promise<void> {
    await this.releaseResources();
    this.activeModelId.set(null);
    this.status.set('idle');
  }

  private async prepareAdaptedRequest(
    request: OpenAiChatCompletionRequest,
    signal?: AbortSignal,
  ): Promise<OpenAiChatCompletionRequest> {
    if (request.rawMode) {
      return {
        ...request,
        reasoning: request.reasoning ?? { enabled: false },
        litertConfig: {
          ...(request.litertConfig?.systemInstruction
            ? { systemInstruction: request.litertConfig.systemInstruction }
            : {}),
          ...(request.litertConfig?.fewShotTurns
            ? { fewShotTurns: request.litertConfig.fewShotTurns }
            : {}),
          ...(request.litertConfig?.prefixCacheKey
            ? { prefixCacheKey: request.litertConfig.prefixCacheKey }
            : {}),
          ...(request.litertConfig?.constrainedToolCall !== undefined
            ? { constrainedToolCall: request.litertConfig.constrainedToolCall }
            : {}),
          samplerParams: {
            ...(request.litertConfig?.samplerParams ?? {}),
            ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
            ...(request.top_p !== undefined ? { p: request.top_p } : {}),
          },
        },
      };
    }

    const currentVersion = this.settings.aiSettingsVersion();
    if (this.appliedSettingsVersion !== currentVersion && this.worker) {
      await this.sendWorkerRpc({ id: 0, type: 'flushConversation' }, signal).catch(() => {});
      this.appliedSettingsVersion = currentVersion;
    }

    const systemMessages = request.messages.filter((m) => m.role === 'system');
    const nonSystem = request.messages.filter((m) => m.role !== 'system');
    const adapted = buildLiteRtAdapterConfig({
      modelId: request.model,
      persona: this.settings.persona(),
      humanizer: this.settings.humanizer(),
      overrides: this.settings.engineOverrides(),
      extraSystemPrompts: systemMessages.map((m) => extractTextFromContent(m.content)),
      requestThinkingEnabled: request.reasoning?.enabled,
      requestTemperature: request.temperature,
      requestTopP: request.top_p,
    });

    const priorMessages = nonSystem.slice(0, -1);
    const lastMessage = nonSystem.slice(-1);
    const trimmedPrior = trimConversationHistory(priorMessages, adapted.maxHistoryMessages / 2);

    return {
      ...request,
      messages: [...trimmedPrior, ...lastMessage],
      reasoning: { enabled: adapted.enableThinking },
      litertConfig: {
        systemInstruction: adapted.systemInstruction,
        fewShotTurns: adapted.fewShotTurns,
        samplerParams: adapted.samplerParams,
      },
    };
  }

  private prepareWorkerToolDispatch(adaptedRequest: OpenAiChatCompletionRequest): {
    readonly workerPayload: OpenAiChatCompletionRequest;
    readonly onToolCall?: (
      name: string,
      args: Readonly<Record<string, unknown>>,
    ) => Promise<unknown>;
  } {
    const tools = adaptedRequest.tools ?? [];
    if (tools.length === 0) {
      // Never send toolDefinitions to the worker AutoToolChat path without a tool executor.
      if (
        Array.isArray(adaptedRequest.toolDefinitions) &&
        adaptedRequest.toolDefinitions.length > 0 &&
        !adaptedRequest.litertConfig?.constrainedToolCall
      ) {
        console.warn(
          '[LiteRtLmEngine] Dropping toolDefinitions without constrainedToolCall or registered tool executor.',
        );
        return {
          workerPayload: { ...adaptedRequest, toolDefinitions: undefined },
        };
      }
      return { workerPayload: adaptedRequest };
    }
    const toolMap = new Map(tools.map((t) => [t.name, t]));
    const workerPayload: OpenAiChatCompletionRequest = {
      ...adaptedRequest,
      tools: undefined,
      toolDefinitions: tools.map(({ name, description, parameters }) => ({
        name,
        description,
        parameters,
      })),
    };
    return {
      workerPayload,
      onToolCall: async (name, args) => {
        const tool = toolMap.get(name);
        if (!tool) {
          throw new Error(`Unknown tool "${name}".`);
        }
        return await tool.execute(args);
      },
    };
  }

  private runCompletion(
    request: OpenAiChatCompletionRequest,
    options?: EngineCallOptions,
  ): Promise<OpenAiChatCompletionResponse> {
    return this.runSerialized(
      () => this.runCompletionInternal(request, options),
      `completion(${request.model})`,
    );
  }

  private async runCompletionInternal(
    request: OpenAiChatCompletionRequest,
    options?: EngineCallOptions,
  ): Promise<OpenAiChatCompletionResponse> {
    if (this.status() !== 'ready' || this.activeModelId() !== request.model) {
      await this.initializeInternal(request.model, options?.signal, this.lastInitOptions);
    }

    try {
      const adaptedRequest = await this.prepareAdaptedRequest(request, options?.signal);
      if (this.worker) {
        const { workerPayload, onToolCall } = this.prepareWorkerToolDispatch(adaptedRequest);
        const result = await this.sendWorkerRpc(
          { id: 0, type: 'complete', payload: workerPayload },
          options?.signal,
          undefined,
          onToolCall,
        );
        return result as OpenAiChatCompletionResponse;
      }
      return await this.runMainThreadCompletion(adaptedRequest, options);
    } catch (err) {
      if (this.isAbortError(err)) {
        throw err;
      }
      throw this.reportError(
        request.model,
        this.mapUserError(err, 'LiteRT-LM failed while generating a response.'),
        `LiteRT-LM completion failed for "${request.model}".`,
        err,
        { keepReady: !isWebGpuRecoverableError(err) && this.worker !== null },
      );
    }
  }

  private runCompletionStream(
    request: OpenAiChatCompletionRequest,
    options?: EngineStreamOptions,
  ): Promise<OpenAiChatCompletionResponse> {
    return this.runSerialized(
      () => this.runCompletionStreamInternal(request, options),
      `completionStream(${request.model})`,
    );
  }

  private async runCompletionStreamInternal(
    request: OpenAiChatCompletionRequest,
    options?: EngineStreamOptions,
  ): Promise<OpenAiChatCompletionResponse> {
    if (this.status() !== 'ready' || this.activeModelId() !== request.model) {
      await this.initializeInternal(request.model, options?.signal, this.lastInitOptions);
    }

    try {
      const adaptedRequest = await this.prepareAdaptedRequest(request, options?.signal);
      if (this.worker) {
        const { workerPayload, onToolCall } = this.prepareWorkerToolDispatch(adaptedRequest);
        const result = await this.sendWorkerRpc(
          { id: 0, type: 'completeStream', payload: workerPayload },
          options?.signal,
          options?.onChunk,
          onToolCall,
        );
        return result as OpenAiChatCompletionResponse;
      }
      return await this.runMainThreadCompletion(adaptedRequest, options);
    } catch (err) {
      if (this.isAbortError(err)) {
        throw err;
      }
      throw this.reportError(
        request.model,
        this.mapUserError(err, 'LiteRT-LM failed while generating a response.'),
        `LiteRT-LM streaming completion failed for "${request.model}".`,
        err,
        { keepReady: !isWebGpuRecoverableError(err) && this.worker !== null },
      );
    }
  }

  private async runMainThreadCompletion(
    request: OpenAiChatCompletionRequest,
    options?: EngineStreamOptions,
  ): Promise<OpenAiChatCompletionResponse> {
    if (!this.mainThreadEngine) {
      throw new Error('LiteRT-LM main-thread engine is not initialized.');
    }

    const enableThinking = request.reasoning?.enabled ?? false;
    const systemMessages = request.messages.filter((m) => m.role === 'system');
    const nonSystem = request.messages.filter((m) => m.role !== 'system');
    const priorMessages = nonSystem.slice(0, -1);

    const prefaceMessages: { role: 'system' | 'user' | 'assistant'; content: Awaited<ReturnType<typeof toLiteRtContentParts>> }[] = [];
    if (request.litertConfig?.systemInstruction) {
      prefaceMessages.push({
        role: 'system',
        content: [{ type: 'text', text: request.litertConfig.systemInstruction }],
      });
    } else {
      for (const m of systemMessages) {
        prefaceMessages.push({
          role: 'system',
          content: [{ type: 'text', text: extractTextFromContent(m.content) }],
        });
      }
    }
    for (const turn of request.litertConfig?.fewShotTurns ?? []) {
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

    const hasTools = Array.isArray(request.tools) && request.tools.length > 0;
    const isConstrainedCall =
      Boolean(request.litertConfig?.constrainedToolCall) &&
      Array.isArray(request.toolDefinitions) &&
      request.toolDefinitions.length > 0;

    const baseConfig = {
      ...(request.litertConfig?.samplerParams
        ? { sessionConfig: { samplerParams: request.litertConfig.samplerParams } }
        : {}),
      ...(isConstrainedCall ? { enableConstrainedDecoding: true } : {}),
      preface: {
        ...(prefaceMessages.length > 0 ? { messages: prefaceMessages } : {}),
        ...(isConstrainedCall
          ? {
              tools: toLiteRtFunctionTools(request.toolDefinitions!),
            }
          : {}),
        extra_context: { enable_thinking: enableThinking },
      },
      filterChannelContentFromKvCache: true,
    };

    const prefixCacheKey = request.litertConfig?.prefixCacheKey?.trim();
    let prefixCacheHit = false;
    const unconstrainedFallbackConfig = {
      ...baseConfig,
      enableConstrainedDecoding: false,
      preface: {
        ...(prefaceMessages.length > 0 ? { messages: prefaceMessages } : {}),
        extra_context: { enable_thinking: enableThinking },
      },
    };
    let usedConstrainedConversation = isConstrainedCall;
    let conversation = isConstrainedCall
      ? await (async () => {
          try {
            return await this.mainThreadEngine!.createConversation(baseConfig);
          } catch {
            usedConstrainedConversation = false;
            this.supportsConstrainedTools.set(false);
            return this.mainThreadEngine!.createConversation(unconstrainedFallbackConfig);
          }
        })()
      : hasTools
      ? await (async () => {
          const { AutoToolChat } = await import('@litert-lm/core');
          const mappedTools: ToolWithImplementation[] = (request.tools ?? []).map((t) => ({
            name: t.name,
            description: t.description,
            parameters: t.parameters as Schema,
            execute: async (args: Record<string, JsonValue>) =>
              (await t.execute(args)) as JsonValue,
          }));
          return new AutoToolChat({
            engine: this.mainThreadEngine!,
            config: baseConfig,
            tools: mappedTools,
            recurringToolCallLimit: request.maxToolCalls ?? 2,
          });
        })()
      : await (async () => {
          if (!prefixCacheKey) {
            return this.mainThreadEngine!.createConversation(baseConfig);
          }
          if (this.mainThreadPrefixKey === prefixCacheKey && this.mainThreadPrefixConversation) {
            try {
              const cloned = await this.mainThreadPrefixConversation.clone();
              prefixCacheHit = true;
              return cloned;
            } catch {
              await this.clearMainThreadPrefixCache();
            }
          }
          await this.clearMainThreadPrefixCache();
          const baseConv = await this.mainThreadEngine!.createConversation({
            ...baseConfig,
            prefillPrefaceOnInit: true,
          });
          try {
            const cloned = await baseConv.clone();
            this.mainThreadPrefixKey = prefixCacheKey;
            this.mainThreadPrefixConversation = baseConv;
            return cloned;
          } catch {
            return baseConv;
          }
        })();

    const lastMessage = nonSystem[nonSystem.length - 1];
    const contentParts = lastMessage
      ? await toLiteRtContentParts(lastMessage.content)
      : [{ type: 'text' as const, text: '' }];
    const completionId = `chatcmpl-litert-${Date.now()}`;

    try {
      if (!isConstrainedCall && typeof conversation.sendMessageStreaming === 'function' && options?.onChunk) {
        const wallStartMs = performance.now();
        let firstTokenMs: number | null = null;
        const stream = conversation.sendMessageStreaming({
          role: 'user',
          content: contentParts,
        });
        const reader = stream.getReader();
        const onAbort = () => {
          conversation.cancel();
          void reader.cancel().catch(() => {});
        };
        options.signal?.addEventListener('abort', onAbort, { once: true });

        let fullContent = '';
        let fullReasoning = '';
        let completionTokens = 0;

        try {
          while (true) {
            if (options.signal?.aborted) {
              throw new DOMException('Operation aborted.', 'AbortError');
            }
            const { done, value: chunk } = await reader.read();
            if (done) break;
            if (!chunk) continue;

            const reasoningDelta =
              enableThinking && typeof chunk.channels?.['thought'] === 'string'
                ? chunk.channels['thought']
                : '';
            const contentDelta = typeof chunk.content === 'string' ? chunk.content : '';

            if ((reasoningDelta || contentDelta) && firstTokenMs === null) {
              firstTokenMs = performance.now();
            }

            if (reasoningDelta) fullReasoning += reasoningDelta;
            if (contentDelta) fullContent += contentDelta;

            if (reasoningDelta || contentDelta) {
              options.onChunk({
                id: completionId,
                model: request.model,
                delta: {
                  ...(reasoningDelta ? { reasoning: reasoningDelta } : {}),
                  ...(contentDelta ? { content: contentDelta } : {}),
                },
              });
            }

            if (chunk.finish_reason) {
              const metrics = chunk.executor_stats?.metrics;
              completionTokens =
                metrics?.['decode_tokens'] ??
                metrics?.['completion_tokens'] ??
                metrics?.['plain_steps'] ??
                metrics?.['total_tokens'] ??
                0;
            }
          }
        } finally {
          options.signal?.removeEventListener('abort', onAbort);
        }

        const wallEndMs = performance.now();
        const telemetry = await this.collectMainThreadTelemetry(
          conversation,
          completionTokens,
          wallStartMs,
          firstTokenMs,
          wallEndMs,
          prefixCacheHit,
        );

        return {
          id: completionId,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: request.model,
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
      }

      const wallStartMs = performance.now();
      let reply: Awaited<ReturnType<typeof conversation.sendMessage>>;
      try {
        reply = await conversation.sendMessage({
          role: 'user',
          content: contentParts,
        });
      } catch (err) {
        if (!usedConstrainedConversation || this.isAbortError(err)) {
          throw err;
        }
        await conversation.delete().catch(() => {});
        usedConstrainedConversation = false;
        this.supportsConstrainedTools.set(false);
        conversation = await this.mainThreadEngine!.createConversation(unconstrainedFallbackConfig);
        reply = await conversation.sendMessage({
          role: 'user',
          content: contentParts,
        });
      }
      const wallEndMs = performance.now();
      const reasoning =
        enableThinking && typeof reply.channels?.['thought'] === 'string'
          ? reply.channels['thought']
          : '';
      const metrics = reply.executor_stats?.metrics;
      const fallbackOutputTokens =
        metrics?.['decode_tokens'] ??
        metrics?.['completion_tokens'] ??
        metrics?.['plain_steps'] ??
        metrics?.['total_tokens'] ??
        0;
      const telemetry = await this.collectMainThreadTelemetry(
        conversation,
        fallbackOutputTokens,
        wallStartMs,
        null,
        wallEndMs,
        prefixCacheHit,
      );
      const firstToolCall = reply.tool_calls?.[0];
      const responseText =
        usedConstrainedConversation && firstToolCall?.function?.name
          ? JSON.stringify({
              action: firstToolCall.function.name,
              ...(firstToolCall.function.arguments &&
              typeof firstToolCall.function.arguments === 'object'
                ? firstToolCall.function.arguments
                : {}),
            })
          : extractLiteRtMessageText(reply.content);
      if (options?.onChunk && (responseText || reasoning)) {
        options.onChunk({
          id: completionId,
          model: request.model,
          delta: {
            ...(reasoning ? { reasoning } : {}),
            ...(responseText ? { content: responseText } : {}),
          },
        });
      }
      return {
        id: completionId,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: request.model,
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: responseText,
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
    } finally {
      await conversation.delete().catch(() => {});
    }
  }

  private createWorker(): LiteRtWorkerLike | null {
    if (this.customWorkerFactory) {
      return this.customWorkerFactory();
    }
    if (typeof Worker === 'undefined') {
      return null;
    }
    try {
      return new Worker(new URL('./litert-lm.worker', import.meta.url), { type: 'module' });
    } catch (err) {
      console.warn('[LiteRtLmEngine] Web Worker creation failed, falling back to main thread:', err);
      return null;
    }
  }

  private attachWorkerListeners(worker: LiteRtWorkerLike): void {
    worker.addEventListener('message', (event) => {
      const msgEvent = event as MessageEvent<LiteRtWorkerResponse>;
      const data = msgEvent.data;
      if (!data || typeof data.id !== 'number') return;
      const pending = this.pendingRpcs.get(data.id);
      if (!pending) return;
      if (data.type === 'chunk') {
        pending.onChunk?.(data.payload);
        return;
      }
      if (data.type === 'constrainedUnsupported') {
        this.supportsConstrainedTools.set(false);
        return;
      }
      if (data.type === 'toolCall') {
        const exec = pending.onToolCall;
        if (!exec) {
          worker.postMessage({
            id: ++this.rpcId,
            type: 'toolResult',
            callId: data.callId,
            error: 'No tool executor registered.',
          });
          return;
        }
        void exec(data.name, data.arguments)
          .then((result) => {
            worker.postMessage({
              id: ++this.rpcId,
              type: 'toolResult',
              callId: data.callId,
              result,
            });
          })
          .catch((err) => {
            worker.postMessage({
              id: ++this.rpcId,
              type: 'toolResult',
              callId: data.callId,
              error: err instanceof Error ? err.message : String(err),
            });
          });
        return;
      }
      this.pendingRpcs.delete(data.id);
      if (data.type === 'ok') {
        pending.resolve(data.payload);
      } else {
        const err = new Error(data.error.message);
        err.name = data.error.name;
        pending.reject(err);
      }
    });

    worker.addEventListener('error', (event) => {
      const errEvent = event as ErrorEvent;
      console.error('[LiteRtLmEngine] Worker runtime error:', errEvent.message || errEvent);
      this.status.set('error');
      for (const pending of this.pendingRpcs.values()) {
        pending.reject(new Error(errEvent.message || 'LiteRT-LM worker crashed.'));
      }
      this.pendingRpcs.clear();
    });
  }

  private sendWorkerRpc(
    request: LiteRtWorkerRequest,
    signal?: AbortSignal,
    onChunk?: (chunk: OpenAiChatCompletionChunk) => void,
    onToolCall?: (name: string, args: Readonly<Record<string, unknown>>) => Promise<unknown>,
  ): Promise<unknown> {
    if (!this.worker) {
      return Promise.reject(new Error('LiteRT-LM worker is not available.'));
    }
    const id = ++this.rpcId;
    const message: LiteRtWorkerRequest = { ...request, id };

    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Operation aborted.', 'AbortError'));
        return;
      }

      const onAbort = () => {
        this.pendingRpcs.delete(id);
        if (request.type === 'completeStream' && this.worker) {
          this.worker.postMessage({ id: ++this.rpcId, type: 'cancel', targetId: id });
        }
        reject(new DOMException('Operation aborted.', 'AbortError'));
      };

      signal?.addEventListener('abort', onAbort, { once: true });

      this.pendingRpcs.set(id, {
        onChunk,
        onToolCall,
        resolve: (val) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(val);
        },
        reject: (err) => {
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        },
      });

      this.worker!.postMessage(message);
    });
  }

  private async initializeMainThread(
    definition: ManagedModelDefinition,
    signal?: AbortSignal,
    maxNumTokens = LITERT_DEFAULT_MAX_NUM_TOKENS,
  ): Promise<void> {
    const { Backend, Engine } = await import('@litert-lm/core');
    if (signal?.aborted) {
      throw new DOMException('Engine initialization aborted.', 'AbortError');
    }
    await ensureLiteRtLmWasmLoaded();
    const modelInput = await resolveLiteRtModelInput({
      modelId: definition.id,
      cacheName: MODEL_CACHE_NAME,
      downloadUrl: definition.downloadUrl,
      huggingfaceRepo: definition.huggingfaceRepo,
    });

    const modalities = definition.modalityCapabilities?.modalities ?? [];
    const enableVision = modalities.includes('image');
    const enableAudio = modalities.includes('audio');

    try {
      this.mainThreadEngine = await Engine.create({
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
        '[LiteRtLmEngine] Multimodal backend init failed, falling back to text-only engine:',
        multimodalErr,
      );
      this.mainThreadEngine = await Engine.create({
        model: modelInput,
        mainExecutorSettings: { maxNumTokens },
        benchmarkEnabled: true,
      });
    }
  }

  private async clearMainThreadPrefixCache(): Promise<void> {
    const prev = this.mainThreadPrefixConversation;
    this.mainThreadPrefixKey = null;
    this.mainThreadPrefixConversation = null;
    if (prev) {
      await prev.delete().catch(() => {});
    }
  }

  private async collectMainThreadTelemetry(
    conversation: Partial<Conversation>,
    fallbackOutputTokens: number,
    wallStartMs: number,
    firstTokenMs: number | null,
    wallEndMs: number,
    prefixCacheHit: boolean,
  ): Promise<EngineTurnTelemetry> {
    const bench =
      typeof conversation.getBenchmarkInfo === 'function'
        ? await conversation.getBenchmarkInfo().catch(() => null)
        : null;
    const totalTokens =
      typeof conversation.getTokenCount === 'function'
        ? await conversation.getTokenCount().catch(() => 0)
        : 0;

    let outputTokens =
      (bench && bench.lastDecodeTokenCount > 0 ? bench.lastDecodeTokenCount : 0) ||
      fallbackOutputTokens;
    const inputTokens =
      bench && bench.lastPrefillTokenCount > 0
        ? bench.lastPrefillTokenCount
        : Math.max(0, totalTokens - outputTokens);
    if (outputTokens === 0 && totalTokens > 0 && inputTokens === 0) {
      outputTokens = totalTokens;
    }

    let prefillMs = 0;
    if (bench && bench.lastPrefillTokenCount > 0 && bench.lastPrefillTokensPerSecond > 0) {
      prefillMs = Math.round(
        (bench.lastPrefillTokenCount / bench.lastPrefillTokensPerSecond) * 1000,
      );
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

  private async releaseResources(): Promise<void> {
    await this.clearMainThreadPrefixCache();
    for (const pending of this.pendingRpcs.values()) {
      pending.reject(new DOMException('LiteRT-LM engine destroyed.', 'AbortError'));
    }
    this.pendingRpcs.clear();

    if (this.worker) {
      const activeWorker = this.worker;
      this.worker = null;
      this.usingWorker.set(false);
      try {
        await Promise.race([
          new Promise<void>((resolve) => {
            const id = ++this.rpcId;
            this.pendingRpcs.set(id, {
              resolve: () => resolve(),
              reject: () => resolve(),
            });
            try {
              activeWorker.postMessage({ id, type: 'destroy' });
            } catch {
              this.pendingRpcs.delete(id);
              resolve();
            }
          }),
          new Promise<void>((resolve) => setTimeout(resolve, 1500)),
        ]);
      } catch {
        // Best-effort cleanup before terminating worker.
      }
      try {
        activeWorker.terminate();
      } catch (err) {
        console.warn('[LiteRtLmEngine] Failed to terminate worker cleanly:', err);
      }
    }

    if (this.mainThreadEngine) {
      try {
        await this.mainThreadEngine.delete();
      } catch (err) {
        console.warn('[LiteRtLmEngine] Failed to delete main-thread engine:', err);
      } finally {
        this.mainThreadEngine = null;
      }
    }
  }

  private findChatModelDefinition(modelId: string): ManagedModelDefinition | undefined {
    return MODEL_CATALOG.find(
      (m) => m.id === modelId && m.sourceType === 'cache-api' && m.capabilities.includes('Chat'),
    );
  }

  private formatMessagesPrompt(messages: readonly OpenAiChatMessage[]): string {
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

  private isAbortError(err: unknown): boolean {
    return err instanceof DOMException && err.name === 'AbortError';
  }

  private mapUserError(err: unknown, fallback: string): string {
    const message = err instanceof Error ? err.message.toLowerCase() : '';
    if (message.includes('webgpu') || message.includes('gpu')) {
      return 'WebGPU acceleration failed to initialize for this LiteRT-LM model. Try another model or browser.';
    }
    if (message.includes('cache') || message.includes('no cached')) {
      return 'Cached model weights were not found. Re-download the model in Models.';
    }
    return fallback;
  }

  private reportError(
    modelId: string | null,
    userMessage: string,
    developerMessage: string,
    cause?: unknown,
    options?: { readonly keepReady?: boolean },
  ): Error {
    if (!options?.keepReady) {
      this.status.set('error');
    }
    console.error(`[LiteRtLmEngine] ${developerMessage}`, cause ?? '');
    const event: EngineErrorEvent = {
      engineId: this.engineId,
      modelId,
      userMessage,
      developerMessage,
      timestamp: Date.now(),
      cause,
    };
    this.lastError.set(event);
    this.errorSubject.next(event);
    return cause instanceof Error ? cause : new Error(developerMessage);
  }
}
