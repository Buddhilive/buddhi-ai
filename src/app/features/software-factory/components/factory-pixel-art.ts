import type { FactoryPhase, FactoryRole } from '../../../services/software-factory/factory.types';

export const FACTORY_GRID_COLS = 22;
export const FACTORY_GRID_ROWS = 15;
export const FACTORY_TILE = 16;
export const FACTORY_NATIVE_W = FACTORY_GRID_COLS * FACTORY_TILE; // 352
export const FACTORY_NATIVE_H = FACTORY_GRID_ROWS * FACTORY_TILE; // 240

export type FactoryPixelFacing = 'down' | 'up' | 'left' | 'right';

export type FactoryStationId =
  | 'product_desk'
  | 'architecture_board'
  | 'coding_cubicles'
  | 'sandbox_lab'
  | 'release_dock';

export interface FactorySpriteAppearance {
  readonly role: FactoryRole;
  readonly shortLabel: string;
  readonly accentHex: string;
  readonly hairBase: string;
  readonly hairHighlight: string;
  readonly hairShadow: string;
  readonly hairStyle: 'short' | 'parted' | 'wavy' | 'bob';
  readonly skinBase: string;
  readonly skinShadow: string;
  readonly skinHighlight: string;
  readonly shirtBase: string;
  readonly shirtHighlight: string;
  readonly shirtShadow: string;
  readonly collarColor: string;
  readonly pantsBase: string;
  readonly pantsShadow: string;
  readonly shoeColor: string;
}

export const FACTORY_AGENT_APPEARANCES: Readonly<Record<FactoryRole, FactorySpriteAppearance>> = {
  business_analyst: {
    role: 'business_analyst',
    shortLabel: 'BA',
    accentHex: '#0ea5e9',
    hairBase: '#3b2416',
    hairHighlight: '#6b4226',
    hairShadow: '#1e120b',
    hairStyle: 'bob',
    skinBase: '#f0c4a0',
    skinShadow: '#cf9b74',
    skinHighlight: '#ffe0c7',
    shirtBase: '#0284c7',
    shirtHighlight: '#38bdf8',
    shirtShadow: '#075985',
    collarColor: '#f0f9ff',
    pantsBase: '#1e293b',
    pantsShadow: '#0f172a',
    shoeColor: '#27272a',
  },
  product_manager: {
    role: 'product_manager',
    shortLabel: 'PM',
    accentHex: '#f59e0b',
    hairBase: '#2d241f',
    hairHighlight: '#544339',
    hairShadow: '#16110e',
    hairStyle: 'parted',
    skinBase: '#ecc096',
    skinShadow: '#cb976a',
    skinHighlight: '#fae0c3',
    shirtBase: '#d97706',
    shirtHighlight: '#fbbf24',
    shirtShadow: '#92400e',
    collarColor: '#fffbeb',
    pantsBase: '#27272a',
    pantsShadow: '#18181b',
    shoeColor: '#3f2e21',
  },
  architect: {
    role: 'architect',
    shortLabel: 'Architect',
    accentHex: '#14b8a6',
    hairBase: '#1e293b',
    hairHighlight: '#475569',
    hairShadow: '#0f172a',
    hairStyle: 'short',
    skinBase: '#d69c6d',
    skinShadow: '#b0784d',
    skinHighlight: '#ebb88c',
    shirtBase: '#0d9488',
    shirtHighlight: '#5eead4',
    shirtShadow: '#115e59',
    collarColor: '#f0fdfa',
    pantsBase: '#1e293b',
    pantsShadow: '#0f172a',
    shoeColor: '#292524',
  },
  engineer: {
    role: 'engineer',
    shortLabel: 'Engineer',
    accentHex: '#6366f1',
    hairBase: '#6b3a1e',
    hairHighlight: '#9a5a32',
    hairShadow: '#3f2110',
    hairStyle: 'wavy',
    skinBase: '#f2c8a4',
    skinShadow: '#d39f75',
    skinHighlight: '#ffe2c9',
    shirtBase: '#4f46e5',
    shirtHighlight: '#818cf8',
    shirtShadow: '#3730a3',
    collarColor: '#eef2ff',
    pantsBase: '#27272a',
    pantsShadow: '#18181b',
    shoeColor: '#1f2937',
  },
  qa_engineer: {
    role: 'qa_engineer',
    shortLabel: 'QA',
    accentHex: '#ec4899',
    hairBase: '#1c1926',
    hairHighlight: '#3b354d',
    hairShadow: '#0e0c14',
    hairStyle: 'bob',
    skinBase: '#f1c7a4',
    skinShadow: '#d19b72',
    skinHighlight: '#ffe1c7',
    shirtBase: '#db2777',
    shirtHighlight: '#f472b6',
    shirtShadow: '#9d174d',
    collarColor: '#fdf2f8',
    pantsBase: '#1f2937',
    pantsShadow: '#111827',
    shoeColor: '#2e1b18',
  },
};

