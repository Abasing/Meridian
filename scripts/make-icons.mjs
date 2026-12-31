// MERIDIAN - scripts/make-icons.mjs
// Generates public/icon-192.png / icon-512.png without any dependency:
// minimal PNG encoder (zlib) + the same geometry as icon.svg.
// Run: node scripts/make-icons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

function crc32(buf) {
  let table = crc32.t;
  if (!table) {
    table = crc32.t = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** Render size×size RGBA, then encode as PNG. */
function makeIcon(size) {
  const px = new Uint8Array(size * size * 4);
  const S = size;
  const lerp = (a, b, t) => a + (b - a) * t;
  // rounded-rect mask
  const r = Math.round(S * 0.125);
  const inRounded = (x, y) => {
    const rx = Math.max(r, Math.min(S - r, x));
    const ry = Math.max(r, Math.min(S - r, y));
    const dx = x - rx, dy = y - ry;
    return dx * dx + dy * dy <= r * r || (x >= r && x <= S - r) || (y >= r && y <= S - r) && (x >= r && x <= S - r);
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      if (!inRounded(x, y)) { px[i + 3] = 0; continue; }
      // vertical gradient #12161f -> #0a0c10
      const t = y / S;
      px[i] = Math.round(lerp(0x12, 0x0a, t));
      px[i + 1] = Math.round(lerp(0x16, 0x0c, t));
      px[i + 2] = Math.round(lerp(0x1f, 0x10, t));
      px[i + 3] = 255;
    }
  }
  // gold "M" road: two peaks, stroke width scales with size
  const put = (x, y, cr, cg, cb) => {
    if (x < 0 || y < 0 || x >= S || y >= S) return;
    const i = (y * S + x) * 4;
    px[i] = cr; px[i + 1] = cg; px[i + 2] = cb; px[i + 3] = 255;
  };
  const strokeW = Math.max(2, Math.round(S * 0.035));
  const drawSeg = (x0, y0, x1, y1) => {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2;
    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 0 : s / steps;
      const cx = lerp(x0, x1, t), cy = lerp(y0, y1, t);
      for (let dy = 0; dy < strokeW; dy++)
        for (let dx = 0; dx < strokeW; dx++)
          put(Math.round(cx + dx), Math.round(cy + dy), 0xe0, 0xa1, 0x3a);
    }
  };
  const u = S / 512; // svg coordinate scale
  drawSeg(120 * u, 416 * u, 256 * u, 96 * u);
  drawSeg(256 * u, 96 * u, 392 * u, 416 * u);
  // dash gaps: punch background holes along the center line
  const dash = (y) => {
    const cx = 256 * u;
    for (let dy = 0; dy < 34 * u; dy++)
      for (let dx = 0; dx < 16 * u; dx++)
        put(Math.round(cx + dx), Math.round(y * u + dy), Math.round(lerp(0x12, 0x0a, (y * u + dy) / S)), Math.round(lerp(0x16, 0x0c, (y * u + dy) / S)), Math.round(lerp(0x1f, 0x10, (y * u + dy) / S)));
  };
  for (const yy of [230, 298, 366]) dash(yy);
  // circle at the peak
  const cx = 256 * u, cy = 80 * u, cr = 26 * u, cw = Math.max(2, 7 * u);
  for (let y = Math.floor(cy - cr - cw); y <= cy + cr + cw; y++) {
    for (let x = Math.floor(cx - cr - cw); x <= cx + cr + cw; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (Math.abs(d - cr) <= cw) put(x, y, 0xe0, 0xa1, 0x3a);
    }
  }
  // encode PNG
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(S * (S * 4 + 1));
  for (let y = 0; y < S; y++) {
    raw[y * (S * 4 + 1)] = 0; // filter none
    Buffer.from(px.buffer, y * S * 4, S * 4).copy(raw, y * (S * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

writeFileSync(new URL('../public/icon-192.png', import.meta.url), makeIcon(192));
writeFileSync(new URL('../public/icon-512.png', import.meta.url), makeIcon(512));
writeFileSync(new URL('../src-tauri/app-icon.png', import.meta.url), makeIcon(1024));
console.log('icons written: public/icon-192.png, public/icon-512.png');
