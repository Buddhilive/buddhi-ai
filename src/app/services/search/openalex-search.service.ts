import { inject, Injectable } from '@angular/core';
import { SettingsService } from '../settings.service';
import type {
  OpenAlexAuthor,
  OpenAlexKeyTestResult,
  OpenAlexSearchResult,
  OpenAlexWork,
} from './openalex.types';

const OPENALEX_API_BASE = 'https://api.openalex.org';
const OPENALEX_ARXIV_SOURCE_ID = 'S4306400194';
const OPENALEX_SELECT_FIELDS =
  'id,display_name,title,publication_year,doi,cited_by_count,authorships,primary_location,abstract_inverted_index';
const DEFAULT_PER_PAGE = 5;

interface RawOpenAlexAuthorship {
  readonly author?: {
    readonly display_name?: string | null;
  } | null;
}

interface RawOpenAlexWork {
  readonly id?: string | null;
  readonly display_name?: string | null;
  readonly title?: string | null;
  readonly publication_year?: number | null;
  readonly doi?: string | null;
  readonly cited_by_count?: number | null;
  readonly authorships?: readonly RawOpenAlexAuthorship[] | null;
  readonly primary_location?: {
    readonly landing_page_url?: string | null;
    readonly source?: {
      readonly display_name?: string | null;
    } | null;
  } | null;
  readonly abstract_inverted_index?: Readonly<Record<string, readonly number[]>> | null;
}

interface RawOpenAlexResponse {
  readonly results?: readonly RawOpenAlexWork[];
}

/**
 * Reconstructs plaintext abstract from OpenAlex's `abstract_inverted_index`.
 */
export function reconstructAbstract(
  invertedIndex: Readonly<Record<string, readonly number[]>> | null | undefined,
): string {
  if (!invertedIndex || typeof invertedIndex !== 'object') {
    return '';
  }

  const tokens: { readonly pos: number; readonly word: string }[] = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === 'number' && Number.isFinite(pos)) {
        tokens.push({ pos, word });
      }
    }
  }

  if (tokens.length === 0) {
    return '';
  }

  tokens.sort((a, b) => a.pos - b.pos);
  return tokens
    .map((t) => t.word)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractLastName(displayName: string): string {
  const cleaned = displayName.trim();
  if (!cleaned) return 'Unknown';
  const parts = cleaned.split(/\s+/);
  return parts[parts.length - 1] || cleaned;
}

function truncateShortTitle(title: string, maxWords = 3): string {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'Untitled';
  const slice = words.slice(0, maxWords).join(' ');
  return words.length > maxWords ? `${slice}…` : slice;
}

export function buildBaseCitationKey(
  authors: readonly OpenAlexAuthor[],
  year: number | null,
  title: string,
): string {
  const yearLabel = year != null && Number.isFinite(year) ? String(year) : 'n.d.';
  if (authors.length === 0) {
    return `${truncateShortTitle(title)}, ${yearLabel}`;
  }
  if (authors.length === 1) {
    return `${authors[0].lastName}, ${yearLabel}`;
  }
  if (authors.length === 2) {
    return `${authors[0].lastName} & ${authors[1].lastName}, ${yearLabel}`;
  }
  return `${authors[0].lastName} et al., ${yearLabel}`;
}

/**
 * Resolves preferred external link target: DOI URL -> landing page URL -> OpenAlex work URL.
 */
