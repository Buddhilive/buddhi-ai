import { isPlatformBrowser } from '@angular/common';
import {
  AfterViewInit,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  output,
  PLATFORM_ID,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { LkBadge } from '../../../components/ui/badge';
import { FactoryOrchestratorService } from '../../../services/software-factory/factory-orchestrator.service';
import {
  FACTORY_ROLE_LABELS,
  type FactoryOrchestratorEvent,
  type FactoryPhase,
  type FactoryProjectStatus,
  type FactoryRole,
} from '../../../services/software-factory/factory.types';
import {
  drawFactoryAgentSprite,
  drawFactorySpeechBubble,
  FACTORY_AGENT_APPEARANCES,
  FACTORY_GRID_COLS,
  FACTORY_GRID_ROWS,
  FACTORY_NATIVE_H,
  FACTORY_NATIVE_W,
  type FactoryPixelFacing,
  type FactoryStationId,
  FACTORY_TILE,
  renderAnimatedFactoryDetails,
  renderStaticFactoryBackground,
} from './factory-pixel-art';

interface GridPos {
  readonly col: number;
  readonly row: number;
}

export interface FactoryStationDef {
  readonly id: FactoryStationId;
  readonly label: string;
  readonly accent: string;
  readonly anchor: GridPos;
  readonly hitRect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

export const FACTORY_STATIONS: readonly FactoryStationDef[] = [
  {
    id: 'product_desk',
    label: 'PM DESK',
    accent: '#f59e0b',
    anchor: { col: 5, row: 6 },
    hitRect: { x: 16, y: 80, w: 66, h: 42 },
  },
  {
    id: 'architecture_board',
    label: 'ARCH BOARD',
    accent: '#14b8a6',
    anchor: { col: 11, row: 4 },
    hitRect: { x: 144, y: 6, w: 96, h: 48 },
  },
  {
    id: 'coding_cubicles',
    label: 'CODING BAY',
    accent: '#6366f1',
    anchor: { col: 15, row: 6 },
    hitRect: { x: 256, y: 68, w: 78, h: 52 },
  },
  {
    id: 'sandbox_lab',
    label: 'SANDBOX LAB',
    accent: '#ec4899',
    anchor: { col: 15, row: 10 },
    hitRect: { x: 256, y: 144, w: 78, h: 46 },
  },
  {
    id: 'release_dock',
    label: 'RELEASE DOCK',
    accent: '#10b981',
    anchor: { col: 5, row: 10 },
    hitRect: { x: 16, y: 146, w: 66, h: 42 },
  },
];

const USER_APPROVAL_DESK_ANCHOR: GridPos = { col: 10, row: 11 };

const HOME_POSITIONS: Readonly<Record<FactoryRole, GridPos>> = {
  business_analyst: { col: 5, row: 5 },
  product_manager: { col: 5, row: 7 },
  architect: { col: 11, row: 4 },
  engineer: { col: 15, row: 6 },
  qa_engineer: { col: 15, row: 10 },
};

const ROLE_ORDER: readonly FactoryRole[] = [
  'business_analyst',
  'product_manager',
  'architect',
  'engineer',
  'qa_engineer',
];

// Blocked walls & furniture tiles for 4-directional A* pathfinding
const BLOCKED_TILES = new Set<string>([
  ...Array.from({ length: FACTORY_GRID_COLS }, (_, c) => `${c},0`),
  ...Array.from({ length: FACTORY_GRID_COLS }, (_, c) => `${c},1`),
  ...Array.from({ length: FACTORY_GRID_COLS }, (_, c) => `${c},2`),
  ...Array.from({ length: FACTORY_GRID_COLS }, (_, c) => `${c},13`),
  ...Array.from({ length: FACTORY_GRID_COLS }, (_, c) => `${c},14`),
  // Plants
  '1,3', '20,3', '1,12', '20,12',
  // Product desk (left-upper)
  '1,5', '2,5', '3,5', '4,5',
  '1,6', '2,6', '3,6', '4,6',
  '1,7', '2,7', '3,7', '4,7',
  // Release dock (left-lower)
  '1,9', '2,9', '3,9', '4,9',
  '1,10', '2,10', '3,10', '4,10',
  '1,11', '2,11', '3,11', '4,11',
  // Coding cubicles (right-upper)
  '16,4', '17,4', '18,4', '19,4', '20,4',
  '16,5', '17,5', '18,5', '19,5', '20,5',
  '16,6', '17,6', '18,6', '19,6', '20,6',
  '16,7', '17,7', '18,7', '19,7', '20,7',
  // Sandbox lab (right-lower)
  '16,9', '17,9', '18,9', '19,9', '20,9',
  '16,10', '17,10', '18,10', '19,10', '20,10',
  '16,11', '17,11', '18,11', '19,11', '20,11',
  // Foreground user review desk
  '9,12', '10,12', '11,12', '12,12',
]);

interface FactoryAgentRuntime {
  readonly role: FactoryRole;
  x: number;
  y: number;
  path: GridPos[];
  facing: FactoryPixelFacing;
  walkFrame: number;
  bubbleText: string | null;
}

function tileKey(col: number, row: number): string {
  return `${col},${row}`;
}

export function findFactoryGridPath(start: GridPos, goal: GridPos): GridPos[] {
  const sCol = Math.max(1, Math.min(FACTORY_GRID_COLS - 2, Math.round(start.col)));
  const sRow = Math.max(3, Math.min(FACTORY_GRID_ROWS - 3, Math.round(start.row)));
  const gCol = Math.max(1, Math.min(FACTORY_GRID_COLS - 2, Math.round(goal.col)));
  const gRow = Math.max(3, Math.min(FACTORY_GRID_ROWS - 3, Math.round(goal.row)));

  if (sCol === gCol && sRow === gRow) return [];

  const open: { col: number; row: number; g: number; f: number }[] = [
    { col: sCol, row: sRow, g: 0, f: Math.abs(gCol - sCol) + Math.abs(gRow - sRow) },
  ];
  const cameFrom = new Map<string, GridPos>();
  const gScore = new Map<string, number>([[tileKey(sCol, sRow), 0]]);
  const dirs: readonly GridPos[] = [
    { col: 0, row: -1 },
    { col: 0, row: 1 },
    { col: -1, row: 0 },
    { col: 1, row: 0 },
  ];

  while (open.length > 0) {
    open.sort((a, b) => a.f - b.f);
    const curr = open.shift()!;
    if (curr.col === gCol && curr.row === gRow) {
      const path: GridPos[] = [];
      let k = tileKey(curr.col, curr.row);
      let pos: GridPos = { col: curr.col, row: curr.row };
      while (cameFrom.has(k)) {
        path.unshift(pos);
        pos = cameFrom.get(k)!;
        k = tileKey(pos.col, pos.row);
      }
      return path;
    }

    for (const d of dirs) {
      const nc = curr.col + d.col;
      const nr = curr.row + d.row;
      if (nc < 1 || nc >= FACTORY_GRID_COLS - 1 || nr < 3 || nr >= FACTORY_GRID_ROWS - 2) continue;
      const nk = tileKey(nc, nr);
      if (BLOCKED_TILES.has(nk) && !(nc === gCol && nr === gRow)) continue;
      const tentativeG = curr.g + 1;
      if (tentativeG < (gScore.get(nk) ?? Infinity)) {
        cameFrom.set(nk, { col: curr.col, row: curr.row });
        gScore.set(nk, tentativeG);
        open.push({
          col: nc,
          row: nr,
          g: tentativeG,
          f: tentativeG + Math.abs(gCol - nc) + Math.abs(gRow - nr),
        });
      }
    }
  }

  return [{ col: gCol, row: gRow }];
}

function stationForPhase(phase: FactoryPhase): FactoryStationId {
  switch (phase) {
    case 'requirements':
    case 'plan_gate':
      return 'product_desk';
    case 'architecture':
      return 'architecture_board';
    case 'tdd_specs':
      return 'sandbox_lab';
    case 'coding':
      return 'coding_cubicles';
    case 'verification':
      return 'sandbox_lab';
    case 'documentation':
    case 'completed':
      return 'release_dock';
    default:
      return 'product_desk';
  }
}

@Component({
  selector: 'app-factory-simulation-canvas',
  imports: [LkBadge],
  host: {
    class: 'relative block h-full w-full overflow-hidden bg-[#1a120d] select-none',
  },
  template: `
    <div #viewportHost class="relative flex h-full w-full items-center justify-center overflow-hidden">
      <canvas
        #pixelCanvas
        class="block h-full w-full cursor-pointer"
        style="image-rendering: pixelated; image-rendering: crisp-edges;"
        aria-label="Software Factory 2D floor simulation"
        (click)="onCanvasClick($event)"
      ></canvas>

      <!-- Top HUD Overlay -->
      <div
        class="pointer-events-none absolute top-2.5 right-3 left-3 z-10 flex flex-wrap items-center gap-2"
      >
        <span
          lkBadge
          [variant]="isRunning() ? 'default' : 'secondary'"
          class="pointer-events-auto gap-1.5 shadow-sm backdrop-blur-sm"
        >
          <span class="size-2 shrink-0 rounded-full" [class]="hudDotClass()"></span>
          <span>{{ hudStatusLabel() }}</span>
        </span>

        @if (activeBanner(); as banner) {
          <span
            lkBadge
            variant="outline"
            class="pointer-events-auto max-w-full truncate bg-background/90 shadow-sm backdrop-blur-sm"
            [title]="banner"
          >
            {{ banner }}
          </span>
        }
      </div>

      <!-- Bottom Active Agent Status Chips (read-only; click agent sprites on canvas to inspect) -->
      <div
        class="pointer-events-none absolute right-3 bottom-2.5 left-3 z-10 flex flex-wrap items-center justify-center gap-1.5"
        role="status"
        aria-live="polite"
        aria-label="Active factory agent indicator"
      >
        @for (role of roleOrder; track role) {
          <span
            class="flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium shadow-sm backdrop-blur-sm transition-all"
            [attr.data-active]="activeRole() === role ? 'true' : 'false'"
            [class]="
              activeRole() === role
                ? 'border-primary bg-primary text-primary-foreground ring-2 ring-primary/30'
                : 'border-border/50 bg-background/70 text-muted-foreground opacity-75'
            "
          >
            <span
              class="inline-block size-2 shrink-0 rounded-full"
              [class.animate-pulse]="activeRole() === role"
              [style.background-color]="appearances[role].accentHex"
            ></span>
            <span>{{ roleLabels[role] }}</span>
            @if (activeRole() === role) {
              <span class="ml-0.5 text-[10px] font-semibold">●</span>
            }
          </span>
        }
      </div>
    </div>
  `,
})
export class FactorySimulationCanvasComponent implements AfterViewInit {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly orchestrator = inject(FactoryOrchestratorService);

  readonly phase = input<FactoryPhase>('idle');
  readonly status = input<FactoryProjectStatus>('idle');
  readonly activeRole = input<FactoryRole | null>(null);
  readonly isRunning = input<boolean>(false);
  readonly currentFilePath = input<string | null>(null);
  readonly sandboxReady = input<boolean>(false);
  readonly pauseReason = input<string | null>(null);
  readonly selectedRole = input<FactoryRole>('product_manager');

  readonly agentSelected = output<FactoryRole>();
  readonly stationSelected = output<FactoryStationId>();
  readonly approvalPromptClicked = output<void>();

  private readonly viewportHost = viewChild<ElementRef<HTMLDivElement>>('viewportHost');
  private readonly pixelCanvas = viewChild<ElementRef<HTMLCanvasElement>>('pixelCanvas');

  protected readonly roleOrder = ROLE_ORDER;
  protected readonly roleLabels = FACTORY_ROLE_LABELS;
  protected readonly appearances = FACTORY_AGENT_APPEARANCES;
  protected readonly activeBanner = signal<string | null>(null);

  protected readonly waitingForUser = computed(
    () =>
      this.status() === 'waiting_plan' ||
      (this.status() === 'paused' && Boolean(this.pauseReason())),
  );

  protected readonly hudStatusLabel = computed(() => {
    if (this.isRunning()) return 'Factory Active';
    switch (this.status()) {
      case 'waiting_plan':
        return 'Plan Gate — Approval Needed';
      case 'paused':
        return 'Paused at Checkpoint';
      case 'completed':
        return 'Build Completed';
      case 'error':
        return 'Needs Attention';
      default:
        return 'Studio Idle — Ready to Build';
    }
  });

  protected readonly hudDotClass = computed(() => {
    if (this.isRunning()) return 'animate-pulse bg-emerald-400';
    switch (this.status()) {
      case 'waiting_plan':
        return 'animate-pulse bg-amber-400';
      case 'completed':
        return 'bg-emerald-500';
      case 'error':
        return 'bg-destructive';
      default:
        return 'bg-muted-foreground/60';
    }
  });

  private readonly agents = new Map<FactoryRole, FactoryAgentRuntime>(
    ROLE_ORDER.map((role) => [
      role,
      {
        role,
        x: HOME_POSITIONS[role].col,
        y: HOME_POSITIONS[role].row,
        path: [],
        facing: 'down',
        walkFrame: 0,
        bubbleText: null,
      },
    ]),
  );

  private staticBgCanvas: HTMLCanvasElement | null = null;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lastFrameTs = 0;
  private renderTransform = { offsetX: 0, offsetY: 0, scale: 1 };

  constructor() {
    this.orchestrator.events$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((ev) => this.handleOrchestratorEvent(ev));

    effect(() => {
      const phase = this.phase();
      const status = this.status();
      const role = this.activeRole();
      const filePath = this.currentFilePath();
      const waiting = this.waitingForUser();
      this.syncAgentTargets(phase, status, role, filePath, waiting);
    });
  }

  ngAfterViewInit(): void {
    if (!this.isBrowser) return;

    this.buildStaticBackground();
    this.updateCanvasSize();

    const host = this.viewportHost()?.nativeElement;
    if (host && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.updateCanvasSize());
      this.resizeObserver.observe(host);
    }

    this.lastFrameTs = performance.now();
    const tick = (now: number): void => {
      const dtSec = Math.min(0.1, Math.max(0.001, (now - this.lastFrameTs) / 1000));
      this.lastFrameTs = now;
      this.stepAgents(dtSec);
      this.drawFrame(now);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);

    this.destroyRef.onDestroy(() => {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.resizeObserver?.disconnect();
      this.resizeObserver = null;
    });
  }

  protected selectRole(role: FactoryRole): void {
    this.agentSelected.emit(role);
  }

  protected onCanvasClick(event: MouseEvent): void {
    const canvas = this.pixelCanvas()?.nativeElement;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const cssX = event.clientX - rect.left;
    const cssY = event.clientY - rect.top;
    const nativeX = (cssX - this.renderTransform.offsetX) / this.renderTransform.scale;
    const nativeY = (cssY - this.renderTransform.offsetY) / this.renderTransform.scale;

    if (nativeX < 0 || nativeX > FACTORY_NATIVE_W || nativeY < 0 || nativeY > FACTORY_NATIVE_H) {
      return;
    }

    // 1. Check agent hit boxes first
    for (const role of ROLE_ORDER) {
      const ag = this.agents.get(role);
      if (!ag) continue;
      const ax = ag.x * FACTORY_TILE;
      const ay = ag.y * FACTORY_TILE - 8;
      if (nativeX >= ax - 4 && nativeX <= ax + FACTORY_TILE + 4 && nativeY >= ay && nativeY <= ay + 26) {
        if (role === 'product_manager' && this.waitingForUser()) {
          this.approvalPromptClicked.emit();
        }
        this.agentSelected.emit(role);
        return;
      }
    }

    // 2. Check station hit boxes
    for (const station of FACTORY_STATIONS) {
      const r = station.hitRect;
      if (nativeX >= r.x && nativeX <= r.x + r.w && nativeY >= r.y && nativeY <= r.y + r.h) {
        this.stationSelected.emit(station.id);
        return;
      }
    }
  }

  private handleOrchestratorEvent(ev: FactoryOrchestratorEvent): void {
    this.activeBanner.set(ev.message);

    const role = ev.role ?? this.activeRole();
    if (!role) return;
    const ag = this.agents.get(role);
    if (!ag) return;

    switch (ev.kind) {
      case 'rlm_inspected':
        ag.bubbleText = 'RLM depth-1 slice…';
        break;
      case 'file_written':
        ag.bubbleText = ev.filePath ? `Wrote ${ev.filePath}` : 'File written';
        break;
      case 'file_patched':
        ag.bubbleText = ev.filePath ? `Patched ${ev.filePath}` : 'Patched file';
        break;
      case 'verification_started':
        ag.bubbleText = 'Running checks…';
        break;
      case 'plan_gate_waiting':
        ag.bubbleText = 'Plan ready — approve?';
        break;
      case 'guardrail_pause':
        ag.bubbleText = 'Stalled — need review';
        break;
      case 'project_completed':
        ag.bubbleText = 'Release ready!';
        break;
      default:
        ag.bubbleText = ev.message.slice(0, 26);
        break;
    }
  }

  private syncAgentTargets(
    phase: FactoryPhase,
    status: FactoryProjectStatus,
    activeRole: FactoryRole | null,
    filePath: string | null,
    waitingForUser: boolean,
  ): void {
    // Clear stale bubbles on non-active agents
    for (const role of ROLE_ORDER) {
      const ag = this.agents.get(role)!;
      if (role !== activeRole && !(waitingForUser && role === 'product_manager')) {
        ag.bubbleText = null;
        this.routeAgentTo(ag, HOME_POSITIONS[role]);
      }
    }

    if (waitingForUser) {
      const pm = this.agents.get('product_manager')!;
      this.routeAgentTo(pm, USER_APPROVAL_DESK_ANCHOR);
      pm.bubbleText = status === 'waiting_plan' ? 'Approve Blueprint?' : 'QA stalled — review?';
      this.activeBanner.set(
        status === 'waiting_plan'
          ? 'PM brought the Blueprint DAG for your approval'
          : (this.pauseReason() ?? 'Paused — review required'),
      );
      return;
    }

    if (activeRole) {
      const ag = this.agents.get(activeRole)!;
      const targetStationId = stationForPhase(phase);
      const station = FACTORY_STATIONS.find((s) => s.id === targetStationId);
      if (station) {
        this.routeAgentTo(ag, station.anchor);
      }

      if (phase === 'coding' && filePath) {
        ag.bubbleText = `Writing ${filePath}`;
      } else if (phase === 'requirements') {
        ag.bubbleText = 'Drafting PRD…';
      } else if (phase === 'architecture') {
        ag.bubbleText = 'Designing DAG…';
      } else if (phase === 'verification') {
        ag.bubbleText = 'Verifying build…';
      } else if (phase === 'documentation') {
        ag.bubbleText = 'Writing README…';
      } else if (phase === 'completed') {
        ag.bubbleText = 'Release ready!';
      }
    }
  }

  private routeAgentTo(ag: FactoryAgentRuntime, goal: GridPos): void {
    const curr: GridPos = { col: Math.round(ag.x), row: Math.round(ag.y) };
    if (curr.col === goal.col && curr.row === goal.row) {
      ag.path = [];
      return;
    }
    const last = ag.path[ag.path.length - 1];
    if (last && last.col === goal.col && last.row === goal.row) {
      return;
    }
    ag.path = findFactoryGridPath(curr, goal);
  }

  private stepAgents(dtSec: number): void {
    const speedTilesPerSec = 3.8;
    const isRunning = this.isRunning();
    const activeRole = this.activeRole();

    for (const role of ROLE_ORDER) {
      const ag = this.agents.get(role)!;
      if (ag.path.length > 0) {
        const next = ag.path[0];
        const dx = next.col - ag.x;
        const dy = next.row - ag.y;
        const dist = Math.hypot(dx, dy);
        const step = speedTilesPerSec * dtSec;

        if (Math.abs(dx) >= Math.abs(dy)) {
          ag.facing = dx < 0 ? 'left' : 'right';
        } else {
          ag.facing = dy < 0 ? 'up' : 'down';
        }

        if (dist <= step) {
          ag.x = next.col;
          ag.y = next.row;
          ag.path.shift();
        } else {
          ag.x += (dx / dist) * step;
          ag.y += (dy / dist) * step;
        }
        ag.walkFrame = (ag.walkFrame + dtSec * 8) % 2;
      } else if (isRunning && activeRole === role) {
        ag.facing = role === 'architect' ? 'up' : role === 'product_manager' ? 'left' : 'right';
        ag.walkFrame = (ag.walkFrame + dtSec * 4.5) % 2;
      } else {
        ag.facing = 'down';
        ag.walkFrame = 0;
      }
    }
  }

  private buildStaticBackground(): void {
    if (typeof document === 'undefined') return;
    const offscreen = document.createElement('canvas');
    offscreen.width = FACTORY_NATIVE_W;
    offscreen.height = FACTORY_NATIVE_H;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    renderStaticFactoryBackground(ctx);
    this.staticBgCanvas = offscreen;
  }

  private updateCanvasSize(): void {
    const host = this.viewportHost()?.nativeElement;
    const canvas = this.pixelCanvas()?.nativeElement;
    if (!host || !canvas) return;

    const width = Math.max(1, Math.floor(host.clientWidth));
    const height = Math.max(1, Math.floor(host.clientHeight));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const scale = Math.min(width / FACTORY_NATIVE_W, height / FACTORY_NATIVE_H);
    const drawW = FACTORY_NATIVE_W * scale;
    const drawH = FACTORY_NATIVE_H * scale;
    this.renderTransform = {
      offsetX: Math.floor((width - drawW) / 2),
      offsetY: Math.floor((height - drawH) / 2),
      scale,
    };
  }

  private drawFrame(now: number): void {
    const canvas = this.pixelCanvas()?.nativeElement;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = canvas.width / dpr;
    const cssH = canvas.height / dpr;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#1a120d';
    ctx.fillRect(0, 0, cssW, cssH);

    ctx.translate(this.renderTransform.offsetX, this.renderTransform.offsetY);
    ctx.scale(this.renderTransform.scale, this.renderTransform.scale);

    if (this.staticBgCanvas) {
      ctx.drawImage(this.staticBgCanvas, 0, 0);
    }

    renderAnimatedFactoryDetails(ctx, now, {
      phase: this.phase(),
      isRunning: this.isRunning(),
      sandboxReady: this.sandboxReady(),
      waitingForUser: this.waitingForUser(),
    });

    // Draw agents depth-sorted by Y
    const sortedAgents = Array.from(this.agents.values()).sort((a, b) => a.y - b.y);
    const activeRole = this.activeRole();
    const selectedRole = this.selectedRole();
    const isRunning = this.isRunning();

    for (const ag of sortedAgents) {
      const isActive = activeRole === ag.role;
      drawFactoryAgentSprite(ctx, ag.role, ag.x, ag.y, ag.facing, ag.walkFrame, {
        active: isActive,
        selected: selectedRole === ag.role,
        working: isActive && isRunning && ag.path.length === 0,
      });
    }

    // Draw speech bubbles on top of all sprites
    for (const ag of sortedAgents) {
      if (ag.bubbleText) {
        drawFactorySpeechBubble(
          ctx,
          ag.x,
          ag.y,
          ag.bubbleText,
          FACTORY_AGENT_APPEARANCES[ag.role].accentHex,
        );
      }
    }

    ctx.restore();
  }
}
