import type { FactoryPhase, FactoryRole } from '../../../services/software-factory/factory.types';

export const FACTORY_GRID_COLS = 22;
export const FACTORY_GRID_ROWS = 14;
export const FACTORY_TILE = 32;
export const FACTORY_NATIVE_W = FACTORY_GRID_COLS * FACTORY_TILE; // 704
export const FACTORY_NATIVE_H = FACTORY_GRID_ROWS * FACTORY_TILE; // 448

export type FactoryPixelFacing = 'down' | 'up' | 'left' | 'right';

export type FactoryStationId =
  | 'ba_desk'
  | 'pm_desk'
  | 'architecture_board'
  | 'architect_desk'
  | 'coding_cubicles'
  | 'sandbox_lab'
  | 'meeting_table'
  | 'coffee_pantry';

export type FactoryEmoteKind = 'alert' | 'thinking' | 'chat' | 'coffee' | 'check' | 'spark';

export interface FactorySpriteSheets {
  readonly agents: HTMLImageElement;
  readonly portraits: HTMLImageElement;
  readonly tiles: HTMLImageElement;
}

export interface FactorySpriteAppearance {
  readonly role: FactoryRole;
  readonly spriteRow: number;
  readonly portraitIndex: number;
  readonly shortLabel: string;
  readonly accentHex: string;
}

export const FACTORY_AGENT_APPEARANCES: Readonly<Record<FactoryRole, FactorySpriteAppearance>> = {
  business_analyst: {
    role: 'business_analyst',
    spriteRow: 0,
    portraitIndex: 0,
    shortLabel: 'BA',
    accentHex: '#0ea5e9',
  },
  product_manager: {
    role: 'product_manager',
    spriteRow: 1,
    portraitIndex: 1,
    shortLabel: 'PM',
    accentHex: '#f59e0b',
  },
  architect: {
    role: 'architect',
    spriteRow: 2,
    portraitIndex: 2,
    shortLabel: 'Architect',
    accentHex: '#14b8a6',
  },
  engineer: {
    role: 'engineer',
    spriteRow: 3,
    portraitIndex: 3,
    shortLabel: 'Engineer',
    accentHex: '#6366f1',
  },
  qa_engineer: {
    role: 'qa_engineer',
    spriteRow: 4,
    portraitIndex: 4,
    shortLabel: 'QA',
    accentHex: '#ec4899',
  },
};

export const USER_PORTRAIT_INDEX = 5;

const EMOTE_INDEX: Readonly<Record<FactoryEmoteKind, number>> = {
  alert: 0,
  thinking: 1,
  chat: 2,
  coffee: 3,
  check: 4,
  spark: 5,
};

const OUTLINE = '#1b1520';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

let cachedSheetsPromise: Promise<FactorySpriteSheets> | null = null;

/**
 * Loads and caches the generated hi-bit PNG sprite sheets from public/assets/factory/.
 */
export function loadFactorySpriteSheets(): Promise<FactorySpriteSheets> {
  if (!cachedSheetsPromise) {
    cachedSheetsPromise = Promise.all([
      loadImage('/assets/factory/agents-sheet.png'),
      loadImage('/assets/factory/portraits-sheet.png'),
      loadImage('/assets/factory/studio-tiles.png'),
    ]).then(([agents, portraits, tiles]) => ({ agents, portraits, tiles }));
  }
  return cachedSheetsPromise;
}

function px(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
): void {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function drawOutlinedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  outline = OUTLINE,
): void {
  px(ctx, x, y, w, h, outline);
  if (w > 4 && h > 4) {
    px(ctx, x + 2, y + 2, w - 4, h - 4, fill);
  }
}

function drawTile(
  ctx: CanvasRenderingContext2D,
  tiles: HTMLImageElement,
  tileCol: number,
  tileRow: number,
  dx: number,
  dy: number,
  wTiles = 1,
  hTiles = 1,
): void {
  ctx.drawImage(
    tiles,
    tileCol * FACTORY_TILE,
    tileRow * FACTORY_TILE,
    wTiles * FACTORY_TILE,
    hTiles * FACTORY_TILE,
    Math.round(dx),
    Math.round(dy),
    wTiles * FACTORY_TILE,
    hTiles * FACTORY_TILE,
  );
}

