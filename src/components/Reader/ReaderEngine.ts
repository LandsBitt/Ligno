/* ============================================================
   ReaderEngine — imperative reading core.

   Deliberately framework-free: pagination measures the DOM (scrollWidth),
   applies transforms, and tracks text selection — all of which fight React's
   declarative model. The React <Reader> owns the chrome/overlays and drives
   this engine through a ref. The engine publishes a snapshot (useSyncExternalStore)
   so chrome re-renders on page/progress changes.
   ============================================================ */

import type { EpubBook } from '../../lib/epub/parser';
import type { BookMeta, DictResult, Highlight, HighlightColor } from '../../types';
import { library } from '../../lib/storage/providers';
import { settingsStore } from '../../state/settingsStore';
import { fontDef } from '../../lib/constants';
import { lookup } from '../../lib/dictionary';
import { rangeToOffsets, wrapOffsets, offsetsFromText, unwrap, recolor, type Anchor } from '../../lib/epub/anchor';
import { pageOfOffset, yOfOffset, firstOffsetOfPage, firstOffsetAtScroll } from '../../lib/epub/position';

/** Target position when loading a section. */
type SectionTarget = number | 'last' | { offset: number };

const COL_GAP = 64;

export interface SelectionState { x: number; y: number; text: string; }
export interface DictState { x: number; y: number; result: DictResult; }
export interface HlPopoverState { x: number; y: number; id: string; }
export interface FootnoteState {
  x: number; y: number;
  text: string;
  target: { section: number; fragment: string | null };
}

export interface SearchMatch {
  section: number;
  offset: number;
  length: number;
  before: string;
  match: string;
  after: string;
}

/** Same-length accent folding so match indices stay valid in the original. */
function foldAccents(s: string): string {
  return s.replace(/[À-ɏḀ-ỿ]/g, (c) => c.normalize('NFD')[0]);
}

export interface ReaderSnapshot {
  section: number;
  page: number;
  pageCount: number;
  progress: number;      // 0..1
  locLabel: string;
  timeLabel: string;
  chromeVisible: boolean;
  atEnd: boolean;
  selection: SelectionState | null;
  dict: DictState | null;
  hlPopover: HlPopoverState | null;
  footnote: FootnoteState | null;
  hlVersion: number;     // bumps when the highlight set changes
}

export interface ReaderElements {
  readerEl: HTMLElement;
  viewport: HTMLElement;     // paged viewport (overflow hidden)
  content: HTMLElement;      // multi-column content (measured + transformed)
  scrollViewport: HTMLElement;
  scrollColumn: HTMLElement;
}

export class ReaderEngine {
  private book: EpubBook;
  private meta: BookMeta;
  private els: ReaderElements;
  private snap: ReaderSnapshot;
  private listeners = new Set<() => void>();
  private overlayOpen = false;   // set by React when toc/stats/panel open

  private chromeTimer?: number;
  private saveTimer?: number;
  private reflowTimer?: number;
  private unsubSettings?: () => void;
  private prevSettings: string;

  private highlights: Highlight[] = [];
  private selRange: Range | null = null;
  /** Char offset of the first visible character — the durable reading
   *  position. Refreshed on every progress save; used to re-anchor the
   *  view on resize, reflow and mode switches. */
  private curOffset?: number;

  /* Weighted progress + measured reading speed. Loaded async in start();
   * until then bookFraction falls back to uniform section weighting. */
  private sectionChars: number[] | null = null;
  private charsBefore: number[] = [];   // prefix sums of sectionChars
  private totalChars = 0;
  private speed = 0;                    // chars/min EMA; 0 = not measured yet
  private speedTimer?: number;
  private lastMark?: { chars: number; time: number };

  /* Furthest-progress bookkeeping: only actual READING gestures (page turn,
   * scroll) may advance `furthest` — TOC/footnote/search jumps must not mark
   * pages as read. */
  private fromReadingGesture = false;
  private ignoreScrollUntil = 0;   // programmatic scrolls also fire onScroll

  /* Touch swipe (paged mode) + touch selection */
  private touchStartPt?: { x: number; y: number; t: number; id: number };
  private touchDragging = false;
  private selTimer?: number;
  private mouseIsDown = false;

  constructor(book: EpubBook, meta: BookMeta, els: ReaderElements) {
    this.book = book;
    this.meta = meta;
    this.els = els;
    this.snap = {
      section: 0, page: 0, pageCount: 1, progress: 0,
      locLabel: '', timeLabel: '', chromeVisible: true, atEnd: false,
      selection: null, dict: null, hlPopover: null, footnote: null, hlVersion: 0,
    };
    this.prevSettings = this.settingsKey();
  }

