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
import {
  LAB_AGENT_PROFILES,
  type LabAgentRole,
  type LabEvent,
  type LabStationId,
} from '../../../services/lab/lab.types';
import { LabWorkflowService } from '../../../services/lab/lab-workflow.service';
import {
  drawGbaScientistSprite,
  GRID_COLS,
  GRID_ROWS,
  NATIVE_H,
  NATIVE_W,
  type PixelFacing,
  renderAnimatedRoomDetails,
  renderStaticLabBackground,
  TILE,
} from './lab-pixel-art';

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
    anchor: { col: 5, row: 7 },
    idleSlots: [
      { col: 6, row: 7 },
      { col: 6, row: 8 },
    ],
  },
  {
    id: 'whiteboard',
    label: 'PLANNING',
    accent: '#14b8a6',
    anchor: { col: 13, row: 4 },
    idleSlots: [
      { col: 11, row: 5 },
      { col: 12, row: 5 },
    ],
  },
  {
    id: 'workbench',
    label: 'PYODIDE',
    accent: '#ec4899',
    anchor: { col: 16, row: 11 },
    idleSlots: [
      { col: 15, row: 8 },
      { col: 15, row: 11 },
    ],
  },
  {
    id: 'critique_desk',
    label: 'REVIEW',
    accent: '#8b5cf6',
    anchor: { col: 5, row: 11 },
    idleSlots: [
      { col: 6, row: 11 },
      { col: 6, row: 10 },
    ],
  },
];

// Blocked furniture & wall tiles for A* pathfinding on the 22x15 grid
const BLOCKED_TILES = new Set<string>([
  // Top back wall (rows 0..2)
  ...Array.from({ length: GRID_COLS }, (_, c) => `${c},0`),
  ...Array.from({ length: GRID_COLS }, (_, c) => `${c},1`),
  ...Array.from({ length: GRID_COLS }, (_, c) => `${c},2`),
  // Bottom floor title strip & plants (rows 13..14)
  ...Array.from({ length: GRID_COLS }, (_, c) => `${c},13`),
  ...Array.from({ length: GRID_COLS }, (_, c) => `${c},14`),
  // Floor lamp (top-left)
  '1,3', '2,3',
  // Pet bed & Fireplace (top-right)
  '14,3', '15,3', '16,3', '17,3', '18,3', '19,3', '20,3',
  '17,4', '18,4', '19,4', '20,4',
  // Red sofa (right-upper)
  '17,5', '18,5', '19,5', '20,5',
  '17,6', '18,6', '19,6', '20,6',
  // Left-upper desk & green chair (Library)
  '1,5', '2,5', '3,5',
  '1,6', '2,6', '3,6', '4,6',
  '1,7', '2,7', '3,7', '4,7',
  '1,8', '2,8', '3,8',
  // Left-lower desk & green chair (Review)
  '1,9', '2,9', '3,9',
  '1,10', '2,10', '3,10', '4,10',
  '1,11', '2,11', '3,11', '4,11',
  '1,12', '2,12', '3,12',
  // Right-mid & right-lower desks & purple chairs (Compute / Pyodide)
  '18,7', '19,7', '20,7',
  '17,8', '18,8', '19,8', '20,8',
  '17,9', '18,9', '19,9', '20,9',
  '17,10', '18,10', '19,10', '20,10',
  '17,11', '18,11', '19,11', '20,11',
  '18,12', '19,12', '20,12',
]);

const ROLE_ORDER: readonly LabAgentRole[] = [
  'professor',
  'postdoc',
  'phd_student',
  'engineer',
  'reviewer',
];

interface PixelAgentState {
  role: LabAgentRole;
  x: number; // in tile coordinates (float)
  y: number;
  path: GridPos[];
  facing: PixelFacing;
  walkFrame: number;
  active: boolean;
  bubbleText: string | null;
  station: LabStationId;
}

function tileKey(c: number, r: number): string {
  return `${c},${r}`;
}

/**
 * Simple 4-directional A* pathfinding on the 22x15 tile grid.
 */
