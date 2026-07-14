/* IndexedDB wrapper. Stores: books, files (raw epub blobs), covers (image
   blobs — v2), highlights, kv. */

import type { BookMeta, Highlight } from '../../types';

const DB_NAME = 'leitor-epub';
const DB_VERSION = 2;

let _dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const database = req.result;
      if (!database.objectStoreNames.contains('books')) {
        const s = database.createObjectStore('books', { keyPath: 'id' });
        s.createIndex('addedAt', 'addedAt');
      }
      if (!database.objectStoreNames.contains('files')) {
        database.createObjectStore('files', { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains('highlights')) {
        const s = database.createObjectStore('highlights', { keyPath: 'id' });
        s.createIndex('bookId', 'bookId');
      }
      if (!database.objectStoreNames.contains('kv')) {
        database.createObjectStore('kv', { keyPath: 'key' });
      }
      // v2: covers live as Blobs in their own store. BookMeta.cover (data
      // URL) remains only as the legacy path for books imported before v2.
      if (!database.objectStoreNames.contains('covers')) {
        database.createObjectStore('covers', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return _dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => Promise<T> | T): Promise<T> {
  return openDB().then((database) => new Promise<T>((resolve, reject) => {
    const t = database.transaction(store, mode);
    const s = t.objectStore(store);
    let result: T;
    Promise.resolve(fn(s)).then((r) => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

function reqPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

interface FileRec { id: string; blob: Blob; }
interface KVRec { key: string; value: unknown; }

export const db = {
  putBook(book: BookMeta) { return tx('books', 'readwrite', (s) => reqPromise(s.put(book))); },
  getBook(id: string) { return tx('books', 'readonly', (s) => reqPromise<BookMeta | undefined>(s.get(id))); },
  allBooks() { return tx('books', 'readonly', (s) => reqPromise<BookMeta[]>(s.getAll())); },
  async deleteBook(id: string) {
    await tx('books', 'readwrite', (s) => reqPromise(s.delete(id)));
    await tx('files', 'readwrite', (s) => reqPromise(s.delete(id)));
    await tx('covers', 'readwrite', (s) => reqPromise(s.delete(id)));
    const hs = await this.highlightsFor(id);
    await Promise.all(hs.map((h) => tx('highlights', 'readwrite', (s) => reqPromise(s.delete(h.id)))));
  },

  putFile(id: string, blob: Blob) { return tx('files', 'readwrite', (s) => reqPromise(s.put({ id, blob } as FileRec))); },
  async getFile(id: string): Promise<Blob | null> {
    const rec = await tx('files', 'readonly', (s) => reqPromise<FileRec | undefined>(s.get(id)));
    return rec ? rec.blob : null;
  },

  putCover(id: string, blob: Blob) { return tx('covers', 'readwrite', (s) => reqPromise(s.put({ id, blob } as FileRec))); },
  async getCover(id: string): Promise<Blob | null> {
    const rec = await tx('covers', 'readonly', (s) => reqPromise<FileRec | undefined>(s.get(id)));
    return rec ? rec.blob : null;
  },

  putHighlight(h: Highlight) { return tx('highlights', 'readwrite', (s) => reqPromise(s.put(h))); },
  deleteHighlight(id: string) { return tx('highlights', 'readwrite', (s) => reqPromise(s.delete(id))); },
  highlightsFor(bookId: string) {
    return tx('highlights', 'readonly', (s) => reqPromise<Highlight[]>(s.index('bookId').getAll(bookId)));
  },

  setKV(key: string, value: unknown) { return tx('kv', 'readwrite', (s) => reqPromise(s.put({ key, value } as KVRec))); },
  async getKV<T>(key: string, fallback: T): Promise<T> {
    const rec = await tx('kv', 'readonly', (s) => reqPromise<KVRec | undefined>(s.get(key)));
    return rec ? (rec.value as T) : fallback;
  },
};