function drawDeskSurface(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  palette: { top: string; hi: string; front: string; leg: string },
): void {
  // Drop shadow
  px(ctx, x + 3, y + h, w - 2, 5, 'rgba(27, 21, 32, 0.22)');
  // Desk body
  drawOutlinedRect(ctx, x, y, w, h, palette.top);
  px(ctx, x + 2, y + 2, w - 4, 6, palette.hi);
  px(ctx, x + 2, y + h - 10, w - 4, 8, palette.front);
  px(ctx, x + 2, y + h - 11, w - 4, 1, OUTLINE);
  // Subtle wood legs
  px(ctx, x + 4, y + h - 2, 6, 4, palette.leg);
  px(ctx, x + w - 10, y + h - 2, 6, 4, palette.leg);
}

function drawBackWall(ctx: CanvasRenderingContext2D, tiles: HTMLImageElement | null): void {
  const wallH = 3 * FACTORY_TILE; // 96px
  // Birch's Lab cream plaster + warm wainscot
  px(ctx, 0, 0, FACTORY_NATIVE_W, wallH, '#f5ecdc');
  px(ctx, 0, wallH - 28, FACTORY_NATIVE_W, 24, '#e2ceb0');
  px(ctx, 0, wallH - 30, FACTORY_NATIVE_W, 2, '#c5a882');
  px(ctx, 0, wallH - 4, FACTORY_NATIVE_W, 4, '#7c5a3c');
  px(ctx, 0, wallH, FACTORY_NATIVE_W, 4, 'rgba(27, 21, 32, 0.16)');

  // Left & Right Bookshelves (cols 1..2 and cols 19..20, rows 0..2)
  if (tiles) {
    drawTile(ctx, tiles, 2, 0, 1 * FACTORY_TILE, 24);
    drawTile(ctx, tiles, 3, 0, 1 * FACTORY_TILE, 56);
    drawTile(ctx, tiles, 2, 0, 2 * FACTORY_TILE, 24);
    drawTile(ctx, tiles, 3, 0, 2 * FACTORY_TILE, 56);

    drawTile(ctx, tiles, 2, 0, 19 * FACTORY_TILE, 24);
    drawTile(ctx, tiles, 3, 0, 19 * FACTORY_TILE, 56);
    drawTile(ctx, tiles, 2, 0, 20 * FACTORY_TILE, 24);
    drawTile(ctx, tiles, 3, 0, 20 * FACTORY_TILE, 56);

    // Sunny GBA windows (cols 4..5 and cols 16..17)
    drawTile(ctx, tiles, 4, 0, 4 * FACTORY_TILE, 18, 2, 1);
    drawTile(ctx, tiles, 4, 0, 16 * FACTORY_TILE, 18, 2, 1);
  }

  // Center Kanban & Architecture Board (cols 8..13, 192px wide)
  const bx = 8 * FACTORY_TILE;
  const by = 10;
  const bw = 6 * FACTORY_TILE;
  const bh = 68;
  drawOutlinedRect(ctx, bx, by, bw, bh, '#f8fafc', '#334155');
  px(ctx, bx + 4, by + 4, bw - 8, 10, '#e2e8f0');
  // Board header color pills (TODO / DOING / QA / DONE)
  px(ctx, bx + 10, by + 7, 26, 4, '#0ea5e9');
  px(ctx, bx + 54, by + 7, 26, 4, '#f59e0b');
  px(ctx, bx + 98, by + 7, 26, 4, '#6366f1');
  px(ctx, bx + 142, by + 7, 30, 4, '#10b981');

  // Column dividers
  px(ctx, bx + 46, by + 16, 2, bh - 26, '#cbd5e1');
  px(ctx, bx + 90, by + 16, 2, bh - 26, '#cbd5e1');
  px(ctx, bx + 134, by + 16, 2, bh - 26, '#cbd5e1');

  // Sticky cards on board
  px(ctx, bx + 10, by + 20, 30, 10, '#bae6fd');
  px(ctx, bx + 10, by + 34, 30, 10, '#fde68a');
  px(ctx, bx + 54, by + 20, 30, 10, '#fed7aa');
  px(ctx, bx + 98, by + 20, 30, 10, '#c7d2fe');
  px(ctx, bx + 98, by + 34, 30, 10, '#fbcfe8');
  px(ctx, bx + 142, by + 20, 34, 10, '#bbf7d0');
  px(ctx, bx + 142, by + 34, 34, 10, '#99f6e4');

  // Marker tray
  px(ctx, bx + 12, by + bh - 6, bw - 24, 4, '#94a3b8');
  px(ctx, bx + 20, by + bh - 8, 12, 3, '#ef4444');
  px(ctx, bx + 38, by + bh - 8, 12, 3, '#14b8a6');
  px(ctx, bx + 56, by + bh - 8, 12, 3, '#4f46e5');
}

