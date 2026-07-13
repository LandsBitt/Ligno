/* Dictionary lookup. v1: Dicionário Aberto (pt) with a short timeout,
   graceful placeholder offline. Fase 2 adds translation + richer sources. */

import type { DictResult } from '../types';

const PLACEHOLDER =
  'Definição indisponível offline. Conecte-se à internet para consultar o dicionário, ou toque em Traduzir.';

export async function lookup(word: string): Promise<DictResult> {
  const w = (word || '').trim();
  if (!w) return { word: '—', pos: '', definition: 'Nenhuma palavra selecionada.' };

  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3500);
    const res = await fetch('https://api.dicionario-aberto.net/word/' + encodeURIComponent(w.toLowerCase()), { signal: ctrl.signal });
    clearTimeout(t);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length && data[0].xml) {
        const def = extractDefinition(data[0].xml);
        if (def) return { word: w, pos: extractPos(data[0].xml), definition: def };
      }
    }
  } catch { /* fall through */ }

  return { word: w, pos: 'substantivo', definition: PLACEHOLDER };
}

function extractDefinition(xml: string): string {
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const def = doc.querySelector('def, sense');
    if (def) return (def.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400);
  } catch { /* ignore */ }
  return '';
}
function extractPos(xml: string): string {
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const gram = doc.querySelector('gramGrp, pos');
    if (gram) return (gram.textContent || '').trim();
  } catch { /* ignore */ }
  return '';
}
