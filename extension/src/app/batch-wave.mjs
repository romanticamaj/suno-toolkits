/**
 * The batch, drawn as a waveform: one mirrored bar per take, and the page's one big moving thing.
 *
 * Everything on it is real. A bar's height is that take's length, a bar's existence is the tick
 * list, and its colour is the engine's verdict: a ghost is queued, a moving bar is in transfer, a
 * full spectrum bar has been verified on disk. There is no fake byte-level fill, because the engine
 * reports a take when it lands and nothing finer — so "in transfer" moves without claiming a
 * percentage it does not know.
 *
 * The one decorative thing is the texture inside a take: a wide bar is drawn as a bundle of thin
 * strokes under the same envelope, seeded from the id. It is not the audio's waveform, which the
 * page never decodes; the outline is the data and the strokes are only how it is inked.
 *
 * The spectrum is a spectrogram's heat ramp, which is why it runs indigo to pale gold and not
 * through a brand gradient: it is the colour map people who look at audio already read.
 *
 * The loop only runs while something is settling or moving, and stops itself afterwards, so an
 * idle page burns nothing. `reduced` skips straight to the end state of every animation.
 */

const RAMP = [[75, 47, 176], [181, 47, 160], [242, 85, 90], [255, 158, 69], [255, 217, 122]];

/** @param {number} t 0–1 along the ramp */
export function rampAt(t) {
  const x = Math.min(0.9999, Math.max(0, t)) * (RAMP.length - 1);
  const i = Math.floor(x);
  const f = x - i;
  return RAMP[i].map((v, k) => Math.round(v + (RAMP[i + 1][k] - v) * f));
}

