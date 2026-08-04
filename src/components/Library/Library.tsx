import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../ui/Icon';
import { Logo } from '../ui/Logo';
import { BookCard } from './BookCard';
import { library } from '../../lib/storage/providers';
import { SORTS } from '../../lib/constants';
import { pickEpubFiles, runImport } from '../../lib/epub/pick';
import { toast } from '../ui/feedback';
import type { BookMeta, BookStatus } from '../../types';
import s from './Library.module.css';

const COLLECTIONS: { key: string; label: string; icon: string; status?: BookStatus }[] = [
  { key: 'all', label: 'Todos os livros', icon: '📚' },
  { key: 'reading', label: 'Lendo agora', icon: '📖', status: 'reading' },
  { key: 'unread', label: 'Não lidos', icon: '🔖', status: 'unread' },
  { key: 'finished', label: 'Concluídos', icon: '✓', status: 'finished' },
];

/** Authorship credit + link back to the repo. Rendered twice: pinned to the
 *  bottom of the sidebar on desktop, and after the grid on mobile — there the
 *  sidebar collapses into a horizontal strip of pills with no room for it. */
function Credit({ className }: { className: string }) {
  return (
    <div className={`${s.credit} ${className}`}>
      <span>Ligno · feito por Roland Bittencourt</span>
      <a href="https://github.com/LandsBitt/Ligno" target="_blank" rel="noopener noreferrer">
        GitHub ↗
      </a>
    </div>
  );
}

interface Props {
  onOpenBook: (id: string) => void;
}