function drawTiledFloor(ctx: CanvasRenderingContext2D, tiles: HTMLImageElement | null): void {
  const floorTop = 3 * FACTORY_TILE;
  for (let r = 3; r < FACTORY_GRID_ROWS; r++) {
    for (let c = 0; c < FACTORY_GRID_COLS; c++) {
      if (tiles) {
        drawTile(ctx, tiles, 0, 0, c * FACTORY_TILE, r * FACTORY_TILE);
      } else {
        px(ctx, c * FACTORY_TILE, r * FACTORY_TILE, FACTORY_TILE, FACTORY_TILE, '#eee7d8');
      }
    }
  }

  // Subtle top wall shadow on row 3
  px(ctx, 0, floorTop, FACTORY_NATIVE_W, 5, 'rgba(27, 21, 32, 0.1)');

  // Cozy woven meeting area rug (cols 7..14, rows 6..10)
  const rx = 7 * FACTORY_TILE + 6;
  const ry = 6 * FACTORY_TILE + 4;
  const rw = 8 * FACTORY_TILE - 12;
  const rh = 4 * FACTORY_TILE + 14;
  drawOutlinedRect(ctx, rx, ry, rw, rh, '#d9c5a7', '#8c694a');
  px(ctx, rx + 6, ry + 6, rw - 12, rh - 12, '#cbb08c');
  px(ctx, rx + 10, ry + 10, rw - 20, rh - 20, '#e5d4bc');
}

/**
 * Renders the static 704x448 Pokemon Ruby hi-bit Software Factory office into an offscreen canvas.
 */
