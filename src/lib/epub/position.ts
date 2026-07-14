/* ============================================================
   Reading-position mapping: char offset <-> on-screen geometry.

   The persisted location is a character offset into the section's text
   content (same coordinate system as highlight anchors in anchor.ts).
   It is layout-independent: it survives font size, column width, window
   size and paged<->scroll changes. On restore, the offset is mapped back
   to a page (paged) or a scrollTop (scroll) in the CURRENT layout.
   ============================================================ */

/** Range covering one character at `offset` (or collapsed at the very end). */
function rangeAtOffset(root: HTMLElement, offset: number): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let acc = 0;
  let last: Text | null = null;
  let node = walker.nextNode() as Text | null;
  while (node) {
    const len = node.data.length;
    if (offset < acc + len) {
      const r = document.createRange();
      r.setStart(node, offset - acc);
      r.setEnd(node, Math.min(offset - acc + 1, len));
      return r;
    }
    acc += len;
    last = node;
    node = walker.nextNode() as Text | null;
  }
  if (!last) return null;
  const r = document.createRange();
  r.setStart(last, last.data.length);
  r.setEnd(last, last.data.length);
  return r;
}

function rectAtOffset(root: HTMLElement, offset: number): DOMRect | null {
  const r = rangeAtOffset(root, offset);
  if (!r) return null;
  const rects = r.getClientRects();
  return rects.length ? rects[0] : r.getBoundingClientRect();
}

/** Which page (0-based) the character at `offset` falls on, in the current
 *  paged layout. Uses positions relative to the content element, so the
 *  page-turn translateX cancels out. */
export function pageOfOffset(root: HTMLElement, offset: number, step: number): number {
  const rect = rectAtOffset(root, offset);
  if (!rect) return 0;
  const x = rect.left - root.getBoundingClientRect().left;
  return Math.max(0, Math.floor((x + 1) / step));
}

/** Y of the character at `offset` relative to the top of the scroll column. */
export function yOfOffset(root: HTMLElement, offset: number): number {
  const rect = rectAtOffset(root, offset);
  if (!rect) return 0;
  return rect.top - root.getBoundingClientRect().top;
}

/** Smallest offset in [0, total) satisfying a monotonic predicate
 *  (false…false true…true). Returns undefined when nothing satisfies it. */
function lowerBound(total: number, pred: (offset: number) => boolean): number | undefined {
  if (total <= 0 || !pred(total - 1)) return undefined;
  let lo = 0, hi = total - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pred(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** Offset of the first character visible on `page` (paged mode). */
export function firstOffsetOfPage(root: HTMLElement, page: number, step: number): number | undefined {
  const total = (root.textContent || '').length;
  return lowerBound(total, (off) => pageOfOffset(root, off, step) >= page);
}

/** Offset of the first character at/below `scrollTop` (scroll mode). */
export function firstOffsetAtScroll(root: HTMLElement, scrollTop: number): number | undefined {
  const total = (root.textContent || '').length;
  return lowerBound(total, (off) => yOfOffset(root, off) >= scrollTop - 2);
}