export function Library({ onOpenBook }: Props) {
  const [allBooks, setAllBooks] = useState<BookMeta[]>([]);
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState('recent');
  const [collection, setCollection] = useState('all');
  const [sortOpen, setSortOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  /** Books hidden while their undo-delete toast is alive. */
  const [pendingDelete, setPendingDelete] = useState<ReadonlySet<string>>(new Set());

  const refresh = useCallback(async () => { setAllBooks(await library.listBooks()); }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const books = useMemo(() => allBooks.filter((b) => !pendingDelete.has(b.id)), [allBooks, pendingDelete]);

  const counts = useMemo(() => ({
    all: books.length,
    reading: books.filter((b) => b.status === 'reading').length,
    unread: books.filter((b) => b.status === 'unread').length,
    finished: books.filter((b) => b.status === 'finished').length,
  }), [books]);

  const filtered = useMemo(() => {
    let list = books.slice();
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((b) => (b.title + ' ' + b.author).toLowerCase().includes(q));
    const col = COLLECTIONS.find((c) => c.key === collection);
    if (col?.status) list = list.filter((b) => b.status === col.status);

    if (sortKey === 'title') list.sort((a, b) => a.title.localeCompare(b.title));
    else if (sortKey === 'author') list.sort((a, b) => a.author.localeCompare(b.author));
    else if (sortKey === 'progress') list.sort((a, b) => Math.max(b.furthest ?? 0, b.progress ?? 0) - Math.max(a.furthest ?? 0, a.progress ?? 0));
    else list.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    return list;
  }, [books, query, collection, sortKey]);

  // Undo-style delete: hide immediately, only actually delete when the
  // toast expires without "Desfazer" being clicked.
  const removeBook = useCallback((b: BookMeta) => {
    setPendingDelete((prev) => new Set(prev).add(b.id));
    const unhide = () => setPendingDelete((prev) => {
      const next = new Set(prev); next.delete(b.id); return next;
    });
    toast(`"${b.title}" removido`, '', {
      ms: 5000,
      action: { label: 'Desfazer', onClick: unhide },
      onExpire: async () => {
        await library.deleteBook(b.id);
        unhide();
        refresh();
      },
    });
  }, [refresh]);

  // drag & drop
  const onDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault(); dragDepth.current = 0; setDragging(false);
    if (e.dataTransfer?.files.length) { await runImport(e.dataTransfer.files); refresh(); }
  }, [refresh]);

  const activeCol = COLLECTIONS.find((c) => c.key === collection);

  return (
    <div
      className={`${s.lib}${dragging ? ' ' + s.dragOver : ''}`}
      onDragEnter={(e) => { e.preventDefault(); dragDepth.current++; setDragging(true); }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={() => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); }}
      onDrop={onDrop}
    >
      <header className={s.header} data-testid="lib-header">
        <div className={s.brand}>
          <Logo size={30} />
          <span className={s.brandName}>Ligno</span>
        </div>
        <div className={s.searchWrap}>
          <Icon name="search" size={16} />
          <input
            className={s.searchInput}
            placeholder="Buscar por título, autor…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className={s.spacer} />
        <div className={s.sortWrap} onMouseLeave={() => setSortOpen(false)}>
          <button className={s.btn} onClick={() => setSortOpen((v) => !v)}>
            <Icon name="sort" size={15} /> {SORTS[sortKey]}
          </button>
          {sortOpen && (
            <div className={s.sortMenu}>
              {Object.keys(SORTS).map((k) => (
                <button key={k} className={k === sortKey ? s.active : ''} onClick={() => { setSortKey(k); setSortOpen(false); }}>
                  {SORTS[k]}
                </button>
              ))}
            </div>
          )}
        </div>
        <button className={s.btnPrimary} data-testid="import-btn" onClick={() => pickEpubFiles(() => refresh())}>
          <Icon name="plus" size={15} /> Importar EPUB
        </button>
      </header>

      <div className={s.body}>
        <nav className={s.nav}>
          <div className={s.navLabel}>Biblioteca</div>
          {COLLECTIONS.map((c) => (
            <button
              key={c.key}
              className={`${s.navBtn}${collection === c.key ? ' ' + s.active : ''}`}
              onClick={() => setCollection(c.key)}
            >
              <span className={s.left}>{c.icon} {c.label}</span>
              <span className={s.count}>{counts[c.key as keyof typeof counts]}</span>
            </button>
          ))}
          <Credit className={s.creditNav} />
        </nav>

        <main className={`${s.main} ereader-scroll`}>
          <div className={s.mainHead}>
            <div>
              <h1>{activeCol ? activeCol.label : 'Todos os livros'}</h1>
              <p>{filtered.length ? `${filtered.length} ${filtered.length === 1 ? 'livro' : 'livros'}` : 'Nenhum livro'}</p>
            </div>
          </div>

          {filtered.length > 0 ? (
            <div className={s.grid}>
              {filtered.map((b) => <BookCard key={b.id} book={b} onOpen={onOpenBook} onRemove={removeBook} />)}
            </div>
          ) : books.length === 0 ? (
            <div className={s.empty}>
              <div className={s.emptyIcon}><Icon name="upload" size={30} /></div>
              <h2 data-testid="empty-title">Sua estante começa aqui</h2>
              <p>Importe seus arquivos .epub para criar uma biblioteca com capas, progresso e coleções organizadas do seu jeito.</p>
              <div className={s.emptyActions}>
                <button className={s.primary} onClick={() => pickEpubFiles(() => refresh())}>Selecionar arquivos…</button>
              </div>
              <p className={s.emptyHint}>ou arraste arquivos .epub para esta janela</p>
            </div>
          ) : (
            <div className={s.empty}>
              <div className={s.emptyIcon}><Icon name="search" size={28} /></div>
              <h2>Nada encontrado</h2>
              <p>Nenhum livro corresponde à sua busca. Tente outro termo ou limpe os filtros.</p>
              <div className={s.emptyActions}>
                <button className={s.ghost} onClick={() => { setQuery(''); setCollection('all'); }}>Ver toda a biblioteca</button>
              </div>
            </div>
          )}

          <Credit className={s.creditMain} />
        </main>
      </div>
    </div>
  );
}
