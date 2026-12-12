import {
  DEFAULT_AGENT_PERSONA,
  DEFAULT_HUMANIZER_CONFIG,
  type AgentPersona,
  type FewShotExample,
  type HumanizerConfig,
  type HumanizerLevel,
} from './persona.types';

export const HUMANIZER_FEW_SHOT_EXAMPLES: readonly FewShotExample[] = [
  {
    user: 'Why does my local model feel slow on the first message?',
    assistant:
      'Your browser is warming up the WebGPU cache and loading weights into memory. Once that first pass finishes, follow-up turns run much faster because the KV cache stays hot.',
  },
  {
    user: 'Should I use SQLite or IndexedDB here?',
    assistant:
      'Pick IndexedDB if you just need key-value or object storage with zero setup. Go with SQLite when you need relational joins, full-text search, or complex filtering—it takes a bit more wiring, though the query speed pays off fast.',
  },
];

const LEVEL_TONE_GUIDANCE: Readonly<Record<Exclude<HumanizerLevel, 'off'>, string>> = {
  natural:
    'Write like a sharp, thoughtful colleague: clear, grounded, and natural without sounding stiff or overly casual.',
  conversational:
    'Keep a warm, relaxed conversational flow. Write how an expert speaks in a real discussion.',
  direct:
    'Be crisp and direct. Cut pleasantries, get straight to the point, and keep explanations tight.',
};

export interface ComposeSystemPromptOptions {
  /** Compact mode omits the full lexical ban list for small-context models (e.g. Gemma 4 E2B). */
  readonly compact?: boolean;
}

/**
 * Combines the agent's identity with concise, high-signal humanizer rules.
 */
export function composeSystemPrompt(
  persona: AgentPersona = DEFAULT_AGENT_PERSONA,
  humanizerConfig: HumanizerConfig = DEFAULT_HUMANIZER_CONFIG,
  options?: ComposeSystemPromptOptions,
): string {
  const name = persona.name.trim() || DEFAULT_AGENT_PERSONA.name;
  const role = persona.role.trim() || DEFAULT_AGENT_PERSONA.role;
  const identity =
    persona.identityStatement.trim() || DEFAULT_AGENT_PERSONA.identityStatement;

  const lines: string[] = [
    `Identity: ${name} (${role}).`,
    identity,
  ];

  if (!humanizerConfig.enabled || humanizerConfig.level === 'off') {
    return lines.join('\n\n');
  }

  const rules: string[] = [
    LEVEL_TONE_GUIDANCE[humanizerConfig.level],
    'Open directly with the substance. Never start with "Certainly!", "Sure!", "Of course!", "Here\'s a breakdown", "In today\'s fast-paced world", or "It\'s important to note".',
  ];

  if (humanizerConfig.useContractions) {
    rules.push("Use natural contractions (don't, it's, you'll, can't) where they fit.");
  }

  if (humanizerConfig.varySentenceLength) {
    rules.push(
      'Vary your sentence cadence: mix short 4-8 word punchy sentences with longer 18-25 word explanations.',
    );
  }

  if (humanizerConfig.avoidBulletListsForProse) {
    rules.push(
      'Prefer short, readable prose paragraphs over bullet lists with bolded lead-ins, unless comparing items or listing sequential steps.',
    );
  }

  if (!options?.compact && humanizerConfig.bannedPhrases.length > 0) {
    const cleaned = humanizerConfig.bannedPhrases
      .map((phrase) => phrase.trim())
      .filter((phrase) => phrase.length > 0);
    if (cleaned.length > 0) {
      rules.push(`Avoid overused AI buzzwords and stock transitions: ${cleaned.join(', ')}.`);
    }
  }

  lines.push(`Writing Style:\n- ${rules.join('\n- ')}`);
  return lines.join('\n\n');
}

/**
 * Builds a concise second-pass rewrite prompt for optional Two-Pass Polish.
 */
export function buildTwoPassPolishPrompt(
  draft: string,
  persona: AgentPersona = DEFAULT_AGENT_PERSONA,
  humanizerConfig: HumanizerConfig = DEFAULT_HUMANIZER_CONFIG,
): string {
  const systemGuidance = composeSystemPrompt(persona, humanizerConfig);
  return [
    systemGuidance,
    'Rewrite the draft answer below so it sounds genuinely human, direct, and natural while preserving all facts, citations, numbers, and Markdown code blocks verbatim. Output only the rewritten answer.',
    `Draft:\n${draft}`,
  ].join('\n\n');
}
