/**
 * An OutputDir that keeps everything in a Map, so the download engine (Task 3.4) can be tested
 * under plain node:test with no browser, no picker and no disk.
 *
 * It is a twin, not a stub: the semantics that matter are copied from the real thing rather than
 * simplified. Most importantly `writeStream` buffers and only publishes into the Map on `close()`,
 * because `FileSystemFileHandle.createWritable()` writes to a swap file and swaps it in atomically
 * — an aborted write leaves the previous file exactly as it was. An engine tested against a fake
 * that truncated on open would pass here and corrupt real files.
 *
 * Test-only: it may use whatever it likes, it is never loaded by the extension.
 */
import { OutputDir } from '../../extension/src/app/output-dir.mjs';

export class MemOutputDir extends OutputDir {
  constructor(name = 'memory') {
    super();
    this._name = name;
    /** @type {Map<string, Uint8Array>} */
    this.files = new Map();
  }

  get name() {
    return this._name;
  }

  async stat(fileName) {
    const b = this.files.get(fileName);
    return b ? { size: b.length } : null;
  }

  async readAt(fileName, offset, length) {
    const b = this.files.get(fileName);
    if (!b) throw new Error(`no such file: ${fileName}`);
    // slice() clamps to the end of the array, which is the short-read behaviour a Blob slice has.
    return b.slice(offset, Math.min(offset + length, b.length));
  }

  async writeStream(fileName) {
    const chunks = [];
    const files = this.files;
    return new WritableStream({
      write(chunk) {
        chunks.push(chunk instanceof Uint8Array ? chunk : new TextEncoder().encode(String(chunk)));
      },
      close() {
        let total = 0;
        for (const c of chunks) total += c.length;
        const out = new Uint8Array(total);
        let off = 0;
        for (const c of chunks) { out.set(c, off); off += c.length; }
        files.set(fileName, out);
      },
      abort() {
        // The swap file is thrown away; whatever was under this name stays.
        chunks.length = 0;
      },
    });
  }

  async writeText(fileName, text) {
    this.files.set(fileName, new TextEncoder().encode(text));
  }

  async remove(fileName) {
    this.files.delete(fileName);
  }

  /** Same contract as HandleOutputDir.dir: created on first use, the same folder every time. */
  async dir(name) {
    if (!this.dirs) this.dirs = new Map();
    if (!this.dirs.has(name)) this.dirs.set(name, new MemOutputDir(`${this._name}/${name}`));
    return this.dirs.get(name);
  }
}