export function renderStaticFactoryBackground(
  ctx: CanvasRenderingContext2D,
  sheets: FactorySpriteSheets | null,
): void {
  const tiles = sheets?.tiles ?? null;
  drawBackWall(ctx, tiles);
  drawTiledFloor(ctx, tiles);

  const warmWood = { top: '#c48f5a', hi: '#dca872', front: '#946238', leg: '#694122' };
  const techDesk = { top: '#64748b', hi: '#94a3b8', front: '#475569', leg: '#334155' };

  // 1. PM Laptop Workstation — right in front of the Board (cols 9..11, row 3)
  drawDeskSurface(ctx, 9 * FACTORY_TILE + 4, 3 * FACTORY_TILE + 4, 3 * FACTORY_TILE - 8, 36, warmWood);
  if (tiles) {
    drawTile(ctx, tiles, 3, 1, 10 * FACTORY_TILE, 3 * FACTORY_TILE + 2); // Amber laptop
    drawTile(ctx, tiles, 10, 0, 10 * FACTORY_TILE, 4 * FACTORY_TILE + 2); // PM chair
  }
  // Small sticky notes beside PM laptop
  px(ctx, 9 * FACTORY_TILE + 12, 3 * FACTORY_TILE + 14, 10, 10, '#fde047');
  px(ctx, 11 * FACTORY_TILE + 4, 3 * FACTORY_TILE + 14, 12, 10, '#fed7aa');

  // 2. BA Laptop Workstation — Left-Upper (cols 2..4, rows 4..5)
  drawDeskSurface(ctx, 2 * FACTORY_TILE + 2, 4 * FACTORY_TILE + 8, 3 * FACTORY_TILE - 6, 50, warmWood);
  if (tiles) {
    drawTile(ctx, tiles, 2, 1, 3 * FACTORY_TILE - 2, 4 * FACTORY_TILE + 12); // Blue laptop
    drawTile(ctx, tiles, 9, 0, 5 * FACTORY_TILE, 5 * FACTORY_TILE - 4); // BA chair
  }
  // BA PRD binder & mug
  drawOutlinedRect(ctx, 2 * FACTORY_TILE + 10, 4 * FACTORY_TILE + 18, 16, 20, '#38bdf8');
  px(ctx, 2 * FACTORY_TILE + 13, 4 * FACTORY_TILE + 22, 10, 2, '#f0f9ff');
  px(ctx, 2 * FACTORY_TILE + 13, 4 * FACTORY_TILE + 27, 8, 2, '#f0f9ff');

  // 3. Architect Laptop Workstation — Left-Lower (cols 2..4, rows 8..9)
  drawDeskSurface(ctx, 2 * FACTORY_TILE + 2, 8 * FACTORY_TILE + 8, 3 * FACTORY_TILE - 6, 50, warmWood);
  if (tiles) {
    drawTile(ctx, tiles, 4, 1, 3 * FACTORY_TILE - 2, 8 * FACTORY_TILE + 12); // Teal laptop
    drawTile(ctx, tiles, 11, 0, 5 * FACTORY_TILE, 9 * FACTORY_TILE - 4); // Architect chair
  }
  // Rolled blueprint tube
  drawOutlinedRect(ctx, 2 * FACTORY_TILE + 8, 8 * FACTORY_TILE + 18, 18, 10, '#99f6e4');
  px(ctx, 2 * FACTORY_TILE + 10, 8 * FACTORY_TILE + 21, 14, 2, '#0d9488');

  // 4. Engineer Desktop Computer Workstation — Right-Upper (cols 17..19, rows 4..5)
  drawDeskSurface(ctx, 17 * FACTORY_TILE + 2, 4 * FACTORY_TILE + 8, 3 * FACTORY_TILE - 4, 52, techDesk);
  if (tiles) {
    drawTile(ctx, tiles, 6, 1, 17 * FACTORY_TILE + 14, 4 * FACTORY_TILE + 10, 2, 1); // Dual monitors
    drawTile(ctx, tiles, 0, 1, 16 * FACTORY_TILE, 5 * FACTORY_TILE - 4); // Engineer chair
  }

  // 5. QA Desktop Computer Workstation + Server Rack — Right-Lower (cols 17..20, rows 8..9)
  drawDeskSurface(ctx, 17 * FACTORY_TILE + 2, 8 * FACTORY_TILE + 8, 3 * FACTORY_TILE - 6, 52, techDesk);
  if (tiles) {
    drawTile(ctx, tiles, 5, 1, 18 * FACTORY_TILE - 4, 8 * FACTORY_TILE + 12); // Desktop PC + tower
    drawTile(ctx, tiles, 8, 1, 20 * FACTORY_TILE, 8 * FACTORY_TILE + 2); // Server rack top
    drawTile(ctx, tiles, 9, 1, 20 * FACTORY_TILE, 9 * FACTORY_TILE + 2); // Server rack bottom
    drawTile(ctx, tiles, 1, 1, 16 * FACTORY_TILE, 9 * FACTORY_TILE - 4); // QA chair
  }

  // 6. Center Meeting Table + Video Conferencing Setup (cols 9..12, rows 7..8)
  drawDeskSurface(
    ctx,
    9 * FACTORY_TILE + 4,
    7 * FACTORY_TILE + 2,
    4 * FACTORY_TILE - 8,
    2 * FACTORY_TILE - 8,
    { top: '#b07b4b', hi: '#cb9866', front: '#7e522e', leg: '#5a381d' },
  );
  // Subtle table inlay stripe
  px(ctx, 9 * FACTORY_TILE + 16, 7 * FACTORY_TILE + 18, 4 * FACTORY_TILE - 32, 18, '#9d6a3e');
  if (tiles) {
    // Widescreen VC Display centered on top edge of meeting table
    drawTile(ctx, tiles, 10, 1, 10 * FACTORY_TILE, 6 * FACTORY_TILE + 14, 2, 1);
  }

  // 7. Pantry & Coffee Machine Nook — Bottom-Left (cols 1..4, row 12)
  // Pantry floor mat
  px(ctx, 1 * FACTORY_TILE - 2, 11 * FACTORY_TILE + 6, 4 * FACTORY_TILE + 4, 2 * FACTORY_TILE, '#dcd0bc');
  if (tiles) {
    drawTile(ctx, tiles, 6, 0, 1 * FACTORY_TILE, 12 * FACTORY_TILE - 2); // Espresso machine
    drawTile(ctx, tiles, 7, 0, 2 * FACTORY_TILE, 12 * FACTORY_TILE - 2); // Pantry counter + snacks
    drawTile(ctx, tiles, 7, 0, 3 * FACTORY_TILE, 12 * FACTORY_TILE - 2); // Counter extension
  }
  // Mini-fridge at col 4, row 12
  drawOutlinedRect(ctx, 4 * FACTORY_TILE + 2, 12 * FACTORY_TILE - 4, 28, 34, '#e2e8f0');
  px(ctx, 4 * FACTORY_TILE + 4, 12 * FACTORY_TILE + 12, 24, 2, '#94a3b8');
  px(ctx, 4 * FACTORY_TILE + 23, 12 * FACTORY_TILE + 4, 3, 6, '#64748b');
  px(ctx, 4 * FACTORY_TILE + 23, 12 * FACTORY_TILE + 17, 3, 8, '#64748b');

  // 8. Decorative Plants & Birch's Lab Boxes
  if (tiles) {
    drawTile(ctx, tiles, 1, 0, 0 * FACTORY_TILE + 2, 3 * FACTORY_TILE);
    drawTile(ctx, tiles, 1, 0, 20 * FACTORY_TILE + 2, 3 * FACTORY_TILE);
    drawTile(ctx, tiles, 1, 0, 20 * FACTORY_TILE + 2, 12 * FACTORY_TILE - 2);
    drawTile(ctx, tiles, 8, 0, 18 * FACTORY_TILE, 12 * FACTORY_TILE);
    drawTile(ctx, tiles, 8, 0, 19 * FACTORY_TILE, 12 * FACTORY_TILE);
  }
}