/** A stable 0–1 from an id, so a take keeps its small height variation between repaints. */
function hash01(id) {
  let h = 2166136261;
  const s = String(id);
  for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

/** The bundle's shape at position u (0–1): tapered at both ends, uneven in between, stable per take. */
function texture(seed, u, j) {
  const taper = Math.min(1, 0.35 + Math.sin(u * Math.PI) * 1.1);
  const grain = 0.62 + 0.38 * Math.abs(Math.sin(seed * 61 + j * 1.73) * 0.6 + Math.sin(seed * 97 + j * 0.61) * 0.4);
  return taper * grain;
}

/** Heights use the workspace's own range: 3:02 against 3:10 should still read as different. */
export function barHeights(bars) {
  const durs = bars.map((b) => b.dur || 0);
  const lo = Math.min(...durs);
  const hi = Math.max(...durs);
  return bars.map((b) => {
    const base = hi > lo ? 0.42 + 0.5 * (((b.dur || 0) - lo) / (hi - lo)) : 0.68;
    return Math.min(1, base + (hash01(b.id) - 0.5) * 0.16);
  });
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} o
 * @param {(fn: FrameRequestCallback) => number} o.raf
 * @param {boolean} o.reduced
 * @param {() => {ghost:string, bad:string, muted:string, flash:string}} o.colors re-read per frame,
 *   so a theme switch needs no message
 */
export function createWave(canvas, { raf, reduced, colors }) {
  const ctx = canvas.getContext('2d');
  /** id → the animated state of that bar. A Map so a bar keeps its motion across re-selection. */
  let bars = [];
  const live = new Map();
  let running = false;
  let sweep = -1;
  let last = 0;

  function resize() {
    const dpr = Math.min(2, canvas.ownerDocument.defaultView.devicePixelRatio || 1);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (w && h && (canvas.width !== w || canvas.height !== h)) {
      canvas.width = w;
      canvas.height = h;
    }
    return dpr;
  }

  function rounded(x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
    ctx.fill();
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    const dpr = resize();
    const W = canvas.width;
    const H = canvas.height;
    const c = colors();
    ctx.clearRect(0, 0, W, H);

    const n = bars.length;
    let moving = false;
    if (n && W) {
      const slot = W / n;
      const gap = slot > 6 * dpr ? Math.max(dpr, slot * 0.24) : Math.min(dpr, slot * 0.2);
      const bw = Math.max(0.5, slot - gap);
      const mid = H / 2;
      const maxH = H - 2 * dpr;
      if (sweep >= 0) {
        sweep += dt * 1.15;
        if (sweep > 1.35) sweep = -1;
        else moving = true;
      }

      bars.forEach((b, i) => {
        const s = live.get(b.id);
        const t = n > 1 ? i / (n - 1) : 0.5;
        const target = b.state === 'bad' ? b.h * 0.34 : b.h;

        // A slightly under-damped spring: a landed bar overshoots a little, then sits.
        if (reduced) {
          s.h = target;
          s.v = 0;
          s.flash = 0;
        } else {
          s.v += ((target - s.h) * 170 - s.v * 15) * dt;
          s.h += s.v * dt;
          s.flash = Math.max(0, s.flash - dt * 1.9);
          if (Math.abs(s.v) > 0.004 || Math.abs(target - s.h) > 0.002 || s.flash > 0) moving = true;
        }

        let lift = 1;
        if (b.state === 'active' && !reduced) {
          lift = 0.78 + 0.22 * Math.sin(now / 170 + i * 0.9);
          moving = true;
        }
        if (sweep >= 0) {
          const d = (sweep - t) / 0.16;
          if (Math.abs(d) < 1) lift += 0.26 * Math.cos((d * Math.PI) / 2);
        }

        const h = Math.max(2 * dpr, Math.max(0, s.h) * lift * maxH);
        const x = i * slot + gap / 2;
        const seed = hash01(b.id) + 0.01;
        const stroke = 2 * dpr;
        const pitch = 3.5 * dpr;
        const strokes = Math.max(1, Math.floor(bw / pitch));
        const w = strokes === 1 ? bw : stroke;
        const step = strokes === 1 ? 0 : (bw - w) / (strokes - 1);

        for (let j = 0; j < strokes; j += 1) {
          const u = strokes === 1 ? 0.5 : j / (strokes - 1);
          const sx = x + j * step;
          let dance = 1;
          if (b.state === 'active' && !reduced) dance = 0.72 + 0.28 * Math.sin(now / 120 + j * 0.8 + i);
          const sh = strokes === 1 ? h : Math.max(2 * dpr, h * texture(seed, u, j) * dance);
          const [r, g, bl] = rampAt((i + u) / n);
          if (b.state === 'bad') ctx.fillStyle = c.bad;
          else if (b.state === 'queued') ctx.fillStyle = c.ghost;
          else if (b.state === 'skip') ctx.fillStyle = c.muted;
          else if (b.state === 'idle') ctx.fillStyle = `rgba(${r},${g},${bl},0.85)`;
          else ctx.fillStyle = `rgb(${r},${g},${bl})`;
          rounded(sx, mid - sh / 2, w, sh, dpr);
          if (s.flash > 0) {
            ctx.globalAlpha = Math.min(1, s.flash);
            ctx.fillStyle = c.flash;
            rounded(sx, mid - sh / 2, w, sh, dpr);
            ctx.globalAlpha = 1;
          }
        }
      });
    }

    if (moving) raf(frame);
    else running = false;
  }

  function kick() {
    if (running) return;
    running = true;
    last = 0;
    raf(frame);
  }

  return {
    /**
     * @param {{id:string, dur:number, state:'idle'|'queued'|'active'|'ok'|'bad'|'skip'}[]} next
     * A bar that has just turned `ok` flashes; a bar that is new grows from the centre line.
     */
    set(next) {
      const heights = barHeights(next);
      bars = next.map((b, i) => ({ ...b, h: heights[i] }));
      const keep = new Set(bars.map((b) => b.id));
      for (const id of live.keys()) if (!keep.has(id)) live.delete(id);
      for (const b of bars) {
        const s = live.get(b.id);
        if (!s) live.set(b.id, { h: reduced ? b.h : 0, v: 0, flash: 0, state: b.state });
        else {
          if (b.state === 'ok' && s.state !== 'ok') {
            s.flash = 1;
            s.v += 2.6;
          }
          s.state = b.state;
        }
      }
      kick();
    },
    /** One pass of light across the whole batch, for the moment a run finishes clean. */
    celebrate() {
      if (reduced) return;
      sweep = 0;
      kick();
    },
    redraw: kick,
  };
}
