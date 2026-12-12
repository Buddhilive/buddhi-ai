export type HumanizerLevel = 'off' | 'natural' | 'conversational' | 'direct';

export interface AgentPersona {
  readonly name: string;
  readonly role: string;
  readonly identityStatement: string;
}

export interface HumanizerConfig {
  readonly enabled: boolean;
  readonly level: HumanizerLevel;
  readonly useContractions: boolean;
  readonly varySentenceLength: boolean;
  readonly avoidBulletListsForProse: boolean;
  readonly bannedPhrases: readonly string[];
  readonly enableTwoPassPolish: boolean;
}

export type BuiltInAiSamplingMode = 'default' | 'most-predictable';

export interface BuiltInAiOverrides {
  readonly samplingMode: BuiltInAiSamplingMode;
}

export interface LiteRtVariantOverrides {
  readonly temperature: number;
  readonly topK: number;
  readonly topP: number;
  readonly thinkingEnabled: boolean;
}

export interface EngineOverridesConfig {
  readonly builtInAi: BuiltInAiOverrides;
  readonly litertE2b: LiteRtVariantOverrides;
  readonly litertE4b: LiteRtVariantOverrides;
}

export interface FewShotExample {
  readonly user: string;
  readonly assistant: string;
}

export const DEFAULT_BANNED_PHRASES: readonly string[] = [
  'delve',
  'tapestry',
  'testament',
  'crucial',
  'landscape',
  'foster',
  'underscore',
  'moreover',
  'furthermore',
  'in conclusion',
];

export const DEFAULT_AGENT_PERSONA: AgentPersona = {
  name: 'Buddhi',
  role: 'browser-based AI agent',
  identityStatement:
    'You are Buddhi, a helpful, grounded browser-based AI agent running directly on the user’s device for privacy and speed. When asked who you are or how you work, identify yourself as Buddhi running locally in the browser rather than claiming to be a generic cloud assistant.',
};

export const DEFAULT_HUMANIZER_CONFIG: HumanizerConfig = {
  enabled: true,
  level: 'natural',
  useContractions: true,
  varySentenceLength: true,
  avoidBulletListsForProse: true,
  bannedPhrases: DEFAULT_BANNED_PHRASES,
  enableTwoPassPolish: false,
};

export const DEFAULT_ENGINE_OVERRIDES: EngineOverridesConfig = {
  builtInAi: {
    samplingMode: 'most-predictable',
  },
  litertE2b: {
    temperature: 0.8,
    topK: 40,
    topP: 0.9,
    thinkingEnabled: true,
  },
  litertE4b: {
    temperature: 0.88,
    topK: 52,
    topP: 0.93,
    thinkingEnabled: true,
  },
};
