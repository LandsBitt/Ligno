/* ============================================================
   Text-offset anchoring for highlights.

   A highlight is anchored by character offsets into a section's text
   content (start/end), counting only text-node characters in document
   order. This is layout-independent — it survives font-size, theme and
   column changes — and stable because EPUB content is immutable. It's a
   pragmatic "CFI-lite" that's enough to re-paint and jump to a highlight.
   ============================================================ */

/** Character offset of (container, offset) within `root`'s text content. */
function charOffset(root: HTMLElement, container: Node, offset: number): number {
  const r = document.createRange();
  r.setStart(root, 0);
  try { r.setEnd(container, offset); } catch { return 0; }
  return r.toString().length;
}

export function rangeToOffsets(root: HTMLElement, range: Range): { start: number; end: number } {
  const start = charOffset(root, range.startContainer, range.startOffset);
  const end = charOffset(root, range.endContainer, range.endOffset);
  return start <= end ? { start, end } : { start: end, end: start };
}

export interface Anchor { id: string; start: number; end: number; color: string; }

/** Wrap [start,end) in <mark> elements (one per spanned text node).
 *  `className` defaults to the highlight class; the in-book search uses
 *  'ligno-find' for its transient flash marker. */
export function wrapOffsets(root: HTMLElement, a: Anchor, className = 'ligno-hl'): boolean {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const segs: { node: Text; s: number; e: number }[] = [];
  let acc = 0;
  let node = walker.nextNode() as Text | null;
  while (node) {
    const len = node.data.length;
    const from = Math.max(a.start, acc);
    const to = Math.min(a.end, acc + len);
    if (from < to) segs.push({ node, s: from - acc, e: to - acc });
    acc += len;
    if (acc >= a.end) break;
    node = walker.nextNode() as Text | null;
  }
  if (!segs.length) return false;
  for (const seg of segs) {
    try {
      const r = document.createRange();
      r.setStart(seg.node, seg.s);
      r.setEnd(seg.node, seg.e);
      const mark = document.createElement('mark');
      mark.className = className;
      mark.dataset.hlId = a.id;
      if (a.color && a.color !== 'default') mark.dataset.color = a.color;
      r.surroundContents(mark);
    } catch { /* skip a segment that can't be surrounded */ }
  }
  return true;
}

/** Fallback when a legacy highlight has no offsets: find by text. */
export function offsetsFromText(root: HTMLElement, text: string): { start: number; end: number } | null {
  const full = root.textContent || '';
  const idx = full.indexOf(text);
  if (idx === -1) return null;
  return { start: idx, end: idx + text.length };
}

/** Remove all marks for a highlight id, merging text back. */
export function unwrap(root: HTMLElement, id: string): void {
  root.querySelectorAll(`mark[data-hl-id="${cssEscape(id)}"]`).forEach((m) => {
    const parent = m.parentNode;
    if (!parent) return;
    while (m.firstChild) parent.insertBefore(m.firstChild, m);
    parent.removeChild(m);
    parent.normalize();
  });
}

/** Update the color of an already-painted highlight in place. */
export function recolor(root: HTMLElement, id: string, color: string): void {
  root.querySelectorAll(`mark.ligno-hl[data-hl-id="${cssEscape(id)}"]`).forEach((m) => {
    if (color && color !== 'default') (m as HTMLElement).dataset.color = color;
    else (m as HTMLElement).removeAttribute('data-color');
  });
}

function cssEscape(s: string): string {
  return (window.CSS && CSS.escape) ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&');
}
