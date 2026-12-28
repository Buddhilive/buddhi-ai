import type { OpenAiChatMessage } from '../ai-engines/ai-engine.types';
import { formatOpenAlexAuthorsSummary } from '../search/openalex-search.service';
import type { RetrievedContext } from '../rag/knowledge-base.types';
import type { ResearchPaperCandidate } from './research.models';

export interface ExtractedKeywordsResult {
  readonly queries: readonly string[];
}

export interface RerankScoreItem {
  readonly index: number;
  readonly score: number;
  readonly rationale: string;
}

export const KEYWORD_EXTRACTION_SCHEMA: Readonly<Record<string, unknown>> = {
  type: 'object',
  properties: {
    queries: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: ['queries'],
};

export const RERANK_SCHEMA: Readonly<Record<string, unknown>> = {
  type: 'object',
  properties: {
    rankings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'number' },
          score: { type: 'number' },
          rationale: { type: 'string' },
        },
        required: ['index', 'score', 'rationale'],
      },
    },
  },
  required: ['rankings'],
};

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return (fenced ? fenced[1] : trimmed).trim();
}

function tryParseJson(raw: string): unknown {
  const cleaned = stripCodeFences(raw);
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function buildKeywordExtractionMessages(
  userQuery: string,
  extraKeywords: readonly string[] = [],
): readonly OpenAiChatMessage[] {
  const extraBlock =
    extraKeywords.length > 0
      ? `\nUser-supplied keywords to incorporate: ${extraKeywords.join(', ')}`
      : '';

  return [
    {
      role: 'system',
      content:
        'You are an academic literature search assistant following the LitLLM retrieval stage. ' +
        'Extract 3 to 5 concise, high-precision academic search queries (2 to 6 words each) suitable for OpenAlex from the user research abstract or topic. ' +
        'Return ONLY valid JSON of the form {"queries": ["query 1", "query 2", ...]}.',
    },
    {
      role: 'user',
      content: `Research topic or abstract:\n${userQuery.trim()}${extraBlock}`,
    },
  ];
}

export function parseExtractedKeywords(
  rawResponse: string,
  fallbackQuery: string,
  extraKeywords: readonly string[] = [],
): readonly string[] {
  const parsed = tryParseJson(rawResponse) as { queries?: unknown } | null;
  const extracted: string[] = [];

  if (parsed && Array.isArray(parsed.queries)) {
    for (const item of parsed.queries) {
      if (typeof item === 'string') {
        const clean = item.replace(/\s+/g, ' ').trim();
        if (clean.length >= 2) extracted.push(clean);
      }
    }
  } else {
    // Fallback: extract quoted or bulleted lines if model ignored JSON format
    const lines = stripCodeFences(rawResponse)
      .split(/\r?\n/)
      .map((line) => line.replace(/^[-*\d.)\s"]+/, '').replace(/["\s,]+$/, '').trim())
      .filter((line) => line.length >= 3 && line.length <= 80 && !line.startsWith('{'));
    extracted.push(...lines.slice(0, 5));
  }

  for (const kw of extraKeywords) {
    const clean = kw.trim();
    if (clean.length >= 2) extracted.push(clean);
  }

  const deduped = Array.from(new Set(extracted.map((q) => q.trim()))).slice(0, 5);
  if (deduped.length > 0) {
    return deduped;
  }

  const compactFallback = fallbackQuery.replace(/\s+/g, ' ').trim().slice(0, 120);
  return compactFallback ? [compactFallback] : [];
}

function truncateText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

