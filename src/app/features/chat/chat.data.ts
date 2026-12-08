import type {
  ChatModelOption,
  ChatSourceLink,
  ChatSuggestionItem,
  ChatThread,
} from './chat.models';

export const CHAT_MODELS: readonly ChatModelOption[] = [];

export const CHAT_SUGGESTIONS: readonly ChatSuggestionItem[] = [];

export const INITIAL_CHAT_THREADS: readonly ChatThread[] = [
  {
    id: 'thread-default',
    title: 'New Chat',
    updatedAt: 'Just now',
    modelId: '',
    messages: [],
  },
];

export function buildSimulatedResponse(params: {
  prompt: string;
  modelName: string;
  webSearch: boolean;
  attachmentNames: readonly string[];
  variantIndex: number;
}): {
  reasoning: string;
  content: string;
  sources: readonly ChatSourceLink[];
} {
  const variantLabel = params.variantIndex > 0 ? ` (variation ${params.variantIndex + 1})` : '';
  const attachmentNote =
    params.attachmentNames.length > 0
      ? ` with ${params.attachmentNames.join(', ')}`
      : '';
  return {
    reasoning: `Simulated reasoning for ${params.modelName}${variantLabel}${attachmentNote}.`,
    content: `Simulated response from **${params.modelName}**${variantLabel}: ${params.prompt}`,
    sources: [],
  };
}