  /* ---- external store ---- */
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = (): ReaderSnapshot => this.snap;
  private set(patch: Partial<ReaderSnapshot>) { this.snap = { ...this.snap, ...patch }; this.listeners.forEach((f) => f()); }

  private settingsKey(): string {
    const s = settingsStore.get();
    return [s.fontSize, s.lineHeight, s.paraGap, s.letterSpace, s.colWidth, s.cols, s.font, s.weight, s.align, s.hyphens, s.mode].join('|');
  }

  /* ---- lifecycle ---- */
  async start(): Promise<void> {
    this.highlights = await library.listHighlights(this.meta.id);
    // Both are async warm-ups: progress/ETA sharpen once they land.
    void this.book.sectionSizes().then((sizes) => {
      this.sectionChars = sizes;
      this.charsBefore = [];
      let acc = 0;
      for (const n of sizes) { this.charsBefore.push(acc); acc += n; }
      this.totalChars = acc;
      this.updateProgress();
    });
    void library.getKV<number>('readingSpeed', 0).then((v) => { this.speed = v || 0; });
    this.bindEvents();
    this.unsubSettings = settingsStore.subscribe(() => this.onSettingsChange());
    this.applyMode();
    this.applyBrightness();
    const loc = this.meta.location || { section: 0, page: 0 };
    const startSection = Math.min(loc.section || 0, this.book.spineCount - 1);
    // Prefer the layout-independent offset; page index is the legacy fallback.
    await this.loadSection(startSection, loc.offset != null ? { offset: loc.offset } : loc.page || 0);
  }

  destroy(): void {
    this.unbindEvents();
    this.unsubSettings?.();
    clearTimeout(this.chromeTimer); clearTimeout(this.saveTimer); clearTimeout(this.reflowTimer); clearTimeout(this.speedTimer); clearTimeout(this.selTimer);
  }

  setOverlayOpen(open: boolean): void {
    this.overlayOpen = open;
    if (open) this.showChrome(true);
    else this.showChrome();
  }

  /* ---- section loading ---- */
  async loadSection(index: number, target: SectionTarget = 0): Promise<void> {
    const s = settingsStore.get();
    index = Math.max(0, Math.min(index, this.book.spineCount - 1));
    const { html } = await this.book.loadSection(index);
    const container = s.mode === 'paged' ? this.els.content : this.els.scrollColumn;
    container.innerHTML = html || '<p style="opacity:.6">(seção vazia)</p>';
    this.applyTypography();
    this.paintHighlights(container, index);
    await this.settleImages(container);

    if (s.mode === 'paged') {
      await this.nextFrame();
      this.measurePages();
      const step = this.step();
      const page = target === 'last' ? this.snap.pageCount - 1
        : typeof target === 'object' ? pageOfOffset(container, target.offset, step)
        : target;
      this.snap.page = Math.max(0, Math.min(page, this.snap.pageCount - 1));
      this.applyPageTransform(false);
    } else {
      this.ignoreScrollUntil = performance.now() + 350;
      this.els.scrollViewport.scrollTop = typeof target === 'object'
        ? yOfOffset(container, target.offset)
        : target === 'last' ? this.els.scrollViewport.scrollHeight
        : 0;
    }
    this.curOffset = typeof target === 'object' ? target.offset : undefined;
    this.set({ section: index });
    this.updateProgress();
    if (this.meta.status === 'unread') this.meta.status = 'reading';
  }

  private nextFrame(): Promise<void> {
    return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  }

  /** Images load after innerHTML and change scrollWidth — measuring before
   *  they have dimensions breaks pageCount in illustrated books. They're
   *  local blob: URLs (fast), but never block a page turn on a broken one. */
  private async settleImages(root: HTMLElement): Promise<void> {
    const pending = Array.from(root.querySelectorAll('img')).filter((img) => !img.complete);
    if (!pending.length) return;
    await Promise.race([
      Promise.all(pending.map((img) => img.decode().catch(() => { /* broken image: keep going */ }))),
      new Promise((r) => setTimeout(r, 800)),
    ]);
  }

