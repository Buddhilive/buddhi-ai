import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import type { EngineErrorEvent } from './ai-engine.types';
import { BuiltInAiEngineService } from './built-in-ai-engine.service';
import { SettingsService } from '../settings.service';

describe('BuiltInAiEngineService', () => {
  const originalLanguageModel = (globalThis as Record<string, unknown>)['LanguageModel'];

  afterEach(() => {
    if (originalLanguageModel === undefined) {
      delete (globalThis as Record<string, unknown>)['LanguageModel'];
    } else {
      (globalThis as Record<string, unknown>)['LanguageModel'] = originalLanguageModel;
    }
    vi.restoreAllMocks();
  });

  function setupService(platformId: 'browser' | 'server' = 'browser'): BuiltInAiEngineService {
    TestBed.configureTestingModule({
      providers: [
        BuiltInAiEngineService,
        { provide: PLATFORM_ID, useValue: platformId },
      ],
    });
    return TestBed.inject(BuiltInAiEngineService);
  }

  it('initializes a LanguageModel session and executes OpenAI-format chat.completion', async () => {
    const baseDestroyMock = vi.fn();
    const ephemeralPromptMock = vi.fn().mockResolvedValue('Hello from Gemini Nano');
    const ephemeralDestroyMock = vi.fn();
    const createMock = vi
      .fn()
      .mockResolvedValueOnce({
        prompt: vi.fn(),
        destroy: baseDestroyMock,
        inputUsage: 0,
        inputQuota: 4096,
      })
      .mockResolvedValueOnce({
        prompt: ephemeralPromptMock,
        destroy: ephemeralDestroyMock,
        inputUsage: 12,
        inputQuota: 4096,
      });
    const availabilityMock = vi.fn().mockResolvedValue('available');

    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: availabilityMock,
      create: createMock,
    };

    const service = setupService();
    await service.initialize('gemini-nano-prompt');

    expect(service.status()).toBe('ready');
    expect(service.activeModelId()).toBe('gemini-nano-prompt');

    const response = await service.chat.completion({
      model: 'gemini-nano-prompt',
      messages: [
        { role: 'system', content: 'Be concise.' },
        { role: 'user', content: 'Hi there' },
      ],
      temperature: 0.4,
      top_p: 0.9,
    });

    expect(response.object).toBe('chat.completion');
    expect(response.model).toBe('gemini-nano-prompt');
    expect(response.choices[0].message.role).toBe('assistant');
    expect(response.choices[0].message.content).toBe('Hello from Gemini Nano');
    expect(response.choices[0].finish_reason).toBe('stop');
    expect(ephemeralPromptMock).toHaveBeenCalledTimes(1);
    expect(ephemeralDestroyMock).toHaveBeenCalledTimes(1);

    await service.destroy();
    expect(baseDestroyMock).toHaveBeenCalledTimes(1);
    expect(service.status()).toBe('idle');
    expect(service.activeModelId()).toBeNull();
  });

  it('logs developer error to console and emits destructive error event when LanguageModel is unavailable', async () => {
    delete (globalThis as Record<string, unknown>)['LanguageModel'];
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const service = setupService();
    const emitted: EngineErrorEvent[] = [];
    const sub = service.errors$.subscribe((err) => emitted.push(err));

    await expect(service.initialize('gemini-nano-prompt')).rejects.toThrow();

    expect(service.status()).toBe('error');
    expect(consoleSpy).toHaveBeenCalled();
    expect(emitted.length).toBe(1);
    expect(emitted[0].engineId).toBe('built-in-ai');
    expect(emitted[0].userMessage).toContain('Chrome Built-in AI');

    sub.unsubscribe();
  });

  it('logs developer error and emits user error when prompt execution fails', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const quotaError = new DOMException('Context quota exceeded', 'QuotaExceededError');
    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        prompt: vi.fn().mockRejectedValue(quotaError),
        destroy: vi.fn(),
      }),
    };

    const service = setupService();
    const emitted: EngineErrorEvent[] = [];
    const sub = service.errors$.subscribe((err) => emitted.push(err));

    await service.initialize('gemini-nano-prompt');
    await expect(
      service.chat.completion({
        model: 'gemini-nano-prompt',
        messages: [{ role: 'user', content: 'Too long prompt' }],
      }),
    ).rejects.toThrow();

    expect(service.status()).toBe('error');
    expect(consoleSpy).toHaveBeenCalled();
    expect(emitted.length).toBe(1);
    expect(emitted[0].userMessage.toLowerCase()).toContain('context');

    sub.unsubscribe();
  });

  it('supports OpenAI multimodal content parts (text, image_url, input_audio)', async () => {
    const multimodalPromptMock = vi.fn().mockResolvedValue('Image shows a diagram.');
    const createMock = vi
      .fn()
      .mockResolvedValueOnce({
        prompt: vi.fn(),
        destroy: vi.fn(),
      })
      .mockResolvedValueOnce({
        prompt: multimodalPromptMock,
        destroy: vi.fn(),
      });

    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: vi.fn().mockResolvedValue('available'),
      create: createMock,
    };

    const service = setupService();
    await service.initialize('gemini-nano-prompt');

    const response = await service.chat.completion({
      model: 'gemini-nano-prompt',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Describe this image and audio' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
            { type: 'input_audio', input_audio: { data: 'UklGRg==', format: 'wav' } },
          ],
        },
      ],
    });

    expect(response.choices[0].message.content).toBe('Image shows a diagram.');
    const secondCreateCall = createMock.mock.calls[1][0];
    expect(secondCreateCall.expectedInputs).toEqual([
      { type: 'text', languages: ['en'] },
      { type: 'image' },
      { type: 'audio' },
    ]);

    const promptArg = multimodalPromptMock.mock.calls[0][0];
    expect(Array.isArray(promptArg)).toBe(true);
    expect(promptArg[0].content[0]).toEqual({ type: 'text', value: 'Describe this image and audio' });
    expect(promptArg[0].content[1].type).toBe('image');
    expect(promptArg[0].content[1].value).toBeInstanceOf(Blob);
    expect(promptArg[0].content[2].type).toBe('audio');
    expect(promptArg[0].content[2].value).toBeInstanceOf(Blob);
  });

  it('streams thought and text chunks via promptStreaming when reasoning is enabled and falls back if thinking options are rejected', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    async function* fakeStream() {
      yield { type: 'thought' as const, value: 'Step 1. ' };
      yield { type: 'thought' as const, value: 'Step 2.' };
      yield { type: 'text' as const, value: 'Final ' };
      yield { type: 'text' as const, value: 'answer.' };
    }

    const createMock = vi
      .fn()
      .mockResolvedValueOnce({
        prompt: vi.fn(),
        destroy: vi.fn(),
      })
      .mockRejectedValueOnce(new TypeError('Unknown option thinkingEffort'))
      .mockResolvedValueOnce({
        promptStreaming: vi.fn().mockReturnValue(fakeStream()),
        measureInputUsage: vi.fn().mockResolvedValue(14),
        destroy: vi.fn(),
        inputUsage: 10,
      });

    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: vi.fn().mockResolvedValue('available'),
      create: createMock,
    };

    const service = setupService();
    await service.initialize('gemini-nano-prompt');

    const chunks: { content?: string; reasoning?: string }[] = [];
    const response = await service.chat.completionStream(
      {
        model: 'gemini-nano-prompt',
        messages: [{ role: 'user', content: 'Solve 2+2' }],
        reasoning: { enabled: true },
      },
      {
        onChunk: (chunk) => chunks.push(chunk.delta),
      },
    );

    expect(warnSpy).toHaveBeenCalled();
    expect(createMock.mock.calls[1][0].expectedOutputs).toEqual([
      { type: 'text', languages: ['en'] },
      { type: 'thought' },
    ]);
    expect(chunks).toEqual([
      { reasoning: 'Step 1. ' },
      { reasoning: 'Step 2.' },
      { content: 'Final ' },
      { content: 'answer.' },
    ]);
    expect(response.choices[0].message.reasoning).toBe('Step 1. Step 2.');
    expect(response.choices[0].message.content).toBe('Final answer.');
    expect(response.usage?.completion_tokens).toBe(14);
  });

  it('disables thinking options and omits thought chunks when reasoning is disabled', async () => {
    async function* fakeStream() {
      yield { type: 'thought' as const, value: 'Should be ignored' };
      yield { type: 'text' as const, value: 'Direct answer' };
    }

    const createMock = vi
      .fn()
      .mockResolvedValueOnce({ prompt: vi.fn(), destroy: vi.fn() })
      .mockResolvedValueOnce({
        promptStreaming: vi.fn().mockReturnValue(fakeStream()),
        destroy: vi.fn(),
      });

    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: vi.fn().mockResolvedValue('available'),
      create: createMock,
    };

    const service = setupService();
    await service.initialize('gemini-nano-prompt');

    const response = await service.chat.completionStream({
      model: 'gemini-nano-prompt',
      messages: [{ role: 'user', content: 'Hi' }],
      reasoning: { enabled: false },
    });

    expect(createMock.mock.calls[1][0].thinking).toEqual({ effort: 'none' });
    expect(createMock.mock.calls[1][0].thinkingEffort).toBe('none');
    expect(createMock.mock.calls[1][0].expectedOutputs).toEqual([
      { type: 'text', languages: ['en'] },
    ]);
    expect(response.choices[0].message.reasoning).toBeNull();
    expect(response.choices[0].message.content).toBe('Direct answer');
  });

  it('passes includeThoughts and thinking effort to promptStreaming when reasoning is enabled', async () => {
    async function* fakeStream() {
      yield { type: 'thought' as const, value: 'Analyzing constraints...' };
      yield { type: 'text' as const, value: 'Done.' };
    }

    const promptStreamingMock = vi.fn().mockReturnValue(fakeStream());
    const createMock = vi
      .fn()
      .mockResolvedValueOnce({ prompt: vi.fn(), destroy: vi.fn() })
      .mockResolvedValueOnce({
        promptStreaming: promptStreamingMock,
        destroy: vi.fn(),
      });

    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: vi.fn().mockResolvedValue('available'),
      create: createMock,
    };

    const service = setupService();
    await service.initialize('gemini-nano-prompt');

    const response = await service.chat.completionStream({
      model: 'gemini-nano-prompt',
      messages: [{ role: 'user', content: 'Think carefully' }],
      reasoning: { enabled: true },
    });

    expect(createMock.mock.calls[1][0].thinking).toEqual({ effort: 'medium' });
    expect(createMock.mock.calls[1][0].expectedOutputs).toEqual([
      { type: 'text', languages: ['en'] },
      { type: 'thought' },
    ]);
    expect(promptStreamingMock).toHaveBeenCalledWith(
      'Think carefully',
      expect.objectContaining({
        includeThoughts: true,
        thinking: { effort: 'medium' },
      }),
    );
    expect(response.choices[0].message.reasoning).toBe('Analyzing constraints...');
    expect(response.choices[0].message.content).toBe('Done.');
  });

  it('passes samplingMode: most-predictable when Experimental Gemma 4 is enabled and falls back if unsupported', async () => {
    const createMock = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('Unsupported samplingMode', 'NotSupportedError'))
      .mockResolvedValue({
        promptStreaming: () =>
          new ReadableStream<string>({
            start(controller) {
              controller.enqueue('Gemma 4 response');
              controller.close();
            },
          }),
        destroy: vi.fn(),
      });

    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: vi.fn().mockResolvedValue('available'),
      create: createMock,
    };

    const service = setupService();
    const settings = TestBed.inject(SettingsService);
    await settings.setExperimentalGemma4BuiltIn(true);

    await service.initialize('gemini-nano-prompt');

    expect(createMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ samplingMode: 'most-predictable' }),
    );
    expect(createMock).toHaveBeenNthCalledWith(
      2,
      expect.not.objectContaining({ samplingMode: 'most-predictable' }),
    );
    expect(service.status()).toBe('ready');
  });

  it('checks multimodal availability and formats image PromptApiInputPart', async () => {
    const promptStreamingMock = vi.fn().mockReturnValue(
      new ReadableStream<string>({
        start(controller) {
          controller.enqueue('Image described.');
          controller.close();
        },
      }),
    );
    const availabilityMock = vi.fn().mockResolvedValue('available');
    const createMock = vi.fn().mockResolvedValue({
      promptStreaming: promptStreamingMock,
      destroy: vi.fn(),
    });

    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: availabilityMock,
      create: createMock,
    };

    const service = setupService();
    await service.initialize('gemini-nano-prompt');

    const response = await service.chat.completionStream({
      model: 'gemini-nano-prompt',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'What is in this image?' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
          ],
        },
      ],
    });

    expect(availabilityMock).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedInputs: expect.arrayContaining([
          { type: 'text', languages: ['en'] },
          { type: 'image' },
        ]),
      }),
    );
    expect(createMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedInputs: expect.arrayContaining([{ type: 'image' }]),
      }),
    );
    const promptArg = promptStreamingMock.mock.calls[0][0];
    expect(Array.isArray(promptArg)).toBe(true);
    expect(promptArg[0].content).toEqual(
      expect.arrayContaining([
        { type: 'text', value: 'What is in this image?' },
        expect.objectContaining({ type: 'image' }),
      ]),
    );
    expect(response.choices[0].message.content).toBe('Image described.');
  });

  it('reports a clear error when multimodal availability is unavailable', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const availabilityMock = vi
      .fn()
      .mockResolvedValueOnce('available')
      .mockResolvedValueOnce('unavailable');
    const createMock = vi.fn().mockResolvedValue({
      promptStreaming: vi.fn(),
      destroy: vi.fn(),
    });

    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: availabilityMock,
      create: createMock,
    };

    const service = setupService();
    await service.initialize('gemini-nano-prompt');

    await expect(
      service.chat.completionStream({
        model: 'gemini-nano-prompt',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Analyze image' },
              { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
            ],
          },
        ],
      }),
    ).rejects.toThrow(/image/i);
    errorSpy.mockRestore();
  });

  it('releases baseSession for multimodal audio and retries once with a standard session on InvalidStateError', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const baseDestroyMock = vi.fn();
    const destroyedError = new DOMException(
      'The model execution session has been destroyed.',
      'InvalidStateError',
    );
    async function* retryStream() {
      yield { type: 'text' as const, value: 'Audio transcribed cleanly.' };
    }

    const createMock = vi
      .fn()
      // 1. initialize() baseSession
      .mockResolvedValueOnce({
        prompt: vi.fn(),
        destroy: baseDestroyMock,
      })
      // 2. First multimodal attempt (with thinking options) -> throws InvalidStateError during promptStreaming
      .mockResolvedValueOnce({
        promptStreaming: vi.fn().mockImplementation(() => {
          throw destroyedError;
        }),
        destroy: vi.fn(),
      })
      // 3. Fallback baseSession in createFallbackBaseSession()
      .mockResolvedValueOnce({
        prompt: vi.fn(),
        destroy: vi.fn(),
      })
      // 4. Retry standard multimodal session
      .mockResolvedValueOnce({
        promptStreaming: vi.fn().mockReturnValue(retryStream()),
        destroy: vi.fn(),
      });

    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: vi.fn().mockResolvedValue('available'),
      create: createMock,
    };

    const service = setupService();
    await service.initialize('gemini-nano-prompt');

    const response = await service.chat.completionStream({
      model: 'gemini-nano-prompt',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Transcribe this wav file' },
            { type: 'input_audio', input_audio: { data: 'UklGRg==', format: 'wav' } },
          ],
        },
      ],
      reasoning: { enabled: true },
    });

    expect(baseDestroyMock).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalled();
    expect(response.choices[0].message.content).toBe('Audio transcribed cleanly.');
    // Retry session must not pass experimental thinking options
    const retryCreateOptions = createMock.mock.calls[3][0];
    expect(retryCreateOptions.thinking).toBeUndefined();
    expect(retryCreateOptions.expectedInputs).toEqual([
      { type: 'text', languages: ['en'] },
      { type: 'audio' },
    ]);
  });

  it('maps InvalidStateError to an actionable user message when retry also fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const destroyedError = new DOMException(
      'The model execution session has been destroyed.',
      'InvalidStateError',
    );
    const createMock = vi
      .fn()
      .mockResolvedValueOnce({ prompt: vi.fn(), destroy: vi.fn() })
      .mockResolvedValueOnce({
        promptStreaming: vi.fn().mockImplementation(() => {
          throw destroyedError;
        }),
        destroy: vi.fn(),
      })
      .mockResolvedValueOnce({ prompt: vi.fn(), destroy: vi.fn() })
      .mockResolvedValueOnce({
        promptStreaming: vi.fn().mockImplementation(() => {
          throw destroyedError;
        }),
        destroy: vi.fn(),
      });

    (globalThis as Record<string, unknown>)['LanguageModel'] = {
      availability: vi.fn().mockResolvedValue('available'),
      create: createMock,
    };

    const service = setupService();
    const emitted: EngineErrorEvent[] = [];
    const sub = service.errors$.subscribe((err) => emitted.push(err));

    await service.initialize('gemini-nano-prompt');
    await expect(
      service.chat.completionStream({
        model: 'gemini-nano-prompt',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Transcribe this wav file' },
              { type: 'input_audio', input_audio: { data: 'UklGRg==', format: 'wav' } },
            ],
          },
        ],
      }),
    ).rejects.toThrow();

    expect(emitted.length).toBe(1);
    expect(emitted[0].userMessage).toContain('destroyed or reset');
    sub.unsubscribe();
  });
});
