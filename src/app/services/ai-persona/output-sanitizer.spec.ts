import { describe, expect, it } from 'vitest';
import { createStreamSanitizer, sanitizeAssistantOutput } from './output-sanitizer';

describe('output-sanitizer', () => {
  it('strips leading AI filler phrases without altering body content', () => {
    expect(sanitizeAssistantOutput('Certainly! Here is a breakdown: Use IndexedDB.')).toBe(
      'Use IndexedDB.',
    );
    expect(sanitizeAssistantOutput('Sure, WebGPU caches weights locally.')).toBe(
      'WebGPU caches weights locally.',
    );
  });

  it('normalizes double-em-dash artifacts in prose while preserving Markdown code blocks', () => {
    const input = [
      'Sure! Local inference——it runs fast.',
      '',
      '```ts',
      'const sep = "——"; // keep——intact',
      '```',
      '',
      'Inline `a——b` stays intact too.',
    ].join('\n');

    const output = sanitizeAssistantOutput(input);
    expect(output).toContain('Local inference—it runs fast.');
    expect(output).toContain('const sep = "——"; // keep——intact');
    expect(output).toContain('Inline `a——b` stays intact too.');
  });

  it('streams chunks safely across filler boundaries and code fences', () => {
    const sanitizer = createStreamSanitizer(24);
    let out = '';
    out += sanitizer.push('Sure! ');
    out += sanitizer.push('Local inference ');
    out += sanitizer.push('runs fast——very fast.\n');
    out += sanitizer.push('```ts\nconst x = "——";\n```');
    out += sanitizer.flush();

    expect(out).toBe('Local inference runs fast—very fast.\n```ts\nconst x = "——";\n```');
  });
});
