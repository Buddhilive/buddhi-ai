import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  LucideMessageCircle,
  LucideMessageSquare,
  LucideMoreHorizontal,
  LucidePencil,
  LucidePlus,
  LucideSearch,
  LucideTrash2,
} from '@lucide/angular';
import { LkButton } from '../../components/ui/button';
import {
  LkDropdownMenuContent,
  LkDropdownMenuItem,
  LkDropdownMenuSeparator,
  LkDropdownMenuTrigger,
} from '../../components/ui/dropdown-menu';
import { LkIcon } from '../../components/ui/icon/icon';
import { LkInput } from '../../components/ui/input';
import {
  LkPagination,
  LkPaginationContent,
  LkPaginationItem,
  LkPaginationLink,
  LkPaginationNext,
  LkPaginationPrevious,
} from '../../components/ui/pagination';
import { ChatDbService } from '../../services/chat-db.service';
import type { ChatThreadSummary } from '../../services/chat-db.types';
import { ChatStore } from '../chat/chat.store';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';
import {
  DeleteThreadAlertDialogComponent,
  type DeleteThreadTarget,
} from '../chat/components/delete-thread-alert-dialog/delete-thread-alert-dialog.component';
import {
  RenameThreadDialogComponent,
  type RenameThreadTarget,
} from '../chat/components/rename-thread-dialog/rename-thread-dialog.component';

const PAGE_SIZE = 20;

