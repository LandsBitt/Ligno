/* ============================================================
   EPUB parser (JSZip).
   Reader typography is applied by the app; the book's own CSS is
   stripped so the appearance panel is authoritative (v1 choice).
   ============================================================ */

import JSZip from 'jszip';
import type { TocEntry } from '../../types';

const NS = {
  dc: 'http://purl.org/dc/elements/1.1/',
  ncx: 'http://www.daisy.org/z3986/2005/ncx/',
};

interface ManifestItem {
  id: string; href: string; path: string; type: string; props: string;
}
interface BookMetaFields {
  title: string; author: string; language: string; identifier: string; publisher: string;
}
interface SectionResult { html: string; sectionIndex: number; }

/* ---- path helpers (POSIX, as used inside zips) ---- */
function dirname(p: string): string {
  const i = p.lastIndexOf('/');
  return i === -1 ? '' : p.slice(0, i);
}
function normalize(p: string): string {
  const out: string[] = [];
  for (const part of p.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}
/** Percent-decode an href, treating a "%" that doesn't start an escape as
 *  literal ("cap%C3%ADtulo%20100%.xhtml"): decodeURIComponent throws on it, and
 *  one bad href must not prevent the whole book from opening. Escapes that
 *  aren't valid UTF-8 can't be decoded, so those hrefs are kept as is. */
function decodeHref(s: string): string {
  try { return decodeURIComponent(s.replace(/%(?![0-9a-f]{2})/gi, '%25')); } catch { return s; }
}
function resolvePath(base: string, rel: string): string {
  if (/^[a-z]+:\/\//i.test(rel) || rel.startsWith('data:')) return rel;
  const baseDir = dirname(base);
  const raw = decodeHref(rel.split('#')[0]);
  return normalize(baseDir ? baseDir + '/' + raw : raw);
}

const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  svg: 'image/svg+xml', webp: 'image/webp', css: 'text/css',
  ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
};
function mimeFor(path: string, fallback = 'application/octet-stream'): string {
  const ext = (path.split('.').pop() || '').toLowerCase();
  return MIME[ext] || fallback;
}

const VOID_TAGS = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;

/** Drop or rename what the HTML parser accepts but XML can't serialize (its
 *  innerHTML may throw): comments, odd names and undeclared prefixes. */
function toXmlSafe(body: HTMLElement): void {
  const comments: Node[] = [];
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_COMMENT);
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach((c) => c.parentNode?.removeChild(c));

  const name = /^[a-z_][\w.-]*$/i;
  const prefixed = /^(?!xml(?:ns)?:)[a-z_][\w.-]*:[a-z_][\w.-]*$/i;
  for (const el of [body, ...Array.from(body.querySelectorAll('*'))]) {
    for (const attr of Array.from(el.attributes)) {
      if (attr.namespaceURI || (name.test(attr.name) && attr.name !== 'xmlns')) continue;
      el.removeAttribute(attr.name);
      // Keep e.g. epub:type — the reader uses it to recognize footnotes.
      if (prefixed.test(attr.name)) {
        const prefix = attr.name.split(':')[0];
        el.setAttributeNS('http://www.w3.org/2000/xmlns/', `xmlns:${prefix}`, `urn:ligno:${prefix}`);
        el.setAttributeNS(`urn:ligno:${prefix}`, attr.name, attr.value);
      }
    }
    if (!name.test(el.localName)) el.replaceWith(...Array.from(el.childNodes)); // <o:p>…
  }
}

/** Parse a content document. The XML parser stops at the first error (a
 *  "&nbsp;" without a DTD, a "<br>" left open…) and everything after it would
 *  silently vanish from the chapter, so malformed files are re-read with the
 *  forgiving HTML parser. The result is always an XML document: its innerHTML
 *  escapes "<" inside attributes, which the sanitizer in loadSection relies on. */
