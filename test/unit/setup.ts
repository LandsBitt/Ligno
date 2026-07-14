/* jsdom gaps used by the EPUB parser. */

// jsdom has no createObjectURL; the parser calls it for images/covers.
if (typeof URL.createObjectURL !== 'function') {
  let n = 0;
  URL.createObjectURL = () => `blob:vitest-${++n}`;
  URL.revokeObjectURL = () => {};
}

// CSS.escape (used to query fragment ids) may be missing.
const g = globalThis as { CSS?: { escape?: (s: string) => string } };
if (!g.CSS) g.CSS = {};
if (typeof g.CSS.escape !== 'function') {
  g.CSS.escape = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, (c) => '\\' + c);
}
