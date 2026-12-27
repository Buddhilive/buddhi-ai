import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildColabNotebookJson, buildOverleafZipBytes, renderKatexInHtml } from './lab-export.utils';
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

  it('builds a valid Google Colab .ipynb notebook with GPU metadata and results bundle exporter', () => {
    const project: LabProject = {
      id: 'proj-2',
      title: 'LoRA Fine-Tuning Study',
      hypothesis: 'LoRA rank 8 matches rank 32 on small classification tasks.',
      modelId: 'litert-gemma-4-e4b-it',
      status: 'awaiting_external_compute',
      currentPhase: 'experimentation',
      runMode: 'checkpoint',
      rewards: { novelty: 8, rigor: 0, peerReview: 0, citationImpact: 3 },
      createdAt: 1,
      updatedAt: 2,
    };

    const json = buildColabNotebookJson({
      project,
      experimentalPlan: 'Fine-tune with PyTorch + PEFT on T4 GPU.',
      dataPrepCode: 'print("loading dataset")',
      experimentCode: 'print("METRICS_JSON: {\\"acc\\": 0.91}")',
      computeAssessment: {
        tier: 'heavy_external',
        reasons: ['Requires PyTorch GPU'],
        recommendedHardware: 'colab-t4-gpu',
        detectedPackages: ['torch', 'transformers', 'numpy'],
      },
    });

    const parsed = JSON.parse(json) as {
      nbformat: number;
      metadata: { accelerator?: string };
      cells: { cell_type: string; source: string[] }[];
    };
    expect(parsed.nbformat).toBe(4);
    expect(parsed.metadata.accelerator).toBe('GPU');
    const allSource = parsed.cells.map((c) => c.source.join('')).join('\n');
    expect(allSource).toContain('!pip install -q torch transformers');
    expect(allSource).toContain('buddhi_lab_results.json');
  });
});
