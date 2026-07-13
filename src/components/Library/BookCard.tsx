import { Icon } from '../ui/Icon';
import { paletteFor, shade } from '../../lib/constants';
import type { BookMeta } from '../../types';
import s from './Library.module.css';

function statusLabel(b: BookMeta): string {
  if (b.status === 'reading') return Math.round((b.progress || 0) * 100) + '% lido';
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
  return (
    <div className={s.book} data-testid="book" onClick={() => onOpen(book.id)}>
      <div className={s.cover}>
        {book.cover ? (
          <img src={book.cover} alt={book.title} />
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
        {book.progress > 0 && (
          <div className={s.progressBar}><div style={{ width: `${book.progress * 100}%` }} /></div>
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
