import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Component, inject, PLATFORM_ID, signal, viewChild } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { messagesToMarkdown } from '../../components/ui/conversation';
import { LkSidebarInset, LkSidebarProvider } from '../../components/ui/sidebar';
import { ChatDbService } from '../../services/chat-db.service';
import type { ChatThread } from './chat.models';
import { ChatStore } from './chat.store';
import { ChatSidebarComponent } from './components/chat-sidebar/chat-sidebar.component';
import {
  DeleteThreadAlertDialogComponent,
  type DeleteThreadTarget,
} from './components/delete-thread-alert-dialog/delete-thread-alert-dialog.component';
import {
  RenameThreadDialogComponent,
  type RenameThreadTarget,
} from './components/rename-thread-dialog/rename-thread-dialog.component';

@Component({
  selector: 'app-chat-shell',
  imports: [
    RouterOutlet,
    LkSidebarInset,
    LkSidebarProvider,
    ChatSidebarComponent,
    RenameThreadDialogComponent,
    DeleteThreadAlertDialogComponent,
  ],
  host: {
    class: 'block h-svh w-full min-w-0',
  },
  template: `
    <lk-sidebar-provider
      class="h-svh min-h-0 overflow-hidden bg-background text-foreground"
    >
      <app-chat-sidebar
        [threads]="store.threads()"
        [totalThreadCount]="store.totalThreadCount()"
        [activeThreadId]="store.activeThreadId()"
        (newChat)="onNewChat()"
        (selectThread)="onSelectThread($event)"
        (renameThread)="openRenameDialog($event)"
        (deleteThread)="openDeleteDialog($event)"
        (exportThread)="exportThread($event)"
        (navigateHome)="closeMobileSidebar()"
      />

      <main lkSidebarInset class="h-full min-h-0 min-w-0 overflow-hidden">
        <router-outlet />
      </main>
    </lk-sidebar-provider>

    <app-rename-thread-dialog
      [(open)]="renameDialogOpen"
      [thread]="renameTarget()"
      (confirmRename)="onConfirmRename($event)"
    />

    <app-delete-thread-alert-dialog
      [(open)]="deleteDialogOpen"
      [thread]="deleteTarget()"
      (confirmDelete)="onConfirmDelete($event)"
    />
  `,
})
export class ChatShellComponent {
  protected readonly store = inject(ChatStore);
  private readonly chatDb = inject(ChatDbService);
  private readonly router = inject(Router);
  private readonly doc = inject(DOCUMENT);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly sidebarProvider = viewChild(LkSidebarProvider);

  protected readonly renameDialogOpen = signal(false);
  protected readonly renameTarget = signal<RenameThreadTarget | null>(null);
  protected readonly deleteDialogOpen = signal(false);
  protected readonly deleteTarget = signal<DeleteThreadTarget | null>(null);

  protected onNewChat(): void {
    this.store.createNewChat();
    void this.router.navigate(['/app/chat']);
    this.closeMobileSidebar();
  }

  protected onSelectThread(threadId: string): void {
    void this.store.selectThread(threadId);
    void this.router.navigate(['/app/chat', threadId]);
    this.closeMobileSidebar();
  }

  protected openRenameDialog(thread: ChatThread): void {
    this.renameTarget.set({ id: thread.id, title: thread.title });
    this.renameDialogOpen.set(true);
  }

  protected onConfirmRename(event: { id: string; title: string }): void {
    void this.store.renameThread(event.id, event.title);
  }

  protected openDeleteDialog(thread: ChatThread): void {
    this.deleteTarget.set({ id: thread.id, title: thread.title });
    this.deleteDialogOpen.set(true);
  }

  protected async onConfirmDelete(threadId: string): Promise<void> {
    const wasActive = await this.store.deleteThread(threadId);
    if (wasActive) {
      void this.router.navigate(['/app/chat'], { replaceUrl: true });
    }
    this.closeMobileSidebar();
  }

  protected async exportThread(threadId: string): Promise<void> {
    if (!this.isBrowser) return;
    let thread = this.store.threads().find((t) => t.id === threadId);
    if (!thread || thread.messages.length === 0) {
      const loaded = await this.chatDb.getChatById(threadId);
      if (loaded) thread = loaded;
    }
    if (!thread || thread.messages.length === 0) return;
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
