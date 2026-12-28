import { describe, expect, it } from 'vitest';
import {
  buildFallbackOutline,
  parseExtractedKeywords,
  parseRerankScores,
} from './litllm-prompts';
import type { ResearchPaperCandidate } from './research.models';

describe('litllm-prompts', () => {
  describe('parseExtractedKeywords', () => {
    it('parses valid JSON queries and merges extra keywords', () => {
      const raw = '```json\n{"queries": ["retrieval augmented generation", "literature review llm"]}\n```';
      const result = parseExtractedKeywords(raw, 'fallback topic', ['openalex search']);
      expect(result).toEqual([
        'retrieval augmented generation',
        'literature review llm',
        'openalex search',
      ]);
    });

    it('falls back to bulleted lines when model ignores JSON format', () => {
      const raw = '- neural information retrieval\n- citation grounded generation\n';
      const result = parseExtractedKeywords(raw, 'fallback topic');
      expect(result).toEqual([
        'neural information retrieval',
        'citation grounded generation',
      ]);
    });

    it('falls back to user query when response is empty', () => {
      const result = parseExtractedKeywords('', 'Sparse attention mechanisms in transformers');
      expect(result).toEqual(['Sparse attention mechanisms in transformers']);
    });
  });

  describe('parseRerankScores', () => {
    it('extracts valid 1-based rankings and clamps scores to [1, 10]', () => {
      const raw = JSON.stringify({
        rankings: [
          { index: 1, score: 9.5, rationale: 'Directly addresses RAG evaluation.' },
          { index: 2, score: 14, rationale: 'Core benchmark paper.' },
          { index: 99, score: 5, rationale: 'Out of bounds index.' },
        ],
      });
      const map = parseRerankScores(raw, 3);
      expect(map.size).toBe(2);
      expect(map.get(0)).toEqual({
        index: 0,
        score: 9.5,
        rationale: 'Directly addresses RAG evaluation.',
      });
      expect(map.get(1)?.score).toBe(10);
    });

    it('returns empty map on malformed output', () => {
      expect(parseRerankScores('not json at all', 5).size).toBe(0);
    });
  });

  describe('buildFallbackOutline', () => {
    it('references selected citation keys', () => {
      const papers: ResearchPaperCandidate[] = [
        {
          id: 'w1',
          selected: true,
          source: 'openalex',
          work: {
            id: 'w1',
            title: 'Paper One',
            authors: [{ displayName: 'Alice Smith', lastName: 'Smith' }],
            year: 2024,
            venue: 'ACL',
            citedByCount: 40,
            url: 'https://doi.org/10.1000/1',
            doi: '10.1000/1',
            abstract: 'Abstract 1',
            baseCitationKey: 'Smith, 2024',
            citationKey: 'Smith, 2024',
          },
        },
      ];
      const outline = buildFallbackOutline(papers);
      expect(outline).toContain('[Smith, 2024]');
    });
  });
});
