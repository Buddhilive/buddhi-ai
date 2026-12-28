import type { ResearchPaperCandidate } from './research.models';

function sanitizeBibTeXKey(rawKey: string, fallbackIndex: number): string {
  const ascii = rawKey
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/et al\.?/gi, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
  return ascii || `ref_${fallbackIndex + 1}`;
}

function escapeBibTeXValue(value: string): string {
  return value.replace(/[{}]/g, (ch) => `\\${ch}`).replace(/\s+/g, ' ').trim();
}

export function generateBibTeX(papers: readonly ResearchPaperCandidate[]): string {
  const usedKeys = new Map<string, number>();
  const entries: string[] = [];

  papers.forEach((paper, idx) => {
    const { work } = paper;
    const baseKey = sanitizeBibTeXKey(work.citationKey || work.baseCitationKey, idx);
    const seen = usedKeys.get(baseKey) ?? 0;
    usedKeys.set(baseKey, seen + 1);
    const bibKey = seen === 0 ? baseKey : `${baseKey}_${seen + 1}`;

    const entryType = work.isArxiv || !work.venue ? 'misc' : 'article';
    const authors =
      work.authors.length > 0
        ? work.authors.map((a) => escapeBibTeXValue(a.displayName)).join(' and ')
        : 'Unknown Author';

    const fields: string[] = [
      `  title = {${escapeBibTeXValue(work.title)}}`,
      `  author = {${authors}}`,
    ];

    if (work.year != null && Number.isFinite(work.year)) {
      fields.push(`  year = {${work.year}}`);
    }
    if (work.venue) {
      fields.push(
        entryType === 'article'
          ? `  journal = {${escapeBibTeXValue(work.venue)}}`
          : `  howpublished = {${escapeBibTeXValue(work.venue)}}`,
      );
    }
    if (work.doi) {
      const cleanDoi = work.doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').trim();
      fields.push(`  doi = {${escapeBibTeXValue(cleanDoi)}}`);
    }
    if (work.url) {
      fields.push(`  url = {${escapeBibTeXValue(work.url)}}`);
    }

    entries.push(`@${entryType}{${bibKey},\n${fields.join(',\n')}\n}`);
  });

  return entries.join('\n\n');
}

export function generateReviewMarkdown(
  title: string,
  reviewContent: string,
  papers: readonly ResearchPaperCandidate[],
): string {
  const trimmed = reviewContent.trim();
  const hasReferencesHeading = /^##\s+references\b/im.test(trimmed);

  const lines: string[] = [`# ${title.trim() || 'Literature Review'}`, '', trimmed];

  if (!hasReferencesHeading && papers.length > 0) {
    lines.push('', '## References', '');
    for (const paper of papers) {
      const { work } = paper;
      const authors =
        work.authors.length > 0
          ? work.authors.map((a) => a.displayName).join(', ')
          : 'Unknown Authors';
      const year = work.year ?? 'n.d.';
      const venue = work.venue ? ` *${work.venue}*.` : '';
      lines.push(`- **[${work.citationKey}]** ${authors} (${year}). "${work.title}."${venue} ${work.url}`);
    }
  }

  return `${lines.join('\n').trim()}\n`;
}