const OUTLINE = '#161114';

// Crisp 5x7 pixel bitmap glyphs for "SOFTWARE FACTORY" floor lettering
const PIXEL_FONT_5X7: Readonly<Record<string, readonly string[]>> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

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
  if (w > 2 && h > 2) {
    px(ctx, x + 1, y + 1, w - 2, h - 2, fill);
  }
}

function drawWoodFloor(ctx: CanvasRenderingContext2D): void {
  const floorTop = 3 * FACTORY_TILE;
  const floorHeight = FACTORY_NATIVE_H - floorTop;
  px(ctx, 0, floorTop, FACTORY_NATIVE_W, floorHeight, '#d8b384');

  for (let y = floorTop; y < FACTORY_NATIVE_H; y += 8) {
    const shade = ((y - floorTop) / 8) % 2 === 0 ? '#d2a978' : '#dcb98c';
    px(ctx, 0, y, FACTORY_NATIVE_W, 7, shade);
    px(ctx, 0, y + 7, FACTORY_NATIVE_W, 1, '#bc905e');
    const offset = (((y - floorTop) / 8) % 3) * 18;
    for (let x = offset; x < FACTORY_NATIVE_W; x += 48) {
      px(ctx, x, y, 1, 7, '#c29765');
    }
  }

  // Warm center studio rug
  const rx = 7 * FACTORY_TILE + 4;
  const ry = 5 * FACTORY_TILE + 6;
  const rw = 8 * FACTORY_TILE - 8;
  const rh = 5 * FACTORY_TILE + 2;
  px(ctx, rx - 1, ry - 1, rw + 2, rh + 2, '#9c6e44');
  px(ctx, rx, ry, rw, rh, '#e7d5bc');
  px(ctx, rx + 3, ry + 3, rw - 6, rh - 6, '#d9bfa0');
  px(ctx, rx + 5, ry + 5, rw - 10, rh - 10, '#e9dac4');
}

