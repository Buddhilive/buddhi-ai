import type { SamplerParameters } from '@litert-lm/core';
import { composeSystemPrompt, HUMANIZER_FEW_SHOT_EXAMPLES } from '../persona-prompt';
import type {
  AgentPersona,
  EngineOverridesConfig,
  HumanizerConfig,
  LiteRtVariantOverrides,
} from '../persona.types';

export type LiteRtModelVariant = 'gemma-4-e2b' | 'gemma-4-e4b';

export interface LiteRtVariantProfile {
  readonly variant: LiteRtModelVariant;
  readonly compactSystemPrompt: boolean;
  readonly maxFewShotPairs: number;
  readonly maxHistoryTurns: number;
  readonly sampling: LiteRtVariantOverrides;
}

export interface LiteRtPrefaceTurn {
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

export interface LiteRtAdapterResult {
  readonly variant: LiteRtModelVariant;
  readonly systemInstruction: string;
  readonly fewShotTurns: readonly LiteRtPrefaceTurn[];
  readonly maxHistoryMessages: number;
  readonly samplerParams: SamplerParameters;
  readonly enableThinking: boolean;
}

/**
 * Resolves a catalog model ID into a Gemma 4 variant identifier.
 */
export function resolveLiteRtModelVariant(modelId: string): LiteRtModelVariant {
  const normalized = modelId.toLowerCase();
  if (normalized.includes('e2b')) {
    return 'gemma-4-e2b';
  }
  return 'gemma-4-e4b';
}

/**
 * Returns the default thinking/reasoning state for a model based on Customizations overrides.
 */
export function getDefaultThinkingForModel(
  modelId: string,
  overrides: EngineOverridesConfig,
): boolean {
  const normalized = modelId.toLowerCase();
  if (normalized.includes('e2b')) {
    return overrides.litertE2b.thinkingEnabled;
  }
  if (normalized.includes('e4b')) {
    return overrides.litertE4b.thinkingEnabled;
  }
  return true;
}

/**
 * Returns variant-specific tuning defaults merged with user overrides.
 */
export function getLiteRtVariantProfile(
  modelId: string,
  overrides: EngineOverridesConfig,
): LiteRtVariantProfile {
  const variant = resolveLiteRtModelVariant(modelId);
  if (variant === 'gemma-4-e2b') {
    return {
      variant,
      compactSystemPrompt: true,
      maxFewShotPairs: 1,
      maxHistoryTurns: 6,
      sampling: overrides.litertE2b,
    };
  }
  return {
    variant,
    compactSystemPrompt: false,
    maxFewShotPairs: HUMANIZER_FEW_SHOT_EXAMPLES.length,
    maxHistoryTurns: 10,
    sampling: overrides.litertE4b,
  };
}

/**
 * Trims rolling conversation history to a maximum number of user/assistant turns.
 */
export function trimConversationHistory<T>(
  messages: readonly T[],
  maxTurns: number,
): readonly T[] {
  const maxMessages = Math.max(0, maxTurns * 2);
  if (maxMessages === 0 || messages.length <= maxMessages) {
    return messages;
  }
  return messages.slice(messages.length - maxMessages);
}

/**
 * Maps Common Core persona + humanizer settings into `@litert-lm/core` options
 * with Gemma 4 E2B vs E4B variant-aware tuning.
 */
export function buildLiteRtAdapterConfig(input: {
  readonly modelId: string;
  readonly persona: AgentPersona;
  readonly humanizer: HumanizerConfig;
  readonly overrides: EngineOverridesConfig;
  readonly extraSystemPrompts?: readonly string[];
  readonly requestThinkingEnabled?: boolean;
  readonly requestTemperature?: number;
  readonly requestTopP?: number;
}): LiteRtAdapterResult {
  const profile = getLiteRtVariantProfile(input.modelId, input.overrides);
  const baseSystem = composeSystemPrompt(input.persona, input.humanizer, {
    compact: profile.compactSystemPrompt,
  });

  const extra = (input.extraSystemPrompts ?? [])
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const systemInstruction =
    extra.length > 0 ? `${baseSystem}\n\n${extra.join('\n\n')}` : baseSystem;

  const fewShotTurns: LiteRtPrefaceTurn[] = [];
  if (input.humanizer.enabled && input.humanizer.level !== 'off') {
    const pairs = HUMANIZER_FEW_SHOT_EXAMPLES.slice(0, profile.maxFewShotPairs);
    for (const pair of pairs) {
      fewShotTurns.push({ role: 'user', text: pair.user });
      fewShotTurns.push({ role: 'assistant', text: pair.assistant });
    }
  }

  return {
    variant: profile.variant,
    systemInstruction,
    fewShotTurns,
    maxHistoryMessages: profile.maxHistoryTurns * 2,
    samplerParams: {
      temperature: input.requestTemperature ?? profile.sampling.temperature,
      k: profile.sampling.topK,
      p: input.requestTopP ?? profile.sampling.topP,
    },
    enableThinking: input.requestThinkingEnabled ?? profile.sampling.thinkingEnabled,
  };
}
