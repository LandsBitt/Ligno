/* THEMES / FONTS ported 1:1 from the Claude Design source. */

import type { ThemeDef, FontDef, ThemeKey, Settings } from '../types';

export const ACCENT = 'oklch(0.66 0.11 62)';

export const THEMES: Record<ThemeKey, ThemeDef> = {
  light:  { pageBg:'#FBFAF7', fg:'#2A2622', fgSoft:'#7A746C', track:'rgba(0,0,0,.10)', chromeBg:'#F2EFE8', panelBg:'#FFFFFF', cardBg:'#FFFFFF', border:'rgba(40,34,28,.10)', shadow:'rgba(40,34,28,.10)', hl:'#F3D98B', label:'Claro', chip:['#FBFAF7','#2A2622'] },
  sepia:  { pageBg:'#F3E9D2', fg:'#4B3B28', fgSoft:'#927B5C', track:'rgba(75,59,40,.14)', chromeBg:'#EEE1C4', panelBg:'#F6EEDA', cardBg:'#FBF5E6', border:'rgba(75,59,40,.15)', shadow:'rgba(75,59,40,.14)', hl:'#E4C778', label:'Sépia', chip:['#F3E9D2','#4B3B28'] },
  dark:   { pageBg:'#1F1E1C', fg:'#D9D4CA', fgSoft:'#8C877C', track:'rgba(255,255,255,.10)', chromeBg:'#181715', panelBg:'#26241F', cardBg:'#2C2A24', border:'rgba(255,255,255,.10)', shadow:'rgba(0,0,0,.45)', hl:'#6B5A2E', label:'Escuro', chip:['#1F1E1C','#D9D4CA'] },
  amoled: { pageBg:'#000000', fg:'#C9C4BA', fgSoft:'#726E66', track:'rgba(255,255,255,.09)', chromeBg:'#050505', panelBg:'#111110', cardBg:'#16150F', border:'rgba(255,255,255,.09)', shadow:'rgba(0,0,0,.6)', hl:'#5A4C24', label:'Puro', chip:['#000000','#C9C4BA'] },
};

/* All webfonts are self-hosted (see styles/fonts.ts) and labeled by their
   real names — no trademarked stand-ins. Keys are persisted in settings;
   never rename a key (fontDef falls back to Literata for retired keys). */
export const FONTS: FontDef[] = [
  { key:'Publisher',  label:'Fonte do editor', stack:"'Literata Variable',Georgia,serif" },
  { key:'Ember',      label:'Public Sans',     stack:"'Public Sans Variable',-apple-system,sans-serif" },
  { key:'Vollkorn',   label:'Vollkorn',        stack:"'Vollkorn Variable',Georgia,serif" },
  { key:'Literata',   label:'Literata',        stack:"'Literata Variable',Georgia,serif" },
  { key:'Baskerville',label:'Libre Baskerville',stack:"'Libre Baskerville',Georgia,serif" },
  { key:'Caecilia',   label:'Bitter',          stack:"'Bitter Variable',Georgia,serif" },
  { key:'Atkinson',   label:'Atkinson Hyperlegible',stack:"'Atkinson Hyperlegible',Helvetica,sans-serif" },
  { key:'Georgia',    label:'Georgia',         stack:"Georgia,'Times New Roman',serif" },
  { key:'Helvetica',  label:'Helvetica',       stack:"Helvetica,Arial,sans-serif" },
  { key:'Palatino',   label:'Palatino',        stack:"'Palatino Linotype',Palatino,Georgia,serif" },
  { key:'Futura',     label:'Jost',            stack:"'Jost Variable','Century Gothic',sans-serif" },
  { key:'Dyslexic',   label:'OpenDyslexic',    stack:"'OpenDyslexic','Comic Sans MS',sans-serif" },
];

export const SORTS: Record<string, string> = { recent:'Recentes', title:'Título', author:'Autor', progress:'Progresso' };

/** Highlight colors. `swatch` is a solid preview color for the UI;
 *  the actual mark background is defined in global.css by [data-color]. */
export const HL_COLORS: { key: import('../types').HighlightColor; label: string; swatch: string }[] = [
  { key: 'default', label: 'Padrão', swatch: '#E4C778' },
  { key: 'amarelo', label: 'Amarelo', swatch: '#F3C950' },
  { key: 'verde', label: 'Verde', swatch: '#78AF5F' },
  { key: 'azul', label: 'Azul', swatch: '#5A96D2' },
  { key: 'rosa', label: 'Rosa', swatch: '#DC78A0' },
];

export const DEFAULT_SETTINGS: Settings = {
  theme: 'sepia', font: 'Literata', fontSize: 20, weight: 400,
  lineHeight: 1.65, paraGap: 1.0, letterSpace: 0, colWidth: 46,
  cols: 1, align: 'left', hyphens: false, brightness: 100, mode: 'paged',
};

export function fontDef(key: string): FontDef {
  return FONTS.find((f) => f.key === key) || FONTS[3];
}

export function applyTheme(themeKey: ThemeKey): void {
  const T = THEMES[themeKey] || THEMES.sepia;
  const r = document.documentElement.style;
  const set = (k: string, v: string) => r.setProperty(k, v);
  set('--accent', ACCENT);
  set('--page-bg', T.pageBg); set('--page-fg', T.fg); set('--page-fg-soft', T.fgSoft); set('--page-track', T.track);
  set('--chrome-bg', T.chromeBg); set('--chrome-fg', T.fg); set('--chrome-fg-soft', T.fgSoft); set('--chrome-border', T.border);
  set('--panel-bg', T.panelBg); set('--card-bg', T.cardBg); set('--shadow', T.shadow);
  set('--track', T.track); set('--hl-color', T.hl);
}

/* Deterministic cover palette for books without an embedded cover. */
const PALETTES: [string, string][] = [
  ['#2E4A47','#EAE0CF'], ['#7A2E2E','#F2E3CC'], ['#1C1C1C','#D8C9A8'], ['#26385C','#E7E1D2'],
  ['#5A4327','#F1E7D0'], ['#3B4A2E','#E9E2CD'], ['#6E5330','#F3EAD6'], ['#4A2A44','#EFE3D6'],
  ['#22403F','#E4DCC6'], ['#5C1F1F','#EEDFC8'], ['#334155','#E8E2D3'], ['#2C3A22','#E9E4CF'],
];
export function paletteFor(seed: string): [string, string] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return PALETTES[h % PALETTES.length];
}
export function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) + amt, g = ((n >> 8) & 255) + amt, b = (n & 255) + amt;
  r = Math.max(0, Math.min(255, r)); g = Math.max(0, Math.min(255, g)); b = Math.max(0, Math.min(255, b));
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}