function drawBackWall(ctx: CanvasRenderingContext2D): void {
  const wallH = 3 * FACTORY_TILE;
  px(ctx, 0, 0, FACTORY_NATIVE_W, wallH, '#f1e5d3');
  // Subtle wood wainscot lower wall
  px(ctx, 0, wallH - 14, FACTORY_NATIVE_W, 12, '#dfc8a9');
  px(ctx, 0, wallH - 15, FACTORY_NATIVE_W, 1, '#c7ab88');
  px(ctx, 0, wallH - 2, FACTORY_NATIVE_W, 2, '#8b6543');
  px(ctx, 0, wallH, FACTORY_NATIVE_W, 2, 'rgba(30, 18, 10, 0.18)');

  // Left studio window
  drawOutlinedRect(ctx, 18, 8, 42, 24, '#bae6fd');
  px(ctx, 20, 10, 38, 10, '#e0f2fe');
  px(ctx, 20, 20, 38, 10, '#7dd3fc');
  px(ctx, 38, 9, 2, 22, '#78563a');
  px(ctx, 19, 19, 40, 2, '#78563a');

  // Right studio window
  drawOutlinedRect(ctx, FACTORY_NATIVE_W - 60, 8, 42, 24, '#bae6fd');
  px(ctx, FACTORY_NATIVE_W - 58, 10, 38, 10, '#e0f2fe');
  px(ctx, FACTORY_NATIVE_W - 58, 20, 38, 10, '#7dd3fc');
  px(ctx, FACTORY_NATIVE_W - 40, 9, 2, 22, '#78563a');
  px(ctx, FACTORY_NATIVE_W - 59, 19, 40, 2, '#78563a');

  // Center Architecture Whiteboard (cols 9..15, wall mounted)
  const wbX = 9 * FACTORY_TILE + 4;
  const wbY = 7;
  const wbW = 6 * FACTORY_TILE - 8;
  const wbH = 30;
  drawOutlinedRect(ctx, wbX, wbY, wbW, wbH, '#f8fafc', '#475569');
  px(ctx, wbX + 2, wbY + wbH - 3, wbW - 4, 2, '#cbd5e1');
  // Mini DAG nodes & arrows drawn on the board
  px(ctx, wbX + 8, wbY + 6, 12, 6, '#fed7aa');
  px(ctx, wbX + 20, wbY + 9, 8, 1, '#64748b');
  px(ctx, wbX + 28, wbY + 4, 14, 6, '#99f6e4');
  px(ctx, wbX + 28, wbY + 13, 14, 6, '#c7d2fe');
  px(ctx, wbX + 42, wbY + 7, 8, 1, '#64748b');
  px(ctx, wbX + 42, wbY + 16, 8, 1, '#64748b');
  px(ctx, wbX + 50, wbY + 9, 16, 7, '#fbcfe8');
  // Marker tray accents
  px(ctx, wbX + 10, wbY + wbH - 2, 6, 2, '#ef4444');
  px(ctx, wbX + 19, wbY + wbH - 2, 6, 2, '#14b8a6');
  px(ctx, wbX + 28, wbY + wbH - 2, 6, 2, '#4f46e5');
}

function drawPlant(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  drawOutlinedRect(ctx, x + 3, y + 9, 10, 7, '#b45309');
  px(ctx, x + 2, y + 8, 12, 2, '#d97706');
  px(ctx, x + 4, y + 3, 8, 6, '#15803d');
  px(ctx, x + 2, y + 5, 4, 4, '#16a34a');
  px(ctx, x + 10, y + 4, 4, 4, '#22c55e');
  px(ctx, x + 6, y + 1, 4, 4, '#4ade80');
}

function drawProductDesk(ctx: CanvasRenderingContext2D): void {
  // Left-upper desk (cols 1..4, rows 5..7)
  const dx = 1 * FACTORY_TILE + 2;
  const dy = 5 * FACTORY_TILE + 2;
  drawOutlinedRect(ctx, dx, dy, 46, 36, '#a47148');
  px(ctx, dx + 2, dy + 2, 42, 4, '#c28d60');
  px(ctx, dx + 2, dy + 32, 42, 3, '#7f5230');

  // Monitor + PRD sticky notes
  drawOutlinedRect(ctx, dx + 6, dy + 7, 16, 12, '#1e293b');
  px(ctx, dx + 8, dy + 9, 12, 8, '#fef3c7');
  px(ctx, dx + 9, dy + 11, 8, 1, '#d97706');
  px(ctx, dx + 9, dy + 13, 10, 1, '#92400e');
  px(ctx, dx + 9, dy + 15, 6, 1, '#d97706');

  // Sticky notes pad + coffee mug
  px(ctx, dx + 27, dy + 8, 7, 7, '#fde047');
  px(ctx, dx + 35, dy + 10, 6, 6, '#fdba74');
  drawOutlinedRect(ctx, dx + 29, dy + 20, 6, 7, '#f8fafc');
  px(ctx, dx + 30, dy + 21, 4, 2, '#78350f');

  // Office chair
  drawOutlinedRect(ctx, dx + 48, dy + 12, 11, 13, '#d97706');
  px(ctx, dx + 50, dy + 14, 7, 5, '#fbbf24');
}

