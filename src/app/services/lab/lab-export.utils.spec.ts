import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildOverleafZipBytes, renderKatexInHtml } from './lab-export.utils';
import type { LabArtifact, LabProject } from './lab.types';

describe('lab-export.utils', () => {
  it('renders inline and display KaTeX expressions while preserving currency', () => {
    const html = '<p>Loss $L = x^2 + 1$ costs $100.</p><p>$$E = mc^2$$</p>';
    const rendered = renderKatexInHtml(html);
    expect(rendered).toContain('katex');
    expect(rendered).toContain('$100');
  });

  it('builds an Overleaf-ready ZIP containing main.tex, references.bib, manuscript.md, experiment.py, and figures', () => {
    const project: LabProject = {
      id: 'proj-1',
      title: 'Regularization Study',
      hypothesis: 'L2 reduces variance under Gaussian noise.',
      modelId: 'litert-gemma-4-e2b-it',
      status: 'completed',
      currentPhase: 'completed',
      runMode: 'checkpoint',
      rewards: { novelty: 7, rigor: 8, peerReview: 8, citationImpact: 0 },
      publishedToAgentRxiv: true,
      createdAt: 1,
      updatedAt: 2,
    };

    const figure: LabArtifact = {
      id: 'fig-1',
      projectId: 'proj-1',
      phase: 'experimentation',
      kind: 'figure',
      title: 'figure_1.png',
      content:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      mimeType: 'image/png',
      metadata: {},
      createdAt: 1,
    };

    const zipBytes = buildOverleafZipBytes({
      project,
      manuscriptMarkdown: '# Abstract\nWe test **L2** regularization.',
      sources: [
        {
          id: 'src-1',
          title: 'Ridge Regression',
          citationKey: 'Hoerl & Kennard, 1970',
          authors: 'Hoerl, Kennard',
          year: 1970,
          url: 'https://doi.org/10.1080/00401706.1970.10488634',
          abstract: 'Ridge regression analysis.',
          origin: 'openalex',
        },
      ],
      figures: [figure],
      experimentCode: 'print("METRICS_JSON: {}")',
    });

    const unpacked = unzipSync(zipBytes);
    expect(Object.keys(unpacked)).toEqual(
      expect.arrayContaining([
        'main.tex',
        'references.bib',
        'manuscript.md',
        'experiment.py',
        'figures/figure_1.png',
      ]),
    );
    expect(strFromU8(unpacked['main.tex'])).toContain('\\section{Abstract}');
    expect(strFromU8(unpacked['references.bib'])).toContain('Ridge Regression');
  });
});
