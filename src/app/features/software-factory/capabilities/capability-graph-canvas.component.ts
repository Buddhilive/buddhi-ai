import { isPlatformBrowser } from '@angular/common';
import {
  AfterViewInit,
  Component,
  effect,
  ElementRef,
  inject,
  input,
  OnDestroy,
  output,
  PLATFORM_ID,
  viewChild,
} from '@angular/core';
import cytoscape, { type Core, type ElementDefinition } from 'cytoscape';
import cytoscapeDagre from 'cytoscape-dagre';
import type {
  FactoryCapabilityEdgeRecord,
  FactoryCapabilityHydrationResult,
  FactoryCapabilityNodeRecord,
} from '../../../services/software-factory/factory.types';

let dagreRegistered = false;

function ensureDagreRegistered(): void {
  if (!dagreRegistered) {
    cytoscape.use(cytoscapeDagre);
    dagreRegistered = true;
  }
}

@Component({
  selector: 'app-capability-graph-canvas',
  host: {
    class: 'relative block h-full w-full min-h-[420px] bg-muted/20',
  },
  template: `
    <div #canvasHost class="h-full w-full"></div>

    <div
      class="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-2 rounded-lg border border-border/80 bg-background/90 px-3 py-1.5 text-[11px] text-muted-foreground shadow-sm backdrop-blur"
    >
      <span class="flex items-center gap-1.5">
        <span class="size-2.5 rounded-full bg-indigo-500"></span> Tool
      </span>
      <span class="flex items-center gap-1.5">
        <span class="size-2.5 rounded-full bg-emerald-500"></span> Skill
      </span>
      <span class="flex items-center gap-1.5">
        <span class="size-2.5 rounded-full bg-amber-500"></span> Rule
      </span>
      <span class="flex items-center gap-1.5">
        <span class="size-2.5 rounded-full border border-dashed border-muted-foreground"></span>
        Disabled
      </span>
    </div>
  `,
})
export class CapabilityGraphCanvasComponent implements AfterViewInit, OnDestroy {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly canvasHost = viewChild<ElementRef<HTMLDivElement>>('canvasHost');

  readonly nodes = input.required<readonly FactoryCapabilityNodeRecord[]>();
  readonly edges = input.required<readonly FactoryCapabilityEdgeRecord[]>();
  readonly selectedNodeId = input<string | null>(null);
  readonly simulation = input<FactoryCapabilityHydrationResult | null>(null);

  readonly nodeSelected = output<string>();

  private cy: Core | null = null;

  constructor() {
    effect(() => {
      const nodes = this.nodes();
      const edges = this.edges();
      const selectedId = this.selectedNodeId();
      const sim = this.simulation();
      if (this.cy) {
        this.syncGraph(nodes, edges, selectedId, sim);
      }
    });
  }

