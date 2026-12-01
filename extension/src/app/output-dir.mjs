/**
 * Where finished files go.
 *
 * §0 principle 3, made concrete: bytes are written into a folder the user picked themselves, or
 * into the browser's origin-private file system. Nothing is uploaded, and the only thing this
 * module persists is the directory handle — never a path string, never a token, never file
 * contents. IndexedDB is used for that single row because a `FileSystemDirectoryHandle` is a
 * structured-cloneable object that `chrome.storage.local` (JSON) cannot hold: dropping it there
 * would store `{}` and the user would be asked to pick a folder on every single launch.
 *
 * §3.3 chose the File System Access API over chrome.downloads for four things only it gives us:
 * skipping a clip that is already downloaded and verified (C7), reading the embedded clip id back
 * out of a landed file (C13), writing into any folder the user names, and streaming a multi-hundred
 * -megabyte WAV without holding it in memory.
 *
 * One interface, three implementations:
 *   HandleOutputDir  — wraps a FileSystemDirectoryHandle; FSA and OPFS are the same API
 *   MemOutputDir     — test/helpers/mem-output-dir.mjs, for node:test
 *
 * Permission is deliberately not assumed to survive a restart. On a chrome-extension:// origin the
 * persistence of an FSA grant is not something the spec promises, so `restoreFsaDir()` reports
 * "needs a gesture" instead of guessing, and the UI offers one button. `requestPermission()` throws
 * outside a user gesture, which is why `regrantFsaDir()` must be called from a click handler and
 * cannot simply be folded into `restoreFsaDir()`.
 */

const DB_NAME = 'wav-exporter';
const STORE = 'handles';
const KEY = 'outDir';

/** The name OPFS shows in the UI — it is not a folder the user can open, and should not look like one. */
export const OPFS_NAME = 'OPFS';

/**
 * The contract, as a base class that refuses to pretend. Every method throws until overridden, so a
 * half-finished implementation fails loudly instead of returning undefined and looking like success.
 */
export class OutputDir {
  /** @returns {string} the folder's display name */
  get name() { throw new Error('OutputDir.name is not implemented'); }

  /** @param {string} fileName @returns {Promise<{size: number}|null>} null when absent */
  async stat(fileName) { throw new Error('OutputDir.stat is not implemented'); }

  /**
   * Random access into a landed file. A read that runs past the end returns a SHORTER array rather
   * than throwing or zero-padding — core/wav.mjs decides on `length`.
   * @returns {Promise<Uint8Array>}
   */
  async readAt(fileName, offset, length) { throw new Error('OutputDir.readAt is not implemented'); }

  /** @returns {Promise<WritableStream>} close() publishes the file; abort() leaves the old one */
  async writeStream(fileName) { throw new Error('OutputDir.writeStream is not implemented'); }

  /** Sidecars and the result file: written whole, overwriting whatever was there. */
  async writeText(fileName, text) { throw new Error('OutputDir.writeText is not implemented'); }

  /** Must not throw when the file is not there — callers use it to clean up a maybe-file. */
  async remove(fileName) { throw new Error('OutputDir.remove is not implemented'); }

  /**
   * A folder inside this one, created if it is not there (the per-workspace project folder).
   * Its `name` is the path the user would recognise, `Parent/Child`.
   * @returns {Promise<OutputDir>}
   */
  async dir(name) { throw new Error('OutputDir.dir is not implemented'); }
}

/** DOMException.name is the only portable way to tell "not there" from a real failure here. */
const isNotFound = (e) => e && e.name === 'NotFoundError';

/**
 * A real directory, whether the user picked it (FSA) or it is the origin-private one (OPFS). Both
 * expose the identical `FileSystemDirectoryHandle` interface, which is exactly why the E2E suite
 * can verify this class against OPFS and trust the FSA path.
 */
export class HandleOutputDir extends OutputDir {
  /**
   * @param {FileSystemDirectoryHandle} handle
   * @param {string} [displayName] overrides handle.name (OPFS's is the empty string)
   */
  constructor(handle, displayName) {
    super();
    this.handle = handle;
    this._name = displayName || handle.name;
  }

  get name() {
    return this._name;
  }

