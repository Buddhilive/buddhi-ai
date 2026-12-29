import { Component, computed, inject, OnInit, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideArrowLeft,
  LucideBot,
  LucideCopy,
  LucideCpu,
  LucideDownload,
  LucideFileText,
  LucideFlaskConical,
  LucideLibrary,
  LucideLock,
  LucideMaximize2,
  LucideNetwork,
  LucidePlus,
  LucideRotateCcw,
  LucideSearch,
  LucideUpload,
  LucideWrench,
  LucideX,
} from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkButton } from '../../../components/ui/button';
import { LkIcon } from '../../../components/ui/icon/icon';
import { LkInput } from '../../../components/ui/input';
import {
  FACTORY_AGENT_PROFILES,
  getFactoryAgentProfile,
} from '../../../services/software-factory/factory-agent-profiles';
import { FactoryCapabilityGraphService } from '../../../services/software-factory/factory-capability-graph.service';
import {
  FACTORY_ROLES,
  type FactoryCapabilityEdgeRecord,
  type FactoryCapabilityKind,
  type FactoryCapabilityNodeRecord,
  type FactoryCapabilityNodeUpsertInput,
  type FactoryRole,
} from '../../../services/software-factory/factory.types';
import { LkToastService } from '../../../services/toast.service';
import { ChatHeaderComponent } from '../../chat/components/chat-header/chat-header.component';
import {
  CapabilityGateSimulatorComponent,
  type GateSimulationRequest,
} from '../capabilities/capability-gate-simulator.component';
import { CapabilityGraphCanvasComponent } from '../capabilities/capability-graph-canvas.component';
import { CapabilityInspectorDrawerComponent } from '../capabilities/capability-inspector-drawer.component';

type AgentConfigTab = 'graph' | 'prompts' | 'tools';

