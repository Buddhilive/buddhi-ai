import type {
  ChatModelOption,
  ChatSourceLink,
  ChatSuggestionItem,
  ChatThread,
} from './chat.models';

export const CHAT_MODELS: readonly ChatModelOption[] = [
  {
    id: 'gemini-2.5-pro',
    name: 'Gemini 2.5 Pro',
    provider: 'google',
    group: 'Google',
    summary: 'Deep reasoning & coding',
    shortcut: '⌘1',
  },
  {
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    provider: 'google',
    group: 'Google',
    summary: 'Low-latency multimodal',
    shortcut: '⌘2',
  },
  {
    id: 'claude-sonnet-4',
    name: 'Claude Sonnet 4',
    provider: 'anthropic',
    group: 'Anthropic',
    summary: 'Structured synthesis',
    shortcut: '⌘3',
  },
  {
    id: 'gpt-4o',
    name: 'GPT-4o',
    provider: 'openai',
    group: 'OpenAI',
    summary: 'General-purpose omni',
    shortcut: '⌘4',
  },
  {
    id: 'deepseek-r1',
    name: 'DeepSeek R1',
    provider: 'deepseek',
    group: 'DeepSeek',
    summary: 'Step-by-step reasoning',
    shortcut: '⌘5',
  },
];

export const CHAT_SUGGESTIONS: readonly ChatSuggestionItem[] = [
  {
    label: 'Summarize a research paper',
    prompt: 'Outline a structured 3-pass reading workflow for dense academic papers.',
  },
  {
    label: 'Compare local AI inference',
    prompt: 'Compare WebGPU vs WASM for running quantized language models in the browser.',
  },
  {
    label: 'Design a citation graph',
    prompt: 'How should we model bidirectional citations and claim links for local PDFs?',
  },
  {
    label: 'Explain Angular 22 signals',
    prompt: 'How do signal(), computed(), and linkedSignal() work together in Angular 22?',
  },
];