  ngAfterViewInit(): void {
    if (!this.isBrowser) return;
    const container = this.canvasHost()?.nativeElement;
    if (!container) return;

    ensureDagreRegistered();
    this.cy = cytoscape({
      container,
      minZoom: 0.3,
      maxZoom: 2.5,
      wheelSensitivity: 0.25,
      style: [
        {
          selector: 'node',
          style: {
            label: 'data(label)',
            'text-valign': 'center',
            'text-halign': 'center',
            'font-size': '11px',
            'font-weight': 600,
            color: '#f8fafc',
            'text-wrap': 'wrap',
            'text-max-width': '130px',
            width: '150px',
            height: '44px',
            shape: 'round-rectangle',
            'border-width': 2,
            'border-color': '#334155',
            'background-color': '#475569',
          },
        },
        {
          selector: 'node[kind = "tool"]',
          style: { 'background-color': '#4f46e5', 'border-color': '#818cf8' },
        },
        {
          selector: 'node[kind = "skill"]',
          style: { 'background-color': '#059669', 'border-color': '#34d399' },
        },
        {
          selector: 'node[kind = "rule"]',
          style: { 'background-color': '#d97706', 'border-color': '#fbbf24' },
        },
        {
          selector: 'node[disabled = "true"]',
          style: {
            opacity: 0.35,
            'border-style': 'dashed',
          },
        },
        {
          selector: 'node[cascadedDisabled = "true"]',
          style: {
            opacity: 0.45,
            'border-style': 'dashed',
            'border-color': '#f59e0b',
          },
        },
        {
          selector: 'node[selectedState = "true"]',
          style: {
            'border-width': 4,
            'border-color': '#38bdf8',
          },
        },
        {
          selector: 'node[simState = "selected"]',
          style: {
            'border-width': 4,
            'border-color': '#22c55e',
          },
        },
        {
          selector: 'node[simState = "pruned"]',
          style: {
            opacity: 0.25,
          },
        },
        {
          selector: 'edge',
          style: {
            width: 1.75,
            'line-color': '#64748b',
            'target-arrow-color': '#64748b',
            'target-arrow-shape': 'triangle',
            'curve-style': 'bezier',
            label: 'data(relation)',
            'font-size': '9px',
            color: '#94a3b8',
            'text-background-color': '#0f172a',
            'text-background-opacity': 0.75,
            'text-background-padding': '2px',
          },
        },
        {
          selector: 'edge[relation = "DEPENDS_ON"]',
          style: { 'line-color': '#34d399', 'target-arrow-color': '#34d399' },
        },
        {
          selector: 'edge[relation = "REQUIRES"]',
          style: { 'line-color': '#818cf8', 'target-arrow-color': '#818cf8' },
        },
        {
          selector: 'edge[relation = "APPLIES_TO"]',
          style: {
            'line-color': '#fbbf24',
            'target-arrow-color': '#fbbf24',
            'line-style': 'dashed',
          },
        },
        {
          selector: 'edge[relation = "CONFLICTS_WITH"]',
          style: {
            'line-color': '#f87171',
            'target-arrow-color': '#f87171',
            'line-style': 'dotted',
          },
        },
      ],
    });

    this.cy.on('tap', 'node', (evt) => {
      const id = evt.target.id();
      if (id) this.nodeSelected.emit(id);
    });

    this.syncGraph(this.nodes(), this.edges(), this.selectedNodeId(), this.simulation());
  }

  fitView(): void {
    this.cy?.fit(undefined, 36);
  }

  ngOnDestroy(): void {
    this.cy?.destroy();
    this.cy = null;
  }

  private syncGraph(
    nodes: readonly FactoryCapabilityNodeRecord[],
    edges: readonly FactoryCapabilityEdgeRecord[],
    selectedId: string | null,
    sim: FactoryCapabilityHydrationResult | null,
  ): void {
    if (!this.cy) return;
    const nodeIds = new Set(nodes.map((n) => n.id));
    const simSelected = new Set(sim?.nodes.map((n) => n.id) ?? []);

    const elements: ElementDefinition[] = [];
    for (const node of nodes) {
      let simState = 'none';
      if (sim) {
        simState = simSelected.has(node.id) ? 'selected' : 'pruned';
      }
      const cascaded =
        'cascadedDisabled' in node && Boolean((node as { cascadedDisabled?: boolean }).cascadedDisabled);
      elements.push({
        data: {
          id: node.id,
          label: `${node.name}\n(${node.tokenCost}t)`,
          kind: node.kind,
          disabled: node.enabled ? 'false' : 'true',
          cascadedDisabled: cascaded ? 'true' : 'false',
          selectedState: node.id === selectedId ? 'true' : 'false',
          simState,
        },
      });
    }

    for (const edge of edges) {
      if (!nodeIds.has(edge.sourceId) || !nodeIds.has(edge.targetId)) continue;
      elements.push({
        data: {
          id: `${edge.sourceId}->${edge.targetId}:${edge.relation}`,
          source: edge.sourceId,
          target: edge.targetId,
          relation: edge.relation,
        },
      });
    }

    this.cy.elements().remove();
    this.cy.add(elements);
    this.cy
      .layout({
        name: 'dagre',
        rankDir: 'TB',
        nodeSep: 42,
        rankSep: 64,
        animate: false,
      } as cytoscape.LayoutOptions)
      .run();
    this.cy.fit(undefined, 36);
  }
}
