/* ============================================================
   Storage providers.
   The whole app talks to `library` (facade). A provider abstracts
   *where books + progress live*. Adding Google Drive (Fase 3) is
   implementing StorageProvider + swapping `active` — no UI changes.
   ============================================================ */

import { db } from './db';
import type { BookMeta, Highlight, ProgressPatch, StorageProvider } from '../../types';

export class LocalProvider implements StorageProvider {
  id = 'local';
  label = 'Neste dispositivo';

  listBooks() { return db.allBooks(); }
  getBook(id: string) { return db.getBook(id); }
  saveBook(meta: BookMeta) { return db.putBook(meta); }
  deleteBook(id: string) { return db.deleteBook(id); }

  saveFile(id: string, blob: Blob) { return db.putFile(id, blob); }
  getFile(id: string) { return db.getFile(id); }

  saveCover(id: string, blob: Blob) { return db.putCover(id, blob); }
  getCover(id: string) { return db.getCover(id); }

  async saveProgress(id: string, patch: ProgressPatch) {
    const b = await db.getBook(id);
    if (!b) return;
    Object.assign(b, patch, { updatedAt: Date.now() });
    await db.putBook(b);
  }

  listHighlights(bookId: string) { return db.highlightsFor(bookId); }
  saveHighlight(h: Highlight) { return db.putHighlight(h); }
  deleteHighlight(id: string) { return db.deleteHighlight(id); }
}

/* ---------- Google Drive provider (FUTURE / premium) ----------
   Documents the contract. When implemented it will use Google Identity
   Services (drive.appdata scope) for manual backup()/restore() of a bundle
   (books.json + progress + epub files) — not auto-sync. Not registered yet;
   the app runs fully on LocalProvider.
*/
export class GoogleDriveProvider {
  id = 'gdrive';
  label = 'Google Drive';
  available = false;
  async connect(): Promise<never> { throw new Error('Google Drive sync ainda não implementado (fase 3).'); }
  async backup(): Promise<never> { throw new Error('not-implemented'); }
  async restore(): Promise<never> { throw new Error('not-implemented'); }
}

class Library implements StorageProvider {
  local = new LocalProvider();
  private active: StorageProvider = this.local;

  get id() { return this.active.id; }
  get label() { return this.active.label; }

  listBooks() { return this.active.listBooks(); }
  getBook(id: string) { return this.active.getBook(id); }
  saveBook(meta: BookMeta) { return this.active.saveBook(meta); }
  deleteBook(id: string) { return this.active.deleteBook(id); }
  saveFile(id: string, blob: Blob) { return this.active.saveFile(id, blob); }
  getFile(id: string) { return this.active.getFile(id); }
  saveCover(id: string, blob: Blob) { return this.active.saveCover(id, blob); }
  getCover(id: string) { return this.active.getCover(id); }
  saveProgress(id: string, patch: ProgressPatch) { return this.active.saveProgress(id, patch); }
  listHighlights(bookId: string) { return this.active.listHighlights(bookId); }
  saveHighlight(h: Highlight) { return this.active.saveHighlight(h); }
  deleteHighlight(id: string) { return this.active.deleteHighlight(id); }

  getKV<T>(k: string, fallback: T) { return db.getKV<T>(k, fallback); }
  setKV(k: string, v: unknown) { return db.setKV(k, v); }
}

export const library = new Library();
