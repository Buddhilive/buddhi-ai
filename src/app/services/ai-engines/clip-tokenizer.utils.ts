/**
 * Lightweight CLIP byte-level BPE tokenizer supporting Hugging Face `tokenizer.json`
 * and `tokenizer_config.json` formats used by SDXS / Stable Diffusion models.
 */

export interface ClipTokenizerJson {
  readonly model?: {
    readonly vocab?: Readonly<Record<string, number>>;
    readonly merges?: readonly (string | readonly [string, string])[];
  };
  readonly added_tokens?: readonly {
    readonly id: number;
    readonly content: string;
    readonly special?: boolean;
  }[];
  readonly normalizer?: {
    readonly lowercase?: boolean;
  };
}

export interface ClipTokenizerConfigJson {
  readonly bos_token?: string | { readonly content?: string };
  readonly eos_token?: string | { readonly content?: string };
  readonly pad_token?: string | { readonly content?: string };
  readonly unk_token?: string | { readonly content?: string };
  readonly model_max_length?: number;
}

export interface ClipTokenizer {
  readonly maxLength: number;
  readonly bosTokenId: number;
  readonly eosTokenId: number;
  readonly padTokenId: number;
  readonly unkTokenId: number;
  encode(text: string): Int32Array;
}

const DEFAULT_BOS_TOKEN = '<|startoftext|>';
const DEFAULT_EOS_TOKEN = '<|endoftext|>';
const DEFAULT_MAX_LENGTH = 77;

/**
 * Standard CLIP/GPT-2 regex for pre-tokenization (case-insensitive).
 * Splits contractions, letters, numbers, and punctuation runs.
 */
const CLIP_PRETOKENIZE_REGEX =
  /<\|startoftext\|>|<\|endoftext\|>|'s|'t|'re|'ve|'m|'ll|'d|[\p{L}]+|[\p{N}]|[^\s\p{L}\p{N}]+/giu;

/**
 * Builds the GPT-2 / CLIP invertible byte-to-Unicode lookup table.
 */
function buildBytesToUnicode(): Map<number, string> {
  const bs: number[] = [];
  for (let i = 33; i <= 126; i++) bs.push(i);
  for (let i = 161; i <= 172; i++) bs.push(i);
  for (let i = 174; i <= 255; i++) bs.push(i);

  const cs = [...bs];
  let n = 0;
  for (let b = 0; b < 256; b++) {
    if (!bs.includes(b)) {
      bs.push(b);
      cs.push(256 + n);
      n += 1;
    }
  }

  const map = new Map<number, string>();
  for (let i = 0; i < bs.length; i++) {
    map.set(bs[i], String.fromCharCode(cs[i]));
  }
  return map;
}

const BYTES_TO_UNICODE = buildBytesToUnicode();
const TEXT_ENCODER = new TextEncoder();

function resolveTokenString(
  token: string | { readonly content?: string } | undefined,
): string | undefined {
  if (typeof token === 'string') return token;
  if (token && typeof token.content === 'string') return token.content;
  return undefined;
}

function getBigrams(word: readonly string[]): Set<string> {
  const pairs = new Set<string>();
  for (let i = 0; i < word.length - 1; i++) {
    pairs.add(`${word[i]}\u0000${word[i + 1]}`);
  }
  return pairs;
}

function parseMergePair(entry: string | readonly [string, string]): [string, string] | null {
  if (Array.isArray(entry) && entry.length >= 2) {
    return [entry[0], entry[1]];
  }
  if (typeof entry === 'string') {
    const spaceIdx = entry.indexOf(' ');
    if (spaceIdx > 0 && spaceIdx < entry.length - 1) {
      return [entry.slice(0, spaceIdx), entry.slice(spaceIdx + 1)];
    }
  }
  return null;
}