export interface FactoryAnimationState {
  readonly phase: FactoryPhase;
  readonly isRunning: boolean;
  readonly activeRole: FactoryRole | null;
  readonly sandboxReady: boolean;
  readonly vcActive: boolean;
  readonly coffeeBrewing: boolean;
  readonly isDarkMode: boolean;
}

/**
 * Renders live animated workstation screens, server LEDs, VC call display, and coffee steam.
 */
export function renderAnimatedFactoryDetails(
  ctx: CanvasRenderingContext2D,
  tickMs: number,
  state: FactoryAnimationState,
  sheets: FactorySpriteSheets | null,
): void {
  const pulse = Math.floor(tickMs / 420) % 2 === 0;
  const fast = Math.floor(tickMs / 200) % 4;
  const wave = Math.floor(tickMs / 140);

  // 1. Kanban / Architecture Board live pulse
  if (state.isRunning && (state.phase === 'architecture' || state.activeRole === 'product_manager')) {
    const colOffset = state.phase === 'architecture' ? 54 : 98;
    px(
      ctx,
      8 * FACTORY_TILE + colOffset,
      30,
      30,
      10,
      pulse ? '#fef08a' : '#fde047',
    );
  }

  // 2. Engineer Dual Monitors live scrolling code lines
  const engX = 17 * FACTORY_TILE + 14;
  const engY = 4 * FACTORY_TILE + 10;
  const codeActive = state.isRunning && (state.phase === 'coding' || state.activeRole === 'engineer');
  const codeColors = ['#818cf8', '#34d399', '#fbbf24', '#f472b6'];
  for (let i = 0; i < 4; i++) {
    const c1 = codeActive ? codeColors[(i + fast) % codeColors.length] : '#3730a3';
    const c2 = codeActive ? codeColors[(i + fast + 2) % codeColors.length] : '#312e81';
    const w1 = codeActive ? 8 + ((i * 5 + fast * 3) % 12) : 11;
    const w2 = codeActive ? 7 + ((i * 3 + fast * 4) % 13) : 10;
    px(ctx, engX + 6, engY + 8 + i * 3, w1, 2, c1);
    px(ctx, engX + 38, engY + 8 + i * 3, w2, 2, c2);
  }

  // 3. QA Desktop PC + Server Rack LEDs
  const qaX = 18 * FACTORY_TILE - 4;
  const qaY = 8 * FACTORY_TILE + 12;
  const qaActive = state.isRunning && (state.phase === 'verification' || state.phase === 'tdd_specs' || state.activeRole === 'qa_engineer');
  px(ctx, qaX + 15, qaY + 8, qaActive ? 10 : 6, 2, qaActive ? '#f472b6' : '#64748b');
  px(ctx, qaX + 15, qaY + 11, qaActive ? 12 : 8, 2, qaActive && pulse ? '#34d399' : '#059669');
  px(ctx, qaX + 15, qaY + 14, qaActive ? 7 + fast : 5, 2, '#38bdf8');

  // Server rack LEDs
  const srX = 20 * FACTORY_TILE;
  const srY = 8 * FACTORY_TILE + 2;
  const ledOn = state.sandboxReady ? '#22c55e' : '#f59e0b';
  const ledOff = state.sandboxReady ? '#14532d' : '#78350f';
  for (let r = 0; r < 7; r++) {
    const sy = r < 4 ? srY + 6 + r * 7 : srY + 36 + (r - 4) * 7;
    const lit = (r + fast) % 2 === 0 || qaActive;
    px(ctx, srX + 21, sy, 3, 3, lit ? ledOn : ledOff);
  }

  // 4. Laptop screen activity shimmer (BA, PM, Architect)
  if (state.isRunning && state.activeRole === 'business_analyst') {
    px(ctx, 3 * FACTORY_TILE + 6, 4 * FACTORY_TILE + 20, 10 + (fast % 3) * 2, 2, pulse ? '#ffffff' : '#bae6fd');
  }
  if (state.isRunning && state.activeRole === 'product_manager') {
    px(ctx, 10 * FACTORY_TILE + 8, 3 * FACTORY_TILE + 10, 10 + (fast % 3) * 2, 2, pulse ? '#ffffff' : '#fef3c7');
  }
  if (state.isRunning && state.activeRole === 'architect') {
    px(ctx, 3 * FACTORY_TILE + 6, 8 * FACTORY_TILE + 20, 10 + (fast % 3) * 2, 2, pulse ? '#ffffff' : '#99f6e4');
  }

  // 5. Meeting Table Video Conferencing Screen!
  const vcX = 10 * FACTORY_TILE + 7;
  const vcY = 6 * FACTORY_TILE + 22;
  if (state.vcActive) {
    // Active video call screen
    px(ctx, vcX, vcY, 50, 16, '#0f2937');
    if (sheets?.portraits) {
      // Draw miniature User trainer portrait on left side of VC screen
      ctx.drawImage(
        sheets.portraits,
        USER_PORTRAIT_INDEX * 48 + 4,
        4,
        40,
        40,
        vcX + 2,
        vcY + 1,
        14,
        14,
      );
    } else {
      px(ctx, vcX + 3, vcY + 2, 12, 12, '#10b981');
    }
    // Live green indicator + animated audio waveform bars
    px(ctx, vcX + 44, vcY + 2, 4, 4, pulse ? '#22c55e' : '#86efac');
    for (let b = 0; b < 6; b++) {
      const h = 3 + (((wave + b * 2) * 3) % 9);
      px(ctx, vcX + 20 + b * 4, vcY + 14 - h, 2, h, b % 2 === 0 ? '#38bdf8' : '#34d399');
    }
    // Camera active blue LED
    px(ctx, vcX + 23, vcY - 5, 4, 2, pulse ? '#38bdf8' : '#0284c7');
  } else {
    // Standby subtle screen saver bar
    px(ctx, vcX, vcY, 50, 16, '#1e293b');
    px(ctx, vcX + 8 + ((fast * 6) % 24), vcY + 7, 10, 2, '#334155');
  }

  // 6. Coffee Machine Steam & Brew Animation
  const cmX = 1 * FACTORY_TILE + 14;
  const cmY = 12 * FACTORY_TILE - 4;
  if (state.coffeeBrewing) {
    // Espresso pouring stream
    px(ctx, cmX + 2, cmY + 11, 2, 5, '#78350f');
    // Rising pixel steam wisps
    const steamShift = fast % 3;
    px(ctx, cmX, cmY - 3 - steamShift, 2, 3, 'rgba(255,255,255,0.85)');
    px(ctx, cmX + 5, cmY - 6 - ((fast + 1) % 3), 2, 3, 'rgba(255,255,255,0.7)');
    px(ctx, cmX + 2, cmY - 9 - ((fast + 2) % 3), 2, 2, 'rgba(255,255,255,0.55)');
  } else if (pulse) {
    // Idle warm coffee pot wisp
    px(ctx, cmX + 2, cmY - 2, 2, 2, 'rgba(255,255,255,0.4)');
  }
}

