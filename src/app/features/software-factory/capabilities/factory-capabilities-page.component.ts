import { Component, computed, inject, OnInit, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideArrowLeft,
  LucideDownload,
  LucideFlaskConical,
  LucideMaximize2,
  LucideNetwork,
  LucidePlus,
  LucideRotateCcw,
  LucideSearch,
  LucideUpload,
} from '@lucide/angular';
import { LkBadge } from '../../../components/ui/badge';
import { LkButton } from '../../../components/ui/button';
import { LkIcon } from '../../../components/ui/icon/icon';
import { LkInput } from '../../../components/ui/input';
import { FactoryCapabilityGraphService } from '../../../services/software-factory/factory-capability-graph.service';
import type {
  FactoryCapabilityEdgeRecord,
  FactoryCapabilityKind,
  FactoryCapabilityNodeUpsertInput,
} from '../../../services/software-factory/factory.types';
import { LkToastService } from '../../../services/toast.service';
import { ChatHeaderComponent } from '../../chat/components/chat-header/chat-header.component';
import {
  CapabilityGateSimulatorComponent,
  type GateSimulationRequest,
} from './capability-gate-simulator.component';
import { CapabilityGraphCanvasComponent } from './capability-graph-canvas.component';
import { CapabilityInspectorDrawerComponent } from './capability-inspector-drawer.component';

