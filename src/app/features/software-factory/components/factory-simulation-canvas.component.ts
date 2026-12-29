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
  type FactoryMessageRecord,
  type FactoryOrchestratorEvent,
  type FactoryPhase,
  type FactoryProjectStatus,
  type FactoryRole,
} from '../../../services/software-factory/factory.types';
import {
  FactoryDialogBoxComponent,
  type FactoryDialogEntry,
  type FactoryDialogSpeaker,
} from './factory-dialog-box.component';
import {
  drawFactoryAgentSprite,
  FACTORY_AGENT_APPEARANCES,
  FACTORY_GRID_COLS,
  FACTORY_GRID_ROWS,
  FACTORY_NATIVE_H,
  FACTORY_NATIVE_W,
  type FactoryEmoteKind,
  type FactoryPixelFacing,
  type FactorySpriteSheets,
  type FactoryStationId,
  FACTORY_TILE,
  loadFactorySpriteSheets,
  renderAnimatedFactoryDetails,
  renderDarkModeStudioLighting,
  renderStaticFactoryBackground,
} from './factory-pixel-art';
import { FactorySfxService } from './factory-sfx.service';

interface GridPos {
  readonly col: number;
  readonly row: number;
}

export interface FactoryStationDef {
  readonly id: FactoryStationId;
  readonly label: string;
  readonly accent: string;
  readonly anchor: GridPos;
  readonly facing: FactoryPixelFacing;
  readonly hitRect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

export const FACTORY_STATIONS: readonly FactoryStationDef[] = [
  {
    id: 'architecture_board',
    label: 'KANBAN BOARD',
    accent: '#14b8a6',
    anchor: { col: 10, row: 4 },
    facing: 'up',
    hitRect: { x: 8 * FACTORY_TILE, y: 8, w: 6 * FACTORY_TILE, h: 74 },
  },
  {
    id: 'pm_desk',
    label: 'PM LAPTOP',
    accent: '#f59e0b',
    anchor: { col: 10, row: 4 },
    facing: 'up',
    hitRect: { x: 9 * FACTORY_TILE, y: 3 * FACTORY_TILE, w: 3 * FACTORY_TILE, h: 46 },
  },
  {
    id: 'ba_desk',
    label: 'BA LAPTOP',
    accent: '#0ea5e9',
    anchor: { col: 5, row: 5 },
    facing: 'left',
    hitRect: { x: 2 * FACTORY_TILE, y: 4 * FACTORY_TILE, w: 3 * FACTORY_TILE, h: 64 },
  },
  {
    id: 'architect_desk',
    label: 'ARCHITECT LAPTOP',
    accent: '#14b8a6',
    anchor: { col: 5, row: 9 },
    facing: 'left',
    hitRect: { x: 2 * FACTORY_TILE, y: 8 * FACTORY_TILE, w: 3 * FACTORY_TILE, h: 64 },
  },
  {
    id: 'coding_cubicles',
    label: 'DEV WORKSTATION',
    accent: '#6366f1',
    anchor: { col: 16, row: 5 },
    facing: 'right',
    hitRect: { x: 17 * FACTORY_TILE, y: 4 * FACTORY_TILE, w: 3 * FACTORY_TILE, h: 64 },
  },
  {
    id: 'sandbox_lab',
    label: 'QA WORKSTATION',
    accent: '#ec4899',
    anchor: { col: 16, row: 9 },
    facing: 'right',
    hitRect: { x: 17 * FACTORY_TILE, y: 8 * FACTORY_TILE, w: 4 * FACTORY_TILE, h: 64 },
  },
  {
    id: 'meeting_table',
    label: 'MEETING & VC',
    accent: '#38bdf8',
    anchor: { col: 10, row: 9 },
    facing: 'up',
    hitRect: { x: 9 * FACTORY_TILE, y: 6 * FACTORY_TILE + 12, w: 4 * FACTORY_TILE, h: 74 },
  },
  {
    id: 'coffee_pantry',
    label: 'COFFEE PANTRY',
    accent: '#d97706',
    anchor: { col: 2, row: 11 },
    facing: 'down',
    hitRect: { x: 1 * FACTORY_TILE, y: 11 * FACTORY_TILE + 16, w: 4 * FACTORY_TILE, h: 48 },
  },
];

const HOME_POSITIONS: Readonly<Record<FactoryRole, { pos: GridPos; facing: FactoryPixelFacing }>> = {
  business_analyst: { pos: { col: 5, row: 5 }, facing: 'left' },
  product_manager: { pos: { col: 10, row: 4 }, facing: 'up' },
  architect: { pos: { col: 5, row: 9 }, facing: 'left' },
  engineer: { pos: { col: 16, row: 5 }, facing: 'right' },
  qa_engineer: { pos: { col: 16, row: 9 }, facing: 'right' },
};

const MEETING_SEAT_LEFT: GridPos = { col: 8, row: 7 };
const MEETING_SEAT_RIGHT: GridPos = { col: 13, row: 7 };
const MEETING_VC_SEAT: GridPos = { col: 10, row: 9 };
const PANTRY_SEATS: readonly GridPos[] = [
  { col: 2, row: 11 },
  { col: 3, row: 11 },
];

const ROLE_ORDER: readonly FactoryRole[] = [
  'business_analyst',
  'product_manager',
  'architect',
  'engineer',
  'qa_engineer',
];

// Blocked walls & furniture tiles for 4-directional A* pathfinding (22x14 grid)
const BLOCKED_TILES = new Set<string>([
  ...Array.from({ length: FACTORY_GRID_COLS }, (_, c) => `${c},0`),
  ...Array.from({ length: FACTORY_GRID_COLS }, (_, c) => `${c},1`),
  ...Array.from({ length: FACTORY_GRID_COLS }, (_, c) => `${c},2`),
  // Corner plants & boxes
  '0,3', '20,3', '20,12', '18,12', '19,12',
  // PM desk right in front of the board
  '9,3', '10,3', '11,3',
  // BA laptop desk (left-upper)
  '2,4', '3,4', '4,4',
  '2,5', '3,5', '4,5',
  // Architect laptop desk (left-lower)
  '2,8', '3,8', '4,8',
  '2,9', '3,9', '4,9',
  // Engineer desktop PC desk (right-upper)
  '17,4', '18,4', '19,4',
  '17,5', '18,5', '19,5',
  // QA desktop PC + server rack (right-lower)
  '17,8', '18,8', '19,8', '20,8',
  '17,9', '18,9', '19,9', '20,9',
  // Center Meeting Table + VC display
  '9,7', '10,7', '11,7', '12,7',
  '9,8', '10,8', '11,8', '12,8',
  // Coffee Pantry counter + mini-fridge (bottom-left)
  '1,12', '2,12', '3,12', '4,12',
]);

type AgentActivity = 'idle' | 'working' | 'meeting' | 'vc' | 'coffee';

interface FactoryAgentRuntime {
  readonly role: FactoryRole;
  x: number;
  y: number;
  path: GridPos[];
  facing: FactoryPixelFacing;
  targetFacing: FactoryPixelFacing;
  walkFrame: number;
  activity: AgentActivity;
  emote: FactoryEmoteKind | null;
  coffeeUntilMs: number;
  pantrySeatIndex: number | null;
}

interface ActiveHandoffMeeting {
  readonly fromRole: FactoryRole;
  readonly toRole: FactoryRole;
  readonly endsAtMs: number;
}

function tileKey(col: number, row: number): string {
  return `${col},${row}`;
}

export function findFactoryGridPath(start: GridPos, goal: GridPos): GridPos[] {
  const sCol = Math.max(1, Math.min(FACTORY_GRID_COLS - 2, Math.round(start.col)));
  const sRow = Math.max(3, Math.min(FACTORY_GRID_ROWS - 2, Math.round(start.row)));
  const gCol = Math.max(1, Math.min(FACTORY_GRID_COLS - 2, Math.round(goal.col)));
  const gRow = Math.max(3, Math.min(FACTORY_GRID_ROWS - 2, Math.round(goal.row)));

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
      if (nc < 1 || nc >= FACTORY_GRID_COLS - 1 || nr < 3 || nr >= FACTORY_GRID_ROWS - 1) continue;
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

function summarizeForDialog(raw: string, maxLen = 110): string {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, '[code]')
    .replace(/[#*_`>\n\r]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function speakerLabelFor(speaker: FactoryDialogSpeaker): string {
  if (speaker === 'customer') return 'USER (VC)';
  if (speaker === 'system') return 'STUDIO';
  return FACTORY_AGENT_APPEARANCES[speaker].shortLabel.toUpperCase();
}

@Component({
  selector: 'app-factory-simulation-canvas',
  imports: [LkBadge, FactoryDialogBoxComponent],
  host: {
    class: 'relative flex h-full w-full flex-col overflow-hidden bg-[#e8dfd0] dark:bg-[#0f162e] select-none',
  },
  template: `
    <!-- 2D Hi-Bit Studio Viewport -->
    <div #viewportHost class="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
      <canvas
        #pixelCanvas
        class="block h-full w-full cursor-pointer"
        style="image-rendering: pixelated; image-rendering: crisp-edges;"
        aria-label="Software Factory 2D floor simulation"
        (click)="onCanvasClick($event)"
      ></canvas>

      <!-- Compact Top HUD Status Pill -->
      <div class="pointer-events-none absolute top-2.5 right-3 left-3 z-10 flex items-center justify-between gap-2">
        <span
          lkBadge
          [variant]="isRunning() ? 'default' : 'secondary'"
          class="pointer-events-auto gap-1.5 shadow-sm backdrop-blur-sm"
        >
          <span class="size-2 shrink-0 rounded-full" [class]="hudDotClass()"></span>
          <span>{{ hudStatusLabel() }}</span>
        </span>

        @if (vcActiveUi()) {
          <span
            lkBadge
            variant="outline"
            class="pointer-events-auto gap-1.5 border-emerald-500/50 bg-emerald-500/15 text-emerald-700 shadow-sm backdrop-blur-sm dark:text-emerald-300"
          >
            <span class="size-2 animate-pulse rounded-full bg-emerald-500"></span>
            <span>Video Call Active</span>
          </span>
        }
      </div>
    </div>

    <!-- Pokemon Ruby Style Dialog Box Below Canvas -->
    <app-factory-dialog-box
      [latestEntry]="latestDialogEntry()"
      [activeRole]="activeRole()"
      [selectedRole]="selectedRole()"
      (agentClicked)="onAgentChipClick($event)"
    />
  `,
})
export class FactorySimulationCanvasComponent implements AfterViewInit {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly orchestrator = inject(FactoryOrchestratorService);
  private readonly sfx = inject(FactorySfxService);

  readonly phase = input<FactoryPhase>('idle');
  readonly status = input<FactoryProjectStatus>('idle');
  readonly activeRole = input<FactoryRole | null>(null);
  readonly isRunning = input<boolean>(false);
  readonly currentFilePath = input<string | null>(null);
  readonly sandboxReady = input<boolean>(false);
  readonly pauseReason = input<string | null>(null);
  readonly selectedRole = input<FactoryRole>('business_analyst');
  readonly chatMessages = input<readonly FactoryMessageRecord[]>([]);
  readonly chatRespondingRole = input<'business_analyst' | 'product_manager' | null>(null);
  readonly activeToolStatus = input<string | null>(null);

  readonly agentSelected = output<FactoryRole>();
  readonly stationSelected = output<FactoryStationId>();
  readonly approvalPromptClicked = output<void>();

  private readonly viewportHost = viewChild<ElementRef<HTMLDivElement>>('viewportHost');
  private readonly pixelCanvas = viewChild<ElementRef<HTMLCanvasElement>>('pixelCanvas');

  protected readonly latestDialogEntry = signal<FactoryDialogEntry | null>(null);
  protected readonly vcActiveUi = signal<boolean>(false);

  protected readonly waitingForUser = computed(
    () =>
      this.status() === 'waiting_plan' ||
      (this.status() === 'paused' && Boolean(this.pauseReason())),
  );

  protected readonly hudStatusLabel = computed(() => {
    if (this.chatRespondingRole()) {
      const label = FACTORY_ROLE_LABELS[this.chatRespondingRole()!];
      return `${label} on Video Call`;
    }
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
    if (this.isRunning() || this.chatRespondingRole()) return 'animate-pulse bg-emerald-400';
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
        x: HOME_POSITIONS[role].pos.col,
        y: HOME_POSITIONS[role].pos.row,
        path: [],
        facing: HOME_POSITIONS[role].facing,
        targetFacing: HOME_POSITIONS[role].facing,
        walkFrame: 0,
        activity: 'idle',
        emote: null,
        coffeeUntilMs: 0,
        pantrySeatIndex: null,
      },
    ]),
  );

  private spriteSheets: FactorySpriteSheets | null = null;
  private staticBgCanvas: HTMLCanvasElement | null = null;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private themeObserver: MutationObserver | null = null;
  private isDarkMode = false;
  private lastFrameTs = 0;
  private renderTransform = { offsetX: 0, offsetY: 0, scale: 1 };

  private previousActiveRole: FactoryRole | null = null;
  private activeMeeting: ActiveHandoffMeeting | null = null;
  private vcCooldownUntilMs = 0;
  private vcAgentRole: 'business_analyst' | 'product_manager' | null = null;
  private nextCoffeeCheckMs = 0;
  private seenMessageIds = new Set<string>();
  private messagesInitialized = false;
  private dialogSeq = 0;

  constructor() {
    this.orchestrator.events$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((ev) => this.handleOrchestratorEvent(ev));

    // Sync agent workstation targets, handoff meetings & VC state
    effect(() => {
      const phase = this.phase();
      const status = this.status();
      const role = this.activeRole();
      const filePath = this.currentFilePath();
      const waiting = this.waitingForUser();
      const chatRole = this.chatRespondingRole();
      const running = this.isRunning();
      this.syncAgentState(phase, status, role, filePath, waiting, chatRole, running);
    });

    // Surface live User <-> BA/PM chat snippets in the Pokemon dialog box & trigger VC
    effect(() => {
      const msgs = this.chatMessages();
      if (!this.messagesInitialized) {
        for (const m of msgs) this.seenMessageIds.add(m.id);
        this.messagesInitialized = true;
        return;
      }

      for (const m of msgs) {
        if (this.seenMessageIds.has(m.id)) continue;
        this.seenMessageIds.add(m.id);

        if (m.channel === 'business_analyst' || m.channel === 'product_manager') {
          this.vcAgentRole = m.channel;
          this.vcCooldownUntilMs = performance.now() + 4500;
          this.vcActiveUi.set(true);
        }

        const speaker: FactoryDialogSpeaker =
          m.sender === 'customer'
            ? 'customer'
            : m.sender === 'system'
              ? 'system'
              : m.sender;

        this.pushDialog(
          speaker,
          summarizeForDialog(m.content),
          m.channel === 'pipeline' ? 'handoff' : 'chat',
        );
      }
    });

    // Surface tool status (KB/OpenAlex search etc.) in dialog box
    effect(() => {
      const tool = this.activeToolStatus();
      if (!tool) return;
      const role = this.chatRespondingRole() ?? this.activeRole() ?? 'system';
      this.pushDialog(role, summarizeForDialog(tool), 'status');
    });
  }

  ngAfterViewInit(): void {
    if (!this.isBrowser) return;

    this.isDarkMode = document.documentElement.classList.contains('dark');
    this.themeObserver = new MutationObserver(() => {
      this.isDarkMode = document.documentElement.classList.contains('dark');
    });
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    this.buildStaticBackground();
    this.updateCanvasSize();

    void loadFactorySpriteSheets()
      .then((sheets) => {
        this.spriteSheets = sheets;
        this.buildStaticBackground();
      })
      .catch(() => {
        // Fallback rectangles remain active if PNG load fails
      });

    const host = this.viewportHost()?.nativeElement;
    if (host && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.updateCanvasSize());
      this.resizeObserver.observe(host);
    }

    this.lastFrameTs = performance.now();
    this.nextCoffeeCheckMs = this.lastFrameTs + 5000;

    const tick = (now: number): void => {
      const dtSec = Math.min(0.1, Math.max(0.001, (now - this.lastFrameTs) / 1000));
      this.lastFrameTs = now;
      this.stepSimulation(dtSec, now);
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
      this.themeObserver?.disconnect();
      this.themeObserver = null;
    });
  }

  protected onAgentChipClick(role: FactoryRole): void {
    this.sfx.playConfirm();
    this.emitAgentInspectDialog(role);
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
      const ay = ag.y * FACTORY_TILE - 16;
      if (nativeX >= ax - 4 && nativeX <= ax + FACTORY_TILE + 4 && nativeY >= ay && nativeY <= ay + 48) {
        this.sfx.playConfirm();
        this.emitAgentInspectDialog(role);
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
        this.handleStationInspect(station.id);
        return;
      }
    }
  }

  private emitAgentInspectDialog(role: FactoryRole): void {
    const ag = this.agents.get(role);
    const label = FACTORY_ROLE_LABELS[role];
    if (!ag) return;

    if (ag.activity === 'coffee') {
      this.pushDialog(role, `Taking a quick espresso break at the pantry! Ready when you need me.`, 'inspect');
    } else if (ag.activity === 'vc') {
      this.pushDialog(role, `Live on the Meeting Table video call with you! Let's align on the plan.`, 'inspect');
    } else if (ag.activity === 'meeting') {
      this.pushDialog(role, `Syncing with the team at the Meeting Table on the next handoff!`, 'inspect');
    } else if (ag.activity === 'working') {
      const file = this.currentFilePath();
      const detail = file && role === 'engineer' ? ` Coding ${file} on dual monitors!` : ` Hard at work on the current sprint!`;
      this.pushDialog(role, `${label} is focused at the workstation.${detail}`, 'inspect');
    } else {
      const quips: Readonly<Record<FactoryRole, string>> = {
        business_analyst: 'Laptop open and ready! Chat with me anytime to refine requirements or draft a PRD.',
        product_manager: 'Watching the Kanban Board right in front of me. Click Chat to review progress!',
        architect: 'Sketching clean SOLID/SRP blueprints on my laptop. Ready for the next architecture turn!',
        engineer: 'Dual monitors warmed up and mechanical keyboard ready to ship clean TypeScript!',
        qa_engineer: 'QA PC and server rack are online. Ready to run tests and verify every build!',
      };
      this.pushDialog(role, quips[role], 'inspect');
    }
  }

  private handleStationInspect(stationId: FactoryStationId): void {
    if (stationId === 'coffee_pantry') {
      this.sfx.playCoffee();
      const sipping = Array.from(this.agents.values()).filter((a) => a.activity === 'coffee');
      const msg =
        sipping.length > 0
          ? `Fresh espresso is brewing! ${FACTORY_ROLE_LABELS[sipping[0].role]} is enjoying a well-earned break.`
          : 'The studio espresso machine hums warmly. Idle agents wander over here for coffee breaks!';
      this.pushDialog('system', msg, 'inspect');
      return;
    }

    this.sfx.playConfirm();
    const flavor: Readonly<Record<Exclude<FactoryStationId, 'coffee_pantry'>, string>> = {
      architecture_board: 'Kanban & Architecture Board — tracks tasks, DAG modules, and sprint progress.',
      pm_desk: 'PM Laptop Desk — positioned right in front of the Board for instant sprint visibility.',
      ba_desk: 'BA Laptop Workstation — requirements docs, user stories, and PRD drafts.',
      architect_desk: 'Architect Laptop & Blueprints — system boundaries, interfaces, and DAG design.',
      coding_cubicles: 'Developer Dual-Monitor Workstation — high-speed coding and refactoring bay.',
      sandbox_lab: 'QA Computer & Server Rack — automated checks, tests, and browser WebContainer.',
      meeting_table: 'Meeting Table & Video Conferencing — agent handoffs and live User ↔ BA/PM video calls!',
    };
    this.pushDialog('system', flavor[stationId], 'inspect');
    this.stationSelected.emit(stationId);
  }

  private handleOrchestratorEvent(ev: FactoryOrchestratorEvent): void {
    const role: FactoryDialogSpeaker = ev.role ?? this.activeRole() ?? 'system';
    switch (ev.kind) {
      case 'rlm_inspected':
        this.pushDialog(role, 'Inspecting codebase context via RLM depth-1 slice…', 'status');
        break;
      case 'file_written':
        this.pushDialog(role, ev.filePath ? `Wrote ${ev.filePath}!` : 'Finished writing a new file!', 'status');
        break;
      case 'file_patched':
        this.pushDialog(role, ev.filePath ? `Patched ${ev.filePath} cleanly.` : 'Patched source file.', 'status');
        break;
      case 'verification_started':
        this.pushDialog('qa_engineer', 'Running automated verification checks on the QA rig…', 'status');
        break;
      case 'plan_gate_waiting':
        this.sfx.playHandoff();
        this.vcAgentRole = 'product_manager';
        this.pushDialog('product_manager', 'Blueprint is ready at the Meeting Table! Please review and approve.', 'handoff');
        break;
      case 'guardrail_pause':
        this.sfx.playHandoff();
        this.vcAgentRole = 'product_manager';
        this.pushDialog('product_manager', 'QA hit a snag — stepping to the Video Call so we can review together.', 'handoff');
        break;
      case 'project_completed':
        this.sfx.playHandoff();
        this.pushDialog('product_manager', 'Build complete! Everything passed verification and is ready to preview!', 'handoff');
        break;
      default:
        this.pushDialog(role, summarizeForDialog(ev.message), 'status');
        break;
    }
  }

  private syncAgentState(
    phase: FactoryPhase,
    status: FactoryProjectStatus,
    activeRole: FactoryRole | null,
    filePath: string | null,
    waitingForUser: boolean,
    chatRole: 'business_analyst' | 'product_manager' | null,
    isRunning: boolean,
  ): void {
    const now = this.isBrowser ? performance.now() : 0;

    // Detect agent-to-agent handoff during an active pipeline run
    if (
      isRunning &&
      !chatRole &&
      activeRole &&
      this.previousActiveRole &&
      this.previousActiveRole !== activeRole
    ) {
      const from = this.previousActiveRole;
      const to = activeRole;
      this.activeMeeting = { fromRole: from, toRole: to, endsAtMs: now + 3600 };
      this.sfx.playHandoff();
      this.pushDialog(
        from,
        `Handing off to ${FACTORY_ROLE_LABELS[to]} at the Meeting Table!`,
        'handoff',
      );
    }
    if (activeRole) {
      this.previousActiveRole = activeRole;
    }

    // Track Video Call activation (BA/PM chat or Plan Gate approval)
    if (chatRole) {
      this.vcAgentRole = chatRole;
      this.vcCooldownUntilMs = now + 4000;
      this.vcActiveUi.set(true);
    } else if (waitingForUser) {
      this.vcAgentRole = 'product_manager';
      this.vcActiveUi.set(true);
    }

    // Emit crisp status updates when phase starts
    if (isRunning && activeRole && !chatRole) {
      if (phase === 'coding' && filePath) {
        this.pushDialog('engineer', `Coding ${filePath} at the dual-monitor workstation…`, 'status');
      } else if (phase === 'architecture') {
        this.pushDialog('architect', 'Designing the module Blueprint DAG on laptop…', 'status');
      } else if (phase === 'tdd_specs') {
        this.pushDialog('qa_engineer', 'Writing TDD test specs on the QA computer…', 'status');
      } else if (phase === 'verification') {
        this.pushDialog('qa_engineer', 'Verifying build and running tests on the QA rig…', 'status');
      } else if (phase === 'documentation') {
        this.pushDialog(activeRole, 'Polishing project documentation and release notes…', 'status');
      }
    }

    if (status === 'completed' && !isRunning) {
      this.previousActiveRole = null;
    }
  }

  private stepSimulation(dtSec: number, now: number): void {
    const activeRole = this.activeRole();
    const isRunning = this.isRunning();
    const waiting = this.waitingForUser();
    const chatRole = this.chatRespondingRole();

    // Clear expired handoff meeting
    if (this.activeMeeting && now >= this.activeMeeting.endsAtMs) {
      this.activeMeeting = null;
    }

    // Determine whether Meeting Table Video Call is active
    const vcActive = Boolean(chatRole || waiting || now < this.vcCooldownUntilMs);
    if (this.vcActiveUi() !== vcActive) {
      this.vcActiveUi.set(vcActive);
    }
    const vcRole: FactoryRole | null = vcActive
      ? (chatRole ?? (waiting ? 'product_manager' : this.vcAgentRole))
      : null;

    // Periodically send an idle agent on a cozy coffee break (max 2 at pantry)
    if (now >= this.nextCoffeeCheckMs) {
      this.nextCoffeeCheckMs = now + 5500 + Math.random() * 3500;
      this.maybeTriggerCoffeeBreak(now, activeRole, vcRole);
    }

    // Assign each agent's desired target & activity
    for (const role of ROLE_ORDER) {
      const ag = this.agents.get(role)!;

      // 1. Video call with User takes top priority for BA / PM
      if (vcRole === role) {
        ag.activity = 'vc';
        ag.pantrySeatIndex = null;
        ag.emote = waiting ? 'alert' : 'chat';
        ag.targetFacing = 'up';
        this.routeAgentTo(ag, MEETING_VC_SEAT);
        continue;
      }

      // 2. Active agent-to-agent handoff meeting at the Meeting Table
      if (this.activeMeeting && (this.activeMeeting.fromRole === role || this.activeMeeting.toRole === role)) {
        const isLeft = this.activeMeeting.fromRole === role;
        ag.activity = 'meeting';
        ag.pantrySeatIndex = null;
        ag.emote = isLeft ? 'chat' : 'alert';
        ag.targetFacing = isLeft ? 'right' : 'left';
        this.routeAgentTo(ag, isLeft ? MEETING_SEAT_LEFT : MEETING_SEAT_RIGHT);
        continue;
      }

      // 3. Active agent working at their workstation
      if (isRunning && activeRole === role) {
        ag.activity = 'working';
        ag.pantrySeatIndex = null;
        ag.emote = role === 'engineer' ? 'spark' : 'thinking';
        ag.targetFacing = HOME_POSITIONS[role].facing;
        this.routeAgentTo(ag, HOME_POSITIONS[role].pos);
        continue;
      }

      // 4. Ongoing coffee break at the Pantry
      if (ag.activity === 'coffee' && now < ag.coffeeUntilMs && ag.pantrySeatIndex !== null) {
        ag.emote = 'coffee';
        ag.targetFacing = 'down';
        this.routeAgentTo(ag, PANTRY_SEATS[ag.pantrySeatIndex]);
        continue;
      }

      // 5. Return to home workstation idle
      ag.activity = 'idle';
      ag.pantrySeatIndex = null;
      ag.emote = this.status() === 'completed' && role === 'product_manager' ? 'check' : null;
      ag.targetFacing = HOME_POSITIONS[role].facing;
      this.routeAgentTo(ag, HOME_POSITIONS[role].pos);
    }

    // Advance A* movement
    const speedTilesPerSec = 3.8;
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
        ag.walkFrame = (ag.walkFrame + dtSec * 7.5) % 2;
      } else {
        ag.facing = ag.targetFacing;
        ag.walkFrame = ag.activity === 'working' || ag.activity === 'vc' ? (ag.walkFrame + dtSec * 4) % 2 : 0;
      }
    }
  }

  private maybeTriggerCoffeeBreak(
    now: number,
    activeRole: FactoryRole | null,
    vcRole: FactoryRole | null,
  ): void {
    const busySeats = new Set<number>();
    for (const ag of this.agents.values()) {
      if (ag.activity === 'coffee' && ag.pantrySeatIndex !== null) {
        busySeats.add(ag.pantrySeatIndex);
      }
    }
    if (busySeats.size >= PANTRY_SEATS.length) return;

    const freeSeat = PANTRY_SEATS.findIndex((_, idx) => !busySeats.has(idx));
    if (freeSeat < 0) return;

    const candidates = ROLE_ORDER.filter((role) => {
      const ag = this.agents.get(role)!;
      if (ag.activity !== 'idle') return false;
      if (role === activeRole || role === vcRole) return false;
      if (this.activeMeeting && (this.activeMeeting.fromRole === role || this.activeMeeting.toRole === role)) {
        return false;
      }
      return true;
    });

    if (candidates.length === 0) return;
    const chosenRole = candidates[Math.floor(Math.random() * candidates.length)];
    const chosen = this.agents.get(chosenRole)!;
    chosen.activity = 'coffee';
    chosen.pantrySeatIndex = freeSeat;
    chosen.coffeeUntilMs = now + 7500 + Math.random() * 3500;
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

  private pushDialog(
    speaker: FactoryDialogSpeaker,
    text: string,
    kind: FactoryDialogEntry['kind'],
  ): void {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.dialogSeq += 1;
    this.latestDialogEntry.set({
      id: `dlg-${this.dialogSeq}-${Date.now()}`,
      speaker,
      speakerLabel: speakerLabelFor(speaker),
      text: trimmed,
      kind,
      timestamp: Date.now(),
    });
  }

  private buildStaticBackground(): void {
    if (typeof document === 'undefined') return;
    const offscreen = document.createElement('canvas');
    offscreen.width = FACTORY_NATIVE_W;
    offscreen.height = FACTORY_NATIVE_H;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    renderStaticFactoryBackground(ctx, this.spriteSheets);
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
    ctx.fillStyle = this.isDarkMode ? '#0f162e' : '#e8dfd0';
    ctx.fillRect(0, 0, cssW, cssH);

    ctx.translate(this.renderTransform.offsetX, this.renderTransform.offsetY);
    ctx.scale(this.renderTransform.scale, this.renderTransform.scale);

    if (this.staticBgCanvas) {
      ctx.drawImage(this.staticBgCanvas, 0, 0);
    }

    const coffeeBrewing = Array.from(this.agents.values()).some(
      (a) => a.activity === 'coffee' && a.path.length === 0,
    );

    const animState = {
      phase: this.phase(),
      isRunning: this.isRunning(),
      activeRole: this.activeRole(),
      sandboxReady: this.sandboxReady(),
      vcActive: this.vcActiveUi(),
      coffeeBrewing,
      isDarkMode: this.isDarkMode,
    };

    renderAnimatedFactoryDetails(ctx, now, animState, this.spriteSheets);

    // Draw agents depth-sorted by Y
    const sortedAgents = Array.from(this.agents.values()).sort((a, b) => a.y - b.y);
    const activeRole = this.activeRole();
    const selectedRole = this.selectedRole();

    for (const ag of sortedAgents) {
      const atDestination = ag.path.length === 0;
      drawFactoryAgentSprite(ctx, this.spriteSheets, ag.role, ag.x, ag.y, ag.facing, ag.walkFrame, {
        active: activeRole === ag.role || ag.activity === 'vc',
        selected: selectedRole === ag.role,
        working: ag.activity === 'working' && atDestination,
        sippingCoffee: ag.activity === 'coffee' && atDestination,
        emote: atDestination || ag.activity === 'meeting' ? ag.emote : null,
        tickMs: now,
      });
    }

    // Cozy late-night lighting pass in dark mode
    renderDarkModeStudioLighting(ctx, animState);

    ctx.restore();
  }
}