export function buildRerankMessages(
  userQuery: string,
  candidates: readonly ResearchPaperCandidate[],
  maxAbstractChars: number,
): readonly OpenAiChatMessage[] {
  const listText = candidates
    .map((c, idx) => {
      const authors = formatOpenAlexAuthorsSummary(c.work.authors);
      const year = c.work.year ?? 'n.d.';
      const venue = c.work.venue ? ` | ${c.work.venue}` : '';
      const abstract = c.work.abstract
        ? truncateText(c.work.abstract, maxAbstractChars)
        : '(No abstract available)';
      return `[${idx + 1}] ${c.work.title} (${authors}, ${year}${venue}; cited: ${c.work.citedByCount})\nAbstract: ${abstract}`;
    })
    .join('\n\n');

  return [
    {
      role: 'system',
      content:
        'You are an expert academic paper re-ranker following the LitLLM attribution-based re-ranking stage. ' +
        'Score each candidate paper from 1 (irrelevant) to 10 (essential) based on direct relevance to the user research topic/abstract, ' +
        'and provide a concise 1-sentence rationale for each paper. ' +
        'Return ONLY valid JSON: {"rankings": [{"index": 1, "score": 9, "rationale": "..."}]}.',
    },
    {
      role: 'user',
      content: `Research Topic / Abstract:\n${truncateText(userQuery, 800)}\n\nCandidate Papers:\n${listText}`,
    },
  ];
}

export function parseRerankScores(
  rawResponse: string,
  candidateCount: number,
): ReadonlyMap<number, RerankScoreItem> {
  const result = new Map<number, RerankScoreItem>();
  const parsed = tryParseJson(rawResponse) as { rankings?: unknown } | null;

  if (parsed && Array.isArray(parsed.rankings)) {
    for (const item of parsed.rankings) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const rawIndex = Number(rec['index']);
      const rawScore = Number(rec['score']);
      const rationale = typeof rec['rationale'] === 'string' ? rec['rationale'].trim() : '';
      if (
        Number.isInteger(rawIndex) &&
        rawIndex >= 1 &&
        rawIndex <= candidateCount &&
        Number.isFinite(rawScore)
      ) {
        const clamped = Math.max(1, Math.min(10, Math.round(rawScore * 10) / 10));
        result.set(rawIndex - 1, {
          index: rawIndex - 1,
          score: clamped,
          rationale,
        });
      }
    }
  }

  return result;
}

export function buildOutlinePlanMessages(
  userQuery: string,
  selectedPapers: readonly ResearchPaperCandidate[],
  maxAbstractChars: number,
): readonly OpenAiChatMessage[] {
  const papersBlock = selectedPapers
    .map((p) => {
      const year = p.work.year ?? 'n.d.';
      const snippet = p.work.abstract
        ? truncateText(p.work.abstract, maxAbstractChars)
        : '(Abstract unavailable)';
      return `- [${p.work.citationKey}] ${p.work.title} (${year}): ${snippet}`;
    })
    .join('\n');

  return [
    {
      role: 'system',
      content:
        'You are a scientific writing planner following the LitLLM plan-based literature review stage. ' +
        'Create a concise thematic outline (3 to 5 sections) for a Related Work / Literature Review section. ' +
        'Under each section heading, list 1 to 3 bullet points describing what will be synthesized and explicitly reference the exact citation keys in brackets (e.g., [Smith et al., 2023]). ' +
        'Only reference citation keys from the provided list. Output clean Markdown only.',
    },
    {
      role: 'user',
      content: `Research Topic / Abstract:\n${truncateText(userQuery, 900)}\n\nSelected Papers:\n${papersBlock}`,
    },
  ];
}

export function buildFallbackOutline(selectedPapers: readonly ResearchPaperCandidate[]): string {
  const keys = selectedPapers.map((p) => `[${p.work.citationKey}]`);
  const mid = Math.ceil(keys.length / 2);
  const firstHalf = keys.slice(0, mid).join(', ') || 'Selected foundational works';
  const secondHalf = keys.slice(mid).join(', ') || 'Recent advances';

  return [
    '### 1. Problem Context & Foundational Approaches',
    `- Introduce the research area and summarize core baselines (${firstHalf}).`,
    '',
    '### 2. Recent Methods & Comparative Insights',
    `- Compare newer methodologies, trade-offs, and empirical findings (${secondHalf}).`,
    '',
    '### 3. Research Gaps & Future Directions',
    '- Synthesize open limitations across the reviewed works and highlight opportunities.',
  ].join('\n');
}

