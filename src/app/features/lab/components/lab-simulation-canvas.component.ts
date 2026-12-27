import { isPlatformBrowser } from '@angular/common';
import {
  AfterViewInit,
  Component,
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
import {
  LAB_AGENT_PROFILES,
  type LabAgentRole,
  type LabEvent,
  type LabStationId,
} from '../../../services/lab/lab.types';
import { LabWorkflowService } from '../../../services/lab/lab-workflow.service';

// Tile grid dimensions (3/4 top-down oblique perspective, crisp pixel art)
const GRID_COLS = 20;
const GRID_ROWS = 13;
const TILE = 16; // Logical pixels per tile (320 x 208 native pixel art canvas)
const NATIVE_W = GRID_COLS * TILE; // 320
const NATIVE_H = GRID_ROWS * TILE; // 208

type Facing = 'down' | 'up' | 'left' | 'right';

interface GridPos {
  readonly col: number;
  readonly row: number;
}

interface StationDef {
  readonly id: LabStationId;
  readonly label: string;
  readonly accent: string;
  readonly anchor: GridPos; // Tile where active scientist stands
  readonly idleSlots: readonly GridPos[];
}

const STATIONS: readonly StationDef[] = [
  {
    id: 'library',
    label: 'LIBRARY',
    accent: '#f59e0b',
    anchor: { col: 3, row: 4 },
    idleSlots: [
      { col: 2, row: 5 },
      { col: 4, row: 5 },
    ],
  },
  {
    id: 'whiteboard',
    label: 'PLANNING',
    accent: '#14b8a6',
    anchor: { col: 10, row: 4 },
    idleSlots: [
      { col: 9, row: 5 },
      { col: 11, row: 5 },
    ],
  },
  {
    id: 'workbench',
    label: 'PYODIDE',
    accent: '#ec4899',
    anchor: { col: 16, row: 4 },
    idleSlots: [
      { col: 15, row: 5 },
      { col: 17, row: 5 },
    ],
  },
  {
    id: 'critique_desk',
    label: 'REVIEW',
    accent: '#8b5cf6',
    anchor: { col: 4, row: 10 },
    idleSlots: [
      { col: 3, row: 9 },
      { col: 5, row: 9 },
    ],
  },
  {
    id: 'agentrxiv_terminal',
    label: 'AGENTRXIV',
    accent: '#10b981',
    anchor: { col: 15, row: 10 },
    idleSlots: [
      { col: 14, row: 9 },
      { col: 16, row: 9 },
    ],
  },
];

// Blocked furniture tiles for A* pathfinding
const BLOCKED_TILES = new Set<string>([
  // Top back wall (rows 0..1)
  ...Array.from({ length: GRID_COLS }, (_, c) => `${c},0`),
  ...Array.from({ length: GRID_COLS }, (_, c) => `${c},1`),
  // Library desk & bookshelves
  '1,2', '2,2', '3,2', '4,2', '2,3', '3,3', '4,3',
  // Whiteboard table
  '9,3', '10,3', '11,3',
  // Pyodide compute bench
  '15,2', '16,2', '17,2', '15,3', '16,3', '17,3',
  // Critique desk
  '2,10', '3,10', '2,11', '3,11',
  // AgentRxiv server rack
  '16,10', '17,10', '16,11', '17,11',
]);

const ROLE_ORDER: readonly LabAgentRole[] = [
  'professor',
  'postdoc',
  'phd_student',
  'engineer',
  'reviewer',
];

const AGENT_HAIR_COLORS: Record<LabAgentRole, string> = {
  professor: '#cbd5e1',
  postdoc: '#1e1b4b',
  phd_student: '#451a03',
  engineer: '#0f172a',
  reviewer: '#7c2d12',
};

const AGENT_SKIN_COLORS: Record<LabAgentRole, string> = {
  professor: '#f5cfa0',
  postdoc: '#c68642',
  phd_student: '#8d5524',
  engineer: '#f8d9b8',
  reviewer: '#f1c27d',
};

interface PixelAgentState {
  role: LabAgentRole;
  x: number; // in tile coordinates (float)
  y: number;
  path: GridPos[];
  facing: Facing;
  walkFrame: number;
  active: boolean;
  bubbleText: string | null;
  station: LabStationId;
}

function tileKey(c: number, r: number): string {
  return `${c},${r}`;
}

/**
 * Simple 4-directional A* pathfinding on the 20x13 tile grid.
 */
function findGridPath(start: GridPos, goal: GridPos): GridPos[] {
  const sCol = Math.max(1, Math.min(GRID_COLS - 2, Math.round(start.col)));
  const sRow = Math.max(2, Math.min(GRID_ROWS - 2, Math.round(start.row)));
  const gCol = Math.max(1, Math.min(GRID_COLS - 2, Math.round(goal.col)));
  const gRow = Math.max(2, Math.min(GRID_ROWS - 2, Math.round(goal.row)));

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
      let curPos: GridPos = { col: curr.col, row: curr.row };
      while (cameFrom.has(k)) {
        path.unshift(curPos);
        curPos = cameFrom.get(k)!;
        k = tileKey(curPos.col, curPos.row);
      }
      return path;
    }

    for (const d of dirs) {
      const nc = curr.col + d.col;
      const nr = curr.row + d.row;
      if (nc < 1 || nc >= GRID_COLS - 1 || nr < 2 || nr >= GRID_ROWS - 1) continue;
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

@Component({
  selector: 'app-lab-simulation-canvas',
  imports: [LkBadge],
  host: {
    class: 'relative block h-full w-full overflow-hidden bg-[#121622] select-none',
  },
  template: `
    <div #viewportHost class="relative flex h-full w-full items-center justify-center overflow-hidden">
      <canvas
        #pixelCanvas
        class="block h-full w-full cursor-pointer"
        style="image-rendering: pixelated; image-rendering: crisp-edges;"
        (click)="onCanvasClick($event)"
      ></canvas>

      <!-- Top-left HUD -->
      <div class="pointer-events-none absolute top-3 left-3 z-10 flex flex-wrap items-center gap-2">
        <span
          lkBadge
          [variant]="isRunning() ? 'default' : 'secondary'"
          class="pointer-events-auto shadow-sm backdrop-blur-sm"
        >
          @if (isRunning()) {
            <span class="mr-1.5 inline-block size-2 animate-pulse rounded-full bg-emerald-400"></span>
            Lab Active
          } @else {
            <span class="mr-1.5 inline-block size-2 rounded-full bg-muted-foreground/60"></span>
            Scientists Idle — Awaiting Hypothesis
          }
        </span>

        @if (activeStatusBanner(); as banner) {
          <span
            lkBadge
            variant="outline"
            class="pointer-events-auto max-w-sm truncate bg-background/90 shadow-sm backdrop-blur-sm"
          >
            {{ banner }}
          </span>
        }
      </div>

      <!-- Bottom Agent Selector Legend -->
      <div
        class="absolute right-3 bottom-3 left-3 z-10 flex flex-wrap items-center justify-center gap-1.5"
      >
        @for (role of roleOrder; track role) {
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium shadow-sm backdrop-blur-sm transition-colors"
            [class]="
              selectedRole() === role
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border/70 bg-background/85 text-foreground hover:bg-accent'
            "
            (click)="selectRole(role)"
          >
            <span
              class="inline-block size-2 rounded-full"
              [style.background-color]="agentProfiles[role].colorHex"
            ></span>
            <span>{{ agentProfiles[role].title }}</span>
            @if (activeRole() === role) {
              <span class="ml-0.5 animate-pulse text-[10px]">●</span>
            }
          </button>
        }
      </div>
    </div>
  `,
})
export class LabSimulationCanvasComponent implements AfterViewInit {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly workflow = inject(LabWorkflowService);

  readonly isRunning = input<boolean>(false);
  readonly activeRole = input<LabAgentRole | null>(null);
  readonly selectedRole = input<LabAgentRole>('professor');
  readonly agentSelected = output<LabAgentRole>();

  private readonly viewportHost = viewChild<ElementRef<HTMLDivElement>>('viewportHost');
  private readonly pixelCanvas = viewChild<ElementRef<HTMLCanvasElement>>('pixelCanvas');

  protected readonly activeStatusBanner = signal<string | null>(null);
  protected readonly roleOrder = ROLE_ORDER;
  protected readonly agentProfiles = LAB_AGENT_PROFILES;

  private readonly agents = new Map<LabAgentRole, PixelAgentState>();
  private offscreen: HTMLCanvasElement | null = null;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lastFrameTime = 0;
  private idleWanderTimer = 0;

  private pyodideScreenColor = '#38bdf8';
  private rxivPulseUntil = 0;

  // Cached transform for mapping clicks from display canvas to logical pixel coordinates
  private drawRect = { x: 0, y: 0, w: NATIVE_W, h: NATIVE_H, scale: 1 };

  constructor() {
    const initialSpots: Record<LabAgentRole, GridPos> = {
      professor: { col: 9, row: 5 },
      postdoc: { col: 11, row: 5 },
      phd_student: { col: 3, row: 5 },
      engineer: { col: 16, row: 5 },
      reviewer: { col: 4, row: 9 },
    };

    for (const role of ROLE_ORDER) {
      const profile = LAB_AGENT_PROFILES[role];
      const spot = initialSpots[role];
      this.agents.set(role, {
        role,
        x: spot.col,
        y: spot.row,
        path: [],
        facing: 'down',
        walkFrame: 0,
        active: false,
        bubbleText: null,
        station: profile.homeStation,
      });
    }

    this.workflow.events$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((ev) => {
      this.handleLabEvent(ev);
    });

    effect(() => {
      const current = this.activeRole();
      for (const [role, st] of this.agents) {
        st.active = role === current;
        if (role !== current && !this.isRunning()) {
          st.bubbleText = null;
        }
      }
    });

    this.destroyRef.onDestroy(() => {
      if (this.rafId !== null) cancelAnimationFrame(this.rafId);
      this.resizeObserver?.disconnect();
    });
  }

  ngAfterViewInit(): void {
    if (!this.isBrowser) return;

    this.offscreen = document.createElement('canvas');
    this.offscreen.width = NATIVE_W;
    this.offscreen.height = NATIVE_H;

    this.handleResize();
    const host = this.viewportHost()?.nativeElement;
    if (host && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(host);
    }

    this.startLoop();
  }

  protected selectRole(role: LabAgentRole): void {
    this.agentSelected.emit(role);
  }

  protected onCanvasClick(event: MouseEvent): void {
    const canvas = this.pixelCanvas()?.nativeElement;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;

    // Convert to native pixel coords
    const nx = (mx - this.drawRect.x) / this.drawRect.scale;
    const ny = (my - this.drawRect.y) / this.drawRect.scale;

    let closest: LabAgentRole | null = null;
    let bestDist = 18;
    for (const [role, st] of this.agents) {
      const ax = (st.x + 0.5) * TILE;
      const ay = (st.y + 0.4) * TILE;
      const dist = Math.hypot(nx - ax, ny - ay);
      if (dist < bestDist) {
        bestDist = dist;
        closest = role;
      }
    }
    if (closest) {
      this.agentSelected.emit(closest);
    }
  }

  private handleLabEvent(event: LabEvent): void {
    switch (event.type) {
      case 'agent_moved': {
        this.clearOtherBubbles(event.role);
        const st = this.agents.get(event.role);
        const station = STATIONS.find((s) => s.id === event.station);
        if (st && station) {
          st.station = event.station;
          st.path = findGridPath({ col: st.x, row: st.y }, station.anchor);
          st.bubbleText = event.label;
        }
        this.activeStatusBanner.set(event.label);
        break;
      }
      case 'agent_thinking': {
        this.clearOtherBubbles(event.role);
        const st = this.agents.get(event.role);
        if (st) {
          st.bubbleText = event.message;
        }
        this.activeStatusBanner.set(event.message);
        break;
      }
      case 'code_run': {
        this.pyodideScreenColor =
          event.status === 'running'
            ? '#f59e0b'
            : event.status === 'success'
              ? '#10b981'
              : '#ef4444';
        const eng = this.agents.get(event.role);
        if (eng) {
          eng.bubbleText = event.summary;
        }
        this.activeStatusBanner.set(event.summary);
        break;
      }
      case 'preprint_published': {
        this.rxivPulseUntil = performance.now() + 8000;
        const prof = this.agents.get('professor');
        if (prof) {
          const rxiv = STATIONS.find((s) => s.id === 'agentrxiv_terminal')!;
          prof.path = findGridPath({ col: prof.x, row: prof.y }, rxiv.anchor);
          prof.bubbleText = 'Published to AgentRxiv!';
        }
        this.activeStatusBanner.set(`Published to Local AgentRxiv: ${event.title}`);
        break;
      }
      case 'checkpoint_paused': {
        this.activeStatusBanner.set('Checkpoint saved — review or continue');
        for (const st of this.agents.values()) {
          if (st.active) {
            st.bubbleText = 'Checkpoint saved! Ready for review.';
          }
        }
        break;
      }
      case 'lab_idle': {
        this.activeStatusBanner.set(null);
        for (const st of this.agents.values()) {
          st.bubbleText = null;
        }
        break;
      }
    }
  }

  private clearOtherBubbles(activeRole: LabAgentRole): void {
    for (const [role, st] of this.agents) {
      if (role !== activeRole) {
        st.bubbleText = null;
      }
    }
  }

  private handleResize(): void {
    const host = this.viewportHost()?.nativeElement;
    const canvas = this.pixelCanvas()?.nativeElement;
    if (!host || !canvas) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }

  private startLoop(): void {
    const tick = (now: number): void => {
      this.rafId = requestAnimationFrame(tick);

      // Gentle 20-30 FPS pixel-art cadence (zero GPU contention with LiteRT-LM)
      const minInterval = this.isRunning() ? 55 : 38;
      if (now - this.lastFrameTime < minInterval) return;
      const dt = Math.min(0.1, (now - this.lastFrameTime) / 1000 || 0.04);
      this.lastFrameTime = now;

      this.stepSimulation(dt);
      this.renderFrame(now);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stepSimulation(dt: number): void {
    const walkSpeed = 3.4; // tiles per second

    // Subtle idle wandering around home station when lab is idle
    if (!this.isRunning()) {
      this.idleWanderTimer += dt;
      if (this.idleWanderTimer > 3.2) {
        this.idleWanderTimer = 0;
        const pick = ROLE_ORDER[Math.floor(Math.random() * ROLE_ORDER.length)];
        const st = this.agents.get(pick);
        if (st && st.path.length === 0) {
          const home = STATIONS.find((s) => s.id === LAB_AGENT_PROFILES[pick].homeStation);
          if (home) {
            const slot = home.idleSlots[Math.floor(Math.random() * home.idleSlots.length)];
            st.path = findGridPath({ col: st.x, row: st.y }, slot);
          }
        }
      }
    }

    for (const st of this.agents.values()) {
      if (st.path.length === 0) {
        st.walkFrame = 0;
        continue;
      }

      const next = st.path[0];
      const dx = next.col - st.x;
      const dy = next.row - st.y;
      const dist = Math.hypot(dx, dy);

      if (Math.abs(dx) > Math.abs(dy)) {
        st.facing = dx > 0 ? 'right' : 'left';
      } else if (Math.abs(dy) > 0.01) {
        st.facing = dy > 0 ? 'down' : 'up';
      }

      if (dist <= walkSpeed * dt) {
        st.x = next.col;
        st.y = next.row;
        st.path.shift();
        if (st.path.length === 0) {
          st.facing = st.y <= 5 ? 'up' : 'down';
        }
      } else {
        st.x += (dx / dist) * walkSpeed * dt;
        st.y += (dy / dist) * walkSpeed * dt;
      }

      st.walkFrame = (st.walkFrame + dt * 9) % 4;
    }
  }

  private renderFrame(now: number): void {
    const canvas = this.pixelCanvas()?.nativeElement;
    if (!canvas || !this.offscreen) return;

    const pctx = this.offscreen.getContext('2d');
    const ctx = canvas.getContext('2d');
    if (!pctx || !ctx) return;

    pctx.imageSmoothingEnabled = false;
    this.drawPixelScene(pctx, now);

    // Blit crisp pixel-art canvas onto display canvas
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const displayW = canvas.width / dpr;
    const displayH = canvas.height / dpr;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#0e131f';
    ctx.fillRect(0, 0, displayW, displayH);

    // Fit with crisp aspect ratio, leaving breathing room for HUD pills
    const padX = 16;
    const padY = 44;
    const availW = Math.max(120, displayW - padX * 2);
    const availH = Math.max(100, displayH - padY * 2);
    const rawScale = Math.min(availW / NATIVE_W, availH / NATIVE_H);
    const scale = rawScale >= 2 ? Math.floor(rawScale * 2) / 2 : rawScale;
    const drawW = Math.round(NATIVE_W * scale);
    const drawH = Math.round(NATIVE_H * scale);
    const drawX = Math.round((displayW - drawW) / 2);
    const drawY = Math.round((displayH - drawH) / 2);

    this.drawRect = { x: drawX, y: drawY, w: drawW, h: drawH, scale };

    // Subtle pixel frame border around the lab room
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(drawX - 4, drawY - 4, drawW + 8, drawH + 8);
    ctx.drawImage(this.offscreen, 0, 0, NATIVE_W, NATIVE_H, drawX, drawY, drawW, drawH);

    // Draw crisp high-res pixel-styled station labels & agent speech bubbles on top
    this.drawStationLabelsOverlay(ctx);
    this.drawSpeechBubblesOverlay(ctx, now);

    ctx.restore();
  }

  private drawPixelScene(ctx: CanvasRenderingContext2D, now: number): void {
    // 1. Tile-based lab floor (checkerboard warm slate lab tiles)
    for (let r = 2; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const alt = (r + c) % 2 === 0;
        ctx.fillStyle = alt ? '#232c3d' : '#1f2737';
        ctx.fillRect(c * TILE, r * TILE, TILE, TILE);
        // Subtle 1px tile grout highlight
        ctx.fillStyle = '#293347';
        ctx.fillRect(c * TILE, r * TILE, TILE, 1);
      }
    }

    // Center lab corridor carpet accent
    ctx.fillStyle = '#28354a';
    ctx.fillRect(6 * TILE, 6 * TILE, 8 * TILE, 3 * TILE);
    ctx.fillStyle = '#334460';
    ctx.fillRect(6 * TILE + 2, 6 * TILE + 2, 8 * TILE - 4, 3 * TILE - 4);

    // 2. 3/4 Top-down oblique back wall (rows 0..1)
    ctx.fillStyle = '#313d54';
    ctx.fillRect(0, 0, NATIVE_W, TILE * 2);
    // Wall top trim / cornice
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, 0, NATIVE_W, 4);
    // Baseboard shadow separating wall from floor
    ctx.fillStyle = '#141a26';
    ctx.fillRect(0, TILE * 2 - 3, NATIVE_W, 3);
    // Side border walls
    ctx.fillStyle = '#1b2333';
    ctx.fillRect(0, 0, 4, NATIVE_H);
    ctx.fillRect(NATIVE_W - 4, 0, 4, NATIVE_H);
    ctx.fillRect(0, NATIVE_H - 4, NATIVE_W, 4);

    // Wall windows (pixel sky glow)
    this.drawPixelWindow(ctx, 6 * TILE, 6);
    this.drawPixelWindow(ctx, 13 * TILE, 6);

    // 3. Draw 3/4 oblique pixel-art stations
    this.drawLibraryStation(ctx);
    this.drawWhiteboardStation(ctx);
    this.drawPyodideStation(ctx, now);
    this.drawCritiqueStation(ctx);
    this.drawAgentRxivStation(ctx, now);

    // 4. Depth-sort scientists by Y coordinate (classic 3/4 oblique painter's algorithm)
    const sortedAgents = Array.from(this.agents.values()).sort((a, b) => a.y - b.y);
    for (const st of sortedAgents) {
      this.drawPixelScientist(ctx, st, now);
    }
  }

  private drawPixelWindow(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x, y, 22, 16);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(x + 2, y + 2, 18, 12);
    ctx.fillStyle = '#7dd3fc';
    ctx.fillRect(x + 3, y + 3, 7, 5);
    // Window mullion
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x + 10, y + 2, 2, 12);
    ctx.fillRect(x + 2, y + 8, 18, 2);
  }

  private drawLibraryStation(ctx: CanvasRenderingContext2D): void {
    // Bookshelf against back wall
    const bx = 1 * TILE;
    const by = 14;
    ctx.fillStyle = '#5c3317';
    ctx.fillRect(bx, by, 4 * TILE, 26);
    ctx.fillStyle = '#3d200d';
    ctx.fillRect(bx + 2, by + 3, 4 * TILE - 4, 20);

    // Colorful pixel books on 2 shelves
    const bookColors = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#a855f7', '#ec4899'];
    for (let row = 0; row < 2; row++) {
      const sy = by + 4 + row * 10;
      for (let i = 0; i < 14; i++) {
        ctx.fillStyle = bookColors[(i + row * 3) % bookColors.length];
        ctx.fillRect(bx + 3 + i * 4, sy, 3, 8);
      }
      ctx.fillStyle = '#7c4722';
      ctx.fillRect(bx + 2, sy + 8, 4 * TILE - 4, 2);
    }

    // Reading desk in front
    this.drawObliqueDesk(ctx, 2 * TILE, 3 * TILE, 3 * TILE, 14, '#784421', '#5a3116');
    // Open book on desk
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(3 * TILE + 2, 3 * TILE + 3, 10, 6);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(3 * TILE + 7, 3 * TILE + 3, 1, 6);
  }

  private drawWhiteboardStation(ctx: CanvasRenderingContext2D): void {
    // Wall-mounted whiteboard
    const wx = 8 * TILE + 4;
    const wy = 6;
    ctx.fillStyle = '#64748b';
    ctx.fillRect(wx, wy, 4 * TILE - 8, 20);
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(wx + 2, wy + 2, 4 * TILE - 12, 16);
    // Tiny pixel diagrams / formulas on whiteboard
    ctx.fillStyle = '#14b8a6';
    ctx.fillRect(wx + 5, wy + 5, 14, 2);
    ctx.fillStyle = '#6366f1';
    ctx.fillRect(wx + 5, wy + 9, 20, 2);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(wx + 32, wy + 5, 12, 10);
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(wx + 34, wy + 7, 8, 6);

    // Conference planning table
    this.drawObliqueDesk(ctx, 9 * TILE, 3 * TILE, 3 * TILE, 15, '#475569', '#334155');
    // Papers on table
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(10 * TILE + 2, 3 * TILE + 3, 9, 6);
  }

  private drawPyodideStation(ctx: CanvasRenderingContext2D, now: number): void {
    // Compute workbench
    this.drawObliqueDesk(ctx, 15 * TILE, 2 * TILE + 8, 3 * TILE, 20, '#334155', '#1e293b');

    // Dual pixel monitors
    const pulse = Math.sin(now * 0.008) > 0;
    for (let m = 0; m < 2; m++) {
      const mx = 15 * TILE + 4 + m * 20;
      const my = 2 * TILE + 2;
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(mx, my, 16, 12);
      ctx.fillStyle = this.pyodideScreenColor;
      ctx.fillRect(mx + 2, my + 2, 12, 8);
      // Animated code scanlines
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(mx + 3, my + 4, pulse ? 8 : 5, 1);
      ctx.fillRect(mx + 3, my + 6, pulse ? 6 : 9, 1);
      // Stand
      ctx.fillStyle = '#475569';
      ctx.fillRect(mx + 6, my + 12, 4, 2);
    }
  }

  private drawCritiqueStation(ctx: CanvasRenderingContext2D): void {
    this.drawObliqueDesk(ctx, 2 * TILE, 10 * TILE, 2 * TILE + 6, 22, '#5b3b6e', '#3f284d');
    // Manuscript stack
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(2 * TILE + 5, 10 * TILE + 4, 10, 12);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(2 * TILE + 7, 10 * TILE + 6, 6, 1);
    ctx.fillRect(2 * TILE + 7, 10 * TILE + 9, 6, 1);
    // Purple lamp glow
    ctx.fillStyle = '#c084fc';
    ctx.fillRect(3 * TILE + 10, 10 * TILE + 3, 5, 5);
  }

  private drawAgentRxivStation(ctx: CanvasRenderingContext2D, now: number): void {
    const rx = 16 * TILE;
    const ry = 9 * TILE + 8;
    const pulsing = now < this.rxivPulseUntil;

    // Server rack (3/4 oblique tall cabinet)
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(rx, ry, 28, 32);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(rx + 2, ry + 3, 24, 26);

    // Server blades + blinking emerald LEDs
    const blink = Math.floor(now / 350) % 2 === 0;
    for (let i = 0; i < 4; i++) {
      const by = ry + 5 + i * 6;
      ctx.fillStyle = '#334155';
      ctx.fillRect(rx + 4, by, 20, 4);
      ctx.fillStyle = pulsing || (blink && i % 2 === 0) ? '#10b981' : '#065f46';
      ctx.fillRect(rx + 6, by + 1, 2, 2);
      ctx.fillStyle = !blink && i % 2 === 1 ? '#38bdf8' : '#1e3a5f';
      ctx.fillRect(rx + 10, by + 1, 2, 2);
    }
  }

  private drawObliqueDesk(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    topColor: string,
    frontColor: string,
  ): void {
    // Floor shadow
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(x + 2, y + h, w, 3);
    // Front face (3/4 oblique depth)
    ctx.fillStyle = frontColor;
    ctx.fillRect(x, y + h - 5, w, 5);
    // Tabletop
    ctx.fillStyle = topColor;
    ctx.fillRect(x, y, w, h - 5);
    // Top bevel highlight
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(x, y, w, 1);
  }

  private drawPixelScientist(
    ctx: CanvasRenderingContext2D,
    st: PixelAgentState,
    now: number,
  ): void {
    const profile = LAB_AGENT_PROFILES[st.role];
    const px = Math.round(st.x * TILE);
    const py = Math.round(st.y * TILE);
    const isMoving = st.path.length > 0;
    const stepPhase = isMoving ? Math.floor(st.walkFrame) : 0;
    const bob = isMoving
      ? stepPhase % 2 === 1
        ? -1
        : 0
      : Math.sin(now * 0.004 + ROLE_ORDER.indexOf(st.role)) > 0.5
        ? -1
        : 0;

    // Ground shadow
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.fillRect(px + 3, py + 13, 10, 3);

    // Selection / Active ring on floor
    if (st.active || this.selectedRole() === st.role) {
      ctx.strokeStyle = profile.colorHex;
      ctx.lineWidth = 1;
      ctx.strokeRect(px + 1.5, py + 11.5, 13, 5);
    }

    // Legs (walk cycle alternating)
    ctx.fillStyle = '#1e293b';
    const leftLegY = py + 11 + (stepPhase === 1 ? -1 : 0);
    const rightLegY = py + 11 + (stepPhase === 3 ? -1 : 0);
    ctx.fillRect(px + 5, leftLegY, 2, 3);
    ctx.fillRect(px + 9, rightLegY, 2, 3);

    // White lab coat torso
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(px + 4, py + 6 + bob, 8, 6);
    // Role-colored tie / collar accent
    ctx.fillStyle = profile.colorHex;
    ctx.fillRect(px + 7, py + 6 + bob, 2, 4);
    // Arms
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(px + 3, py + 7 + bob, 1, 4);
    ctx.fillRect(px + 12, py + 7 + bob, 1, 4);

    // Head (3/4 oblique pixel portrait)
    ctx.fillStyle = AGENT_SKIN_COLORS[st.role];
    ctx.fillRect(px + 4, py + 1 + bob, 8, 5);

    // Hair
    ctx.fillStyle = AGENT_HAIR_COLORS[st.role];
    ctx.fillRect(px + 4, py + bob, 8, 2);
    if (st.facing === 'up') {
      ctx.fillRect(px + 4, py + 2 + bob, 8, 3);
    } else {
      // Eyes
      ctx.fillStyle = '#0f172a';
      const eyeOffset = st.facing === 'left' ? -1 : st.facing === 'right' ? 1 : 0;
      ctx.fillRect(px + 6 + eyeOffset, py + 3 + bob, 1, 1);
      ctx.fillRect(px + 9 + eyeOffset, py + 3 + bob, 1, 1);
    }
  }

  private drawStationLabelsOverlay(ctx: CanvasRenderingContext2D): void {
    const { x, y, scale } = this.drawRect;
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';

    const labelCoords: Record<LabStationId, { col: number; row: number }> = {
      library: { col: 3, row: 2.3 },
      whiteboard: { col: 10, row: 2.3 },
      workbench: { col: 16.5, row: 2.3 },
      critique_desk: { col: 3.2, row: 12.2 },
      agentrxiv_terminal: { col: 16.9, row: 12.2 },
    };

    for (const st of STATIONS) {
      const pos = labelCoords[st.id];
      const sx = x + pos.col * TILE * scale;
      const sy = y + pos.row * TILE * scale;
      const textW = ctx.measureText(st.label).width + 10;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
      ctx.fillRect(sx - textW / 2, sy - 9, textW, 13);
      ctx.strokeStyle = st.accent;
      ctx.lineWidth = 1;
      ctx.strokeRect(sx - textW / 2, sy - 9, textW, 13);

      ctx.fillStyle = '#f8fafc';
      ctx.fillText(st.label, sx, sy + 1);
    }
  }

  private drawSpeechBubblesOverlay(ctx: CanvasRenderingContext2D, now: number): void {
    const { x, y, scale } = this.drawRect;
    const dots = '.'.repeat((Math.floor(now / 400) % 3) + 1);

    for (const st of this.agents.values()) {
      const text = st.bubbleText;
      if (!text) continue;

      const profile = LAB_AGENT_PROFILES[st.role];
      const ax = x + (st.x + 0.5) * TILE * scale;
      const ay = y + st.y * TILE * scale - 6;

      const raw = text.length > 54 ? `${text.slice(0, 51)}...` : text;
      const displayLine = this.isRunning() && st.active && !raw.endsWith('.') ? `${raw}${dots}` : raw;

      ctx.font = '600 11px system-ui, -apple-system, sans-serif';
      const maxBubbleW = 210;
      const lines = this.wrapText(ctx, displayLine, maxBubbleW - 18);
      const header = profile.title;
      const contentW = Math.max(
        ctx.measureText(header).width,
        ...lines.map((l) => ctx.measureText(l).width),
      );
      const bw = Math.min(maxBubbleW, Math.max(100, Math.ceil(contentW) + 18));
      const bh = 18 + lines.length * 14 + 8;

      // Keep bubble inside canvas bounds
      const bx = Math.max(8, Math.min(this.drawRect.x + this.drawRect.w - bw - 8, ax - bw / 2));
      const by = Math.max(38, ay - bh - 8);

      // Bubble body (crisp pixel-inspired card)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.strokeStyle = profile.colorHex;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 6);
      ctx.fill();
      ctx.stroke();

      // Pointer tail toward scientist
      const tailX = Math.max(bx + 12, Math.min(bx + bw - 12, ax));
      ctx.beginPath();
      ctx.moveTo(tailX - 5, by + bh);
      ctx.lineTo(tailX, by + bh + 6);
      ctx.lineTo(tailX + 5, by + bh);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.fill();
      ctx.stroke();

      // Header role tag
      ctx.textAlign = 'left';
      ctx.font = '700 10px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = profile.colorHex;
      ctx.fillText(header, bx + 9, by + 13);

      // Activity text
      ctx.font = '500 11px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#0f172a';
      lines.forEach((line, i) => {
        ctx.fillText(line, bx + 9, by + 27 + i * 14);
      });
    }
  }

  private wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = word;
        if (lines.length >= 2) break;
      } else {
        current = test;
      }
    }
    if (current && lines.length < 3) lines.push(current);
    return lines;
  }
}
