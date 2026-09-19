#!/usr/bin/env node
// Generates the extension's icon set and the Web Store promo tile.
//
//   node scripts/make-icons.mjs            # extension/icons/icon{16,32,48,128}.png
//   node scripts/make-icons.mjs --promo    # ...and extension/store/promo-440x280.png
//
// Zero dependencies on purpose: the Chrome Web Store listing must be buildable from a
// clean checkout with nothing but Node, and this repo does not take image libraries.
// Deterministic: re-running it byte-for-byte reproduces the same files.
//
// The mark is three level-meter bars on a dark disc — the tallest in the middle, the
// right-hand one in the chinagraph yellow the UI spends on the human's own choices
// (extension/DESIGN.md). It is deliberately NOT a Suno mark and deliberately not a
// letterform: §6 trademark risk on one side, and on the other, three bars survive being
// drawn 16 pixels wide, which is the size that decides whether a toolbar icon reads.

import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ICON_DIR = path.join(ROOT, 'extension', 'icons');
const STORE_DIR = path.join(ROOT, 'extension', 'store');
const SIZES = [16, 32, 48, 128];

// extension/DESIGN.md: panel #161F2B for the disc, page #0F1620 behind the promo tile,
// text #E6EDF6 for the bars, accent #F2C14E for the one bar that carries it.
const DISC = [0x16, 0x1f, 0x2b];
const PAGE = [0x0f, 0x16, 0x20];
const INK = [0xe6, 0xed, 0xf6];
const ACCENT = [0xf2, 0xc1, 0x4e];

// The glyph, in a 0..1 unit square mapped onto the icon, so every size is the same shape.
// Bars are 0.16 wide with 0.09 gaps — at 16px that is a 2.6px bar and a 1.4px gap, which
// is the whole reason the proportions are this coarse. They share a baseline at 0.72.
const BAR_R = 0.035; // corner radius; invisible at 16px, keeps 128px from looking stamped
const GLYPH = [
  { x0: 0.17, x1: 0.33, y0: 0.38, y1: 0.72, ink: INK },
  { x0: 0.42, x1: 0.58, y0: 0.26, y1: 0.72, ink: INK },
  { x0: 0.67, x1: 0.83, y0: 0.44, y1: 0.72, ink: ACCENT },
];

const SS = 4; // supersampling factor per axis — smooths the disc edge and the bar corners

/** Is (ux,uy) inside this bar, counting its rounded corners? */
function inBar(ux, uy, b) {
  const r = Math.min(BAR_R, (b.x1 - b.x0) / 2, (b.y1 - b.y0) / 2);
  // Distance to the bar's inset rectangle; inside the rounded shape iff that is ≤ r.
  const dx = Math.max(b.x0 + r - ux, 0, ux - (b.x1 - r));
  const dy = Math.max(b.y0 + r - uy, 0, uy - (b.y1 - r));
  return Math.hypot(dx, dy) <= r;
}

/** Which shapes cover one supersample point, in unit-square coordinates. */
function sample(ux, uy) {
  const inDisc = Math.hypot(ux - 0.5, uy - 0.5) <= 0.5;
  let bar = -1;
  for (let i = 0; i < GLYPH.length && bar < 0; i++) if (inBar(ux, uy, GLYPH[i])) bar = i;
  return { inDisc, bar };
}

// 8-bit RGBA, straight (non-premultiplied) alpha, as PNG colour type 6 expects.
// The bars are clipped to the disc, so the transparent surround stays truly empty.
function renderRGBA(size) {
  const px = Buffer.alloc(size * size * 4);
  const total = SS * SS;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let disc = 0;
      const barHits = new Array(GLYPH.length).fill(0);
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const { inDisc, bar } = sample((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
          if (!inDisc) continue;
          disc++;
          if (bar >= 0) barHits[bar]++;
        }
      }
      const o = (y * size + x) * 4;
      // Mix every colour present in this pixel by its share of the covered subsamples, so a
      // pixel straddling two bars (possible at 16px) lands between them instead of on one.
      const discShare = disc === 0 ? 0 : (disc - barHits.reduce((a, b) => a + b, 0)) / disc;
      for (let c = 0; c < 3; c++) {
        let v = DISC[c] * discShare;
        for (let i = 0; i < GLYPH.length; i++) v += GLYPH[i].ink[c] * (disc === 0 ? 0 : barHits[i] / disc);
        px[o + c] = Math.round(v);
      }
      px[o + 3] = Math.round((disc / total) * 255);
    }
  }
  return px;
}

/**
 * The 440×280 small promo tile: the page colour, the icon rendered large and centred, and
 * nothing else. No text — a pixel-drawn wordmark would look like one, and the site owner
 * sets the listing copy in whatever tool he likes, over this, where it belongs.
 */
function renderPromoRGBA(w, h, glyphSize) {
  const px = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    px[i * 4] = PAGE[0];
    px[i * 4 + 1] = PAGE[1];
    px[i * 4 + 2] = PAGE[2];
    px[i * 4 + 3] = 255;
  }
  const glyph = renderRGBA(glyphSize);
  const ox = Math.round((w - glyphSize) / 2);
  const oy = Math.round((h - glyphSize) / 2);
  for (let y = 0; y < glyphSize; y++) {
    for (let x = 0; x < glyphSize; x++) {
      const s = (y * glyphSize + x) * 4;
      const a = glyph[s + 3] / 255;
      if (a === 0) continue;
      const d = ((oy + y) * w + ox + x) * 4;
      for (let c = 0; c < 3; c++) px[d + c] = Math.round(glyph[s + c] * a + px[d + c] * (1 - a));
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

function encodePNG(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: truecolour with alpha
  // 10..12 stay 0: deflate, adaptive filtering, no interlace

  // Filter type 0 (None) on every row — the images are tiny, so the extra bytes are
  // cheaper than making the output depend on a filter heuristic.
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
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

function write(file, width, height, rgba) {
  const png = encodePNG(width, height, rgba);
  writeFileSync(file, png);
  console.log(`wrote ${path.relative(process.cwd(), file)} (${width}x${height}, ${png.length} bytes)`);
}

mkdirSync(ICON_DIR, { recursive: true });
for (const size of SIZES) write(path.join(ICON_DIR, `icon${size}.png`), size, size, renderRGBA(size));

if (process.argv.includes('--promo')) {
  mkdirSync(STORE_DIR, { recursive: true });
  write(path.join(STORE_DIR, 'promo-440x280.png'), 440, 280, renderPromoRGBA(440, 280, 160));
}
