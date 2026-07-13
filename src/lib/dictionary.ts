/* ============================================================
   Dictionary lookup (pt).
   - Dicionário Aberto over the network with a short timeout.
   - Parses multiple senses + part of speech + synonyms from the TEI xml.
   - Caches results in IndexedDB (kv) so repeat lookups work offline.
   - Graceful placeholder when offline and uncached.
   Fase 3 adds inline translation.
   ============================================================ */

import type { DictResult, DictSense } from '../types';
import { library } from './storage/providers';

const PLACEHOLDER =
  'Definição indisponível offline e sem cache. Conecte-se à internet para consultar, ou use Traduzir.';

const cacheKey = (w: string) => 'dict:' + w.toLowerCase();

export async function lookup(word: string): Promise<DictResult> {
  const w = (word || '').trim();
  if (!w) return { word: '—', pos: '', definition: 'Nenhuma palavra selecionada.', offline: true };

  // 1. cache first (works offline)
  const cached = await library.getKV<DictResult | null>(cacheKey(w), null);
  if (cached) return cached;

  // 2. network
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3500);
    const res = await fetch('https://api.dicionario-aberto.net/word/' + encodeURIComponent(w.toLowerCase()), { signal: ctrl.signal });
    clearTimeout(t);
    if (res.ok) {
      const data = await res.json();
      const result = parseEntries(w, Array.isArray(data) ? data : []);
      if (result) { await library.setKV(cacheKey(w), result); return result; }
    }
  } catch { /* fall through */ }

  return { word: w, pos: '', definition: PLACEHOLDER, offline: true };
}

interface RawEntry { xml?: string; }

function parseEntries(word: string, entries: RawEntry[]): DictResult | null {
  const senses: DictSense[] = [];
  const synonyms = new Set<string>();

  for (const entry of entries) {
    if (!entry.xml) continue;
    let doc: Document;
    try { doc = new DOMParser().parseFromString(entry.xml, 'application/xml'); } catch { continue; }
    if (doc.querySelector('parsererror')) continue;

    const entryPos = clean(doc.querySelector('gramGrp pos, gramGrp')?.textContent);

    doc.querySelectorAll('sense').forEach((sense) => {
      const def = clean(sense.querySelector('def')?.textContent) || clean(sense.textContent);
      if (def) senses.push({ pos: clean(sense.querySelector('pos')?.textContent) || entryPos, definition: def.slice(0, 320) });
      sense.querySelectorAll('xr[type="syn"] ref, xr[type="synonym"] ref').forEach((r) => {
        const s = clean(r.textContent); if (s) synonyms.add(s);
      });
    });

    // entries with no <sense> but a top-level <def>
    if (!doc.querySelector('sense')) {
      const def = clean(doc.querySelector('def')?.textContent);
      if (def) senses.push({ pos: entryPos, definition: def.slice(0, 320) });
    }
  }

  if (!senses.length) return null;
  const dedup = senses.filter((s, i) => senses.findIndex((o) => o.definition === s.definition) === i).slice(0, 6);
  return {
    word,
    pos: dedup[0].pos,
    definition: dedup[0].definition,
    senses: dedup,
    synonyms: [...synonyms].slice(0, 8),
    source: 'Dicionário Aberto',
  };
}

function clean(s: string | null | undefined): string {
  return (s || '').replace(/\s+/g, ' ').trim();
}
