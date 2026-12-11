import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Component, effect, inject, input, PLATFORM_ID } from '@angular/core';
import { Router } from '@angular/router';
import { messagesToMarkdown } from '../../components/ui/conversation';
import type { PromptSubmitMessage } from '../../components/ui/prompt-input';
import { ChatStore } from './chat.store';
import { ChatHeaderComponent } from './components/chat-header/chat-header.component';
import { ChatMessageThreadComponent } from './components/chat-message-thread/chat-message-thread.component';
import { ChatPromptInputComponent } from './components/chat-prompt-input/chat-prompt-input.component';

@Component({
  selector: 'app-chat-workspace',
  imports: [ChatHeaderComponent, ChatMessageThreadComponent, ChatPromptInputComponent],
  host: {
    class: 'flex h-full min-h-0 flex-1 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header [threadTitle]="store.activeThread().title" />

    <app-chat-message-thread
      [messages]="store.activeThread().messages"
      [models]="store.models()"
      [fallbackModelName]="store.activeModel()?.name ?? 'Local AI'"
      [copiedMessageId]="store.copiedMessageId()"
      [isStreaming]="store.chatStatus() === 'streaming'"
      [isSwitching]="store.isSwitchingEngine()"
      (branchChange)="store.setMessageBranch($event.messageId, $event.branchIndex)"
      (copyBranch)="store.copyBranchContent($event.messageId, $event.content)"
      (regenerate)="store.regenerateResponse($event)"
    />

    <app-chat-prompt-input
      [models]="store.models()"
      [selectedModel]="store.activeModel()"
      [activeThreadKey]="store.activeThreadId()"
      [reasoningEnabled]="store.reasoningEnabled()"
      [ragEnabled]="store.ragEnabled()"
      [hasKnowledgeDocs]="store.hasKnowledgeDocs()"
      [status]="store.chatStatus()"
      [isSwitching]="store.isSwitchingEngine()"
      [switchingMessage]="store.switchingEngineMessage()"
      [isCompacting]="store.isCompacting()"
      [compactionMessage]="store.compactionMessage()"
      [contextUsedTokens]="store.contextUsage().totalTokens"
      [contextMaxTokens]="8000"
      [contextUsage]="store.contextUsage()"
      [suggestions]="store.suggestions"
      (submitPrompt)="handlePromptSubmit($event)"
      (stopStreaming)="store.stopStreaming()"
      (selectSuggestion)="handleSuggestion($event)"
      (selectModel)="store.selectModel($event)"
      (toggleReasoning)="store.toggleReasoning()"
      (toggleRag)="store.toggleRag()"
    />
  `,
})
export class ChatWorkspaceComponent {
  readonly id = input<string | undefined>(undefined);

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
