import type {
  ClassroomAvatarRole,
  ClassroomPeerReaction,
  ClassroomSpeakerRole,
} from '../../../services/classroom/classroom.types';

export const CLASSROOM_GRID_COLS = 18;
export const CLASSROOM_GRID_ROWS = 10;
export const CLASSROOM_TILE = 32;
export const CLASSROOM_NATIVE_W = CLASSROOM_GRID_COLS * CLASSROOM_TILE; // 576
export const CLASSROOM_NATIVE_H = CLASSROOM_GRID_ROWS * CLASSROOM_TILE; // 320

export interface ClassroomSpriteSheets {
  readonly avatars: HTMLImageElement;
  readonly portraits: HTMLImageElement;
  readonly tiles: HTMLImageElement;
}

export interface ClassroomAvatarMeta {
  readonly role: ClassroomAvatarRole;
  readonly row: number;
  readonly portraitIndex: number;
  readonly label: string;
  readonly accentHex: string;
  readonly col: number;
  readonly tileRow: number;
}

export const CLASSROOM_AVATARS: readonly ClassroomAvatarMeta[] = [
  {
    role: 'teacher',
    row: 0,
    portraitIndex: 0,
    label: 'Teacher',
    accentHex: '#0f766e',
    col: 8.5,
    tileRow: 2.35,
  },
  {
    role: 'peer_inquisitive',
    row: 1,
    portraitIndex: 1,
    label: 'Peer A',
    accentHex: '#2563eb',
    col: 4.5,
    tileRow: 5.1,
  },
  {
    role: 'peer_misconception',
    row: 2,
    portraitIndex: 2,
    label: 'Peer B',
    accentHex: '#d97706',
    col: 12.5,
    tileRow: 5.1,
  },
];

export const LEARNER_PORTRAIT_INDEX = 3;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

let cachedSheetsPromise: Promise<ClassroomSpriteSheets> | null = null;

export function loadClassroomSpriteSheets(): Promise<ClassroomSpriteSheets> {
  if (!cachedSheetsPromise) {
    cachedSheetsPromise = Promise.all([
      loadImage('/assets/classroom/avatars-sheet.png'),
      loadImage('/assets/classroom/portraits-sheet.png'),
      loadImage('/assets/classroom/classroom-tiles.png'),
    ])
      .then(([avatars, portraits, tiles]) => ({ avatars, portraits, tiles }))
      .catch((err) => {
        cachedSheetsPromise = null;
        throw err;
      });
  }
  return cachedSheetsPromise;
}

function drawTile(
  ctx: CanvasRenderingContext2D,
  tiles: HTMLImageElement,
  sx: number,
  sy: number,
  col: number,
  row: number,
): void {
  ctx.drawImage(
    tiles,
    sx * CLASSROOM_TILE,
    sy * CLASSROOM_TILE,
    CLASSROOM_TILE,
    CLASSROOM_TILE,
    col * CLASSROOM_TILE,
    row * CLASSROOM_TILE,
    CLASSROOM_TILE,
    CLASSROOM_TILE,
  );
}

function drawEmoteBubble(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  emote: ClassroomPeerReaction['emote'],
): void {
  const symbol =
    emote === 'alert' ? '!' : emote === 'thinking' ? '?' : emote === 'check' ? '✓' : emote === 'spark' ? '★' : '…';
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#1e1b24';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x - 10, y - 16, 20, 15, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle =
    emote === 'check' ? '#15803d' : emote === 'alert' ? '#dc2626' : emote === 'spark' ? '#ca8a04' : '#334155';
  ctx.font = 'bold 10px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(symbol, x, y - 8.5);
  ctx.restore();
}

export interface ClassroomRenderState {
  readonly activeSlideTitle: string;
  readonly activeSpeaker: ClassroomSpeakerRole;
  readonly isGenerating: boolean;
  readonly peerReactions: readonly ClassroomPeerReaction[];
  readonly elapsedSec: number;
}

