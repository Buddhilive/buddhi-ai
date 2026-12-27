import { isPlatformBrowser } from '@angular/common';
import { DestroyRef, inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import { Subject } from 'rxjs';
import type { LanguageModelApiLike, LanguageModelSessionLike } from '../model-management.types';
import { buildBuiltInAiCreateOptions } from '../ai-persona';
import { SettingsService } from '../settings.service';
import type {
  EngineCallOptions,
  EngineErrorEvent,
  EngineLifecycleStatus,
  EngineStreamOptions,
  ModelInferenceEngine,
  OpenAiChatCompletionChunk,
  OpenAiChatCompletionRequest,
  OpenAiChatCompletionResponse,
  OpenAiChatMessage,
  OpenAiContentPart,
} from './ai-engine.types';
import {
  decodeBase64ToBlob,
  detectModalities,
  extractTextFromContent,
  resolveUrlToBlob,
} from './multimodal.utils';

interface PromptApiInputPart {
  readonly type: 'text' | 'image' | 'audio';
  readonly value: string | Blob | AudioBuffer;
}

interface PromptApiMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string | readonly PromptApiInputPart[];
}

interface PromptApiToolCall {
  readonly type?: 'tool-call';
  readonly name?: string;
  readonly arguments?: Readonly<Record<string, unknown>>;
  readonly callId?: string;
}

type PromptApiStreamChunk =
  | string
  | {
      readonly type?: 'thought' | 'text' | 'tool-call' | (string & {});
      readonly value?: string;
      readonly name?: string;
      readonly arguments?: Readonly<Record<string, unknown>>;
      readonly callId?: string;
    };

interface PromptApiToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly execute?: (args: Readonly<Record<string, unknown>>) => Promise<unknown> | unknown;
}

interface PromptApiPromptOptions {
  readonly signal?: AbortSignal;
  readonly includeThoughts?: boolean;
  readonly thinking?: { readonly effort?: 'none' | 'low' | 'medium' | 'high' };
  readonly responseConstraint?: Readonly<Record<string, unknown>>;
}

interface PromptApiSession extends LanguageModelSessionLike {
  prompt?(
    input: string | readonly PromptApiMessage[] | readonly unknown[],
    options?: PromptApiPromptOptions,
  ): Promise<string>;
  promptStreaming?(
    input: string | readonly PromptApiMessage[] | readonly unknown[],
    options?: PromptApiPromptOptions,
  ): ReadableStream<PromptApiStreamChunk> | AsyncIterable<PromptApiStreamChunk>;
  measureInputUsage?(
    input: string | readonly PromptApiMessage[],
    options?: { signal?: AbortSignal },
  ): Promise<number>;
  clone?(options?: { signal?: AbortSignal }): Promise<PromptApiSession>;
  readonly inputUsage?: number;
  readonly inputQuota?: number;
}

interface PromptApiCreateOptions {
  readonly expectedInputs?: readonly { type: string; languages?: readonly string[] }[];
  readonly expectedOutputs?: readonly { type: 'text' | 'thought' | 'tool-call'; languages?: readonly string[] }[];
  readonly initialPrompts?: readonly PromptApiMessage[];
  readonly tools?: readonly PromptApiToolDefinition[];
  readonly thinking?: { readonly effort?: 'none' | 'low' | 'medium' | 'high' };
  readonly thinkingEffort?: 'none' | 'low' | 'medium' | 'high';
  readonly samplingMode?: 'most-predictable' | 'default';
  readonly temperature?: number;
  readonly topK?: number;
  readonly signal?: AbortSignal;
}

type PromptApiGlobal = Omit<LanguageModelApiLike, 'create'> & {
  create(options?: PromptApiCreateOptions): Promise<PromptApiSession>;
};

@Injectable({ providedIn: 'root' })
export class BuiltInAiEngineService implements ModelInferenceEngine {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly settings = inject(SettingsService);

  readonly engineId = 'built-in-ai' as const;
  readonly status = signal<EngineLifecycleStatus>('idle');
  readonly activeModelId = signal<string | null>(null);
  readonly lastError = signal<EngineErrorEvent | null>(null);

  private readonly errorSubject = new Subject<EngineErrorEvent>();
  readonly errors$ = this.errorSubject.asObservable();

