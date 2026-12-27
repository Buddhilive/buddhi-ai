import { describe, expect, it } from 'vitest';
import {
  buildBaseCitationKey,
  disambiguateCitationKeys,
  formatOpenAlexContextBlock,
  reconstructAbstract,
  resolveOpenAlexWorkUrl,
} from './openalex-search.service';
import type { OpenAlexWork } from './openalex.types';

describe('OpenAlex search helpers', () => {
  it('reconstructs plaintext abstract from abstract_inverted_index', () => {
    const inverted = {
      Machine: [0],
      learning: [1],
      models: [2, 5],
      improve: [3],
      grounded: [4],
      answers: [6],
    };
    expect(reconstructAbstract(inverted)).toBe(
      'Machine learning models improve grounded models answers',
    );
    expect(reconstructAbstract(null)).toBe('');
  });

  it('builds author-year citation keys for 0, 1, 2, and 3+ authors', () => {
    expect(buildBaseCitationKey([], 2024, 'A Very Long Research Paper Title')).toBe(
      'A Very Long…, 2024',
    );
    expect(buildBaseCitationKey([{ displayName: 'Jane Smith', lastName: 'Smith' }], 2023, 'X')).toBe(
      'Smith, 2023',
    );
    expect(
      buildBaseCitationKey(
        [
          { displayName: 'Jane Smith', lastName: 'Smith' },
          { displayName: 'Bob Jones', lastName: 'Jones' },
        ],
        2022,
        'X',
      ),
    ).toBe('Smith & Jones, 2022');
    expect(
      buildBaseCitationKey(
        [
          { displayName: 'Jane Smith', lastName: 'Smith' },
          { displayName: 'Bob Jones', lastName: 'Jones' },
          { displayName: 'Ali Khan', lastName: 'Khan' },
        ],
        2021,
        'X',
      ),
    ).toBe('Smith et al., 2021');
    expect(buildBaseCitationKey([{ displayName: 'Jane Smith', lastName: 'Smith' }], null, 'X')).toBe(
      'Smith, n.d.',
    );
  });

  it('disambiguates duplicate author-year keys with lowercase suffixes', () => {
    const makeWork = (id: string, baseCitationKey: string): OpenAlexWork => ({
      id,
      title: `Title ${id}`,
      authors: [{ displayName: 'Jane Smith', lastName: 'Smith' }],
      year: 2023,
      venue: null,
      citedByCount: 5,
      url: `https://openalex.org/${id}`,
      doi: null,
      abstract: 'Sample abstract.',
      baseCitationKey,
      citationKey: baseCitationKey,
    });

    const result = disambiguateCitationKeys([
      makeWork('W1', 'Smith, 2023'),
      makeWork('W2', 'Smith, 2023'),
      makeWork('W3', 'Jones, 2024'),
    ]);
    expect(result.map((w) => w.citationKey)).toEqual(['Smith, 2023a', 'Smith, 2023b', 'Jones, 2024']);
  });

  it('prefers DOI URL, then landing page URL, then OpenAlex work URL', () => {
    expect(
      resolveOpenAlexWorkUrl({
        id: 'https://openalex.org/W1',
        doi: 'https://doi.org/10.1000/xyz',
        primary_location: { landing_page_url: 'https://example.org/paper' },
      }),
    ).toBe('https://doi.org/10.1000/xyz');

    expect(
      resolveOpenAlexWorkUrl({
        id: 'https://openalex.org/W1',
        doi: null,
        primary_location: { landing_page_url: 'https://example.org/paper' },
      }),
    ).toBe('https://example.org/paper');

    expect(
      resolveOpenAlexWorkUrl({
        id: 'https://openalex.org/W1',
        doi: null,
        primary_location: { landing_page_url: null },
      }),
    ).toBe('https://openalex.org/W1');
  });

  it('formats context block within token budget', () => {
    const work: OpenAlexWork = {
      id: 'W1',
      title: 'Grounded Generation',
      authors: [{ displayName: 'Jane Smith', lastName: 'Smith' }],
      year: 2024,
      venue: 'ACL',
      citedByCount: 12,
      url: 'https://doi.org/10.1000/test',
      doi: 'https://doi.org/10.1000/test',
      abstract: 'A'.repeat(2000),
      baseCitationKey: 'Smith, 2024',
      citationKey: 'Smith, 2024',
    };
    const { text, usedWorks } = formatOpenAlexContextBlock([work], 150);
    expect(usedWorks).toHaveLength(1);
    expect(text).toContain('Citation: (Smith, 2024)');
    expect(text.length).toBeLessThan(900);
  });
});