function findGridPath(start: GridPos, goal: GridPos): GridPos[] {
  const sCol = Math.max(1, Math.min(GRID_COLS - 2, Math.round(start.col)));
  const sRow = Math.max(3, Math.min(GRID_ROWS - 3, Math.round(start.row)));
  const gCol = Math.max(1, Math.min(GRID_COLS - 2, Math.round(goal.col)));
  const gRow = Math.max(3, Math.min(GRID_ROWS - 3, Math.round(goal.row)));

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
      if (nc < 1 || nc >= GRID_COLS - 1 || nr < 3 || nr >= GRID_ROWS - 2) continue;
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
    class: 'relative block h-full w-full overflow-hidden bg-[#1a120d] select-none',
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
      <div
        #topHud
        class="pointer-events-none absolute top-3 right-3 left-3 z-10 flex flex-wrap items-center gap-2"
      >
        <span
          lkBadge
          [variant]="isRunning() ? 'default' : 'secondary'"
          class="pointer-events-auto max-w-full gap-1.5 shadow-sm backdrop-blur-sm"
        >
          <span class="size-2 shrink-0 rounded-full" [class]="hudDotClass()"></span>
          <span class="truncate">{{ hudStatusLabel() }}</span>
        </span>

        @if (activeStatusBanner(); as banner) {
          <span
            lkBadge
            variant="outline"
            class="pointer-events-auto min-w-0 max-w-full shrink justify-start bg-background/90 shadow-sm backdrop-blur-sm"
            [title]="banner"
          >
            <span class="truncate">{{ banner }}</span>
          </span>
        }
      </div>

      <!-- Bottom Agent Selector Legend -->
      <div
        #bottomLegend
        class="absolute right-3 bottom-3 left-3 z-10 flex flex-wrap items-center justify-center gap-1.5"
      >
        @for (role of roleOrder; track role) {
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium shadow-sm backdrop-blur-sm transition-colors"
            [class]="
              selectedRole() === role
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border/70 bg-background/85 text-foreground hover:bg-accent'
            "
            (click)="selectRole(role)"
          >
            <span
              class="inline-block size-2 shrink-0 rounded-full"
              [class.ring-1]="selectedRole() === role"
              [class.ring-primary-foreground/80]="selectedRole() === role"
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
  private readonly topHud = viewChild<ElementRef<HTMLDivElement>>('topHud');
  private readonly bottomLegend = viewChild<ElementRef<HTMLDivElement>>('bottomLegend');

  protected readonly activeStatusBanner = signal<string | null>(null);
  protected readonly roleOrder = ROLE_ORDER;
  protected readonly agentProfiles = LAB_AGENT_PROFILES;

  protected readonly hudStatusLabel = computed(() => {
    if (this.isRunning()) return 'Lab Active';
    switch (this.workflow.activeProject()?.status) {
      case 'completed':
        return 'Research Completed';
      case 'paused_checkpoint':
        return 'Paused at Checkpoint';
      case 'awaiting_external_compute':
        return 'Awaiting Colab Results';
      case 'error':
        return 'Needs Attention';
      default:
        return 'Scientists Idle — Awaiting Hypothesis';
    }
  });

  protected readonly hudDotClass = computed(() => {
    if (this.isRunning()) return 'animate-pulse bg-emerald-400';
    switch (this.workflow.activeProject()?.status) {
      case 'completed':
        return 'bg-emerald-400';
      case 'paused_checkpoint':
      case 'awaiting_external_compute':
        return 'bg-amber-400';
      case 'error':
        return 'bg-destructive';
      default:
        return 'bg-muted-foreground/60';
    }
  });

  private readonly agents = new Map<LabAgentRole, PixelAgentState>();
  private offscreen: HTMLCanvasElement | null = null;
  private staticBg: HTMLCanvasElement | null = null;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lastFrameTime = 0;
  private idleWanderTimer = 0;

  private pyodideScreenColor = '#facc15';

  // Cached transform for mapping clicks from display canvas to logical pixel coordinates
  private drawRect = { x: 0, y: 0, w: NATIVE_W, h: NATIVE_H, scale: 1 };

  constructor() {
    // Classic cozy 5-scientist formation matching the GBA Agent Laboratory layout
    const initialSpots: Record<LabAgentRole, GridPos> = {
      professor: { col: 11, row: 5 },
      postdoc: { col: 6, row: 8 },
      phd_student: { col: 6, row: 11 },
      engineer: { col: 15, row: 8 },
      reviewer: { col: 15, row: 11 },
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

    // Pre-render the detailed static GBA room onto a cached offscreen buffer
    this.staticBg = document.createElement('canvas');
    this.staticBg.width = NATIVE_W;
    this.staticBg.height = NATIVE_H;
    const bgCtx = this.staticBg.getContext('2d');
    if (bgCtx) {
      renderStaticLabBackground(bgCtx);
    }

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
    let bestDist = 20;
    for (const [role, st] of this.agents) {
      const ax = (st.x + 0.5) * TILE;
      const ay = st.y * TILE + 2;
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
      if (this.idleWanderTimer > 3.6) {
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
          st.facing = this.resolveArrivalFacing(st);
        }
      } else {
        st.x += (dx / dist) * walkSpeed * dt;
        st.y += (dy / dist) * walkSpeed * dt;
      }

      st.walkFrame = (st.walkFrame + dt * 9) % 4;
    }
  }

  private resolveArrivalFacing(st: PixelAgentState): PixelFacing {
    if (st.active) {
      if (st.x <= 5 && st.y >= 6) return 'left';
      if (st.x >= 16 && st.y >= 7) return 'right';
      if (st.y <= 4) return 'up';
    }
    return 'down';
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
    ctx.fillStyle = '#1a120d';
    ctx.fillRect(0, 0, displayW, displayH);

    // Fit with crisp aspect ratio, leaving exact breathing room for HUD & bottom legend
    const padX = 16;
    const padTop = (this.topHud()?.nativeElement.offsetHeight ?? 28) + 20;
    const padBottom = (this.bottomLegend()?.nativeElement.offsetHeight ?? 36) + 20;
    const availW = Math.max(120, displayW - padX * 2);
    const availH = Math.max(100, displayH - padTop - padBottom);
    const rawScale = Math.min(availW / NATIVE_W, availH / NATIVE_H);
    const scale = rawScale >= 2 ? Math.floor(rawScale * 2) / 2 : rawScale;
    const drawW = Math.round(NATIVE_W * scale);
    const drawH = Math.round(NATIVE_H * scale);
    const drawX = Math.round((displayW - drawW) / 2);
    const drawY = Math.round(padTop + (availH - drawH) / 2);

    this.drawRect = { x: drawX, y: drawY, w: drawW, h: drawH, scale };

    // Warm dark wood frame border around the cozy lab room
    ctx.fillStyle = '#3b2213';
    ctx.fillRect(drawX - 4, drawY - 4, drawW + 8, drawH + 8);
    ctx.drawImage(this.offscreen, 0, 0, NATIVE_W, NATIVE_H, drawX, drawY, drawW, drawH);

    // Draw crisp high-res station plaques & agent speech bubbles on top
    this.drawStationLabelsOverlay(ctx);
    this.drawSpeechBubblesOverlay(ctx, now, padTop);

    ctx.restore();
  }

  private drawPixelScene(ctx: CanvasRenderingContext2D, now: number): void {
    // 1. Blit pre-rendered cozy GBA room background
    if (this.staticBg) {
      ctx.drawImage(this.staticBg, 0, 0);
    }

    // 2. Animated room details (fireplace flames, sleeping pet, monitor screens)
    renderAnimatedRoomDetails(ctx, now, this.pyodideScreenColor);

    // 3. Depth-sort scientists by Y coordinate (classic 3/4 oblique painter's algorithm)
    const sortedAgents = Array.from(this.agents.values()).sort((a, b) => a.y - b.y);
    for (const st of sortedAgents) {
      const profile = LAB_AGENT_PROFILES[st.role];
      drawGbaScientistSprite(
        ctx,
        st.role,
        profile.colorHex,
        st.x,
        st.y,
        st.facing,
        st.walkFrame,
        st.path.length > 0,
        st.active || this.selectedRole() === st.role,
        st.active,
        now,
      );
    }
  }

  private drawStationLabelsOverlay(ctx: CanvasRenderingContext2D): void {
    const { x, y, scale } = this.drawRect;
    ctx.font = '700 9px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const labelCoords: Record<LabStationId, { col: number; row: number }> = {
      library: { col: 2.1, row: 4.85 },
      whiteboard: { col: 13.6, row: 2.5 },
      workbench: { col: 20.1, row: 12.8 },
      critique_desk: { col: 2.1, row: 12.2 },
    };

    for (const st of STATIONS) {
      const pos = labelCoords[st.id];
      const sx = x + pos.col * TILE * scale;
      const sy = y + pos.row * TILE * scale;
      const textW = ctx.measureText(st.label).width + 10;

      ctx.fillStyle = 'rgba(35, 22, 14, 0.88)';
      ctx.fillRect(sx - textW / 2, sy - 7, textW, 14);
      ctx.strokeStyle = st.accent;
      ctx.lineWidth = 1;
      ctx.strokeRect(sx - textW / 2, sy - 7, textW, 14);

      ctx.fillStyle = '#fef3c7';
      ctx.fillText(st.label, sx, sy + 0.5);
    }
  }

  private drawSpeechBubblesOverlay(
    ctx: CanvasRenderingContext2D,
    now: number,
    padTop: number,
  ): void {
    const { x, y, scale } = this.drawRect;
    const dots = '.'.repeat((Math.floor(now / 400) % 3) + 1);
    ctx.textBaseline = 'alphabetic';

    for (const st of this.agents.values()) {
      const text = st.bubbleText;
      if (!text) continue;

      const profile = LAB_AGENT_PROFILES[st.role];
      const ax = x + (st.x + 0.5) * TILE * scale;
      const ay = y + (st.y - 0.65) * TILE * scale - 6;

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
      const by = Math.max(padTop + 4, ay - bh - 8);

      // Bubble body (crisp GBA dialog-box inspired card)
      ctx.fillStyle = 'rgba(255, 251, 245, 0.96)';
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
      ctx.fillStyle = 'rgba(255, 251, 245, 0.96)';
      ctx.fill();
      ctx.stroke();

      // Header role tag
      ctx.textAlign = 'left';
      ctx.font = '700 10px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = profile.colorHex;
      ctx.fillText(header, bx + 9, by + 13);

      // Activity text
      ctx.font = '500 11px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#1c1917';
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
