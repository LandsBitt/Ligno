import { Icon } from '../ui/Icon';
import { THEMES, FONTS } from '../../lib/constants';
import { useSettings, updateSettings } from '../../state/useSettings';
import type { ThemeKey } from '../../types';
import s from './AppearancePanel.module.css';

const WEIGHTS: [string, number][] = [['Leve', 300], ['Normal', 400], ['Forte', 600]];
const ALIGNS: [string, string][] = [['left', 'Livre'], ['justify', 'Justificado']];
const PAGES: [number, string][] = [[1, 'Uma página'], [2, 'Duas páginas']];
const SPACING = [
  { label: 'Entre linhas', key: 'lineHeight', min: 1.2, max: 2.4, step: 0.05, fmt: (v: number) => v.toFixed(2) },
  { label: 'Entre parágrafos', key: 'paraGap', min: 0.4, max: 2.4, step: 0.1, fmt: (v: number) => v.toFixed(1) + 'em' },
  { label: 'Entre letras', key: 'letterSpace', min: -0.02, max: 0.12, step: 0.005, fmt: (v: number) => v.toFixed(3) + 'em' },
] as const;

export function AppearancePanel({ onClose }: { onClose: () => void }) {
  const st = useSettings();

  return (
    <aside className={`${s.panel} ereader-scroll`} data-testid="panel">
      <div className={s.head}>
        <span>Aparência</span>
        <button className={s.iconBtn} onClick={onClose}><Icon name="close" /></button>
      </div>
      <div className={s.body}>
        <div className={s.label}>Tema</div>
        <div className={s.themeGrid}>
          {(Object.keys(THEMES) as ThemeKey[]).map((k) => {
            const v = THEMES[k];
            return (
              <button key={k} className={`${s.swatch}${st.theme === k ? ' ' + s.active : ''}`} onClick={() => updateSettings({ theme: k })}>
                <div className={s.chip} style={{ background: v.chip[0], color: v.chip[1] }}>Ag</div>
                <span className={s.tlabel}>{v.label}</span>
              </button>
            );
          })}
        </div>

        <div className={s.label}>Fonte</div>
        <div className={s.fontList}>
          {FONTS.map((f) => (
            <button key={f.key} className={`${s.fontItem}${st.font === f.key ? ' ' + s.active : ''}`} onClick={() => updateSettings({ font: f.key })}>
              <span className={s.fname} style={{ fontFamily: f.stack, fontWeight: f.w || 500 }}>{f.label}</span>
              {st.font === f.key && <Icon name="check" size={16} />}
            </button>
          ))}
        </div>

        <div className={s.label}>Tamanho do texto</div>
        <div className={s.sizeRow}>
          <span className={s.aSmall}>A</span>
          <input type="range" className="ereader-range" data-testid="size-input" min={14} max={30} step={1} value={st.fontSize}
            onChange={(e) => updateSettings({ fontSize: parseInt(e.target.value) })} />
          <span className={s.aBig}>A</span>
        </div>

        <div className={s.label}>Peso da fonte</div>
        <div className={s.seg}>
          {WEIGHTS.map(([l, w]) => (
            <button key={w} className={`${s.segBtn}${st.weight === w ? ' ' + s.active : ''}`} onClick={() => updateSettings({ weight: w })}>{l}</button>
          ))}
        </div>

        <div className={s.label}>Espaçamento</div>
        {SPACING.map((sp) => (
          <div key={sp.key} className={s.slider}>
            <div className={s.row}>
              <span className={s.name}>{sp.label}</span>
              <span className={s.val}>{sp.fmt(st[sp.key as 'lineHeight' | 'paraGap' | 'letterSpace'])}</span>
            </div>
            <input type="range" className="ereader-range" min={sp.min} max={sp.max} step={sp.step}
              value={st[sp.key as 'lineHeight' | 'paraGap' | 'letterSpace']}
              onChange={(e) => updateSettings({ [sp.key]: parseFloat(e.target.value) })} />
          </div>
        ))}

        <div className={s.label}>Margens</div>
        <div className={s.slider}>
          <div className={s.row}>
            <span className={s.name}>Largura da coluna</span>
            <span className={s.val}>{st.colWidth} car.</span>
          </div>
          <input type="range" className="ereader-range" min={34} max={80} step={1} value={st.colWidth}
            onChange={(e) => updateSettings({ colWidth: parseInt(e.target.value) })} />
        </div>

        <div className={s.label}>Páginas na tela</div>
        <div className={s.seg} style={{ opacity: st.mode === 'paged' ? 1 : 0.4 }}>
          {PAGES.map(([n, l]) => (
            <button key={n} className={`${s.segBtn}${st.cols === n && st.mode === 'paged' ? ' ' + s.active : ''}`}
              onClick={() => st.mode === 'paged' && updateSettings({ cols: n })}>{l}</button>
          ))}
        </div>

        <div className={s.label}>Alinhamento</div>
        <div className={s.seg} style={{ marginBottom: 16 }}>
          {ALIGNS.map(([a, l]) => (
            <button key={a} className={`${s.segBtn}${st.align === a ? ' ' + s.active : ''}`} onClick={() => updateSettings({ align: a as 'left' | 'justify' })}>{l}</button>
          ))}
        </div>

        <button className={s.toggle} onClick={() => updateSettings({ hyphens: !st.hyphens })}>
          <span className={s.name}>Hifenização</span>
          <span className={`${s.track}${st.hyphens ? ' ' + s.on : ''}`}><span className={s.knob} /></span>
        </button>

        <div className={s.label}>Brilho da página</div>
        <div className={s.brightRow}>
          <Icon name="sun" size={16} />
          <input type="range" className="ereader-range" min={55} max={100} step={1} value={st.brightness}
            onChange={(e) => updateSettings({ brightness: parseInt(e.target.value) })} />
        </div>
      </div>
    </aside>
  );
}
