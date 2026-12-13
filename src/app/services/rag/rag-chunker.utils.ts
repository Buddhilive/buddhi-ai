import { nanoid } from 'nanoid';
import type { ChildChunkInput, ParentSectionInput } from './knowledge-base.types';

export const PARENT_TARGET_MIN_TOKENS = 1000;
export const PARENT_TARGET_MAX_TOKENS = 1500;
export const CHILD_TARGET_TOKENS = 350;
export const CHILD_MAX_TOKENS = 400;
export const CHILD_OVERLAP_TOKENS = 40;

export type StructuredBlockKind = 'heading' | 'table' | 'code' | 'text';

export interface StructuredBlock {
  readonly kind: StructuredBlockKind;
  readonly level?: number;
  readonly text: string;
  readonly pageNumber: number;
  readonly bbox?: Record<string, unknown> | null;
}

export interface ChunkingResult {
  readonly parents: readonly ParentSectionInput[];
  readonly chunks: readonly ChildChunkInput[];
}

/** Strip NUL bytes (0x00) that PostgreSQL/PGlite UTF8 TEXT and JSONB columns reject. */
export function stripNullBytes(text: string): string {
  return text.includes('\u0000') ? text.replace(/\u0000/g, '') : text;
}

export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.ceil(trimmed.length / 4);
}

export function formatBreadcrumb(docTitle: string, headingPath: string): string {
  const cleanTitle = stripNullBytes(docTitle).trim() || 'Untitled Document';
  const cleanHeading = stripNullBytes(headingPath).trim();
  return cleanHeading ? `[Doc: ${cleanTitle} > ${cleanHeading}]` : `[Doc: ${cleanTitle}]`;
}

function tableRowsToMarkdown(rows: unknown): string {
  if (!Array.isArray(rows) || rows.length === 0) return '';
  const matrix = rows
    .filter((row): row is unknown[] => Array.isArray(row))
    .map((row) =>
      row.map((cell) => {
        if (typeof cell === 'string') return stripNullBytes(cell).replace(/\|/g, '\\|').trim();
        if (cell && typeof cell === 'object' && 'text' in cell) {
          return stripNullBytes(String((cell as { text: unknown }).text ?? ''))
            .replace(/\|/g, '\\|')
            .trim();
        }
        return stripNullBytes(String(cell ?? '')).replace(/\|/g, '\\|').trim();
      }),
    );

  if (matrix.length === 0) return '';
  const colCount = Math.max(...matrix.map((r) => r.length));
  if (colCount === 0) return '';

  const normalizeRow = (r: string[]) => {
    const padded = [...r];
    while (padded.length < colCount) padded.push('');
    return `| ${padded.join(' | ')} |`;
  };

  const header = normalizeRow(matrix[0]);
  const separator = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  const body = matrix.slice(1).map(normalizeRow);
  return [header, separator, ...body].join('\n');
}

function extractBbox(node: Record<string, unknown>): Record<string, unknown> | null {
  const raw = node['bbox'] ?? node['bounding_box'] ?? node['rect'];
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return null;
}

function extractNodeText(obj: Record<string, unknown>, preserveInnerSpace = false): string {
  for (const key of ['markdown', 'text', 'content', 'value'] as const) {
    const val = obj[key];
    if (typeof val === 'string') {
      const cleaned = stripNullBytes(val);
      if (cleaned.trim()) {
        return preserveInnerSpace ? cleaned : cleaned.trim();
      }
    }
    if (Array.isArray(val)) {
      const joined = val
        .map((part) => {
          if (typeof part === 'string') return part;
          if (part && typeof part === 'object') {
            return extractNodeText(part as Record<string, unknown>, true);
          }
          return '';
        })
        .filter((s) => s.trim().length > 0)
        .join(' ')
        .trim();
      if (joined) return joined;
    }
  }

  for (const key of ['spans', 'runs', 'lines'] as const) {
    const arr = obj[key];
    if (Array.isArray(arr)) {
      const joined = arr
        .map((item) =>
          typeof item === 'string'
            ? item
            : item && typeof item === 'object'
              ? extractNodeText(item as Record<string, unknown>, key !== 'lines')
              : '',
        )
        .filter((s) => s.trim().length > 0)
        .join(key === 'lines' ? '\n' : '')
        .trim();
      if (joined) return joined;
    }
  }

  return '';
}