function drawReleaseDock(ctx: CanvasRenderingContext2D): void {
  // Left-lower station (cols 1..4, rows 9..11)
  const dx = 1 * FACTORY_TILE + 2;
  const dy = 9 * FACTORY_TILE + 4;
  drawOutlinedRect(ctx, dx, dy, 46, 36, '#8d6342');
  px(ctx, dx + 2, dy + 2, 42, 4, '#ab7d58');

  // Release package box + shipping tape
  drawOutlinedRect(ctx, dx + 6, dy + 9, 16, 16, '#d6a46c');
  px(ctx, dx + 13, dy + 10, 2, 14, '#fef08a');
  px(ctx, dx + 7, dy + 16, 14, 2, '#b07e48');

  // Preview display monitor
  drawOutlinedRect(ctx, dx + 26, dy + 8, 15, 13, '#0f172a');
  px(ctx, dx + 28, dy + 10, 11, 9, '#dcfce7');
  px(ctx, dx + 29, dy + 12, 7, 2, '#16a34a');
  px(ctx, dx + 29, dy + 15, 9, 1, '#15803d');

  // Chair / dock stool
  drawOutlinedRect(ctx, dx + 48, dy + 12, 11, 12, '#0f766e');
  px(ctx, dx + 50, dy + 14, 7, 4, '#2dd4bf');
}

function drawCodingCubicles(ctx: CanvasRenderingContext2D): void {
  // Right-upper engineering bay (cols 17..20, rows 4..7)
  const dx = 17 * FACTORY_TILE + 2;
  const dy = 4 * FACTORY_TILE + 6;
  drawOutlinedRect(ctx, dx, dy, 58, 44, '#64748b');
  px(ctx, dx + 2, dy + 2, 54, 4, '#94a3b8');
  px(ctx, dx + 2, dy + 38, 54, 4, '#475569');

  // Dual wide monitors
  drawOutlinedRect(ctx, dx + 18, dy + 7, 17, 13, '#0f172a');
  px(ctx, dx + 20, dy + 9, 13, 9, '#1e1b4b');
  drawOutlinedRect(ctx, dx + 37, dy + 7, 17, 13, '#0f172a');
  px(ctx, dx + 39, dy + 9, 13, 9, '#1e1b4b');

  // Mechanical keyboard + mouse
  px(ctx, dx + 24, dy + 23, 20, 5, '#e2e8f0');
  px(ctx, dx + 25, dy + 24, 18, 3, '#cbd5e1');
  px(ctx, dx + 47, dy + 24, 4, 5, '#e2e8f0');

  // Engineer chair
  drawOutlinedRect(ctx, dx - 12, dy + 16, 11, 13, '#4f46e5');
  px(ctx, dx - 10, dy + 18, 7, 5, '#818cf8');
}

function drawSandboxLab(ctx: CanvasRenderingContext2D): void {
  // Right-lower OpenSandbox server rack & QA console (cols 17..20, rows 9..11)
  const dx = 17 * FACTORY_TILE + 2;
  const dy = 9 * FACTORY_TILE + 2;
  drawOutlinedRect(ctx, dx, dy, 58, 40, '#334155');
  px(ctx, dx + 2, dy + 2, 54, 3, '#475569');

  // Server rack blades (right half)
  drawOutlinedRect(ctx, dx + 32, dy + 6, 22, 28, '#0f172a');
  for (let row = 0; row < 4; row++) {
    const sy = dy + 9 + row * 6;
    px(ctx, dx + 34, sy, 18, 4, '#1e293b');
    px(ctx, dx + 36, sy + 1, 8, 1, '#475569');
  }

  // QA verification terminal (left half)
  drawOutlinedRect(ctx, dx + 6, dy + 8, 22, 16, '#0f172a');
  px(ctx, dx + 8, dy + 10, 18, 12, '#111827');
  px(ctx, dx + 10, dy + 13, 10, 1, '#f472b6');
  px(ctx, dx + 10, dy + 16, 13, 1, '#34d399');
  px(ctx, dx + 10, dy + 19, 8, 1, '#94a3b8');

  // QA chair
  drawOutlinedRect(ctx, dx - 12, dy + 14, 11, 12, '#db2777');
  px(ctx, dx - 10, dy + 16, 7, 4, '#f472b6');
}

