import { describe, expect, it } from 'vitest';
import { generateBibTeX, generateReviewMarkdown } from './litllm-bibtex.utils';
import type { ResearchPaperCandidate } from './research.models';

const samplePapers: ResearchPaperCandidate[] = [
  {
    id: 'w1',
    selected: true,
    source: 'openalex',
    work: {
      id: 'w1',
      title: 'LitLLMs, LLMs for Literature Review: Are we there yet?',
      authors: [
        { displayName: 'Shubham Agarwal', lastName: 'Agarwal' },
        { displayName: 'Gaurav Sahu', lastName: 'Sahu' },
      ],
      year: 2025,
      venue: 'TMLR',
      citedByCount: 25,
      url: 'https://doi.org/10.48550/arXiv.2412.15249',
      doi: 'https://doi.org/10.48550/arXiv.2412.15249',
      abstract: 'A modular toolkit for literature review generation.',
      isArxiv: false,
      baseCitationKey: 'Agarwal & Sahu, 2025',
      citationKey: 'Agarwal & Sahu, 2025',
    },
  },
  {
    id: 'w2',
    selected: true,
    source: 'openalex',
    work: {
      id: 'w2',
      title: 'Preprint Study',
      authors: [{ displayName: 'Jane Doe', lastName: 'Doe' }],
      year: 2024,
      venue: null,
      citedByCount: 3,
      url: 'https://arxiv.org/abs/2401.00001',
      doi: null,
      abstract: 'Preprint abstract.',
      isArxiv: true,
      baseCitationKey: 'Doe, 2024',
      citationKey: 'Doe, 2024',
    },
  },
];

describe('litllm-bibtex.utils', () => {
  it('generates valid BibTeX entries for articles and preprints', () => {
    const bib = generateBibTeX(samplePapers);
    expect(bib).toContain('@article{agarwal_sahu_2025,');
    expect(bib).toContain('author = {Shubham Agarwal and Gaurav Sahu}');
    expect(bib).toContain('journal = {TMLR}');
    expect(bib).toContain('doi = {10.48550/arXiv.2412.15249}');
    expect(bib).toContain('@misc{doe_2024,');
    expect(bib).toContain('url = {https://arxiv.org/abs/2401.00001}');
  });

  it('appends a References section to exported Markdown when missing', () => {
    const md = generateReviewMarkdown('RAG Literature Review', '## Overview\nGrounded synthesis.', samplePapers);
    expect(md).toContain('# RAG Literature Review');
    expect(md).toContain('## References');
    expect(md).toContain('**[Agarwal & Sahu, 2025]**');
  });

  it('does not duplicate References section if already present in review content', () => {
    const md = generateReviewMarkdown(
      'RAG Review',
      '## Overview\nText.\n\n## References\n- Existing ref',
      samplePapers,
    );
    expect(md.match(/## References/g)?.length).toBe(1);
  });
});