function parseContent(raw: string): Document {
  const doc = new DOMParser().parseFromString(raw, 'application/xhtml+xml');
  if (!doc.querySelector('parsererror')) return doc;

  // HTML ignores "/>" on non-void tags: "<title/>" would swallow the whole page.
  const expanded = raw.replace(
    /<([a-z][\w:.-]*)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^"'<>])*)>/gi,
    (tag, name: string, attrs: string) => (attrs.endsWith('/') && !VOID_TAGS.test(name)
      ? `<${name}${attrs.slice(0, -1)}></${name}>` : tag),
  );
  const html = new DOMParser().parseFromString(expanded, 'text/html');
  toXmlSafe(html.body);
  const out = document.implementation.createDocument('http://www.w3.org/1999/xhtml', 'html', null);
  out.documentElement.appendChild(out.adoptNode(html.body));
  return out;
}

export class EpubBook {
  zip: JSZip;
  private _urls: string[] = [];
  meta: BookMetaFields = { title: 'Sem título', author: 'Autor desconhecido', language: '', identifier: '', publisher: '' };
  spine: ManifestItem[] = [];
  toc: TocEntry[] = [];
  coverUrl: string | null = null;
  coverBlob: Blob | null = null;
  private manifest: Record<string, ManifestItem> = {};
  private _pathToSpineIndex: Record<string, number> = {};

  private constructor(zip: JSZip) { this.zip = zip; }

  static async open(blob: Blob): Promise<EpubBook> {
    const zip = await JSZip.loadAsync(blob);
    const book = new EpubBook(zip);
    await book._parse();
    return book;
  }

  private _url(blob: Blob): string { const u = URL.createObjectURL(blob); this._urls.push(u); return u; }

  private async _text(path: string): Promise<string | null> {
    const f = this.zip.file(path);
    return f ? f.async('text') : null;
  }
  private async _blob(path: string, mime?: string): Promise<Blob | null> {
    const f = this.zip.file(path);
    if (!f) return null;
    const buf = await f.async('arraybuffer');
    return new Blob([buf], { type: mime || mimeFor(path) });
  }

  private async _parse(): Promise<void> {
    const containerXml = await this._text('META-INF/container.xml');
    if (!containerXml) throw new Error('EPUB inválido: META-INF/container.xml ausente.');
    const cdoc = new DOMParser().parseFromString(containerXml, 'application/xml');
    const opfPath = cdoc.querySelector('rootfile')?.getAttribute('full-path');
    if (!opfPath) throw new Error('EPUB inválido: OPF não encontrado.');

    const opfXml = await this._text(opfPath);
    const opf = new DOMParser().parseFromString(opfXml!, 'application/xml');

    const getDC = (tag: string): string => {
      const el = opf.getElementsByTagNameNS(NS.dc, tag)[0]
              || opf.querySelector(`metadata > ${tag}`);
      return el ? (el.textContent || '').trim() : '';
    };
    this.meta = {
      title: getDC('title') || 'Sem título',
      author: getDC('creator') || 'Autor desconhecido',
      language: getDC('language'),
      identifier: getDC('identifier'),
      publisher: getDC('publisher'),
    };

    opf.querySelectorAll('manifest > item').forEach((item) => {
      const id = item.getAttribute('id');
      const href = item.getAttribute('href');
      if (!id || !href) return;
      const path = resolvePath(opfPath, href);
      this.manifest[id] = {
        id, href, path,
        type: item.getAttribute('media-type') || '',
        props: item.getAttribute('properties') || '',
      };
    });

    opf.querySelectorAll('spine > itemref').forEach((ref) => {
      const item = this.manifest[ref.getAttribute('idref') || ''];
      if (item) this.spine.push(item);
    });
    this.spine.forEach((it, i) => { this._pathToSpineIndex[it.path] = i; });

    await this._resolveCover(opf);
    await this._resolveToc(opf);
  }