  /* ---- typography ---- */
  private applyTypography(): void {
    const s = settingsStore.get();
    const fd = fontDef(s.font);
    const weight = fd.w || s.weight;
    for (const node of [this.els.content, this.els.scrollColumn]) {
      node.style.fontFamily = fd.stack;
      node.style.fontSize = s.fontSize + 'px';
      node.style.fontWeight = String(weight);
      node.style.lineHeight = String(s.lineHeight);
      node.style.letterSpacing = s.letterSpace + 'em';
      node.style.textAlign = s.align;
      node.style.hyphens = s.hyphens ? 'auto' : 'manual';
      (node.style as CSSStyleDeclaration & { webkitHyphens?: string }).webkitHyphens = s.hyphens ? 'auto' : 'manual';
      node.style.setProperty('--para-gap', s.paraGap + 'em');
      node.style.color = 'var(--page-fg)';
    }
    const colWidthCh = s.colWidth + 'ch';
    this.els.content.style.columnWidth = colWidthCh;
    this.els.content.style.columnGap = COL_GAP + 'px';
    this.els.viewport.style.width = `min(90vw, calc(${colWidthCh} * ${s.cols} + ${(s.cols - 1) * COL_GAP}px))`;
    this.els.scrollViewport.style.width = `min(92vw, ${colWidthCh})`;
  }

  // Paged/scroll visibility is owned by React (declarative style from
  // settings.mode) so a re-render can't fight the engine. Kept as a hook
  // point in case the engine needs to react to a mode switch later.
  applyMode(): void { /* no-op: React controls container visibility */ }
  applyBrightness(): void {
    this.els.readerEl.style.setProperty('--reader-brightness', String(settingsStore.get().brightness / 100));
  }

  /* ---- pagination ---- */
  /** Horizontal distance between column starts. MUST use the fractional
   *  rect width — clientWidth rounds to an integer and the error compounds
   *  per page (~3px by page 7), breaking page<->offset mapping. */
  private step(): number {
    return this.els.content.getBoundingClientRect().width + COL_GAP;
  }

  private measurePages(): void {
    const count = Math.max(1, Math.round((this.els.content.scrollWidth + COL_GAP) / this.step()));
    this.snap.pageCount = count;
    if (this.snap.page > count - 1) this.snap.page = count - 1;
  }

  private applyPageTransform(animate = true): void {
    const step = this.step();
    this.els.content.style.transition = animate ? '' : 'none';
    this.els.content.style.transform = `translateX(${-this.snap.page * step}px)`;
    if (!animate) requestAnimationFrame(() => { this.els.content.style.transition = ''; });
    this.updateProgress();
  }

  /* ---- navigation ---- */
  async nextPage(): Promise<void> {
    this.fromReadingGesture = true;
    this.closeTransient();
    const s = settingsStore.get();
    if (s.mode === 'scroll') {
      const vp = this.els.scrollViewport;
      if (vp.scrollTop + vp.clientHeight < vp.scrollHeight - 8) vp.scrollBy({ top: vp.clientHeight * 0.9, behavior: 'smooth' });
      else if (this.snap.section < this.book.spineCount - 1) await this.loadSection(this.snap.section + 1, 0);
      else this.set({ atEnd: true });
      return;
    }
    if (this.snap.page < this.snap.pageCount - 1) { this.snap.page++; this.applyPageTransform(); }
    else if (this.snap.section < this.book.spineCount - 1) await this.loadSection(this.snap.section + 1, 0);
    else this.set({ atEnd: true });
  }

  async prevPage(): Promise<void> {
    this.fromReadingGesture = true;
    this.closeTransient();
    const s = settingsStore.get();
    if (s.mode === 'scroll') {
      const vp = this.els.scrollViewport;
      if (vp.scrollTop > 8) vp.scrollBy({ top: -vp.clientHeight * 0.9, behavior: 'smooth' });
      else if (this.snap.section > 0) await this.loadSection(this.snap.section - 1, 0);
      return;
    }
    if (this.snap.page > 0) { this.snap.page--; this.applyPageTransform(); }
    else if (this.snap.section > 0) await this.loadSection(this.snap.section - 1, 'last');
  }

  goToSection(index: number): void { void this.loadSection(index, 0); }

  /* ---- progress ---- */
  /** How much of the CURRENT section has been seen (0..1). The last page of
   *  a section counts as 1 — its whole text is on screen — so finishing the
   *  book actually reaches 100%. */
  private withinSection(): number {
    if (settingsStore.get().mode === 'scroll') {
      const vp = this.els.scrollViewport;
      return vp.scrollHeight > vp.clientHeight ? vp.scrollTop / (vp.scrollHeight - vp.clientHeight) : 1;
    }
    return this.snap.pageCount > 1 ? this.snap.page / (this.snap.pageCount - 1) : 1;
  }

