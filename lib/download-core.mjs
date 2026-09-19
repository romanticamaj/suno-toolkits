// The real code lives inside extension/ — Chrome can only load files from the extension root, so
// that is the one location that needs no copy, no build step, and cannot drift. This is a shim.
export * from '../extension/src/core/download-core.mjs';