  private async _resolveCover(opf: Document): Promise<void> {
    let coverItem: ManifestItem | null = null;
    for (const id in this.manifest) {
      if (/\bcover-image\b/.test(this.manifest[id].props)) { coverItem = this.manifest[id]; break; }
    }
    if (!coverItem) {
      const id = opf.querySelector('metadata > meta[name="cover"]')?.getAttribute('content');
      if (id && this.manifest[id]) coverItem = this.manifest[id];
    }
    if (!coverItem) {
      for (const id in this.manifest) {
        const it = this.manifest[id];
        if (it.type.startsWith('image/') && /cover/i.test(it.href)) { coverItem = it; break; }
      }
    }
    if (coverItem) {
      const blob = await this._blob(coverItem.path, coverItem.type);
      if (blob) { this.coverBlob = blob; this.coverUrl = this._url(blob); }
    }
  }

  private async _resolveToc(opf: Document): Promise<void> {
    let navItem: ManifestItem | null = null;
    for (const id in this.manifest) {
      if (/\bnav\b/.test(this.manifest[id].props)) { navItem = this.manifest[id]; break; }
    }
    if (navItem) {
      const xml = await this._text(navItem.path);
      if (xml) { this._parseNav(xml, navItem.path); if (this.toc.length) return; }
    }
    const tocId = opf.querySelector('spine')?.getAttribute('toc');
    const ncxItem = (tocId && this.manifest[tocId])
      || Object.values(this.manifest).find((m) => m.type === 'application/x-dtbncx+xml');
    if (ncxItem) {
      const xml = await this._text(ncxItem.path);
      if (xml) this._parseNcx(xml, ncxItem.path);
    }
    if (!this.toc.length) {
      this.toc = this.spine.map((it, i) => ({
        label: `Seção ${i + 1}`, href: it.href, path: it.path, spineIndex: i, fragment: null,
      }));
    }
  }

  private _addTocEntry(label: string, path: string, fragment: string | null): void {
    const clean = normalize(path.split('#')[0]);
    const spineIndex = this._pathToSpineIndex[clean];
    this.toc.push({ label, href: path, path: clean, spineIndex: spineIndex ?? null, fragment });
  }

  private _parseNav(xml: string, navPath: string): void {
    const doc = new DOMParser().parseFromString(xml, 'application/xhtml+xml');
    const nav = doc.querySelector('nav[*|type="toc"]') || doc.querySelector('nav');
    if (!nav) return;
    nav.querySelectorAll('a[href]').forEach((a) => {
      const label = (a.textContent || '').trim();
      const href = a.getAttribute('href');
      if (label && href) this._addTocEntry(label, resolvePath(navPath, href), href.split('#')[1] || null);
    });
  }

  private _parseNcx(xml: string, ncxPath: string): void {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const navPoints = doc.getElementsByTagNameNS(NS.ncx, 'navPoint');
    const list = navPoints.length ? Array.from(navPoints) : Array.from(doc.querySelectorAll('navPoint'));
    list.forEach((np) => {
      const label = np.querySelector('navLabel > text')?.textContent?.trim();
      const src = np.querySelector('content')?.getAttribute('src');
      if (label && src) this._addTocEntry(label, resolvePath(ncxPath, src), src.split('#')[1] || null);
    });
  }

