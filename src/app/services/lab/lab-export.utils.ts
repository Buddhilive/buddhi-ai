import { strToU8, zipSync } from 'fflate';
import katex from 'katex';
import type {
  LabArtifact,
  LabComputeAssessment,
  LabDatasetCandidate,
  LabProject,
  LabSourceItem,
} from './lab.types';

/**
 * Renders inline ($...$) and block ($$...$$) LaTeX math expressions inside HTML using KaTeX.
 */
export function renderKatexInHtml(html: string): string {
  if (!html || !html.includes('$')) return html;

  // Replace display math $$...$$ first
  let out = html.replace(/\$\$([\s\S]+?)\$\$/g, (_match, expr: string) => {
    try {
      return katex.renderToString(expr.trim(), { displayMode: true, throwOnError: false });
    } catch {
      return _match;
    }
  });

  // Replace inline math $...$ (avoiding currency like $100)
  out = out.replace(/(?<!\\)\$([^\s$][^$\n]*?[^\s$\\]?)\$/g, (_match, expr: string) => {
    if (/^\d+(?:[.,]\d+)?$/.test(expr.trim())) return _match;
    try {
      return katex.renderToString(expr.trim(), { displayMode: false, throwOnError: false });
    } catch {
      return _match;
    }
  });

  return out;
}

function escapeLatex(text: string): string {
  return text
    .replaceAll('\\', '\\textbackslash{}')
    .replaceAll('&', '\\&')
    .replaceAll('%', '\\%')
    .replaceAll('#', '\\#')
    .replaceAll('_', '\\_');
}

function buildBibtex(sources: readonly LabSourceItem[]): string {
  return sources
    .map((src, idx) => {
      const key =
        src.citationKey
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '') || `ref_${idx + 1}`;
      const entryType = src.isArxiv ? 'misc' : 'article';
      return [
        `@${entryType}{${key},`,
        `  title = {${src.title.replaceAll('{', '').replaceAll('}', '')}},`,
        `  author = {${src.authors || 'Unknown'}},`,
        `  year = {${src.year ?? 'n.d.'}},`,
        `  url = {${src.url}}`,
        `}`,
      ].join('\n');
    })
    .join('\n\n');
}

function convertMarkdownTableToLatex(tableLines: readonly string[]): string {
  const rows = tableLines
    .map((l) =>
      l
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => escapeLatex(c.trim())),
    )
    .filter((cells) => !cells.every((c) => /^[-:]+$/.test(c.replaceAll('\\', ''))));

  if (rows.length === 0) return '';
  const colCount = rows[0].length;
  const colSpec = 'l'.repeat(Math.max(1, colCount));
  const [header, ...body] = rows;

  const lines = [
    '\\begin{table}[htbp]',
    '\\centering',
    `\\begin{tabular}{${colSpec}}`,
    '\\hline',
    `${header.join(' & ')} \\\\`,
    '\\hline',
    ...body.map((r) => `${r.join(' & ')} \\\\`),
    '\\hline',
    '\\end{tabular}',
    '\\end{table}',
  ];
  return lines.join('\n');
}