  /** Absolute chars read so far, when section sizes are known. */
  private charsRead(): number | null {
    if (!this.sectionChars || !this.totalChars) return null;
    return this.charsBefore[this.snap.section] + this.withinSection() * this.sectionChars[this.snap.section];
  }

  private bookFraction(): number {
    const chars = this.charsRead();
    if (chars != null) return Math.min(1, chars / this.totalChars);
    // Fallback until section sizes load: uniform weight per section.
    return Math.min(1, (this.snap.section + this.withinSection()) / this.book.spineCount);
  }

  /* Reading speed: EMA over (chars advanced / time elapsed) between progress
   * ticks, ignoring jumps back, idle gaps and page-flip skimming. */
  private readonly DEFAULT_SPEED = 1100; // chars/min ≈ 180 wpm (pt)

  private trackSpeed(chars: number): void {
    const now = Date.now();
    const prev = this.lastMark;
    this.lastMark = { chars, time: now };
    if (!prev) return;
    const dChars = chars - prev.chars;
    const dMin = (now - prev.time) / 60000;
    if (dChars <= 0 || dMin < 0.03 || dMin > 3) return;      // backwards / idle
    const inst = dChars / dMin;
    if (inst < 200 || inst > 4000) return;                    // jump, not reading
    this.speed = this.speed ? this.speed * 0.8 + inst * 0.2 : inst;
    clearTimeout(this.speedTimer);
    this.speedTimer = window.setTimeout(() => library.setKV('readingSpeed', Math.round(this.speed)), 1200);
  }

  private timeLeftLabel(frac: number): string {
    const remainChars = this.totalChars
      ? (1 - frac) * this.totalChars
      : (1 - frac) * this.book.spineCount * 8000;  // rough guess pre-load
    const mins = Math.max(1, Math.round(remainChars / (this.speed || this.DEFAULT_SPEED)));
    if (mins >= 90) return `~${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, '0')} restantes`;
    return `~${mins} min restantes`;
  }

  updateProgress(): void {
    const s = settingsStore.get();
    const frac = this.bookFraction();
    const chars = this.charsRead();
    if (chars != null) this.trackSpeed(chars);
    this.set({
      progress: frac,
      locLabel: s.mode === 'paged' ? `Página ${this.snap.page + 1} de ${this.snap.pageCount}` : 'Rolagem contínua',
      timeLabel: this.timeLeftLabel(frac),
    });
    this.saveProgress(frac);
  }

  /** Offset of the first character currently visible, in the current layout. */
  private firstVisibleOffset(): number | undefined {
    const root = this.currentRoot();
    if (settingsStore.get().mode === 'paged') {
      const step = this.step();
      return firstOffsetOfPage(root, this.snap.page, step);
    }
    return firstOffsetAtScroll(root, this.els.scrollViewport.scrollTop);
  }

