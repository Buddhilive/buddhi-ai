import type { OpenAlexWork } from '../search/openalex.types';

export type ChatThreadMode = 'chat' | 'research';

export type ResearchExecutionMode = 'auto' | 'guided';

export interface ResearchOptions {
  readonly yearFrom?: number | null;
  readonly yearTo?: number | null;
  readonly arxivOnly?: boolean;
  readonly maxPapers?: number;
  readonly extraKeywords?: readonly string[];
}

export const DEFAULT_RESEARCH_OPTIONS: ResearchOptions = {
  yearFrom: null,
  yearTo: null,
  arxivOnly: false,
  maxPapers: 8,
  extraKeywords: [],
};

export interface ResearchPaperCandidate {
  readonly id: string;
  readonly work: OpenAlexWork;
  readonly selected: boolean;
  readonly source: 'openalex' | 'kb';
  readonly embeddingScore?: number;
  readonly llmScore?: number;
  readonly rationale?: string;
}

export interface ResearchCheckpointState {
  readonly status: 'awaiting_confirmation' | 'confirmed';
  readonly extractedQueries: readonly string[];
  readonly candidates: readonly ResearchPaperCandidate[];
  readonly outlineMarkdown: string;
}

export interface ResearchThreadState {
  readonly executionMode: ResearchExecutionMode;
  readonly options: ResearchOptions;
  readonly originalQuery: string;
  readonly extractedQueries: readonly string[];
  readonly paperPool: readonly ResearchPaperCandidate[];
  readonly outlineMarkdown?: string;
  readonly checkpoint?: ResearchCheckpointState | null;
  readonly hasGeneratedReview: boolean;
}
