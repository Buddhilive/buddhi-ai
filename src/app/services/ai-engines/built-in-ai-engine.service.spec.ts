import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import type { EngineErrorEvent } from './ai-engine.types';
import { BuiltInAiEngineService } from './built-in-ai-engine.service';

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
});