@Component({
  selector: 'app-history-page',
  imports: [
    RouterLink,
    ChatHeaderComponent,
    RenameThreadDialogComponent,
    DeleteThreadAlertDialogComponent,
    LkButton,
    LkDropdownMenuContent,
    LkDropdownMenuItem,
    LkDropdownMenuSeparator,
    LkDropdownMenuTrigger,
    LkIcon,
    LkInput,
    LkPagination,
    LkPaginationContent,
    LkPaginationItem,
    LkPaginationLink,
    LkPaginationNext,
    LkPaginationPrevious,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header threadTitle="Chat History" />

    <div class="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div class="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 class="text-2xl font-semibold tracking-tight">Chat History</h1>
            <p class="mt-1 text-sm text-muted-foreground">
              Search, rename, or manage your saved local conversations.
            </p>
          </div>
          <a lkButton routerLink="/app/chat" class="gap-1.5">
            <lk-icon [icon]="PlusIcon" class="size-4" />
            <span>New</span>
          </a>
        </div>

        <div class="relative">
          <lk-icon
            [icon]="SearchIcon"
            class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            lkInput
            type="search"
            aria-label="Search chat history"
            placeholder="Search conversations by title or message content..."
            class="pl-9"
            [value]="searchQuery()"
            (input)="onSearchInput($event)"
          />
        </div>

        <p class="sr-only" aria-live="polite">
          {{ totalCount() }} conversations found. Page {{ currentPage() }} of {{ totalPages() }}.
        </p>

        @if (isLoading() && items().length === 0) {
          <div class="rounded-lg border border-border p-8 text-center text-sm text-muted-foreground">
            Loading chat history...
          </div>
        } @else if (items().length === 0) {
          <div class="rounded-lg border border-dashed border-border p-8 text-center">
            <p class="text-sm font-medium">No conversations found</p>
            <p class="mt-1 text-xs text-muted-foreground">
              @if (searchQuery().trim()) {
                Try adjusting your search query.
              } @else {
                Start a new chat to see your saved history here.
              }
            </p>
          </div>
        } @else {
          <ul class="divide-y divide-border rounded-lg border border-border bg-card">
            @for (item of items(); track item.id) {
              <li class="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/40">
                <button
                  type="button"
                  class="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-ring"
                  (click)="openChat(item.id)"
                >
                  <lk-icon [icon]="MessageCircleIcon" class="size-4 shrink-0 text-muted-foreground" />
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2">
                      <p class="truncate text-sm font-medium text-foreground">{{ item.title }}</p>
                      @if (item.mode === 'research') {
                        <span class="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                          Research
                        </span>
                      }
                    </div>
                    <p class="text-xs text-muted-foreground">
                      {{ item.messageCount }} {{ item.messageCount === 1 ? 'message' : 'messages' }} ·
                      {{ item.updatedAt }}
                    </p>
                  </div>
                </button>

                <button
                  lkButton
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  [lkDropdownMenuTrigger]="itemMenu"
                  aria-label="Chat options"
                >
                  <lk-icon [icon]="MoreIcon" class="size-4" />
                </button>

                <ng-template #itemMenu>
                  <lk-dropdown-menu-content class="w-44 rounded-lg">
                    <button type="button" lkDropdownMenuItem (click)="openChat(item.id)">
                      <lk-icon [icon]="MessageSquareIcon" class="size-4 text-muted-foreground" />
                      <span>Open Chat</span>
                    </button>
                    <button type="button" lkDropdownMenuItem (click)="openRenameDialog(item)">
                      <lk-icon [icon]="PencilIcon" class="size-4 text-muted-foreground" />
                      <span>Rename</span>
                    </button>
                    <lk-dropdown-menu-separator />
                    <button
                      type="button"
                      lkDropdownMenuItem
                      variant="destructive"
                      (click)="openDeleteDialog(item)"
                    >
                      <lk-icon [icon]="Trash2Icon" class="size-4" />
                      <span>Delete</span>
                    </button>
                  </lk-dropdown-menu-content>
                </ng-template>
              </li>
            }
          </ul>
        }

        @if (totalPages() > 1) {
          <lk-pagination ariaLabel="Chat history pagination">
            <ul lkPaginationContent>
              <li lkPaginationItem>
                <button
                  lkPaginationPrevious
                  type="button"
                  [disabled]="currentPage() <= 1"
                  (click)="goToPage(currentPage() - 1)"
                >
                  Previous
                </button>
              </li>

              @for (page of pageNumbers(); track page) {
                <li lkPaginationItem>
                  <button
                    lkPaginationLink
                    type="button"
                    [isActive]="page === currentPage()"
                    (click)="goToPage(page)"
                  >
                    {{ page }}
                  </button>
                </li>
              }

              <li lkPaginationItem>
                <button
                  lkPaginationNext
                  type="button"
                  [disabled]="currentPage() >= totalPages()"
                  (click)="goToPage(currentPage() + 1)"
                >
                  Next
                </button>
              </li>
            </ul>
          </lk-pagination>
        }
      </div>
    </div>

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
export class HistoryPageComponent implements OnInit {
  private readonly chatDb = inject(ChatDbService);
  private readonly store = inject(ChatStore);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly items = signal<readonly ChatThreadSummary[]>([]);
  protected readonly totalCount = signal<number>(0);
  protected readonly currentPage = signal<number>(1);
  protected readonly searchQuery = signal<string>('');
  protected readonly isLoading = signal<boolean>(false);

  protected readonly renameDialogOpen = signal(false);
  protected readonly renameTarget = signal<RenameThreadTarget | null>(null);
  protected readonly deleteDialogOpen = signal(false);
  protected readonly deleteTarget = signal<DeleteThreadTarget | null>(null);

  protected readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.totalCount() / PAGE_SIZE)),
  );
  protected readonly pageNumbers = computed(() => {
    const total = this.totalPages();
    return Array.from({ length: total }, (_, idx) => idx + 1);
  });

  protected readonly SearchIcon = LucideSearch;
  protected readonly PlusIcon = LucidePlus;
  protected readonly MessageCircleIcon = LucideMessageCircle;
  protected readonly MessageSquareIcon = LucideMessageSquare;
  protected readonly MoreIcon = LucideMoreHorizontal;
  protected readonly PencilIcon = LucidePencil;
  protected readonly Trash2Icon = LucideTrash2;

  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.searchTimer !== null) {
        clearTimeout(this.searchTimer);
      }
    });
  }

  ngOnInit(): void {
    void this.loadPage(1);
  }

  protected onSearchInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.searchQuery.set(value);
    if (this.searchTimer !== null) {
      clearTimeout(this.searchTimer);
    }
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      void this.loadPage(1);
    }, 180);
  }

  protected goToPage(page: number): void {
    const clamped = Math.max(1, Math.min(page, this.totalPages()));
    if (clamped === this.currentPage() && this.items().length > 0) return;
    void this.loadPage(clamped);
  }

  protected openChat(chatId: string): void {
    void this.store.selectThread(chatId);
    void this.router.navigate(['/app/chat', chatId]);
  }

  protected openRenameDialog(item: ChatThreadSummary): void {
    this.renameTarget.set({ id: item.id, title: item.title });
    this.renameDialogOpen.set(true);
  }

  protected async onConfirmRename(event: { id: string; title: string }): Promise<void> {
    await this.store.renameThread(event.id, event.title);
    await this.loadPage(this.currentPage());
  }

  protected openDeleteDialog(item: ChatThreadSummary): void {
    this.deleteTarget.set({ id: item.id, title: item.title });
    this.deleteDialogOpen.set(true);
  }

  protected async onConfirmDelete(chatId: string): Promise<void> {
    await this.store.deleteThread(chatId);
    const nextTotal = Math.max(0, this.totalCount() - 1);
    const maxPage = Math.max(1, Math.ceil(nextTotal / PAGE_SIZE));
    const targetPage = Math.min(this.currentPage(), maxPage);
    await this.loadPage(targetPage);
  }

  private async loadPage(page: number): Promise<void> {
    this.isLoading.set(true);
    try {
      const offset = (page - 1) * PAGE_SIZE;
      const result = await this.chatDb.queryChatHistory({
        search: this.searchQuery(),
        limit: PAGE_SIZE,
        offset,
      });
      this.items.set(result.items);
      this.totalCount.set(result.totalCount);
      this.currentPage.set(page);
    } finally {
      this.isLoading.set(false);
    }
  }
}