function drawForegroundUserDesk(ctx: CanvasRenderingContext2D): void {
  // Compact foreground user review counter at bottom-center (cols 9..12, row 12)
  const ux = 9 * FACTORY_TILE + 4;
  const uy = 12 * FACTORY_TILE - 2;
  drawOutlinedRect(ctx, ux, uy, 56, 14, '#7c5536');
  px(ctx, ux + 2, uy + 2, 52, 3, '#a47148');
  // Small user laptop icon
  drawOutlinedRect(ctx, ux + 21, uy + 3, 14, 8, '#334155');
  px(ctx, ux + 23, uy + 5, 10, 4, '#38bdf8');
}

function drawFloorTitleStrip(ctx: CanvasRenderingContext2D): void {
  const stripY = 13 * FACTORY_TILE + 4;
  px(ctx, 0, stripY - 2, FACTORY_NATIVE_W, FACTORY_NATIVE_H - stripY + 2, '#1f1712');
  px(ctx, 0, stripY - 2, FACTORY_NATIVE_W, 1, '#473324');

  const text = 'SOFTWARE FACTORY';
  const charW = 6;
  const totalW = text.length * charW - 1;
  const startX = Math.floor((FACTORY_NATIVE_W - totalW) / 2);
  const startY = stripY + 4;

  for (let i = 0; i < text.length; i++) {
    const glyph = PIXEL_FONT_5X7[text[i]] ?? PIXEL_FONT_5X7[' '];
    for (let r = 0; r < glyph.length; r++) {
      for (let c = 0; c < glyph[r].length; c++) {
        if (glyph[r][c] === '1') {
          px(ctx, startX + i * charW + c, startY + r, 1, 1, '#f3d8b0');
        }
      }
    }
  }
}

/**
 * Renders the static 352x240 Software Factory studio background once into an offscreen canvas.
 */
export function renderStaticFactoryBackground(ctx: CanvasRenderingContext2D): void {
  drawBackWall(ctx);
  drawWoodFloor(ctx);

  // Decorative studio plants
  drawPlant(ctx, 1 * FACTORY_TILE, 3 * FACTORY_TILE);
  drawPlant(ctx, 20 * FACTORY_TILE, 3 * FACTORY_TILE);
  drawPlant(ctx, 1 * FACTORY_TILE, 11 * FACTORY_TILE + 10);
  drawPlant(ctx, 20 * FACTORY_TILE, 11 * FACTORY_TILE + 10);

  // 5 Factory stations + foreground user desk
  drawProductDesk(ctx);
  drawReleaseDock(ctx);
  drawCodingCubicles(ctx);
  drawSandboxLab(ctx);
  drawForegroundUserDesk(ctx);
  drawFloorTitleStrip(ctx);
}

/**
 * Renders subtle live animations (monitor code lines, server LEDs, whiteboard pulse, release glow).
 */
