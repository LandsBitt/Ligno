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

const COL_GAP = 64;

export interface SelectionState { x: number; y: number; text: string; }
export interface DictState { x: number; y: number; result: DictResult; }
export interface HlPopoverState { x: number; y: number; id: string; }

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

  constructor(book: EpubBook, meta: BookMeta, els: ReaderElements) {
    this.book = book;
    this.meta = meta;
    this.els = els;
    this.snap = {
      section: 0, page: 0, pageCount: 1, progress: 0,
      locLabel: '', timeLabel: '', chromeVisible: true, atEnd: false,
      selection: null, dict: null, hlPopover: null, hlVersion: 0,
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
    this.bindEvents();
    this.unsubSettings = settingsStore.subscribe(() => this.onSettingsChange());
    this.applyMode();
    this.applyBrightness();
    const loc = this.meta.location || { section: 0, page: 0 };
    const startSection = Math.min(loc.section || 0, this.book.spineCount - 1);
    await this.loadSection(startSection, loc.page || 0);
  }

  destroy(): void {
    this.unbindEvents();
    this.unsubSettings?.();
    clearTimeout(this.chromeTimer); clearTimeout(this.saveTimer); clearTimeout(this.reflowTimer);
  }

  setOverlayOpen(open: boolean): void {
    this.overlayOpen = open;
    if (open) this.showChrome(true);
    else this.showChrome();
  }

  /* ---- section loading ---- */
  async loadSection(index: number, targetPage: number | 'last' = 0): Promise<void> {
    const s = settingsStore.get();
    index = Math.max(0, Math.min(index, this.book.spineCount - 1));
    const { html } = await this.book.loadSection(index);
    const container = s.mode === 'paged' ? this.els.content : this.els.scrollColumn;
    container.innerHTML = html || '<p style="opacity:.6">(seção vazia)</p>';
    this.applyTypography();
    this.paintHighlights(container, index);

    if (s.mode === 'paged') {
      await this.nextFrame();
      this.measurePages();
      const page = targetPage === 'last' ? this.snap.pageCount - 1 : targetPage;
      this.snap.page = Math.max(0, Math.min(page, this.snap.pageCount - 1));
      this.applyPageTransform(false);
    } else {
      this.els.scrollViewport.scrollTop = 0;
    }
    this.set({ section: index });
    this.updateProgress();
    if (this.meta.status === 'unread') this.meta.status = 'reading';
  }

  private nextFrame(): Promise<void> {
    return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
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
  private measurePages(): void {
    const step = this.els.viewport.clientWidth + COL_GAP;
    const count = Math.max(1, Math.round((this.els.content.scrollWidth + COL_GAP) / step));
    this.snap.pageCount = count;
    if (this.snap.page > count - 1) this.snap.page = count - 1;
  }

  private applyPageTransform(animate = true): void {
    const step = this.els.viewport.clientWidth + COL_GAP;
    this.els.content.style.transition = animate ? '' : 'none';
    this.els.content.style.transform = `translateX(${-this.snap.page * step}px)`;
    if (!animate) requestAnimationFrame(() => { this.els.content.style.transition = ''; });
    this.updateProgress();
  }

  /* ---- navigation ---- */
  async nextPage(): Promise<void> {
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
  private bookFraction(): number {
    const total = this.book.spineCount;
    const s = settingsStore.get();
    if (s.mode === 'scroll') {
      const vp = this.els.scrollViewport;
      const within = vp.scrollHeight > vp.clientHeight ? vp.scrollTop / (vp.scrollHeight - vp.clientHeight) : 0;
      return Math.min(1, (this.snap.section + within) / total);
    }
    return Math.min(1, (this.snap.section + (this.snap.pageCount ? this.snap.page / this.snap.pageCount : 0)) / total);
  }

  updateProgress(): void {
    const s = settingsStore.get();
    const frac = this.bookFraction();
    const remainMin = Math.max(1, Math.round((1 - frac) * (this.book.spineCount * 6)));
    this.set({
      progress: frac,
      locLabel: s.mode === 'paged' ? `Página ${this.snap.page + 1} de ${this.snap.pageCount}` : 'Rolagem contínua',
      timeLabel: `~${remainMin} min restantes`,
    });
    this.saveProgress(frac);
  }

  private saveProgress(frac: number): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      const status = frac >= 0.999 ? 'finished' : 'reading';
      library.saveProgress(this.meta.id, { progress: frac, status, location: { section: this.snap.section, page: this.snap.page } });
      this.meta.progress = frac; this.meta.status = status;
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
  private onSettingsChange(): void {
    const key = this.settingsKey();
    if (key === this.prevSettings) { this.applyBrightness(); return; }
    const modeChanged = settingsStore.get().mode !== this.modeFromKey(this.prevSettings);
    this.prevSettings = key;
    this.applyBrightness();
    if (modeChanged) { this.applyMode(); void this.loadSection(this.snap.section, 0); return; }
    this.applyTypography();
    if (settingsStore.get().mode === 'paged') {
      clearTimeout(this.reflowTimer);
      this.reflowTimer = window.setTimeout(async () => {
        await this.nextFrame();
        const prevFrac = this.snap.pageCount > 1 ? this.snap.page / this.snap.pageCount : 0;
        this.measurePages();
        this.snap.page = Math.min(Math.round(prevFrac * this.snap.pageCount), this.snap.pageCount - 1);
        this.applyPageTransform(false);
      }, 120);
    }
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
      const step = this.els.viewport.clientWidth + COL_GAP;
      const markLeft = mark.getBoundingClientRect().left - this.els.viewport.getBoundingClientRect().left;
      this.snap.page = Math.max(0, Math.min(Math.round(markLeft / step), this.snap.pageCount - 1));
      this.applyPageTransform(false);
    } else {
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
      this.selRange = null;
      this.set({ selection: null });
    }
  };

  private onContentClick = (e: MouseEvent): void => {
    const mark = (e.target as HTMLElement).closest?.('mark.ligno-hl') as HTMLElement | null;
    if (!mark || !mark.dataset.hlId) { if (this.snap.hlPopover) this.set({ hlPopover: null }); return; }
    const host = this.els.readerEl.getBoundingClientRect();
    const r = mark.getBoundingClientRect();
    this.set({ hlPopover: { x: r.left + r.width / 2 - host.left, y: r.bottom - host.top, id: mark.dataset.hlId } });
  };

  private closeTransient(): void {
    if (this.snap.selection || this.snap.dict || this.snap.hlPopover) this.set({ selection: null, dict: null, hlPopover: null });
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

  /* ---- events ---- */
  private onKey = (e: KeyboardEvent): void => {
    const t = e.target as HTMLElement | null;
    if (t && /input|textarea|select/i.test(t.tagName)) return;
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); void this.nextPage(); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); void this.prevPage(); }
  };
  private onResize = (): void => {
    if (settingsStore.get().mode === 'paged') { this.measurePages(); this.applyPageTransform(false); }
  };
  private onScroll = (): void => this.updateProgress();

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKey);
    document.addEventListener('mouseup', this.onSelection);
    window.addEventListener('resize', this.onResize);
    this.els.scrollViewport.addEventListener('scroll', this.onScroll, { passive: true });
    this.els.content.addEventListener('click', this.onContentClick);
    this.els.scrollColumn.addEventListener('click', this.onContentClick);
  }
  private unbindEvents(): void {
    window.removeEventListener('keydown', this.onKey);
    document.removeEventListener('mouseup', this.onSelection);
    window.removeEventListener('resize', this.onResize);
    this.els.scrollViewport.removeEventListener('scroll', this.onScroll);
    this.els.content.removeEventListener('click', this.onContentClick);
    this.els.scrollColumn.removeEventListener('click', this.onContentClick);
  }
}
