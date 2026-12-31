import { describe, expect, it } from 'vitest';
import {
  createClipTokenizer,
  type ClipTokenizerConfigJson,
  type ClipTokenizerJson,
} from './clip-tokenizer.utils';

function buildFixtureTokenizer(): {
  json: ClipTokenizerJson;
  config: ClipTokenizerConfigJson;
} {
  return {
    json: {
      model: {
        vocab: {
          '<|startoftext|>': 49406,
          '<|endoftext|>': 49407,
          'c': 1,
          'a': 2,
          't': 3,
          't</w>': 4,
          'ca': 5,
          'cat</w>': 6,
          'd': 7,
          'o': 8,
          'g</w>': 9,
          'do': 10,
          'dog</w>': 11,
          's</w>': 12,
          'cats</w>': 13,
          'cat': 14,
          'é': 15,
          'Ã': 16,
          '©</w>': 17,
          'Ã©</w>': 20,
          'caf': 18,
          'cafÃ©</w>': 19,
        },
        merges: [
          'c a',
          'ca t</w>',
          'd o',
          'do g</w>',
          'ca t',
          'cat s</w>',
          'Ã ©</w>',
        ],
      },
      added_tokens: [
        { id: 49406, content: '<|startoftext|>', special: true },
        { id: 49407, content: '<|endoftext|>', special: true },
      ],
    },
    config: {
      bos_token: '<|startoftext|>',
      eos_token: '<|endoftext|>',
      pad_token: '<|endoftext|>',
      model_max_length: 77,
    },
  };
}

describe('createClipTokenizer', () => {
  it('wraps empty input with BOS, EOS, and PAD tokens to maxLength', () => {
    const { json, config } = buildFixtureTokenizer();
    const tokenizer = createClipTokenizer(json, config);
    const ids = tokenizer.encode('   ');

    expect(ids).toBeInstanceOf(Int32Array);
    expect(ids.length).toBe(77);
    expect(ids[0]).toBe(49406);
    expect(ids[1]).toBe(49407);
    expect(ids[2]).toBe(49407);
    expect(ids[76]).toBe(49407);
  });

  it('lowercases, normalizes whitespace, and applies BPE merges', () => {
    const { json, config } = buildFixtureTokenizer();
    const tokenizer = createClipTokenizer(json, config);
    const ids = tokenizer.encode('  CAT   dog  ');

    expect(ids[0]).toBe(49406);
    expect(ids[1]).toBe(6); // cat</w>
    expect(ids[2]).toBe(11); // dog</w>
    expect(ids[3]).toBe(49407); // eos
    expect(ids[4]).toBe(49407); // pad
  });

  it('supports tuple-format merges in tokenizer.json', () => {
    const tokenizer = createClipTokenizer(
      {
        model: {
          vocab: {
            '<|startoftext|>': 100,
            '<|endoftext|>': 101,
            'h': 1,
            'i</w>': 2,
            'hi</w>': 3,
          },
          merges: [['h', 'i</w>']],
        },
      },
      undefined,
      8,
    );

    const ids = tokenizer.encode('Hi');
    expect(Array.from(ids)).toEqual([100, 3, 101, 101, 101, 101, 101, 101]);
  });

  it('truncates prompts exceeding maxPromptTokens - 2 and preserves EOS', () => {
    const { json, config } = buildFixtureTokenizer();
    const tokenizer = createClipTokenizer(json, config, 6);
    const ids = tokenizer.encode('cat dog cat dog cat dog');

    expect(ids.length).toBe(6);
    expect(Array.from(ids)).toEqual([49406, 6, 11, 6, 11, 49407]);
  });

  it('maps UTF-8 multi-byte characters through the byte-to-Unicode table', () => {
    const { json, config } = buildFixtureTokenizer();
    const tokenizer = createClipTokenizer(json, config, 8);
    // 'é' UTF-8 bytes are [0xc3, 0xa9] -> 'Ã©'
    const ids = tokenizer.encode('é');

    expect(ids[0]).toBe(49406);
    expect(ids[1]).toBe(20); // merged 'Ã©</w>' from byte-level UTF-8 encoding
    expect(ids[2]).toBe(49407);
  });

  it('falls back to unkTokenId when sub-token is absent from vocab', () => {
    const { json, config } = buildFixtureTokenizer();
    const tokenizer = createClipTokenizer(json, config, 6);
    const ids = tokenizer.encode('z');

    expect(ids[0]).toBe(49406);
    expect(ids[1]).toBe(tokenizer.unkTokenId);
    expect(ids[2]).toBe(49407);
  });
});
