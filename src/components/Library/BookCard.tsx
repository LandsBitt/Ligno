import { useEffect, useState } from 'react';
import { Icon } from '../ui/Icon';
import { paletteFor, shade } from '../../lib/constants';
import { library } from '../../lib/storage/providers';
import type { BookMeta } from '../../types';
import s from './Library.module.css';

/** Cover URL for a book: legacy data URL straight from meta, or an object
 *  URL for the Blob in the `covers` store (revoked on unmount). */
function useCoverUrl(book: BookMeta): string | null {
  const [url, setUrl] = useState<string | null>(book.cover);
  useEffect(() => {
    // Legacy data-URL covers come straight from initial state; only the
    // Blob path needs async work. (Cards are keyed by book id.)
    if (book.cover || !book.hasCover) return;
    let objUrl: string | null = null;
    let cancelled = false;
    library.getCover(book.id).then((blob) => {
      if (blob && !cancelled) { objUrl = URL.createObjectURL(blob); setUrl(objUrl); }
    });
    return () => { cancelled = true; if (objUrl) URL.revokeObjectURL(objUrl); };
  }, [book.id, book.cover, book.hasCover]);
  return url;
}

/** Furthest point read — the library shows how far you GOT, not where the
 *  reader happens to be parked (rereading must not shrink this). */
function furthestOf(b: BookMeta): number {
  return Math.max(b.furthest ?? 0, b.progress ?? 0);
}

function statusLabel(b: BookMeta): string {
  if (b.status === 'reading') return Math.round(furthestOf(b) * 100) + '% lido';
  if (b.status === 'finished') return 'Concluído';
  return 'Não iniciado';
}

interface Props {
  book: BookMeta;
  onOpen: (id: string) => void;
  onRemove: (book: BookMeta) => void;
}

export function BookCard({ book, onOpen, onRemove }: Props) {
  const pal = paletteFor(book.id + book.title);
  const coverUrl = useCoverUrl(book);
  return (
    <div className={s.book} data-testid="book" onClick={() => onOpen(book.id)}>
      <div className={s.cover}>
        {coverUrl ? (
          <img src={coverUrl} alt={book.title} />
        ) : (
          <div
            className={s.coverGen}
            style={{ background: `linear-gradient(150deg, ${pal[0]}, ${shade(pal[0], -14)})`, color: pal[1] }}
          >
            <div className={s.imprint}>{book.imprint || 'EPUB'}</div>
            <div>
              <div className={s.gtitle}>{book.title}</div>
              <div className={s.rule} />
              <div className={s.gauthor}>{book.author}</div>
            </div>
          </div>
        )}
        {furthestOf(book) > 0 && (
          <div className={s.progressBar}><div style={{ width: `${furthestOf(book) * 100}%` }} /></div>
        )}
        <button
          className={s.remove}
          title="Remover"
          onClick={(e) => { e.stopPropagation(); onRemove(book); }}
        >
          <Icon name="trash" size={15} />
        </button>
      </div>
      <div className={s.meta}>
        <div className={s.title} data-testid="book-title">{book.title}</div>
        <div className={s.author}>{book.author}</div>
        <div className={s.status} data-testid="book-status">{statusLabel(book)}</div>
      </div>
    </div>
  );
}
