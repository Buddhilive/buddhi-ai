import { DatePipe } from '@angular/common';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideBrain,
  LucideHistory,
  LucideNetwork,
  LucidePlus,
  LucideRefreshCw,
  LucideSearch,
  LucideSparkles,
  LucideTrash2,
} from '@lucide/angular';
import { LkIcon } from '../../components/ui/icon/icon';
import { ChatHeaderComponent } from '../chat/components/chat-header/chat-header.component';
import { ChatStore } from '../chat/chat.store';
import { Mem0ConsolidatorService } from '../../services/memory/mem0-consolidator.service';
import { MemoryService } from '../../services/memory/memory.service';
import type {
  ArchivalMemoryEntry,
  CoreMemoryBlock,
  Mem0Entity,
  Mem0HistoryEvent,
  Mem0Relation,
  MemoryMode,
  MemoryScope,
} from '../../services/memory/memory.types';
import { SettingsService } from '../../services/settings.service';
import { LkToastService } from '../../services/toast.service';

@Component({
  selector: 'app-memory-page',
  imports: [DatePipe, FormsModule, LkIcon, ChatHeaderComponent],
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
              <h1 class="text-xl font-semibold tracking-tight text-foreground">Memory Engine</h1>
              <p class="mt-0.5 text-sm text-muted-foreground">
                Local-first MemGPT &amp; Mem0g (bi-temporal facts + knowledge graph) powered by PGlite + pgvector.
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <div class="inline-flex rounded-md border border-border bg-muted/40 p-0.5 text-xs">
              @for (opt of modeOptions; track opt.value) {
                <button
                  type="button"
                  (click)="setMemoryMode(opt.value)"
                  class="rounded px-2.5 py-1.5 font-medium transition-colors"
                  [class]="
                    currentMode() === opt.value
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  "
                >
                  {{ opt.label }}
                </button>
              }
            </div>

            <button
              type="button"
              (click)="consolidateNow()"
              [disabled]="consolidator.isConsolidating() || currentMode() === 'off' || currentMode() === 'memgpt'"
              class="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              <lk-icon [icon]="SparklesIcon" size="xs" [class.animate-pulse]="consolidator.isConsolidating()" />
              {{ consolidator.isConsolidating() ? 'Consolidating…' : 'Consolidate now' }}
            </button>
          </div>
        </header>

        @if (consolidator.statusMessage()) {
          <div class="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            {{ consolidator.statusMessage() }}
          </div>
        }

        <section class="grid gap-3 sm:grid-cols-5">
          <div class="rounded-lg border border-border bg-card p-3">
            <p class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Core Blocks</p>
            <p class="mt-1 text-2xl font-semibold tabular-nums">{{ memory.stats().coreBlockCount }}</p>
          </div>
          <div class="rounded-lg border border-border bg-card p-3">
            <p class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Active Facts</p>
            <p class="mt-1 text-2xl font-semibold tabular-nums">
              {{ memory.stats().activeFactCount ?? memory.stats().archivalEntryCount }}
            </p>
          </div>
          <div class="rounded-lg border border-border bg-card p-3">
            <p class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Entities</p>
            <p class="mt-1 text-2xl font-semibold tabular-nums">{{ memory.stats().entityCount ?? 0 }}</p>
          </div>
          <div class="rounded-lg border border-border bg-card p-3">
            <p class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Active Links</p>
            <p class="mt-1 text-2xl font-semibold tabular-nums">{{ memory.stats().activeRelationCount ?? 0 }}</p>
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
            Guardrails &amp; Mem0g Batch Triggers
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
              <span class="font-medium text-foreground">Batch Consolidation (Turns)</span>
              <input
                type="number"
                min="1"
                max="50"
                [ngModel]="settings.memGpt().mem0BatchTurnInterval"
                (ngModelChange)="updateConfig({ mem0BatchTurnInterval: +$event })"
                class="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
              />
            </label>
            <label class="flex flex-col gap-1 text-xs">
              <span class="font-medium text-foreground">Max Graph Hops</span>
              <input
                type="number"
                min="1"
                max="3"
                [ngModel]="settings.memGpt().mem0MaxGraphHops"
                (ngModelChange)="updateConfig({ mem0MaxGraphHops: +$event })"
                class="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
              />
            </label>
            <label class="flex items-center gap-2 text-xs font-medium text-foreground">
              <input
                type="checkbox"
                [ngModel]="settings.memGpt().mem0PreferBuiltInAi"
                (ngModelChange)="updateConfig({ mem0PreferBuiltInAi: $event })"
                class="size-4 accent-primary"
              />
              Prefer Chrome Built-in AI for consolidation
            </label>
            <label class="flex items-center gap-2 text-xs font-medium text-foreground">
              <input
                type="checkbox"
                [ngModel]="settings.memGpt().autoExtract"
                (ngModelChange)="updateConfig({ autoExtract: $event })"
                class="size-4 accent-primary"
              />
              Auto-extract salient facts (MemGPT fallback)
            </label>
            <label class="flex flex-col gap-1 text-xs">
              <span class="font-medium text-foreground">Max Heartbeats (MemGPT)</span>
              <input
                type="number"
                min="1"
                max="10"
                [ngModel]="settings.memGpt().maxHeartbeats"
                (ngModelChange)="updateConfig({ maxHeartbeats: +$event })"
                class="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
              />
            </label>
          </div>
        </section>

        @if (currentMode() === 'memgpt' || currentMode() === 'hybrid' || currentMode() === 'off') {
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
        }

        <div class="flex items-center gap-2 border-b border-border">
          <button
            type="button"
            (click)="activeTab.set('facts')"
            class="border-b-2 px-3 py-2 text-xs font-medium transition-colors"
            [class]="
              activeTab() === 'facts'
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            "
          >
            Scoped Facts ({{ archivalEntries().length }})
          </button>
          <button
            type="button"
            (click)="openGraphTab()"
            class="inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors"
            [class]="
              activeTab() === 'graph'
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            "
          >
            <lk-icon [icon]="NetworkIcon" size="xs" />
            Knowledge Graph ({{ relations().length }})
          </button>
        </div>

        @if (activeTab() === 'facts') {
          <section class="flex flex-col gap-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-2">
                <select
                  [ngModel]="scopeFilter()"
                  (ngModelChange)="scopeFilter.set($event); searchArchival()"
                  class="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All scopes</option>
                  <option value="user">user</option>
                  <option value="persona">persona</option>
                  <option value="thread">thread</option>
                </select>
                <label class="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    [ngModel]="includeInactive()"
                    (ngModelChange)="includeInactive.set($event); searchArchival()"
                    class="size-3.5 accent-primary"
                  />
                  Show superseded
                </label>
                <span class="text-[11px] text-muted-foreground">mode: {{ searchMode() }}</span>
              </div>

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
                    placeholder="Search facts..."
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
              <select
                [ngModel]="newEntryScope()"
                (ngModelChange)="newEntryScope.set($event)"
                class="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
              >
                <option value="user">user</option>
                <option value="persona">persona</option>
                <option value="thread">thread</option>
              </select>
              <input
                type="text"
                [ngModel]="newEntryContent()"
                (ngModelChange)="newEntryContent.set($event)"
                placeholder="Add a long-term fact..."
                class="min-w-[220px] flex-1 rounded-md border border-border bg-background px-3 py-1.5 text-xs"
              />
              <input
                type="text"
                [ngModel]="newEntryTags()"
                (ngModelChange)="newEntryTags.set($event)"
                placeholder="tags (comma separated)"
                class="w-44 rounded-md border border-border bg-background px-3 py-1.5 text-xs"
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
                <div
                  class="flex flex-col gap-2 rounded-lg border border-border bg-card p-3"
                  [class.opacity-60]="entry.validTo != null"
                >
                  <div class="flex items-start justify-between gap-3">
                    <div class="min-w-0 flex-1">
                      <p class="text-xs whitespace-pre-wrap text-foreground">{{ entry.content }}</p>
                      <div class="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span class="rounded bg-muted px-1.5 py-0.5 font-mono uppercase">{{ entry.source }}</span>
                        <span class="rounded border border-border px-1.5 py-0.5 font-mono">{{ entry.scope ?? 'user' }}</span>
                        @if (entry.validTo != null) {
                          <span class="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">
                            superseded {{ entry.validTo | date: 'short' }}
                          </span>
                        }
                        @for (tag of entry.tags; track tag) {
                          <span class="rounded border border-border px-1.5 py-0.5">#{{ tag }}</span>
                        }
                        <span>{{ entry.hasEmbedding ? 'vector+fts' : 'fts only' }}</span>
                      </div>
                    </div>
                    <div class="flex items-center gap-1">
                      <button
                        type="button"
                        (click)="toggleHistory(entry.id)"
                        aria-label="View fact history"
                        class="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <lk-icon [icon]="HistoryIcon" size="xs" />
                      </button>
                      <button
                        type="button"
                        (click)="toggleFactActive(entry)"
                        class="rounded border border-border px-2 py-1 text-[10px] font-medium hover:bg-muted"
                      >
                        {{ entry.validTo != null ? 'Restore' : 'Invalidate' }}
                      </button>
                      <button
                        type="button"
                        (click)="deleteArchival(entry.id)"
                        aria-label="Delete memory entry"
                        class="rounded p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      >
                        <lk-icon [icon]="TrashIcon" size="xs" />
                      </button>
                    </div>
                  </div>

                  @if (expandedHistoryId() === entry.id) {
                    <div class="rounded border border-border/60 bg-muted/30 p-2 text-[11px]">
                      @for (evt of historyMap()[entry.id] ?? []; track evt.id) {
                        <div class="flex flex-wrap items-center gap-2 py-0.5">
                          <span class="rounded bg-background px-1.5 py-0.5 font-mono font-semibold">{{ evt.event }}</span>
                          <span class="text-muted-foreground">{{ evt.createdAt | date: 'short' }}</span>
                          @if (evt.reason) {
                            <span class="text-foreground">{{ evt.reason }}</span>
                          }
                        </div>
                      } @empty {
                        <p class="text-muted-foreground">No lifecycle history recorded for this entry.</p>
                      }
                    </div>
                  }
                </div>
              } @empty {
                <p class="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                  No facts match the current filter. Add one above or switch to Mem0 / Hybrid mode.
                </p>
              }
            </div>
          </section>
        }

        @if (activeTab() === 'graph') {
          <section class="flex flex-col gap-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <select
                  [ngModel]="graphScopeFilter()"
                  (ngModelChange)="graphScopeFilter.set($event); loadGraph()"
                  class="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All scopes</option>
                  <option value="user">user</option>
                  <option value="persona">persona</option>
                  <option value="thread">thread</option>
                </select>
                <label class="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    [ngModel]="graphIncludeInactive()"
                    (ngModelChange)="graphIncludeInactive.set($event); loadGraph()"
                    class="size-3.5 accent-primary"
                  />
                  Show superseded edges
                </label>
              </div>
              <div class="flex items-center gap-2">
                <input
                  type="search"
                  [ngModel]="graphQuery()"
                  (ngModelChange)="graphQuery.set($event)"
                  (keyup.enter)="loadGraph()"
                  placeholder="Filter entities or relations..."
                  class="rounded-md border border-border bg-background px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  (click)="loadGraph()"
                  class="rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted"
                >
                  Filter
                </button>
              </div>
            </div>

            <div class="overflow-x-auto rounded-lg border border-border bg-card">
              <table class="w-full text-left text-xs">
                <thead class="border-b border-border bg-muted/40 text-[11px] uppercase text-muted-foreground">
                  <tr>
                    <th class="px-3 py-2">Subject</th>
                    <th class="px-3 py-2">Relation</th>
                    <th class="px-3 py-2">Object</th>
                    <th class="px-3 py-2">Scope</th>
                    <th class="px-3 py-2">Validity</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-border">
                  @for (rel of relations(); track rel.id) {
                    <tr [class.opacity-50]="rel.validTo != null">
                      <td class="px-3 py-2 font-medium">{{ rel.sourceEntityName ?? rel.sourceEntityId }}</td>
                      <td class="px-3 py-2 font-mono text-[11px] text-primary">{{ rel.relation }}</td>
                      <td class="px-3 py-2 font-medium">{{ rel.targetEntityName ?? rel.targetEntityId }}</td>
                      <td class="px-3 py-2 font-mono text-[11px]">{{ rel.scope }}</td>
                      <td class="px-3 py-2 text-[11px] text-muted-foreground">
                        {{ rel.validFrom | date: 'shortDate' }}
                        @if (rel.validTo != null) {
                          <span> → {{ rel.validTo | date: 'shortDate' }}</span>
                        } @else {
                          <span> → active</span>
                        }
                      </td>
                    </tr>
                  } @empty {
                    <tr>
                      <td colspan="5" class="px-3 py-6 text-center text-muted-foreground">
                        No graph relations yet. Run consolidation in Mem0 or Hybrid mode.
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>

            <div class="flex flex-wrap gap-1.5">
              @for (ent of entities(); track ent.id) {
                <span class="rounded-full border border-border bg-card px-2.5 py-1 text-[11px]">
                  <span class="font-medium">{{ ent.name }}</span>
                  <span class="ml-1 text-muted-foreground">({{ ent.entityType }} · {{ ent.scope }})</span>
                </span>
              }
            </div>
          </section>
        }
      </div>
    </div>
  `,
})
export class MemoryPageComponent implements OnInit {
  protected readonly memory = inject(MemoryService);
  protected readonly consolidator = inject(Mem0ConsolidatorService);
  protected readonly settings = inject(SettingsService);
  private readonly chatStore = inject(ChatStore);
  private readonly toast = inject(LkToastService);

  protected readonly BrainIcon = LucideBrain;
  protected readonly HistoryIcon = LucideHistory;
  protected readonly NetworkIcon = LucideNetwork;
  protected readonly PlusIcon = LucidePlus;
  protected readonly RefreshIcon = LucideRefreshCw;
  protected readonly SearchIcon = LucideSearch;
  protected readonly SparklesIcon = LucideSparkles;
  protected readonly TrashIcon = LucideTrash2;

  protected readonly modeOptions: readonly { readonly value: MemoryMode; readonly label: string }[] = [
    { value: 'off', label: 'Off' },
    { value: 'memgpt', label: 'MemGPT' },
    { value: 'mem0', label: 'Mem0' },
    { value: 'hybrid', label: 'Hybrid' },
  ];

  protected readonly activeTab = signal<'facts' | 'graph'>('facts');
  protected readonly coreBlocks = signal<readonly CoreMemoryBlock[]>([]);
  protected readonly blockDrafts = signal<Record<string, string>>({});
  protected readonly archivalEntries = signal<readonly ArchivalMemoryEntry[]>([]);
  protected readonly searchMode = signal<'hybrid' | 'fts' | 'recent'>('recent');
  protected readonly searchQuery = signal('');
  protected readonly scopeFilter = signal<'all' | MemoryScope>('all');
  protected readonly includeInactive = signal(false);
  protected readonly newEntryContent = signal('');
  protected readonly newEntryTags = signal('');
  protected readonly newEntryScope = signal<MemoryScope>('user');

  protected readonly expandedHistoryId = signal<string | null>(null);
  protected readonly historyMap = signal<Record<string, readonly Mem0HistoryEvent[]>>({});

  protected readonly entities = signal<readonly Mem0Entity[]>([]);
  protected readonly relations = signal<readonly Mem0Relation[]>([]);
  protected readonly graphQuery = signal('');
  protected readonly graphScopeFilter = signal<'all' | MemoryScope>('all');
  protected readonly graphIncludeInactive = signal(false);

  protected currentMode(): MemoryMode {
    const cfg = this.settings.memGpt();
    return cfg.mode ?? (cfg.enabled ? 'memgpt' : 'off');
  }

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

  protected async setMemoryMode(mode: MemoryMode): Promise<void> {
    await this.settings.saveMemGpt({
      ...this.settings.memGpt(),
      mode,
      enabled: mode !== 'off',
    });
    this.toast.success(`Memory mode set to ${mode.toUpperCase()}`);
  }

  protected async updateConfig(
    patch: Partial<{
      maxContextTokens: number;
      maxHeartbeats: number;
      autoExtract: boolean;
      mem0BatchTurnInterval: number;
      mem0PreferBuiltInAi: boolean;
      mem0MaxGraphHops: number;
    }>,
  ): Promise<void> {
    await this.settings.saveMemGpt({ ...this.settings.memGpt(), ...patch });
  }

  protected async consolidateNow(): Promise<void> {
    const thread = this.chatStore.activeThread();
    if (!thread || thread.messages.length === 0) {
      this.toast.warning('Open a chat thread with messages to consolidate.');
      return;
    }
    const res = await this.consolidator.consolidateThread({
      threadId: thread.id,
      messages: thread.messages,
      activeModelId: thread.modelId,
      rollingSummary: thread.compactedSummary,
      force: true,
    });
    if (res.error) {
      this.toast.error('Consolidation failed', { description: res.error });
    } else if (!res.aborted) {
      await Promise.all([this.searchArchival(), this.loadGraph(), this.memory.refreshStats()]);
      this.toast.success(
        `Consolidated: +${res.factsAdded}/~${res.factsUpdated}/-${res.factsDeleted} facts, +${res.relationsAdded}/~${res.relationsUpdated} links`,
      );
    }
  }

  protected async searchArchival(): Promise<void> {
    const scope = this.scopeFilter() === 'all' ? null : (this.scopeFilter() as MemoryScope);
    const res = await this.memory.searchArchival({
      query: this.searchQuery(),
      scope,
      includeInactive: this.includeInactive(),
      limit: 40,
    });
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
    await this.memory.insertArchival(content, {
      scope: this.newEntryScope(),
      threadId: this.newEntryScope() === 'thread' ? (this.chatStore.activeThreadId() ?? null) : null,
      tags,
      source: 'user',
    });
    this.newEntryContent.set('');
    this.newEntryTags.set('');
    await this.searchArchival();
    this.toast.success('Added memory fact');
  }

  protected async toggleFactActive(entry: ArchivalMemoryEntry): Promise<void> {
    await this.memory.toggleFactActive(entry.id, entry.validTo != null);
    await this.searchArchival();
  }

  protected async toggleHistory(id: string): Promise<void> {
    if (this.expandedHistoryId() === id) {
      this.expandedHistoryId.set(null);
      return;
    }
    this.expandedHistoryId.set(id);
    const events = await this.memory.getHistory(id);
    this.historyMap.update((prev) => ({ ...prev, [id]: events }));
  }

  protected async deleteArchival(id: string): Promise<void> {
    await this.memory.deleteArchival(id);
    await this.searchArchival();
    this.toast.success('Deleted memory fact');
  }

  protected async openGraphTab(): Promise<void> {
    this.activeTab.set('graph');
    await this.loadGraph();
  }

  protected async loadGraph(): Promise<void> {
    const scope = this.graphScopeFilter() === 'all' ? null : (this.graphScopeFilter() as MemoryScope);
    const [ents, rels] = await Promise.all([
      this.memory.listEntities({ query: this.graphQuery(), scope, limit: 80 }),
      this.memory.listRelations({
        query: this.graphQuery(),
        scope,
        includeInactive: this.graphIncludeInactive(),
        limit: 100,
      }),
    ]);
    this.entities.set(ents);
    this.relations.set(rels);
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