@Component({
  selector: 'app-factory-agents-page',
  imports: [
    RouterLink,
    ChatHeaderComponent,
    LkBadge,
    LkButton,
    LkIcon,
    LkInput,
    CapabilityGraphCanvasComponent,
    CapabilityInspectorDrawerComponent,
    CapabilityGateSimulatorComponent,
  ],
  host: {
    class: 'flex h-full min-h-0 flex-col bg-background text-foreground',
  },
  template: `
    <app-chat-header threadTitle="Factory Agents" />

    <div class="flex min-h-0 flex-1 overflow-hidden">
      <!-- Master Sidebar: Specialized Factory Agents -->
      <aside class="flex w-64 shrink-0 flex-col border-r border-border bg-muted/20">
        <div class="flex items-center justify-between border-b border-border px-3 py-2.5">
          <a lkButton variant="ghost" size="sm" routerLink="/app/factory" class="h-7 gap-1 px-2 text-xs">
            <lk-icon [icon]="BackIcon" size="xs" />
            <span>Factory</span>
          </a>
          <span lkBadge variant="secondary" class="text-[10px]">{{ roles.length }} Agents</span>
        </div>

        <div class="flex-1 space-y-1 overflow-y-auto p-2">
          @for (role of roles; track role) {
            @let profile = profiles[role];
            @let isSelected = selectedRole() === role;
            <button
              type="button"
              class="flex w-full flex-col gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors"
              [class]="
                isSelected
                  ? 'border-primary/50 bg-primary/10 text-foreground'
                  : 'border-transparent hover:border-border hover:bg-muted/50 text-muted-foreground'
              "
              (click)="selectRole(role)"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 min-w-0">
                  <lk-icon
                    [icon]="BotIcon"
                    size="xs"
                    [class]="isSelected ? 'text-primary shrink-0' : 'text-muted-foreground shrink-0'"
                  />
                  <span class="truncate text-xs font-semibold text-foreground">{{ profile.label }}</span>
                </div>
                <span lkBadge [variant]="isSelected ? 'default' : 'outline'" class="text-[10px] px-1.5">
                  {{ profile.shortLabel }}
                </span>
              </div>
              <p class="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                {{ profile.stage }}
              </p>
            </button>
          }
        </div>
      </aside>

      <!-- Detail Workspace -->
      <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <!-- Agent Overview Header -->
        <div class="border-b border-border bg-card/50 px-5 py-3.5">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <h1 class="text-base font-semibold tracking-tight">{{ activeProfile().label }}</h1>
                <span lkBadge variant="secondary" class="text-[11px]">{{ activeProfile().stage }}</span>
              </div>
              <p class="max-w-3xl text-xs text-muted-foreground">
                {{ activeProfile().description }}
              </p>
              <div class="flex flex-wrap items-center gap-1.5 pt-1">
                <span class="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                  Handoffs:
                </span>
                @for (h of activeProfile().handoffs; track h) {
                  <span lkBadge variant="outline" class="text-[10px]">{{ h }}</span>
                }
              </div>
            </div>

            <!-- Read-only Model & Context Footprint Strip -->
            <div class="flex flex-wrap items-center gap-2 text-[11px]">
              <div class="rounded-md border border-border bg-background px-2.5 py-1.5">
                <div class="flex items-center gap-1 text-[10px] text-muted-foreground">
                  <lk-icon [icon]="CpuIcon" size="xs" />
                  <span>Model (Read-only)</span>
                </div>
                <div class="font-mono font-medium">{{ activeProfile().defaultModelId }}</div>
              </div>

              <div class="rounded-md border border-border bg-background px-2.5 py-1.5">
                <div class="text-[10px] text-muted-foreground">Context / Cap Budget</div>
                <div class="font-mono font-medium">
                  {{ activeProfile().maxContextTokens }}t / {{ activeProfile().capabilityTokenBudget }}t
                </div>
              </div>

              <div class="rounded-md border border-border bg-background px-2.5 py-1.5">
                <div class="text-[10px] text-muted-foreground">Active Index Footprint</div>
                <div class="font-mono font-medium">
                  ~{{ store.agentFootprint().compactIndexTokens }}t
                  <span class="text-muted-foreground">
                    (full {{ store.agentFootprint().fullGraphTokens }}t)
                  </span>
                </div>
              </div>
            </div>
          </div>

          <!-- Detail Tabs -->
          <div class="mt-3 flex items-center gap-1 border-t border-border/60 pt-2.5">
            <button
              lkButton
              type="button"
              size="sm"
              [variant]="activeTab() === 'graph' ? 'default' : 'ghost'"
              class="h-8 gap-1.5 text-xs"
              (click)="activeTab.set('graph')"
            >
              <lk-icon [icon]="GraphIcon" size="xs" />
              <span>Capability Graph</span>
              <span lkBadge variant="secondary" class="ml-0.5 text-[10px]">
                {{ nonToolCount() }}
              </span>
            </button>

            <button
              lkButton
              type="button"
              size="sm"
              [variant]="activeTab() === 'prompts' ? 'default' : 'ghost'"
              class="h-8 gap-1.5 text-xs"
              (click)="activeTab.set('prompts')"
            >
              <lk-icon [icon]="PromptIcon" size="xs" />
              <span>System Prompts</span>
              <span lkBadge variant="secondary" class="ml-0.5 text-[10px]">
                {{ activeProfile().prompts.length }}
              </span>
            </button>

            <button
              lkButton
              type="button"
              size="sm"
              [variant]="activeTab() === 'tools' ? 'default' : 'ghost'"
              class="h-8 gap-1.5 text-xs"
              (click)="activeTab.set('tools')"
            >
              <lk-icon [icon]="ToolsIcon" size="xs" />
              <span>Tools</span>
              <span lkBadge variant="secondary" class="ml-0.5 text-[10px]">
                {{ store.agentTools().length }}
              </span>
            </button>
          </div>
        </div>

        <!-- TAB 1: Role-Scoped Capability Graph -->
        @if (activeTab() === 'graph') {
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2 text-xs">
            <div class="flex flex-wrap items-center gap-2">
              <div class="relative w-44">
                <lk-icon
                  [icon]="SearchIcon"
                  class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  lkInput
                  type="search"
                  class="h-8 pl-8 text-xs"
                  placeholder="Filter agent graph…"
                  [value]="searchQuery()"
                  (input)="searchQuery.set($any($event.target).value)"
                />
              </div>

              <select
                class="h-8 rounded-md border border-input bg-background px-2 text-xs"
                [value]="kindFilter()"
                (change)="kindFilter.set($any($event.target).value)"
              >
                <option value="all">Skills &amp; Rules</option>
                <option value="skill">Skills only</option>
                <option value="rule">Rules only</option>
              </select>

              <label class="flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-muted/30 px-2.5 py-1.5 text-[11px]">
                <input
                  type="checkbox"
                  class="size-3.5 accent-primary"
                  [checked]="showToolsInGraph()"
                  (change)="showToolsInGraph.set($any($event.target).checked)"
                />
                <span>Show tools</span>
              </label>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <button
                lkButton
                type="button"
                size="sm"
                [variant]="showCatalogDrawer() ? 'default' : 'outline'"
                class="h-8 gap-1.5"
                (click)="toggleCatalogDrawer()"
              >
                <lk-icon [icon]="CatalogIcon" size="xs" />
                <span>Attach from Catalog</span>
                @if (store.unattachedCatalogNodes().length > 0) {
                  <span lkBadge variant="secondary" class="text-[10px]">
                    {{ store.unattachedCatalogNodes().length }}
                  </span>
                }
              </button>

              <button
                lkButton
                type="button"
                size="sm"
                [variant]="showSimulator() ? 'default' : 'outline'"
                class="h-8 gap-1.5"
                (click)="showSimulator.set(!showSimulator())"
              >
                <lk-icon [icon]="SimIcon" size="xs" />
                <span>Gate Simulator</span>
              </button>

              <button lkButton type="button" variant="outline" size="sm" class="h-8" (click)="fitCanvas()">
                <lk-icon [icon]="FitIcon" size="xs" />
              </button>

              <button lkButton type="button" variant="outline" size="sm" class="h-8 gap-1" (click)="onExportJson()">
                <lk-icon [icon]="DownloadIcon" size="xs" />
                <span>JSON</span>
              </button>

              <label
                lkButton
                variant="outline"
                size="sm"
                class="h-8 cursor-pointer gap-1"
                title="Import JSON graph or SKILL.md into this agent"
              >
                <lk-icon [icon]="UploadIcon" size="xs" />
                <span>Import</span>
                <input
                  type="file"
                  accept=".json,.md"
                  class="hidden"
                  (change)="onImportFile($event)"
                />
              </label>

              <button
                lkButton
                type="button"
                variant="outline"
                size="sm"
                class="h-8 gap-1"
                title="Reset this agent's built-in defaults while preserving custom skills"
                (click)="onResetAgentDefaults()"
              >
                <lk-icon [icon]="ResetIcon" size="xs" />
                <span>Reset Defaults</span>
              </button>

              <button lkButton type="button" size="sm" class="h-8 gap-1" (click)="startCreateNode()">
                <lk-icon [icon]="PlusIcon" size="xs" />
                <span>New Skill</span>
              </button>
            </div>
          </div>

          @if (showSimulator()) {
            <app-capability-gate-simulator
              [lockedRole]="selectedRole()"
              [result]="store.simulationResult()"
              (simulateRequested)="onSimulate($event)"
              (cleared)="store.clearSimulation()"
            />
          }

          <div class="flex min-h-0 flex-1 overflow-hidden">
            <div class="min-h-0 min-w-0 flex-1">
              <app-capability-graph-canvas
                #graphCanvas
                [nodes]="filteredGraphNodes()"
                [edges]="store.agentEdges()"
                [selectedNodeId]="selectedNodeId()"
                [simulation]="store.simulationResult()"
                (nodeSelected)="onSelectNode($event)"
              />
            </div>

            <!-- Shared Skill Catalog Attach Drawer -->
            @if (showCatalogDrawer()) {
              <div class="flex w-80 shrink-0 flex-col border-l border-border bg-card">
                <div class="flex items-center justify-between border-b border-border px-3.5 py-2.5">
                  <div>
                    <h2 class="text-xs font-semibold">Shared Skill Catalog</h2>
                    <p class="text-[11px] text-muted-foreground">
                      Attach reusable skills &amp; rules to {{ activeProfile().label }}
                    </p>
                  </div>
                  <button lkButton type="button" variant="ghost" size="icon" (click)="showCatalogDrawer.set(false)">
                    <lk-icon [icon]="CloseIcon" size="xs" />
                  </button>
                </div>

                <div class="border-b border-border p-2.5">
                  <input
                    lkInput
                    type="search"
                    class="h-8 text-xs"
                    placeholder="Search catalog…"
                    [value]="catalogSearch()"
                    (input)="catalogSearch.set($any($event.target).value)"
                  />
                </div>

                <div class="flex-1 space-y-2 overflow-y-auto p-2.5 text-xs">
                  @for (item of filteredCatalogNodes(); track item.id) {
                    <div class="rounded-lg border border-border bg-muted/20 p-2.5">
                      <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                          <div class="flex items-center gap-1.5">
                            <span class="truncate font-semibold">{{ item.name }}</span>
                            <span lkBadge variant="secondary" class="text-[10px]">{{ item.kind }}</span>
                          </div>
                          <p class="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                            {{ item.description }}
                          </p>
                        </div>
                        <button
                          lkButton
                          type="button"
                          size="sm"
                          variant="outline"
                          class="h-7 shrink-0 px-2 text-[11px]"
                          (click)="onAttachFromCatalog(item)"
                        >
                          <lk-icon [icon]="PlusIcon" size="xs" />
                          <span>Attach</span>
                        </button>
                      </div>
                      <div class="mt-1.5 flex items-center justify-between text-[10px] text-muted-foreground">
                        <span class="font-mono">{{ item.tokenCost }}t</span>
                        <span>{{ item.source === 'builtin' ? 'Seeded' : 'Custom' }}</span>
                      </div>
                    </div>
                  } @empty {
                    <p class="py-8 text-center text-[11px] text-muted-foreground">
                      All matching catalog skills &amp; rules are already attached to this agent.
                    </p>
                  }
                </div>
              </div>
            }

            <!-- Inspector Drawer -->
            @if (drawerOpen()) {
              <div class="w-full max-w-md shrink-0">
                <app-capability-inspector-drawer
                  [node]="selectedAgentNode()"
                  [agentNode]="selectedAgentNode()"
                  [agentRole]="selectedRole()"
                  [isNew]="creatingNew()"
                  [allNodes]="store.agentNodes()"
                  [allEdges]="store.agentEdges()"
                  (saved)="onSaveNode($event)"
                  (toggled)="onToggleNode($event)"
                  (detached)="onDetachNode($event)"
                  (deleted)="onDeleteFromCatalog($event)"
                  (edgeAdded)="onAddEdge($event)"
                  (edgeDeleted)="onDeleteEdge($event)"
                  (closed)="closeDrawer()"
                />
              </div>
            }
          </div>
        }

        <!-- TAB 2: Read-Only System Prompts (Phase-Specific SOPs) -->
        @if (activeTab() === 'prompts') {
          <div class="flex-1 space-y-4 overflow-y-auto p-5">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2 text-xs text-muted-foreground">
                <lk-icon [icon]="LockIcon" size="xs" />
                <span>
                  System prompts (SOPs) are managed by the Software Factory protocol and shown read-only.
                </span>
              </div>
            </div>

            @for (section of activeProfile().prompts; track section.id) {
              <div class="rounded-xl border border-border bg-card shadow-xs">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                  <div class="space-y-0.5">
                    <div class="flex items-center gap-2">
                      <h2 class="text-sm font-semibold">{{ section.title }}</h2>
                      <span lkBadge variant="secondary" class="text-[10px]">{{ section.phase }}</span>
                      <span lkBadge variant="outline" class="font-mono text-[10px]">{{ section.id }}</span>
                    </div>
                    <p class="text-xs text-muted-foreground">{{ section.description }}</p>
                  </div>

                  <button
                    lkButton
                    type="button"
                    variant="outline"
                    size="sm"
                    class="h-7 gap-1 text-xs"
                    (click)="copyText(section.prompt, section.title)"
                  >
                    <lk-icon [icon]="CopyIcon" size="xs" />
                    <span>Copy</span>
                  </button>
                </div>

                <pre class="overflow-x-auto whitespace-pre-wrap bg-muted/20 p-4 font-mono text-xs leading-relaxed text-foreground">{{ section.prompt }}</pre>
              </div>
            }
          </div>
        }

        <!-- TAB 3: Read-Only Agent Tools -->
        @if (activeTab() === 'tools') {
          <div class="flex-1 space-y-4 overflow-y-auto p-5">
            <div class="flex items-center gap-2 text-xs text-muted-foreground">
              <lk-icon [icon]="LockIcon" size="xs" />
              <span>
                Built-in runtime tools bound to {{ activeProfile().label }} (read-only).
              </span>
            </div>

            @if (store.agentTools().length === 0) {
              <div class="rounded-xl border border-dashed border-border bg-muted/20 p-8 text-center text-xs text-muted-foreground">
                This agent operates purely via structured JSON output contracts and does not invoke external runtime tools.
              </div>
            } @else {
              <div class="grid gap-4 lg:grid-cols-2">
                @for (tool of store.agentTools(); track tool.id) {
                  <div class="flex flex-col rounded-xl border border-border bg-card shadow-xs">
                    <div class="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
                      <div class="min-w-0 space-y-0.5">
                        <div class="flex items-center gap-2">
                          <lk-icon [icon]="ToolsIcon" size="xs" class="text-indigo-500" />
                          <h3 class="truncate font-mono text-xs font-semibold">{{ tool.name }}</h3>
                          <span lkBadge variant="secondary" class="text-[10px]">{{ tool.tokenCost }}t</span>
                        </div>
                        <p class="text-xs text-muted-foreground">{{ tool.description }}</p>
                      </div>
                      <span lkBadge [variant]="tool.enabled ? 'default' : 'outline'" class="shrink-0 text-[10px]">
                        {{ tool.enabled ? 'Active' : 'Disabled' }}
                      </span>
                    </div>

                    <div class="space-y-2 p-4 text-xs">
                      @if (tool.preconditions.length > 0) {
                        <div class="flex flex-wrap items-center gap-1.5">
                          <span class="text-[10px] font-medium uppercase text-muted-foreground">
                            Preconditions:
                          </span>
                          @for (p of tool.preconditions; track p.key + p.op) {
                            <span lkBadge variant="outline" class="font-mono text-[10px]">
                              {{ p.key }} {{ p.op }} {{ formatJsonInline(p.value) }}
                            </span>
                          }
                        </div>
                      }

                      <div>
                        <div class="mb-1 text-[10px] font-medium uppercase text-muted-foreground">
                          Parameter Schema (Read-only)
                        </div>
                        <pre class="max-h-48 overflow-auto rounded-md border border-border bg-muted/30 p-2.5 font-mono text-[11px] leading-snug">{{ formatPayloadSchema(tool.payload) }}</pre>
                      </div>
                    </div>
                  </div>
                }
              </div>
            }
          </div>
        }
      </div>
    </div>
  `,
})
export class FactoryAgentsPageComponent implements OnInit {
  protected readonly store = inject(FactoryCapabilityGraphService);
  private readonly toast = inject(LkToastService);
  private readonly graphCanvas = viewChild<CapabilityGraphCanvasComponent>('graphCanvas');

