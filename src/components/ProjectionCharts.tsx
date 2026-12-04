// Projeção de PV e PE nas regras: a conta (a mesma da ficha) e os gráficos.
// Linhas por nível para as classes puras e faixas do mínimo ao máximo para as misturas.
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { emptyAttributes, fmtMod, type AttrKey } from '../rules/attributes';
import { CLASSES, type BaseClassId } from '../rules/classes';
import { deriveStats } from '../rules/derive';

/** Níveis em sequência: `n` em `base` (incluindo o nível 1) e depois `m` em `other`. */
export const picks = (base: BaseClassId, n: number, other: BaseClassId = base, m = 0): BaseClassId[] =>
  [...Array<BaseClassId>(n).fill(base), ...Array<BaseClassId>(m).fill(other)];

/** Atributos que contam para o PV e o PE dessas classes: CON e os de PE delas. */
export function projKeys(classes: BaseClassId[]): AttrKey[] {
  const keys = new Set<AttrKey>(['CON']);
  for (const c of classes) { const k = CLASSES[c].peAttr; if (k) keys.add(k); }
  return [...keys];
}

/** PV e PE máximos com esses níveis (o primeiro é a base), sem habilidades, com os atributos que contam valendo `v`. */
export function projection(levels: BaseClassId[], v: number) {
  const attributes = emptyAttributes();
  for (const k of projKeys(levels)) attributes[k] = v;
  const d = deriveStats({ attributes, levels: levels.map((classId) => ({ classId, abilityId: null })), permanentLoss: { pv: 0, pe: 0 } });
  return { pv: d.pvMax, pe: d.peMax };
}

