#!/usr/bin/env node
// Generates extension/icons/icon{16,32,48,128}.png — a dark disc with a white "W".
//
// Zero dependencies on purpose: the Chrome Web Store listing must be buildable from a
// clean checkout with nothing but Node, and this repo does not take image libraries.
// Deterministic: re-running it byte-for-byte reproduces the same files.
//
// Deliberately NOT a Suno mark (§6 trademark risk). This is the placeholder set; Task
// 6.1 swaps in the final artwork by editing GLYPH below and re-running this script.

import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const OUT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'icons');
const SIZES = [16, 32, 48, 128];

const DISC = [0x1c, 0x1f, 0x27]; // near-black slate; reads on both light and dark toolbars
const INK = [0xff, 0xff, 0xff];

// The glyph, in a 0..1 unit square mapped onto the icon: a polyline "W" plus the stroke
// width, both as fractions of the icon size so every size is the same shape.
const GLYPH = {
  points: [
    [0.22, 0.34],
    [0.37, 0.7],
    [0.5, 0.46],
    [0.63, 0.7],
    [0.78, 0.34],
  ],
  width: 0.1,
};

const SS = 4; // supersampling factor per axis — smooths the disc edge and the diagonals

function distanceToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// Coverage of the two shapes at one supersample point, in unit-square coordinates.
function sample(ux, uy) {
  const inDisc = Math.hypot(ux - 0.5, uy - 0.5) <= 0.5;
  let inGlyph = false;
  const half = GLYPH.width / 2;
  for (let i = 0; i + 1 < GLYPH.points.length && !inGlyph; i++) {
    inGlyph = distanceToSegment(ux, uy, GLYPH.points[i], GLYPH.points[i + 1]) <= half;
  }
  return { inDisc, inGlyph };
}

// 8-bit RGBA, straight (non-premultiplied) alpha, as PNG colour type 6 expects.
function renderRGBA(size) {
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let disc = 0;
      let glyph = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const { inDisc, inGlyph } = sample((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
          if (inDisc) disc++;
          if (inDisc && inGlyph) glyph++;
        }
      }
      const total = SS * SS;
      const alpha = disc / total;
      const inkShare = alpha === 0 ? 0 : glyph / disc;
      const o = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) {
        px[o + c] = Math.round(DISC[c] * (1 - inkShare) + INK[c] * inkShare);
      }
      px[o + 3] = Math.round(alpha * 255);
    }
  }
  return px;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePNG(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: truecolour with alpha
  // 10..12 stay 0: deflate, adaptive filtering, no interlace

  // Filter type 0 (None) on every row — the images are tiny, so the extra bytes are
  // cheaper than making the output depend on a filter heuristic.
  const stride = size * 4;
  const raw = Buffer.alloc(size * (stride + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(OUT_DIR, { recursive: true });
for (const size of SIZES) {
  const file = path.join(OUT_DIR, `icon${size}.png`);
  const png = encodePNG(size, renderRGBA(size));
  writeFileSync(file, png);
  console.log(`wrote ${path.relative(process.cwd(), file)} (${size}x${size}, ${png.length} bytes)`);
}
