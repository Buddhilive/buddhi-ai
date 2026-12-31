import { inject, Injectable } from '@angular/core';
import { SettingsService } from '../settings.service';

interface RawHfDataset {
  readonly id?: string;
  readonly author?: string;
  readonly description?: string;
  readonly downloads?: number;
  readonly likes?: number;
  readonly tags?: readonly string[];
}

export interface HfDatasetSearchResult {
  readonly query: string;
  readonly datasets: readonly HfDatasetCandidate[];
  readonly error?: string;
}

export interface HfDatasetCandidate {
  readonly id: string;
  readonly title: string;
  readonly author: string;
  readonly description: string;
  readonly downloads: number;
  readonly likes: number;
  readonly tags: readonly string[];
  readonly url: string;
}

/**
 * Browser-direct Hugging Face Hub Datasets API search (CORS-friendly, $0).
 * Uses optional hfToken and hfMirrorUrl from SettingsService when configured.
 */
@Injectable({ providedIn: 'root' })
export class HfDatasetSearchService {
  private readonly settings = inject(SettingsService);

  async searchDatasets(
    query: string,
    options?: {
      readonly limit?: number;
      readonly signal?: AbortSignal;
    },
  ): Promise<HfDatasetSearchResult> {
    const trimmed = query.trim();
    if (!trimmed) {
      return { query: trimmed, datasets: [] };
    }

    const base = this.settings.hfMirrorUrl().trim() || 'https://huggingface.co';
    const limit = Math.max(1, Math.min(10, options?.limit ?? 5));
    const params = new URLSearchParams({
      search: trimmed,
      limit: String(limit),
      sort: 'downloads',
      direction: '-1',
    });

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    const token = this.settings.hfToken().trim();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    try {
      const res = await fetch(`${base}/api/datasets?${params.toString()}`, {
        method: 'GET',
        headers,
        signal: options?.signal,
      });

      if (!res.ok) {
        return {
          query: trimmed,
          datasets: [],
          error: `Hugging Face Datasets API returned HTTP ${res.status}.`,
        };
      }

      const raw = (await res.json()) as unknown;
      const items = Array.isArray(raw) ? (raw as RawHfDataset[]) : [];

      const datasets: HfDatasetCandidate[] = items
        .filter((d) => typeof d?.id === 'string' && d.id.trim().length > 0)
        .map((d) => {
          const id = d.id!.trim();
          const author = d.author?.trim() || id.split('/')[0] || 'community';
          const desc = (d.description ?? '').replace(/\s+/g, ' ').trim();
          return {
            id,
            title: id,
            author,
            description: desc ? desc.slice(0, 260) : 'Hugging Face Hub dataset',
            downloads: typeof d.downloads === 'number' && Number.isFinite(d.downloads) ? d.downloads : 0,
            likes: typeof d.likes === 'number' && Number.isFinite(d.likes) ? d.likes : 0,
            tags: Array.isArray(d.tags) ? d.tags.map(String).slice(0, 6) : [],
            url: `https://huggingface.co/datasets/${id}`,
          };
        });

      return { query: trimmed, datasets };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      return {
        query: trimmed,
        datasets: [],
        error: err instanceof Error ? err.message : 'Unable to query Hugging Face Datasets API.',
      };
    }
  }
}

export function formatDatasetsContextBlock(datasets: readonly HfDatasetCandidate[]): string {
  if (datasets.length === 0) return '';
  return datasets
    .map(
      (d) =>
        `- ${d.id} (downloads: ${d.downloads}, likes: ${d.likes}) — ${d.description} [${d.url}]`,
    )
    .join('\n');
}
