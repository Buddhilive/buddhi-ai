import { describe, expect, it } from 'vitest';
import {
  buildTwoPassPolishPrompt,
  composeSystemPrompt,
  DEFAULT_AGENT_PERSONA,
  DEFAULT_HUMANIZER_CONFIG,
  HUMANIZER_FEW_SHOT_EXAMPLES,
} from './index';

describe('persona-prompt', () => {
  it('defaults to Buddhi browser-based AI agent identity', () => {
    const prompt = composeSystemPrompt();
    expect(prompt).toContain('Buddhi');
    expect(prompt).toContain('browser-based AI agent');
    expect(prompt).toContain('delve');
    expect(prompt).toContain('Certainly!');
  });

  it('omits humanizer rules when level is off or disabled', () => {
    const offPrompt = composeSystemPrompt(DEFAULT_AGENT_PERSONA, {
      ...DEFAULT_HUMANIZER_CONFIG,
      level: 'off',
    });
    expect(offPrompt).toContain('Buddhi');
    expect(offPrompt).not.toContain('Writing Style:');

    const disabledPrompt = composeSystemPrompt(DEFAULT_AGENT_PERSONA, {
      ...DEFAULT_HUMANIZER_CONFIG,
      enabled: false,
    });
    expect(disabledPrompt).not.toContain('Writing Style:');
  });

  it('omits lexical ban list in compact mode for small-context models', () => {
    const compact = composeSystemPrompt(DEFAULT_AGENT_PERSONA, DEFAULT_HUMANIZER_CONFIG, {
      compact: true,
    });
    expect(compact).toContain('Writing Style:');
    expect(compact).not.toContain('delve');
  });

  it('provides 2 compact few-shot examples and builds two-pass polish prompt', () => {
    expect(HUMANIZER_FEW_SHOT_EXAMPLES).toHaveLength(2);
    const polish = buildTwoPassPolishPrompt('Certainly! Here is a breakdown: Hello.');
    expect(polish).toContain('Draft:\nCertainly! Here is a breakdown: Hello.');
    expect(polish).toContain('Buddhi');
  });
});
