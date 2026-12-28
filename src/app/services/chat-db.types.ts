import type { ChatThreadMode } from './research/research.models';

export interface ChatThreadSummary {
  readonly id: string;
  readonly title: string;
  readonly modelId: string;
  readonly mode?: ChatThreadMode;
  readonly updatedAtMs: number;
  readonly updatedAt: string;
  readonly messageCount: number;
}

export interface RecentChatsResult {
  readonly items: readonly ChatThreadSummary[];
  readonly totalCount: number;
  readonly hasMore: boolean;
}

export interface ChatHistoryQuery {
  readonly search?: string;
  readonly limit: number;
  readonly offset: number;
}

export interface ChatHistoryPage {
  readonly items: readonly ChatThreadSummary[];
  readonly totalCount: number;
}
