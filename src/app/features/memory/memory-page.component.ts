import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideBrain,
  LucidePlus,
  LucideRefreshCw,
  LucideSearch,
  LucideTrash2,
} from '@lucide/angular';
import { LkIcon } from '../../components/ui/icon/icon';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';
import { MemoryService } from '../../services/memory/memory.service';
import type { ArchivalMemoryEntry, CoreMemoryBlock } from '../../services/memory/memory.types';
import { SettingsService } from '../../services/settings.service';
import { LkToastService } from '../../services/toast.service';

@Component({
  selector: 'app-memory-page',
  imports: [FormsModule, LkIcon, ChatHeaderComponent],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header threadTitle="Memory" />

    <div class="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
      <div class="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <header class="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div class="flex items-start gap-3">
          <div class="flex size-10 items-center justify-center rounded-lg border border-border bg-muted/50">
            <lk-icon [icon]="BrainIcon" size="md" />
          </div>
          <div>
            <h1 class="text-xl font-semibold tracking-tight text-foreground">MemGPT Memory</h1>
            <p class="mt-0.5 text-sm text-muted-foreground">
              OS-style Core, Recall, and Archival memory stored locally in PGlite + pgvector.
            </p>
          </div>
        </div>

        <label class="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-xs font-medium">
          <input
            type="checkbox"
            [ngModel]="settings.memGpt().enabled"
            (ngModelChange)="toggleMemGpt($event)"
            class="size-4 accent-primary"
          />
          <span>Enable MemGPT Mode</span>
        </label>
      </header>

      <section class="grid gap-3 sm:grid-cols-4">
        <div class="rounded-lg border border-border bg-card p-3">
          <p class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Core Blocks</p>
          <p class="mt-1 text-2xl font-semibold tabular-nums">{{ memory.stats().coreBlockCount }}</p>
        </div>
        <div class="rounded-lg border border-border bg-card p-3">
          <p class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Recall Messages</p>
          <p class="mt-1 text-2xl font-semibold tabular-nums">{{ memory.stats().recallMessageCount }}</p>
        </div>
        <div class="rounded-lg border border-border bg-card p-3">
          <p class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Archival Entries</p>
          <p class="mt-1 text-2xl font-semibold tabular-nums">{{ memory.stats().archivalEntryCount }}</p>
        </div>
        <div class="rounded-lg border border-border bg-card p-3">
          <p class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Pending Vectors</p>
          <div class="mt-1 flex items-center justify-between">
            <p class="text-2xl font-semibold tabular-nums">{{ memory.stats().pendingEmbeddingCount }}</p>
            <button
              type="button"
              (click)="backfill()"
              [disabled]="memory.isBackfilling() || memory.stats().pendingEmbeddingCount === 0"
              class="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] font-medium hover:bg-muted disabled:opacity-50"
            >
              <lk-icon [icon]="RefreshIcon" size="xs" [class.animate-spin]="memory.isBackfilling()" />
              Index
            </button>
          </div>
        </div>
      </section>

      <section class="flex flex-col gap-3">
        <h2 class="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Core Memory (Always in Context)
        </h2>
        <div class="grid gap-4 md:grid-cols-2">
          @for (block of coreBlocks(); track block.id) {
            <div class="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
              <div class="flex items-center justify-between">
                <span class="font-mono text-xs font-semibold uppercase text-foreground">
                  {{ block.label }}
                </span>
                <span class="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {{ blockDrafts()[block.label]?.length ?? block.content.length }} / {{ block.charLimit }}
                </span>
              </div>
              <textarea
                rows="4"
                [maxlength]="block.charLimit"
                [ngModel]="blockDrafts()[block.label] ?? block.content"
                (ngModelChange)="updateDraft(block.label, $event)"
                placeholder="Write persistent {{ block.label }} facts here..."
                class="w-full rounded-md border border-border bg-background p-2.5 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              ></textarea>
              <div class="flex justify-end">
                <button
                  type="button"
                  (click)="saveCoreBlock(block)"
                  class="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
                >
                  Save {{ block.label }}
                </button>
              </div>
            </div>
          }
        </div>
      </section>

      <section class="flex flex-col gap-3">
        <h2 class="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Guardrails & Thresholds
        </h2>
        <div class="grid gap-4 rounded-lg border border-border bg-card p-4 sm:grid-cols-3">
          <label class="flex flex-col gap-1 text-xs">
            <span class="font-medium text-foreground">Max Context Tokens</span>
            <input
              type="number"
              min="2048"
              step="512"
              [ngModel]="settings.memGpt().maxContextTokens"
              (ngModelChange)="updateConfig({ maxContextTokens: +$event })"
              class="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
            />
          </label>
          <label class="flex flex-col gap-1 text-xs">
            <span class="font-medium text-foreground">Max Heartbeats per Turn</span>
            <input
              type="number"
              min="1"
              max="10"
              [ngModel]="settings.memGpt().maxHeartbeats"
              (ngModelChange)="updateConfig({ maxHeartbeats: +$event })"
              class="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
            />
          </label>
          <label class="flex items-center gap-2 pt-4 text-xs font-medium text-foreground">
            <input
              type="checkbox"
              [ngModel]="settings.memGpt().autoExtract"
              (ngModelChange)="updateConfig({ autoExtract: $event })"
              class="size-4 accent-primary"
            />
            Auto-extract salient facts (fallback mode)
          </label>
        </div>
      </section>

      <section class="flex flex-col gap-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Archival Memory ({{ archivalEntries().length }} shown · {{ searchMode() }})
          </h2>
          <div class="flex items-center gap-2">
            <div class="relative">
              <lk-icon
                [icon]="SearchIcon"
                size="xs"
                class="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
              />
              <input
                type="search"
                [ngModel]="searchQuery()"
                (ngModelChange)="searchQuery.set($event)"
                (keyup.enter)="searchArchival()"
                placeholder="Search memories..."
                class="rounded-md border border-border bg-background py-1.5 pr-3 pl-8 text-xs focus-visible:outline-2 focus-visible:outline-ring"
              />
            </div>
            <button
              type="button"
              (click)="searchArchival()"
              class="rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted"
            >
              Search
            </button>
          </div>
        </div>

        <div class="flex flex-wrap gap-2 rounded-lg border border-border bg-card p-3">
          <input
            type="text"
            [ngModel]="newEntryContent()"
            (ngModelChange)="newEntryContent.set($event)"
            placeholder="Add a long-term memory entry..."
            class="min-w-[240px] flex-1 rounded-md border border-border bg-background px-3 py-1.5 text-xs"
          />
          <input
            type="text"
            [ngModel]="newEntryTags()"
            (ngModelChange)="newEntryTags.set($event)"
            placeholder="tags (comma separated)"
            class="w-48 rounded-md border border-border bg-background px-3 py-1.5 text-xs"
          />
          <button
            type="button"
            (click)="addArchival()"
            class="inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
          >
            <lk-icon [icon]="PlusIcon" size="xs" />
            Add
          </button>
        </div>

        <div class="flex flex-col gap-2">
          @for (entry of archivalEntries(); track entry.id) {
            <div class="flex items-start justify-between gap-3 rounded-lg border border-border bg-card p-3">
              <div class="min-w-0 flex-1">
                <p class="text-xs whitespace-pre-wrap text-foreground">{{ entry.content }}</p>
                <div class="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                  <span class="rounded bg-muted px-1.5 py-0.5 font-mono uppercase">{{ entry.source }}</span>
                  @for (tag of entry.tags; track tag) {
                    <span class="rounded border border-border px-1.5 py-0.5">#{{ tag }}</span>
                  }
                  <span>{{ entry.hasEmbedding ? 'vector+fts' : 'fts only' }}</span>
                </div>
              </div>
              <button
                type="button"
                (click)="deleteArchival(entry.id)"
                aria-label="Delete memory entry"
                class="rounded p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              >
                <lk-icon [icon]="TrashIcon" size="xs" />
              </button>
            </div>
          } @empty {
            <p class="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              No archival memories yet. Add one above or enable MemGPT mode to build long-term memory during chat.
            </p>
          }
        </div>
      </section>
      </div>
    </div>
  `,
})
export class MemoryPageComponent implements OnInit {
  protected readonly memory = inject(MemoryService);
  protected readonly settings = inject(SettingsService);
  private readonly toast = inject(LkToastService);

  protected readonly BrainIcon = LucideBrain;
  protected readonly PlusIcon = LucidePlus;
  protected readonly RefreshIcon = LucideRefreshCw;
  protected readonly SearchIcon = LucideSearch;
  protected readonly TrashIcon = LucideTrash2;

  protected readonly coreBlocks = signal<readonly CoreMemoryBlock[]>([]);
  protected readonly blockDrafts = signal<Record<string, string>>({});
  protected readonly archivalEntries = signal<readonly ArchivalMemoryEntry[]>([]);
  protected readonly searchMode = signal<'hybrid' | 'fts' | 'recent'>('recent');
  protected readonly searchQuery = signal('');
  protected readonly newEntryContent = signal('');
  protected readonly newEntryTags = signal('');

  async ngOnInit(): Promise<void> {
    await this.loadAll();
  }

  protected async loadAll(): Promise<void> {
    try {
      const [blocks] = await Promise.all([
        this.memory.getCoreBlocks(),
        this.memory.refreshStats(),
        this.searchArchival(),
      ]);
      this.coreBlocks.set(blocks);
      const drafts: Record<string, string> = {};
      for (const b of blocks) {
        drafts[b.label] = b.content;
      }
      this.blockDrafts.set(drafts);
    } catch (err) {
      this.toast.error('Failed to load memory', {
        description: err instanceof Error ? err.message : String(err),
      });
    }
  }

  protected updateDraft(label: string, value: string): void {
    this.blockDrafts.update((prev) => ({ ...prev, [label]: value }));
  }

  protected async saveCoreBlock(block: CoreMemoryBlock): Promise<void> {
    const content = this.blockDrafts()[block.label] ?? block.content;
    const saved = await this.memory.upsertCoreBlock(block.personaId, block.label, content, block.charLimit);
    this.coreBlocks.update((list) => list.map((b) => (b.label === saved.label ? saved : b)));
    this.toast.success(`Saved ${block.label} core memory`);
  }

  protected async toggleMemGpt(enabled: boolean): Promise<void> {
    await this.settings.saveMemGpt({ ...this.settings.memGpt(), enabled });
    this.toast.success(enabled ? 'MemGPT mode enabled' : 'MemGPT mode disabled');
  }

  protected async updateConfig(patch: Partial<{ maxContextTokens: number; maxHeartbeats: number; autoExtract: boolean }>): Promise<void> {
    await this.settings.saveMemGpt({ ...this.settings.memGpt(), ...patch });
  }

  protected async searchArchival(): Promise<void> {
    const res = await this.memory.searchArchival({ query: this.searchQuery(), limit: 30 });
    this.archivalEntries.set(res.items);
    this.searchMode.set(res.mode);
  }

  protected async addArchival(): Promise<void> {
    const content = this.newEntryContent().trim();
    if (!content) return;
    const tags = this.newEntryTags()
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    await this.memory.insertArchival(content, { tags, source: 'user' });
    this.newEntryContent.set('');
    this.newEntryTags.set('');
    await this.searchArchival();
    this.toast.success('Added archival memory entry');
  }

  protected async deleteArchival(id: string): Promise<void> {
    await this.memory.deleteArchival(id);
    await this.searchArchival();
    this.toast.success('Deleted archival memory entry');
  }

  protected async backfill(): Promise<void> {
    const count = await this.memory.backfillEmbeddings(32);
    await this.searchArchival();
    if (count > 0) {
      this.toast.success(`Indexed ${count} memory vector embeddings`);
    } else {
      this.toast.warning('Embedding model unavailable or no pending entries');
    }
  }
}
