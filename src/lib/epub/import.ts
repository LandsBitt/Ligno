/* Import .epub files: parse metadata + cover, store blob + metadata.
   Duplicates (same dc:identifier, or same title+author+size) are skipped. */

import { EpubBook } from './parser';
import { library } from '../storage/providers';
import type { BookMeta } from '../../types';

function uid(): string {
  return 'b_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

export class DuplicateBookError extends Error {
  constructor(public title: string) {
    super(`"${title}" já está na biblioteca`);
    this.name = 'DuplicateBookError';
  }
}

function isDuplicate(existing: BookMeta[], identifier: string, title: string, author: string, size: number): boolean {
  return existing.some((b) =>
    (identifier && b.identifier === identifier) ||
    (b.title === title && b.author === author && b.fileSize === size));
}

export async function importEpub(file: File, existing: BookMeta[]): Promise<BookMeta> {
  const book = await EpubBook.open(file);
  try {
    if (isDuplicate(existing, book.meta.identifier, book.meta.title, book.meta.author, file.size || 0)) {
      throw new DuplicateBookError(book.meta.title);
    }
    const id = uid();

    let hasCover = false;
    if (book.coverBlob) {
      try { await library.saveCover(id, book.coverBlob); hasCover = true; } catch { /* cover is optional */ }
    }

    const meta: BookMeta = {
      id,
      title: book.meta.title,
      author: book.meta.author,
      language: book.meta.language,
      publisher: book.meta.publisher,
      identifier: book.meta.identifier,
      imprint: book.meta.publisher || 'EPUB',
      fileName: file.name || book.meta.title + '.epub',
      fileSize: file.size || 0,
      cover: null,               // covers live as Blobs since DB v2
      hasCover,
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
    return meta;
  } finally {
    book.close();
  }
}

export interface ImportOutcome {
  added: BookMeta[];
  skipped: { name: string; title: string }[];
  errors: { name: string; message: string }[];
}

export async function importFiles(fileList: FileList | File[]): Promise<ImportOutcome> {
  const files = Array.from(fileList).filter((f) => /\.epub$/i.test(f.name) || f.type === 'application/epub+zip');
  const existing = await library.listBooks();
  const added: BookMeta[] = [];
  const skipped: { name: string; title: string }[] = [];
  const errors: { name: string; message: string }[] = [];
  for (const f of files) {
    try {
      const meta = await importEpub(f, [...existing, ...added]);
      added.push(meta);
    } catch (err) {
      if (err instanceof DuplicateBookError) skipped.push({ name: f.name, title: err.title });
      else errors.push({ name: f.name, message: err instanceof Error ? err.message : String(err) });
    }
  }
  return { added, skipped, errors };
}
