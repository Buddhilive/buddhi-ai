import { describe, expect, it } from 'vitest';
import {
  buildBuiltInAiCreateOptions,
  buildLiteRtAdapterConfig,
  DEFAULT_AGENT_PERSONA,
  DEFAULT_ENGINE_OVERRIDES,
  DEFAULT_HUMANIZER_CONFIG,
  getDefaultThinkingForModel,
  trimConversationHistory,
} from '../index';

describe('Engine Persona Adapters', () => {
  it('maps Common Core into Chrome Prompt API LanguageModelCreateOptions', () => {
    const options = buildBuiltInAiCreateOptions({
      persona: DEFAULT_AGENT_PERSONA,
      humanizer: DEFAULT_HUMANIZER_CONFIG,
      overrides: DEFAULT_ENGINE_OVERRIDES.builtInAi,
    });

    expect(options.samplingMode).toBe('most-predictable');
    expect(options.initialPrompts[0].role).toBe('system');
    expect(options.initialPrompts[0].content).toContain('Buddhi');
    // 1 system + 2 user/assistant few-shot pairs = 5
    expect(options.initialPrompts).toHaveLength(5);
  });

  it('applies Gemma 4 E2B profile (tighter sampling, 1 few-shot pair, 6-turn history)', () => {
    const config = buildLiteRtAdapterConfig({
      modelId: 'litert-gemma-4-e2b-it',
      persona: DEFAULT_AGENT_PERSONA,
      humanizer: DEFAULT_HUMANIZER_CONFIG,
      overrides: DEFAULT_ENGINE_OVERRIDES,
    });

    expect(config.variant).toBe('gemma-4-e2b');
    expect(config.samplerParams).toEqual({ temperature: 0.8, k: 40, p: 0.9 });
    expect(config.fewShotTurns).toHaveLength(2); // 1 user/assistant pair
    expect(config.maxHistoryMessages).toBe(12); // 6 turns
    expect(config.systemInstruction).not.toContain('delve');
  });

  it('applies Gemma 4 E4B profile (richer sampling, 2 few-shot pairs, 10-turn history)', () => {
    const config = buildLiteRtAdapterConfig({
      modelId: 'litert-gemma-4-e4b-it',
      persona: DEFAULT_AGENT_PERSONA,
      humanizer: DEFAULT_HUMANIZER_CONFIG,
      overrides: DEFAULT_ENGINE_OVERRIDES,
    });

    expect(config.variant).toBe('gemma-4-e4b');
    expect(config.samplerParams).toEqual({ temperature: 0.88, k: 52, p: 0.93 });
    expect(config.fewShotTurns).toHaveLength(4); // 2 user/assistant pairs
    expect(config.maxHistoryMessages).toBe(20); // 10 turns
    expect(config.systemInstruction).toContain('delve');
  });

  it('trims rolling conversation history to maxTurns * 2 messages', () => {
    const history = Array.from({ length: 16 }, (_, i) => ({ id: i }));
    const trimmed = trimConversationHistory(history, 6);
    expect(trimmed).toHaveLength(12);
    expect(trimmed[0].id).toBe(4);
  });

  it('defaults LiteRT-LM thinking to enabled and resolves model-specific thinking defaults', () => {
    expect(DEFAULT_ENGINE_OVERRIDES.litertE2b.thinkingEnabled).toBe(true);
    expect(DEFAULT_ENGINE_OVERRIDES.litertE4b.thinkingEnabled).toBe(true);

    const customOverrides = {
      ...DEFAULT_ENGINE_OVERRIDES,
      litertE2b: { ...DEFAULT_ENGINE_OVERRIDES.litertE2b, thinkingEnabled: false },
    };

    expect(getDefaultThinkingForModel('litert-gemma-4-e2b-it', customOverrides)).toBe(false);
    expect(getDefaultThinkingForModel('litert-gemma-4-e4b-it', customOverrides)).toBe(true);
    expect(getDefaultThinkingForModel('gemini-nano-prompt', customOverrides)).toBe(true);
  });
});
