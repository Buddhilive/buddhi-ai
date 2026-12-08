import { isPlatformBrowser } from '@angular/common';
import { DestroyRef, inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import { Subject } from 'rxjs';
import type { LanguageModelApiLike, LanguageModelSessionLike } from '../model-management.types';
import type {
  EngineCallOptions,
  EngineErrorEvent,
  EngineLifecycleStatus,
  ModelInferenceEngine,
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
  readonly value: string | Blob;
}

interface PromptApiMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string | readonly PromptApiInputPart[];
}

interface PromptApiSession extends LanguageModelSessionLike {
  prompt?(
    input: string | readonly PromptApiMessage[],
    options?: { signal?: AbortSignal },
  ): Promise<string>;
  clone?(options?: { signal?: AbortSignal }): Promise<PromptApiSession>;
  readonly inputUsage?: number;
  readonly inputQuota?: number;
}

interface PromptApiCreateOptions {
  readonly expectedInputs?: readonly { type: string; languages?: readonly string[] }[];
  readonly expectedOutputs?: readonly { type: string; languages?: readonly string[] }[];
  readonly initialPrompts?: readonly PromptApiMessage[];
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

  readonly engineId = 'built-in-ai' as const;
  readonly status = signal<EngineLifecycleStatus>('idle');
  readonly activeModelId = signal<string | null>(null);
  readonly lastError = signal<EngineErrorEvent | null>(null);

  private readonly errorSubject = new Subject<EngineErrorEvent>();
  readonly errors$ = this.errorSubject.asObservable();

  private baseSession: PromptApiSession | null = null;

  readonly chat = {
    completion: (
      request: OpenAiChatCompletionRequest,
      options?: EngineCallOptions,
    ): Promise<OpenAiChatCompletionResponse> => this.runCompletion(request, options),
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
      this.baseSession = await api.create({
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
        signal,
      });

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

  private async runCompletion(
    request: OpenAiChatCompletionRequest,
    options?: EngineCallOptions,
  ): Promise<OpenAiChatCompletionResponse> {
    if (!this.baseSession || this.status() !== 'ready') {
      await this.initialize(request.model, options?.signal);
    }

    const session = this.baseSession;
    if (!session?.prompt) {
      throw this.reportError(
        request.model,
        'Chrome Built-in AI session is not ready to generate responses.',
        'Active LanguageModel session is missing prompt().',
      );
    }

    let executionSession: PromptApiSession = session;
    let shouldDestroyExecutionSession = false;

    try {
      const systemMessages = request.messages.filter((m) => m.role === 'system');
      const { hasImage, hasAudio } = detectModalities(request.messages);
      const isMultimodal = hasImage || hasAudio;
      const api = this.getLanguageModelApi();

      if ((systemMessages.length > 0 || isMultimodal) && api) {
        const expectedInputs: { type: string; languages?: readonly string[] }[] = [
          { type: 'text', languages: ['en'] },
        ];
        if (hasImage) expectedInputs.push({ type: 'image' });
        if (hasAudio) expectedInputs.push({ type: 'audio' });

        executionSession = await api.create({
          expectedInputs,
          expectedOutputs: [{ type: 'text', languages: ['en'] }],
          initialPrompts: systemMessages.map((m) => ({
            role: 'system',
            content: extractTextFromContent(m.content),
          })),
          temperature: request.temperature,
          signal: options?.signal,
        });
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
      const content = await executionSession.prompt!(promptInput, { signal: options?.signal });

      return {
        id: `chatcmpl-builtin-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: request.model,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content },
            finish_reason: 'stop',
          },
        ],
        usage: {
          prompt_tokens: executionSession.inputUsage ?? 0,
          completion_tokens: 0,
          total_tokens: executionSession.inputUsage ?? 0,
        },
      };
    } catch (err) {
      if (this.isAbortError(err)) {
        throw err;
      }
      throw this.reportError(
        request.model,
        this.mapUserError(err, 'Chrome Built-in AI failed while generating a response.'),
        `Chrome Built-in AI completion error for model "${request.model}".`,
        err,
      );
    } finally {
      if (shouldDestroyExecutionSession) {
        executionSession.destroy?.();
      }
    }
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
        parts.push({ type: 'audio', value: blob });
      }
    }
    return parts;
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

  private isAbortError(err: unknown): boolean {
    return err instanceof DOMException && err.name === 'AbortError';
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
