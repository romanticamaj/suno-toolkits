/**
 * The batch, drawn as a level meter: one bar per take on a shared baseline, and the page's one big
 * moving thing.
 *
 * Everything on it is real. A bar's height is that take's length, a bar's existence is the tick
 * list, and its colour is the engine's verdict: a ghost is queued, an accent bar is in transfer, a
 * bar in full ink has been verified on disk. There is no fake byte-level fill, because the engine
 * reports a take when it lands and nothing finer — so "in transfer" moves without claiming a
 * percentage it does not know.
 *
 * Bars have a maximum width and start at the left, so three takes read as three takes and not as
 * three walls. It is deliberately not the audio's waveform, which the page never decodes.
 *
 * The loop only runs while something is settling or moving, and stops itself afterwards, so an
 * idle page burns nothing. `reduced` skips straight to the end state of every animation.
 */

const MAX_BAR_PX = 30;

/** A stable 0–1 from an id, so a take keeps its small height variation between repaints. */
function hash01(id) {
  let h = 2166136261;
  const s = String(id);
  for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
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
 * @param {() => {ghost:string, bad:string, muted:string, flash:string, ink:string, accent:string}} o.colors
 *   re-read per frame, so a theme switch needs no message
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

  const fillFor = (state, c) => ({
    bad: c.bad, queued: c.ghost, skip: c.muted, active: c.accent,
  }[state] || c.ink);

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
      const slot = Math.min(W / n, (MAX_BAR_PX + 4) * dpr);
      const gap = slot > 5 * dpr ? Math.max(dpr, Math.min(slot * 0.2, 4 * dpr)) : Math.min(dpr, slot * 0.2);
      const bw = Math.max(0.5, slot - gap);
      if (sweep >= 0) {
        sweep += dt * 1.15;
        if (sweep > 1.35) sweep = -1;
        else moving = true;
      }

      bars.forEach((b, i) => {
        const s = live.get(b.id);
        const t = n > 1 ? i / (n - 1) : 0.5;
        // A failed take keeps its height, in the queued colour, with a danger cap (drawn below):
        // the length is still a fact about it, and the cap says what happened.
        const target = b.h;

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
          lift = 0.8 + 0.2 * Math.sin(now / 170 + i * 0.9);
          moving = true;
        }
        const swept = sweep >= 0 && Math.abs((sweep - t) / 0.12) < 1;

        const h = Math.min(H, Math.max(2 * dpr, Math.max(0, s.h) * lift * H));
        const x = i * slot;
        ctx.fillStyle = swept ? c.accent : b.state === 'bad' ? c.ghost : fillFor(b.state, c);
        ctx.fillRect(x, H - h, bw, h);
        if (b.state === 'bad') {
          ctx.fillStyle = c.bad;
          ctx.fillRect(x, H - h, bw, Math.min(h, 2 * dpr));
        }
        if (s.flash > 0) {
          ctx.globalAlpha = Math.min(1, s.flash);
          ctx.fillStyle = c.flash;
          ctx.fillRect(x, H - h, bw, h);
          ctx.globalAlpha = 1;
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
