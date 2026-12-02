// Generates the PPSC PNG icons (no external deps): a rounded navy tile with a
// violet→cyan gradient "terminal chevron + bar" glyph. Writes public/icons/*.png.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(root, 'public/icons');
mkdirSync(outDir, { recursive: true });

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y, size);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const lerp = (a, b, t) => Math.round(a + (b - a) * t);
function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pixel(x, y, s) {
  // normalised coordinates with supersampling for anti-aliasing
  let acc = [0, 0, 0, 0];
  const n = 4;
  for (let sy = 0; sy < n; sy++) for (let sx = 0; sx < n; sx++) {
    const u = (x + (sx + 0.5) / n) / s, v = (y + (sy + 0.5) / n) / s;
    const r = 0.2; // corner radius
    const cx = Math.min(Math.max(u, r), 1 - r), cy = Math.min(Math.max(v, r), 1 - r);
    if (Math.hypot(u - cx, v - cy) > r) continue;
    let col = [lerp(17, 11, v), lerp(22, 15, v), lerp(44, 30, v), 255]; // navy tile
    const w = 0.075;
    const chevron = Math.min(distToSegment(u, v, 0.26, 0.3, 0.48, 0.5), distToSegment(u, v, 0.48, 0.5, 0.26, 0.7));
    const bar = distToSegment(u, v, 0.56, 0.7, 0.76, 0.7);
    if (chevron < w || bar < w) {
      const t = Math.min(1, Math.max(0, (u - 0.2) / 0.6));
      col = [lerp(139, 34, t), lerp(92, 211, t), lerp(246, 238, t), 255]; // violet → cyan
    }
    acc = acc.map((a, i) => a + col[i]);
  }
  return acc.map((a) => Math.round(a / (n * n)));
}

for (const size of [16, 32, 48, 128]) {
  writeFileSync(resolve(outDir, `icon${size}.png`), png(size, pixel));
}
console.log('PPSC icons generated in public/icons');
