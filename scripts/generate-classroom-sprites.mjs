/**
 * Generates hi-bit GBA-inspired PNG sprite sheets for the 2D Virtual Classroom
 * into public/assets/classroom/.
 *
 * Zero external dependencies — encodes RGBA PNGs using Node's built-in zlib.
 *
 * Sheets produced:
 * - avatars-sheet.png   (192x144): 3 avatars (rows) x 4 frames [idle1, idle2, talk, react] (48x48 each)
 * - portraits-sheet.png (192x48):  4 portraits [Teacher, Peer A, Peer B, Learner] (48x48 each)
 * - classroom-tiles.png (256x128): 32x32 tiles for floor, rug, wall, chalkboard, desk, podium, shelf, plant, window
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(__dirname, '../public/assets/classroom');
mkdirSync(OUT_DIR, { recursive: true });

class PixelBuffer {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
  }

  setPixel(x, y, hex, alpha = 255) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return;
    const [r, g, b, a] = parseColor(hex, alpha);
    const idx = (iy * this.width + ix) * 4;
    if (a >= 255 || this.data[idx + 3] === 0) {
      this.data[idx] = r;
      this.data[idx + 1] = g;
      this.data[idx + 2] = b;
      this.data[idx + 3] = a;
    } else if (a > 0) {
      const sa = a / 255;
      const da = this.data[idx + 3] / 255;
      const outA = sa + da * (1 - sa);
      this.data[idx] = Math.round((r * sa + this.data[idx] * da * (1 - sa)) / outA);
      this.data[idx + 1] = Math.round((g * sa + this.data[idx + 1] * da * (1 - sa)) / outA);
      this.data[idx + 2] = Math.round((b * sa + this.data[idx + 2] * da * (1 - sa)) / outA);
      this.data[idx + 3] = Math.round(outA * 255);
    }
  }

  fillRect(x, y, w, h, hex, alpha = 255) {
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    for (let py = y0; py < y0 + Math.round(h); py++) {
      for (let px = x0; px < x0 + Math.round(w); px++) {
        this.setPixel(px, py, hex, alpha);
      }
    }
  }

  outlinedRect(x, y, w, h, fill, outline = '#1e1b24') {
    this.fillRect(x, y, w, h, outline);
    if (w > 2 && h > 2) this.fillRect(x + 1, y + 1, w - 2, h - 2, fill);
  }

  fillEllipse(cx, cy, rx, ry, hex, alpha = 255) {
    for (let py = Math.floor(cy - ry); py <= Math.ceil(cy + ry); py++) {
      for (let px = Math.floor(cx - rx); px <= Math.ceil(cx + rx); px++) {
        const dx = (px - cx) / rx;
        const dy = (py - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.setPixel(px, py, hex, alpha);
      }
    }
  }

  toPngBuffer() {
    const raw = Buffer.alloc((this.width * 4 + 1) * this.height);
    for (let y = 0; y < this.height; y++) {
      const rowOffset = y * (this.width * 4 + 1);
      raw[rowOffset] = 0;
      raw.set(this.data.subarray(y * this.width * 4, (y + 1) * this.width * 4), rowOffset + 1);
    }
    const compressed = deflateSync(raw, { level: 9 });
    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(this.width, 0);
    ihdr.writeUInt32BE(this.height, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    return Buffer.concat([
      sig,
      makePngChunk('IHDR', ihdr),
      makePngChunk('IDAT', compressed),
      makePngChunk('IEND', Buffer.alloc(0)),
    ]);
  }
}

function parseColor(hex, defaultAlpha = 255) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
    defaultAlpha,
  ];
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

const CHARACTERS = [
  {
    name: 'teacher',
    skin: '#f1c27d',
    hair: '#3f2a20',
    shirt: '#0f766e',
    accent: '#fbbf24',
    pants: '#1e293b',
    glasses: true,
    bg: '#ccfbf1',
  },
  {
    name: 'peer_inquisitive',
    skin: '#e0ac69',
    hair: '#1e293b',
    shirt: '#2563eb',
    accent: '#93c5fd',
    pants: '#334155',
    glasses: false,
    bg: '#dbeafe',
  },
  {
    name: 'peer_misconception',
    skin: '#c68642',
    hair: '#4a2511',
    shirt: '#d97706',
    accent: '#fde68a',
    pants: '#292524',
    glasses: false,
    bg: '#fef3c7',
  },
  {
    name: 'learner',
    skin: '#f4d1ae',
    hair: '#374151',
    shirt: '#7c3aed',
    accent: '#ddd6fe',
    pants: '#1f2937',
    glasses: false,
    bg: '#ede9fe',
  },
];

function drawAvatarFrame(buf, ox, oy, ch, frameIdx) {
  const bob = frameIdx === 1 ? -1 : frameIdx === 3 ? -2 : 0;
  const mouthOpen = frameIdx === 2;
  const armUp = frameIdx === 3;

  // Ground shadow
  buf.fillEllipse(ox + 24, oy + 42, 11, 3.5, '#0f172a', 75);

  // Legs / Shoes
  buf.outlinedRect(ox + 17, oy + 33 + Math.min(0, bob), 5, 9, ch.pants);
  buf.outlinedRect(ox + 26, oy + 33 + Math.min(0, bob), 5, 9, ch.pants);
  buf.fillRect(ox + 16, oy + 40, 6, 3, '#1e1b24');
  buf.fillRect(ox + 26, oy + 40, 6, 3, '#1e1b24');

  // Torso
  buf.outlinedRect(ox + 15, oy + 22 + bob, 18, 13, ch.shirt);
  // Collar / accent stripe
  buf.fillRect(ox + 21, oy + 23 + bob, 6, 4, ch.accent);

  // Arms
  if (armUp) {
    buf.outlinedRect(ox + 11, oy + 23 + bob, 4, 9, ch.shirt);
    buf.outlinedRect(ox + 33, oy + 14 + bob, 4, 11, ch.shirt);
    buf.fillRect(ox + 33, oy + 12 + bob, 4, 3, ch.skin);
  } else {
    buf.outlinedRect(ox + 11, oy + 23 + bob, 4, 10, ch.shirt);
    buf.outlinedRect(ox + 33, oy + 23 + bob, 4, 10, ch.shirt);
    buf.fillRect(ox + 11, oy + 31 + bob, 4, 3, ch.skin);
    buf.fillRect(ox + 33, oy + 31 + bob, 4, 3, ch.skin);
  }

  // Head
  buf.outlinedRect(ox + 14, oy + 7 + bob, 20, 16, ch.skin);
  // Hair cap
  buf.fillRect(ox + 13, oy + 5 + bob, 22, 6, ch.hair);
  buf.fillRect(ox + 13, oy + 9 + bob, 3, 5, ch.hair);
  buf.fillRect(ox + 32, oy + 9 + bob, 3, 5, ch.hair);

  // Eyes
  buf.fillRect(ox + 18, oy + 14 + bob, 3, 3, '#1e1b24');
  buf.fillRect(ox + 27, oy + 14 + bob, 3, 3, '#1e1b24');
  buf.setPixel(ox + 19, oy + 14 + bob, '#ffffff');
  buf.setPixel(ox + 28, oy + 14 + bob, '#ffffff');

  if (ch.glasses) {
    buf.fillRect(ox + 17, oy + 13 + bob, 5, 1, '#334155');
    buf.fillRect(ox + 26, oy + 13 + bob, 5, 1, '#334155');
    buf.fillRect(ox + 22, oy + 15 + bob, 4, 1, '#334155');
  }

  // Mouth
  if (mouthOpen) {
    buf.fillRect(ox + 22, oy + 19 + bob, 4, 2, '#7f1d1d');
  } else {
    buf.fillRect(ox + 22, oy + 19 + bob, 4, 1, '#7c2d12');
  }
}

function generateAvatarsSheet() {
  const buf = new PixelBuffer(192, 144);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 4; col++) {
      drawAvatarFrame(buf, col * 48, row * 48, CHARACTERS[row], col);
    }
  }
  writeFileSync(resolve(OUT_DIR, 'avatars-sheet.png'), buf.toPngBuffer());
}

function generatePortraitsSheet() {
  const buf = new PixelBuffer(192, 48);
  for (let i = 0; i < 4; i++) {
    const ch = CHARACTERS[i];
    const ox = i * 48;
    buf.outlinedRect(ox + 2, 2, 44, 44, ch.bg, '#1e1b24');
    // Shoulders
    buf.outlinedRect(ox + 10, 32, 28, 13, ch.shirt);
    buf.fillRect(ox + 19, 33, 10, 5, ch.accent);
    // Head
    buf.outlinedRect(ox + 12, 10, 24, 22, ch.skin);
    buf.fillRect(ox + 10, 7, 28, 8, ch.hair);
    buf.fillRect(ox + 10, 12, 4, 7, ch.hair);
    buf.fillRect(ox + 34, 12, 4, 7, ch.hair);
    // Eyes
    buf.fillRect(ox + 17, 19, 4, 4, '#1e1b24');
    buf.fillRect(ox + 27, 19, 4, 4, '#1e1b24');
    buf.setPixel(ox + 18, 20, '#ffffff');
    buf.setPixel(ox + 28, 20, '#ffffff');
    if (ch.glasses) {
      buf.fillRect(ox + 16, 18, 6, 1, '#334155');
      buf.fillRect(ox + 26, 18, 6, 1, '#334155');
      buf.fillRect(ox + 22, 21, 4, 1, '#334155');
    }
    // Smile
    buf.fillRect(ox + 21, 26, 6, 2, '#9a3412');
  }
  writeFileSync(resolve(OUT_DIR, 'portraits-sheet.png'), buf.toPngBuffer());
}

function generateTilesSheet() {
  const buf = new PixelBuffer(256, 128);
  const T = 32;

  // (0,0) Warm oak wood floor
  buf.fillRect(0, 0, T, T, '#d6b48c');
  for (let y = 0; y < T; y += 8) {
    buf.fillRect(0, y, T, 1, '#b69066');
    buf.fillRect((y / 8) % 2 === 0 ? 12 : 24, y, 1, 8, '#b69066');
  }

  // (1,0) Soft blue-green rug runner
  buf.fillRect(T, 0, T, T, '#3b8278');
  buf.fillRect(T, 2, T, 2, '#5eead4');
  buf.fillRect(T, T - 4, T, 2, '#5eead4');

  // (2,0) Classroom cream wall + wooden wainscoting
  buf.fillRect(2 * T, 0, T, 20, '#f4efe6');
  buf.fillRect(2 * T, 20, T, 12, '#b08968');
  buf.fillRect(2 * T, 19, T, 2, '#7f5539');

  // (3,0) Daylight window on wall
  buf.fillRect(3 * T, 0, T, T, '#f4efe6');
  buf.outlinedRect(3 * T + 4, 4, 24, 20, '#bae6fd', '#7f5539');
  buf.fillRect(3 * T + 15, 4, 2, 20, '#7f5539');
  buf.fillRect(3 * T + 4, 13, 24, 2, '#7f5539');
  buf.fillRect(3 * T + 6, 6, 6, 5, '#e0f2fe');

  // (4,0) Chalkboard tile
  buf.outlinedRect(4 * T, 2, T, 24, '#14532d', '#7f5539');
  buf.fillRect(4 * T + 3, 8, 12, 2, '#dcfce7', 190);
  buf.fillRect(4 * T + 3, 13, 20, 2, '#fef08a', 170);
  buf.fillRect(4 * T, 26, T, 4, '#92400e');

  // (5,0) Teacher podium
  buf.outlinedRect(5 * T + 4, 6, 24, 22, '#92400e', '#1e1b24');
  buf.fillRect(5 * T + 6, 8, 20, 5, '#b45309');
  buf.fillRect(5 * T + 10, 10, 12, 3, '#f8fafc');

  // (6,0) Student desk + chair
  buf.outlinedRect(6 * T + 3, 6, 26, 13, '#deb887', '#5c4033');
  buf.fillRect(6 * T + 7, 9, 8, 6, '#f8fafc');
  buf.fillRect(6 * T + 18, 10, 6, 4, '#93c5fd');
  buf.outlinedRect(6 * T + 8, 22, 16, 8, '#64748b', '#1e1b24');

  // (7,0) Potted plant
  buf.outlinedRect(7 * T + 9, 19, 14, 11, '#c2410c', '#1e1b24');
  buf.fillEllipse(7 * T + 16, 14, 9, 7, '#15803d');
  buf.fillEllipse(7 * T + 13, 12, 5, 4, '#22c55e');
  buf.fillEllipse(7 * T + 19, 11, 4, 4, '#4ade80');

  // (0,1) Bookshelf
  buf.outlinedRect(2, T + 2, 28, 28, '#7f5539', '#1e1b24');
  const bookColors = ['#ef4444', '#3b82f6', '#eab308', '#22c55e', '#a855f7'];
  for (let shelf = 0; shelf < 3; shelf++) {
    const sy = T + 5 + shelf * 8;
    buf.fillRect(4, sy + 6, 24, 2, '#5c3a21');
    for (let b = 0; b < 5; b++) {
      buf.fillRect(5 + b * 4.5, sy, 4, 6, bookColors[(b + shelf) % bookColors.length]);
    }
  }

  writeFileSync(resolve(OUT_DIR, 'classroom-tiles.png'), buf.toPngBuffer());
}

generateAvatarsSheet();
generatePortraitsSheet();
generateTilesSheet();
console.log(`Generated classroom sprite sheets in ${OUT_DIR}`);