/**
 * Draws a hi-bit 32x48 agent sprite from agents-sheet.png + optional pixel emote icon.
 */
export function drawFactoryAgentSprite(
  ctx: CanvasRenderingContext2D,
  sheets: FactorySpriteSheets | null,
  role: FactoryRole,
  tileX: number,
  tileY: number,
  facing: FactoryPixelFacing,
  walkFrame: number,
  options: {
    readonly active: boolean;
    readonly selected: boolean;
    readonly working: boolean;
    readonly sippingCoffee: boolean;
    readonly emote: FactoryEmoteKind | null;
    readonly tickMs: number;
  },
): void {
  const appearance = FACTORY_AGENT_APPEARANCES[role];
  const drawX = Math.round(tileX * FACTORY_TILE);
  const drawY = Math.round(tileY * FACTORY_TILE - 16);
  const cx = drawX + FACTORY_TILE / 2;
  const footY = drawY + 44;

  // Active / Selected ground highlight ring
  if (options.active || options.selected) {
    ctx.save();
    ctx.strokeStyle = options.active ? appearance.accentHex : '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx, footY, 13, 5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  if (sheets?.agents) {
    let col = 0;
    if (options.sippingCoffee) {
      col = 9;
    } else if (options.working) {
      col = 8;
    } else {
      const step = Math.floor(walkFrame) % 2;
      switch (facing) {
        case 'down':
          col = 0 + step;
          break;
        case 'up':
          col = 2 + step;
          break;
        case 'left':
          col = 4 + step;
          break;
        case 'right':
          col = 6 + step;
          break;
      }
    }

    const workBob = options.working && Math.floor(options.tickMs / 240) % 2 === 0 ? -1 : 0;
    ctx.drawImage(
      sheets.agents,
      col * 32,
      appearance.spriteRow * 48,
      32,
      48,
      drawX,
      drawY + workBob,
      32,
      48,
    );
  } else {
    // Minimal fallback while PNG loads
    drawOutlinedRect(ctx, drawX + 8, drawY + 14, 16, 26, appearance.accentHex);
  }

  // Tiny Pokemon-style pixel emote icon (no text bubbles!)
  if (options.emote && sheets?.tiles) {
    const emoteIdx = EMOTE_INDEX[options.emote];
    const floatY = Math.round(Math.sin(options.tickMs / 220) * 2);
    ctx.drawImage(
      sheets.tiles,
      emoteIdx * 16,
      64,
      16,
      16,
      drawX + 8,
      drawY - 12 + floatY,
      16,
      16,
    );
  }
}

