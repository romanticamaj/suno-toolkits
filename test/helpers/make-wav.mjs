/**
 * Build real RIFF/WAVE bytes in memory, so the WAV checks can be tested against a file that an
 * audio tool would actually accept rather than against a hand-rolled byte string that only
 * happens to satisfy the code under test.
 *
 * PCM 48 kHz · 16-bit · stereo — the same shape Suno exports, which is what makes the
 * size-versus-duration ratio meaningful. The `LIST`/`INFO`/`ICMT` chunk carries `Suno id=<uuid>`,
 * the stamp the real files carry and the only ground truth for which take a file holds.
 *
 * Test-only helper: it may use whatever it likes, it is never loaded by the extension.
 */

const SAMPLE_RATE = 48000;
const CHANNELS = 2;
const BITS = 16;
const BLOCK_ALIGN = CHANNELS * BITS / 8;      // 4
const BYTE_RATE = SAMPLE_RATE * BLOCK_ALIGN;  // 192000

function ascii(out, off, s) {
  for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i) & 0xff;
}

function u32(out, off, v) {
  out[off] = v & 0xff; out[off + 1] = (v >>> 8) & 0xff;
  out[off + 2] = (v >>> 16) & 0xff; out[off + 3] = (v >>> 24) & 0xff;
}

function u16(out, off, v) {
  out[off] = v & 0xff; out[off + 1] = (v >>> 8) & 0xff;
}

function concat(...parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

/** One RIFF chunk: 4-byte id, 4-byte little-endian length, body, then a pad byte if odd. */
function chunk(id, body) {
  const pad = body.length & 1;
  const out = new Uint8Array(8 + body.length + pad);
  ascii(out, 0, id);
  u32(out, 4, body.length);          // the length field excludes the pad byte — RIFF rule
  out.set(body, 8);
  return out;
}

function fmtBody() {
  const b = new Uint8Array(16);
  u16(b, 0, 1);                      // PCM
  u16(b, 2, CHANNELS);
  u32(b, 4, SAMPLE_RATE);
  u32(b, 8, BYTE_RATE);
  u16(b, 12, BLOCK_ALIGN);
  u16(b, 14, BITS);
  return b;
}

function listBody(clipId) {
  const text = `Suno id=${clipId}\0`;
  const icmt = new Uint8Array(text.length);
  ascii(icmt, 0, text);
  const info = new Uint8Array(4);
  ascii(info, 0, 'INFO');
  return concat(info, chunk('ICMT', icmt));
}

/**
 * @param {object} o
 * @param {number} o.seconds        audio length; the data chunk is that many seconds of silence
 * @param {string|null} o.clipId    uuid to stamp into LIST/INFO/ICMT; null writes no LIST chunk
 * @param {boolean} [o.listAfterData]  put LIST after the data chunk (real files do both)
 * @param {number|null} [o.truncateTo] cut the result to this many bytes, header left intact
 * @returns {Uint8Array}
 */
export function makeWav({ seconds, clipId, listAfterData = false, truncateTo = null }) {
  const dataLen = Math.round(seconds * SAMPLE_RATE) * BLOCK_ALIGN;
  const fmt = chunk('fmt ', fmtBody());
  const list = clipId == null ? new Uint8Array(0) : chunk('LIST', listBody(clipId));
  const data = chunk('data', new Uint8Array(dataLen));
  const body = listAfterData ? concat(fmt, data, list) : concat(fmt, list, data);

  const out = new Uint8Array(12 + body.length);
  ascii(out, 0, 'RIFF');
  u32(out, 4, 4 + body.length);      // "WAVE" + every chunk after it
  ascii(out, 8, 'WAVE');
  out.set(body, 12);
  return truncateTo == null ? out : out.subarray(0, truncateTo);
}