export function buildLiteratureReviewMessages(params: {
  readonly userQuery: string;
  readonly outlineMarkdown: string;
  readonly selectedPapers: readonly ResearchPaperCandidate[];
  readonly kbContexts?: readonly RetrievedContext[];
  readonly steeringNote?: string;
  readonly maxAbstractChars: number;
}): readonly OpenAiChatMessage[] {
  const papersBlock = params.selectedPapers
    .map((p) => {
      const authors = formatOpenAlexAuthorsSummary(p.work.authors);
      const year = p.work.year ?? 'n.d.';
      const venue = p.work.venue ?? 'Preprint / Unknown venue';
      const abstract = p.work.abstract
        ? truncateText(p.work.abstract, params.maxAbstractChars)
        : '(Abstract unavailable — cite cautiously based on title/metadata only)';
      return `[${p.work.citationKey}]\nTitle: ${p.work.title}\nAuthors: ${authors}\nYear: ${year} | Venue: ${venue} | Citations: ${p.work.citedByCount}\nAbstract: ${abstract}`;
    })
    .join('\n\n---\n\n');

  const kbBlock =
    params.kbContexts && params.kbContexts.length > 0
      ? `\n\nLocal Knowledge Base Contexts:\n` +
        params.kbContexts
          .map(
            (ctx) =>
              `[KB-${ctx.citationIndex}] ${ctx.documentTitle} (${ctx.headingPath || 'Body'}, p. ${ctx.pageNumber}):\n${truncateText(ctx.parentContent, 450)}`,
          )
          .join('\n\n')
      : '';

  const steeringBlock = params.steeringNote?.trim()
    ? `\n\nAdditional User Instructions:\n${params.steeringNote.trim()}`
    : '';

  return [
    {
      role: 'system',
      content:
        'You are an expert academic researcher writing a rigorous, cohesive Literature Review (Related Work) following the LitLLM framework.\n' +
        'Rules:\n' +
        '1. Follow the provided thematic outline closely.\n' +
        '2. Ground EVERY empirical claim strictly in the provided paper abstracts (and local KB contexts if provided). Never invent papers, metrics, or citations.\n' +
        '3. Cite papers inline using the exact bracketed citation keys provided (e.g., [Smith et al., 2023]).\n' +
        '4. Synthesize and compare approaches across papers rather than listing disconnected paper-by-paper summaries.\n' +
        '5. End with a `## References` section listing each cited paper with authors, year, title, and venue.\n' +
        '6. Output ONLY the literature review Markdown starting directly with the first section heading. Do NOT include any greeting, self-introduction, preamble, or meta-commentary.',
    },
    {
      role: 'user',
      content:
        `Research Topic / Abstract:\n${params.userQuery.trim()}\n\n` +
        `Writing Plan / Outline:\n${params.outlineMarkdown.trim()}${steeringBlock}\n\n` +
        `Retrieved Papers:\n${papersBlock}${kbBlock}`,
    },
  ];
}

export function buildFollowUpSystemMessage(
  originalQuery: string,
  paperPool: readonly ResearchPaperCandidate[],
  maxAbstractChars: number,
): OpenAiChatMessage {
  const activePapers = paperPool.filter((p) => p.selected);
  const poolToUse = activePapers.length > 0 ? activePapers : paperPool;
  const poolText = poolToUse
    .slice(0, 15)
    .map((p) => {
      const year = p.work.year ?? 'n.d.';
      const abstract = p.work.abstract ? truncateText(p.work.abstract, maxAbstractChars) : '';
      return `[${p.work.citationKey}] ${p.work.title} (${year})${abstract ? ` — ${abstract}` : ''}`;
    })
    .join('\n');

  return {
    role: 'system',
    content:
      'You are a LitLLM literature review assistant continuing an ongoing research thread. ' +
      'Use the existing retrieved paper pool to refine, expand, critique, or restructure the literature review. ' +
      'If the user asks about a new subtopic or requests additional papers not covered by the pool, call the `search_openalex` tool to fetch supplementary papers. ' +
      'Always cite papers strictly using their exact `[citationKey]` and never fabricate citations. ' +
      'Respond directly with the requested academic content without greetings, self-introductions, or meta-commentary.\n\n' +
      `Original Research Topic: ${truncateText(originalQuery, 500)}\n\n` +
      `Current Paper Pool:\n${poolText}`,
  };
}
