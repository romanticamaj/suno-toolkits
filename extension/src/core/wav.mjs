/**
 * WAV verification — pure, environment-neutral.
 *
 * Extracted from skills/suno-download/scripts/download.mjs (verifyWav / readEmbeddedId). The
 * original opened a file descriptor; here every byte arrives through an injected `readAt`, so the
 * same logic runs over a local file in the Node runner and over a Blob slice in the extension.
 *
 * Two failures hide behind a healthy-looking file:
 *   - a truncated download keeps its RIFF header and plays for a few seconds — size against the
 *     clip's known duration catches that;
 *   - the WRONG take under this name (two takes of one title often differ by <3 % in length, so
 *     size alone passes) — Suno stamps every WAV with `ICMT: … id=<clip id>`, and that embedded
 *     id must equal the clip we meant. It is the ground truth for what a file actually is.
 */
import { BYTES_PER_SEC, WAV_HEADER } from './constants.mjs';
import { fmtDur } from './naming.mjs';

const MB = n => (n / 1e6).toFixed(1) + 'MB';

/** Latin-1 decode of a byte range — WAV chunk ids and INFO text are both single-byte. */
function latin1(bytes, from = 0, to = bytes.length) {
  let s = '';
  for (let i = from; i < to; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

function u32le(bytes, off) {
  return (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) >>> 0;
}

/**
 * The cheap checks, in the order that makes a bad file fail for the clearest reason.
 *
 * @param {{size:number, duration:number, head4:Uint8Array}} o  head4 = the first 4 bytes
 * @returns {{ok:true}|{ok:false, reason:string}}
 */
export function checkWavSize({ size, duration, head4 }) {
  if (size < 100000) return { ok: false, reason: `too small (${size} bytes)` };
  if (!head4 || head4.length < 4 || latin1(head4, 0, 4) !== 'RIFF') {
    return { ok: false, reason: 'not a RIFF/WAV file' };
  }
  if (duration > 0) {
    const expected = duration * BYTES_PER_SEC + WAV_HEADER;
    const ratio = size / expected;
    if (ratio < 0.97 || ratio > 1.05) {
      return { ok: false, reason: `size ${MB(size)} vs expected ${MB(expected)} for ${fmtDur(duration)} — truncated?` };
    }
  }
  return { ok: true };
}

/**
 * The clip id Suno writes into the WAV's LIST/INFO `ICMT` chunk, or null if there is none.
 *
 * Walks the RIFF chunk list rather than scanning the file: the LIST chunk may sit before OR after
 * the (multi-megabyte) data chunk, and a blind scan of the whole file is not an option when the
 * bytes come over an injected reader.
 *
 * @param {(off:number, len:number) => Uint8Array|Promise<Uint8Array>} readAt
 * @param {number} size  total byte length
 */
export async function readEmbeddedId(readAt, size) {
  const hdr = await readAt(0, 12);
  if (!hdr || hdr.length < 12) return null;
  if (latin1(hdr, 0, 4) !== 'RIFF' || latin1(hdr, 8, 12) !== 'WAVE') return null;
  let off = 12;
  while (off + 8 <= size) {
    const h = await readAt(off, 8);
    if (!h || h.length < 8) return null;
    const id = latin1(h, 0, 4);
    const len = u32le(h, 4);
    if (id === 'LIST') {
      const buf = await readAt(off + 8, Math.min(len, 65536));
      const m = latin1(buf).match(/id=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/);
      if (m) return m[1];
    }
    // `len & 1`: a RIFF chunk body is padded to an even length, and the pad byte is NOT counted
    // in the length field. Forgetting it puts every later chunk one byte out of alignment.
    off += 8 + len + (len & 1);
  }
  return null;
}

/**
 * Full check for one landed file. Reasons are carried over verbatim from the Node runner so the
 * two report the same thing about the same file.
 *
 * @returns {{ok:boolean, size:number, reason?:string, idVerified:boolean}}
 */
export async function verifyWav({ size, duration, clipId, readAt }) {
  const head4 = await readAt(0, 4);
  const basic = checkWavSize({ size, duration, head4 });
  if (!basic.ok) return { ok: false, size, reason: basic.reason, idVerified: false };

  const embedded = await readEmbeddedId(readAt, size);
  if (embedded && clipId && embedded !== clipId) {
    return {
      ok: false, size, idVerified: false,
      reason: `embedded clip id ${embedded.slice(0, 8)}… is not ${String(clipId).slice(0, 8)}… — a different take is under this name`,
    };
  }
  return { ok: true, size, idVerified: !!embedded };
}