@Component({
  selector: 'app-factory-capabilities-page',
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
    <app-chat-header threadTitle="Capability Graph" />

    <!-- Top Toolbar -->
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5">
      <div class="flex items-center gap-2.5">
        <a lkButton variant="ghost" size="sm" routerLink="/app/factory" class="gap-1">
          <lk-icon [icon]="BackIcon" size="xs" />
          <span>Factory</span>
        </a>
        <div class="flex items-center gap-2">
          <lk-icon [icon]="GraphIcon" size="sm" class="text-primary" />
          <h1 class="text-sm font-semibold">Next.js 16 Capability Graph</h1>
          <span lkBadge variant="secondary" class="text-[11px]">
            {{ filteredNodes().length }} / {{ store.nodes().length }} nodes
          </span>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <div class="relative w-48">
          <lk-icon
            [icon]="SearchIcon"
            class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <input
            lkInput
            type="search"
            class="h-8 pl-8 text-xs"
            placeholder="Filter nodes…"
            [value]="searchQuery()"
            (input)="searchQuery.set($any($event.target).value)"
          />
        </div>

        <select
          class="h-8 rounded-md border border-input bg-background px-2 text-xs"
          [value]="kindFilter()"
          (change)="kindFilter.set($any($event.target).value)"
        >
          <option value="all">All kinds</option>
          <option value="skill">Skills</option>
          <option value="tool">Tools</option>
          <option value="rule">Rules</option>
        </select>

        <select
          class="h-8 rounded-md border border-input bg-background px-2 text-xs"
          [value]="tagFilter()"
          (change)="tagFilter.set($any($event.target).value)"
        >
          <option value="all">All tags</option>
          @for (tag of store.allTags(); track tag) {
            <option [value]="tag">{{ tag }}</option>
          }
        </select>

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
          title="Import JSON graph or SKILL.md"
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
          (click)="onResetAll()"
        >
          <lk-icon [icon]="ResetIcon" size="xs" />
          <span>Reset Defaults</span>
        </button>

        <button lkButton type="button" size="sm" class="h-8 gap-1" (click)="startCreateNode()">
          <lk-icon [icon]="PlusIcon" size="xs" />
          <span>New Node</span>
        </button>
      </div>
    </div>

    @if (showSimulator()) {
      <app-capability-gate-simulator
        [result]="store.simulationResult()"
        (simulateRequested)="onSimulate($event)"
        (cleared)="store.clearSimulation()"
      />
    }

    <!-- Main Split: Cytoscape DAG Canvas + Inspector Drawer -->
    <div class="flex min-h-0 flex-1 overflow-hidden">
      <div class="min-h-0 min-w-0 flex-1">
        <app-capability-graph-canvas
          #graphCanvas
          [nodes]="filteredNodes()"
          [edges]="store.edges()"
          [selectedNodeId]="selectedNodeId()"
          [simulation]="store.simulationResult()"
          (nodeSelected)="onSelectNode($event)"
        />
      </div>

      @if (drawerOpen()) {
        <div class="w-full max-w-md shrink-0">
          <app-capability-inspector-drawer
            [node]="selectedNode()"
            [isNew]="creatingNew()"
            [allNodes]="store.nodes()"
            [allEdges]="store.edges()"
            (saved)="onSaveNode($event)"
            (deleted)="onDeleteNode($event)"
            (resetRequested)="onResetNode($event)"
            (edgeAdded)="onAddEdge($event)"
            (edgeDeleted)="onDeleteEdge($event)"
            (closed)="closeDrawer()"
          />
        </div>
      }
    </div>
  `,
})
export class FactoryCapabilitiesPageComponent implements OnInit {
  protected readonly store = inject(FactoryCapabilityGraphService);
  private readonly toast = inject(LkToastService);
  private readonly graphCanvas = viewChild<CapabilityGraphCanvasComponent>('graphCanvas');

  protected readonly BackIcon = LucideArrowLeft;
  protected readonly GraphIcon = LucideNetwork;
  protected readonly SearchIcon = LucideSearch;
  protected readonly SimIcon = LucideFlaskConical;
  protected readonly FitIcon = LucideMaximize2;
  protected readonly DownloadIcon = LucideDownload;
  protected readonly UploadIcon = LucideUpload;
  protected readonly ResetIcon = LucideRotateCcw;
  protected readonly PlusIcon = LucidePlus;

  protected readonly searchQuery = signal('');
  protected readonly kindFilter = signal<'all' | FactoryCapabilityKind>('all');
  protected readonly tagFilter = signal('all');
  protected readonly showSimulator = signal(false);
  protected readonly selectedNodeId = signal<string | null>(null);
  protected readonly creatingNew = signal(false);

  protected readonly drawerOpen = computed(() => this.creatingNew() || this.selectedNodeId() !== null);

  protected readonly selectedNode = computed(() => {
    const id = this.selectedNodeId();
    if (!id) return null;
    return this.store.nodes().find((n) => n.id === id) ?? null;
  });

  protected readonly filteredNodes = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const kind = this.kindFilter();
    const tag = this.tagFilter();
    return this.store.nodes().filter((node) => {
      if (kind !== 'all' && node.kind !== kind) return false;
      if (tag !== 'all' && !node.tags.includes(tag)) return false;
      if (q) {
        const hay = `${node.id} ${node.name} ${node.description} ${node.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  async ngOnInit(): Promise<void> {
    await this.store.load().catch((err) => {
      this.toast.error(`Failed to load Capability Graph: ${err instanceof Error ? err.message : String(err)}`);
    });
  }

  protected onSelectNode(id: string): void {
    this.creatingNew.set(false);
    this.selectedNodeId.set(id);
  }

  protected startCreateNode(): void {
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
      const saved = await this.store.saveNode(input);
      this.creatingNew.set(false);
      this.selectedNodeId.set(saved.id);
      this.toast.success(`Saved capability "${saved.name}".`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to save capability.');
    }
  }

  protected async onDeleteNode(id: string): Promise<void> {
    try {
      await this.store.deleteNode(id);
      this.closeDrawer();
      this.toast.success(`Deleted capability "${id}".`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to delete capability.');
    }
  }

  protected async onResetNode(id: string): Promise<void> {
    try {
      await this.store.resetDefaults(id);
      this.toast.success(`Reset "${id}" to built-in default.`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to reset capability.');
    }
  }

  protected async onResetAll(): Promise<void> {
    try {
      await this.store.resetDefaults();
      this.toast.success('Reset all built-in Next.js capabilities to defaults.');
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to reset defaults.');
    }
  }

  protected async onAddEdge(edge: FactoryCapabilityEdgeRecord): Promise<void> {
    try {
      await this.store.saveEdge(edge);
      this.toast.success(`Added ${edge.relation} edge.`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to add edge.');
    }
  }

  protected async onDeleteEdge(edge: FactoryCapabilityEdgeRecord): Promise<void> {
    try {
      await this.store.deleteEdge(edge.sourceId, edge.targetId, edge.relation);
      this.toast.success('Removed edge.');
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Failed to remove edge.');
    }
  }

  protected onExportJson(): void {
    const json = this.store.exportGraphJson();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'buddhi-capability-graph.json';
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
        const node = await this.store.importSkillMarkdown(text);
        this.selectedNodeId.set(node.id);
        this.creatingNew.set(false);
        this.toast.success(`Imported SKILL.md "${node.name}".`);
      } else {
        const res = await this.store.importGraphJson(text);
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
}
