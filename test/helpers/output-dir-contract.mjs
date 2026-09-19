/**
 * The OutputDir contract, written once and run against every implementation.
 *
 * There are three of them — the in-memory twin (Node), OPFS and the File System Access directory
 * the user picks — and only the first two can be exercised automatically. A contract that lived
 * inside the Node test file would therefore only ever pin the fake, which is the one implementation
 * whose correctness does not matter. So the cases live here, the Node suite imports them, and the
 * E2E suite injects this same source into the extension page and runs it against OPFS.
 *
 * That injection is also why this file has no `import` at the top and takes `verifyWav` as an
 * argument: the E2E side strips `export ` and evaluates the source as an expression inside the
 * page, where a bare specifier would not resolve.
 *
 * Returns rather than asserts, for the same reason: `{ok, failures}` crosses the CDP boundary,
 * a thrown node:assert error does not.
 */

/** Predictable filler: byte i is `(i + seed) & 0xff`, so any slice can be checked by arithmetic. */
export function makeBytes(length, seed = 0) {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = (i + seed) & 0xff;
  return out;
}

/**
 * @param {object} dir  an OutputDir implementation
 * @param {object} o
 * @param {Uint8Array} o.wavBytes  real RIFF/WAVE bytes (test/helpers/make-wav.mjs)
 * @param {number} o.wavSeconds    the duration those bytes claim
 * @param {string} o.clipId        the id stamped into them
 * @param {Function} o.verifyWav   core/wav.mjs's verifyWav, passed in so this file imports nothing
 * @returns {Promise<{ok: boolean, failures: string[]}>}
 */
export async function runContract(dir, { wavBytes, wavSeconds, clipId, verifyWav }) {
  const failures = [];
  const check = (cond, msg) => { if (!cond) failures.push(msg); };
  const eq = (a, b, msg) => check(a === b, `${msg} (got ${a}, want ${b})`);

  const MB = 1024 * 1024;
  const decode = (bytes) => new TextDecoder().decode(bytes);
  const writeAll = async (name, chunks, { abort = false } = {}) => {
    const stream = await dir.writeStream(name);
    const w = stream.getWriter();
    for (const c of chunks) await w.write(c);
    if (abort) await w.abort();
    else await w.close();
  };

  // 1. A name that was never written reads as absent, not as a zero-length file: C7 skips a clip
  //    only when `stat` says there is something to verify, so "missing" and "empty" must differ.
  check((await dir.stat('nope.wav')) === null, 'stat of a file that was never written must be null');

  // 2. Multi-chunk streaming, because a WAV arrives as a stream of network chunks and never as one
  //    buffer, and random access into the result, because verifyWav walks the RIFF chunk list by
  //    offset rather than reading the whole (multi-megabyte) file back.
  await writeAll('big.bin', [makeBytes(MB, 0), makeBytes(MB, MB), makeBytes(MB, 2 * MB)]);
  const big = await dir.stat('big.bin');
  check(big !== null, 'stat after a completed writeStream must not be null');
  if (big) {
    eq(big.size, 3 * MB, 'three 1 MB chunks must land as one 3 MB file');

    const mid = await dir.readAt('big.bin', MB + 5, 16);
    eq(mid.length, 16, 'readAt inside the file returns the requested length');
    for (let j = 0; j < mid.length; j++) {
      if (mid[j] !== ((MB + 5 + j) & 0xff)) {
        failures.push(`readAt across a chunk boundary returned the wrong byte at +${j}`);
        break;
      }
    }

    // A read that runs off the end must come back short, not throw and not zero-pad: verifyWav
    // asks for a fixed-size chunk header near EOF and decides on `length`.
    const tail = await dir.readAt('big.bin', 3 * MB - 8, 100);
    eq(tail.length, 8, 'readAt past EOF must return only the bytes that exist');
  }

  // 3. An aborted write must not damage what is already on disk. `createWritable()` writes to a
  //    swap file and only swaps it in on close(), so an interrupted download leaves the previous
  //    good file untouched — the in-memory twin has to model that or Task 3.4's resume tests would
  //    be green against semantics no real implementation has.
  await writeAll('x.wav', [makeBytes(64, 1)]);
  await writeAll('x.wav', [makeBytes(64, 200)], { abort: true });
  const afterAbort = await dir.stat('x.wav');
  check(afterAbort !== null, 'an aborted write must not remove the previous file');
  if (afterAbort) {
    eq(afterAbort.size, 64, 'an aborted write must not change the previous file size');
    const back = await dir.readAt('x.wav', 0, 4);
    check(back[0] === 1 && back[1] === 2, 'an aborted write must leave the previous content intact');
  }

  // 4. writeText is how sidecars and the result file are written, and both are rewritten in place
  //    as a job progresses. Overwriting with something shorter must truncate: a result file with
  //    the tail of an older, longer run stuck on the end is invalid JSON.
  await dir.writeText('a.json', '{"k":"v"}');
  eq(decode(await dir.readAt('a.json', 0, 9)), '{"k":"v"}', 'writeText content reads back verbatim');
  await dir.writeText('a.json', '{}');
  const short = await dir.stat('a.json');
  eq(short && short.size, 2, 'rewriting with shorter text must truncate, not leave a tail');

  // 5. remove is used to clean up a half-written sidecar, which may or may not be there. Making the
  //    caller guard every call is how a cleanup path ends up swallowing real errors instead.
  await dir.remove('a.json');
  check((await dir.stat('a.json')) === null, 'remove deletes the file');
  let threw = false;
  try { await dir.remove('a.json'); } catch { threw = true; }
  check(!threw, 'removing a file that is not there must not throw');

  // 6. The whole point of readAt's shape: core/wav.mjs must be able to verify a landed file through
  //    it, unchanged. If this passes, the download engine can verify without a second code path.
  await writeAll('t.wav', [wavBytes]);
  const wavStat = await dir.stat('t.wav');
  const v = await verifyWav({
    size: wavStat ? wavStat.size : 0,
    duration: wavSeconds,
    clipId,
    readAt: (off, len) => dir.readAt('t.wav', off, len),
  });
  check(v.ok === true, `verifyWav over readAt must pass (${v.reason || ''})`);
  check(v.idVerified === true, 'verifyWav must find the embedded clip id through readAt');

  return { ok: failures.length === 0, failures };
}
