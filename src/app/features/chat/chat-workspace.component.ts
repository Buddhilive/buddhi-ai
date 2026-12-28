import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Component, effect, inject, input, PLATFORM_ID, signal } from '@angular/core';
import { Router } from '@angular/router';
import { messagesToMarkdown } from '../../components/ui/conversation';
import type { PromptSubmitMessage } from '../../components/ui/prompt-input';
import { LkTabs, LkTabsContent, LkTabsList, LkTabsTrigger } from '../../components/ui/tabs';
import {
  generateBibTeX,
  generateReviewMarkdown,
} from '../../services/research/litllm-bibtex.utils';
import { ChatStore } from './chat.store';
import { ChatHeaderComponent } from './components/chat-header/chat-header.component';
import { ChatMessageThreadComponent } from './components/chat-message-thread/chat-message-thread.component';
import { ChatPromptInputComponent } from './components/chat-prompt-input/chat-prompt-input.component';
import { ChatTracePanelComponent } from './components/chat-trace-panel/chat-trace-panel.component';

@Component({
  selector: 'app-chat-workspace',
  imports: [
    ChatHeaderComponent,
    ChatMessageThreadComponent,
    ChatPromptInputComponent,
    ChatTracePanelComponent,
    LkTabs,
    LkTabsContent,
    LkTabsList,
    LkTabsTrigger,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-1 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header [threadTitle]="store.activeThread().title" />

    <lk-tabs
      [value]="activeTab()"
      (valueChange)="onTabChange($event)"
      class="min-h-0 flex-1 gap-0"
    >
      <div class="flex shrink-0 items-center border-b border-border px-4">
        <lk-tabs-list variant="line" class="h-10" aria-label="Chat workspace views">
          <button lkTabsTrigger value="chat" data-testid="workspace-tab-chat" class="px-3">
            Chat
          </button>
          <button lkTabsTrigger value="trace" data-testid="workspace-tab-trace" class="px-3">
            Trace
          </button>
        </lk-tabs-list>
      </div>

      <lk-tabs-content value="chat" class="flex min-h-0 flex-1 flex-col rounded-none">
        <app-chat-message-thread
          [messages]="store.activeThread().messages"
          [models]="store.models()"
          [fallbackModelName]="store.activeModel()?.name ?? 'Local AI'"
          [copiedMessageId]="store.copiedMessageId()"
          [copiedBibTeXMessageId]="copiedBibTeXMessageId()"
          [isStreaming]="store.chatStatus() === 'streaming'"
          [isSwitching]="store.isSwitchingEngine()"
          [mode]="store.activeMode()"
          [researchExecutionMode]="store.researchExecutionMode()"
          [researchOptions]="store.researchOptions()"
          (branchChange)="store.setMessageBranch($event.messageId, $event.branchIndex)"
          (copyBranch)="store.copyBranchContent($event.messageId, $event.content)"
          (regenerate)="store.regenerateResponse($event)"
          (modeChange)="store.setDraftMode($event)"
          (researchExecutionModeChange)="store.setResearchExecutionMode($event)"
          (researchOptionsChange)="store.updateResearchOptions($event)"
          (confirmCheckpoint)="
            store.confirmResearchCheckpoint(
              $event.messageId,
              $event.branchId,
              $event.selectedPaperIds,
              $event.outlineMarkdown
            )
          "
          (copyBibTeX)="handleCopyBibTeX($event)"
          (exportReviewMarkdown)="handleExportReviewMarkdown($event)"
        />

        @if (activeTab() === 'chat') {
          <app-chat-prompt-input
            [models]="store.models()"
            [selectedModel]="store.activeModel()"
            [activeThreadKey]="store.activeThreadId()"
            [isResearchMode]="store.isResearchMode()"
            [modelSupportsReasoning]="store.modelSupportsReasoning()"
            [reasoningEnabled]="store.effectiveReasoningEnabled()"
            [ragEnabled]="store.effectiveRagEnabled()"
            [searchEnabled]="store.effectiveSearchEnabled()"
            [hasKnowledgeDocs]="store.hasKnowledgeDocs()"
            [status]="store.chatStatus()"
            [isSwitching]="store.isSwitchingEngine()"
            [switchingMessage]="store.switchingEngineMessage()"
            [isCompacting]="store.isCompacting()"
            [compactionMessage]="store.compactionMessage()"
            [contextUsedTokens]="store.contextUsage().totalTokens"
            [contextMaxTokens]="8000"
            [contextUsage]="store.contextUsage()"
            [suggestions]="store.isResearchMode() ? [] : store.suggestions"
            (submitPrompt)="handlePromptSubmit($event)"
            (stopStreaming)="store.stopStreaming()"
            (selectSuggestion)="handleSuggestion($event)"
            (selectModel)="store.selectModel($event)"
            (toggleReasoning)="store.toggleReasoning()"
            (toggleRag)="store.toggleRag()"
            (toggleSearch)="store.toggleSearch()"
          />
        }
      </lk-tabs-content>

      <lk-tabs-content value="trace" class="flex min-h-0 flex-1 flex-col rounded-none">
        <app-chat-trace-panel
          [traces]="store.activeThread().traces ?? []"
          [isStreaming]="store.chatStatus() === 'streaming'"
        />
      </lk-tabs-content>
    </lk-tabs>
  `,
})
export class ChatWorkspaceComponent {
  readonly id = input<string | undefined>(undefined);
  protected readonly activeTab = signal<'chat' | 'trace'>('chat');
  protected readonly copiedBibTeXMessageId = signal<string | null>(null);

  protected readonly store = inject(ChatStore);
  private readonly router = inject(Router);
  private readonly doc = inject(DOCUMENT);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  constructor() {
    effect(() => {
      const routeId = this.id();
      if (!routeId) {
        if (this.store.activeThreadId() !== null) {
          this.store.createNewChat();
        }
        return;
      }
      if (!this.store.isHistoryLoaded()) return;

      void this.store.selectThread(routeId).then((found) => {
        if (!found) {
          void this.router.navigate(['/app/chat'], { replaceUrl: true });
        }
      });
    });
  }

  protected onTabChange(nextTab: string): void {
    this.activeTab.set(nextTab === 'trace' ? 'trace' : 'chat');
  }

  protected onNewChat(): void {
    this.store.createNewChat();
    void this.router.navigate(['/app/chat']);
  }

  protected handlePromptSubmit(message: PromptSubmitMessage): void {
    this.store.sendMessage(message.text, message.files);
  }

  protected handleSuggestion(prompt: string): void {
    this.store.sendMessage(prompt, []);
  }

  protected handleCopyBibTeX(messageId: string): void {
    const thread = this.store.activeThread();
    const papers = (thread.researchState?.paperPool ?? []).filter((p) => p.selected);
    const pool = papers.length > 0 ? papers : (thread.researchState?.paperPool ?? []);
    if (pool.length === 0) return;

    const bibtex = generateBibTeX(pool);
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(bibtex);
    }
    this.copiedBibTeXMessageId.set(messageId);
    setTimeout(() => {
      if (this.copiedBibTeXMessageId() === messageId) {
        this.copiedBibTeXMessageId.set(null);
      }
    }, 1600);
  }

  protected handleExportReviewMarkdown(messageId: string): void {
    if (!this.isBrowser) return;
    const thread = this.store.activeThread();
    const msg = thread.messages.find((m) => m.id === messageId);
    const branch = msg?.branches?.[msg.activeBranchIndex ?? 0] ?? msg?.branches?.[0];
    if (!branch?.content) return;

    const papers = (thread.researchState?.paperPool ?? []).filter((p) => p.selected);
    const pool = papers.length > 0 ? papers : (thread.researchState?.paperPool ?? []);
    const markdown = generateReviewMarkdown(thread.title, branch.content, pool);

    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = this.doc.createElement('a');
    link.href = url;
    link.download = `${thread.id}-literature-review.md`;
    link.click();
    URL.revokeObjectURL(url);
  }

  protected downloadTranscript(): void {
    const markdown = messagesToMarkdown(this.store.exportableMessages());
    if (!this.isBrowser || !markdown) return;
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = this.doc.createElement('a');
    link.href = url;
    link.download = `${this.store.activeThread().id}-transcript.md`;
    link.click();
    URL.revokeObjectURL(url);
  }
}