export function createClipTokenizer(
  tokenizerJson: ClipTokenizerJson,
  tokenizerConfigJson?: ClipTokenizerConfigJson,
  maxLengthOverride?: number,
): ClipTokenizer {
  const vocab = new Map<string, number>();
  const rawVocab = tokenizerJson.model?.vocab ?? {};
  for (const [token, id] of Object.entries(rawVocab)) {
    vocab.set(token, id);
  }

  const addedTokens = tokenizerJson.added_tokens ?? [];
  for (const added of addedTokens) {
    vocab.set(added.content, added.id);
  }

  const bpeRanks = new Map<string, number>();
  const rawMerges = tokenizerJson.model?.merges ?? [];
  for (let i = 0; i < rawMerges.length; i++) {
    const pair = parseMergePair(rawMerges[i]);
    if (pair) {
      bpeRanks.set(`${pair[0]}\u0000${pair[1]}`, i);
    }
  }

  const bosStr = resolveTokenString(tokenizerConfigJson?.bos_token) ?? DEFAULT_BOS_TOKEN;
  const eosStr = resolveTokenString(tokenizerConfigJson?.eos_token) ?? DEFAULT_EOS_TOKEN;
  const padStr = resolveTokenString(tokenizerConfigJson?.pad_token) ?? eosStr;
  const unkStr = resolveTokenString(tokenizerConfigJson?.unk_token) ?? eosStr;

  const bosTokenId = vocab.get(bosStr) ?? 49406;
  const eosTokenId = vocab.get(eosStr) ?? 49407;
  const padTokenId = vocab.get(padStr) ?? eosTokenId;
  const unkTokenId = vocab.get(unkStr) ?? eosTokenId;

  const maxLength =
    maxLengthOverride && maxLengthOverride > 0
      ? maxLengthOverride
      : tokenizerConfigJson?.model_max_length && tokenizerConfigJson.model_max_length > 0
        ? Math.min(tokenizerConfigJson.model_max_length, DEFAULT_MAX_LENGTH)
        : DEFAULT_MAX_LENGTH;

  const bpeCache = new Map<string, readonly string[]>();

  function bpe(token: string): readonly string[] {
    const cached = bpeCache.get(token);
    if (cached) return cached;

    let word = Array.from(token);
    if (word.length <= 1) {
      bpeCache.set(token, word);
      return word;
    }

    // CLIP appends </w> to the last character of each pre-tokenized word.
    word[word.length - 1] = `${word[word.length - 1]}</w>`;

    while (word.length > 1) {
      const pairs = getBigrams(word);
      let bestPairKey: string | null = null;
      let bestRank = Number.POSITIVE_INFINITY;

      for (const pairKey of pairs) {
        const rank = bpeRanks.get(pairKey);
        if (rank !== undefined && rank < bestRank) {
          bestRank = rank;
          bestPairKey = pairKey;
        }
      }

      if (bestPairKey === null) break;

      const sep = bestPairKey.indexOf('\u0000');
      const first = bestPairKey.slice(0, sep);
      const second = bestPairKey.slice(sep + 1);

      const nextWord: string[] = [];
      let i = 0;
      while (i < word.length) {
        if (i < word.length - 1 && word[i] === first && word[i + 1] === second) {
          nextWord.push(first + second);
          i += 2;
        } else {
          nextWord.push(word[i]);
          i += 1;
        }
      }
      word = nextWord;
    }

    bpeCache.set(token, word);
    return word;
  }

  function encodeByteLevel(word: string): string {
    const bytes = TEXT_ENCODER.encode(word);
    let out = '';
    for (const byte of bytes) {
      out += BYTES_TO_UNICODE.get(byte) ?? '';
    }
    return out;
  }

  function encode(text: string): Int32Array {
    const result = new Int32Array(maxLength);
    result.fill(padTokenId);
    result[0] = bosTokenId;

    const normalized = text.replace(/\s+/g, ' ').trim().toLowerCase();
    const maxContentTokens = Math.max(0, maxLength - 2);
    const tokenIds: number[] = [];

    if (normalized.length > 0 && maxContentTokens > 0) {
      const matches = normalized.match(CLIP_PRETOKENIZE_REGEX) ?? [];
      for (const match of matches) {
        if (tokenIds.length >= maxContentTokens) break;

        if (match === DEFAULT_BOS_TOKEN) {
          tokenIds.push(bosTokenId);
          continue;
        }
        if (match === DEFAULT_EOS_TOKEN) {
          tokenIds.push(eosTokenId);
          continue;
        }

        const byteEncoded = encodeByteLevel(match);
        const subTokens = bpe(byteEncoded);
        for (const sub of subTokens) {
          if (tokenIds.length >= maxContentTokens) break;
          tokenIds.push(vocab.get(sub) ?? unkTokenId);
        }
      }
    }

    for (let i = 0; i < tokenIds.length; i++) {
      result[1 + i] = tokenIds[i];
    }
    result[1 + tokenIds.length] = eosTokenId;

    return result;
  }

  return {
    maxLength,
    bosTokenId,
    eosTokenId,
    padTokenId,
    unkTokenId,
    encode,
  };
}
