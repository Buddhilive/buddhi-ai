/**
 * Generates hi-bit Pokemon Ruby / GBA-inspired PNG sprite sheets for the
 * Software Factory 2D visualization into public/assets/factory/.
 *
 * Zero external dependencies — encodes RGBA PNGs using Node's built-in zlib.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(__dirname, '../public/assets/factory');
mkdirSync(OUT_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Minimal RGBA Pixel Buffer + PNG Encoder
// ---------------------------------------------------------------------------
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
    const x1 = x0 + Math.round(w);
    const y1 = y0 + Math.round(h);
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.setPixel(px, py, hex, alpha);
      }
    }
  }

  outlinedRect(x, y, w, h, fill, outline = '#1b1520') {
    this.fillRect(x, y, w, h, outline);
    if (w > 2 && h > 2) {
      this.fillRect(x + 1, y + 1, w - 2, h - 2, fill);
    }
  }

  roundedRect(x, y, w, h, fill, outline = '#1b1520') {
    this.fillRect(x + 1, y, w - 2, h, outline);
    this.fillRect(x, y + 1, w, h - 2, outline);
    if (w > 2 && h > 2) {
      this.fillRect(x + 1, y + 1, w - 2, h - 2, fill);
    }
  }

  fillEllipse(cx, cy, rx, ry, hex, alpha = 255) {
    for (let py = Math.floor(cy - ry); py <= Math.ceil(cy + ry); py++) {
      for (let px = Math.floor(cx - rx); px <= Math.ceil(cx + rx); px++) {
        const dx = (px - cx) / rx;
        const dy = (py - cy) / ry;
        if (dx * dx + dy * dy <= 1) {
          this.setPixel(px, py, hex, alpha);
        }
      }
    }
  }

  toPngBuffer() {
    const raw = Buffer.alloc((this.width * 4 + 1) * this.height);
    for (let y = 0; y < this.height; y++) {
      const rowOffset = y * (this.width * 4 + 1);
      raw[rowOffset] = 0; // filter type None
      const srcOffset = y * this.width * 4;
      raw.set(this.data.subarray(srcOffset, srcOffset + this.width * 4), rowOffset + 1);
    }
    const compressed = deflateSync(raw, { level: 9 });
    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(this.width, 0);
    ihdr.writeUInt32BE(this.height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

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
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const a = clean.length === 8 ? parseInt(clean.slice(6, 8), 16) : defaultAlpha;
  return [r, g, b, a];
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

// ---------------------------------------------------------------------------
// 1. Agent Character Sprite Sheet (320x240: 10 cols x 5 rows of 32x48)
//    Cols: 0=down0, 1=down1, 2=up0, 3=up1, 4=left0, 5=left1,
//          6=right0, 7=right1, 8=working, 9=coffee
// ---------------------------------------------------------------------------
const OUTLINE = '#1b1520';

const AGENT_STYLES = [
  {
    id: 'business_analyst',
    hair: '#3d2518',
    hairHi: '#75492d',
    hairSh: '#22130b',
    hairStyle: 'bob',
    skin: '#f4c9a8',
    skinHi: '#ffe4cd',
    skinSh: '#d49d74',
    coat: '#0284c7',
    coatHi: '#38bdf8',
    coatSh: '#075985',
    shirt: '#f0f9ff',
    pants: '#1e293b',
    pantsSh: '#0f172a',
    shoes: '#27272a',
    accessory: 'glasses',
    accent: '#38bdf8',
  },
  {
    id: 'product_manager',
    hair: '#2c211b',
    hairHi: '#594438',
    hairSh: '#17110d',
    hairStyle: 'parted',
    skin: '#efc29b',
    skinHi: '#fce1c5',
    skinSh: '#cc976d',
    coat: '#d97706',
    coatHi: '#fbbf24',
    coatSh: '#92400e',
    shirt: '#fffbeb',
    pants: '#27272a',
    pantsSh: '#18181b',
    shoes: '#3f2e21',
    accessory: 'headset',
    accent: '#fbbf24',
  },
  {
    id: 'architect',
    hair: '#4a2e1d',
    hairHi: '#7a4f34',
    hairSh: '#29180f',
    hairStyle: 'spiky',
    skin: '#e2ab7f',
    skinHi: '#f4c7a0',
    skinSh: '#b88055',
    coat: '#f1f5f9', // Classic Prof. Birch white lab coat!
    coatHi: '#ffffff',
    coatSh: '#cbd5e1',
    shirt: '#0d9488',
    pants: '#1e293b',
    pantsSh: '#0f172a',
    shoes: '#3b2619',
    accessory: 'labcoat',
    accent: '#14b8a6',
  },
  {
    id: 'engineer',
    hair: '#6b3a1e',
    hairHi: '#9e5d35',
    hairSh: '#3d1f0e',
    hairStyle: 'wavy',
    skin: '#f5cca8',
    skinHi: '#ffe5cd',
    skinSh: '#d39f75',
    coat: '#4f46e5',
    coatHi: '#818cf8',
    coatSh: '#312e81',
    shirt: '#e0e7ff',
    pants: '#1f2937',
    pantsSh: '#111827',
    shoes: '#18181b',
    accessory: 'headphones',
    accent: '#818cf8',
  },
  {
    id: 'qa_engineer',
    hair: '#1f1a2e',
    hairHi: '#42385e',
    hairSh: '#100d18',
    hairStyle: 'ponytail',
    skin: '#f3c8a6',
    skinHi: '#ffe3ca',
    skinSh: '#cf9a72',
    coat: '#db2777',
    coatHi: '#f472b6',
    coatSh: '#9d174d',
    shirt: '#fdf2f8',
    pants: '#1f2937',
    pantsSh: '#111827',
    shoes: '#2e1b18',
    accessory: 'visor',
    accent: '#f472b6',
  },
];

function drawAgentFrame(buf, ox, oy, style, pose) {
  const isStep = pose.endsWith('1');
  const dir = pose.startsWith('down')
    ? 'down'
    : pose.startsWith('up')
      ? 'up'
      : pose.startsWith('left')
        ? 'left'
        : pose.startsWith('right')
          ? 'right'
          : 'down';
  const isWork = pose === 'working';
  const isCoffee = pose === 'coffee';

  const cx = ox + 16;
  const bob = isStep ? -1 : isWork ? -1 : 0;
  const top = oy + 8 + bob;

  // Soft ground shadow
  buf.fillEllipse(cx, oy + 44, 9, 3.5, '#1b1520', 75);

  // Legs & shoes
  const leftLegY = top + 28 + (isStep ? -1 : 0);
  const rightLegY = top + 28 + (isStep ? 1 : 0);
  if (dir === 'left' || dir === 'right') {
    const stride = isStep ? 2 : 0;
    buf.outlinedRect(cx - 5 - stride, top + 28, 6, 8, style.pants);
    buf.outlinedRect(cx - 1 + stride, top + 28, 6, 8, style.pantsSh);
    buf.outlinedRect(cx - 6 - stride, top + 34, 7, 4, style.shoes);
    buf.outlinedRect(cx - 1 + stride, top + 34, 7, 4, style.shoes);
  } else {
    buf.outlinedRect(cx - 6, leftLegY, 6, 8, style.pants);
    buf.outlinedRect(cx, rightLegY, 6, 8, style.pantsSh);
    buf.outlinedRect(cx - 6, leftLegY + 5, 6, 4, style.shoes);
    buf.outlinedRect(cx, rightLegY + 5, 6, 4, style.shoes);
    buf.fillRect(cx - 5, leftLegY + 6, 2, 1, '#52525b');
    buf.fillRect(cx + 1, rightLegY + 6, 2, 1, '#52525b');
  }

  // Torso / Jacket / Lab coat
  const torsoW = dir === 'left' || dir === 'right' ? 12 : 16;
  const torsoX = cx - Math.floor(torsoW / 2);
  buf.roundedRect(torsoX, top + 16, torsoW, 14, style.coat);
  buf.fillRect(torsoX + 1, top + 17, torsoW - 2, 3, style.coatHi);
  buf.fillRect(torsoX + 1, top + 27, torsoW - 2, 2, style.coatSh);

  // Inner shirt / tie / lab coat lapel
  if (dir !== 'up') {
    if (dir === 'down') {
      buf.fillRect(cx - 3, top + 17, 6, 11, style.shirt);
      buf.fillRect(cx - 1, top + 19, 2, 7, style.accent);
      if (style.accessory === 'labcoat') {
        buf.fillRect(cx - 4, top + 17, 1, 11, style.coatSh);
        buf.fillRect(cx + 3, top + 17, 1, 11, style.coatSh);
      }
    } else if (dir === 'left') {
      buf.fillRect(torsoX + 1, top + 18, 3, 9, style.shirt);
    } else {
      buf.fillRect(torsoX + torsoW - 4, top + 18, 3, 9, style.shirt);
    }
  } else if (style.accessory === 'headphones') {
    // Hood back detail
    buf.fillRect(cx - 4, top + 17, 8, 4, style.coatSh);
  }

  // Arms
  if (isWork) {
    // Arms angled forward typing
    buf.outlinedRect(torsoX - 3, top + 18, 4, 8, style.coatSh);
    buf.outlinedRect(torsoX + torsoW - 1, top + 18, 4, 8, style.coatSh);
    buf.fillRect(torsoX - 2, top + 24, 3, 3, style.skin);
    buf.fillRect(torsoX + torsoW - 1, top + 24, 3, 3, style.skin);
  } else if (isCoffee) {
    // Left arm down, right arm holding steaming mug
    buf.outlinedRect(torsoX - 3, top + 17, 4, 10, style.coatSh);
    buf.fillRect(torsoX - 2, top + 25, 2, 3, style.skin);
    buf.outlinedRect(torsoX + torsoW - 1, top + 17, 4, 8, style.coat);
    buf.fillRect(torsoX + torsoW, top + 22, 3, 3, style.skin);
    // Coffee mug
    buf.outlinedRect(torsoX + torsoW + 1, top + 19, 6, 7, '#f8fafc');
    buf.fillRect(torsoX + torsoW + 2, top + 20, 4, 2, '#78350f');
    buf.fillRect(torsoX + torsoW + 6, top + 21, 2, 3, '#cbd5e1');
    // Tiny steam pixels
    buf.fillRect(torsoX + torsoW + 3, top + 16, 1, 2, '#e2e8f0', 210);
    buf.fillRect(torsoX + torsoW + 5, top + 15, 1, 2, '#e2e8f0', 180);
  } else if (dir === 'down' || dir === 'up') {
    const lArmY = top + 17 + (isStep ? 1 : 0);
    const rArmY = top + 17 + (isStep ? -1 : 0);
    buf.outlinedRect(torsoX - 3, lArmY, 4, 10, style.coatSh);
    buf.outlinedRect(torsoX + torsoW - 1, rArmY, 4, 10, style.coatSh);
    buf.fillRect(torsoX - 2, lArmY + 8, 2, 3, style.skin);
    buf.fillRect(torsoX + torsoW, rArmY + 8, 2, 3, style.skin);
  } else {
    const swing = isStep ? 2 : 0;
    buf.outlinedRect(cx - 2 + swing, top + 18, 5, 10, style.coatHi);
    buf.fillRect(cx - 1 + swing, top + 26, 3, 3, style.skin);
  }

  // Head (classic GBA chibi proportions: 16x15)
  const headX = cx - 8;
  const headY = top + 2;
  buf.roundedRect(headX, headY, 16, 15, style.skin);
  buf.fillRect(headX + 2, headY + 2, 12, 3, style.skinHi);
  buf.fillRect(headX + 2, headY + 13, 12, 2, style.skinSh);

  // Hair
  if (dir === 'up') {
    buf.roundedRect(headX - 1, headY - 2, 18, 15, style.hair);
    buf.fillRect(headX + 2, headY, 12, 4, style.hairHi);
    buf.fillRect(headX + 1, headY + 9, 14, 3, style.hairSh);
  } else {
    // Top hair crown
    buf.roundedRect(headX - 1, headY - 2, 18, 8, style.hair);
    buf.fillRect(headX + 2, headY - 1, 10, 3, style.hairHi);
    buf.fillRect(headX + 1, headY + 4, 14, 2, style.hairSh);

    if (style.hairStyle === 'bob' || style.hairStyle === 'wavy') {
      buf.fillRect(headX - 1, headY + 4, 3, 9, style.hair);
      buf.fillRect(headX + 14, headY + 4, 3, 9, style.hairSh);
    } else if (style.hairStyle === 'spiky') {
      buf.fillRect(headX + 1, headY - 4, 3, 3, style.hair);
      buf.fillRect(headX + 7, headY - 4, 4, 3, style.hairHi);
      buf.fillRect(headX + 12, headY - 3, 3, 2, style.hair);
    } else if (style.hairStyle === 'ponytail') {
      buf.fillRect(headX - 1, headY + 4, 3, 7, style.hair);
      buf.fillRect(headX + 14, headY + 4, 3, 7, style.hair);
      buf.outlinedRect(headX + 14, headY + 7, 4, 7, style.hairSh);
    } else if (style.hairStyle === 'parted') {
      buf.fillRect(headX + 11, headY + 1, 4, 4, style.hairSh);
    }
  }

  // Face & Accessories
  if (dir !== 'up') {
    const shift = dir === 'left' ? -2 : dir === 'right' ? 2 : 0;
    const eyeY = headY + 8;
    // Expressive Pokemon Ruby eyes (2x3 with white catchlight)
    if (dir === 'down') {
      buf.fillRect(cx - 5, eyeY, 2, 4, OUTLINE);
      buf.fillRect(cx - 5, eyeY, 1, 1, '#ffffff');
      buf.fillRect(cx + 3, eyeY, 2, 4, OUTLINE);
      buf.fillRect(cx + 3, eyeY, 1, 1, '#ffffff');
      // Subtle cheek blush
      buf.fillRect(cx - 6, eyeY + 4, 2, 1, '#f4a29e', 150);
      buf.fillRect(cx + 4, eyeY + 4, 2, 1, '#f4a29e', 150);
    } else {
      const ex = cx + shift * 2;
      buf.fillRect(ex - 1, eyeY, 2, 4, OUTLINE);
      buf.fillRect(ex - 1, eyeY, 1, 1, '#ffffff');
    }

    // Role accessories
    if (style.accessory === 'glasses' && dir === 'down') {
      buf.fillRect(cx - 6, eyeY - 1, 5, 1, '#0f172a');
      buf.fillRect(cx + 1, eyeY - 1, 5, 1, '#0f172a');
      buf.fillRect(cx - 1, eyeY, 2, 1, '#0f172a');
      buf.fillRect(cx - 6, eyeY + 3, 5, 1, '#0f172a');
      buf.fillRect(cx + 1, eyeY + 3, 5, 1, '#0f172a');
    } else if (style.accessory === 'visor' && dir === 'down') {
      buf.fillRect(cx - 6, eyeY - 1, 12, 3, '#38bdf8', 120);
      buf.fillRect(cx - 6, eyeY - 1, 12, 1, '#0284c7');
    } else if (style.accessory === 'headset') {
      buf.fillRect(headX + 14, headY + 7, 2, 5, '#334155');
      buf.fillRect(headX + 11, headY + 12, 4, 1, '#f59e0b');
    } else if (style.accessory === 'headphones') {
      buf.fillRect(cx - 6, top + 16, 3, 4, '#1e1b4b');
      buf.fillRect(cx + 3, top + 16, 3, 4, '#1e1b4b');
      buf.fillRect(cx - 5, top + 17, 1, 2, '#818cf8');
      buf.fillRect(cx + 4, top + 17, 1, 2, '#818cf8');
    }
  }
}

function generateAgentsSheet() {
  const poses = [
    'down0',
    'down1',
    'up0',
    'up1',
    'left0',
    'left1',
    'right0',
    'right1',
    'working',
    'coffee',
  ];
  const buf = new PixelBuffer(poses.length * 32, AGENT_STYLES.length * 48);
  AGENT_STYLES.forEach((style, row) => {
    poses.forEach((pose, col) => {
      drawAgentFrame(buf, col * 32, row * 48, style, pose);
    });
  });
  writeFileSync(resolve(OUT_DIR, 'agents-sheet.png'), buf.toPngBuffer());
}

// ---------------------------------------------------------------------------
// 2. Portraits Sheet (288x48: 6 portraits of 48x48 — 5 agents + User)
// ---------------------------------------------------------------------------
const USER_PORTRAIT_STYLE = {
  id: 'customer',
  hair: '#1e293b',
  hairHi: '#475569',
  hairSh: '#0f172a',
  hairStyle: 'parted',
  skin: '#f4c9a8',
  skinHi: '#ffe4cd',
  skinSh: '#d49d74',
  coat: '#10b981',
  coatHi: '#34d399',
  coatSh: '#047857',
  shirt: '#ecfdf5',
  accessory: 'cap',
  accent: '#34d399',
};

function drawPortrait(buf, ox, oy, style) {
  // Subtle GBA trainer card backdrop
  buf.fillRect(ox, oy, 48, 48, '#e2e8f0');
  for (let y = 0; y < 48; y += 4) {
    buf.fillRect(ox, oy + y, 48, 2, '#f1f5f9');
  }
  buf.fillRect(ox, oy + 44, 48, 4, style.accent);

  const cx = ox + 24;
  // Shoulders
  buf.roundedRect(cx - 16, oy + 31, 32, 17, style.coat);
  buf.fillRect(cx - 14, oy + 32, 28, 4, style.coatHi);
  buf.fillRect(cx - 6, oy + 32, 12, 16, style.shirt);
  buf.fillRect(cx - 2, oy + 35, 4, 12, style.accent);

  // Neck
  buf.fillRect(cx - 4, oy + 28, 8, 5, style.skinSh);

  // Head
  buf.roundedRect(cx - 12, oy + 8, 24, 22, style.skin);
  buf.fillRect(cx - 10, oy + 10, 20, 4, style.skinHi);
  buf.fillRect(cx - 10, oy + 26, 20, 3, style.skinSh);

  // Hair / Cap
  if (style.accessory === 'cap') {
    buf.roundedRect(cx - 14, oy + 4, 28, 10, '#ef4444');
    buf.fillRect(cx - 12, oy + 5, 24, 3, '#f87171');
    buf.fillRect(cx - 6, oy + 7, 12, 3, '#ffffff');
    buf.fillRect(cx - 15, oy + 12, 30, 3, '#b91c1c');
  } else {
    buf.roundedRect(cx - 14, oy + 4, 28, 11, style.hair);
    buf.fillRect(cx - 10, oy + 6, 18, 4, style.hairHi);
    if (style.hairStyle === 'bob' || style.hairStyle === 'wavy') {
      buf.fillRect(cx - 14, oy + 12, 4, 14, style.hair);
      buf.fillRect(cx + 10, oy + 12, 4, 14, style.hairSh);
    } else if (style.hairStyle === 'spiky') {
      buf.fillRect(cx - 10, oy + 2, 5, 4, style.hair);
      buf.fillRect(cx - 2, oy + 1, 6, 5, style.hairHi);
      buf.fillRect(cx + 7, oy + 2, 5, 4, style.hair);
    } else if (style.hairStyle === 'ponytail') {
      buf.fillRect(cx - 14, oy + 12, 4, 10, style.hair);
      buf.fillRect(cx + 10, oy + 12, 4, 10, style.hair);
    }
  }

  // Eyes & smile
  buf.fillRect(cx - 7, oy + 17, 3, 5, OUTLINE);
  buf.fillRect(cx - 7, oy + 17, 1, 2, '#ffffff');
  buf.fillRect(cx + 4, oy + 17, 3, 5, OUTLINE);
  buf.fillRect(cx + 4, oy + 17, 1, 2, '#ffffff');
  buf.fillRect(cx - 9, oy + 22, 3, 2, '#f4a29e', 140);
  buf.fillRect(cx + 6, oy + 22, 3, 2, '#f4a29e', 140);
  buf.fillRect(cx - 3, oy + 25, 6, 1, '#9a5b44');

  if (style.accessory === 'glasses') {
    buf.fillRect(cx - 9, oy + 16, 7, 1, '#0f172a');
    buf.fillRect(cx + 2, oy + 16, 7, 1, '#0f172a');
    buf.fillRect(cx - 2, oy + 18, 4, 1, '#0f172a');
    buf.fillRect(cx - 9, oy + 22, 7, 1, '#0f172a');
    buf.fillRect(cx + 2, oy + 22, 7, 1, '#0f172a');
  } else if (style.accessory === 'visor') {
    buf.fillRect(cx - 9, oy + 16, 18, 4, '#38bdf8', 110);
    buf.fillRect(cx - 9, oy + 16, 18, 1, '#0284c7');
  } else if (style.accessory === 'headset') {
    buf.fillRect(cx + 11, oy + 16, 3, 7, '#334155');
    buf.fillRect(cx + 6, oy + 24, 6, 1, '#f59e0b');
  }

  // Crisp inner portrait border
  buf.fillRect(ox, oy, 48, 2, OUTLINE);
  buf.fillRect(ox, oy + 46, 48, 2, OUTLINE);
  buf.fillRect(ox, oy, 2, 48, OUTLINE);
  buf.fillRect(ox + 46, oy, 2, 48, OUTLINE);
}

function generatePortraitsSheet() {
  const list = [...AGENT_STYLES, USER_PORTRAIT_STYLE];
  const buf = new PixelBuffer(list.length * 48, 48);
  list.forEach((style, idx) => drawPortrait(buf, idx * 48, 0, style));
  writeFileSync(resolve(OUT_DIR, 'portraits-sheet.png'), buf.toPngBuffer());
}

// ---------------------------------------------------------------------------
// 3. Studio Props & Emotes Atlas (384x256, 32x32 tiles + 16x16 emotes row)
//    Row 0 (y=0):   0:FloorTile, 1:Plant, 2:BookshelfTop, 3:BookshelfBot,
//                   4:WindowL, 5:WindowR, 6:CoffeeMachine, 7:PantryCounter,
//                   8:LabBox, 9:ChairBA, 10:ChairPM, 11:ChairArch
//    Row 1 (y=32):  0:ChairEng, 1:ChairQA, 2:LaptopBlue, 3:LaptopAmber,
//                   4:LaptopTeal, 5:DesktopPC, 6:DualMonitorL, 7:DualMonitorR,
//                   8:ServerRackTop, 9:ServerRackBot, 10:VCDisplayL, 11:VCDisplayR
//    Row 2 (y=64):  16x16 Emote icons at x=0,16,32,48,64,80:
//                   0:!, 1:..., 2:chat, 3:coffee, 4:check, 5:spark
// ---------------------------------------------------------------------------
function drawPropsAtlas() {
  const buf = new PixelBuffer(384, 128);

  // (0,0) Pokemon Ruby Birch's Lab tiled floor (32x32)
  buf.fillRect(0, 0, 32, 32, '#e8e0cf');
  buf.fillRect(0, 0, 31, 31, '#eee7d8');
  buf.fillRect(1, 1, 14, 14, '#f3ede0');
  buf.fillRect(17, 17, 14, 14, '#f3ede0');
  buf.fillRect(0, 15, 32, 1, '#d8ceb9');
  buf.fillRect(15, 0, 1, 32, '#d8ceb9');
  buf.fillRect(0, 31, 32, 1, '#cfc4ad');
  buf.fillRect(31, 0, 1, 32, '#cfc4ad');

  // (1,0) Potted Plant (x=32)
  {
    const x = 32;
    buf.fillEllipse(x + 16, 29, 9, 3, '#1b1520', 60);
    buf.roundedRect(x + 9, 18, 14, 11, '#b45309');
    buf.fillRect(x + 8, 16, 16, 4, '#d97706');
    buf.fillRect(x + 10, 17, 12, 1, '#fbbf24');
    // Lush GBA leaves
    buf.fillEllipse(x + 16, 11, 9, 7, '#15803d');
    buf.fillEllipse(x + 11, 13, 5, 4, '#16a34a');
    buf.fillEllipse(x + 21, 12, 5, 4, '#22c55e');
    buf.fillEllipse(x + 16, 7, 6, 4, '#4ade80');
    buf.fillRect(x + 14, 6, 3, 2, '#bbf7d0');
  }

  // (2,0) & (3,0) Birch's Lab Bookshelf (x=64 top, x=96 bottom)
  {
    // Top half
    const x = 64;
    buf.outlinedRect(x + 1, 2, 30, 30, '#e2e8f0');
    buf.fillRect(x + 3, 4, 26, 11, '#475569');
    buf.fillRect(x + 3, 18, 26, 11, '#475569');
    const bookColors = ['#ef4444', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4'];
    for (let i = 0; i < 6; i++) {
      buf.fillRect(x + 4 + i * 4, 6, 3, 9, bookColors[i]);
      buf.fillRect(x + 4 + i * 4, 20, 3, 9, bookColors[(i + 2) % 6]);
    }
    // Bottom half
    const bx = 96;
    buf.outlinedRect(bx + 1, 0, 30, 30, '#cbd5e1');
    buf.fillRect(bx + 3, 2, 26, 11, '#334155');
    for (let i = 0; i < 6; i++) {
      buf.fillRect(bx + 4 + i * 4, 4, 3, 9, bookColors[(i + 4) % 6]);
    }
    buf.outlinedRect(bx + 4, 16, 11, 11, '#94a3b8');
    buf.outlinedRect(bx + 17, 16, 11, 11, '#94a3b8');
    buf.fillRect(bx + 8, 20, 3, 2, '#f8fafc');
    buf.fillRect(bx + 21, 20, 3, 2, '#f8fafc');
  }

  // (4,0) & (5,0) Sunny Studio Window (x=128 left, x=160 right)
  for (let side = 0; side < 2; side++) {
    const x = 128 + side * 32;
    buf.outlinedRect(x, 4, 32, 26, '#7dd3fc', '#6b4c35');
    buf.fillRect(x + 2, 6, 28, 10, '#e0f2fe');
    buf.fillRect(x + 2, 16, 28, 12, '#bae6fd');
    // Diagonal sun reflection
    buf.fillRect(x + 6, 8, 6, 3, '#ffffff');
    buf.fillRect(x + 10, 12, 6, 3, '#ffffff');
    buf.fillRect(x + 1, 16, 30, 2, '#6b4c35');
    if (side === 0) buf.fillRect(x + 30, 5, 2, 24, '#6b4c35');
    else buf.fillRect(x, 5, 2, 24, '#6b4c35');
  }

  // (6,0) Espresso / Coffee Machine on Counter (x=192)
  {
    const x = 192;
    buf.outlinedRect(x + 1, 10, 30, 22, '#d6b48c');
    buf.fillRect(x + 2, 11, 28, 4, '#f3e3cc');
    // Red & chrome espresso machine
    buf.roundedRect(x + 6, 2, 20, 17, '#dc2626');
    buf.fillRect(x + 8, 4, 16, 4, '#f87171');
    buf.fillRect(x + 9, 9, 14, 8, '#1e293b');
    buf.fillRect(x + 12, 10, 8, 2, '#94a3b8');
    // Mug sitting on drip tray
    buf.outlinedRect(x + 13, 13, 6, 5, '#ffffff');
    buf.fillRect(x + 14, 14, 4, 1, '#78350f');
    // Power LED
    buf.fillRect(x + 22, 5, 2, 2, '#4ade80');
  }

  // (7,0) Pantry Counter with Snack Jar & Mugs (x=224)
  {
    const x = 224;
    buf.outlinedRect(x + 1, 10, 30, 22, '#d6b48c');
    buf.fillRect(x + 2, 11, 28, 4, '#f3e3cc');
    buf.fillRect(x + 4, 18, 24, 11, '#b68f64');
    // Snack jar
    buf.roundedRect(x + 5, 4, 9, 10, '#fef3c7');
    buf.fillRect(x + 6, 3, 7, 2, '#b45309');
    buf.fillRect(x + 7, 9, 5, 3, '#d97706');
    // Two stacked mugs
    buf.outlinedRect(x + 18, 8, 6, 6, '#38bdf8');
    buf.outlinedRect(x + 23, 9, 6, 5, '#fbbf24');
  }

  // (8,0) Birch's Lab Cardboard Boxes (x=256)
  {
    const x = 256;
    buf.outlinedRect(x + 4, 12, 24, 18, '#d4a359');
    buf.fillRect(x + 5, 13, 22, 5, '#e8c17a');
    buf.fillRect(x + 14, 13, 4, 16, '#fef08a');
    buf.fillRect(x + 5, 21, 22, 2, '#b3823d');
  }

  // Office Chairs (BA, PM, Arch, Eng, QA)
  const chairSpecs = [
    { x: 288, y: 0, main: '#0284c7', hi: '#38bdf8' },
    { x: 320, y: 0, main: '#d97706', hi: '#fbbf24' },
    { x: 352, y: 0, main: '#0d9488', hi: '#5eead4' },
    { x: 0, y: 32, main: '#4f46e5', hi: '#818cf8' },
    { x: 32, y: 32, main: '#db2777', hi: '#f472b6' },
  ];
  for (const ch of chairSpecs) {
    buf.fillEllipse(ch.x + 16, ch.y + 27, 9, 3, '#1b1520', 60);
    buf.roundedRect(ch.x + 8, ch.y + 8, 16, 15, ch.main);
    buf.fillRect(ch.x + 10, ch.y + 10, 12, 5, ch.hi);
    buf.outlinedRect(ch.x + 7, ch.y + 18, 18, 8, ch.main);
    buf.fillRect(ch.x + 14, ch.y + 26, 4, 3, '#334155');
  }

  // Laptops (Blue BA, Amber PM, Teal Arch) at row 1 cols 2,3,4
  const laptopColors = [
    { x: 64, screen: '#38bdf8', code: '#e0f2fe' },
    { x: 96, screen: '#fbbf24', code: '#fef3c7' },
    { x: 128, screen: '#2dd4bf', code: '#ccfbf1' },
  ];
  for (const lp of laptopColors) {
    // Lid / screen
    buf.roundedRect(lp.x + 5, 36, 22, 15, '#1e293b');
    buf.fillRect(lp.x + 7, 38, 18, 11, lp.screen);
    buf.fillRect(lp.x + 9, 40, 10, 2, lp.code);
    buf.fillRect(lp.x + 9, 44, 14, 2, lp.code);
    // Silver keyboard base
    buf.outlinedRect(lp.x + 3, 51, 26, 8, '#cbd5e1');
    buf.fillRect(lp.x + 6, 53, 20, 3, '#64748b');
    buf.fillRect(lp.x + 13, 57, 6, 1, '#94a3b8');
  }

  // (5,1) Desktop PC + Tower (x=160, y=32) — QA / Dev workstation
  {
    const x = 160;
    const y = 32;
    // PC Tower
    buf.outlinedRect(x + 2, y + 6, 9, 20, '#94a3b8');
    buf.fillRect(x + 4, y + 8, 5, 2, '#334155');
    buf.fillRect(x + 4, y + 12, 5, 2, '#334155');
    buf.fillRect(x + 5, y + 21, 2, 2, '#22c55e');
    // Monitor
    buf.roundedRect(x + 12, y + 4, 18, 15, '#1e293b');
    buf.fillRect(x + 14, y + 6, 14, 11, '#0f172a');
    buf.fillRect(x + 19, y + 19, 4, 3, '#475569');
    buf.fillRect(x + 15, y + 22, 12, 2, '#64748b');
    // Keyboard
    buf.outlinedRect(x + 11, y + 25, 19, 5, '#e2e8f0');
  }

  // (6,1) & (7,1) Dual Wide Monitors (x=192, x=224, y=32) — Engineer workstation
  for (let side = 0; side < 2; side++) {
    const x = 192 + side * 32;
    const y = 32;
    buf.roundedRect(x + 2, y + 4, 28, 17, '#0f172a');
    buf.fillRect(x + 4, y + 6, 24, 13, '#1e1b4b');
    buf.fillRect(x + 13, y + 21, 6, 3, '#475569');
    buf.fillRect(x + 9, y + 24, 14, 2, '#64748b');
    if (side === 0) {
      buf.outlinedRect(x + 8, y + 27, 22, 4, '#e2e8f0');
    } else {
      buf.outlinedRect(x + 4, y + 27, 6, 4, '#e2e8f0'); // mouse
    }
  }

  // (8,1) & (9,1) Server Rack (x=256 top, x=288 bottom, y=32)
  {
    const x = 256;
    const y = 32;
    buf.outlinedRect(x + 4, y + 2, 24, 30, '#1e293b');
    for (let r = 0; r < 4; r++) {
      buf.fillRect(x + 6, y + 5 + r * 7, 20, 5, '#0f172a');
      buf.fillRect(x + 8, y + 7 + r * 7, 10, 1, '#475569');
    }
    const bx = 288;
    buf.outlinedRect(bx + 4, y, 24, 28, '#1e293b');
    for (let r = 0; r < 3; r++) {
      buf.fillRect(bx + 6, y + 3 + r * 7, 20, 5, '#0f172a');
      buf.fillRect(bx + 8, y + 5 + r * 7, 10, 1, '#475569');
    }
  }

  // (10,1) & (11,1) Video Conferencing Display (64x32 spanning x=320..384, y=32)
  {
    const x = 320;
    const y = 32;
    // Sleek camera bar on top
    buf.roundedRect(x + 22, y + 1, 20, 5, '#334155');
    buf.fillRect(x + 30, y + 2, 4, 3, '#0ea5e9');
    // Widescreen VC monitor bezel
    buf.roundedRect(x + 4, y + 5, 56, 22, '#0f172a');
    buf.fillRect(x + 7, y + 8, 50, 16, '#1e293b');
    // Stand
    buf.fillRect(x + 28, y + 27, 8, 4, '#475569');
    buf.fillRect(x + 20, y + 30, 24, 2, '#64748b');
  }

  // Row 2 (y=64): 16x16 Emote Bubble Icons (0:!, 1:..., 2:chat, 3:coffee, 4:check, 5:spark)
  const emoteDraw = (idx, drawFn) => {
    const ex = idx * 16;
    const ey = 64;
    // White rounded emote bubble with dark pixel outline
    buf.roundedRect(ex + 1, ey + 1, 14, 12, '#ffffff', OUTLINE);
    buf.fillRect(ex + 7, ey + 13, 2, 2, '#ffffff');
    buf.setPixel(ex + 6, ey + 13, OUTLINE);
    buf.setPixel(ex + 9, ey + 13, OUTLINE);
    buf.fillRect(ex + 7, ey + 15, 2, 1, OUTLINE);
    drawFn(ex, ey);
  };

  // 0: ! (exclamation — handoff / alert)
  emoteDraw(0, (ex, ey) => {
    buf.fillRect(ex + 7, ey + 3, 2, 5, '#ef4444');
    buf.fillRect(ex + 7, ey + 9, 2, 2, '#ef4444');
  });
  // 1: ... (thinking / working)
  emoteDraw(1, (ex, ey) => {
    buf.fillRect(ex + 4, ey + 6, 2, 2, '#3b82f6');
    buf.fillRect(ex + 7, ey + 6, 2, 2, '#3b82f6');
    buf.fillRect(ex + 10, ey + 6, 2, 2, '#3b82f6');
  });
  // 2: chat / VC talking bars
  emoteDraw(2, (ex, ey) => {
    buf.fillRect(ex + 4, ey + 4, 8, 2, '#10b981');
    buf.fillRect(ex + 4, ey + 7, 6, 2, '#10b981');
  });
  // 3: coffee mug
  emoteDraw(3, (ex, ey) => {
    buf.fillRect(ex + 5, ey + 5, 5, 5, '#92400e');
    buf.fillRect(ex + 10, ey + 6, 2, 3, '#92400e');
    buf.fillRect(ex + 6, ey + 3, 1, 1, '#94a3b8');
    buf.fillRect(ex + 8, ey + 3, 1, 1, '#94a3b8');
  });
  // 4: check (done / verified)
  emoteDraw(4, (ex, ey) => {
    buf.fillRect(ex + 4, ey + 7, 2, 2, '#16a34a');
    buf.fillRect(ex + 6, ey + 9, 2, 2, '#16a34a');
    buf.fillRect(ex + 8, ey + 6, 2, 3, '#16a34a');
    buf.fillRect(ex + 10, ey + 4, 2, 2, '#16a34a');
  });
  // 5: spark (coding / active)
  emoteDraw(5, (ex, ey) => {
    buf.fillRect(ex + 7, ey + 3, 2, 8, '#f59e0b');
    buf.fillRect(ex + 4, ey + 6, 8, 2, '#f59e0b');
  });

  writeFileSync(resolve(OUT_DIR, 'studio-tiles.png'), buf.toPngBuffer());
}

generateAgentsSheet();
generatePortraitsSheet();
drawPropsAtlas();
console.log('Generated hi-bit sprite sheets in', OUT_DIR);