  protected readonly roles = FACTORY_ROLES;
  protected readonly profiles = FACTORY_AGENT_PROFILES;

  protected readonly BackIcon = LucideArrowLeft;
  protected readonly BotIcon = LucideBot;
  protected readonly GraphIcon = LucideNetwork;
  protected readonly PromptIcon = LucideFileText;
  protected readonly ToolsIcon = LucideWrench;
  protected readonly CpuIcon = LucideCpu;
  protected readonly LockIcon = LucideLock;
  protected readonly CopyIcon = LucideCopy;
  protected readonly SearchIcon = LucideSearch;
  protected readonly CatalogIcon = LucideLibrary;
  protected readonly SimIcon = LucideFlaskConical;
  protected readonly FitIcon = LucideMaximize2;
  protected readonly DownloadIcon = LucideDownload;
  protected readonly UploadIcon = LucideUpload;
  protected readonly ResetIcon = LucideRotateCcw;
  protected readonly PlusIcon = LucidePlus;
  protected readonly CloseIcon = LucideX;

  protected readonly selectedRole = signal<FactoryRole>('engineer');
  protected readonly activeTab = signal<AgentConfigTab>('graph');
  protected readonly searchQuery = signal('');
  protected readonly kindFilter = signal<'all' | FactoryCapabilityKind>('all');
  protected readonly showToolsInGraph = signal(false);
  protected readonly showCatalogDrawer = signal(false);
  protected readonly catalogSearch = signal('');
  protected readonly showSimulator = signal(false);
  protected readonly selectedNodeId = signal<string | null>(null);
  protected readonly creatingNew = signal(false);

