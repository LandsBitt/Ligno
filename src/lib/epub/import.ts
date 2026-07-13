/* Import .epub files: parse metadata + cover, store blob + metadata. */

import { EpubBook } from './parser';
import { library } from '../storage/providers';
import type { BookMeta } from '../../types';

function uid(): string {
  return 'b_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export async function importEpub(file: File): Promise<BookMeta> {
  const book = await EpubBook.open(file);
  const id = uid();

  let coverDataUrl: string | null = null;
  if (book.coverBlob && book.coverBlob.size < 900 * 1024) {
    try { coverDataUrl = await blobToDataUrl(book.coverBlob); } catch { /* ignore */ }
  }

  const meta: BookMeta = {
    id,
    title: book.meta.title,
    author: book.meta.author,
    language: book.meta.language,
    publisher: book.meta.publisher,
    imprint: book.meta.publisher || 'EPUB',
    fileName: file.name || book.meta.title + '.epub',
    fileSize: file.size || 0,
    cover: coverDataUrl,
    hasCover: !!coverDataUrl,
    spineCount: book.spineCount,
    addedAt: Date.now(),
    updatedAt: Date.now(),
    status: 'unread',
    progress: 0,
    location: { section: 0, page: 0 },
    tags: [],
  };

  await library.saveFile(id, file);
  await library.saveBook(meta);
  book.close();
  return meta;
}

export interface ImportOutcome {
  added: BookMeta[];
  errors: { name: string; message: string }[];
}

export async function importFiles(fileList: FileList | File[]): Promise<ImportOutcome> {
  const files = Array.from(fileList).filter((f) => /\.epub$/i.test(f.name) || f.type === 'application/epub+zip');
  const added: BookMeta[] = [];
  const errors: { name: string; message: string }[] = [];
  for (const f of files) {
    try {
      added.push(await importEpub(f));
    } catch (err) {
      errors.push({ name: f.name, message: err instanceof Error ? err.message : String(err) });
    }
  }
  return { added, errors };
}
