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
function resolvePath(base: string, rel: string): string {
  if (/^[a-z]+:\/\//i.test(rel) || rel.startsWith('data:')) return rel;
  const baseDir = dirname(base);
  const raw = decodeURIComponent(rel.split('#')[0]);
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
        label: `Seção ${i + 1}`, href: it.href, path: it.path, spineIndex: i,
      }));
    }
  }

  private _addTocEntry(label: string, path: string): void {
    const clean = normalize(path.split('#')[0]);
    const spineIndex = this._pathToSpineIndex[clean];
    this.toc.push({ label, href: path, path: clean, spineIndex: spineIndex ?? null });
  }

  private _parseNav(xml: string, navPath: string): void {
    const doc = new DOMParser().parseFromString(xml, 'application/xhtml+xml');
    const nav = doc.querySelector('nav[*|type="toc"]') || doc.querySelector('nav');
    if (!nav) return;
    nav.querySelectorAll('a[href]').forEach((a) => {
      const label = (a.textContent || '').trim();
      const href = a.getAttribute('href');
      if (label && href) this._addTocEntry(label, resolvePath(navPath, href));
    });
  }

  private _parseNcx(xml: string, ncxPath: string): void {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const navPoints = doc.getElementsByTagNameNS(NS.ncx, 'navPoint');
    const list = navPoints.length ? Array.from(navPoints) : Array.from(doc.querySelectorAll('navPoint'));
    list.forEach((np) => {
      const label = np.querySelector('navLabel > text')?.textContent?.trim();
      const src = np.querySelector('content')?.getAttribute('src');
      if (label && src) this._addTocEntry(label, resolvePath(ncxPath, src));
    });
  }

  async loadSection(index: number): Promise<SectionResult> {
    const item = this.spine[index];
    if (!item) return { html: '', sectionIndex: index };
    const raw = await this._text(item.path);
    if (raw === null) return { html: '', sectionIndex: index };

    const doc = new DOMParser().parseFromString(raw, 'application/xhtml+xml');
    const body = doc.querySelector('body') || doc.documentElement;

    body.querySelectorAll('style, link[rel="stylesheet"]').forEach((n) => n.remove());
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
      if (href && !/^[a-z]+:\/\//i.test(href) && !href.startsWith('#')) {
        a.setAttribute('data-internal', resolvePath(item.path, href));
        a.removeAttribute('href');
        (a as HTMLElement).style.cursor = 'default';
      }
    });

    return { html: body.innerHTML, sectionIndex: index };
  }

  get spineCount(): number { return this.spine.length; }

  close(): void {
    this._urls.forEach((u) => URL.revokeObjectURL(u));
    this._urls = [];
  }
}
