import { describe, expect, it } from 'vitest';
import {
  buildParentAndChildChunks,
  estimateTokens,
  formatBreadcrumb,
  parseEdgeParseJsonToBlocks,
  parseMarkdownToBlocks,
} from './rag-chunker.utils';

describe('rag-chunker.utils', () => {
  it('formats breadcrumbs with document title and heading hierarchy', () => {
    expect(formatBreadcrumb('Physics 101', 'Chapter 3 > Thermodynamics')).toBe(
      '[Doc: Physics 101 > Chapter 3 > Thermodynamics]',
    );
    expect(formatBreadcrumb('Notes', '')).toBe('[Doc: Notes]');
  });

  it('parses Markdown headings, prose, and preserves GFM tables intact', () => {
    const md = [
      '# Chapter 1',
      '',
      'Introductory paragraph about thermodynamics and energy conservation.',
      '',
      '## Table Summary',
      '',
      '| Quantity | Symbol | Unit |',
      '| --- | --- | --- |',
      '| Temperature | T | K |',
      '| Entropy | S | J/K |',
    ].join('\n');

    const blocks = parseMarkdownToBlocks(md);
    expect(blocks.map((b) => b.kind)).toEqual(['heading', 'text', 'heading', 'table']);
    expect(blocks[3].text).toContain('| Temperature | T | K |');

    const { parents, chunks } = buildParentAndChildChunks({
      documentId: 'doc-1',
      title: 'Physics 101',
      blocks,
    });

    expect(parents.length).toBe(1);
    expect(parents[0].headingPath).toBe('Chapter 1 > Table Summary');
    expect(parents[0].content).toContain('| Entropy | S | J/K |');
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    expect(chunks[0].content.startsWith('[Doc: Physics 101 > Chapter 1 > Table Summary]\n')).toBe(
      true,
    );
  });

  it('splits large documents into 1000-1500 token parents and 300-400 token children with breadcrumbs', () => {
    const longSentence =
      'Thermodynamic equilibrium occurs when macroscopic flows of matter and energy cease across system boundaries. ';
    const paragraph = longSentence.repeat(12); // ~320 tokens
    const blocks = [
      { kind: 'heading' as const, level: 1, text: 'Chapter 3', pageNumber: 1 },
      { kind: 'heading' as const, level: 2, text: 'Thermodynamics', pageNumber: 1 },
      ...Array.from({ length: 10 }, (_, idx) => ({
        kind: 'text' as const,
        text: `Section ${idx + 1}: ${paragraph}`,
        pageNumber: Math.floor(idx / 2) + 1,
      })),
    ];

    const { parents, chunks } = buildParentAndChildChunks({
      documentId: 'doc-2',
      title: 'Physics 101',
      blocks,
    });

    expect(parents.length).toBeGreaterThanOrEqual(2);
    for (const parent of parents) {
      expect(parent.tokenCount).toBeLessThanOrEqual(1550);
    }
    expect(chunks.length).toBeGreaterThan(parents.length);
    for (const chunk of chunks) {
      expect(chunk.breadcrumb).toBe('[Doc: Physics 101 > Chapter 3 > Thermodynamics]');
      expect(chunk.content.startsWith('[Doc: Physics 101 > Chapter 3 > Thermodynamics]\n')).toBe(
        true,
      );
      expect(estimateTokens(chunk.content)).toBeLessThanOrEqual(450);
    }
  });

  it('maps EdgeParse JSON pages, headings, tables, and bounding boxes', () => {
    const edgeParseJson = {
      pages: [
        {
          page_number: 4,
          elements: [
            { type: 'h1', text: 'Results' },
            { type: 'paragraph', text: 'Measured latency improved across all runs.', bbox: { x: 10, y: 20 } },
            {
              type: 'table',
              rows: [
                ['Run', 'Latency'],
                ['A', '120ms'],
              ],
            },
          ],
        },
      ],
    };

    const blocks = parseEdgeParseJsonToBlocks(edgeParseJson);
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toMatchObject({ kind: 'heading', level: 1, pageNumber: 4 });
    expect(blocks[1]).toMatchObject({ kind: 'text', pageNumber: 4, bbox: { x: 10, y: 20 } });
    expect(blocks[2].kind).toBe('table');
    expect(blocks[2].text).toContain('| Run | Latency |');
  });

  it('handles nested EdgeParse JSON shapes, arrays, and text spans', () => {
    const nestedJson = {
      document: {
        pages: [
          {
            pageNumber: 2,
            children: [
              { type: 'heading', level: 2, spans: [{ text: 'Incident ' }, { text: 'Summary' }] },
              { type: 'paragraph', lines: [{ text: 'Line one.' }, { text: 'Line two.' }] },
            ],
          },
        ],
      },
    };

    const blocks = parseEdgeParseJsonToBlocks(nestedJson);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ kind: 'heading', level: 2, text: 'Incident Summary', pageNumber: 2 });
    expect(blocks[1]).toMatchObject({ kind: 'text', text: 'Line one.\nLine two.', pageNumber: 2 });
  });

  it('returns empty parents and chunks for empty blocks', () => {
    const res = buildParentAndChildChunks({ documentId: 'empty', title: 'Empty', blocks: [] });
    expect(res.parents).toEqual([]);
    expect(res.chunks).toEqual([]);
  });

  it('strips NUL bytes (0x00) from EdgeParse JSON, Markdown, and chunk outputs', () => {
    const edgeParseJson = {
      pages: [
        {
          page_number: 1,
          elements: [
            { type: 'h1', text: 'Linear\u0000 Algebra' },
            { type: 'paragraph', text: 'Eigenvalues\u0000 and\u0000 eigenvectors.' },
            {
              type: 'table',
              rows: [
                ['Matrix\u0000', 'Trace'],
                ['A\u0000', 'tr(A)\u0000'],
              ],
            },
          ],
        },
      ],
    };

    const jsonBlocks = parseEdgeParseJsonToBlocks(edgeParseJson);
    const mdBlocks = parseMarkdownToBlocks('## Vector\u0000 Spaces\n\nBasis\u0000 vectors.');
    const combined = [...jsonBlocks, ...mdBlocks];

    const { parents, chunks } = buildParentAndChildChunks({
      documentId: 'ml-math',
      title: 'ML\u0000 Math',
      blocks: combined,
    });

    expect(parents.length).toBeGreaterThan(0);
    expect(chunks.length).toBeGreaterThan(0);

    for (const parent of parents) {
      expect(parent.headingPath).not.toContain('\u0000');
      expect(parent.content).not.toContain('\u0000');
    }
    for (const chunk of chunks) {
      expect(chunk.breadcrumb).not.toContain('\u0000');
      expect(chunk.content).not.toContain('\u0000');
    }
    expect(parents[0].headingPath).toContain('Linear Algebra');
    expect(parents[0].content).toContain('Eigenvalues and eigenvectors.');
    expect(parents[0].content).toContain('| Matrix | Trace |');
    expect(chunks[0].breadcrumb).toContain('[Doc: ML Math >');
  });
});