  async loadSection(index: number): Promise<SectionResult> {
    const item = this.spine[index];
    if (!item) return { html: '', sectionIndex: index };
    const raw = await this._text(item.path);
    if (raw === null) return { html: '', sectionIndex: index };

    const doc = parseContent(raw);
    const body = doc.querySelector('body') || doc.documentElement;

    // Security: EPUB content is untrusted. <script> injected via innerHTML
    // doesn't execute, but inline handlers (onclick/onerror), embedded
    // browsing contexts and javascript: URLs would — strip them all.
    body.querySelectorAll('script, iframe, object, embed, form, base, meta, style, link').forEach((n) => n.remove());
    body.querySelectorAll('*').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on')) el.removeAttribute(attr.name);
        else if ((name === 'href' || name === 'src' || name === 'xlink:href' || name === 'formaction')
          && /^\s*(javascript:|vbscript:|data:text\/html)/i.test(attr.value)) el.removeAttribute(attr.name);
      }
    });

    body.querySelectorAll('[style]').forEach((n) => n.removeAttribute('style'));
    body.querySelectorAll('[bgcolor], [color], [face]').forEach((n) => {
      n.removeAttribute('bgcolor'); n.removeAttribute('color'); n.removeAttribute('face');
    });

    await Promise.all(Array.from(body.querySelectorAll('img')).map(async (img) => {
      const src = img.getAttribute('src');
      if (!src) return;
      const blob = await this._blob(resolvePath(item.path, src));
      if (blob) img.setAttribute('src', this._url(blob));
      img.removeAttribute('loading');
    }));
    await Promise.all(Array.from(body.querySelectorAll('image')).map(async (im) => {
      const href = im.getAttribute('xlink:href') || im.getAttribute('href');
      if (!href) return;
      const blob = await this._blob(resolvePath(item.path, href));
      if (blob) { const u = this._url(blob); im.setAttribute('href', u); im.setAttribute('xlink:href', u); }
    }));

    body.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href');
      if (!href) return;
      if (/^https?:\/\//i.test(href)) {
        // External link: open in a new tab, never navigate the app away.
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
      } else if (href.startsWith('#')) {
        // Same-file anchor (footnotes usually look like this).
        a.setAttribute('data-internal', item.path + href);
        a.removeAttribute('href');
      } else if (!/^[a-z]+:/i.test(href)) {
        // Link into another section — keep the #fragment for anchor jumps.
        const frag = href.split('#')[1];
        a.setAttribute('data-internal', resolvePath(item.path, href) + (frag ? '#' + frag : ''));
        a.removeAttribute('href');
      } else {
        a.removeAttribute('href'); // other schemes (mailto:, file:, …): disarm
      }
    });

    return { html: body.innerHTML, sectionIndex: index };
  }

  get spineCount(): number { return this.spine.length; }

  /** Spine index for a (normalized) content path, or null. */
  spineIndexOf(path: string): number | null {
    return this._pathToSpineIndex[normalize(path)] ?? null;
  }

  /** Plain text of the element with `id` inside the section at `path`
   *  (used for footnote popups). */
  async fragmentText(path: string, id: string): Promise<string | null> {
    const raw = await this._text(normalize(path));
    if (!raw) return null;
    const doc = parseContent(raw);
    const el = doc.querySelector(`[id="${CSS.escape(id)}"]`);
    if (!el) return null;
    return (el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  private _sectionTexts: (string | null)[] | null = null;
  /** Plain text of a section, in the SAME coordinate system as the rendered
   *  DOM's textContent (i.e. after the sanitizer removes script/style/etc),
   *  so char offsets found here are valid for anchors and positioning. */
  async sectionText(index: number): Promise<string> {
    if (!this._sectionTexts) this._sectionTexts = new Array(this.spine.length).fill(null);
    const cached = this._sectionTexts[index];
    if (cached != null) return cached;
    const item = this.spine[index];
    const raw = item ? await this._text(item.path) : null;
    let text = '';
    if (raw) {
      const doc = parseContent(raw);
      const body = doc.querySelector('body') || doc.documentElement;
      body.querySelectorAll('script, iframe, object, embed, form, base, meta, style, link').forEach((n) => n.remove());
      text = body.textContent || '';
    }
    this._sectionTexts[index] = text;
    return text;
  }

  private _sectionChars: number[] | null = null;
  /** Approximate text length (chars) of every spine section — used to weight
   *  progress by real content size instead of "1 section = 1 unit". Cached;
   *  costs one decompression pass over the book. */
  async sectionSizes(): Promise<number[]> {
    if (this._sectionChars) return this._sectionChars;
    this._sectionChars = await Promise.all(this.spine.map(async (it) => {
      const raw = await this._text(it.path);
      if (!raw) return 0;
      return raw
        .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
        .replace(/<[^>]*>/g, '')
        .replace(/\s+/g, ' ')
        .length;
    }));
    return this._sectionChars;
  }

  close(): void {
    this._urls.forEach((u) => URL.revokeObjectURL(u));
    this._urls = [];
  }
}