export function resolveOpenAlexWorkUrl(raw: RawOpenAlexWork): string {
  const rawDoi = raw.doi?.trim();
  if (rawDoi) {
    if (rawDoi.startsWith('http://') || rawDoi.startsWith('https://')) {
      return rawDoi.replace(/^http:\/\//i, 'https://');
    }
    return `https://doi.org/${rawDoi.replace(/^doi:\s*/i, '')}`;
  }

  const landing = raw.primary_location?.landing_page_url?.trim();
  if (landing && (landing.startsWith('https://') || landing.startsWith('http://'))) {
    return landing;
  }

  const id = raw.id?.trim() ?? '';
  if (id.startsWith('https://') || id.startsWith('http://')) {
    return id;
  }
  return id ? `https://openalex.org/${id}` : 'https://openalex.org/';
}

/**
 * Assigns unique author-year citation keys with lowercase suffix disambiguation (2023a, 2023b).
 */
export function disambiguateCitationKeys(works: readonly OpenAlexWork[]): readonly OpenAlexWork[] {
  const counts = new Map<string, number>();
  for (const w of works) {
    counts.set(w.baseCitationKey, (counts.get(w.baseCitationKey) ?? 0) + 1);
  }

  const seen = new Map<string, number>();
  return works.map((w) => {
    const total = counts.get(w.baseCitationKey) ?? 1;
    if (total <= 1) {
      return { ...w, citationKey: w.baseCitationKey };
    }
    const index = seen.get(w.baseCitationKey) ?? 0;
    seen.set(w.baseCitationKey, index + 1);
    const suffix = String.fromCharCode(97 + (index % 26));
    return { ...w, citationKey: `${w.baseCitationKey}${suffix}` };
  });
}

@Injectable({ providedIn: 'root' })
export class OpenAlexSearchService {
  private readonly settings = inject(SettingsService);

  async search(
    query: string,
    options?: {
      readonly perPage?: number;
      readonly signal?: AbortSignal;
      readonly existingKeys?: readonly OpenAlexWork[];
      readonly arxivOnly?: boolean;
      readonly yearFrom?: number | null;
      readonly yearTo?: number | null;
      readonly sort?: 'relevance_score:desc' | 'cited_by_count:desc' | 'publication_date:desc';
    },
  ): Promise<OpenAlexSearchResult> {
    const trimmed = query.trim();
    if (!trimmed) {
      return { query: trimmed, works: [], rateLimited: false };
    }

    const perPage = Math.max(1, Math.min(20, options?.perPage ?? DEFAULT_PER_PAGE));
    const params = new URLSearchParams({
      search: trimmed,
      per_page: String(perPage),
      select: OPENALEX_SELECT_FIELDS,
    });

    const filters: string[] = [];
    if (options?.arxivOnly) {
      filters.push(`locations.source.id:${OPENALEX_ARXIV_SOURCE_ID}`);
    }
    const yearFrom =
      typeof options?.yearFrom === 'number' && Number.isFinite(options.yearFrom)
        ? Math.floor(options.yearFrom)
        : null;
    const yearTo =
      typeof options?.yearTo === 'number' && Number.isFinite(options.yearTo)
        ? Math.floor(options.yearTo)
        : null;
    if (yearFrom != null && yearTo != null) {
      filters.push(`publication_year:${Math.min(yearFrom, yearTo)}-${Math.max(yearFrom, yearTo)}`);
    } else if (yearFrom != null) {
      filters.push(`publication_year:>=${yearFrom}`);
    } else if (yearTo != null) {
      filters.push(`publication_year:<=${yearTo}`);
    }
    if (filters.length > 0) {
      params.set('filter', filters.join(','));
    }
    if (options?.sort) {
      params.set('sort', options.sort);
    }

    const apiKey = this.settings.openAlexApiKey().trim();
    if (apiKey) {
      params.set('api_key', apiKey);
    }

    const url = `${OPENALEX_API_BASE}/works?${params.toString()}`;

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: options?.signal,
      });

      if (response.status === 429) {
        return {
          query: trimmed,
          works: [],
          rateLimited: true,
          error:
            'OpenAlex rate limit reached (429). Configure a free OpenAlex API key in Settings to increase your daily limit.',
        };
      }

      if (!response.ok) {
        return {
          query: trimmed,
          works: [],
          rateLimited: false,
          error: `OpenAlex request failed with HTTP ${response.status}.`,
        };
      }

      const data = (await response.json()) as RawOpenAlexResponse;
      const rawResults = Array.isArray(data?.results) ? data.results : [];

      const parsed: OpenAlexWork[] = rawResults.map((raw, idx) => {
        const title = (raw.title ?? raw.display_name ?? 'Untitled work').trim();
        const authors: OpenAlexAuthor[] = (raw.authorships ?? [])
          .map((a: RawOpenAlexAuthorship) => a.author?.display_name?.trim() ?? '')
          .filter((name: string) => name.length > 0)
          .map((displayName: string) => ({
            displayName,
            lastName: extractLastName(displayName),
          }));
        const year =
          typeof raw.publication_year === 'number' && Number.isFinite(raw.publication_year)
            ? raw.publication_year
            : null;
        const venue = raw.primary_location?.source?.display_name?.trim() || null;
        const citedByCount =
          typeof raw.cited_by_count === 'number' && Number.isFinite(raw.cited_by_count)
            ? raw.cited_by_count
            : 0;
        const resolvedUrl = resolveOpenAlexWorkUrl(raw);
        const abstract = reconstructAbstract(raw.abstract_inverted_index);
        const baseCitationKey = buildBaseCitationKey(authors, year, title);
        const isArxiv =
          Boolean(options?.arxivOnly) ||
          /arxiv/i.test(venue ?? '') ||
          /arxiv\.org/i.test(resolvedUrl) ||
          /10\.48550\/arxiv/i.test(raw.doi ?? '');

        return {
          id: raw.id?.trim() || `openalex-${idx}-${Date.now()}`,
          title,
          authors,
          year,
          venue,
          citedByCount,
          url: resolvedUrl,
          doi: raw.doi?.trim() || null,
          abstract,
          isArxiv,
          baseCitationKey,
          citationKey: baseCitationKey,
        };
      });

      const existing = options?.existingKeys ?? [];
      const seenIds = new Set(existing.map((w) => w.id));
      const fresh = parsed.filter((w) => !seenIds.has(w.id));
      const combined = disambiguateCitationKeys([...existing, ...fresh]);
      const freshIds = new Set(fresh.map((w) => w.id));
      const disambiguatedFresh = combined.filter((w) => freshIds.has(w.id));

      return {
        query: trimmed,
        works: disambiguatedFresh,
        rateLimited: false,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      return {
        query: trimmed,
        works: [],
        rateLimited: false,
        error: err instanceof Error ? err.message : 'Network error while querying OpenAlex.',
      };
    }
  }

  /**
   * Executes multiple targeted literature queries (general + arXiv preprints + top-cited),
   * deduplicates works, ranks by citation & abstract completeness, and disambiguates citation keys.
   */
  async searchMultiQuery(
    queries: readonly string[],
    options?: {
      readonly perQuery?: number;
      readonly maxTotal?: number;
      readonly includeArxivPass?: boolean;
      readonly arxivOnly?: boolean;
      readonly yearFrom?: number | null;
      readonly yearTo?: number | null;
      readonly signal?: AbortSignal;
    },
  ): Promise<OpenAlexSearchResult> {
    const cleaned = Array.from(
      new Set(queries.map((q) => q.trim()).filter((q) => q.length > 0)),
    ).slice(0, 5);

    if (cleaned.length === 0) {
      return { query: '', works: [], rateLimited: false };
    }

    const perQuery = Math.max(2, Math.min(12, options?.perQuery ?? 4));
    const maxTotal = Math.max(3, Math.min(30, options?.maxTotal ?? 8));

    const tasks: Promise<OpenAlexSearchResult>[] = cleaned.map((q, idx) =>
      this.search(q, {
        perPage: perQuery,
        arxivOnly: options?.arxivOnly,
        yearFrom: options?.yearFrom,
        yearTo: options?.yearTo,
        signal: options?.signal,
        sort: idx === 0 ? 'relevance_score:desc' : 'cited_by_count:desc',
      }),
    );

    if (options?.includeArxivPass !== false && !options?.arxivOnly) {
      tasks.push(
        this.search(cleaned[0], {
          perPage: perQuery,
          arxivOnly: true,
          yearFrom: options?.yearFrom,
          yearTo: options?.yearTo,
          signal: options?.signal,
        }),
      );
    }

    const results = await Promise.all(tasks);
    const rateLimited = results.some((r) => r.rateLimited);
    const byId = new Map<string, OpenAlexWork>();

    for (const res of results) {
      for (const work of res.works) {
        if (!byId.has(work.id)) {
          byId.set(work.id, work);
        }
      }
    }

    const ranked = Array.from(byId.values())
      .sort((a, b) => {
        const aScore = (a.abstract ? 3 : 0) + Math.log10(a.citedByCount + 1) + (a.isArxiv ? 0.4 : 0);
        const bScore = (b.abstract ? 3 : 0) + Math.log10(b.citedByCount + 1) + (b.isArxiv ? 0.4 : 0);
        return bScore - aScore;
      })
      .slice(0, maxTotal);

    return {
      query: cleaned.join(' | '),
      works: disambiguateCitationKeys(ranked),
      rateLimited,
    };
  }

  /**
   * Tests an OpenAlex API key against the lightweight `/rate-limit` endpoint (or `/works?per_page=1`).
   */
  async testApiKey(apiKey: string): Promise<OpenAlexKeyTestResult> {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      return {
        ok: false,
        status: 0,
        message: 'Enter an API key first.',
      };
    }

    const params = new URLSearchParams({ api_key: trimmed });
    try {
      const res = await fetch(`${OPENALEX_API_BASE}/rate-limit?${params.toString()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      const remaining = res.headers.get('X-RateLimit-Remaining');
      const limit = res.headers.get('X-RateLimit-Limit');

      if (res.ok) {
        let extra = '';
        try {
          const body = (await res.json()) as {
            readonly rate_limit?: {
              readonly daily_remaining_usd?: number;
              readonly daily_budget_usd?: number;
              readonly credits_remaining?: number;
              readonly credits_limit?: number;
            };
          };
          const rl = body?.rate_limit;
          if (rl?.credits_remaining != null && rl?.credits_limit != null) {
            extra = ` (${rl.credits_remaining}/${rl.credits_limit} credits remaining)`;
          } else if (remaining != null && limit != null) {
            extra = ` (${remaining}/${limit} credits remaining)`;
          }
        } catch {
          if (remaining != null && limit != null) {
            extra = ` (${remaining}/${limit} credits remaining)`;
          }
        }
        return {
          ok: true,
          status: res.status,
          message: `OpenAlex API key is valid${extra}.`,
          rateLimitRemaining: remaining,
          rateLimitLimit: limit,
        };
      }

      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          status: res.status,
          message: 'OpenAlex rejected this API key (unauthorized).',
        };
      }
      if (res.status === 429) {
        return {
          ok: false,
          status: res.status,
          message: 'Rate limit reached (429). Key may be valid but daily budget is exhausted.',
          rateLimitRemaining: remaining,
          rateLimitLimit: limit,
        };
      }
      return {
        ok: false,
        status: res.status,
        message: `OpenAlex returned HTTP ${res.status}.`,
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        message: err instanceof Error ? err.message : 'Unable to reach OpenAlex.',
      };
    }
  }
}

export function formatOpenAlexAuthorsSummary(authors: readonly OpenAlexAuthor[]): string {
  if (authors.length === 0) return 'Unknown author';
  if (authors.length <= 3) {
    return authors.map((a) => a.displayName).join(', ');
  }
  return `${authors.slice(0, 3).map((a) => a.displayName).join(', ')} et al.`;
}

/**
 * Formats OpenAlex works into a token-budgeted context block for LLM grounding.
 */
export function formatOpenAlexContextBlock(
  works: readonly OpenAlexWork[],
  maxTokens = 2000,
): { readonly text: string; readonly usedWorks: readonly OpenAlexWork[] } {
  const usedWorks: OpenAlexWork[] = [];
  const blocks: string[] = [];
  const estimateTokens = (s: string) => Math.max(1, Math.ceil(s.trim().length / 4));
  let usedTokens = 0;

  for (const work of works) {
    const authorsLine = formatOpenAlexAuthorsSummary(work.authors);
    const meta = [
      `Citation: (${work.citationKey})`,
      `Title: ${work.title}`,
      `Authors: ${authorsLine}`,
      work.year != null ? `Year: ${work.year}` : null,
      work.venue ? `Venue: ${work.venue}` : null,
      `Citations: ${work.citedByCount}`,
      `URL: ${work.url}`,
    ]
      .filter(Boolean)
      .join(' | ');

    let abstract = work.abstract.trim();
    const headerTokens = estimateTokens(meta) + 6;
    const remainingBudget = maxTokens - usedTokens - headerTokens;

    if (usedWorks.length > 0 && remainingBudget <= 40) {
      break;
    }

    if (abstract) {
      const maxAbstractChars = Math.max(160, remainingBudget * 4);
      if (abstract.length > maxAbstractChars) {
        abstract = `${abstract.slice(0, maxAbstractChars).trimEnd()}…`;
      }
    }

    const block = abstract ? `${meta}\nAbstract: ${abstract}` : meta;
    usedWorks.push(work);
    blocks.push(block);
    usedTokens += estimateTokens(block) + 4;
  }

  return {
    text: blocks.join('\n\n---\n\n'),
    usedWorks,
  };
}