export function renderAnimatedFactoryDetails(
  ctx: CanvasRenderingContext2D,
  tickMs: number,
  options: {
    readonly phase: FactoryPhase;
    readonly isRunning: boolean;
    readonly sandboxReady: boolean;
    readonly waitingForUser: boolean;
  },
): void {
  const pulse = Math.floor(tickMs / 400) % 2 === 0;
  const fastPulse = Math.floor(tickMs / 220) % 4;

  // Coding cubicle monitors live scrolling code lines
  const cdx = 17 * FACTORY_TILE + 2;
  const cdy = 4 * FACTORY_TILE + 6;
  const codeActive = options.isRunning && options.phase === 'coding';
  const lineColors = ['#818cf8', '#34d399', '#fbbf24', '#f472b6'];
  for (let i = 0; i < 3; i++) {
    const color = codeActive ? lineColors[(i + fastPulse) % lineColors.length] : '#4338ca';
    const w1 = codeActive ? 5 + ((i * 3 + fastPulse) % 6) : 7;
    const w2 = codeActive ? 4 + ((i * 2 + fastPulse + 1) % 7) : 6;
    px(ctx, cdx + 21, cdy + 10 + i * 2, w1, 1, color);
    px(ctx, cdx + 40, cdy + 10 + i * 2, w2, 1, color);
  }

  // OpenSandbox server rack LEDs (green when Tier 2 connected, amber when offline)
  const sdx = 17 * FACTORY_TILE + 2;
  const sdy = 9 * FACTORY_TILE + 2;
  const ledBaseColor = options.sandboxReady ? '#22c55e' : '#f59e0b';
  const ledDimColor = options.sandboxReady ? '#14532d' : '#78350f';
  for (let row = 0; row < 4; row++) {
    const sy = sdy + 9 + row * 6;
    const isLit = (row + fastPulse) % 2 === 0 || (options.phase === 'verification' && options.isRunning);
    px(ctx, sdx + 48, sy + 1, 2, 2, isLit ? ledBaseColor : ledDimColor);
  }

  // Architecture whiteboard active indicator dot
  if (options.isRunning && options.phase === 'architecture') {
    px(ctx, 14 * FACTORY_TILE + 6, 10, 3, 3, pulse ? '#14b8a6' : '#99f6e4');
  }

  // Release dock completion glow
  if (options.phase === 'completed') {
    const rdx = 1 * FACTORY_TILE + 2;
    const rdy = 9 * FACTORY_TILE + 4;
    px(ctx, rdx + 28, rdy + 10, 11, 9, pulse ? '#bbf7d0' : '#dcfce7');
    px(ctx, rdx + 31, rdy + 14, 2, 2, '#16a34a');
    px(ctx, rdx + 33, rdy + 15, 2, 2, '#16a34a');
    px(ctx, rdx + 35, rdy + 12, 2, 3, '#16a34a');
  }

  // Foreground user desk alert beacon when Plan Gate or QA stall awaits approval
  if (options.waitingForUser) {
    const ux = 9 * FACTORY_TILE + 4;
    const uy = 12 * FACTORY_TILE - 2;
    px(ctx, ux + 23, uy + 5, 10, 4, pulse ? '#fbbf24' : '#f59e0b');
  }
}

/**
 * Draws a 16x24 GBA-inspired Software Factory agent sprite centered on tile (tileX, tileY).
 */