  async stat(fileName) {
    try {
      const fh = await this.handle.getFileHandle(fileName);
      const file = await fh.getFile();
      return { size: file.size };
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  }

  async readAt(fileName, offset, length) {
    const fh = await this.handle.getFileHandle(fileName);
    const file = await fh.getFile();
    // Blob.slice clamps to the end of the file, so a read past EOF comes back short by itself.
    const buf = await file.slice(offset, offset + length).arrayBuffer();
    return new Uint8Array(buf);
  }

  async writeStream(fileName) {
    const fh = await this.handle.getFileHandle(fileName, { create: true });
    // No `keepExistingData`: every write here replaces a whole file, and keeping the old bytes
    // would turn a shorter rewrite into a file with a stale tail — and a resumed download that
    // started over into one with the first attempt's bytes still under the new ones.
    // The returned stream writes to a swap file and only swaps it in on close(), so an aborted or
    // crashed download leaves either the previous good file or nothing — never half a WAV.
    return fh.createWritable();
  }

  async writeText(fileName, text) {
    const w = await this.writeStream(fileName);
    const writer = w.getWriter();
    await writer.write(text);
    await writer.close();
  }

  async dir(name) {
    const sub = await this.handle.getDirectoryHandle(name, { create: true });
    return new HandleOutputDir(sub, this._name ? `${this._name}/${name}` : name);
  }

  async remove(fileName) {
    try {
      await this.handle.removeEntry(fileName);
    } catch (e) {
      // Already gone is the outcome the caller wanted. Anything else is a real problem and rethrows.
      if (!isNotFound(e)) throw e;
    }
  }
}

/** Minimal promise wrapper over the one row we keep. Zero dependencies, and it is all we need. */
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      if (req) {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      } else {
        tx.oncomplete = () => resolve(undefined);
      }
    });
  } finally {
    db.close();
  }
}

const getHandle = () => withStore('readonly', (s) => s.get(KEY));
const putHandle = (h) => withStore('readwrite', (s) => s.put(h, KEY));

/**
 * Ask the user for a folder. Must be called from a user gesture — `showDirectoryPicker()` rejects
 * otherwise. Returns null when the user cancels, which is a normal outcome and not an error.
 * @returns {Promise<HandleOutputDir|null>}
 */
export async function pickFsaDir() {
  let handle;
  try {
    handle = await globalThis.showDirectoryPicker({ mode: 'readwrite' });
  } catch (e) {
    if (e && e.name === 'AbortError') return null;
    throw e;
  }
  await putHandle(handle);
  return new HandleOutputDir(handle);
}

/**
 * The chosen folder from a previous session, if it is still usable right now.
 *
 * Three outcomes, because the user needs three different things told to them: no folder has ever
 * been chosen, one was chosen but the grant no longer holds (a button away), or it is ready.
 * `queryPermission` is used rather than `requestPermission` because this runs at page load, where
 * there is no gesture to spend.
 *
 * @returns {Promise<HandleOutputDir|{needsGesture: true, name: string}|null>}
 */
export async function restoreFsaDir() {
  const handle = await getHandle();
  if (!handle) return null;
  const state = await handle.queryPermission({ mode: 'readwrite' });
  if (state === 'granted') return new HandleOutputDir(handle);
  return { needsGesture: true, name: handle.name };
}

/**
 * Re-ask for the stored folder. MUST be called synchronously from inside a click handler: Chrome
 * ties `requestPermission()` to user activation and rejects it anywhere else, which is the whole
 * reason this is a separate function from `restoreFsaDir`.
 * @returns {Promise<HandleOutputDir|null>} null when the user declines or nothing is stored
 */
export async function regrantFsaDir() {
  const handle = await getHandle();
  if (!handle) return null;
  const state = await handle.requestPermission({ mode: 'readwrite' });
  return state === 'granted' ? new HandleOutputDir(handle) : null;
}

/**
 * The origin-private file system: same handle API, no picker, no permission. Used by the E2E suite
 * so no test can reach the user's real Downloads folder.
 * @returns {Promise<HandleOutputDir>}
 */
export async function opfsDir() {
  const handle = await navigator.storage.getDirectory();
  return new HandleOutputDir(handle, OPFS_NAME);
}

/** Forget the stored folder ("choose another folder"). The files already written stay where they are. */
export async function forgetFsaDir() {
  await withStore('readwrite', (s) => s.delete(KEY));
}
