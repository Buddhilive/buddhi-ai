import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Component, inject, PLATFORM_ID, viewChild } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { messagesToMarkdown } from '../../components/ui/conversation';
import { LkSidebarInset, LkSidebarProvider } from '../../components/ui/sidebar';
import { ChatStore } from './chat.store';
import { ChatSidebarComponent } from './components/chat-sidebar/chat-sidebar.component';

@Component({
  selector: 'app-chat-shell',
  imports: [RouterOutlet, LkSidebarInset, LkSidebarProvider, ChatSidebarComponent],
  host: {
    class: 'block h-svh w-full min-w-0',
  },
  template: `
    <lk-sidebar-provider
      class="h-svh min-h-0 overflow-hidden bg-background text-foreground"
    >
      <app-chat-sidebar
        [threads]="store.threads()"
        [activeThreadId]="store.activeThreadId()"
        (newChat)="onNewChat()"
        (selectThread)="onSelectThread($event)"
        (deleteThread)="onDeleteThread($event)"
        (exportThread)="exportThread($event)"
        (navigateHome)="closeMobileSidebar()"
      />

      <main lkSidebarInset class="h-full min-h-0 min-w-0 overflow-hidden">
        <router-outlet />
      </main>
    </lk-sidebar-provider>
  `,
})
export class ChatShellComponent {
  protected readonly store = inject(ChatStore);
  private readonly router = inject(Router);
  private readonly doc = inject(DOCUMENT);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly sidebarProvider = viewChild(LkSidebarProvider);

  protected onNewChat(): void {
    const thread = this.store.createNewChat();
    void this.router.navigate(['/app/chat', thread.id]);
    this.closeMobileSidebar();
  }

  protected onSelectThread(threadId: string): void {
    this.store.selectThread(threadId);
    void this.router.navigate(['/app/chat', threadId]);
    this.closeMobileSidebar();
  }

  protected onDeleteThread(threadId: string): void {
    const nextId = this.store.deleteThread(threadId);
    void this.router.navigate(['/app/chat', nextId], { replaceUrl: true });
    this.closeMobileSidebar();
  }

  protected exportThread(threadId: string): void {
    const thread = this.store.threads().find((t) => t.id === threadId);
    if (!thread || !this.isBrowser) return;
    const exportable = thread.messages.map((msg) => {
      if (msg.role === 'user') {
        return { role: 'User' as const, content: msg.content ?? '', timestamp: msg.timestamp };
      }
      const branches = msg.branches ?? [];
      const active = branches[msg.activeBranchIndex ?? 0] ?? branches[0];
      return {
        role: `Assistant (${this.store.modelNameFor(msg.modelId)})`,
        content: active?.content ?? msg.content ?? '',
        timestamp: msg.timestamp,
      };
    });
    const markdown = messagesToMarkdown(exportable);
    if (!markdown) return;
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = this.doc.createElement('a');
    link.href = url;
    link.download = `${thread.id}-transcript.md`;
    link.click();
    URL.revokeObjectURL(url);
  }

  protected closeMobileSidebar(): void {
    this.sidebarProvider()?.sidebar.setOpenMobile(false);
  }
}