export function renderClassroomFrame(
  ctx: CanvasRenderingContext2D,
  sheets: ClassroomSpriteSheets,
  state: ClassroomRenderState,
): void {
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, CLASSROOM_NATIVE_W, CLASSROOM_NATIVE_H);

  // 1. Floor wood planks across the room
  for (let r = 0; r < CLASSROOM_GRID_ROWS; r++) {
    for (let c = 0; c < CLASSROOM_GRID_COLS; c++) {
      drawTile(ctx, sheets.tiles, 0, 0, c, r);
    }
  }

  // 2. Center rug runner
  for (let r = 3; r <= 8; r++) {
    drawTile(ctx, sheets.tiles, 1, 0, 8, r);
    drawTile(ctx, sheets.tiles, 1, 0, 9, r);
  }

  // 3. Back wall (rows 0..1)
  for (let c = 0; c < CLASSROOM_GRID_COLS; c++) {
    drawTile(ctx, sheets.tiles, 2, 0, c, 0);
    drawTile(ctx, sheets.tiles, 2, 0, c, 1);
  }

  // Windows on back wall
  drawTile(ctx, sheets.tiles, 3, 0, 2, 0);
  drawTile(ctx, sheets.tiles, 3, 0, 15, 0);

  // Bookshelves flanking front wall
  drawTile(ctx, sheets.tiles, 0, 1, 0, 1);
  drawTile(ctx, sheets.tiles, 0, 1, 1, 1);
  drawTile(ctx, sheets.tiles, 0, 1, 16, 1);
  drawTile(ctx, sheets.tiles, 0, 1, 17, 1);

  // Chalkboard across cols 5..12 on row 1
  for (let c = 5; c <= 12; c++) {
    drawTile(ctx, sheets.tiles, 4, 0, c, 1);
  }

  // Render active slide title on the chalkboard
  if (state.activeSlideTitle) {
    ctx.save();
    ctx.fillStyle = '#fef9c3';
    ctx.font = 'bold 10px "Pixelify Sans", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label =
      state.activeSlideTitle.length > 34
        ? state.activeSlideTitle.slice(0, 33) + '…'
        : state.activeSlideTitle;
    ctx.fillText(label, 9 * CLASSROOM_TILE, 1.42 * CLASSROOM_TILE);
    ctx.restore();
  }

  // Potted plants in room corners
  drawTile(ctx, sheets.tiles, 7, 0, 0, 8);
  drawTile(ctx, sheets.tiles, 7, 0, 17, 8);

  // Teacher podium
  drawTile(ctx, sheets.tiles, 5, 0, 9, 2);

  // Student desks (Peer A, Learner center, Peer B)
  drawTile(ctx, sheets.tiles, 6, 0, 4, 6);
  drawTile(ctx, sheets.tiles, 6, 0, 5, 6);
  drawTile(ctx, sheets.tiles, 6, 0, 8, 7);
  drawTile(ctx, sheets.tiles, 6, 0, 9, 7);
  drawTile(ctx, sheets.tiles, 6, 0, 12, 6);
  drawTile(ctx, sheets.tiles, 6, 0, 13, 6);

  // Subtle "YOU" label near learner desk
  ctx.save();
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.beginPath();
  ctx.roundRect(8 * CLASSROOM_TILE + 14, 7 * CLASSROOM_TILE + 30, 36, 13, 4);
  ctx.fill();
  ctx.fillStyle = '#ede9fe';
  ctx.font = 'bold 8px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('YOU', 9 * CLASSROOM_TILE, 7 * CLASSROOM_TILE + 36.5);
  ctx.restore();

  // 4. Draw 3 Starter Avatars with idle/talk/reaction frames
  for (const av of CLASSROOM_AVATARS) {
    const isSpeaking =
      av.role === state.activeSpeaker ||
      (av.role === 'teacher' && state.isGenerating);
    const frame = isSpeaking
      ? Math.floor(state.elapsedSec * 5) % 2 === 0
        ? 2
        : 3
      : Math.floor(state.elapsedSec * 2 + av.row) % 2;

    const px = Math.round(av.col * CLASSROOM_TILE - 8);
    const py = Math.round(av.tileRow * CLASSROOM_TILE - 18);
    ctx.drawImage(sheets.avatars, frame * 48, av.row * 48, 48, 48, px, py, 48, 48);

    // Nameplate pill
    ctx.save();
    ctx.fillStyle = isSpeaking ? av.accentHex : 'rgba(15, 23, 42, 0.72)';
    ctx.beginPath();
    ctx.roundRect(px + 4, py + 45, 40, 12, 3);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 8px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(av.label, px + 24, py + 51);
    ctx.restore();

    // Emote bubble for peers or active thinking teacher
    if (av.role === 'teacher' && state.isGenerating) {
      drawEmoteBubble(ctx, px + 24, py + 2, 'chat');
    } else {
      const reaction = state.peerReactions.find((r) => r.role === av.role);
      if (reaction && Math.sin(state.elapsedSec * 2 + av.row * 1.7) > -0.25) {
        drawEmoteBubble(ctx, px + 24, py + 2, reaction.emote);
      }
    }
  }
}