function markdownToBasicLatex(markdown: string, figures: readonly LabArtifact[]): string {
  // Handle fenced code blocks first
  const codeBlocks: string[] = [];
  let text = markdown.replace(/```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)```/g, (_m, code: string) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`\\begin{verbatim}\n${code.trimEnd()}\n\\end{verbatim}`);
    return `@@CODEBLOCK_${idx}@@`;
  });

  // Convert simple pipe tables line-by-line
  const rawLines = text.split(/\r?\n/);
  const outLines: string[] = [];
  let i = 0;
  while (i < rawLines.length) {
    if (
      rawLines[i].trim().startsWith('|') &&
      i + 1 < rawLines.length &&
      /^\s*\|?[\s:-]+\|/.test(rawLines[i + 1])
    ) {
      const tableLines: string[] = [];
      while (i < rawLines.length && rawLines[i].trim().startsWith('|')) {
        tableLines.push(rawLines[i]);
        i++;
      }
      outLines.push(convertMarkdownTableToLatex(tableLines));
      continue;
    }

    // Bullet lists
    if (/^\s*[-*]\s+/.test(rawLines[i])) {
      outLines.push('\\begin{itemize}');
      while (i < rawLines.length && /^\s*[-*]\s+/.test(rawLines[i])) {
        const item = rawLines[i].replace(/^\s*[-*]\s+/, '').trim();
        outLines.push(`  \\item ${item}`);
        i++;
      }
      outLines.push('\\end{itemize}');
      continue;
    }

    outLines.push(rawLines[i]);
    i++;
  }

  let body = outLines
    .join('\n')
    .replace(/^### (.+)$/gm, (_m, t: string) => `\\subsubsection{${escapeLatex(t.trim())}}`)
    .replace(/^## (.+)$/gm, (_m, t: string) => `\\subsection{${escapeLatex(t.trim())}}`)
    .replace(/^# (.+)$/gm, (_m, t: string) => `\\section{${escapeLatex(t.trim())}}`)
    .replace(/\*\*(.+?)\*\*/g, (_m, t: string) => `\\textbf{${t}}`)
    .replace(/\*(.+?)\*/g, (_m, t: string) => `\\textit{${t}}`)
    .replace(/`([^`]+)`/g, (_m, t: string) => `\\texttt{${escapeLatex(t)}}`);

  // Restore code blocks
  body = body.replace(/@@CODEBLOCK_(\d+)@@/g, (_m, idxStr: string) => codeBlocks[Number(idxStr)] ?? '');

  if (figures.length > 0) {
    const figBlocks = figures
      .map(
        (fig, idx) => `
\\begin{figure}[htbp]
  \\centering
  \\includegraphics[width=0.85\\linewidth]{figures/figure_${idx + 1}.png}
  \\caption{${escapeLatex(fig.title)}}
  \\label{fig:fig_${idx + 1}}
\\end{figure}`,
      )
      .join('\n');
    body = `${body}\n\n${figBlocks}`;
  }

  return body;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function buildOverleafZipBytes(params: {
  readonly project: LabProject;
  readonly manuscriptMarkdown: string;
  readonly sources: readonly LabSourceItem[];
  readonly figures: readonly LabArtifact[];
  readonly experimentCode?: string;
  readonly dataPrepCode?: string;
  readonly colabNotebookJson?: string;
}): Uint8Array {
  const bibtex = buildBibtex(params.sources);
  const body = markdownToBasicLatex(params.manuscriptMarkdown, params.figures);

  const mainTex = `\\documentclass[11pt,a4paper]{article}
\\usepackage[utf8]{inputenc}
\\usepackage{amsmath,amssymb,graphicx,hyperref,booktabs}
\\usepackage[margin=1in]{geometry}

\\title{${escapeLatex(params.project.title)}}
\\author{BuddhiAI Agent Laboratory}
\\date{\\today}

\\begin{document}
\\maketitle

${body}

\\bibliographystyle{plain}
\\bibliography{references}
\\end{document}
`;

  const files: Record<string, Uint8Array> = {
    'main.tex': strToU8(mainTex),
    'references.bib': strToU8(bibtex || '% No external references recorded\n'),
    'manuscript.md': strToU8(params.manuscriptMarkdown),
  };

  if (params.dataPrepCode?.trim()) {
    files['data_prep.py'] = strToU8(params.dataPrepCode);
  }

  if (params.experimentCode?.trim()) {
    files['experiment.py'] = strToU8(params.experimentCode);
  }

  if (params.colabNotebookJson?.trim()) {
    files['experiment_colab.ipynb'] = strToU8(params.colabNotebookJson);
  }

  params.figures.forEach((fig, idx) => {
    if (fig.content.startsWith('data:image/')) {
      files[`figures/figure_${idx + 1}.png`] = dataUrlToUint8Array(fig.content);
    }
  });

  return zipSync(files, { level: 6 });
}

function toNotebookLines(text: string): readonly string[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  return lines.map((line, i) => (i < lines.length - 1 ? `${line}\n` : line));
}

/**
 * Generates a ready-to-run Google Colab Jupyter Notebook (.ipynb, nbformat 4.5)
 * including pip installs, data prep, experiment execution, and a BuddhiAI results bundle exporter.
 */
export function buildColabNotebookJson(params: {
  readonly project: LabProject;
  readonly experimentalPlan: string;
  readonly dataPrepCode?: string;
  readonly experimentCode: string;
  readonly computeAssessment?: LabComputeAssessment | null;
  readonly datasets?: readonly LabDatasetCandidate[];
}): string {
  const pkgs = (params.computeAssessment?.detectedPackages ?? ['numpy', 'scipy', 'scikit-learn', 'matplotlib'])
    .filter((p) => !['numpy', 'scipy', 'matplotlib', 'pandas', 'scikit-learn'].includes(p));

  const hardwareHint =
    params.computeAssessment?.recommendedHardware === 'colab-a100-gpu'
      ? 'Runtime → Change runtime type → A100 / L4 GPU'
      : params.computeAssessment?.recommendedHardware === 'colab-t4-gpu'
        ? 'Runtime → Change runtime type → T4 GPU'
        : 'Standard CPU Runtime';

  const datasetList =
    params.datasets && params.datasets.length > 0
      ? `\n### Discovered Hugging Face Datasets\n${params.datasets
          .slice(0, 5)
          .map((d) => `- [\`${d.id}\`](${d.url}) — ${d.description.slice(0, 120)}`)
          .join('\n')}`
      : '';

  const introMd = [
    `# ${params.project.title}`,
    '',
    `**Generated by BuddhiAI Agent Laboratory (Local $0 Research Assistant)**`,
    '',
    `### Hypothesis`,
    params.project.hypothesis,
    '',
    `### Recommended Colab Hardware`,
    `- **${hardwareHint}**`,
    ...(params.computeAssessment?.reasons.map((r) => `- ${r}`) ?? []),
    datasetList,
    '',
    `### How to Bring Results Back to BuddhiAI`,
    `1. Run all cells (**Runtime → Run all**).`,
    `2. The final cell saves \`buddhi_lab_results.json\` (containing metrics, stdout, and base64 PNG figures).`,
    `3. Download \`buddhi_lab_results.json\` and upload it in BuddhiAI's **Import Results** checkpoint to continue into Analysis, Manuscript Writing, and Peer Review.`,
  ].join('\n');

  const installCell =
    pkgs.length > 0
      ? `# Install required packages for this heavy-compute experiment\n!pip install -q ${pkgs.join(' ')}`
      : `# Standard Colab scientific stack is pre-installed\nimport numpy, scipy, sklearn, matplotlib\nprint("Environment ready.")`;

  const harnessHeader = [
    'import base64, io, json, sys, contextlib',
    'import matplotlib',
    'matplotlib.use("Agg")',
    'import matplotlib.pyplot as plt',
    '',
    '_buddhi_stdout_buf = io.StringIO()',
    '_buddhi_figures = []',
    'plt.close("all")',
  ].join('\n');

  const exportCell = [
    '# Capture open Matplotlib figures and export buddhi_lab_results.json for BuddhiAI',
    'for idx, fig_num in enumerate(plt.get_fignums(), start=1):',
    '    fig = plt.figure(fig_num)',
    '    buf = io.BytesIO()',
    '    fig.savefig(buf, format="png", dpi=130, bbox_inches="tight")',
    '    b64 = base64.b64encode(buf.getvalue()).decode("ascii")',
    '    _buddhi_figures.append({"filename": f"figure_{idx}.png", "dataUrl": f"data:image/png;base64,{b64}"})',
    '',
    '_stdout_text = _buddhi_stdout_buf.getvalue()',
    '_metrics_json = ""',
    'for line in reversed(_stdout_text.splitlines()):',
    '    if "METRICS_JSON:" in line:',
    '        _metrics_json = line.split("METRICS_JSON:", 1)[1].strip()',
    '        break',
    '',
    '_bundle = {',
    '    "metricsJson": _metrics_json,',
    '    "stdout": _stdout_text,',
    '    "figures": _buddhi_figures,',
    '}',
    'with open("buddhi_lab_results.json", "w", encoding="utf-8") as f:',
    '    json.dump(_bundle, f, indent=2)',
    'print(f"Saved buddhi_lab_results.json ({len(_buddhi_figures)} figures). Upload this file back into BuddhiAI!")',
    'try:',
    '    from google.colab import files',
    '    files.download("buddhi_lab_results.json")',
    'except Exception:',
    '    pass',
  ].join('\n');

  const wrappedExperiment = [
    'with contextlib.redirect_stdout(_buddhi_stdout_buf):',
    ...(params.experimentCode.trim()
      ? params.experimentCode.replace(/\r\n/g, '\n').split('\n').map((l) => `    ${l}`)
      : ['    print("METRICS_JSON: {}")']),
    'print(_buddhi_stdout_buf.getvalue())',
  ].join('\n');

  const cells: unknown[] = [
    {
      cell_type: 'markdown',
      metadata: {},
      source: toNotebookLines(introMd),
    },
    {
      cell_type: 'code',
      execution_count: null,
      metadata: {},
      outputs: [],
      source: toNotebookLines(installCell),
    },
    {
      cell_type: 'code',
      execution_count: null,
      metadata: {},
      outputs: [],
      source: toNotebookLines(harnessHeader),
    },
  ];

  if (params.dataPrepCode?.trim()) {
    cells.push(
      {
        cell_type: 'markdown',
        metadata: {},
        source: toNotebookLines('## Data Preparation'),
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: toNotebookLines(params.dataPrepCode.trim()),
      },
    );
  }

  cells.push(
    {
      cell_type: 'markdown',
      metadata: {},
      source: toNotebookLines('## Experiment Execution'),
    },
    {
      cell_type: 'code',
      execution_count: null,
      metadata: {},
      outputs: [],
      source: toNotebookLines(wrappedExperiment),
    },
    {
      cell_type: 'markdown',
      metadata: {},
      source: toNotebookLines('## Export Results Bundle for BuddhiAI'),
    },
    {
      cell_type: 'code',
      execution_count: null,
      metadata: {},
      outputs: [],
      source: toNotebookLines(exportCell),
    },
  );

  const notebook = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      colab: {
        name: `${params.project.title.slice(0, 48)}.ipynb`,
        provenance: [],
        ...(params.computeAssessment?.recommendedHardware !== 'browser-wasm' &&
        params.computeAssessment?.recommendedHardware !== 'colab-cpu'
          ? { gpuType: 'T4' }
          : {}),
      },
      ...(params.computeAssessment?.recommendedHardware !== 'browser-wasm' &&
      params.computeAssessment?.recommendedHardware !== 'colab-cpu'
        ? { accelerator: 'GPU' }
        : {}),
      kernelspec: {
        display_name: 'Python 3',
        language: 'python',
        name: 'python3',
      },
      language_info: {
        name: 'python',
      },
    },
    cells,
  };

  return JSON.stringify(notebook, null, 2);
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openPrintToPdfWindow(params: {
  readonly title: string;
  readonly htmlBody: string;
  readonly figures: readonly LabArtifact[];
}): void {
  const safeTitle = params.title
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

  const figHtml = params.figures
    .map((f, i) => {
      const cap = f.title
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;');
      return `<figure style="margin:24px 0;text-align:center;page-break-inside:avoid;"><img src="${f.content}" style="max-width:100%;max-height:420px;height:auto;border:1px solid #e5e7eb;border-radius:6px;" /><figcaption style="font-size:12px;color:#555;margin-top:6px;">Figure ${i + 1}: ${cap}</figcaption></figure>`;
    })
    .join('');

  const docHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    body { font-family: Georgia, "Times New Roman", serif; max-width: 820px; margin: 32px auto; padding: 0 24px; color: #111; line-height: 1.6; }
    h1, h2, h3, h4 { font-family: system-ui, -apple-system, sans-serif; margin-top: 1.4em; page-break-after: avoid; }
    h1 { font-size: 24px; border-bottom: 1px solid #e5e7eb; padding-bottom: 8px; }
    pre { background: #f5f5f5; padding: 12px; border-radius: 6px; overflow-x: auto; font-size: 11px; white-space: pre-wrap; word-break: break-word; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
    table { border-collapse: collapse; width: 100%; margin: 16px 0; font-size: 13px; }
    th, td { border: 1px solid #d1d5db; padding: 6px 10px; text-align: left; }
    th { background: #f3f4f6; }
    .katex-html { display: inline-block; }
    @media print {
      body { margin: 0; max-width: none; }
      @page { margin: 18mm; }
    }
  </style>
</head>
<body>
  <h1>${safeTitle}</h1>
  ${params.htmlBody}
  ${figHtml}
</body>
</html>`;

  // Use a hidden same-origin iframe so printing works reliably without popup blockers or noopener blank tabs
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';

  let cleanedUp = false;
  const cleanup = (): void => {
    if (cleanedUp) return;
    cleanedUp = true;
    iframe.remove();
  };

  iframe.onload = () => {
    const win = iframe.contentWindow;
    if (!win) {
      cleanup();
      return;
    }
    win.addEventListener('afterprint', cleanup, { once: true });
    // Small delay ensures embedded base64 figures finish decoding before print preview
    setTimeout(() => {
      try {
        win.focus();
        win.print();
      } catch {
        cleanup();
      }
      // Fallback cleanup in case afterprint does not fire
      setTimeout(cleanup, 60_000);
    }, 150);
  };

  iframe.srcdoc = docHtml;
  document.body.appendChild(iframe);
}
