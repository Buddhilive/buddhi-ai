import { composeSystemPrompt, HUMANIZER_FEW_SHOT_EXAMPLES } from '../persona-prompt';
import type {
  AgentPersona,
  BuiltInAiOverrides,
  HumanizerConfig,
} from '../persona.types';

export interface BuiltInAiPromptMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export interface BuiltInAiAdapterInput {
  readonly persona: AgentPersona;
  readonly humanizer: HumanizerConfig;
  readonly overrides: BuiltInAiOverrides;
  readonly extraSystemPrompts?: readonly string[];
  readonly expectedInputs?: readonly { type: string; languages?: readonly string[] }[];
  readonly expectedOutputs?: readonly { type: 'text' | 'thought'; languages?: readonly string[] }[];
  readonly temperature?: number;
  readonly topK?: number;
  readonly signal?: AbortSignal;
}

export interface BuiltInAiLanguageModelOptions {
  readonly expectedInputs: readonly { type: string; languages?: readonly string[] }[];
  readonly expectedOutputs: readonly { type: 'text' | 'thought'; languages?: readonly string[] }[];
  readonly initialPrompts: readonly BuiltInAiPromptMessage[];
  readonly samplingMode: 'default' | 'most-predictable';
  readonly temperature?: number;
  readonly topK?: number;
  readonly signal?: AbortSignal;
}

/**
 * Maps common persona & humanizer settings into Chrome Prompt API `LanguageModelCreateOptions`.
 */
export function buildBuiltInAiCreateOptions(
  input: BuiltInAiAdapterInput,
): BuiltInAiLanguageModelOptions {
  const systemText = composeSystemPrompt(input.persona, input.humanizer);
  const extraSystems = (input.extraSystemPrompts ?? [])
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const combinedSystem =
    extraSystems.length > 0 ? `${systemText}\n\n${extraSystems.join('\n\n')}` : systemText;

  const initialPrompts: BuiltInAiPromptMessage[] = [
    { role: 'system', content: combinedSystem },
  ];

  if (input.humanizer.enabled && input.humanizer.level !== 'off') {
    for (const pair of HUMANIZER_FEW_SHOT_EXAMPLES) {
      initialPrompts.push({ role: 'user', content: pair.user });
      initialPrompts.push({ role: 'assistant', content: pair.assistant });
    }
  }

  return {
    expectedInputs: input.expectedInputs ?? [{ type: 'text', languages: ['en'] }],
    expectedOutputs: input.expectedOutputs ?? [{ type: 'text', languages: ['en'] }],
    initialPrompts,
    samplingMode: input.overrides.samplingMode,
    ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
    ...(input.topK !== undefined ? { topK: input.topK } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
  };
}