  protected readonly activeProfile = computed(() => getFactoryAgentProfile(this.selectedRole()));

  protected readonly drawerOpen = computed(
    () => this.creatingNew() || this.selectedNodeId() !== null,
  );

  protected readonly selectedAgentNode = computed(() => {
    const id = this.selectedNodeId();
    if (!id) return null;
    return this.store.agentNodes().find((n) => n.id === id) ?? null;
  });

  protected readonly nonToolCount = computed(
    () => this.store.agentNodes().filter((n) => n.kind !== 'tool').length,
  );

  protected readonly filteredGraphNodes = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const kind = this.kindFilter();
    const includeTools = this.showToolsInGraph();
    return this.store.agentNodes().filter((node) => {
      if (node.kind === 'tool' && !includeTools) return false;
      if (kind !== 'all' && node.kind !== kind) return false;
      if (q) {
        const hay = `${node.id} ${node.name} ${node.description} ${node.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  protected readonly filteredCatalogNodes = computed(() => {
    const q = this.catalogSearch().trim().toLowerCase();
    return this.store.unattachedCatalogNodes().filter((item) => {
      if (!q) return true;
      const hay = `${item.id} ${item.name} ${item.description} ${item.tags.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  });

  async ngOnInit(): Promise<void> {
    await this.selectRole('engineer');
  }

  protected async selectRole(role: FactoryRole): Promise<void> {
    this.selectedRole.set(role);
    this.selectedNodeId.set(null);
    this.creatingNew.set(false);
    this.store.clearSimulation();
    try {
      await this.store.loadForRole(role);
    } catch (err) {
      this.toast.error(
        `Failed to load ${getFactoryAgentProfile(role).label}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  protected toggleCatalogDrawer(): void {
    const next = !this.showCatalogDrawer();
    this.showCatalogDrawer.set(next);
    if (next) {
      this.selectedNodeId.set(null);
      this.creatingNew.set(false);
    }
  }

  protected onSelectNode(id: string): void {
    this.showCatalogDrawer.set(false);
    this.creatingNew.set(false);
    this.selectedNodeId.set(id);
  }

  protected startCreateNode(): void {
    this.showCatalogDrawer.set(false);
    this.selectedNodeId.set(null);
    this.creatingNew.set(true);
  }

  protected closeDrawer(): void {
    this.selectedNodeId.set(null);
    this.creatingNew.set(false);
  }

  protected fitCanvas(): void {
    this.graphCanvas()?.fitView();
  }

  protected async onSaveNode(input: FactoryCapabilityNodeUpsertInput): Promise<void> {
    try {
      const saved = await this.store.saveCustomNodeForRole(this.selectedRole(), input);
      this.creatingNew.set(false);
      this.selectedNodeId.set(saved.id);
      this.toast.success(`Saved "${saved.name}" to catalog & ${this.activeProfile().label}.`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to save capability.');
    }
  }

  protected async onToggleNode(event: { readonly id: string; readonly enabled: boolean }): Promise<void> {
    try {
      await this.store.toggleForRole(this.selectedRole(), event.id, event.enabled);
      this.toast.success(
        `${event.enabled ? 'Enabled' : 'Disabled'} capability for ${this.activeProfile().label}.`,
      );
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to toggle capability.');
    }
  }

  protected async onAttachFromCatalog(item: FactoryCapabilityNodeRecord): Promise<void> {
    try {
      await this.store.attachFromCatalog(this.selectedRole(), item.id);
      this.toast.success(`Attached "${item.name}" to ${this.activeProfile().label}.`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to attach skill.');
    }
  }

  protected async onDetachNode(id: string): Promise<void> {
    try {
      await this.store.detachFromRole(this.selectedRole(), id);
      this.closeDrawer();
      this.toast.success(`Detached "${id}" from ${this.activeProfile().label}.`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to detach capability.');
    }
  }

  protected async onDeleteFromCatalog(id: string): Promise<void> {
    try {
      await this.store.deleteFromCatalogForRole(this.selectedRole(), id);
      this.closeDrawer();
      this.toast.success(`Deleted "${id}" from shared catalog.`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to delete capability.');
    }
  }

  protected async onAddEdge(edge: FactoryCapabilityEdgeRecord): Promise<void> {
    try {
      await this.store.saveEdgeForRole(this.selectedRole(), edge);
      this.toast.success(`Added ${edge.relation} edge.`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to add edge.');
    }
  }

  protected async onDeleteEdge(edge: FactoryCapabilityEdgeRecord): Promise<void> {
    try {
      await this.store.deleteEdgeForRole(
        this.selectedRole(),
        edge.sourceId,
        edge.targetId,
        edge.relation,
      );
      this.toast.success('Removed edge.');
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to remove edge.');
    }
  }

  protected async onResetAgentDefaults(): Promise<void> {
    try {
      await this.store.resetAgentDefaults(this.selectedRole());
      this.toast.success(
        `Reset ${this.activeProfile().label}'s built-in capabilities (custom skills preserved).`,
      );
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to reset defaults.');
    }
  }

  protected onExportJson(): void {
    const role = this.selectedRole();
    const json = this.store.exportAgentGraphJson(role);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `buddhi-agent-${role}-graph.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  protected async onImportFile(event: Event): Promise<void> {
    const inputEl = event.target as HTMLInputElement;
    const file = inputEl.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.md')) {
        const node = await this.store.importSkillMarkdownForRole(this.selectedRole(), text);
        this.selectedNodeId.set(node.id);
        this.creatingNew.set(false);
        this.toast.success(`Imported SKILL.md "${node.name}" into ${this.activeProfile().label}.`);
      } else {
        const res = await this.store.importGraphJsonForRole(this.selectedRole(), text);
        this.toast.success(`Imported ${res.nodes} nodes and ${res.edges} edges.`);
      }
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      inputEl.value = '';
    }
  }

  protected async onSimulate(req: GateSimulationRequest): Promise<void> {
    try {
      await this.store.runGateSimulation(req);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Gate simulation failed.');
    }
  }

  protected async copyText(text: string, label: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.toast.success(`Copied ${label}.`);
    } catch {
      this.toast.error('Clipboard copy unavailable.');
    }
  }

  protected formatJsonInline(val: unknown): string {
    return JSON.stringify(val);
  }

  protected formatPayloadSchema(payload: Record<string, unknown>): string {
    return JSON.stringify(payload['schema'] ?? payload, null, 2);
  }
}