function pushEdgeParseNode(
  node: unknown,
  defaultPage: number,
  out: StructuredBlock[],
): void {
  if (!node || typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;

  const pageNumber =
    typeof obj['page'] === 'number'
      ? obj['page']
      : typeof obj['page_number'] === 'number'
        ? obj['page_number']
        : typeof obj['pageNumber'] === 'number'
          ? obj['pageNumber']
          : defaultPage;

  const rawType = String(obj['type'] ?? obj['kind'] ?? obj['tag'] ?? '').toLowerCase();
  const bbox = extractBbox(obj);

  if (rawType === 'table' || Array.isArray(obj['rows'])) {
    const rawMd = typeof obj['markdown'] === 'string' ? stripNullBytes(obj['markdown']).trim() : '';
    const md = rawMd ? rawMd : tableRowsToMarkdown(obj['rows']);
    const fallbackText = extractNodeText(obj);
    const tableText = md || fallbackText;
    if (tableText) {
      out.push({ kind: 'table', text: tableText, pageNumber, bbox });
    }
    return;
  }

  if (rawType.startsWith('h') && /^h[1-6]$/.test(rawType)) {
    const level = Number(rawType.slice(1));
    const text = extractNodeText(obj);
    if (text) {
      out.push({ kind: 'heading', level, text, pageNumber, bbox });
    }
    return;
  }

  if (rawType === 'heading' || rawType === 'title' || rawType === 'section_header') {
    const level = typeof obj['level'] === 'number' ? Math.min(6, Math.max(1, obj['level'])) : 1;
    const text = extractNodeText(obj);
    if (text) {
      out.push({ kind: 'heading', level, text, pageNumber, bbox });
    }
    return;
  }

  const nested =
    obj['children'] ?? obj['elements'] ?? obj['blocks'] ?? obj['items'] ?? obj['paragraphs'] ?? obj['nodes'];
  if (Array.isArray(nested)) {
    for (const child of nested) {
      pushEdgeParseNode(child, pageNumber, out);
    }
    return;
  }

  const text = extractNodeText(obj);
  if (text) {
    out.push({ kind: 'text', text, pageNumber, bbox });
  }
}

export function parseEdgeParseJsonToBlocks(docJson: unknown): StructuredBlock[] {
  let parsed: unknown = docJson;
  if (typeof docJson === 'string') {
    try {
      parsed = JSON.parse(docJson);
    } catch {
      return parseMarkdownToBlocks(docJson);
    }
  }

  if (!parsed || typeof parsed !== 'object') return [];
  const blocks: StructuredBlock[] = [];

  if (Array.isArray(parsed)) {
    for (let i = 0; i < parsed.length; i++) {
      const entry = parsed[i];
      if (
        entry &&
        typeof entry === 'object' &&
        ('elements' in entry || 'blocks' in entry || 'page_number' in entry || 'page' in entry)
      ) {
        pushEdgeParseNode(entry, i + 1, blocks);
      } else {
        pushEdgeParseNode(entry, 1, blocks);
      }
    }
    return blocks;
  }

  const candidate = parsed as Record<string, unknown>;
  const root =
    candidate['document'] && typeof candidate['document'] === 'object'
      ? (candidate['document'] as Record<string, unknown>)
      : candidate['data'] && typeof candidate['data'] === 'object'
        ? (candidate['data'] as Record<string, unknown>)
        : candidate;

  if (Array.isArray(root['pages'])) {
    for (let i = 0; i < root['pages'].length; i++) {
      const page = root['pages'][i] as Record<string, unknown> | undefined;
      if (!page || typeof page !== 'object') continue;
      const pageNum =
        typeof page['page_number'] === 'number'
          ? page['page_number']
          : typeof page['page'] === 'number'
            ? page['page']
            : typeof page['pageNumber'] === 'number'
              ? page['pageNumber']
              : i + 1;
      const items =
        page['elements'] ??
        page['blocks'] ??
        page['content'] ??
        page['children'] ??
        page['items'] ??
        page['nodes'] ??
        page['paragraphs'];
      if (Array.isArray(items)) {
        for (const item of items) {
          pushEdgeParseNode(item, pageNum, blocks);
        }
      } else {
        const pageText = extractNodeText(page);
        if (pageText) {
          blocks.push({ kind: 'text', text: pageText, pageNumber: pageNum, bbox: null });
        }
      }
    }
  } else {
    const items =
      root['elements'] ??
      root['blocks'] ??
      root['sections'] ??
      root['children'] ??
      root['items'] ??
      root['nodes'] ??
      root['content'];
    if (Array.isArray(items)) {
      for (const item of items) {
        pushEdgeParseNode(item, 1, blocks);
      }
    }
  }

  if (blocks.length === 0) {
    const fallback = root['markdown'] ?? root['text'];
    if (typeof fallback === 'string' && fallback.trim()) {
      return parseMarkdownToBlocks(fallback);
    }
  }

  return blocks;
}

export function parseMarkdownToBlocks(markdown: string, pageNumber = 1): StructuredBlock[] {
  const lines = stripNullBytes(markdown).replace(/\r\n/g, '\n').split('\n');
  const blocks: StructuredBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const codeLines = [line];
      i++;
      while (i < lines.length) {
        codeLines.push(lines[i]);
        if (lines[i].trim().startsWith(fence)) {
          i++;
          break;
        }
        i++;
      }
      blocks.push({ kind: 'code', text: codeLines.join('\n').trim(), pageNumber, bbox: null });
      continue;
    }

    // ATX Heading
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        kind: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
        pageNumber,
        bbox: null,
      });
      i++;
      continue;
    }

    // GFM Markdown Table (header line with | followed by separator line |---|)
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const tableLines = [line, lines[i + 1]];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        tableLines.push(lines[i]);
        i++;
      }
      blocks.push({ kind: 'table', text: tableLines.join('\n').trim(), pageNumber, bbox: null });
      continue;
    }

    // Paragraph text until blank line or next structural element
    const paraLines = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !/^(`{3,}|~{3,})/.test(lines[i]) &&
      !(
        lines[i].includes('|') &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
      )
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    const paraText = paraLines.join('\n').trim();
    if (paraText) {
      blocks.push({ kind: 'text', text: paraText, pageNumber, bbox: null });
    }
  }

  return blocks;
}

function splitLongProse(text: string, maxTokens: number, overlapTokens: number): string[] {
  if (estimateTokens(text) <= maxTokens) return [text];

  const maxChars = maxTokens * 4;
  const overlapChars = overlapTokens * 4;
  const sentences = text.split(/(?<=[.!?])\s+/);
  const parts: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (!sentence.trim()) continue;
    if (current.length + sentence.length + 1 <= maxChars) {
      current = current ? `${current} ${sentence}` : sentence;
      continue;
    }

    if (current) {
      parts.push(current);
      const tail = overlapChars > 0 ? current.slice(-overlapChars).trimStart() : '';
      current = tail ? `${tail} ${sentence}` : sentence;
    } else {
      // Single sentence exceeds maxChars: hard-slice by character window
      for (let start = 0; start < sentence.length; start += Math.max(1, maxChars - overlapChars)) {
        parts.push(sentence.slice(start, start + maxChars).trim());
      }
      current = '';
    }
  }

  if (current.trim()) {
    parts.push(current.trim());
  }
  return parts;
}

export function buildParentAndChildChunks(params: {
  readonly documentId: string;
  readonly title: string;
  readonly blocks: readonly StructuredBlock[];
}): ChunkingResult {
  const { documentId, title, blocks } = params;
  if (blocks.length === 0) {
    return { parents: [], chunks: [] };
  }

  const headingStack: { level: number; text: string }[] = [];
  const currentHeadingPath = () => headingStack.map((h) => h.text).join(' > ');

  interface SectionAccumulator {
    headingPath: string;
    pageStart: number;
    pageEnd: number;
    blocks: StructuredBlock[];
    tokens: number;
  }

  const sections: SectionAccumulator[] = [];
  let active: SectionAccumulator | null = null;

  const flushActive = () => {
    if (active && active.blocks.length > 0) {
      sections.push(active);
    }
    active = null;
  };

  for (const rawBlock of blocks) {
    const cleanedText = stripNullBytes(rawBlock.text);
    if (!cleanedText.trim()) continue;
    const block = cleanedText === rawBlock.text ? rawBlock : { ...rawBlock, text: cleanedText };
    if (block.kind === 'heading') {
      const level = block.level ?? 1;
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop();
      }
      headingStack.push({ level, text: block.text });

      // Start a new parent section if current one already reached minimum target
      if (active && active.tokens >= PARENT_TARGET_MIN_TOKENS) {
        flushActive();
      }
      if (!active) {
        active = {
          headingPath: currentHeadingPath(),
          pageStart: block.pageNumber,
          pageEnd: block.pageNumber,
          blocks: [],
          tokens: 0,
        };
      } else {
        active.headingPath = currentHeadingPath();
      }
      active.blocks.push(block);
      active.tokens += estimateTokens(block.text);
      active.pageEnd = Math.max(active.pageEnd, block.pageNumber);
      continue;
    }

    const blockTokens = estimateTokens(block.text);
    if (!active) {
      active = {
        headingPath: currentHeadingPath(),
        pageStart: block.pageNumber,
        pageEnd: block.pageNumber,
        blocks: [],
        tokens: 0,
      };
    }

    // Keep tables/code blocks intact; flush previous parent if adding would exceed max
    if (active.blocks.length > 0 && active.tokens + blockTokens > PARENT_TARGET_MAX_TOKENS) {
      flushActive();
      active = {
        headingPath: currentHeadingPath(),
        pageStart: block.pageNumber,
        pageEnd: block.pageNumber,
        blocks: [block],
        tokens: blockTokens,
      };
    } else {
      active.blocks.push(block);
      active.tokens += blockTokens;
      active.pageEnd = Math.max(active.pageEnd, block.pageNumber);
    }
  }
  flushActive();

  const parents: ParentSectionInput[] = [];
  const chunks: ChildChunkInput[] = [];

  sections.forEach((sec, index) => {
    const parentId = nanoid();
    const parentContent = sec.blocks
      .map((b) => (b.kind === 'heading' ? `${'#'.repeat(b.level ?? 2)} ${b.text}` : b.text))
      .join('\n\n')
      .trim();

    if (!parentContent) return;

    parents.push({
      id: parentId,
      documentId,
      headingPath: sec.headingPath,
      pageStart: sec.pageStart,
      pageEnd: sec.pageEnd,
      content: parentContent,
      tokenCount: estimateTokens(parentContent),
      sectionOrder: index,
    });

    const breadcrumb = formatBreadcrumb(title, sec.headingPath);
    const breadcrumbTokens = estimateTokens(breadcrumb) + 2;
    const effectiveChildMax = Math.max(120, CHILD_MAX_TOKENS - breadcrumbTokens);

    let childTexts: string[] = [];
    let childPage = sec.pageStart;
    let childBbox: Record<string, unknown> | null = null;
    let childTokens = 0;

    const flushChild = () => {
      const body = childTexts.join('\n\n').trim();
      if (!body) return;
      chunks.push({
        id: nanoid(),
        documentId,
        parentId,
        breadcrumb,
        content: `${breadcrumb}\n${body}`,
        pageNumber: childPage,
        bbox: childBbox,
      });
      childTexts = [];
      childTokens = 0;
      childBbox = null;
    };

    for (const block of sec.blocks) {
      const text = block.kind === 'heading' ? `${'#'.repeat(block.level ?? 2)} ${block.text}` : block.text;
      const tokens = estimateTokens(text);

      if (block.kind === 'table' || block.kind === 'code') {
        if (childTexts.length > 0 && childTokens + tokens > effectiveChildMax) {
          flushChild();
        }
        if (childTexts.length === 0) {
          childPage = block.pageNumber;
          childBbox = block.bbox ?? null;
        }
        childTexts.push(text);
        childTokens += tokens;
        if (childTokens >= CHILD_TARGET_TOKENS) {
          flushChild();
        }
        continue;
      }

      if (tokens > effectiveChildMax) {
        flushChild();
        const slices = splitLongProse(text, effectiveChildMax, CHILD_OVERLAP_TOKENS);
        for (const slice of slices) {
          chunks.push({
            id: nanoid(),
            documentId,
            parentId,
            breadcrumb,
            content: `${breadcrumb}\n${slice}`,
            pageNumber: block.pageNumber,
            bbox: block.bbox ?? null,
          });
        }
        continue;
      }

      if (childTexts.length > 0 && childTokens + tokens > effectiveChildMax) {
        flushChild();
      }
      if (childTexts.length === 0) {
        childPage = block.pageNumber;
        childBbox = block.bbox ?? null;
      }
      childTexts.push(text);
      childTokens += tokens;
    }

    flushChild();
  });

  return { parents, chunks };
}

