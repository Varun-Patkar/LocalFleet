// Generates a 32x32 PNG favicon from raw pixel data — no external dependencies.
// Geometry mirrors web/public/favicon.svg; every mark stays inside the canvas.
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const OUT = new URL("../web/public/favicon.png", import.meta.url);

const w = 32, h = 32;
// Face is pushed down so the antenna tip clears the top edge.
const faceCx = 16, faceCy = 18.5, faceR = 12.5;
const tipCx = 16, tipCy = 2.5, tipR = 1.8;
const ink = [0x2b, 0x8c, 0xff];
const fill = [0x1e, 0x24, 0x30];

// Build raw pixel rows: filter-byte + RGBA per pixel
const raw = Buffer.alloc(h * (1 + w * 4));
for (let y = 0; y < h; y++) {
  raw[y * (1 + w * 4)] = 0; // filter: none
  for (let x = 0; x < w; x++) {
    const off = y * (1 + w * 4) + 1 + x * 4;
    const put = ([r, g, b]) => {
      raw[off] = r; raw[off + 1] = g; raw[off + 2] = b; raw[off + 3] = 255;
    };
    const px = x + 0.5, py = y + 0.5;
    const d = Math.hypot(px - faceCx, py - faceCy);
    // Face circle
    if (d < faceR) put(fill);
    // Outline ring
    if (d >= faceR - 0.9 && d <= faceR + 0.5) put(ink);
    // Eyes
    if (Math.hypot(px - 11.5, py - 16.5) < 2) put(ink);
    if (Math.hypot(px - 20.5, py - 16.5) < 2) put(ink);
    // Mouth arc
    if (px >= 11.5 && px <= 20.5 && py >= 21 && py <= 25) {
      const my = 22 + 2 * Math.sin(((px - 11.5) / 9) * Math.PI);
      if (Math.abs(py - my) < 0.9) put(ink);
    }
    // Antenna stem
    if (px >= 15.2 && px <= 16.8 && py >= tipCy && py <= 6.5) put(ink);
    // Antenna tip
    if (Math.hypot(px - tipCx, py - tipCy) < tipR) put(ink);
  }
}

// CRC32
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[n] = c;
}
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function u32be(n) { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; }
function pngChunk(type, data) {
  const t = Buffer.from(type);
  const crc = crc32(Buffer.concat([t, data]));
  return Buffer.concat([u32be(data.length), t, data, u32be(crc)]);
}

const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(w, 0);
ihdr.writeUInt32BE(h, 4);
ihdr[8] = 8; // 8-bit depth
ihdr[9] = 6; // RGBA
const compressed = deflateSync(raw);

writeFileSync(
  OUT,
  Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", compressed), pngChunk("IEND", Buffer.alloc(0))]),
);

console.log(`✓ favicon.png generated (32×32 RGBA) → ${OUT.pathname}`);