/** Eixo de 0 até um número redondo acima de `max`, com umas 4 divisões (passos 1, 2, 5, 10...). */
function axis(max: number) {
  const raw = Math.max(1, max) / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  const step = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
  const top = Math.ceil(Math.max(1, max) / step) * step;
  return { top, ticks: Array.from({ length: top / step + 1 }, (_, i) => i * step) };
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Bolinha com a cor da classe, ao lado do nome (o texto fica na cor normal). */
export function Swatch({ c }: { c: BaseClassId }) {
  return <i className="chart-sw" style={{ background: CLASSES[c].color }} aria-hidden />;
}

export interface LineSeries { id: BaseClassId; values: number[] }

const H = 200, L = 30, R = 34, T = 10, B = 22, LABEL_GAP = 13;

/** Linhas por nível, uma por classe, com cursor que mostra os valores do nível apontado. */
export function LevelChart({ title, series }: { title: string; series: LineSeries[] }) {
  const [box, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = series[0].values.length;
  const pw = Math.max(0, w - L - R), ph = H - T - B;
  const { top, ticks } = axis(Math.max(...series.flatMap((s) => s.values)));
  const x = (i: number) => L + (i * pw) / (n - 1);
  const y = (v: number) => T + ph * (1 - v / top);

  // Valor no fim de cada linha; linhas que terminam no mesmo valor dividem o rótulo.
  const finals = [...new Set(series.map((s) => s.values[n - 1]))].sort((a, b) => b - a);
  let prev = -Infinity;
  const ends = finals.map((v) => { const ly = Math.max(y(v), prev + LABEL_GAP); prev = ly; return { v, ly }; });

  // Classes com a mesma linha do começo ao fim ficam escondidas umas atrás das outras: avisar.
  const same = new Map<string, BaseClassId[]>();
  for (const s of series) { const k = s.values.join(','); same.set(k, [...(same.get(k) ?? []), s.id]); }
  const stacked = [...same.values()].filter((g) => g.length > 1);

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover(Math.min(n - 1, Math.max(0, Math.round(((e.clientX - r.left - L) / pw) * (n - 1)))));
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'ArrowRight') setHover((h) => Math.min(n - 1, (h ?? -1) + 1));
    else if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? n) - 1));
    else if (e.key === 'Escape') setHover(null);
    else return;
    e.preventDefault();
  };
  const line = (s: LineSeries) => s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join('');

  return (
    <figure className="chart">
      <figcaption className="chart-title">{title}</figcaption>
      <div ref={box} className="chart-box">
        {w > 0 && (
          <svg width={w} height={H} role="img" tabIndex={0} aria-label={`${title} do nível 1 ao ${n}. Use as setas para ver cada nível.`}
            onPointerMove={onMove} onPointerLeave={() => setHover(null)} onKeyDown={onKey}
            onFocus={() => setHover((h) => h ?? n - 1)} onBlur={() => setHover(null)}>
            {ticks.map((t) => (
              <g key={t}>
                <line className="chart-grid" x1={L} x2={L + pw} y1={y(t)} y2={y(t)} />
                <text className="chart-tick" x={L - 6} y={y(t)} textAnchor="end" dominantBaseline="middle">{t}</text>
              </g>
            ))}
            {series[0].values.map((_, i) => (
              <text key={i} className="chart-tick" x={x(i)} y={H - 6} textAnchor="middle">{i + 1}</text>
            ))}
            {hover !== null && <line className="chart-cross" x1={x(hover)} x2={x(hover)} y1={T} y2={T + ph} />}
            {series.map((s) => <path key={s.id} className="chart-line" d={line(s)} stroke={CLASSES[s.id].color} />)}
            {series.map((s) => <circle key={s.id} className="chart-dot" cx={x(n - 1)} cy={y(s.values[n - 1])} r={4} fill={CLASSES[s.id].color} />)}
            {hover !== null && series.map((s) => (
              <circle key={`h${s.id}`} className="chart-dot" cx={x(hover)} cy={y(s.values[hover])} r={4.5} fill={CLASSES[s.id].color} />
            ))}
            {ends.map(({ v, ly }) => (
              <g key={v}>
                {Math.abs(ly - y(v)) > 1 && <line className="chart-leader" x1={L + pw + 5} y1={y(v)} x2={L + pw + 9} y2={ly} />}
                <text className="chart-end" x={L + pw + 10} y={ly} dominantBaseline="middle">{v}</text>
              </g>
            ))}
          </svg>
        )}
        {hover !== null && (
          <div className={`chart-tip${x(hover) > w / 2 ? ' chart-tip-left' : ''}`} style={{ left: x(hover), top: T }}>
            <div className="chart-tip-h">Nível {hover + 1}</div>
            {[...series].sort((a, b) => b.values[hover] - a.values[hover]).map((s) => (
              <div key={s.id} className="chart-tip-row">
                <i className="chart-key" style={{ background: CLASSES[s.id].color }} />
                <strong>{s.values[hover]}</strong><span className="secondary">{CLASSES[s.id].name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {stacked.length > 0 && (
        <p className="tiny muted">
          Linha única para {stacked.map((g) => g.map((c) => CLASSES[c].name).join(', ').replace(/, ([^,]*)$/, ' e $1')).join('; ')}: ganham o mesmo.
        </p>
      )}
    </figure>
  );
}

export interface RangeRow {
  key: string;
  label: ReactNode;
  /** O mesmo rótulo em texto, para leitores de tela. */
  name: string;
  color: string;
  /** Linha de comparação, mais apagada. */
  muted?: boolean;
  /** Valores na ordem de `vals` (do máximo ao mínimo dos atributos). */
  pv: number[];
  pe: number[];
}

function RangeCell({ values, vals, at, top, ticks, color, unit, label }: {
  values: number[]; vals: number[]; at: number; top: number; ticks: number[]; color: string; unit: string; label: string;
}) {
  const [open, setOpen] = useState(false);
  const pct = (v: number) => `${(v / top) * 100}%`;
  const lo = Math.min(...values), hi = Math.max(...values), cur = values[vals.indexOf(at)];
  return (
    <div className="rc-cell">
      <div className="rc-track" tabIndex={0} aria-label={`${label}, ${unit}: ${vals.map((v, i) => `${values[i]} com ${fmtMod(v)}`).join(', ')}`}
        onPointerEnter={() => setOpen(true)} onPointerLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
        {ticks.map((t) => <span key={t} className="rc-grid" style={{ left: pct(t) }} />)}
        <span className="rc-range" style={{ left: pct(lo), width: `${((hi - lo) / top) * 100}%`, background: color }} />
        <span className="rc-dot" style={{ left: pct(cur), background: color }} />
        {open && (
          <div className={`chart-tip rc-tip${cur > top / 2 ? ' chart-tip-left' : ''}`} style={{ left: pct(cur) }}>
            <div className="chart-tip-h">{label} · {unit} máximo</div>
            {vals.map((v, i) => (
              <div key={i} className={`chart-tip-row${v === at ? ' chart-tip-on' : ''}`}><strong>{values[i]}</strong><span className="secondary">atributos {fmtMod(v)}</span></div>
            ))}
          </div>
        )}
      </div>
      <span className="rc-val">{cur}</span>
    </div>
  );
}

function RangeAxis({ top, ticks }: { top: number; ticks: number[] }) {
  return (
    <div className="rc-cell">
      <div className="rc-axis">{ticks.map((t) => <span key={t} style={{ left: `${(t / top) * 100}%` }}>{t}</span>)}</div>
      <span className="rc-val" />
    </div>
  );
}

/** Uma linha por caso: faixa do pior ao melhor valor de atributos, ponto no valor escolhido (`at`). */
export function RangeChart({ rows, vals, at }: { rows: RangeRow[]; vals: number[]; at: number }) {
  const pv = axis(Math.max(...rows.flatMap((r) => r.pv)));
  const pe = axis(Math.max(...rows.flatMap((r) => r.pe)));
  return (
    <div className="rc">
      <div className="rc-row rc-head"><span /><span>PV máximo</span><span>PE máximo</span></div>
      {rows.map((r) => (
        <div key={r.key} className={`rc-row${r.muted ? ' rc-muted' : ''}`}>
          <div className="rc-label small">{r.label}</div>
          <RangeCell values={r.pv} vals={vals} at={at} top={pv.top} ticks={pv.ticks} color={r.color} unit="PV" label={r.name} />
          <RangeCell values={r.pe} vals={vals} at={at} top={pe.top} ticks={pe.ticks} color={r.color} unit="PE" label={r.name} />
        </div>
      ))}
      <div className="rc-row rc-axis-row"><span /><RangeAxis {...pv} /><RangeAxis {...pe} /></div>
    </div>
  );
}