  private baseSession: PromptApiSession | null = null;
  private appliedSettingsVersion = -1;

  readonly chat = {
    completion: (
      request: OpenAiChatCompletionRequest,
      options?: EngineCallOptions,
    ): Promise<OpenAiChatCompletionResponse> => this.runCompletionStream(request, options),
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

  async initialize(modelId: string, signal?: AbortSignal): Promise<void> {
    if (!this.isBrowser) {
      throw this.reportError(
        modelId,
        'Chrome Built-in AI is only available in a browser environment.',
        'Attempted to initialize BuiltInAiEngineService outside browser platform.',
      );
    }

    const api = this.getLanguageModelApi();
    if (!api) {
      throw this.reportError(
        modelId,
        'Chrome Built-in AI (LanguageModel API) is not available in this browser. Enable it in Models or switch to a Web LLM model.',
        'globalThis.LanguageModel is undefined.',
      );
    }

    this.status.set('initializing');
    this.lastError.set(null);

    try {
      const availability = await api.availability({
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
      });

      if (availability !== 'available') {
        throw new Error(`LanguageModel availability is "${availability}" instead of "available".`);
      }

      if (signal?.aborted) {
        throw new DOMException('Engine initialization aborted.', 'AbortError');
      }

      this.destroySession();
      const createOpts = buildBuiltInAiCreateOptions({
        persona: this.settings.persona(),
        humanizer: this.settings.humanizer(),
        overrides: this.settings.engineOverrides().builtInAi,
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
        signal,
      });
      this.baseSession = await this.createSessionWithSamplingFallback(api, createOpts);
      this.appliedSettingsVersion = this.settings.aiSettingsVersion();

      this.activeModelId.set(modelId);
      this.status.set('ready');
    } catch (err) {
      this.destroySession();
      this.activeModelId.set(null);
      if (this.isAbortError(err)) {
        this.status.set('idle');
        throw err;
      }
      throw this.reportError(
        modelId,
        this.mapUserError(err, 'Failed to initialize Chrome Built-in AI session.'),
        `Failed to initialize Chrome Built-in AI (${modelId}).`,
        err,
      );
    }
  }

  async destroy(): Promise<void> {
    this.destroySession();
    this.activeModelId.set(null);
    this.status.set('idle');
  }

  private async runCompletionStream(
    request: OpenAiChatCompletionRequest,
    options?: EngineStreamOptions,
  ): Promise<OpenAiChatCompletionResponse> {
    if (
      !this.baseSession ||
      this.status() !== 'ready' ||
      this.appliedSettingsVersion !== this.settings.aiSettingsVersion()
    ) {
      await this.initialize(request.model, options?.signal);
    }

    const session = this.baseSession;
    if (!session || (!session.prompt && !session.promptStreaming)) {
      throw this.reportError(
        request.model,
        'Chrome Built-in AI session is not ready to generate responses.',
        'Active LanguageModel session is missing prompt() and promptStreaming().',
      );
    }

    try {
      return await this.executeCompletionAttempt(request, options, session, false);
    } catch (err) {
      if (this.isAbortError(err)) {
        throw err;
      }
      if (this.isSessionDestroyedError(err) && !options?.signal?.aborted) {
        console.warn(
          '[BuiltInAiEngine] Model execution session was destroyed; recreating a standard session and retrying once.',
          err,
        );
        this.destroySession();
        try {
          const fallbackSession = await this.createFallbackBaseSession(request.model, options?.signal);
          return await this.executeCompletionAttempt(request, options, fallbackSession, true);
        } catch (retryErr) {
          if (this.isAbortError(retryErr)) {
            throw retryErr;
          }
          throw this.reportError(
            request.model,
            this.mapUserError(retryErr, 'Chrome Built-in AI failed while generating a response.'),
            `Chrome Built-in AI completion error for model "${request.model}".`,
            retryErr,
          );
        }
      }
      throw this.reportError(
        request.model,
        this.mapUserError(err, 'Chrome Built-in AI failed while generating a response.'),
        `Chrome Built-in AI completion error for model "${request.model}".`,
        err,
      );
    }
  }

  private async createFallbackBaseSession(
    modelId: string,
    signal?: AbortSignal,
  ): Promise<PromptApiSession> {
    const api = this.getLanguageModelApi();
    if (!api) {
      throw new Error('globalThis.LanguageModel is undefined.');
    }
    const session = await api.create({
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
      signal,
    });
    this.baseSession = session;
    this.activeModelId.set(modelId);
    this.status.set('ready');
    return session;
  }

  private async executeCompletionAttempt(
    request: OpenAiChatCompletionRequest,
    options: EngineStreamOptions | undefined,
    session: PromptApiSession,
    forceStandardSession: boolean,
  ): Promise<OpenAiChatCompletionResponse> {
    let executionSession: PromptApiSession = session;
    let shouldDestroyExecutionSession = false;

    try {
      const isRawMode = request.rawMode === true;
      const forcePlain = forceStandardSession || isRawMode;
      const systemMessages = request.messages.filter((m) => m.role === 'system');
      const { hasImage, hasAudio } = detectModalities(request.messages);
      const isMultimodal = hasImage || hasAudio;
      const api = this.getLanguageModelApi();
      const thinkingEnabled = !forcePlain && (request.reasoning?.enabled ?? false);

      const hasTools = Array.isArray(request.tools) && request.tools.length > 0;
      const toolMap = new Map((request.tools ?? []).map((t) => [t.name, t]));
      let usingNativeTools = false;

      if (
        (isRawMode ||
          systemMessages.length > 0 ||
          isMultimodal ||
          hasTools ||
          (!forcePlain && request.reasoning !== undefined)) &&
        api
      ) {
        const expectedInputs: { type: string; languages?: readonly string[] }[] = [
          { type: 'text', languages: ['en'] },
        ];
        if (hasImage) expectedInputs.push({ type: 'image' });
        if (hasAudio) expectedInputs.push({ type: 'audio' });

        if (isMultimodal) {
          const multimodalAvailability = await api.availability({
            expectedInputs,
            expectedOutputs: [{ type: 'text', languages: ['en'] }],
          });
          if (multimodalAvailability !== 'available') {
            const missing: string[] = [];
            if (hasImage) missing.push('image');
            if (hasAudio) missing.push('audio');
            throw new Error(
              `Chrome Built-in AI does not support ${missing.join(' or ')} input on this device/browser (availability: "${multimodalAvailability}").`,
            );
          }
          // Release the text-only baseSession before allocating a multimodal session so Chrome
          // does not hit single-session / VRAM limits on-device.
          this.destroySession();
        }

        if (forcePlain) {
          const plainInitialPrompts: PromptApiMessage[] | undefined =
            systemMessages.length > 0
              ? [
                  {
                    role: 'system',
                    content: systemMessages
                      .map((m) => extractTextFromContent(m.content))
                      .join('\n\n'),
                  },
                ]
              : undefined;
          if (hasTools) {
            try {
              const nativeTools: PromptApiToolDefinition[] = (request.tools ?? []).map((t) => ({
                name: t.name,
                description: t.description,
                inputSchema: t.parameters,
              }));
              executionSession = await api.create({
                expectedInputs,
                expectedOutputs: [{ type: 'text', languages: ['en'] }],
                initialPrompts: plainInitialPrompts,
                tools: nativeTools,
                temperature: request.temperature,
                signal: options?.signal,
              });
              usingNativeTools = true;
            } catch (toolErr) {
              if (this.isAbortError(toolErr)) throw toolErr;
              console.warn(
                '[BuiltInAiEngine] Native Prompt API tools rejected in rawMode; falling back to prompt-emulated tool-calling.',
                toolErr,
              );
              const toolGuide = (request.tools ?? [])
                .map(
                  (t) =>
                    `Tool "${t.name}": ${t.description}\nInput JSON schema: ${JSON.stringify(t.parameters)}`,
                )
                .join('\n\n');
              const emulatedSystem = `You have access to the following tool(s):\n${toolGuide}\n\nIf you need to call a tool, respond ONLY with:\n<tool_call>{"name":"TOOL_NAME","arguments":{...}}</tool_call>\nOtherwise respond directly.`;
              const existingSystem = plainInitialPrompts?.[0]?.content;
              executionSession = await api.create({
                expectedInputs,
                expectedOutputs: [{ type: 'text', languages: ['en'] }],
                initialPrompts: [
                  {
                    role: 'system',
                    content: `${typeof existingSystem === 'string' ? existingSystem : ''}\n\n${emulatedSystem}`.trim(),
                  },
                ],
                temperature: request.temperature,
                signal: options?.signal,
              });
            }
          } else {
            executionSession = await api.create({
              expectedInputs,
              expectedOutputs: [{ type: 'text', languages: ['en'] }],
              initialPrompts: plainInitialPrompts,
              temperature: request.temperature,
              signal: options?.signal,
            });
          }
        } else {
          const adapted = buildBuiltInAiCreateOptions({
            persona: this.settings.persona(),
            humanizer: this.settings.humanizer(),
            overrides: this.settings.engineOverrides().builtInAi,
            extraSystemPrompts: systemMessages.map((m) => extractTextFromContent(m.content)),
            expectedInputs,
            temperature: request.temperature,
            signal: options?.signal,
          });
          if (hasTools) {
            try {
              const nativeTools: PromptApiToolDefinition[] = (request.tools ?? []).map((t) => ({
                name: t.name,
                description: t.description,
                inputSchema: t.parameters,
              }));
              executionSession = await api.create({
                expectedInputs: adapted.expectedInputs,
                expectedOutputs: [{ type: 'text', languages: ['en'] }],
                initialPrompts: adapted.initialPrompts,
                tools: nativeTools,
                samplingMode: adapted.samplingMode,
                temperature: adapted.temperature,
                signal: options?.signal,
              });
              usingNativeTools = true;
            } catch (toolErr) {
              if (this.isAbortError(toolErr)) throw toolErr;
              console.warn(
                '[BuiltInAiEngine] Native Prompt API tools rejected; falling back to prompt-emulated tool-calling.',
                toolErr,
              );
              const toolGuide = (request.tools ?? [])
                .map(
                  (t) =>
                    `Tool "${t.name}": ${t.description}\nInput JSON schema: ${JSON.stringify(t.parameters)}`,
                )
                .join('\n\n');
              const emulatedSystem = `You have access to the following tool(s):\n${toolGuide}\n\nIf you need to call a tool, respond ONLY with:\n<tool_call>{"name":"TOOL_NAME","arguments":{...}}</tool_call>\nOtherwise answer the user directly.`;
              const existingPrompts = adapted.initialPrompts ?? [];
              const mergedInitialPrompts: PromptApiMessage[] =
                existingPrompts.length > 0 && existingPrompts[0].role === 'system'
                  ? [
                      {
                        role: 'system',
                        content: `${extractTextFromContent(
                          typeof existingPrompts[0].content === 'string'
                            ? existingPrompts[0].content
                            : '',
                        )}\n\n${emulatedSystem}`.trim(),
                      },
                      ...existingPrompts.slice(1).filter((p) => p.role !== 'system'),
                    ]
                  : [
                      { role: 'system', content: emulatedSystem },
                      ...existingPrompts.filter((p) => p.role !== 'system'),
                    ];
              executionSession = await this.createSessionWithThinkingFallback(api, {
                expectedInputs: adapted.expectedInputs,
                initialPrompts: mergedInitialPrompts,
                samplingMode: adapted.samplingMode,
                temperature: adapted.temperature,
                signal: options?.signal,
                thinkingEnabled,
              });
            }
          } else {
            executionSession = await this.createSessionWithThinkingFallback(api, {
              expectedInputs: adapted.expectedInputs,
              initialPrompts: adapted.initialPrompts,
              samplingMode: adapted.samplingMode,
              temperature: adapted.temperature,
              signal: options?.signal,
              thinkingEnabled,
            });
          }
        }
        shouldDestroyExecutionSession = true;
      } else if (session.clone) {
        executionSession = await session.clone({ signal: options?.signal });
        shouldDestroyExecutionSession = true;
      }

      if (
        typeof executionSession.inputUsage === 'number' &&
        typeof executionSession.inputQuota === 'number' &&
        executionSession.inputUsage > executionSession.inputQuota * 0.85
      ) {
        console.warn(
          `[BuiltInAiEngine] Session approaching context quota (${executionSession.inputUsage}/${executionSession.inputQuota}).`,
        );
      }

      const nonSystemMessages = request.messages.filter((m) => m.role !== 'system');
      const promptInput = isMultimodal
        ? await this.toPromptApiMessages(nonSystemMessages)
        : this.formatConversationPrompt(nonSystemMessages);

      const completionId = `chatcmpl-builtin-${Date.now()}`;
      const beforeUsage = executionSession.inputUsage ?? 0;
      let fullContent = '';
      let fullReasoning = '';

      if (hasTools && usingNativeTools && executionSession.prompt) {
        const maxToolCalls = request.maxToolCalls ?? 2;
        let toolRound = 0;
        let nextInput: string | readonly PromptApiMessage[] | readonly unknown[] = promptInput;

        while (toolRound <= maxToolCalls) {
          if (options?.signal?.aborted) {
            throw new DOMException('Operation aborted.', 'AbortError');
          }
          const rawResult = await executionSession.prompt(nextInput, {
            signal: options?.signal,
          });
          const parsedCall = this.tryParseNativeToolCall(rawResult);
          if (parsedCall && parsedCall.name && toolMap.has(parsedCall.name) && toolRound < maxToolCalls) {
            toolRound += 1;
            const tool = toolMap.get(parsedCall.name)!;
            let toolOutput: unknown;
            try {
              toolOutput = await tool.execute(parsedCall.arguments ?? {});
            } catch (execErr) {
              toolOutput = {
                error: execErr instanceof Error ? execErr.message : String(execErr),
              };
            }
            nextInput = [
              {
                role: 'user',
                content: [
                  {
                    type: 'tool-response',
                    value: {
                      callId: parsedCall.callId ?? `call-${toolRound}`,
                      name: parsedCall.name,
                      result: toolOutput,
                    },
                  },
                ],
              },
            ];
            continue;
          }
          fullContent = typeof rawResult === 'string' ? rawResult : String(rawResult ?? '');
          if (fullContent) {
            options?.onChunk?.({
              id: completionId,
              model: request.model,
              delta: { content: fullContent },
            });
          }
          break;
        }
      } else if (hasTools && !usingNativeTools && executionSession.prompt) {
        const maxToolCalls = request.maxToolCalls ?? 2;
        let toolRound = 0;
        let nextInput: string | readonly PromptApiMessage[] = promptInput;

        while (toolRound <= maxToolCalls) {
          if (options?.signal?.aborted) {
            throw new DOMException('Operation aborted.', 'AbortError');
          }
          const text = await executionSession.prompt(nextInput, {
            signal: options?.signal,
          });
          const match = /<tool_call>\s*(\{[\s\S]*?\})\s*<\/tool_call>/i.exec(text);
          if (match && toolRound < maxToolCalls) {
            try {
              const payload = JSON.parse(match[1]) as {
                readonly name?: string;
                readonly arguments?: Readonly<Record<string, unknown>>;
              };
              if (payload.name && toolMap.has(payload.name)) {
                toolRound += 1;
                const tool = toolMap.get(payload.name)!;
                let toolOutput: unknown;
                try {
                  toolOutput = await tool.execute(payload.arguments ?? {});
                } catch (execErr) {
                  toolOutput = {
                    error: execErr instanceof Error ? execErr.message : String(execErr),
                  };
                }
                nextInput = `Tool "${payload.name}" returned:\n${JSON.stringify(toolOutput)}\n\nContinue using these tool results to complete your response.`;
                continue;
              }
            } catch {
              // Fall through and emit raw response
            }
          }
          fullContent = text.replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, '').trim();
          if (!fullContent && toolRound === 0) {
            fullContent = (
              await executionSession.prompt(
                'Respond directly to the user request.',
                { signal: options?.signal },
              )
            )
              .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, '')
              .trim();
          }
          if (fullContent) {
            options?.onChunk?.({
              id: completionId,
              model: request.model,
              delta: { content: fullContent },
            });
          }
          break;
        }
      } else if (isRawMode && executionSession.prompt && !options?.onChunk) {
        let text: string;
        if (request.responseSchema) {
          try {
            text = await executionSession.prompt(promptInput, {
              signal: options?.signal,
              responseConstraint: request.responseSchema,
            });
          } catch (constraintErr) {
            if (this.isAbortError(constraintErr)) throw constraintErr;
            console.warn(
              '[BuiltInAiEngine] responseConstraint rejected by browser; falling back to unconstrained prompt.',
              constraintErr,
            );
            text = await executionSession.prompt(promptInput, { signal: options?.signal });
          }
        } else {
          text = await executionSession.prompt(promptInput, { signal: options?.signal });
        }
        fullContent = text;
      } else if (executionSession.promptStreaming) {
        const stream = forcePlain
          ? executionSession.promptStreaming(promptInput, {
              signal: options?.signal,
              ...(isRawMode && request.responseSchema
                ? { responseConstraint: request.responseSchema }
                : {}),
            })
          : this.openPromptStreamWithThinkingFallback(
              executionSession,
              promptInput,
              thinkingEnabled,
              options?.signal,
            );
        for await (const rawChunk of this.iterateStream(stream)) {
          if (options?.signal?.aborted) {
            throw new DOMException('Operation aborted.', 'AbortError');
          }
          const delta = this.normalizeStreamChunk(rawChunk, thinkingEnabled);
          if (!delta.content && !delta.reasoning) continue;
          if (delta.reasoning) fullReasoning += delta.reasoning;
          if (delta.content) fullContent += delta.content;

          const chunk: OpenAiChatCompletionChunk = {
            id: completionId,
            model: request.model,
            delta,
          };
          options?.onChunk?.(chunk);
        }
      } else {
        const text = await executionSession.prompt!(promptInput, { signal: options?.signal });
        fullContent = text;
        if (text) {
          options?.onChunk?.({
            id: completionId,
            model: request.model,
            delta: { content: text },
          });
        }
      }

      const afterUsage = executionSession.inputUsage ?? beforeUsage;
      let completionTokens = Math.max(0, afterUsage - beforeUsage);
      if (completionTokens === 0 && executionSession.measureInputUsage && (fullContent || fullReasoning)) {
        completionTokens = await executionSession
          .measureInputUsage(fullReasoning + fullContent, { signal: options?.signal })
          .catch(() => 0);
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
              content: fullContent,
              reasoning: fullReasoning || null,
            },
            finish_reason: 'stop',
          },
        ],
        usage: {
          prompt_tokens: beforeUsage,
          completion_tokens: completionTokens,
          total_tokens: beforeUsage + completionTokens,
        },
      };
    } finally {
      if (shouldDestroyExecutionSession) {
        executionSession.destroy?.();
      }
    }
  }

  private async createSessionWithThinkingFallback(
    api: PromptApiGlobal,
    params: {
      readonly expectedInputs: readonly { type: string; languages?: readonly string[] }[];
      readonly initialPrompts?: readonly PromptApiMessage[];
      readonly samplingMode?: 'most-predictable' | 'default';
  readonly temperature?: number;
      readonly signal?: AbortSignal;
      readonly thinkingEnabled: boolean;
    },
  ): Promise<PromptApiSession> {
    const baseOptions: PromptApiCreateOptions = {
      expectedInputs: params.expectedInputs,
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
      initialPrompts: params.initialPrompts,
      temperature: params.temperature,
      signal: params.signal,
    };

    const samplingMode =
      params.samplingMode ??
      (this.settings.experimentalGemma4BuiltIn()
        ? 'most-predictable'
        : this.settings.engineOverrides().builtInAi.samplingMode);
    const samplingOptions = { samplingMode } as const;

    const effort = params.thinkingEnabled ? 'medium' : 'none';
    const expectedOutputs: { type: 'text' | 'thought'; languages?: readonly string[] }[] =
      params.thinkingEnabled
        ? [{ type: 'text', languages: ['en'] }, { type: 'thought' }]
        : [{ type: 'text', languages: ['en'] }];
    const thinkingOptions: PromptApiCreateOptions = {
      ...baseOptions,
      ...samplingOptions,
      thinking: { effort },
      thinkingEffort: effort,
      expectedOutputs,
    };

    try {
      return await api.create(thinkingOptions);
    } catch (err) {
      if (this.isAbortError(err)) throw err;
      if (
        err instanceof TypeError ||
        (err instanceof DOMException && err.name === 'NotSupportedError')
      ) {
        console.warn(
          '[BuiltInAiEngine] Native thinking/sampling options rejected by browser; falling back to standard Prompt API session.',
          err,
        );
        return await this.createSessionWithSamplingFallback(api, {
          ...baseOptions,
          expectedOutputs: [{ type: 'text', languages: ['en'] }],
        });
      }
      throw err;
    }
  }

  private async createSessionWithSamplingFallback(
    api: PromptApiGlobal,
    options: PromptApiCreateOptions,
  ): Promise<PromptApiSession> {
    const preferredSamplingMode =
      options.samplingMode ??
      (this.settings.experimentalGemma4BuiltIn()
        ? 'most-predictable'
        : this.settings.engineOverrides().builtInAi.samplingMode);

    if (preferredSamplingMode === 'default' && !this.settings.experimentalGemma4BuiltIn()) {
      const { samplingMode: _ignored, ...plainOptions } = options;
      return await api.create(plainOptions);
    }

    try {
      return await api.create({
        ...options,
        samplingMode: preferredSamplingMode,
      });
    } catch (err) {
      if (this.isAbortError(err)) throw err;
      if (
        err instanceof TypeError ||
        (err instanceof DOMException && err.name === 'NotSupportedError')
      ) {
        console.warn(
          '[BuiltInAiEngine] samplingMode rejected by browser; falling back to default Prompt API sampling.',
          err,
        );
        const { samplingMode: _ignored, ...plainOptions } = options;
        return await api.create(plainOptions);
      }
      throw err;
    }
  }

  private openPromptStreamWithThinkingFallback(
    session: PromptApiSession,
    promptInput: string | readonly PromptApiMessage[],
    thinkingEnabled: boolean,
    signal?: AbortSignal,
  ): ReadableStream<PromptApiStreamChunk> | AsyncIterable<PromptApiStreamChunk> {
    const effort = thinkingEnabled ? 'medium' : 'none';
    try {
      return session.promptStreaming!(promptInput, {
        signal,
        includeThoughts: thinkingEnabled,
        thinking: { effort },
      });
    } catch (err) {
      if (this.isAbortError(err)) throw err;
      if (
        err instanceof TypeError ||
        (err instanceof DOMException && err.name === 'NotSupportedError')
      ) {
        console.warn(
          '[BuiltInAiEngine] Native thinking stream options rejected; falling back to standard promptStreaming().',
          err,
        );
        return session.promptStreaming!(promptInput, { signal });
      }
      throw err;
    }
  }

  private async *iterateStream(
    stream: ReadableStream<PromptApiStreamChunk> | AsyncIterable<PromptApiStreamChunk>,
  ): AsyncGenerator<PromptApiStreamChunk> {
    if (Symbol.asyncIterator in stream) {
      for await (const chunk of stream as AsyncIterable<PromptApiStreamChunk>) {
        yield chunk;
      }
      return;
    }
    const reader = (stream as ReadableStream<PromptApiStreamChunk>).getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value !== undefined) yield value;
      }
    } finally {
      reader.releaseLock();
    }
  }

  private normalizeStreamChunk(
    chunk: PromptApiStreamChunk,
    thinkingEnabled: boolean,
  ): { readonly content?: string; readonly reasoning?: string } {
    if (typeof chunk === 'string') {
      return chunk ? { content: chunk } : {};
    }
    if (!chunk || typeof chunk !== 'object') {
      return {};
    }
    const value = typeof chunk.value === 'string' ? chunk.value : '';
    if (!value) return {};
    if (chunk.type === 'thought') {
      return thinkingEnabled ? { reasoning: value } : {};
    }
    return { content: value };
  }

  private getLanguageModelApi(): PromptApiGlobal | null {
    const candidate = (globalThis as { LanguageModel?: PromptApiGlobal }).LanguageModel;
    return candidate ?? null;
  }

  private formatConversationPrompt(messages: readonly OpenAiChatMessage[]): string {
    if (messages.length === 1 && messages[0].role === 'user') {
      return extractTextFromContent(messages[0].content);
    }
    return messages
      .map(
        (m) =>
          `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${extractTextFromContent(m.content)}`,
      )
      .join('\n\n');
  }

  private async toPromptApiMessages(
    messages: readonly OpenAiChatMessage[],
  ): Promise<PromptApiMessage[]> {
    const result: PromptApiMessage[] = [];
    for (const msg of messages) {
      const role: 'user' | 'assistant' = msg.role === 'assistant' ? 'assistant' : 'user';
      if (typeof msg.content === 'string') {
        result.push({ role, content: msg.content });
        continue;
      }
      const parts = await this.toPromptApiParts(msg.content);
      result.push({ role, content: parts });
    }
    return result;
  }

  private async toPromptApiParts(
    content: readonly OpenAiContentPart[],
  ): Promise<PromptApiInputPart[]> {
    const parts: PromptApiInputPart[] = [];
    for (const part of content) {
      if (part.type === 'text') {
        parts.push({ type: 'text', value: part.text });
      } else if (part.type === 'image_url') {
        const blob = await resolveUrlToBlob(part.image_url.url);
        parts.push({ type: 'image', value: blob });
      } else if (part.type === 'input_audio') {
        const mime =
          part.input_audio.format === 'mp3'
            ? 'audio/mpeg'
            : `audio/${part.input_audio.format}`;
        const blob = decodeBase64ToBlob(part.input_audio.data, mime);
        const audioValue = await this.decodeAudioForPromptApi(blob);
        parts.push({ type: 'audio', value: audioValue });
      }
    }
    return parts;
  }

  /**
   * Decodes and normalizes audio blobs to a mono 16 kHz AudioBuffer when Web Audio is available,
   * falling back to the raw Blob in headless/SSR environments or if decoding fails.
   */
  private async decodeAudioForPromptApi(blob: Blob): Promise<Blob | AudioBuffer> {
    const AudioCtx =
      (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
        .AudioContext ??
      (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      return blob;
    }

    const ctx = new AudioCtx();
    try {
      const arrayBuffer = await blob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuffer);
      const OfflineCtx = (globalThis as { OfflineAudioContext?: typeof OfflineAudioContext })
        .OfflineAudioContext;
      if (!OfflineCtx || (decoded.numberOfChannels === 1 && decoded.sampleRate === 16000)) {
        return decoded;
      }
      const targetSampleRate = 16000;
      const frameCount = Math.max(1, Math.ceil(decoded.duration * targetSampleRate));
      const offline = new OfflineCtx(1, frameCount, targetSampleRate);
      const source = offline.createBufferSource();
      source.buffer = decoded;
      source.connect(offline.destination);
      source.start(0);
      return await offline.startRendering();
    } catch {
      return blob;
    } finally {
      await ctx.close().catch(() => undefined);
    }
  }

  private destroySession(): void {
    try {
      this.baseSession?.destroy?.();
    } catch (err) {
      console.warn('[BuiltInAiEngine] Error while destroying LanguageModel session:', err);
    } finally {
      this.baseSession = null;
    }
  }

  private tryParseNativeToolCall(raw: unknown): PromptApiToolCall | null {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const obj = raw as PromptApiToolCall;
      if (obj.type === 'tool-call' && typeof obj.name === 'string') {
        return obj;
      }
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (trimmed.startsWith('{') && trimmed.includes('"tool-call"')) {
        try {
          const parsed = JSON.parse(trimmed) as PromptApiToolCall;
          if (parsed.type === 'tool-call' && typeof parsed.name === 'string') {
            return parsed;
          }
        } catch {
          return null;
        }
      }
    }
    return null;
  }

  private isAbortError(err: unknown): boolean {
    return err instanceof DOMException && err.name === 'AbortError';
  }

  private isSessionDestroyedError(err: unknown): boolean {
    if (err instanceof DOMException && err.name === 'InvalidStateError') {
      return true;
    }
    return err instanceof Error && err.message.toLowerCase().includes('session has been destroyed');
  }

  private mapUserError(err: unknown, fallback: string): string {
    if (err instanceof DOMException) {
      if (err.name === 'QuotaExceededError') {
        return 'Chrome Built-in AI context limit exceeded. Start a new chat or shorten your prompt.';
      }
      if (err.name === 'NotAllowedError') {
        return 'Chrome Built-in AI access was denied by browser policy or permissions.';
      }
      if (err.name === 'NotSupportedError') {
        return 'Chrome Built-in AI is not supported on this device or browser configuration.';
      }
      if (err.name === 'InvalidStateError') {
        return 'Chrome Built-in AI execution session was destroyed or reset by the browser. Please retry, use a shorter audio clip, or switch to a LiteRT-LM model.';
      }
    }
    return fallback;
  }

  private reportError(
    modelId: string | null,
    userMessage: string,
    developerMessage: string,
    cause?: unknown,
  ): Error {
    this.status.set('error');
    console.error(`[BuiltInAiEngine] ${developerMessage}`, cause ?? '');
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
