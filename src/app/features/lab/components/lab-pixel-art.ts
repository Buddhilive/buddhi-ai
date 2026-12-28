import type { LabAgentRole } from '../../../services/lab/lab.types';

export const GRID_COLS = 22;
export const GRID_ROWS = 15;
export const TILE = 16;
export const NATIVE_W = GRID_COLS * TILE; // 352
export const NATIVE_H = GRID_ROWS * TILE; // 240

export type PixelFacing = 'down' | 'up' | 'left' | 'right';

export interface PixelSpriteAppearance {
  readonly hairBase: string;
  readonly hairHighlight: string;
  readonly hairShadow: string;
  readonly hairStyle: 'short' | 'fluffy' | 'wavy' | 'parted' | 'bob';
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

export const AGENT_APPEARANCES: Record<LabAgentRole, PixelSpriteAppearance> = {
  professor: {
    hairBase: '#262b36',
    hairHighlight: '#475569',
    hairShadow: '#111318',
    hairStyle: 'short',
    skinBase: '#e8b382',
    skinShadow: '#c78a57',
    skinHighlight: '#f5cfa8',
    shirtBase: '#4f46e5',
    shirtHighlight: '#818cf8',
    shirtShadow: '#3730a3',
    collarColor: '#f8fafc',
    pantsBase: '#27272a',
    pantsShadow: '#18181b',
    shoeColor: '#3f2e21',
  },
  postdoc: {
    hairBase: '#1b1d26',
    hairHighlight: '#363b4e',
    hairShadow: '#0d0e14',
    hairStyle: 'fluffy',
    skinBase: '#c9884e',
    skinShadow: '#a36532',
    skinHighlight: '#dfa46d',
    shirtBase: '#14b8a6',
    shirtHighlight: '#5eead4',
    shirtShadow: '#0f766e',
    collarColor: '#e2e8f0',
    pantsBase: '#1e293b',
    pantsShadow: '#0f172a',
    shoeColor: '#292524',
  },
  phd_student: {
    hairBase: '#6b3a1e',
    hairHighlight: '#9a5a32',
    hairShadow: '#42200d',
    hairStyle: 'parted',
    skinBase: '#f1c7a4',
    skinShadow: '#d49d73',
    skinHighlight: '#fde0c8',
    shirtBase: '#f59e0b',
    shirtHighlight: '#fcd34d',
    shirtShadow: '#b45309',
    collarColor: '#f8fafc',
    pantsBase: '#334155',
    pantsShadow: '#1e293b',
    shoeColor: '#451a03',
  },
  engineer: {
    hairBase: '#783f1a',
    hairHighlight: '#b0642f',
    hairShadow: '#47220a',
    hairStyle: 'wavy',
    skinBase: '#f4ceb0',
    skinShadow: '#d9a47c',
    skinHighlight: '#ffe5d0',
    shirtBase: '#db2777',
    shirtHighlight: '#f472b6',
    shirtShadow: '#9d174d',
    collarColor: '#f8fafc',
    pantsBase: '#27272a',
    pantsShadow: '#18181b',
    shoeColor: '#1f2937',
  },
  reviewer: {
    hairBase: '#18181f',
    hairHighlight: '#333647',
    hairShadow: '#09090d',
    hairStyle: 'bob',
    skinBase: '#f2c8a2',
    skinShadow: '#d29c70',
    skinHighlight: '#ffe1c6',
    shirtBase: '#7c3aed',
    shirtHighlight: '#a78bfa',
    shirtShadow: '#5b21b6',
    collarColor: '#f8fafc',
    pantsBase: '#1f2430',
    pantsShadow: '#11131a',
    shoeColor: '#2e1b18',
  },
};

const OUTLINE = '#161114';

// Crisp 5x7 pixel bitmap glyphs for "AGENT LABORATORY" floor lettering
const PIXEL_FONT_5X7: Record<string, readonly string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function px(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function drawPixelText(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  y: number,
  color: string,
  shadowColor: string,
  scale = 1,
): void {
  const charW = 5 * scale;
  const gap = 2 * scale;
  const totalW = text.length * charW + Math.max(0, text.length - 1) * gap;
  let curX = Math.round(centerX - totalW / 2);

  for (const ch of text) {
    const glyph = PIXEL_FONT_5X7[ch] ?? PIXEL_FONT_5X7[' '];
    for (let r = 0; r < glyph.length; r++) {
      for (let c = 0; c < glyph[r].length; c++) {
        if (glyph[r][c] === '1') {
          px(ctx, curX + c * scale, y + r * scale + 1, scale, scale, shadowColor);
          px(ctx, curX + c * scale, y + r * scale, scale, scale, color);
        }
      }
    }
    curX += charW + gap;
  }
}

/**
 * Renders the static cozy GBA-style Agent Laboratory room background
 * (wooden planks, shoji back wall, paintings, door, ornate rug, furniture, plants, floor title).
 */
export function renderStaticLabBackground(ctx: CanvasRenderingContext2D): void {
  ctx.imageSmoothingEnabled = false;

  // 1. Warm oak wooden plank floor (rows 3..14)
  drawWoodPlankFloor(ctx);

  // 2. Ornate pixel-art woven center rug
  drawOrnateRug(ctx, 102, 118, 148, 76);

  // 3. Back shoji / wood-paneled wall (y = 6..46)
  drawBackShojiWall(ctx);

  // 4. Outer dark wood wall framing
  drawRoomBorderFrame(ctx);

  // 5. Back wall decor: paintings, wooden door, planning board, lamp, fireplace base, pet bed
  drawCozyLabPainting(ctx, 18, 12, 46, 26);
  drawWoodenDoor(ctx, 88, 10, 32, 36);
  drawGreatWavePainting(ctx, 134, 12, 44, 24);
  drawWallPlanningBoard(ctx, 190, 11, 56, 26);
  drawStarryNightPainting(ctx, 276, 8, 44, 26);

  drawFloorLamp(ctx, 11, 29);
  drawPetBedBase(ctx, 232, 44);
  drawFireplaceBody(ctx, 274, 30);

  // 6. Cozy red sofa on the right side
  drawRedSofa(ctx, 268, 76);

  // 7. Four detailed 3/4 oblique workstations + swivel chairs
  // Left-Upper: Library workstation (green chair)
  drawSwivelChair(ctx, 48, 94, 'green', 'left');
  drawObliqueSideDesk(ctx, 8, 84, 38, 44, 'terminal');

  // Left-Lower: Review / Critique workstation (green chair)
  drawSwivelChair(ctx, 48, 156, 'green', 'left');
  drawObliqueSideDesk(ctx, 8, 146, 38, 44, 'arxiv');

  // Right-Mid: Compute workstation 1 (purple chair)
  drawSwivelChair(ctx, 286, 118, 'purple', 'right');
  drawObliqueSideDesk(ctx, 306, 108, 38, 44, 'code');

  // Right-Lower: Pyodide / ML workstation 2 (purple chair)
  drawSwivelChair(ctx, 286, 166, 'purple', 'right');
  drawObliqueSideDesk(ctx, 306, 156, 38, 44, 'ml');

  // 8. Corner potted plants
  drawMonsteraPlant(ctx, 10, 200);
  drawSucculentPlant(ctx, 320, 200);

  // 9. Floor title: "AGENT LABORATORY"
  drawPixelText(ctx, 'AGENT LABORATORY', NATIVE_W / 2, 220, '#231811', '#d9ba93', 2);
}

/**
 * Renders animated room props that update each frame (fire flicker, sleeping pet breathing,
 * computer monitor scanlines & Pyodide status color, warm lamp/hearth glow).
 */
export function renderAnimatedRoomDetails(
  ctx: CanvasRenderingContext2D,
  now: number,
  pyodideScreenColor: string,
): void {
  // Fireplace animated flames & hearth glow
  const flicker = Math.floor(now / 140) % 3;
  const fx = 294;
  const fy = 52;
  px(ctx, fx - 6, fy - 2, 20, 12, '#1a110e');
  // Logs
  px(ctx, fx - 3, fy + 7, 14, 3, '#4a2511');
  px(ctx, fx - 1, fy + 6, 10, 2, '#6b361a');
  // Outer red flame
  const h1 = flicker === 0 ? 8 : flicker === 1 ? 9 : 7;
  px(ctx, fx - 2, fy + 7 - h1, 12, h1, '#dc2626');
  px(ctx, fx, fy + 5 - h1, 8, 3, '#ea580c');
  // Mid orange flame
  const ox = flicker === 1 ? 1 : 0;
  px(ctx, fx + ox, fy + 7 - (h1 - 2), 8, h1 - 2, '#f97316');
  // Inner yellow core
  px(ctx, fx + 2 + ox, fy + 4, 4, 4, '#fde047');
  if (flicker !== 2) {
    px(ctx, fx + 3, fy + 1, 2, 2, '#fef08a');
  }
  // Soft warm hearth glow on floor planks
  ctx.fillStyle = flicker === 1 ? 'rgba(251, 146, 60, 0.14)' : 'rgba(251, 146, 60, 0.09)';
  ctx.fillRect(280, 66, 36, 10);

  // Sleeping pixel lab dog/cat breathing in bed (x=232, y=44)
  const breath = Math.floor(now / 650) % 2;
  drawSleepingPet(ctx, 237, 48 + breath);

  // Animated monitor screens
  const pulse = Math.floor(now / 380) % 4;
  // Left-upper (Library terminal) subtle scanline
  px(ctx, 18, 95 + pulse * 4, 14, 1, '#38bdf8');
  // Right-mid (Compute code) subtle blinking cursor
  px(ctx, 316 + (pulse % 2) * 3, 120 + pulse * 3, 6, 1, '#4ade80');
  // Right-lower (Pyodide / ML status) live status screen accent
  px(ctx, 315, 168, 16, 18, '#f8fafc');
  px(ctx, 317, 170, 12, 6, pyodideScreenColor);
  px(ctx, 319, 172, 2, 2, '#1e293b');
  px(ctx, 325, 172, 2, 2, '#1e293b');
  // Mini bar chart / metrics indicator on Pyodide screen
  px(ctx, 317, 178, 3, 6, '#3b82f6');
  px(ctx, 321, 180, 3, 4, '#10b981');
  px(ctx, 325, 177 + (pulse % 2), 3, 7 - (pulse % 2), pyodideScreenColor);
}

/**
 * Renders a detailed 18x26 GBA Pokémon-style 3/4 oblique pixel-art scientist sprite.
 * (stX, stY) are in tile coordinates (float). Sprite feet anchor at bottom of tile.
 */
export function drawGbaScientistSprite(
  ctx: CanvasRenderingContext2D,
  role: LabAgentRole,
  accentHex: string,
  tileX: number,
  tileY: number,
  facing: PixelFacing,
  walkFrame: number,
  isMoving: boolean,
  isSelectedOrActive: boolean,
  isActive: boolean,
  now: number,
): void {
  const app = AGENT_APPEARANCES[role];
  const step = isMoving ? Math.floor(walkFrame) % 4 : 0;
  const stride = step === 1 ? -1 : step === 3 ? 1 : 0;
  const walkBob = isMoving && step % 2 === 1 ? -1 : 0;
  const idleBob = !isMoving && Math.sin(now * 0.0035 + role.length * 1.7) > 0.65 ? -1 : 0;
  const bob = isMoving ? walkBob : idleBob;

  // Anchor sprite horizontally centered on tile, feet resting on lower half of tile
  const sx = Math.round(tileX * TILE) - 1; // 18px wide centered on 16px tile
  const sy = Math.round(tileY * TILE) - 10; // 26px tall rising above tile

  // 1. Soft pixel ground shadow
  ctx.fillStyle = 'rgba(22, 14, 10, 0.34)';
  ctx.fillRect(sx + 3, sy + 23, 12, 3);
  ctx.fillRect(sx + 5, sy + 22, 8, 5);

  // 2. Crisp GBA floor selection/active ring
  if (isSelectedOrActive) {
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 1;
    ctx.strokeRect(sx + 1.5, sy + 20.5, 15, 6);
    if (isActive) {
      // Tiny animated pointer triangle above head
      const arrowY = sy - 5 + (Math.floor(now / 260) % 2);
      px(ctx, sx + 6, arrowY, 6, 1, OUTLINE);
      px(ctx, sx + 7, arrowY + 1, 4, 1, accentHex);
      px(ctx, sx + 8, arrowY + 2, 2, 1, accentHex);
    }
  }

  // 3. Legs & Shoes (with 1px dark outline and walk stride)
  const leftLegOff = stride === -1 ? -1 : 0;
  const rightLegOff = stride === 1 ? -1 : 0;

  if (facing === 'left' || facing === 'right') {
    // Side profile legs
    const frontOff = stride;
    const backOff = -stride;
    // Back leg
    px(ctx, sx + 6 + backOff, sy + 19, 5, 6, OUTLINE);
    px(ctx, sx + 7 + backOff, sy + 19, 3, 4, app.pantsShadow);
    px(ctx, sx + 7 + backOff, sy + 23, 3, 1, app.shoeColor);
    // Front leg
    px(ctx, sx + 7 + frontOff, sy + 19, 5, 6, OUTLINE);
    px(ctx, sx + 8 + frontOff, sy + 19, 3, 4, app.pantsBase);
    px(ctx, sx + 8 + frontOff, sy + 23, 3, 1, app.shoeColor);
  } else {
    // Front/back legs
    // Left leg
    px(ctx, sx + 4, sy + 19 + leftLegOff, 5, 6, OUTLINE);
    px(ctx, sx + 5, sy + 19 + leftLegOff, 3, 3, app.pantsBase);
    px(ctx, sx + 5, sy + 22 + leftLegOff, 3, 2, app.shoeColor);
    // Right leg
    px(ctx, sx + 9, sy + 19 + rightLegOff, 5, 6, OUTLINE);
    px(ctx, sx + 10, sy + 19 + rightLegOff, 3, 3, app.pantsBase);
    px(ctx, sx + 10, sy + 22 + rightLegOff, 3, 2, app.shoeColor);
    // Center trouser seam
    px(ctx, sx + 8, sy + 19, 2, 2, app.pantsShadow);
  }

  // 4. Torso & Arms (sweater/lab tunic with shading & collar)
  const ty = sy + 12 + bob;
  if (facing === 'left' || facing === 'right') {
    const dir = facing === 'right' ? 1 : -1;
    // Torso outline
    px(ctx, sx + 4, ty, 10, 8, OUTLINE);
    px(ctx, sx + 5, ty + 1, 8, 6, app.shirtBase);
    px(ctx, sx + 5, ty + 1, 8, 2, app.shirtHighlight);
    px(ctx, sx + (dir > 0 ? 5 : 10), ty + 2, 3, 5, app.shirtShadow);
    // Swinging side arm
    const armShift = stride * -dir;
    px(ctx, sx + 7 + armShift, ty + 2, 4, 6, OUTLINE);
    px(ctx, sx + 8 + armShift, ty + 3, 2, 3, app.shirtHighlight);
    px(ctx, sx + 8 + armShift, ty + 6, 2, 1, app.skinBase);
  } else {
    // Left arm
    const leftArmY = ty + 1 + (stride === 1 ? -1 : 0);
    px(ctx, sx + 2, leftArmY, 3, 7, OUTLINE);
    px(ctx, sx + 3, leftArmY + 1, 2, 4, app.shirtBase);
    px(ctx, sx + 3, leftArmY + 5, 2, 1, app.skinBase);

    // Right arm
    const rightArmY = ty + 1 + (stride === -1 ? -1 : 0);
    px(ctx, sx + 13, rightArmY, 3, 7, OUTLINE);
    px(ctx, sx + 13, rightArmY + 1, 2, 4, app.shirtBase);
    px(ctx, sx + 13, rightArmY + 5, 2, 1, app.skinBase);

    // Main torso
    px(ctx, sx + 4, ty, 10, 8, OUTLINE);
    px(ctx, sx + 5, ty + 1, 8, 6, app.shirtBase);
    px(ctx, sx + 5, ty + 1, 8, 2, app.shirtHighlight);
    px(ctx, sx + 5, ty + 6, 8, 1, app.shirtShadow);

    // Crisp collar / V-neck when facing down
    if (facing === 'down') {
      px(ctx, sx + 7, ty + 1, 4, 1, app.collarColor);
      px(ctx, sx + 8, ty + 2, 2, 1, app.collarColor);
    }
  }

  // 5. Head & Expressive GBA Face + Detailed Hair
  const hy = sy + 1 + bob;
  drawGbaHeadAndHair(ctx, sx, hy, facing, app);
}

function drawGbaHeadAndHair(
  ctx: CanvasRenderingContext2D,
  sx: number,
  hy: number,
  facing: PixelFacing,
  app: PixelSpriteAppearance,
): void {
  // Base head outline (14x12 rounded pixel head)
  px(ctx, sx + 3, hy + 1, 12, 10, OUTLINE);
  px(ctx, sx + 4, hy, 10, 12, OUTLINE);

  // Face skin fill
  px(ctx, sx + 4, hy + 2, 10, 9, app.skinBase);
  px(ctx, sx + 5, hy + 10, 8, 1, app.skinShadow);

  // Ears
  if (facing === 'down' || facing === 'up') {
    px(ctx, sx + 2, hy + 6, 2, 3, OUTLINE);
    px(ctx, sx + 3, hy + 7, 1, 2, app.skinShadow);
    px(ctx, sx + 14, hy + 6, 2, 3, OUTLINE);
    px(ctx, sx + 14, hy + 7, 1, 2, app.skinShadow);
  }

  // Hair rendering by facing & style
  if (facing === 'up') {
    // Back of head fully covered in shaded hair
    px(ctx, sx + 3, hy + 1, 12, 9, app.hairBase);
    px(ctx, sx + 4, hy + 1, 10, 3, app.hairHighlight);
    px(ctx, sx + 4, hy + 8, 10, 2, app.hairShadow);
    drawExtraHairVolume(ctx, sx, hy, app, true);
    return;
  }

  if (facing === 'down') {
    // Top hair crown & bangs
    px(ctx, sx + 4, hy + 1, 10, 4, app.hairBase);
    px(ctx, sx + 5, hy + 1, 8, 2, app.hairHighlight);
    px(ctx, sx + 4, hy + 4, 2, 2, app.hairShadow);
    px(ctx, sx + 12, hy + 4, 2, 2, app.hairShadow);
    // Forehead shadow under bangs
    px(ctx, sx + 5, hy + 5, 8, 1, app.skinShadow);

    // Extra side/long hair volume for fluffy, wavy, bob styles
    drawExtraHairVolume(ctx, sx, hy, app, false);

    // Expressive GBA Pokémon eyes (2x3 with white catchlight)
    // Left eye
    px(ctx, sx + 5, hy + 6, 2, 3, '#141013');
    px(ctx, sx + 5, hy + 6, 1, 1, '#ffffff');
    // Right eye
    px(ctx, sx + 11, hy + 6, 2, 3, '#141013');
    px(ctx, sx + 11, hy + 6, 1, 1, '#ffffff');
    // Subtle cheek/nose highlights
    px(ctx, sx + 8, hy + 8, 2, 1, app.skinShadow);
    px(ctx, sx + 5, hy + 9, 1, 1, app.skinHighlight);
    px(ctx, sx + 12, hy + 9, 1, 1, app.skinHighlight);
    return;
  }

  // Left or Right side profile
  const isRight = facing === 'right';
  // Hair covers crown and back of head
  px(ctx, sx + 4, hy + 1, 10, 4, app.hairBase);
  px(ctx, sx + 5, hy + 1, 8, 2, app.hairHighlight);
  if (isRight) {
    px(ctx, sx + 3, hy + 2, 5, 8, app.hairBase);
    px(ctx, sx + 3, hy + 8, 4, 2, app.hairShadow);
    // Single profile eye facing right
    px(ctx, sx + 10, hy + 6, 2, 3, '#141013');
    px(ctx, sx + 11, hy + 6, 1, 1, '#ffffff');
  } else {
    px(ctx, sx + 10, hy + 2, 5, 8, app.hairBase);
    px(ctx, sx + 11, hy + 8, 4, 2, app.hairShadow);
    // Single profile eye facing left
    px(ctx, sx + 6, hy + 6, 2, 3, '#141013');
    px(ctx, sx + 6, hy + 6, 1, 1, '#ffffff');
  }
}

function drawExtraHairVolume(
  ctx: CanvasRenderingContext2D,
  sx: number,
  hy: number,
  app: PixelSpriteAppearance,
  isBack: boolean,
): void {
  if (app.hairStyle === 'fluffy') {
    // Wide fluffy dark curls framing the face (like middle-left in reference)
    px(ctx, sx + 1, hy + 3, 3, 8, OUTLINE);
    px(ctx, sx + 14, hy + 3, 3, 8, OUTLINE);
    px(ctx, sx + 2, hy + 4, 2, 6, app.hairBase);
    px(ctx, sx + 14, hy + 4, 2, 6, app.hairBase);
    px(ctx, sx + 2, hy + 4, 1, 3, app.hairHighlight);
    px(ctx, sx + 15, hy + 4, 1, 3, app.hairHighlight);
    if (isBack) {
      px(ctx, sx + 3, hy + 9, 12, 3, app.hairShadow);
    }
  } else if (app.hairStyle === 'wavy') {
    // Shoulder-length wavy brown hair (like middle-right in reference)
    px(ctx, sx + 1, hy + 4, 3, 7, OUTLINE);
    px(ctx, sx + 14, hy + 4, 3, 7, OUTLINE);
    px(ctx, sx + 2, hy + 5, 2, 5, app.hairBase);
    px(ctx, sx + 14, hy + 5, 2, 5, app.hairBase);
    px(ctx, sx + 2, hy + 6, 2, 1, app.hairHighlight);
    px(ctx, sx + 14, hy + 6, 2, 1, app.hairHighlight);
    if (isBack) {
      px(ctx, sx + 3, hy + 9, 12, 3, app.hairBase);
    }
  } else if (app.hairStyle === 'bob') {
    // Sleek bob framing cheeks (like bottom-right in reference)
    px(ctx, sx + 2, hy + 4, 2, 7, OUTLINE);
    px(ctx, sx + 14, hy + 4, 2, 7, OUTLINE);
    px(ctx, sx + 3, hy + 5, 1, 5, app.hairBase);
    px(ctx, sx + 14, hy + 5, 1, 5, app.hairBase);
  } else if (app.hairStyle === 'parted' && !isBack) {
    // Parted tuft highlight in front
    px(ctx, sx + 8, hy + 2, 2, 3, app.hairHighlight);
    px(ctx, sx + 9, hy + 4, 1, 2, app.hairShadow);
  }
}

// ---------------------------------------------------------------------------
// Room Architectural & Prop Pixel-Art Helpers
// ---------------------------------------------------------------------------

function drawWoodPlankFloor(ctx: CanvasRenderingContext2D): void {
  const plankH = 8;
  const tones = ['#c8a37b', '#be9870', '#cfa981', '#b89169'];

  for (let y = 46; y < NATIVE_H - 5; y += plankH) {
    const rowIdx = Math.floor((y - 46) / plankH);
    // Horizontal plank base
    px(ctx, 6, y, NATIVE_W - 12, plankH, tones[rowIdx % tones.length]);
    // Top subtle highlight
    px(ctx, 6, y, NATIVE_W - 12, 1, '#d8b791');
    // Bottom plank seam
    px(ctx, 6, y + plankH - 1, NATIVE_W - 12, 1, '#946d49');

    // Staggered vertical plank joints & subtle wood grain
    const offset = (rowIdx % 3) * 26 + 14;
    for (let x = 6 + offset; x < NATIVE_W - 10; x += 64) {
      px(ctx, x, y, 1, plankH, '#8c6541');
      px(ctx, x + 1, y + 1, 1, plankH - 2, '#d8b791');
      // Subtle grain streaks
      if (x + 18 < NATIVE_W - 12) {
        px(ctx, x + 12, y + 3, 10, 1, '#ab845c');
      }
      if (x + 42 < NATIVE_W - 12) {
        px(ctx, x + 34, y + 5, 14, 1, '#d4b28b');
      }
    }
  }
}

function drawBackShojiWall(ctx: CanvasRenderingContext2D): void {
  // Base warm cream shoji/plaster background
  px(ctx, 6, 6, NATIVE_W - 12, 38, '#e8dfd1');
  // Subtle top wall shadow under ceiling trim
  px(ctx, 6, 6, NATIVE_W - 12, 3, '#cfc3b0');

  // Vertical mahogany shoji lattice slats every 10px
  for (let x = 6; x < NATIVE_W - 6; x += 10) {
    px(ctx, x, 6, 2, 36, '#4d2b18');
    px(ctx, x + 2, 6, 1, 36, '#d6cab8');
  }
  // Horizontal lattice crossbars
  px(ctx, 6, 15, NATIVE_W - 12, 2, '#4d2b18');
  px(ctx, 6, 26, NATIVE_W - 12, 2, '#4d2b18');
  px(ctx, 6, 36, NATIVE_W - 12, 2, '#4d2b18');

  // Dark wood wainscoting baseboard & floor drop shadow
  px(ctx, 6, 38, NATIVE_W - 12, 6, '#59331c');
  px(ctx, 6, 38, NATIVE_W - 12, 1, '#754629');
  px(ctx, 6, 44, NATIVE_W - 12, 2, '#2d170b');
  px(ctx, 6, 46, NATIVE_W - 12, 3, 'rgba(34, 19, 10, 0.25)');
}

function drawRoomBorderFrame(ctx: CanvasRenderingContext2D): void {
  // Dark mahogany room perimeter (classic GBA indoor border)
  px(ctx, 0, 0, NATIVE_W, 6, '#4a2816');
  px(ctx, 0, 0, NATIVE_W, 2, '#2b150a');
  px(ctx, 0, 5, NATIVE_W, 1, '#704126');

  px(ctx, 0, 0, 6, NATIVE_H, '#4a2816');
  px(ctx, 0, 0, 2, NATIVE_H, '#2b150a');
  px(ctx, 5, 6, 1, NATIVE_H - 11, '#704126');

  px(ctx, NATIVE_W - 6, 0, 6, NATIVE_H, '#4a2816');
  px(ctx, NATIVE_W - 2, 0, 2, NATIVE_H, '#2b150a');
  px(ctx, NATIVE_W - 6, 6, 1, NATIVE_H - 11, '#704126');

  px(ctx, 0, NATIVE_H - 5, NATIVE_W, 5, '#4a2816');
  px(ctx, 0, NATIVE_H - 2, NATIVE_W, 2, '#2b150a');
}

function drawOrnateRug(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  // Outer warm taupe frame
  px(ctx, x, y, w, h, '#a89178');
  px(ctx, x + 2, y + 2, w - 4, h - 4, '#c7b299');
  // Dark geometric border band
  px(ctx, x + 5, y + 5, w - 10, h - 10, '#6e5245');
  px(ctx, x + 9, y + 9, w - 18, h - 18, '#b59a82');

  // Repeating border pixel diamonds
  for (let bx = x + 7; bx < x + w - 9; bx += 6) {
    px(ctx, bx, y + 6, 2, 2, '#e6d5c1');
    px(ctx, bx, y + h - 8, 2, 2, '#e6d5c1');
  }
  for (let by = y + 11; by < y + h - 11; by += 6) {
    px(ctx, x + 6, by, 2, 2, '#e6d5c1');
    px(ctx, x + w - 8, by, 2, 2, '#e6d5c1');
  }

  // Inner dusty-rose & slate field
  px(ctx, x + 13, y + 13, w - 26, h - 26, '#876455');
  px(ctx, x + 16, y + 16, w - 32, h - 32, '#9e7c6a');

  // Corner floral accents
  const corners = [
    [x + 18, y + 18],
    [x + w - 26, y + 18],
    [x + 18, y + h - 26],
    [x + w - 26, y + h - 26],
  ];
  for (const [cx, cy] of corners) {
    px(ctx, cx, cy, 8, 8, '#6e4e42');
    px(ctx, cx + 2, cy + 2, 4, 4, '#dfd0bd');
    px(ctx, cx + 3, cy + 3, 2, 2, '#a3483b');
  }

  // Center Persian medallion
  const mx = Math.round(x + w / 2);
  const my = Math.round(y + h / 2);
  px(ctx, mx - 24, my - 12, 48, 24, '#6e4c40');
  px(ctx, mx - 20, my - 10, 40, 20, '#dfd0bd');
  px(ctx, mx - 14, my - 8, 28, 16, '#9c4b3f');
  px(ctx, mx - 8, my - 5, 16, 10, '#e8dcc8');
  px(ctx, mx - 4, my - 3, 8, 6, '#58443d');
  px(ctx, mx - 2, my - 1, 4, 2, '#d4a359');
}

function drawWoodenDoor(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  px(ctx, x - 2, y - 1, w + 4, h + 1, '#331a0d');
  px(ctx, x, y, w, h, '#6b3e22');
  // Recessed panels
  px(ctx, x + 4, y + 4, w - 8, 12, '#542f18');
  px(ctx, x + 5, y + 5, w - 10, 10, '#784729');
  px(ctx, x + 4, y + 19, w - 8, 13, '#542f18');
  px(ctx, x + 5, y + 20, w - 10, 11, '#784729');
  // Brass doorknob
  px(ctx, x + 5, y + 18, 3, 3, '#eab308');
  px(ctx, x + 5, y + 18, 1, 1, '#fef08a');
}

function drawCozyLabPainting(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  px(ctx, x, y, w, h, '#3d2212');
  px(ctx, x + 2, y + 2, w - 4, h - 4, '#f5efe6');
  px(ctx, x + 3, y + 3, w - 6, h - 6, '#5c2c24');
  // Warm interior figures silhouette
  px(ctx, x + 6, y + 14, 34, 8, '#3d1d17');
  px(ctx, x + 10, y + 9, 5, 9, '#c27848');
  px(ctx, x + 18, y + 7, 6, 11, '#d97706');
  px(ctx, x + 26, y + 8, 6, 10, '#94a3b8');
  px(ctx, x + 34, y + 10, 5, 8, '#b45309');
  // Tiny red hat / lamp accent
  px(ctx, x + 19, y + 5, 4, 2, '#ef4444');
}

function drawGreatWavePainting(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  px(ctx, x, y, w, h, '#5c3820');
  px(ctx, x + 2, y + 2, w - 4, h - 4, '#f5ebd6');
  // Sky
  px(ctx, x + 3, y + 3, w - 6, h - 6, '#eddcc0');
  // Wave body
  px(ctx, x + 3, y + 13, w - 6, 8, '#1e40af');
  px(ctx, x + 6, y + 9, 20, 6, '#2563eb');
  px(ctx, x + 10, y + 6, 12, 4, '#3b82f6');
  // White foam crests
  px(ctx, x + 14, y + 5, 10, 2, '#f8fafc');
  px(ctx, x + 22, y + 7, 5, 3, '#f8fafc');
  px(ctx, x + 8, y + 12, 16, 2, '#93c5fd');
  // Distant Mt Fuji
  px(ctx, x + 30, y + 12, 6, 3, '#1e3a8a');
  px(ctx, x + 32, y + 11, 2, 1, '#f8fafc');
}

function drawWallPlanningBoard(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  // Warm wood frame whiteboard for the PLANNING station
  px(ctx, x, y, w, h, '#4d2b18');
  px(ctx, x + 2, y + 2, w - 4, h - 4, '#f8fafc');
  px(ctx, x + 2, y + 2, w - 4, 1, '#cbd5e1');
  // Colorful research diagram / flowchart notes
  px(ctx, x + 5, y + 5, 12, 3, '#14b8a6');
  px(ctx, x + 5, y + 10, 18, 2, '#6366f1');
  px(ctx, x + 5, y + 14, 14, 2, '#94a3b8');
  // Sticky notes
  px(ctx, x + 28, y + 5, 8, 7, '#fde047');
  px(ctx, x + 39, y + 5, 10, 7, '#fca5a5');
  px(ctx, x + 30, y + 14, 16, 5, '#bfdbfe');
  // Marker tray
  px(ctx, x + 8, y + h - 2, w - 16, 2, '#94a3b8');
}

function drawStarryNightPainting(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  px(ctx, x, y, w, h, '#3d2212');
  px(ctx, x + 2, y + 2, w - 4, h - 4, '#1e3a8a');
  // Swirls
  px(ctx, x + 6, y + 7, 16, 3, '#3b82f6');
  px(ctx, x + 12, y + 11, 18, 3, '#60a5fa');
  px(ctx, x + 5, y + 16, w - 10, 6, '#172554');
  // Moon & stars
  px(ctx, x + 32, y + 5, 6, 6, '#fde047');
  px(ctx, x + 34, y + 6, 3, 4, '#facc15');
  px(ctx, x + 9, y + 5, 2, 2, '#fef08a');
  px(ctx, x + 22, y + 6, 2, 2, '#fef08a');
  // Dark cypress tree left
  px(ctx, x + 6, y + 7, 4, 15, '#0f172a');
}

function drawFloorLamp(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  // Base shadow
  ctx.fillStyle = 'rgba(20, 12, 8, 0.28)';
  ctx.fillRect(x + 2, y + 32, 16, 4);
  // Wooden base
  px(ctx, x + 4, y + 29, 12, 4, '#7c3f1c');
  px(ctx, x + 3, y + 31, 14, 2, '#542810');
  // Pole
  px(ctx, x + 9, y + 14, 2, 16, '#8c4b23');
  // Pleated beige shade
  px(ctx, x + 3, y, 14, 14, OUTLINE);
  px(ctx, x + 4, y + 1, 12, 12, '#dfc39d');
  px(ctx, x + 5, y + 1, 10, 3, '#f2dec2');
  px(ctx, x + 4, y + 11, 12, 2, '#b89468');
}

function drawPetBedBase(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  // Shadow
  ctx.fillStyle = 'rgba(20, 12, 8, 0.25)';
  ctx.fillRect(x + 1, y + 19, 30, 3);
  // Soft beige cushion rim
  px(ctx, x, y, 30, 20, '#8c7560');
  px(ctx, x + 2, y + 2, 26, 16, '#d6c4b0');
  px(ctx, x + 5, y + 5, 20, 10, '#bfa993');
}

function drawSleepingPet(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  // Cute curled-up slate-blue pixel dog/cat (like the reference image!)
  px(ctx, x + 2, y + 2, 16, 10, '#334e68');
  px(ctx, x + 3, y + 3, 14, 8, '#486581');
  px(ctx, x + 4, y + 4, 10, 4, '#627d98');
  // Head & ears on left
  px(ctx, x + 1, y + 1, 7, 7, '#486581');
  px(ctx, x + 1, y - 1, 2, 3, '#334e68');
  px(ctx, x + 5, y - 1, 2, 3, '#334e68');
  // Closed sleeping eyes & nose
  px(ctx, x + 2, y + 4, 2, 1, '#102a43');
  px(ctx, x + 5, y + 4, 1, 1, '#102a43');
  px(ctx, x + 3, y + 6, 2, 1, '#102a43');
  // Curled tail
  px(ctx, x + 16, y + 5, 3, 4, '#334e68');
}

function drawFireplaceBody(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  // Shadow
  ctx.fillStyle = 'rgba(20, 12, 8, 0.32)';
  ctx.fillRect(x + 2, y + 36, 56, 4);
  // Mantle & chimney surround
  px(ctx, x, y, 58, 36, OUTLINE);
  px(ctx, x + 1, y + 1, 56, 7, '#6b3e22');
  px(ctx, x + 1, y + 1, 56, 2, '#8c5531');
  px(ctx, x + 3, y + 8, 52, 27, '#542f18');
  px(ctx, x + 5, y + 10, 48, 25, '#693c20');
  // Hearth brick arch
  px(ctx, x + 12, y + 18, 34, 17, '#381e10');

  // Two cute potted pink flowers on top of the fireplace mantle
  drawMantleFlower(ctx, x + 4, y - 12);
  drawMantleFlower(ctx, x + 42, y - 12);
}

function drawMantleFlower(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  // Small terracotta pot
  px(ctx, x + 3, y + 9, 8, 6, '#7c2d12');
  px(ctx, x + 2, y + 8, 10, 2, '#9a3412');
  // Green leaves
  px(ctx, x + 1, y + 5, 12, 4, '#15803d');
  px(ctx, x + 3, y + 3, 8, 3, '#22c55e');
  // Pink blooms
  px(ctx, x + 2, y + 1, 4, 4, '#ec4899');
  px(ctx, x + 3, y + 2, 2, 2, '#f9a8d4');
  px(ctx, x + 7, y, 4, 4, '#db2777');
  px(ctx, x + 8, y + 1, 2, 2, '#fbcfe8');
}

function drawRedSofa(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  // Floor shadow
  ctx.fillStyle = 'rgba(20, 12, 8, 0.32)';
  ctx.fillRect(x + 2, y + 27, 68, 4);
  // Wooden feet
  px(ctx, x + 4, y + 26, 4, 3, '#4a2511');
  px(ctx, x + 62, y + 26, 4, 3, '#4a2511');
  // Sofa outline & backrest
  px(ctx, x, y, 70, 27, OUTLINE);
  px(ctx, x + 1, y + 1, 68, 9, '#991b1b');
  px(ctx, x + 2, y + 2, 66, 3, '#b91c1c');
  // Left & right armrests
  px(ctx, x + 1, y + 1, 8, 24, '#7f1d1d');
  px(ctx, x + 2, y + 2, 6, 4, '#b91c1c');
  px(ctx, x + 61, y + 1, 8, 24, '#7f1d1d');
  px(ctx, x + 62, y + 2, 6, 4, '#b91c1c');
  // Seat cushions (two plush cushions)
  px(ctx, x + 10, y + 10, 24, 11, '#b91c1c');
  px(ctx, x + 11, y + 11, 22, 3, '#dc2626');
  px(ctx, x + 36, y + 10, 24, 11, '#b91c1c');
  px(ctx, x + 37, y + 11, 22, 3, '#dc2626');
  // Front skirt
  px(ctx, x + 9, y + 22, 52, 4, '#7f1d1d');
}

function drawSwivelChair(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: 'green' | 'purple',
  facing: 'left' | 'right',
): void {
  const base = color === 'green' ? '#166534' : '#6b21a8';
  const hi = color === 'green' ? '#22c55e' : '#9333ea';
  const dark = color === 'green' ? '#14532d' : '#4c1d95';

  // Caster base shadow & wheels
  ctx.fillStyle = 'rgba(20, 12, 8, 0.28)';
  ctx.fillRect(x + 2, y + 22, 16, 4);
  px(ctx, x + 3, y + 21, 14, 3, '#475569');
  px(ctx, x + 5, y + 20, 10, 2, '#94a3b8');

  // Seat cushion
  px(ctx, x + 1, y + 8, 18, 13, OUTLINE);
  px(ctx, x + 2, y + 9, 16, 11, base);
  px(ctx, x + 3, y + 10, 14, 3, hi);

  // Backrest on the outer side
  if (facing === 'left') {
    px(ctx, x + 13, y + 3, 7, 17, OUTLINE);
    px(ctx, x + 14, y + 4, 5, 15, dark);
    px(ctx, x + 15, y + 5, 3, 12, base);
  } else {
    px(ctx, x, y + 3, 7, 17, OUTLINE);
    px(ctx, x + 1, y + 4, 5, 15, dark);
    px(ctx, x + 2, y + 5, 3, 12, base);
  }
}

function drawObliqueSideDesk(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  screenKind: 'terminal' | 'arxiv' | 'code' | 'ml',
): void {
  // Drop shadow
  ctx.fillStyle = 'rgba(20, 12, 8, 0.35)';
  ctx.fillRect(x + 2, y + h, w, 4);

  // Desk outer outline
  px(ctx, x, y, w, h, OUTLINE);
  // Front vertical wood face (3/4 oblique depth)
  px(ctx, x + 1, y + h - 8, w - 2, 7, '#422312');
  // Leg posts
  px(ctx, x + 3, y + h - 4, 5, 4, '#2b150a');
  px(ctx, x + w - 8, y + h - 4, 5, 4, '#2b150a');
  // Tabletop surface (rich walnut wood)
  px(ctx, x + 1, y + 1, w - 2, h - 9, '#63381f');
  px(ctx, x + 2, y + 2, w - 4, 2, '#7d4b2c');
  // Subtle wood grain on desktop
  px(ctx, x + 4, y + 10, w - 8, 1, '#542e18');
  px(ctx, x + 6, y + 26, w - 12, 1, '#542e18');

  // Monitor casing
  const mx = x + 7;
  const my = y + 8;
  const mw = 20;
  const mh = 22;
  px(ctx, mx, my, mw, mh, '#18181b');
  px(ctx, mx + 1, my + 1, mw - 2, mh - 2, '#27272a');

  // Keyboard & mouse beside monitor
  if (screenKind === 'terminal' || screenKind === 'arxiv') {
    px(ctx, mx + mw + 2, my + 4, 4, 14, '#18181b');
    px(ctx, mx + mw + 3, my + 5, 2, 12, '#3f3f46');
    px(ctx, mx + mw + 3, my + 20, 3, 3, '#18181b');
  } else {
    px(ctx, mx - 5, my + 4, 4, 14, '#18181b');
    px(ctx, mx - 4, my + 5, 2, 12, '#3f3f46');
    px(ctx, mx - 4, my + 20, 3, 3, '#18181b');
  }

  // Screen contents
  if (screenKind === 'terminal' || screenKind === 'code') {
    px(ctx, mx + 2, my + 2, mw - 4, mh - 4, '#0f172a');
    // Tiny syntax-highlighted code lines
    px(ctx, mx + 4, my + 4, 8, 1, '#38bdf8');
    px(ctx, mx + 4, my + 7, 11, 1, '#4ade80');
    px(ctx, mx + 4, my + 10, 6, 1, '#f472b6');
    px(ctx, mx + 4, my + 13, 10, 1, '#facc15');
    px(ctx, mx + 4, my + 16, 7, 1, '#94a3b8');
  } else if (screenKind === 'arxiv') {
    // Crisp white arXiv / manuscript paper screen + printed paper on desk
    px(ctx, mx + 2, my + 2, mw - 4, mh - 4, '#f8fafc');
    px(ctx, mx + 4, my + 5, 12, 2, '#b91c1c');
    px(ctx, mx + 4, my + 9, 10, 1, '#334155');
    px(ctx, mx + 4, my + 12, 12, 1, '#64748b');
    px(ctx, mx + 4, my + 15, 9, 1, '#64748b');
    // Paper sheet on corner of desk
    px(ctx, x + 4, y + 31, 10, 5, '#f1f5f9');
    px(ctx, x + 5, y + 33, 7, 1, '#94a3b8');
  } else {
    // ML / Pyodide screen (dynamically overdrawn in animated pass too)
    px(ctx, mx + 2, my + 2, mw - 4, mh - 4, '#f8fafc');
    px(ctx, mx + 4, my + 4, 12, 6, '#facc15');
  }
}

function drawMonsteraPlant(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  // Shadow
  ctx.fillStyle = 'rgba(20, 12, 8, 0.3)';
  ctx.fillRect(x + 3, y + 26, 16, 4);
  // Terracotta pot
  px(ctx, x + 4, y + 17, 14, 10, OUTLINE);
  px(ctx, x + 5, y + 18, 12, 8, '#9a3412');
  px(ctx, x + 3, y + 15, 16, 4, OUTLINE);
  px(ctx, x + 4, y + 16, 14, 2, '#c2410c');
  // Lush green pixel leaves
  px(ctx, x + 1, y + 3, 18, 13, OUTLINE);
  px(ctx, x + 2, y + 4, 16, 11, '#15803d');
  px(ctx, x + 4, y + 2, 10, 6, '#22c55e');
  px(ctx, x + 3, y + 7, 6, 5, '#4ade80');
  px(ctx, x + 11, y + 6, 6, 6, '#16a34a');
  px(ctx, x + 6, y + 10, 5, 4, '#14532d');
}

function drawSucculentPlant(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  // Shadow
  ctx.fillStyle = 'rgba(20, 12, 8, 0.3)';
  ctx.fillRect(x + 3, y + 26, 16, 4);
  // Terracotta pot
  px(ctx, x + 4, y + 17, 14, 10, OUTLINE);
  px(ctx, x + 5, y + 18, 12, 8, '#883024');
  px(ctx, x + 3, y + 15, 16, 4, OUTLINE);
  px(ctx, x + 4, y + 16, 14, 2, '#b04233');
  // Spiky snake-plant leaves
  px(ctx, x + 3, y + 4, 4, 12, OUTLINE);
  px(ctx, x + 4, y + 5, 2, 10, '#22c55e');
  px(ctx, x + 8, y + 1, 5, 15, OUTLINE);
  px(ctx, x + 9, y + 2, 3, 13, '#16a34a');
  px(ctx, x + 10, y + 3, 1, 10, '#4ade80');
  px(ctx, x + 14, y + 4, 4, 12, OUTLINE);
  px(ctx, x + 15, y + 5, 2, 10, '#15803d');
}