/**
 * Cozy dark-mode studio lighting pass: twilight ambient tint + glowing monitor/VC/lamp pools.
 */
export function renderDarkModeStudioLighting(
  ctx: CanvasRenderingContext2D,
  state: FactoryAnimationState,
): void {
  if (!state.isDarkMode) return;

  ctx.save();
  // 1. Cool twilight studio tint
  ctx.fillStyle = 'rgba(15, 22, 46, 0.42)';
  ctx.fillRect(0, 0, FACTORY_NATIVE_W, FACTORY_NATIVE_H);

  // 2. Additive light pools from screens & lamps
  ctx.globalCompositeOperation = 'screen';
  const addGlow = (cx: number, cy: number, radius: number, rgba: string) => {
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, radius);
    grad.addColorStop(0, rgba);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  };

  // Engineer dual monitors glow
  addGlow(18.5 * FACTORY_TILE, 5 * FACTORY_TILE, 56, 'rgba(99, 102, 241, 0.36)');
  // QA PC + server rack glow
  addGlow(19 * FACTORY_TILE, 9 * FACTORY_TILE, 54, 'rgba(236, 72, 153, 0.28)');
  // BA & Architect laptops glow
  addGlow(3.5 * FACTORY_TILE, 5 * FACTORY_TILE, 44, 'rgba(14, 165, 233, 0.3)');
  addGlow(3.5 * FACTORY_TILE, 9 * FACTORY_TILE, 44, 'rgba(20, 184, 166, 0.3)');
  // PM laptop + Board warm overhead lamp
  addGlow(11 * FACTORY_TILE, 2.5 * FACTORY_TILE, 78, 'rgba(251, 191, 36, 0.24)');
  // Meeting table VC screen glow when active
  if (state.vcActive) {
    addGlow(11 * FACTORY_TILE, 7.2 * FACTORY_TILE, 68, 'rgba(56, 189, 248, 0.42)');
  }
  // Coffee machine warm cozy corner light
  addGlow(2 * FACTORY_TILE, 12 * FACTORY_TILE, 48, 'rgba(249, 115, 22, 0.25)');

  ctx.restore();
}
