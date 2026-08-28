// Generates a 32x32 PNG favicon from raw pixel data — no external dependencies.
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const w = 32, h = 32;
// Build raw pixel rows: filter-byte + RGBA per pixel
const raw = Buffer.alloc(h * (1 + w * 4));
for (let y = 0; y < h; y++) {
  raw[y * (1 + w * 4)] = 0; // filter: none
  for (let x = 0; x < w; x++) {
    const off = y * (1 + w * 4) + 1 + x * 4;
    const dx = x - 15.5, dy = y - 15.5;
    const d = Math.sqrt(dx * dx + dy * dy);
    // Face circle
    if (d < 14) {
      raw[off] = 0x1e; raw[off + 1] = 0x24; raw[off + 2] = 0x30; raw[off + 3] = 255;
    }
    // Outline ring
    if (d >= 13.2 && d <= 14.5) {
      raw[off] = 0x2b; raw[off + 1] = 0x8c; raw[off + 2] = 0xff; raw[off + 3] = 255;
    }
    // Left eye
    if (Math.sqrt((x - 11) ** 2 + (y - 14) ** 2) < 2.2) {
      raw[off] = 0x2b; raw[off + 1] = 0x8c; raw[off + 2] = 0xff; raw[off + 3] = 255;
    }
    // Right eye
    if (Math.sqrt((x - 21) ** 2 + (y - 14) ** 2) < 2.2) {
      raw[off] = 0x2b; raw[off + 1] = 0x8c; raw[off + 2] = 0xff; raw[off + 3] = 255;
    }
    // Mouth arc
    if (x >= 11 && x <= 21 && y >= 19 && y <= 22) {
      const my = 20 + 2 * Math.sin(((x - 11) / 10) * Math.PI);
      if (Math.abs(y - my) < 0.9) {
        raw[off] = 0x2b; raw[off + 1] = 0x8c; raw[off + 2] = 0xff; raw[off + 3] = 255;
      }
    }
    // Antenna line
    if (x >= 15 && x <= 16 && y >= 0 && y <= 4) {
      raw[off] = 0x2b; raw[off + 1] = 0x8c; raw[off + 2] = 0xff; raw[off + 3] = 255;
    }
    // Antenna tip
    if (Math.sqrt((x - 16) ** 2 + y ** 2) < 1.5) {
      raw[off] = 0x2b; raw[off + 1] = 0x8c; raw[off + 2] = 0xff; raw[off + 3] = 255;
    }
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
  "web/public/favicon.png",
  Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", compressed), pngChunk("IEND", Buffer.alloc(0))]),
);

console.log("✓ favicon.png generated (32×32 RGBA)");
