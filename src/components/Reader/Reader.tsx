import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Icon } from '../ui/Icon';
import { AppearancePanel } from './AppearancePanel';
import { ReaderEngine, type ReaderSnapshot } from './ReaderEngine';
import { EpubBook } from '../../lib/epub/parser';
import { library } from '../../lib/storage/providers';
import { useSettings, updateSettings } from '../../state/useSettings';
import { showLoader, hideLoader, toast } from '../ui/feedback';
import s from './Reader.module.css';

type Overlay = 'none' | 'toc' | 'stats' | 'panel';

const DEFAULT_SNAP: ReaderSnapshot = {
  section: 0, page: 0, pageCount: 1, progress: 0, locLabel: '', timeLabel: '',
  chromeVisible: true, atEnd: false, selection: null, dict: null,
};
const NOOP_SUBSCRIBE = () => () => {};
const GET_DEFAULT = () => DEFAULT_SNAP;

interface Props { bookId: string; onBack: () => void; }

export function Reader({ bookId, onBack }: Props) {
  const settings = useSettings();
  const readerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const scrollViewportRef = useRef<HTMLDivElement>(null);
  const scrollColumnRef = useRef<HTMLDivElement>(null);

  const [engine, setEngine] = useState<ReaderEngine | null>(null);
  const [overlay, setOverlay] = useState<Overlay>('none');
  const [title, setTitle] = useState('');

  // Open the book once, build the engine on the mounted DOM.
  useEffect(() => {
    let cancelled = false;
    let localEngine: ReaderEngine | null = null;
    let localBook: EpubBook | null = null;

    (async () => {
      showLoader('Abrindo livro…');
      try {
        const meta = await library.getBook(bookId);
        if (!meta) throw new Error('Livro não encontrado');
        const blob = await library.getFile(bookId);
        if (!blob) throw new Error('Arquivo do livro ausente');
        localBook = await EpubBook.open(blob);
        if (cancelled) { localBook.close(); return; }
        setTitle(meta.title);
        localEngine = new ReaderEngine(localBook, meta, {
          readerEl: readerRef.current!,
          viewport: viewportRef.current!,
          content: contentRef.current!,
          scrollViewport: scrollViewportRef.current!,
          scrollColumn: scrollColumnRef.current!,
        });
        await localEngine.start();
        if (cancelled) { localEngine.destroy(); localBook.close(); return; }
        setEngine(localEngine);
      } catch (err) {
        hideLoader();
        toast('Não foi possível abrir: ' + (err instanceof Error ? err.message : String(err)), 'error');
        onBack();
        return;
      }
      hideLoader();
    })();

    return () => {
      cancelled = true;
      localEngine?.destroy();
      localBook?.close();
    };
  }, [bookId, onBack]);

  const snap = useSyncExternalStore(
    engine ? engine.subscribe : NOOP_SUBSCRIBE,
    engine ? engine.getSnapshot : GET_DEFAULT,
  );

  // Keep chrome visible while an overlay is open.
  useEffect(() => { engine?.setOverlayOpen(overlay !== 'none'); }, [engine, overlay]);

  // End-of-book toast.
  useEffect(() => { if (snap.atEnd) toast('Você chegou ao fim do livro 🎉'); }, [snap.atEnd]);

  // Escape closes overlays.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOverlay('none'); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toggle = useCallback((o: Overlay) => setOverlay((cur) => (cur === o ? 'none' : o)), []);
  const chromeHidden = !snap.chromeVisible && overlay === 'none';

  return (
    <div ref={readerRef} className={s.reader} onMouseMove={() => engine?.showChrome()}>
      {/* reading surface */}
      <div className={s.surface}>
        <div ref={viewportRef} className={s.viewport} style={{ display: settings.mode === 'paged' ? undefined : 'none' }}>
          <div ref={contentRef} className={`${s.columns} reader-content`} data-testid="reader-content" />
        </div>
        <div ref={scrollViewportRef} data-testid="scroll-viewport" className={`${s.scrollViewport} ereader-scroll`} style={{ display: settings.mode === 'scroll' ? undefined : 'none' }}>
          <div ref={scrollColumnRef} className={`${s.scrollColumn} reader-content`} />
        </div>
      </div>

      {/* page-turn hit areas (paged only) */}
      {settings.mode === 'paged' && (
        <>
          <button className={`${s.hit} ${s.hitLeft}`} onClick={() => engine?.prevPage()} />
          <button className={`${s.hit} ${s.hitRight}`} onClick={() => engine?.nextPage()} />
        </>
      )}

      {/* top chrome */}
      <header className={`${s.chromeTop}${chromeHidden ? ' ' + s.hidden : ''}`}>
        <button className={s.btnText} onClick={onBack}><Icon name="back" size={17} /> Biblioteca</button>
        <button className={s.btnTitle} data-testid="toc-btn" onClick={() => toggle('toc')}>
          <Icon name="menu" /> <span data-testid="reader-title">{title}</span>
        </button>
        <div className={s.spacer} />
        <div className={s.actions}>
          <button className={s.iconBtn} title="Estatísticas" onClick={() => toggle('stats')}><Icon name="stats" /></button>
          <button className={s.iconBtn} data-testid="mode-btn" title="Modo de leitura"
            onClick={() => updateSettings({ mode: settings.mode === 'paged' ? 'scroll' : 'paged' })}>
            <Icon name={settings.mode === 'paged' ? 'pagedView' : 'scrollView'} />
          </button>
          <button className={`${s.iconBtn} ${s.wide}${overlay === 'panel' ? ' ' + s.active : ''}`} data-testid="appearance-btn" title="Aparência" onClick={() => toggle('panel')}>
            <span className={s.aa}>Aa</span>
          </button>
        </div>
      </header>

      {/* bottom chrome */}
      <footer className={`${s.chromeBottom}${chromeHidden ? ' ' + s.hidden : ''}`}>
        <div className={s.locInfo}>
          <span data-testid="loc-label">{snap.locLabel}</span><span className={s.dot}>·</span><span>{snap.timeLabel}</span>
        </div>
        <div className={s.progWrap}>
          <div className={s.progTrack}><div style={{ width: `${Math.round(snap.progress * 100)}%` }} /></div>
          <span className={s.progPct} data-testid="prog-pct">{Math.round(snap.progress * 100)}%</span>
        </div>
        <div className={s.kbdHints}>
          <kbd>←</kbd><kbd>→</kbd><span style={{ marginLeft: 2 }}>virar página · </span><kbd>espaço</kbd>
        </div>
      </footer>

      {/* selection toolbar */}
      {snap.selection && engine && (
        <div className={s.selToolbar} style={{ left: snap.selection.x, top: snap.selection.y - 52 }}>
          <button onClick={async () => { await engine.addHighlight(); toast('Destaque salvo'); }}>
            <span className={s.hlSwatch} /> Destacar
          </button>
          <div className={s.sep} />
          <button onClick={async () => { const n = prompt('Nota:', ''); if (n != null) { await engine.addNote(n); toast('Nota salva'); } else engine.clearSelection(); }}>
            <Icon name="note" size={14} /> Nota
          </button>
          <div className={s.sep} />
          <button onClick={() => engine.doLookup()}><Icon name="book" size={14} /> Definir</button>
        </div>
      )}

      {/* dictionary popup */}
      {snap.dict && engine && (
        <>
          <div className={s.overlay} style={{ zIndex: 59 }} onClick={() => engine.closeDict()} />
          <div className={s.dict} style={{
            left: Math.max(180, Math.min(snap.dict.x, (readerRef.current?.clientWidth ?? 1000) - 160)),
            top: snap.dict.y + 16,
          }}>
            <div className={s.dictHead}>
              <span className={s.dictWord}>{snap.dict.result.word}</span>
              <span className={s.dictPos}>{snap.dict.result.pos}</span>
            </div>
            <p className={s.dictDef}>{snap.dict.result.definition}</p>
            <div className={s.dictActions}>
              <button onClick={() => window.open('https://pt.wikipedia.org/wiki/' + encodeURIComponent(snap.dict!.result.word), '_blank')}>Wikipédia</button>
              <button onClick={() => window.open('https://translate.google.com/?sl=auto&tl=en&text=' + encodeURIComponent(snap.dict!.result.word), '_blank')}>Traduzir</button>
            </div>
          </div>
        </>
      )}

      {/* TOC drawer */}
      {overlay === 'toc' && engine && (
        <>
          <div className={s.overlayDim} onClick={() => setOverlay('none')} />
          <aside className={`${s.tocDrawer} ereader-scroll`}>
            <div className={s.tocHead}>
              <div>
                <div className={s.kicker}>Sumário</div>
                <div className={s.tocTitle}>{title}</div>
              </div>
              <button className={s.iconBtn} onClick={() => setOverlay('none')}><Icon name="close" /></button>
            </div>
            <div className={s.tocList}>
              {engine.toc.map((ch, i) => (
                <button key={i} data-testid="toc-item" className={`${s.tocItem}${ch.spineIndex === snap.section ? ' ' + s.active : ''}`}
                  onClick={() => { if (ch.spineIndex != null) { engine.goToSection(ch.spineIndex); setOverlay('none'); } }}>
                  <span className={s.num}>{String(i + 1).padStart(2, '0')}</span>
                  <span className={s.ttl}>{ch.label}</span>
                </button>
              ))}
            </div>
          </aside>
        </>
      )}

      {/* stats popover */}
      {overlay === 'stats' && engine && (
        <>
          <div className={s.overlay} onClick={() => setOverlay('none')} />
          <div className={s.statsCard}>
            <div className={s.kicker} style={{ marginBottom: 16 }}>Este livro</div>
            <div className={s.statsGrid}>
              {engine.statsFor().map((st, i) => (
                <div key={i}>
                  <div className={s.value}>{st.value}</div>
                  <div className={s.label}>{st.label}</div>
                </div>
              ))}
            </div>
            <div className={s.statsDivider} />
            <div className={s.statsStreak}>Você está lendo "{engine.metaInfo.title}" de {engine.metaInfo.author}.</div>
          </div>
        </>
      )}

      {/* appearance panel */}
      {overlay === 'panel' && (
        <>
          <div className={s.overlay} onClick={() => setOverlay('none')} />
          <AppearancePanel onClose={() => setOverlay('none')} />
        </>
      )}
    </div>
  );
}