export function drawFactoryAgentSprite(
  ctx: CanvasRenderingContext2D,
  role: FactoryRole,
  tileX: number,
  tileY: number,
  facing: FactoryPixelFacing,
  walkFrame: number,
  options: {
    readonly active: boolean;
    readonly selected: boolean;
    readonly working: boolean;
  },
): void {
  const appearance = FACTORY_AGENT_APPEARANCES[role];
  const cx = Math.round(tileX * FACTORY_TILE + FACTORY_TILE / 2);
  const footY = Math.round(tileY * FACTORY_TILE + FACTORY_TILE - 1);
  const bob = options.working ? (Math.floor(walkFrame) % 2 === 0 ? -1 : 0) : walkFrame > 0 ? -1 : 0;

  // Ground shadow
  ctx.fillStyle = 'rgba(22, 17, 20, 0.28)';
  ctx.beginPath();
  ctx.ellipse(cx, footY, 6, 2.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Active / Selected ring
  if (options.active || options.selected) {
    ctx.strokeStyle = options.active ? appearance.accentHex : '#f8fafc';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(cx, footY, 7.5, 3.5, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  const left = cx - 6;
  const top = footY - 19 + bob;
  const stride = Math.round(Math.sin(walkFrame * Math.PI) * 1.5);

  // Shoes & legs
  px(ctx, left + 3, top + 16 + Math.max(0, stride), 3, 3, appearance.shoeColor);
  px(ctx, left + 7, top + 16 + Math.max(0, -stride), 3, 3, appearance.shoeColor);
  px(ctx, left + 3, top + 13, 3, 4, appearance.pantsBase);
  px(ctx, left + 7, top + 13, 3, 4, appearance.pantsShadow);

  // Torso / shirt
  drawOutlinedRect(ctx, left + 2, top + 7, 9, 7, appearance.shirtBase);
  px(ctx, left + 3, top + 8, 7, 2, appearance.shirtHighlight);
  px(ctx, left + 3, top + 12, 7, 1, appearance.shirtShadow);
  px(ctx, left + 5, top + 8, 3, 2, appearance.collarColor);

  // Arms
  const armOffset = options.working ? (Math.floor(walkFrame) % 2 === 0 ? -1 : 1) : 0;
  px(ctx, left + 1, top + 8 + armOffset, 2, 5, appearance.shirtShadow);
  px(ctx, left + 10, top + 8 - armOffset, 2, 5, appearance.shirtShadow);
  px(ctx, left + 1, top + 12 + armOffset, 2, 2, appearance.skinBase);
  px(ctx, left + 10, top + 12 - armOffset, 2, 2, appearance.skinBase);

  // Head
  drawOutlinedRect(ctx, left + 2, top, 9, 8, appearance.skinBase);
  px(ctx, left + 3, top + 1, 7, 2, appearance.skinHighlight);
  px(ctx, left + 3, top + 6, 7, 1, appearance.skinShadow);

  // Hair cap
  px(ctx, left + 2, top - 1, 9, 3, appearance.hairBase);
  px(ctx, left + 3, top, 5, 1, appearance.hairHighlight);
  if (appearance.hairStyle === 'bob' || appearance.hairStyle === 'wavy') {
    px(ctx, left + 1, top + 1, 2, 5, appearance.hairShadow);
    px(ctx, left + 10, top + 1, 2, 5, appearance.hairShadow);
  } else if (appearance.hairStyle === 'parted') {
    px(ctx, left + 8, top, 2, 2, appearance.hairShadow);
  }

  // Eyes based on facing
  if (facing !== 'up') {
    const eyeShift = facing === 'left' ? -1 : facing === 'right' ? 1 : 0;
    px(ctx, left + 4 + eyeShift, top + 4, 1, 2, OUTLINE);
    px(ctx, left + 8 + eyeShift, top + 4, 1, 2, OUTLINE);
  }
}

/**
 * Draws a crisp floating speech bubble above an agent in native pixel coordinates.
 */
export function drawFactorySpeechBubble(
  ctx: CanvasRenderingContext2D,
  tileX: number,
  tileY: number,
  text: string,
  accentHex: string,
): void {
  const truncated = text.length > 26 ? `${text.slice(0, 25)}…` : text;
  ctx.save();
  ctx.font = 'bold 7px monospace';
  const metrics = ctx.measureText(truncated);
  const padX = 4;
  const bw = Math.min(132, Math.ceil(metrics.width) + padX * 2);
  const bh = 13;
  const rawX = Math.round(tileX * FACTORY_TILE + FACTORY_TILE / 2 - bw / 2);
  const bx = Math.max(4, Math.min(FACTORY_NATIVE_W - bw - 4, rawX));
  const by = Math.max(4, Math.round(tileY * FACTORY_TILE - 26));

  px(ctx, bx - 1, by - 1, bw + 2, bh + 2, OUTLINE);
  px(ctx, bx, by, bw, bh, '#fffdf8');
  px(ctx, bx, by, 2, bh, accentHex);

  // Tail triangle
  const tailX = Math.max(bx + 4, Math.min(bx + bw - 6, Math.round(tileX * FACTORY_TILE + 8)));
  px(ctx, tailX, by + bh, 3, 2, '#fffdf8');
  px(ctx, tailX + 1, by + bh + 2, 1, 1, OUTLINE);

  ctx.fillStyle = '#18181b';
  ctx.textBaseline = 'middle';
  ctx.fillText(truncated, bx + padX + 1, by + bh / 2 + 0.5, bw - padX * 2);
  ctx.restore();
}
