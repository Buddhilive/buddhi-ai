const LEADING_FILLER_PATTERNS: readonly RegExp[] = [
  /^\s*(?:certainly|sure|of course|absolutely|definitely|happy to help)[!.,:—–-]*\s+/i,
  /^\s*(?:here(?:'s| is) (?:a |an |the )?(?:breakdown|summary|overview|answer|explanation)[^:\n]*:)\s*/i,
  /^\s*(?:in today's fast-paced world|it(?:'s| is) important to note(?: that)?)[,:\s]+/i,
];

const FENCE_OR_INLINE_CODE_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g;

/**
 * Normalizes double-em-dash artifacts outside Markdown code spans/blocks.
 */
function normalizeProseArtifacts(prose: string): string {
  return prose.replace(/——+/g, '—').replace(/\s*--\s*/g, ' — ');
}

function stripLeadingFiller(text: string): string {
  let result = text;
  // Run up to two passes in case a greeting is followed by a stock opener ("Sure! Here's a breakdown:").
  for (let i = 0; i < 2; i++) {
    let matched = false;
    for (const pattern of LEADING_FILLER_PATTERNS) {
      const next = result.replace(pattern, '');
      if (next !== result) {
        result = next;
        matched = true;
      }
    }
    if (!matched) break;
  }
  return result;
}

/**
 * Non-destructive sanitizer that removes accidental leading AI filler phrases and
 * normalizes double-em-dash artifacts without altering Markdown code blocks.
 */
export function sanitizeAssistantOutput(text: string): string {
  if (!text) return text;

  const stripped = stripLeadingFiller(text);
  const parts = stripped.split(FENCE_OR_INLINE_CODE_RE);

  return parts
    .map((part, index) => (index % 2 === 1 ? part : normalizeProseArtifacts(part)))
    .join('');
}

export interface StreamSanitizer {
  push(delta: string): string;
  flush(): string;
}

/**
 * Streaming-safe sanitizer that buffers only the opening prefix until leading
 * filler patterns can be evaluated, then passes chunks through while preserving code blocks.
 */
export function createStreamSanitizer(prefixBufferLimit = 48): StreamSanitizer {
  let prefixBuffer = '';
  let prefixResolved = false;
  let inFencedCode = false;
  let trailingChar = '';

  const processProseSegment = (segment: string): string => {
    if (!segment) return '';
    // Keep code fence detection simple and resilient across chunk boundaries.
    const parts = segment.split(/(```|~~~)/g);
    let out = '';
    for (const part of parts) {
      if (part === '```' || part === '~~~') {
        inFencedCode = !inFencedCode;
        out += part;
      } else if (inFencedCode) {
        out += part;
      } else {
        out += part.replace(/——+/g, '—');
      }
    }
    return out;
  };

  return {
    push(delta: string): string {
      if (!delta) return '';

      if (!prefixResolved) {
        prefixBuffer += delta;
        if (prefixBuffer.length < prefixBufferLimit && !prefixBuffer.includes('\n')) {
          return '';
        }
        prefixResolved = true;
        const cleaned = stripLeadingFiller(prefixBuffer);
        prefixBuffer = '';
        const processed = processProseSegment(cleaned);
        trailingChar = processed.slice(-1);
        return processed;
      }

      // Guard against a "——" split across two consecutive chunks.
      let combined = delta;
      if (!inFencedCode && trailingChar === '—' && combined.startsWith('—')) {
        combined = combined.slice(1);
      }
      const processed = processProseSegment(combined);
      if (processed) {
        trailingChar = processed.slice(-1);
      }
      return processed;
    },

    flush(): string {
      if (!prefixResolved && prefixBuffer) {
        prefixResolved = true;
        const cleaned = stripLeadingFiller(prefixBuffer);
        prefixBuffer = '';
        return processProseSegment(cleaned);
      }
      return '';
    },
  };
}