  private saveProgress(frac: number): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      const bump = this.fromReadingGesture;
      this.fromReadingGesture = false;
      this.curOffset = this.firstVisibleOffset() ?? this.curOffset;
      // `furthest` never goes backwards (rereading must not erase progress)
      // and only advances by reading gestures (jumps don't mark pages read).
      const prevFurthest = this.meta.furthest ?? this.meta.progress ?? 0;
      const furthest = bump ? Math.max(prevFurthest, frac) : prevFurthest;
      const status = furthest >= 0.999 ? 'finished' : 'reading';
      library.saveProgress(this.meta.id, {
        progress: frac, furthest, status,
        location: { section: this.snap.section, page: this.snap.page, offset: this.curOffset },
      });
      this.meta.progress = frac; this.meta.furthest = furthest; this.meta.status = status;
    }, 400);
  }

  /* ---- chrome auto-hide ---- */
  showChrome(force = false): void {
    if (!this.snap.chromeVisible || force) this.set({ chromeVisible: true });
    clearTimeout(this.chromeTimer);
    this.chromeTimer = window.setTimeout(() => {
      if (!this.overlayOpen) this.set({ chromeVisible: false });
    }, 2600);
  }

  /* ---- settings reaction ---- */
  private reflowOffset?: number;

  private onSettingsChange(): void {
    const key = this.settingsKey();
    if (key === this.prevSettings) { this.applyBrightness(); return; }
    const modeChanged = settingsStore.get().mode !== this.modeFromKey(this.prevSettings);
    this.prevSettings = key;
    this.applyBrightness();
    if (modeChanged) {
      // Reload in the new mode at the same text position.
      this.applyMode();
      void this.loadSection(this.snap.section, this.curOffset != null ? { offset: this.curOffset } : 0);
      return;
    }
    // Capture the reading position once per reflow burst (slider drags fire
    // many updates), measured in the layout BEFORE the new typography lands.
    if (this.reflowOffset == null) this.reflowOffset = this.firstVisibleOffset() ?? this.curOffset;
    this.applyTypography();
    clearTimeout(this.reflowTimer);
    this.reflowTimer = window.setTimeout(async () => {
      await this.nextFrame();
      const keep = this.reflowOffset;
      this.reflowOffset = undefined;
      this.reanchor(keep);
    }, 120);
  }

  /** Re-measure the current layout and put `offset` back on screen. */
  private reanchor(offset: number | undefined): void {
    const root = this.currentRoot();
    if (settingsStore.get().mode === 'paged') {
      const prevFrac = this.snap.pageCount > 1 ? this.snap.page / this.snap.pageCount : 0;
      this.measurePages();
      const step = this.step();
      const page = offset != null
        ? pageOfOffset(root, offset, step)
        : Math.round(prevFrac * this.snap.pageCount);
      this.snap.page = Math.max(0, Math.min(page, this.snap.pageCount - 1));
      this.applyPageTransform(false);
    } else if (offset != null) {
      this.ignoreScrollUntil = performance.now() + 350;
      this.els.scrollViewport.scrollTop = yOfOffset(root, offset);
    }
    if (offset != null) this.curOffset = offset;
  }

  private modeFromKey(key: string): string { return key.split('|')[10]; }

  /* ---- highlights ---- */
  private currentRoot(): HTMLElement {
    return settingsStore.get().mode === 'paged' ? this.els.content : this.els.scrollColumn;
  }

  /** Re-paint stored highlights for a section after its HTML is set. */
  private paintHighlights(root: HTMLElement, section: number): void {
    for (const h of this.highlights.filter((x) => x.section === section)) {
      let { startOffset: start, endOffset: end } = h;
      if (start == null || end == null) {
        const o = offsetsFromText(root, h.text);
        if (!o) continue;
        start = o.start; end = o.end;
      }
      const anchor: Anchor = { id: h.id, start, end, color: h.color };
      wrapOffsets(root, anchor);
    }
  }

  private remeasureKeepingPage(): void {
    if (settingsStore.get().mode !== 'paged') return;
    this.measurePages();
    this.applyPageTransform(false);
  }

  private async persistHighlight(note: string, color: HighlightColor): Promise<void> {
    const range = this.selRange;
    if (!range) return;
    const root = this.currentRoot();
    const { start, end } = rangeToOffsets(root, range);
    const text = range.toString().trim();
    if (!text || start >= end) return;
    const hl: Highlight = {
      id: 'h_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      bookId: this.meta.id, text, note, color,
      section: this.snap.section, startOffset: start, endOffset: end, createdAt: Date.now(),
    };
    await library.saveHighlight(hl);
    this.highlights.push(hl);
    wrapOffsets(root, { id: hl.id, start, end, color });  // paint immediately
    this.clearSelection();
    this.remeasureKeepingPage();
    this.set({ hlVersion: this.snap.hlVersion + 1 });
  }

  addHighlight(color: HighlightColor = 'default'): Promise<void> { return this.persistHighlight('', color); }
  addNote(note: string, color: HighlightColor = 'default'): Promise<void> { return this.persistHighlight(note, color); }

  async setHighlightColor(id: string, color: HighlightColor): Promise<void> {
    const hl = this.highlights.find((h) => h.id === id);
    if (!hl) return;
    hl.color = color;
    await library.saveHighlight(hl);
    recolor(this.els.content, id, color);
    recolor(this.els.scrollColumn, id, color);
    this.set({ hlVersion: this.snap.hlVersion + 1, hlPopover: null });
  }

  async updateNote(id: string, note: string): Promise<void> {
    const hl = this.highlights.find((h) => h.id === id);
    if (!hl) return;
    hl.note = note;
    await library.saveHighlight(hl);
    this.set({ hlVersion: this.snap.hlVersion + 1 });
  }

  async deleteHighlight(id: string): Promise<void> {
    await library.deleteHighlight(id);
    this.highlights = this.highlights.filter((h) => h.id !== id);
    unwrap(this.els.content, id);
    unwrap(this.els.scrollColumn, id);
    this.remeasureKeepingPage();
    this.set({ hlVersion: this.snap.hlVersion + 1, hlPopover: null });
  }

  async goToHighlight(hl: Highlight): Promise<void> {
    this.set({ hlPopover: null });
    await this.loadSection(hl.section, 0);
    const s = settingsStore.get();
    const root = this.currentRoot();
    const mark = root.querySelector(`mark.ligno-hl[data-hl-id="${CSS.escape(hl.id)}"]`) as HTMLElement | null;
    if (!mark) return;
    if (s.mode === 'paged') {
      const step = this.step();
      const markLeft = mark.getBoundingClientRect().left - this.els.viewport.getBoundingClientRect().left;
      this.snap.page = Math.max(0, Math.min(Math.round(markLeft / step), this.snap.pageCount - 1));
      this.applyPageTransform(false);
    } else {
      this.ignoreScrollUntil = performance.now() + 350;
      mark.scrollIntoView({ block: 'center' });
    }
  }

  getHighlights(): Highlight[] {
    return [...this.highlights].sort((a, b) =>
      a.section - b.section || (a.startOffset ?? 0) - (b.startOffset ?? 0));
  }
  highlightById(id: string): Highlight | undefined { return this.highlights.find((h) => h.id === id); }
  closeHlPopover(): void { this.set({ hlPopover: null }); }

  /* ---- selection + dictionary ---- */
  private onSelection = (): void => {
    const sel = window.getSelection();
    const txt = sel && sel.toString().trim();
    if (txt && txt.length > 0 && txt.length < 400 && sel!.rangeCount) {
      try {
        const range = sel!.getRangeAt(0);
        this.selRange = range.cloneRange();
        const r = range.getBoundingClientRect();
        const host = this.els.readerEl.getBoundingClientRect();
        this.set({ selection: { x: r.left + r.width / 2 - host.left, y: r.top - host.top, text: txt }, hlPopover: null });
      } catch { /* ignore */ }
    } else if (this.snap.selection) {
      // Hide the toolbar but KEEP selRange: opening the note modal steals
      // focus and collapses the selection before the user saves — the kept
      // range is what persistHighlight will anchor. clearSelection() is the
      // explicit reset path.
      this.set({ selection: null });
    }
  };

  private onContentClick = (e: MouseEvent): void => {
    const a = (e.target as HTMLElement).closest?.('a[data-internal]') as HTMLElement | null;
    if (a?.dataset.internal) {
      e.preventDefault();
      void this.openInternal(a, a.dataset.internal);
      return;
    }
    const mark = (e.target as HTMLElement).closest?.('mark.ligno-hl') as HTMLElement | null;
    if (!mark || !mark.dataset.hlId) { if (this.snap.hlPopover) this.set({ hlPopover: null }); return; }
    const host = this.els.readerEl.getBoundingClientRect();
    const r = mark.getBoundingClientRect();
    this.set({ hlPopover: { x: r.left + r.width / 2 - host.left, y: r.bottom - host.top, id: mark.dataset.hlId } });
  };

  /* ---- internal links: footnote popup or anchor jump ---- */
  private async openInternal(a: HTMLElement, target: string): Promise<void> {
    const [path, fragment] = target.split('#');
    const section = this.book.spineIndexOf(path);
    if (section == null) return;
    // Footnote when the EPUB says so (epub:type) or the target is short.
    const epubType = a.getAttribute('epub:type') || '';
    const noteText = fragment ? await this.book.fragmentText(path, fragment) : null;
    const isNote = noteText != null && noteText.length > 0
      && (/noteref|footnote|endnote|rearnote/i.test(epubType) || noteText.length <= 600);
    if (isNote && noteText) {
      const host = this.els.readerEl.getBoundingClientRect();
      const r = a.getBoundingClientRect();
      this.set({
        footnote: { x: r.left + r.width / 2 - host.left, y: r.bottom - host.top, text: noteText, target: { section, fragment: fragment || null } },
        selection: null, dict: null, hlPopover: null,
      });
      return;
    }
    await this.goToAnchor(section, fragment || null);
  }

  /** Navigate to a section and, when given, to the element `#fragment`.
   *  The anchor is converted to a char offset and positioned with the same
   *  machinery as reading-position restore (reliable under multicolumn
   *  fragmentation, where element rects are not). */
  async goToAnchor(section: number, fragment: string | null): Promise<void> {
    if (this.snap.footnote) this.set({ footnote: null });
    if (!fragment) { await this.loadSection(section, 0); return; }
    const { html } = await this.book.loadSection(section);
    // Find the anchor's char offset by parsing the same HTML off-DOM.
    const probe = document.createElement('div');
    probe.innerHTML = html;
    const el = probe.querySelector(`[id="${CSS.escape(fragment)}"]`);
    let offset = 0;
    if (el) {
      const r = document.createRange();
      r.setStart(probe, 0);
      try { r.setEnd(el, 0); offset = r.toString().length; } catch { offset = 0; }
    }
    await this.loadSection(section, { offset });
  }

  closeFootnote(): void { this.set({ footnote: null }); }

  private closeTransient(): void {
    if (this.snap.selection || this.snap.dict || this.snap.hlPopover || this.snap.footnote) {
      this.set({ selection: null, dict: null, hlPopover: null, footnote: null });
    }
  }
  clearSelection(): void { window.getSelection()?.removeAllRanges(); this.selRange = null; this.set({ selection: null }); }

  async doLookup(): Promise<void> {
    const sel = this.snap.selection;
    if (!sel) return;
    const word = sel.text.trim().split(/\s+/)[0].replace(/[.,;:!?"'—()]/g, '');
    this.set({ selection: null });
    const result = await lookup(word);
    this.set({ dict: { x: sel.x, y: sel.y, result } });
  }
  closeDict(): void { this.set({ dict: null }); }

  /* ---- stats for the popover ---- */
  statsFor(): { value: string; label: string }[] {
    const pct = Math.round(this.bookFraction() * 100);
    return [
      { value: `${this.snap.section + 1}/${this.book.spineCount}`, label: 'Seção atual' },
      { value: pct + '%', label: 'Progresso' },
      { value: String(this.book.toc.length), label: 'Capítulos' },
      { value: this.meta.fileSize ? Math.round(this.meta.fileSize / 1024) + ' KB' : '—', label: 'Tamanho' },
    ];
  }

  get toc() { return this.book.toc; }
  get metaInfo() { return this.meta; }

  /* ---- in-book search ---- */
  async search(query: string, limit = 100): Promise<SearchMatch[]> {
    const q = query.trim();
    if (q.length < 2) return [];
    const needle = foldAccents(q.toLowerCase());
    const out: SearchMatch[] = [];
    for (let i = 0; i < this.book.spineCount && out.length < limit; i++) {
      const text = await this.book.sectionText(i);
      const hay = foldAccents(text.toLowerCase());
      let idx = 0;
      while (out.length < limit && (idx = hay.indexOf(needle, idx)) !== -1) {
        out.push({
          section: i, offset: idx, length: q.length,
          before: text.slice(Math.max(0, idx - 40), idx).replace(/\s+/g, ' '),
          match: text.slice(idx, idx + q.length),
          after: text.slice(idx + q.length, idx + q.length + 60).replace(/\s+/g, ' '),
        });
        idx += Math.max(1, needle.length);
      }
    }
    return out;
  }

  /** Jump to a search match and flash it briefly. */
  async goToMatch(m: SearchMatch): Promise<void> {
    await this.loadSection(m.section, { offset: m.offset });
    const root = this.currentRoot();
    unwrap(root, '__find');
    wrapOffsets(root, { id: '__find', start: m.offset, end: m.offset + m.length, color: 'default' }, 'ligno-find');
    window.setTimeout(() => unwrap(this.currentRoot(), '__find'), 2400);
  }

  /* ---- touch: swipe page turns (paged mode) ---- */
  private onTouchStart = (e: TouchEvent): void => {
    this.touchStartPt = undefined;
    if (settingsStore.get().mode !== 'paged' || this.overlayOpen || e.touches.length !== 1) return;
    const target = e.target as HTMLElement;
    if (target.closest('header, footer, aside, textarea, input')) return;
    const t = e.touches[0];
    this.touchStartPt = { x: t.clientX, y: t.clientY, t: Date.now(), id: t.identifier };
    this.touchDragging = false;
  };

  private onTouchMove = (e: TouchEvent): void => {
    const start = this.touchStartPt;
    if (!start) return;
    const t = Array.from(e.touches).find((x) => x.identifier === start.id) || e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (!this.touchDragging) {
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      if (window.getSelection()?.toString()) { this.touchStartPt = undefined; return; }
      this.touchDragging = true;
      this.closeTransient();
      this.els.content.style.transition = 'none';
    }
    e.preventDefault();  // page follows the finger; don't scroll
    const step = this.step();
    const first = this.snap.page === 0 && this.snap.section === 0;
    const last = this.snap.page >= this.snap.pageCount - 1 && this.snap.section >= this.book.spineCount - 1;
    const d = (dx > 0 && first) || (dx < 0 && last) ? dx * 0.3 : dx;
    this.els.content.style.transform = `translateX(${-this.snap.page * step + d}px)`;
  };

  private onTouchEnd = (e: TouchEvent): void => {
    const start = this.touchStartPt;
    this.touchStartPt = undefined;
    if (!start || !this.touchDragging) return;
    this.touchDragging = false;
    e.preventDefault();  // a completed drag must not double as a tap/click
    this.els.content.style.transition = '';
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const flick = Math.abs(dx) / Math.max(1, Date.now() - start.t) > 0.45;
    const commit = Math.abs(dx) > this.step() * 0.25 || flick;
    if (commit && dx < 0) void this.nextPage();
    else if (commit && dx > 0) void this.prevPage();
    else this.applyPageTransform(true);  // snap back
  };

  /* ---- touch selection: mouseup never fires for long-press selection,
     so watch selectionchange (debounced; skipped while the mouse drags,
     where mouseup already handles it) ---- */
  private onPointerState = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') this.mouseIsDown = e.type === 'pointerdown';
  };
  private onSelectionChange = (): void => {
    clearTimeout(this.selTimer);
    this.selTimer = window.setTimeout(() => {
      if (this.mouseIsDown || this.touchDragging) return;
      const sel = window.getSelection();
      if (sel && sel.rangeCount && !this.currentRoot().contains(sel.getRangeAt(0).commonAncestorContainer)) return;
      this.onSelection();
    }, 350);
  };

  /* ---- events ---- */
  private onKey = (e: KeyboardEvent): void => {
    const t = e.target as HTMLElement | null;
    if (t && /input|textarea|select/i.test(t.tagName)) return;
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); void this.nextPage(); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); void this.prevPage(); }
  };
  private onResize = (): void => {
    if (settingsStore.get().mode !== 'paged') return;
    // Immediate clamp so nothing looks broken mid-resize…
    this.measurePages(); this.applyPageTransform(false);
    // …then re-anchor to the last stable reading position.
    clearTimeout(this.reflowTimer);
    this.reflowTimer = window.setTimeout(() => this.reanchor(this.curOffset), 150);
  };
  private onScroll = (): void => {
    if (performance.now() > this.ignoreScrollUntil) this.fromReadingGesture = true;
    this.updateProgress();
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKey);
    document.addEventListener('mouseup', this.onSelection);
    document.addEventListener('selectionchange', this.onSelectionChange);
    document.addEventListener('pointerdown', this.onPointerState);
    document.addEventListener('pointerup', this.onPointerState);
    window.addEventListener('resize', this.onResize);
    this.els.scrollViewport.addEventListener('scroll', this.onScroll, { passive: true });
    this.els.content.addEventListener('click', this.onContentClick);
    this.els.scrollColumn.addEventListener('click', this.onContentClick);
    this.els.readerEl.addEventListener('touchstart', this.onTouchStart, { passive: true });
    this.els.readerEl.addEventListener('touchmove', this.onTouchMove, { passive: false });
    this.els.readerEl.addEventListener('touchend', this.onTouchEnd, { passive: false });
  }
  private unbindEvents(): void {
    window.removeEventListener('keydown', this.onKey);
    document.removeEventListener('mouseup', this.onSelection);
    document.removeEventListener('selectionchange', this.onSelectionChange);
    document.removeEventListener('pointerdown', this.onPointerState);
    document.removeEventListener('pointerup', this.onPointerState);
    window.removeEventListener('resize', this.onResize);
    this.els.scrollViewport.removeEventListener('scroll', this.onScroll);
    this.els.content.removeEventListener('click', this.onContentClick);
    this.els.scrollColumn.removeEventListener('click', this.onContentClick);
    this.els.readerEl.removeEventListener('touchstart', this.onTouchStart);
    this.els.readerEl.removeEventListener('touchmove', this.onTouchMove);
    this.els.readerEl.removeEventListener('touchend', this.onTouchEnd);
  }
}