export const INITIAL_CHAT_THREADS: readonly ChatThread[] = [
  {
    id: 'thread-welcome-buddhi',
    title: 'Client-side AI research workspace',
    updatedAt: 'Just now',
    modelId: 'gemini-2.5-pro',
    messages: [
      {
        id: 'msg-1',
        role: 'user',
        timestamp: '10:14 AM',
        content:
          'How should we structure a privacy-first, client-side AI research workspace with reasoning traces and response branching?',
        attachments: [
          {
            id: 'att-seed-1',
            filename: 'research-architecture.md',
            mediaType: 'text/markdown',
            size: 4280,
          },
        ],
      },
      {
        id: 'msg-2',
        role: 'assistant',
        timestamp: '10:14 AM',
        modelId: 'gemini-2.5-pro',
        activeBranchIndex: 0,
        feedback: null,
        branches: [
          {
            id: 'branch-1a',
            reasoning:
              '1. Inspect `research-architecture.md` and separate UI presentation from model transport.\n2. Pair `LkConversation` for sticky auto-scroll with `LkMessageBranch` to support multi-version responses (`1 of N`).\n3. Render thinking steps inside `LkReasoning`, grounded citations inside `LkSources`, and Markdown + Shiki code via `LkMessageResponse`.',
            reasoningDuration: 3,
            isReasoningStreaming: false,
            sources: [
              {
                title: 'Angular Signals — Reactive State Guide',
                href: 'https://angular.dev/guide/signals',
              },
              {
                title: 'WebGPU — Browser ML Acceleration',
                href: 'https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API',
              },
            ],
            content: `Compose \`ChatShellComponent\`, \`ChatMessageThreadComponent\`, and \`ChatPromptInputComponent\` around a signal-backed \`ChatStore\`. Each assistant turn owns an array of response branches so you can regenerate alternatives without losing prior answers.

\`\`\`ts
export interface ChatResponseProvider {
  streamResponse(request: ChatResponseRequest, callbacks: ChatResponseCallbacks): () => void;
}
\`\`\`

### Key building blocks

- **Auto-scrolling log**: \`<lk-conversation>\` tracks scroll position and reveals \`<button lkConversationScrollButton>\` when scrolling upward.
- **Collapsible reasoning**: \`<lk-reasoning>\` opens automatically while thinking and collapses with elapsed duration once finished.
- **Grounded citations**: \`<lk-sources>\` lists cited references cleanly above the response body.
- **Pluggable AI transport**: \`CHAT_RESPONSE_PROVIDER\` isolates inference so local WebGPU/WASM or API models drop in cleanly later.`,
            isStreaming: false,
          },
          {
            id: 'branch-1b',
            reasoning:
              'Alternative perspective: emphasize URL-synced thread routing (`/app/chat/:id`) alongside signal-driven state.',
            reasoningDuration: 2,
            isReasoningStreaming: false,
            sources: [
              {
                title: 'Angular Router — Component Input Binding',
                href: 'https://angular.dev/guide/routing/common-router-tasks',
              },
            ],
            content: `Binding \`/app/chat/:id\` directly to \`ChatWorkspaceComponent\` lets deep links, browser back/forward navigation, and sidebar selection stay synchronized with \`ChatStore\`.

1. Navigating to \`/app/chat/:id\` activates the matching thread.
2. Creating a new chat navigates to \`/app/chat/<new-id>\`.
3. Deleting the active thread navigates cleanly to the next available thread or \`/app/chat\`.`,
            isStreaming: false,
          },
        ],
      },
    ],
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
  sources: readonly ChatSourceLink[];
  content: string;
} {
  const lower = params.prompt.toLowerCase();
  const hasAttachments = params.attachmentNames.length > 0;
  const attachmentNote = hasAttachments
    ? `Reviewing attached file(s): ${params.attachmentNames.join(', ')}.\n`
    : '';

  const webSources: readonly ChatSourceLink[] = params.webSearch
    ? [
        { title: 'Angular 22 Documentation', href: 'https://angular.dev' },
        { title: 'MDN WebGPU API Reference', href: 'https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API' },
      ]
    : [];

  if (lower.includes('signal') || lower.includes('angular')) {
    return {
      reasoning: `${attachmentNote}Analyzing Angular 22 signal primitives (signal, computed, linkedSignal) for reactive chat state.`,
      sources: webSources,
      content: `In **Angular 22**, signals provide fine-grained reactivity without manual RxJS subscriptions:

\`\`\`ts
const count = signal(2);
const doubled = computed(() => count() * 2);
const editable = linkedSignal(() => doubled());
\`\`\`

For \`BuddhiAI\`, this keeps streaming message buffers, active branches, and scroll state deterministic.${hasAttachments ? `\n\nIncluded context from **${params.attachmentNames.join(', ')}**.` : ''}`,
    };
  }

  if (params.variantIndex % 2 === 1) {
    return {
      reasoning: `${attachmentNote}Generating an alternative response branch for "${params.prompt.slice(0, 72)}" using ${params.modelName}${params.webSearch ? ' with web search grounding' : ''}.`,
      sources: webSources,
      content: `Here is an alternative structured breakdown from **${params.modelName}**:

- **Prompt**: ${params.prompt}
- **Grounding**: ${params.webSearch ? 'Web search enabled with cited references above.' : 'Direct synthesis without external search.'}
${hasAttachments ? `- **Attachments**: ${params.attachmentNames.join(', ')}\n` : ''}
Use the branch selector (\`< 1 of 2 >\`) below to compare this variation side by side with the original answer.`,
    };
  }

  return {
    reasoning: `${attachmentNote}Parsing intent for "${params.prompt.slice(0, 72)}". Formatting structured Markdown response${params.webSearch ? ' with grounded sources' : ''} for ${params.modelName}.`,
    sources: webSources,
    content: `Response from **${params.modelName}** for: *"${params.prompt}"*

### Summary

- **Modular UI**: Segregated into sidebar, header, message thread, and prompt input components.
- **Search grounding**: ${params.webSearch ? 'Web search is **active** — cited references appear in the sources tray above.' : 'Web search is currently **off**. Toggle **Search** in the prompt toolbar to include citations.'}
${hasAttachments ? `- **Attachments processed**: ${params.attachmentNames.map((n) => `\`${n}\``).join(', ')}\n` : ''}
You can copy this response, click **Regenerate** to stream another branch, or continue the thread below.`,
  };
}
