import { useCallback, useEffect, useState } from 'react';
import { Library } from './components/Library/Library';
import { Reader } from './components/Reader/Reader';
import { library } from './lib/storage/providers';

/** Feature flags — Fase 3 flips these based on account/premium state. */
export const flags = {
  premium: false,
  adsEnabled: false,
};

type Route = { view: 'library' } | { view: 'reader'; bookId: string };

export function App() {
  const [route, setRoute] = useState<Route>({ view: 'library' });

  // Resume last book from #book=<id> on first load.
  useEffect(() => {
    const m = location.hash.match(/book=([^&]+)/);
    if (!m) return;
    let cancelled = false;
    library.getBook(decodeURIComponent(m[1])).then((b) => {
      if (b && !cancelled) setRoute({ view: 'reader', bookId: b.id });
    });
    return () => { cancelled = true; };
  }, []);

  const openBook = useCallback((bookId: string) => {
    history.replaceState(null, '', '#book=' + encodeURIComponent(bookId));
    setRoute({ view: 'reader', bookId });
  }, []);

  const backToLibrary = useCallback(() => {
    history.replaceState(null, '', location.pathname);
    setRoute({ view: 'library' });
  }, []);

  return route.view === 'library'
    ? <Library onOpenBook={openBook} />
    : <Reader bookId={route.bookId} onBack={backToLibrary} />;
}
