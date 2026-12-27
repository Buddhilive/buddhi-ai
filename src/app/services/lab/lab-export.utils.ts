import { strToU8, zipSync } from 'fflate';
import katex from 'katex';
import type { LabArtifact, LabProject, LabSourceItem } from './lab.types';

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
      return [
        `@article{${key},`,
        `  title = {${src.title.replaceAll('{', '').replaceAll('}', '')}},`,
        `  author = {${src.authors || 'Unknown'}},`,
        `  year = {${src.year ?? 'n.d.'}},`,
        `  url = {${src.url}}`,
        `}`,
      ].join('\n');
    })
    .join('\n\n');
}

function markdownToBasicLatex(markdown: string, figures: readonly LabArtifact[]): string {
  let body = markdown
    .replace(/^### (.+)$/gm, (_m, t: string) => `\\subsubsection{${escapeLatex(t.trim())}}`)
    .replace(/^## (.+)$/gm, (_m, t: string) => `\\subsection{${escapeLatex(t.trim())}}`)
    .replace(/^# (.+)$/gm, (_m, t: string) => `\\section{${escapeLatex(t.trim())}}`)
    .replace(/\*\*(.+?)\*\*/g, (_m, t: string) => `\\textbf{${t}}`)
    .replace(/\*(.+?)\*/g, (_m, t: string) => `\\textit{${t}}`);

  if (figures.length > 0) {
    const figBlocks = figures
      .map(
        (fig, i) => `
\\begin{figure}[htbp]
  \\centering
  \\includegraphics[width=0.85\\linewidth]{figures/figure_${i + 1}.png}
  \\caption{${escapeLatex(fig.title)}}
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
}): Uint8Array {
  const bibtex = buildBibtex(params.sources);
  const body = markdownToBasicLatex(params.manuscriptMarkdown, params.figures);

  const mainTex = `\\documentclass[11pt,a4paper]{article}
\\usepackage[utf8]{inputenc}
\\usepackage{amsmath,amssymb,graphicx,hyperref}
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

  if (params.experimentCode?.trim()) {
    files['experiment.py'] = strToU8(params.experimentCode);
  }

  params.figures.forEach((fig, idx) => {
    if (fig.content.startsWith('data:image/')) {
      files[`figures/figure_${idx + 1}.png`] = dataUrlToUint8Array(fig.content);
    }
  });

  return zipSync(files, { level: 6 });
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
