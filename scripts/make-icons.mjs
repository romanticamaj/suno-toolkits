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
// The mark is the app's own header logo (extension/app.css #logo): five level-meter bars on
// one baseline, the tallest in the middle and the only one in the accent blue, on a dark
// rounded tile. It is deliberately NOT a Suno mark and not a letterform (§6 trademark risk).
// At 16 and 32 px five bars turn to mush, so those sizes keep the middle three — same tile,
// same accent bar, same silhouette.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ICON_DIR = path.join(ROOT, 'extension', 'icons');
const STORE_DIR = path.join(ROOT, 'extension', 'store');
const SIZES = [16, 32, 48, 128];

// extension/DESIGN.md dark tokens: surface #17181B for the tile, bg #111214 behind the promo
// tile, text #E6E7EA for the bars, accent #4C8DFF for the one bar that carries it.
const TILE = [0x17, 0x18, 0x1b];
const PAGE = [0x11, 0x12, 0x14];
const INK = [0xe6, 0xe7, 0xea];
const ACCENT = [0x4c, 0x8d, 0xff];

// The header logo's bar heights, left to right (app.css #logo i:nth-child scaleY).
const HEIGHTS = [0.45, 0.8, 1, 0.6, 0.3];
const BASE = 0.7; // shared baseline, in the tile's unit square
const TALL = 0.42; // the tallest bar's height

/** The bars for one rendered size, in a 0..1 unit square. */
function glyphFor(size) {
  const idx = size <= 32 ? [1, 2, 3] : [0, 1, 2, 3, 4];
  const w = size <= 32 ? 0.16 : 0.088;
  const gap = size <= 32 ? 0.09 : 0.04;
  const total = idx.length * w + (idx.length - 1) * gap;
  const x0 = 0.5 - total / 2;
  return idx.map((k, n) => ({
    x0: x0 + n * (w + gap),
    x1: x0 + n * (w + gap) + w,
    y0: BASE - TALL * HEIGHTS[k],
    y1: BASE,
    ink: k === 2 ? ACCENT : INK,
  }));
}

// The Web Store asks for a 128px icon whose artwork is 96px with 16px of transparent margin;
// the toolbar sizes use the whole square.
const insetFor = (size) => (size >= 128 ? 16 / 128 : 0);
const TILE_R = 0.24; // tile corner radius, as a share of the tile's side

const BAR_R = 0.03; // corner radius; invisible at 16px, keeps 128px from looking stamped
const SS = 4; // supersampling factor per axis — smooths the tile edge and the bar corners

/** Is (ux,uy) inside this bar, counting its rounded corners? */
function inBar(ux, uy, b) {
  const r = Math.min(BAR_R, (b.x1 - b.x0) / 2, (b.y1 - b.y0) / 2);
  // Distance to the bar's inset rectangle; inside the rounded shape iff that is ≤ r.
  const dx = Math.max(b.x0 + r - ux, 0, ux - (b.x1 - r));
  const dy = Math.max(b.y0 + r - uy, 0, uy - (b.y1 - r));
  return Math.hypot(dx, dy) <= r;
}

/** Is (ux,uy) inside the rounded tile inset by `m` on each side? */
function inTile(ux, uy, m) {
  const side = 1 - 2 * m;
  const r = TILE_R * side;
  const dx = Math.max(m + r - ux, 0, ux - (1 - m - r));
  const dy = Math.max(m + r - uy, 0, uy - (1 - m - r));
  return Math.hypot(dx, dy) <= r;
}

/** Which shapes cover one supersample point, in unit-square coordinates. */
function sample(ux, uy, glyph, m) {
  const inside = inTile(ux, uy, m);
  // Bars are laid out on the tile, so map the point into the tile's own unit square.
  const tx = (ux - m) / (1 - 2 * m);
  const ty = (uy - m) / (1 - 2 * m);
  let bar = -1;
  for (let i = 0; i < glyph.length && bar < 0; i++) if (inBar(tx, ty, glyph[i])) bar = i;
  return { inside, bar };
}

// 8-bit RGBA, straight (non-premultiplied) alpha, as PNG colour type 6 expects.
// The bars are clipped to the disc, so the transparent surround stays truly empty.
function renderRGBA(size) {
  const px = Buffer.alloc(size * size * 4);
  const total = SS * SS;
  const GLYPH = glyphFor(size);
  const m = insetFor(size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let disc = 0;
      const barHits = new Array(GLYPH.length).fill(0);
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const { inside, bar } = sample((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size, GLYPH, m);
          if (!inside) continue;
          disc++;
          if (bar >= 0) barHits[bar]++;
        }
      }
      const o = (y * size + x) * 4;
      // Mix every colour present in this pixel by its share of the covered subsamples, so a
      // pixel straddling two bars (possible at 16px) lands between them instead of on one.
      const discShare = disc === 0 ? 0 : (disc - barHits.reduce((a, b) => a + b, 0)) / disc;
      for (let c = 0; c < 3; c++) {
        let v = TILE[c] * discShare;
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
