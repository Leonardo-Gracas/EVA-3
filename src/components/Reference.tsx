// Manual de regras: o que está no código, explicado para quem joga.
// Navegação por sumário fixo (lateral no computador, faixa no celular) que
// acompanha a seção visível; cada seção abre com um resumo de uma linha.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle, BookOpen, Calculator, Crown, Crosshair, Dices, Hand, Heart, Lightbulb, ListChecks, Minus, Package, Plus, RotateCcw,
  Search, Shield, Sparkles, Swords, Tag, Users,
} from 'lucide-react';
import {
  ATTR_COST, ATTR_KEYS, ATTR_MAX, ATTR_MIN, ATTRIBUTES, POINT_BUDGET, emptyAttributes, fmtMod, pointsLeft,
  pointsSpent, type AttrKey, type Attributes,
} from '../rules/attributes';
import {
  allTitles, CLASS_IDS, CLASSES, MAX_CLASSES, MAX_LEVEL, PURE_TITLE_LEVEL, SPECIALIST_IDS, SPECIALIST_LEVEL, specialistFor, titleFor,
  type BaseClassId, type SpecialistId,
} from '../rules/classes';
import { abilitiesOf } from '../rules/abilities';
import { CLAREZA_BASE, deathThreshold } from '../rules/derive';
import { DEFAULT_DURABILITY, DEFAULT_MOVEMENT, ITEM_TYPES, type ItemType } from '../model/types';
import AbilityCard from './sheet/AbilityCard';
import { LevelChart, RangeChart, Swatch, picks, projKeys, projection } from './ProjectionCharts';
import ClassName, { SpecName } from './common/ClassName';

const SECTIONS = [
  { id: 'comecando', label: 'Começando', icon: <ListChecks size={14} /> },
  { id: 'atributos', label: 'Atributos', icon: <Sparkles size={14} /> },
  { id: 'pontos', label: 'Compra de pontos', icon: <Calculator size={14} /> },
  { id: 'testes', label: 'Testes e dados', icon: <Dices size={14} /> },
  { id: 'classes', label: 'Classes e níveis', icon: <Users size={14} /> },
  { id: 'especialistas', label: 'Classes especialistas', icon: <Crown size={14} /> },
  { id: 'vida', label: 'PV, PE e morte', icon: <Heart size={14} /> },
  { id: 'combate', label: 'Turno e ataque', icon: <Crosshair size={14} /> },
  { id: 'dano', label: 'Dano e RD', icon: <Shield size={14} /> },
  { id: 'manobras', label: 'Manobras de combate', icon: <Hand size={14} /> },
  { id: 'condicoes', label: 'Condições', icon: <Tag size={14} /> },
  { id: 'investigacao', label: 'Investigação', icon: <Search size={14} /> },
  { id: 'itens', label: 'Itens', icon: <Package size={14} /> },
  { id: 'habilidades', label: 'Habilidades', icon: <Swords size={14} /> },
  { id: 'glossario', label: 'Glossário', icon: <BookOpen size={14} /> },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

const COST_ROWS = Object.entries(ATTR_COST).map(([v, c]) => ({ value: +v, cost: c })).sort((a, b) => a.value - b.value);

/** Quanto custa subir um atributo de `v` para `v + 1`. */
const stepCost = (v: number) => ATTR_COST[v + 1] - ATTR_COST[v];

/** CDs de referência para o mestre. */
const DIFFICULTIES: Array<[number, string]> = [
  [10, 'Fácil'], [15, 'Média'], [20, 'Difícil'], [25, 'Muito difícil'], [30, 'Quase impossível'],
];

/** Alcances: nome, metros e quadrados no mapa (1,5 m cada). */
const RANGES: Array<[string, number, string]> = [
  ['Toque', 1, 'ao lado'], ['Curto', 6, '4 quadrados'], ['Médio', 15, '10 quadrados'], ['Longo', 30, '20 quadrados'],
];

/** Condições e o que cada uma faz, em ordem alfabética. */
const CONDITIONS: Array<[string, string]> = [
  ['Agarrado', 'Desprevenido e imóvel. Sofre −2 em testes de ataque e só ataca com armas leves. Para se soltar: ação principal e vencer um teste de manobra oposto.'],
  ['Amedrontado', 'Sofre −2 em todos os testes e não pode se aproximar por vontade própria do que causou o medo.'],
  ['Atordoado', 'Desprevenido e não pode fazer ações.'],
  ['Caído', 'Sofre −5 em ataques corpo a corpo e o deslocamento cai para 1,5 m. Na DEF, sofre −5 contra ataques corpo a corpo e recebe +5 contra ataques à distância. Levantar custa uma ação de movimentação.'],
  ['Cego', 'Desprevenido e lento. Sofre −5 em testes de FOR e DES, e os ataques dele têm 50% de chance de errar.'],
  ['Desprevenido', 'Sofre −5 na DEF.'],
  ['Em chamas', 'Sofre 1d6 de dano de fogo no começo de cada turno. Apagar o fogo custa a ação principal.'],
  ['Envenenado', 'Sofre 1d4 de dano no começo de cada turno, por 3 rodadas, a não ser que o veneno diga outra coisa.'],
  ['Imóvel', 'Deslocamento 0.'],
  ['Lento', 'O deslocamento cai pela metade.'],
  ['Sangrando', 'No começo de cada turno, faz um teste de CON(15). Se passar, o sangramento para; se falhar, perde 1d6 PV. Bandagens e torniquetes também encerram.'],
  ['Surpreso', 'Pego sem perceber o ataque: fica desprevenido e não age no primeiro turno dele.'],
  ['Vulnerável', 'Sofre −2 na DEF.'],
];

const EXAMPLES: Array<{ name: string; hint: string; attrs: Partial<Attributes> }> = [
  { name: 'Foco total', hint: 'Um atributo no máximo. Bom para Combatente (FOR).', attrs: { FOR: 4, CON: 2, DES: 1 } },
  { name: 'Dois pilares', hint: 'Dois atributos fortes. Bom para Acólito (FÉ e CON).', attrs: { FE: 3, CON: 3, DES: 1, PRE: 1 } },
  { name: 'Equilibrado', hint: 'Nenhuma fraqueza, nenhum destaque.', attrs: { FOR: 2, CON: 2, DES: 2, INT: 2, FE: 1, PRE: 1 } },
  { name: 'Com sacrifício', hint: 'Baixar FOR para −1 paga o ponto que faltava. Bom para Ocultista (INT).', attrs: { INT: 4, DES: 3, FOR: -1 } },
];

const exampleAttrs = (p: Partial<Attributes>): Attributes => ({ ...emptyAttributes(), ...p });

/** Níveis mostrados na projeção de PV e PE das classes puras. */
const PROJ_LEVELS = [1, 3, 6, 9];
/** Todos os valores possíveis de um atributo, do mínimo ao máximo. */
const ATTR_VALUES = Array.from({ length: ATTR_MAX - ATTR_MIN + 1 }, (_, i) => ATTR_MIN + i);
/** Níveis na classe base e na outra, na projeção de classes misturadas. */
const MIX_SPLIT = [6, 3] as const;
const MIX_PAIRS = allTitles().filter((t) => t.a !== t.b);

/** Colunas das tabelas de projeção: o máximo, o valor escolhido e o mínimo (sem repetir). */
const projAttrs = (v: number) => [...new Set([ATTR_MAX, v, ATTR_MIN])];

/** Se dá para ter todos esses atributos no máximo (com os demais no mínimo) na compra de pontos. */
const maxAffordable = (n: number) => n * ATTR_COST[ATTR_MAX] + (ATTR_KEYS.length - n) * ATTR_COST[ATTR_MIN] <= POINT_BUDGET;

function AttrPicker({ label, value, set }: { label: string; value: number; set: (v: number) => void }) {
  return (
    <div className="row-wrap small secondary ref-proj-pick">
      <span>{label}</span>
      <div className="seg" role="radiogroup" aria-label={label}>
        {ATTR_VALUES.map((v) => (
          <button key={v} role="radio" aria-checked={v === value} className={v === value ? 'on-inherit' : ''} onClick={() => set(v)}>{fmtMod(v)}</button>
        ))}
      </div>
    </div>
  );
}

function MixProjection() {
  const [pair, setPair] = useState(0);
  const [at, setAt] = useState(0);
  const { a, b, title } = MIX_PAIRS[pair];
  const [hi, lo] = MIX_SPLIT;
  const vals = projAttrs(at);
  const keys = projKeys([a, b]);
  const keyList = keys.map((k) => ATTRIBUTES[k].short).join(', ');
  const cases = ([[a, hi, b, lo], [a, lo, b, hi], [b, hi, a, lo], [b, lo, a, hi]] as const).map(([x, n, y, m]) => ({
    key: `${x}${n}`, name: `${CLASSES[x].name} ${n} (base) + ${CLASSES[y].name} ${m}`, color: CLASSES[x].color,
    label: <><span className="nowrap"><Swatch c={x} />{CLASSES[x].name} {n}</span> <span className="tiny muted">(base)</span> + <span className="nowrap"><Swatch c={y} />{CLASSES[y].name} {m}</span></>,
    levels: picks(x, n, y, m), muted: false,
  }));
  const pures = [a, b].map((c) => ({
    key: c, name: `Só ${CLASSES[c].name} ${hi + lo}`, color: CLASSES[c].color, muted: true,
    label: <span className="muted"><Swatch c={c} />Só {CLASSES[c].name} {hi + lo}</span>,
    levels: picks(c, hi + lo),
  }));
  const rows = [...cases, ...pures].map((r) => {
    const p = vals.map((v) => projection(r.levels, v));
    return { ...r, pv: p.map((x) => x.pv), pe: p.map((x) => x.pe) };
  });
  const cells = (r: (typeof rows)[number]) => (
    <>
      {r.pv.map((x, k) => <td key={`pv${k}`} className={k === 0 ? 'ref-proj-start pv' : 'pv'}>{x}</td>)}
      {r.pe.map((x, k) => <td key={`pe${k}`} className={k === 0 ? 'ref-proj-start pe' : 'pe'}>{x}</td>)}
    </>
  );
  return (
    <>
      <div className="seg ref-class-seg" role="tablist" aria-label="Combinação">
        {MIX_PAIRS.map((t, i) => (
          <button key={t.title} role="tab" aria-selected={i === pair} className={i === pair ? 'on-inherit' : ''} onClick={() => setPair(i)}>
            <SpecName a={t.a} b={t.b} className={i === pair ? undefined : 'spec-still'}>{t.title}</SpecName>
          </button>
        ))}
      </div>
      <div className="ref-proj-head">
        <strong><SpecName a={a} b={b}>{title}</SpecName></strong>
        <span className="small secondary">{CLASSES[a].name} + {CLASSES[b].name} · nível {hi + lo} · atributos que contam: {keyList}</span>
      </div>
      <AttrPicker label={`Atributos (${keyList}):`} value={at} set={setAt} />
      <div className="chart-legend small secondary">
        <span><i className="rc-key-range" /> de {fmtMod(ATTR_MIN)} a {fmtMod(ATTR_MAX)} nos atributos</span>
        <span><i className="rc-key-dot" /> com {fmtMod(at)} (o número ao lado)</span>
      </div>
      <RangeChart rows={rows} vals={vals} at={at} />
      <p className="small secondary">
        “(base)” é a classe do nível 1, que dá os PV e PE iniciais. No nível {hi + lo}, a ordem dos outros níveis não muda o total.
        {!maxAffordable(keys.length) && <> Com {keys.length} atributos que contam, o {fmtMod(ATTR_MAX)} em todos é só o teto: não cabe na compra de pontos.</>}
      </p>
      <details className="ref-details">
        <summary>Ver tabela</summary>
        <div className="ref-table-wrap">
          <table className="ref-table ref-proj">
            <thead>
              <tr>
                <th rowSpan={2}>Níveis</th>
                <th colSpan={vals.length} className="ref-proj-group">PV máximo</th>
                <th colSpan={vals.length} className="ref-proj-group">PE máximo</th>
              </tr>
              <tr>
                {[0, 1].map((g) => vals.map((v, k) => <th key={`${g}-${k}`} className={k === 0 ? 'ref-proj-start' : undefined}>{fmtMod(v)}</th>))}
              </tr>
            </thead>
            <tbody>
              {rows.filter((r) => !r.muted).map((r) => <tr key={r.key}><td className="nowrap">{r.label}</td>{cells(r)}</tr>)}
            </tbody>
            <tbody>
              {rows.filter((r) => r.muted).map((r) => <tr key={r.key} className="ref-proj-ref"><td className="nowrap">{r.label}</td>{cells(r)}</tr>)}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

/** Linhas de PV e PE do nível 1 ao 9 das classes base, com o valor dos atributos à escolha. */
function BaseProjection() {
  const [v, setV] = useState(0);
  const levels = Array.from({ length: SPECIALIST_LEVEL }, (_, i) => i + 1);
  const data = CLASS_IDS.map((c) => ({ id: c, p: levels.map((n) => projection(picks(c, n), v)) }));
  return (
    <>
      <AttrPicker label="Atributos (CON e o de PE da classe):" value={v} set={setV} />
      <div className="chart-legend small secondary">
        {CLASS_IDS.map((c) => <span key={c}><i className="chart-key" style={{ background: CLASSES[c].color }} />{CLASSES[c].name}</span>)}
      </div>
      <div className="chart-pair">
        <LevelChart title="PV máximo por nível" series={data.map((d) => ({ id: d.id, values: d.p.map((x) => x.pv) }))} />
        <LevelChart title="PE máximo por nível" series={data.map((d) => ({ id: d.id, values: d.p.map((x) => x.pe) }))} />
      </div>
      <p className="small secondary">
        Dois atributos em {fmtMod(ATTR_MAX)} só cabem na compra de pontos com todos os outros em {fmtMod(ATTR_MIN)}.
        Não conta habilidades que aumentam PV ou PE nem perdas permanentes.
      </p>
      <details className="ref-details">
        <summary>Ver tabela (níveis {PROJ_LEVELS.join(', ')})</summary>
        <div className="ref-table-wrap">
          <table className="ref-table ref-proj">
            <thead>
              <tr>
                <th rowSpan={2}>Classe</th><th rowSpan={2}>Atributos</th>
                <th colSpan={PROJ_LEVELS.length} className="ref-proj-group">PV máximo</th>
                <th colSpan={PROJ_LEVELS.length} className="ref-proj-group">PE máximo</th>
              </tr>
              <tr>
                {[0, 1].map((g) => PROJ_LEVELS.map((n) => <th key={`${g}-${n}`} className={n === PROJ_LEVELS[0] ? 'ref-proj-start' : undefined}>Nv. {n}</th>))}
              </tr>
            </thead>
            {CLASS_IDS.map((c) => {
              const i = CLASSES[c];
              return (
                <tbody key={c}>
                  {projAttrs(v).map((x, row, all) => {
                    const p = PROJ_LEVELS.map((n) => projection(picks(c, n), x));
                    return (
                      <tr key={row}>
                        {row === 0 && (
                          <td rowSpan={all.length}>
                            <strong style={{ color: i.color }}>{i.name}</strong>
                            <div className="tiny muted nowrap">PV: CON · PE: {i.peAttr ? ATTRIBUTES[i.peAttr].short : 'fixo'}</div>
                          </td>
                        )}
                        <td className="nowrap">{fmtMod(x)}</td>
                        {p.map((q, k) => <td key={`pv${k}`} className={k === 0 ? 'ref-proj-start pv' : 'pv'}>{q.pv}</td>)}
                        {p.map((q, k) => <td key={`pe${k}`} className={k === 0 ? 'ref-proj-start pe' : 'pe'}>{q.pe}</td>)}
                      </tr>
                    );
                  })}
                </tbody>
              );
            })}
          </table>
        </div>
      </details>
    </>
  );
}

export default function Reference() {
  const root = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<SectionId>('comecando');

  // Altura da barra superior fixa, para o sumário e as âncoras não ficarem embaixo dela.
  useEffect(() => {
    const bar = document.querySelector<HTMLElement>('.topbar');
    const el = root.current;
    if (!bar || !el) return;
    const sync = () => el.style.setProperty('--topbar-h', `${bar.offsetHeight}px`);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(bar);
    return () => ro.disconnect();
  }, []);

  // Marca no sumário a seção que está no topo da tela.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = window.innerHeight * 0.3;
      let cur: SectionId = SECTIONS[0].id;
      for (const s of SECTIONS) {
        const el = document.getElementById(`regra-${s.id}`);
        if (el && el.getBoundingClientRect().top <= line) cur = s.id;
      }
      // No fim da página, a última seção pode não alcançar a linha.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) cur = SECTIONS[SECTIONS.length - 1].id;
      setActive(cur);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  // No celular, mantém o item ativo visível na faixa do sumário.
  useEffect(() => {
    root.current?.querySelector(`.ref-toc [data-id="${active}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [active]);

  const go = (id: SectionId) => {
    setActive(id);
    document.getElementById(`regra-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="ref" ref={root}>
      <nav className="ref-toc" aria-label="Sumário das regras">
        <div className="ref-toc-title">Sumário</div>
        {SECTIONS.map((s) => (
          <button key={s.id} data-id={s.id} className={`ref-toc-item${active === s.id ? ' on' : ''}`}
            onClick={() => go(s.id)} aria-current={active === s.id ? 'true' : undefined}>
            {s.icon}<span>{s.label}</span>
          </button>
        ))}
      </nav>

      <div className="ref-body">
        <Comecando go={go} />
        <AtributosSec />
        <PontosSec />
        <TestesSec />
        <ClassesSec go={go} />
        <EspecialistasSec />
        <VidaSec />
        <CombateSec go={go} />
        <DanoSec />
        <ManobrasSec go={go} />
        <CondicoesSec />
        <InvestigacaoSec go={go} />
        <ItensSec />
        <HabilidadesSec />
        <GlossarioSec />
      </div>
    </div>
  );
}

// ── Blocos de apoio ──────────────────────────────────────────────────────────

function Section({ id, title, lead, children }: { id: SectionId; title: string; lead: ReactNode; children: ReactNode }) {
  const icon = SECTIONS.find((s) => s.id === id)?.icon;
  return (
    <section id={`regra-${id}`} className="card ref-sec" aria-labelledby={`regra-${id}-h`}>
      <h2 id={`regra-${id}-h`} className="ref-h">{icon}{title}</h2>
      <p className="ref-lead">{lead}</p>
      {children}
    </section>
  );
}

function Callout({ kind, title, children }: { kind: 'tip' | 'warn' | 'example'; title?: string; children: ReactNode }) {
  const icon = kind === 'warn' ? <AlertTriangle size={15} /> : kind === 'tip' ? <Lightbulb size={15} /> : <Dices size={15} />;
  const label = title ?? (kind === 'warn' ? 'Atenção' : kind === 'tip' ? 'Dica' : 'Exemplo');
  return (
    <div className={`ref-callout ref-callout-${kind}`}>
      <div className="ref-callout-title">{icon}{label}</div>
      <div>{children}</div>
    </div>
  );
}

function Sub({ children }: { children: ReactNode }) {
  return <h3 className="ref-sub">{children}</h3>;
}

function Link({ to, go, children }: { to: SectionId; go: (id: SectionId) => void; children: ReactNode }) {
  return <button className="ref-link" onClick={() => go(to)}>{children}</button>;
}

const A = (k: AttrKey) => <strong className="gold">{ATTRIBUTES[k].short}</strong>;

// ── Seções ───────────────────────────────────────────────────────────────────

function Comecando({ go }: { go: (id: SectionId) => void }) {
  return (
    <Section id="comecando" title="Começando" lead="O essencial em um minuto. Cada item leva à explicação completa.">
      <div className="ref-quick">
        <div><strong>Testes:</strong> role 1d20 + atributo. Precisa <em>superar</em> o alvo; empate é falha e 20 no dado é sempre sucesso. <Link to="testes" go={go}>Ver testes</Link></div>
        <div><strong>Atributos:</strong> seis, de −1 a +4, comprados com {POINT_BUDGET} pontos. <Link to="pontos" go={go}>Ver compra</Link></div>
        <div><strong>Níveis:</strong> 1 a {MAX_LEVEL}. Cada nível dá +1 em uma classe e uma habilidade. Até {MAX_CLASSES} classes; do nível {SPECIALIST_LEVEL + 1} em diante, a classe especialista. <Link to="classes" go={go}>Ver classes</Link></div>
        <div><strong>Defesas:</strong> DEF = 10 + DES contra ataques; VON = 10 + FÉ contra efeitos sobrenaturais. <Link to="testes" go={go}>Ver defesas</Link></div>
        <div><strong>Turno:</strong> uma ação principal e uma de movimentação. Golpes pesados usam FOR; armas rápidas, DES. <Link to="combate" go={go}>Ver combate</Link></div>
        <div><strong>PV em 0:</strong> inconsciente. Morre em −10 ou menos (ou −metade do PV máximo). <Link to="vida" go={go}>Ver PV e PE</Link></div>
        <div><strong>PE em 0:</strong> sem conjurar e sem habilidades ativas. <Link to="vida" go={go}>Ver PV e PE</Link></div>
        <div><strong>Clareza:</strong> {CLAREZA_BASE} + INT. Paga apurações e inquéritos; volta no descanso. <Link to="investigacao" go={go}>Ver investigação</Link></div>
      </div>

      <Sub>Criando um personagem</Sub>
      <ol className="ref-steps">
        <li><strong>Conceito.</strong> Nome e uma linha que resume quem ele é.</li>
        <li><strong>Atributos.</strong> Distribua os {POINT_BUDGET} pontos. <Link to="pontos" go={go}>Como funciona</Link></li>
        <li><strong>Classe.</strong> A classe do nível 1 define seus PV e PE iniciais. <Link to="classes" go={go}>Comparar classes</Link></li>
        <li><strong>Habilidade.</strong> Escolha uma habilidade de 1º nível da classe. <Link to="habilidades" go={go}>Ver lista</Link></li>
        <li><strong>Níveis seguintes.</strong> Se o mestre definir um nível inicial acima do 1, escolha a classe e a habilidade de cada nível, em ordem, como numa subida de nível.</li>
        <li><strong>Revisão.</strong> Envie a ficha. O mestre aprova ou devolve com um comentário.</li>
      </ol>

      <Sub>Como a mesa funciona</Sub>
      <p className="small secondary">
        Toda ação que muda a ficha (gastar PE, equipar um item, subir de nível…) segue a permissão definida pelo mestre:
      </p>
      <div className="ref-table-wrap">
        <table className="ref-table">
          <tbody>
            <tr><td><span className="badge badge-ok">Livre</span></td><td>Acontece na hora.</td></tr>
            <tr><td><span className="badge badge-warn">Solicitar</span></td><td>Vira um pedido. Só é aplicado quando o mestre aprovar.</td></tr>
            <tr><td><span className="badge">Bloqueada</span></td><td>Você não pode fazer; peça ao mestre.</td></tr>
          </tbody>
        </table>
      </div>
      <p className="small secondary mt">As rolagens são feitas pelo navegador do mestre, então ninguém consegue forjar resultado.</p>
    </Section>
  );
}

const ATTR_USES: Record<AttrKey, ReactNode> = {
  FOR: 'Seus ataques com golpes pesados: machados, martelos, socos e chutes.',
  CON: <>PV ganho a cada nível (soma CON).</>,
  DES: <>Sua DEF (10 + DES), a ordem do combate e os ataques com armas rápidas ou à distância.</>,
  FE: <>Sua VON (10 + FÉ) e o PE por nível do Acólito.</>,
  INT: <>Sua Clareza ({CLAREZA_BASE} + INT) e o PE por nível do Ocultista.</>,
  PRE: <>O PE por nível do Vidente (e a Clareza, com Lampejos).</>,
};

function AtributosSec() {
  return (
    <Section id="atributos" title="Atributos" lead="Seis números que dizem no que o personagem é bom. Você soma o atributo em todo teste ligado a ele.">
      <div className="ref-table-wrap">
        <table className="ref-table">
          <thead><tr><th>Atributo</th><th>Para que serve</th><th>Também calcula</th></tr></thead>
          <tbody>
            {ATTR_KEYS.map((k) => (
              <tr key={k}>
                <td className="nowrap">{A(k)} {ATTRIBUTES[k].name}</td>
                <td>{ATTRIBUTES[k].description}</td>
                <td className="secondary">{ATTR_USES[k]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Callout kind="tip">
        Os valores vão de <strong>{fmtMod(ATTR_MIN)}</strong> (fraco) a <strong>{fmtMod(ATTR_MAX)}</strong> (excepcional).
        +0 é a média de uma pessoa comum.
      </Callout>
    </Section>
  );
}

function PontosSec() {
  return (
    <Section id="pontos" title={`Compra de ${POINT_BUDGET} pontos`}
      lead={<>Todos os atributos começam em <strong>+0</strong>. Você tem <strong>{POINT_BUDGET} pontos</strong> para subir os que quiser — e valores altos custam mais caro.</>}>
      <Sub>As regras</Sub>
      <ul className="ref-list">
        <li>Cada atributo fica entre <strong>{fmtMod(ATTR_MIN)}</strong> e <strong>{fmtMod(ATTR_MAX)}</strong>.</li>
        <li>Até +2, cada +1 custa <strong>1 ponto</strong>. Depois fica caro: +3 custa mais 2, +4 custa mais 3.</li>
        <li>Baixar um atributo para <strong>−1 devolve 1 ponto</strong> para gastar em outro.</li>
        <li>Não é obrigatório gastar tudo, mas pontos que sobram não ficam guardados.</li>
      </ul>

      <Sub>Tabela de custos</Sub>
      <div className="ref-table-wrap">
        <table className="ref-table ref-cost">
          <thead>
            <tr><th>Valor final</th><th>Custo total</th><th>Para chegar do valor anterior</th><th aria-hidden="true" className="hide-sm" /></tr>
          </thead>
          <tbody>
            {COST_ROWS.map(({ value, cost }) => (
              <tr key={value} className={value === 0 ? 'ref-row-base' : undefined}>
                <td><strong className="ref-num">{fmtMod(value)}</strong></td>
                <td>
                  {cost < 0 ? <span className="ref-gain">devolve {-cost}</span> : cost === 0 ? <span className="muted">grátis (inicial)</span> : <><strong>{cost}</strong> {cost === 1 ? 'ponto' : 'pontos'}</>}
                </td>
                <td className="secondary">{value <= 0 ? '—' : `+${stepCost(value - 1)}`}</td>
                <td className="hide-sm" aria-hidden="true">
                  <span className="ref-pips">{Array.from({ length: Math.max(0, cost) }, (_, i) => <i key={i} />)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Callout kind="tip">
        Levar um atributo de +3 para +4 custa <strong>3 pontos</strong> — o mesmo que subir três atributos de +0 para +1.
        Vale a pena só se esse atributo for o coração do personagem.
      </Callout>

      <Sub>Distribuições prontas (todas somam {POINT_BUDGET})</Sub>
      <div className="ref-examples">
        {EXAMPLES.map((ex) => {
          const attrs = exampleAttrs(ex.attrs);
          const used = ATTR_KEYS.filter((k) => attrs[k] !== 0);
          return (
            <div key={ex.name} className="ref-example">
              <div className="row"><strong>{ex.name}</strong><span className="spacer" /><span className="badge badge-gold">{pointsSpent(attrs)} pontos</span></div>
              <div className="ref-attr-chips">
                {ATTR_KEYS.map((k) => (
                  <span key={k} className={`ref-chip${attrs[k] === 0 ? ' zero' : attrs[k] < 0 ? ' neg' : ''}`}>
                    <span className="k">{ATTRIBUTES[k].short}</span>{fmtMod(attrs[k])}
                  </span>
                ))}
              </div>
              <div className="tiny muted mono">
                {used.map((k, i) => {
                  const c = ATTR_COST[attrs[k]];
                  return <span key={k}>{i === 0 ? (c < 0 ? '−' : '') : c < 0 ? ' − ' : ' + '}{Math.abs(c)}</span>;
                })} = {pointsSpent(attrs)}
              </div>
              <div className="small secondary">{ex.hint}</div>
            </div>
          );
        })}
      </div>

      <Sub>Experimente</Sub>
      <PointBuySim />
      <Callout kind="warn">Os atributos não mudam depois que o mestre aprova a ficha. Distribua com calma.</Callout>
    </Section>
  );
}

function PointBuySim() {
  const [attrs, setAttrs] = useState<Attributes>(emptyAttributes);
  const left = pointsLeft(attrs);
  const set = (k: AttrKey, v: number) => setAttrs({ ...attrs, [k]: v });
  return (
    <div className="ref-sim">
      <div className="row">
        <div>
          <div className={`points-left${left < 0 ? ' neg' : ''}`}>{left}</div>
          <div className="tiny muted">de {POINT_BUDGET} pontos restantes</div>
        </div>
        <span className="spacer" />
        <button className="btn btn-sm btn-ghost" onClick={() => setAttrs(emptyAttributes())} disabled={ATTR_KEYS.every((k) => attrs[k] === 0)}>
          <RotateCcw size={13} /> Zerar
        </button>
      </div>
      <div className="ref-sim-grid">
        {ATTR_KEYS.map((k) => {
          const v = attrs[k];
          const next = v < ATTR_MAX ? stepCost(v) : null;
          const canUp = next !== null && left - next >= 0;
          return (
            <div key={k} className="ref-sim-attr">
              <div className="attr-key">{ATTRIBUTES[k].short}</div>
              <div className="stepper">
                <button className="btn btn-sm btn-icon" disabled={v <= ATTR_MIN} onClick={() => set(k, v - 1)} aria-label={`Diminuir ${ATTRIBUTES[k].name}`}><Minus size={14} /></button>
                <span className="val">{fmtMod(v)}</span>
                <button className="btn btn-sm btn-icon" disabled={!canUp} onClick={() => set(k, v + 1)} aria-label={`Aumentar ${ATTRIBUTES[k].name}`}><Plus size={14} /></button>
              </div>
              <div className="tiny muted">
                {next === null ? 'no máximo' : `próximo: ${next} pt${next > 1 ? 's' : ''}`}
              </div>
            </div>
          );
        })}
      </div>
      <p className="tiny muted">Simulação apenas para consulta: não altera nenhuma ficha.</p>
    </div>
  );
}

function TestesSec() {
  const bonusRows = Array.from({ length: MAX_LEVEL / 2 + 1 }, (_, b) => b);
  return (
    <Section id="testes" title="Testes e dados" lead="Quando o resultado de uma ação é incerto, role 1d20, some os bônus e compare com o alvo.">
      <div className="ref-formula" aria-label="Fórmula do teste">
        <span className="term">1d20</span><span className="op">+</span>
        <span className="term">atributo</span><span className="op">+</span>
        <span className="term">bônus de nível</span><span className="op">&gt;</span>
        <span className="term gold">alvo</span>
      </div>
      <ul className="ref-list">
        <li>Você precisa <strong>superar</strong> o alvo: tirar exatamente o valor do alvo é falha. A exceção é o <strong>20 no dado</strong>, que é sempre sucesso.</li>
        <li>O <strong>bônus de nível</strong> é +1 a cada nível par e vale para todos os atributos. O valor do atributo em si não muda.</li>
        <li>Na ficha, toque em um atributo para rolar o teste com tudo já somado.</li>
      </ul>

      <Sub>Bônus de nível</Sub>
      <div className="ref-table-wrap">
        <table className="ref-table ref-compact">
          <tbody>
            <tr><th>Nível</th>{bonusRows.map((b) => <td key={b}>{b === 0 ? '1' : b * 2 + 1 <= MAX_LEVEL ? `${b * 2}–${b * 2 + 1}` : `${b * 2}`}</td>)}</tr>
            <tr><th>Bônus</th>{bonusRows.map((b) => <td key={b}><strong>{fmtMod(b)}</strong></td>)}</tr>
          </tbody>
        </table>
      </div>

      <Sub>Dificuldade (CD)</Sub>
      <p className="ref-p">Quando o alvo não é a defesa de ninguém, o mestre escolhe a CD pela dificuldade da tarefa. Nas regras, <strong>FÉ(20)</strong> quer dizer “teste de FÉ contra CD 20”.</p>
      <div className="ref-table-wrap">
        <table className="ref-table ref-compact">
          <tbody>
            <tr><th>CD</th>{DIFFICULTIES.map(([cd]) => <td key={cd}><strong>{cd}</strong></td>)}</tr>
            <tr><th>Tarefa</th>{DIFFICULTIES.map(([cd, name]) => <td key={cd}>{name}</td>)}</tr>
          </tbody>
        </table>
      </div>
      <p className="small secondary mt">As CDs 25 e 30 são para personagens de nível alto ou para o grupo trabalhando junto.</p>

      <Sub>Vantagem e desvantagem</Sub>
      <p className="ref-p">Quando a situação ajuda ou atrapalha, o mestre escolhe como isso entra no teste:</p>
      <div className="ref-table-wrap">
        <table className="ref-table">
          <thead><tr><th>Forma</th><th>Vantagem</th><th>Desvantagem</th></tr></thead>
          <tbody>
            <tr><td><strong>Pontos</strong></td><td>Um bônus no resultado.</td><td>Uma penalidade no resultado.</td></tr>
            <tr><td><strong>Dificuldade</strong></td><td>A CD diminui.</td><td>A CD aumenta.</td></tr>
            <tr><td><strong>Dado extra</strong></td><td>Role mais um d20 e fique com o melhor.</td><td>Role mais um d20 e fique com o pior.</td></tr>
          </tbody>
        </table>
      </div>

      <Sub>Alvos de defesa</Sub>
      <div className="ref-table-wrap">
        <table className="ref-table">
          <thead><tr><th>Defesa</th><th>Cálculo</th><th>Quando é usada</th></tr></thead>
          <tbody>
            <tr><td><strong>DEF</strong> (Defesa)</td><td className="nowrap">10 + {A('DES')}</td><td>Alvo de quem tenta te acertar com um ataque.</td></tr>
            <tr><td><strong>VON</strong> (Vontade)</td><td className="nowrap">10 + {A('FE')}</td><td>Alvo de efeitos sobrenaturais contra você, como maldições e tentações.</td></tr>
          </tbody>
        </table>
      </div>
      <p className="small secondary mt">Habilidades e itens equipados podem somar à DEF; a ficha mostra a conta completa.</p>

      <Callout kind="example">
        Você tem DES +2 e está no nível 4 (bônus +2). Um inimigo tem DEF 14.
        Você rola 11: <strong>11 + 2 + 2 = 15</strong>, que supera 14 — <strong className="crit">acerto</strong>.
        Se tivesse rolado 10, o total seria 14 e empataria: <strong className="fumble">falha</strong>.
      </Callout>

      <Sub>Críticos</Sub>
      <div className="ref-table-wrap">
        <table className="ref-table">
          <tbody>
            <tr><td className="nowrap"><strong className="crit">20 no dado</strong></td><td>Crítico: é sempre sucesso, mesmo que o total não supere o alvo. Num ataque, role o dobro dos dados de dano (os bônus não dobram).</td></tr>
            <tr><td className="nowrap"><strong className="fumble">1 no dado</strong></td><td>Falha crítica: é sempre falha, mesmo que o total supere o alvo.</td></tr>
          </tbody>
        </table>
      </div>
      <ul className="ref-list mt">
        <li>Algumas habilidades aumentam a margem: “Crítico 18” significa crítico com 18, 19 ou 20. O 18 e o 19 ainda precisam superar o alvo.</li>
        <li>Se os dois lados de um teste oposto tiram 20 no dado, vale a regra do empate: quem age falha.</li>
      </ul>

      <Sub>Como escrever uma rolagem</Sub>
      <div className="ref-table-wrap">
        <table className="ref-table">
          <thead><tr><th>Escreva</th><th>Significa</th></tr></thead>
          <tbody>
            <tr><td><code>d20</code></td><td>Um dado de 20 faces.</td></tr>
            <tr><td><code>2d6</code></td><td>Dois dados de 6 faces, somados.</td></tr>
            <tr><td><code>1d8+3</code></td><td>Um d8 mais 3.</td></tr>
            <tr><td><code>2d6+1d4-1</code></td><td>Dá para misturar dados e números.</td></tr>
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function ClassesSec({ go }: { go: (id: SectionId) => void }) {
  const cb = CLASSES.combatente;
  const exCon = 2;
  return (
    <Section id="classes" title="Classes e níveis" lead={`Cada nível, de 1 a ${MAX_LEVEL}, vai para uma classe e traz uma habilidade dela. Um personagem pode ter no máximo ${MAX_CLASSES} classes.`}>
      <ul className="ref-list">
        <li>Ao subir de nível, escolha a classe que recebe o nível e uma habilidade dessa classe.</li>
        <li>Algumas habilidades exigem um nível mínimo <em>na classe</em> (não no personagem) ou um atributo mínimo.</li>
        <li>O mestre decide quando vocês sobem de nível: num ponto da história, depois de um combate, ao fechar um caso. Não existe XP.</li>
        <li>Depois de ter {MAX_CLASSES} classes, os próximos níveis só podem ir para elas.</li>
        <li>Do nível {SPECIALIST_LEVEL + 1} ao {MAX_LEVEL}, os níveis vão para a classe especialista da sua combinação. <Link to="especialistas" go={go}>Ver especialistas</Link></li>
      </ul>

      <Sub>Comparando as classes</Sub>
      <div className="ref-table-wrap">
        <table className="ref-table">
          <thead>
            <tr><th>Classe</th><th>PV no nível 1</th><th>PV por nível</th><th>PE no nível 1</th><th>PE por nível</th></tr>
          </thead>
          <tbody>
            {CLASS_IDS.map((c) => {
              const i = CLASSES[c];
              return (
                <tr key={c}>
                  <td><strong style={{ color: i.color }}>{i.name}</strong><div className="tiny muted">{i.tagline}</div></td>
                  <td className="nowrap">{i.pvInitial} + CON</td>
                  <td className="nowrap">{i.pvPerLevel} + CON</td>
                  <td>{i.peInitial}</td>
                  <td className="nowrap">{i.pePerLevel}{i.peAttr ? ` + ${ATTRIBUTES[i.peAttr].short}` : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="small secondary mt">
        Os valores “no nível 1” valem só para a classe do primeiro nível do personagem. Cada nível seguinte usa os valores “por nível” da classe que recebeu aquele nível.
        Um nível sempre dá pelo menos 1 PV.
      </p>
      <Callout kind="example">
        Um {cb.name} com CON +{exCon} começa com {cb.pvInitial} + {exCon} = <strong>{cb.pvInitial + exCon} PV</strong> e {cb.peInitial} PE.
        No nível 2, se continuar {cb.name}, ganha {cb.pvPerLevel} + {exCon} = <strong>+{cb.pvPerLevel + exCon} PV</strong> e <strong>+{cb.pePerLevel} PE</strong>.
      </Callout>

      <Sub>Projeção de PV e PE</Sub>
      <p className="small secondary">
        Personagem que fica na mesma classe do nível 1 em diante. Passe o mouse ou o dedo no gráfico para ver os valores de cada nível.
      </p>
      <BaseProjection />

      <Sub>Projeção com duas classes</Sub>
      <p className="small secondary">
        Personagem no nível {MIX_SPLIT[0] + MIX_SPLIT[1]} com {MIX_SPLIT[0]} níveis numa classe e {MIX_SPLIT[1]} na outra. Escolha a combinação.
      </p>
      <MixProjection />

      <p className="small secondary mt">Para ver as habilidades de cada classe, vá até <Link to="habilidades" go={go}>Habilidades</Link>.</p>
    </Section>
  );
}

function EspecialistasSec() {
  const [spec, setSpec] = useState<SpecialistId>(SPECIALIST_IDS[0]);
  const info = CLASSES[spec];
  const [a, b] = info.from!;
  const peLabel = `${info.pePerLevel}${info.peAttr ? ` + ${ATTRIBUTES[info.peAttr].short}` : ''}`;
  const pvLabel = `${info.pvPerLevel}${info.pvAttr ? ` + ${ATTRIBUTES[info.pvAttr].short}` : ''}`;
  const cell = (x: BaseClassId, y: BaseClassId) => {
    const s = specialistFor(x, y);
    return s
      ? <ClassName id={s} />
      : <SpecName a={x} b={y}>{titleFor(x, y)}</SpecName>;
  };
  const ready = SPECIALIST_IDS.map((c) => CLASSES[c].name).join(', ');
  return (
    <Section id="especialistas" title="Classes especialistas"
      lead={`Ao chegar ao nível ${SPECIALIST_LEVEL}, a combinação das suas classes define uma classe especialista. Os níveis ${SPECIALIST_LEVEL + 1} a ${MAX_LEVEL} vão todos para ela.`}>
      <ul className="ref-list">
        <li>Vale a combinação, não quantos níveis você tem em cada classe: Ocultista 6 / Vidente 3, 8 / 1 ou 5 / 4 viram o mesmo Necromago.</li>
        <li>Quem ficou em uma classe só segue para a especialista daquela classe.</li>
        <li>Cada nível de especialista dá os PV e PE dela (valores fixos, sem somar atributo) e uma habilidade dela, à sua escolha: todas já podem ser escolhidas no nível {SPECIALIST_LEVEL + 1}.</li>
        <li>O bônus de nível continua normal: +1 nos testes a cada nível par.</li>
        <li>Por enquanto, só {SPECIALIST_IDS.length > 1 ? 'estas especialistas já estão' : 'esta especialista já está'} nas regras: {ready}. As outras combinações da tabela ainda não têm especialista: até lá, os níveis {SPECIALIST_LEVEL + 1} a {MAX_LEVEL} continuam nas classes base, como antes.</li>
      </ul>

      <Sub>Combinações</Sub>
      <div className="ref-table-wrap">
        <table className="ref-table ref-matrix">
          <thead>
            <tr><th />{CLASS_IDS.map((c) => <th key={c} style={{ color: CLASSES[c].color }}>{CLASSES[c].name}</th>)}</tr>
          </thead>
          <tbody>
            {CLASS_IDS.map((x) => (
              <tr key={x}>
                <th style={{ color: CLASSES[x].color }}>{CLASSES[x].name}</th>
                {CLASS_IDS.map((y) => <td key={y}>{cell(x, y)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small secondary mt">
        A linha e a coluna iguais são para quem ficou em uma classe só. O nome da combinação também é o título do personagem:
        com duas classes, vale assim que pega a segunda; com uma só, a partir do nível {PURE_TITLE_LEVEL}.
      </p>

      <Sub>Especialistas</Sub>
      {SPECIALIST_IDS.length > 1 && (
        <div className="seg ref-class-seg" role="tablist" aria-label="Classe especialista">
          {SPECIALIST_IDS.map((c) => (
            <button key={c} role="tab" aria-selected={c === spec} className={c === spec ? 'on-inherit' : ''} onClick={() => setSpec(c)}>
              {c === spec ? <ClassName id={c} /> : <ClassName id={c} className="spec-still" />}
            </button>
          ))}
        </div>
      )}
      <div className="ref-class-head">
        <h3><ClassName id={spec} /></h3>
        <p className="small secondary">{a === b ? `${CLASSES[a].name} puro` : `${CLASSES[a].name} + ${CLASSES[b].name}`}</p>
        <p className="small gold" style={{ fontStyle: 'italic' }}>{info.tagline}</p>
        <p className="small secondary">{info.description}</p>
        <div className="row-wrap small">
          <span className="badge">+{pvLabel} PV por nível</span>
          <span className="badge">+{peLabel} PE por nível</span>
        </div>
      </div>
      <div className="col">
        {abilitiesOf(spec).map((ab) => <AbilityCard key={ab.id} ability={ab} />)}
      </div>
    </Section>
  );
}

function VidaSec() {
  const samples = [14, 20, 30, 41];
  return (
    <Section id="vida" title="PV, PE e morte" lead="PV é o quanto você aguenta apanhar. PE é a energia para usar habilidades e magia.">
      <div className="ref-table-wrap">
        <table className="ref-table">
          <thead><tr><th>Situação</th><th>O que acontece</th></tr></thead>
          <tbody>
            <tr><td><strong className="pv">PV em 0 ou menos</strong></td><td>Inconsciente ou vulnerável, conforme a cena. (Quem tem <em>Inabalável</em> continua de pé.)</td></tr>
            <tr><td><strong className="pv">PV no limite de morte</strong></td><td>Morte. O limite é −10 ou −metade do PV máximo, o que for mais negativo.</td></tr>
            <tr><td><strong className="pe">PE em 0</strong></td><td>Não pode conjurar nem usar habilidades. Passivas continuam valendo.</td></tr>
            <tr><td><strong className="clareza">Clareza em 0</strong></td><td>Não pode apurar hipóteses nem abrir inquéritos até descansar.</td></tr>
          </tbody>
        </table>
      </div>

      <Callout kind="warn" title="Caiu? O grupo precisa agir">
        Sem ajuda dos aliados, cair com 0 PV costuma levar à morte. Se o personagem sangra, fica com sequelas ou
        até abre espaço para uma possessão, quem decide é o mestre: a história manda.
      </Callout>

      <Sub>Descanso</Sub>
      <p className="small secondary">
        Quando o mestre concede um descanso, os personagens escolhidos por ele recuperam <strong className="pv">PV</strong>,{' '}
        <strong className="pe">PE</strong> e <strong className="clareza">Clareza</strong> até o máximo. Personagens mortos não descansam.
      </p>

      <Sub>Limite de morte</Sub>
      <div className="ref-table-wrap">
        <table className="ref-table ref-compact">
          <tbody>
            <tr><th>PV máximo</th>{samples.map((p) => <td key={p}>{p}</td>)}</tr>
            <tr><th>Morre com</th>{samples.map((p) => <td key={p}><strong className="pv">{deathThreshold(p)}</strong></td>)}</tr>
          </tbody>
        </table>
      </div>
      <p className="small secondary mt">Com até 21 PV máximos o limite é sempre −10. Acima disso, é a metade do máximo (arredondada para baixo) em negativo.</p>

      <Callout kind="warn" title="Perdas permanentes">
        Alguns efeitos (como pactos) reduzem o PV ou PE <em>máximo</em> de forma permanente. Só o mestre registra essas perdas.
      </Callout>
    </Section>
  );
}

function CombateSec({ go }: { go: (id: SectionId) => void }) {
  return (
    <Section id="combate" title="Turno e ataque" lead="Cada um age na sua vez, até todos terem agido. Isso é uma rodada. Depois, a ordem recomeça.">
      <Sub>Quem age primeiro</Sub>
      <p className="ref-p">No começo do combate, todos fazem um teste de {A('DES')}. O maior resultado age primeiro, e a ordem segue até o menor. O mestre monta a fila no site.</p>

      <Sub>O seu turno</Sub>
      <p className="ref-p">Em cada turno você tem <strong>uma ação principal</strong> e <strong>uma ação de movimentação</strong>, na ordem que quiser.</p>
      <div className="ref-table-wrap">
        <table className="ref-table">
          <thead><tr><th>Ação</th><th>O que dá para fazer</th></tr></thead>
          <tbody>
            <tr><td className="nowrap"><strong>Principal</strong></td><td>Atacar, conjurar, usar uma habilidade ou fazer uma <Link to="manobras" go={go}>manobra</Link> no lugar do ataque.</td></tr>
            <tr><td className="nowrap"><strong>Movimentação</strong></td><td>Andar até o seu deslocamento (normalmente {DEFAULT_MOVEMENT} m) ou fazer algo simples, como levantar ou sacar uma arma média.</td></tr>
            <tr><td className="nowrap"><strong>Livre</strong></td><td>Coisas rápidas, que não gastam ação: falar uma frase, soltar algo da mão.</td></tr>
          </tbody>
        </table>
      </div>
      <Callout kind="tip">Você pode trocar a ação principal por outra de movimentação, para andar duas vezes ou levantar e correr no mesmo turno.</Callout>

      <Sub>Atacar</Sub>
      <p className="ref-p">Role <strong>1d20 + atributo + bônus de nível</strong> contra a DEF do alvo. O atributo depende do golpe e da arma:</p>
      <div className="ref-table-wrap">
        <table className="ref-table">
          <tbody>
            <tr><td className="nowrap">{A('FOR')}</td><td><strong>Golpes pesados:</strong> machados, martelos, maças, socos e chutes.</td></tr>
            <tr><td className="nowrap">{A('DES')}</td><td><strong>Armas rápidas ou à distância:</strong> adagas, espadas, bastões, arcos e armas de fogo.</td></tr>
          </tbody>
        </table>
      </div>
      <p className="small secondary mt">Se acertar, role o dano da arma e desconte a <Link to="dano" go={go}>RD</Link> do alvo. Com 20 no dado, role o dobro dos dados de dano. Habilidades dizem na descrição qual atributo usam.</p>

      <Sub>Alcances</Sub>
      <div className="ref-table-wrap">
        <table className="ref-table ref-compact">
          <tbody>
            <tr><th>Alcance</th>{RANGES.map(([n]) => <td key={n}>{n}</td>)}</tr>
            <tr><th>Distância</th>{RANGES.map(([n, m]) => <td key={n}><strong>{m} m</strong></td>)}</tr>
            <tr><th>No mapa</th>{RANGES.map(([n, , squares]) => <td key={n}>{squares}</td>)}</tr>
          </tbody>
        </table>
      </div>
      <p className="small secondary mt">Poucas armas passam disso (alcance extremo); nelas, o mestre decide até onde o tiro chega.</p>
    </Section>
  );
}

function DanoSec() {
  return (
    <Section id="dano" title="Dano e RD" lead="A Redução de Dano (RD) é descontada de cada golpe recebido. Existem duas: física e mágica.">
      <div className="ref-formula" aria-label="Fórmula do dano">
        <span className="term">dano recebido</span><span className="op">−</span><span className="term">RD do mesmo tipo</span><span className="op">=</span><span className="term pv">PV perdidos</span>
      </div>
      <ul className="ref-list">
        <li><strong>RD física</strong> reduz golpes, quedas, flechas. <strong>RD mágica</strong> reduz dano sobrenatural.</li>
        <li>A RD nunca cura: se for maior que o dano, você perde 0 PV.</li>
        <li><strong>Dano direto</strong> ignora a RD.</li>
        <li>RD vem de habilidades, de itens equipados e de ajustes do mestre (bênçãos, maldições). A ficha mostra a origem de cada ponto.</li>
      </ul>
      <Callout kind="example">
        Um golpe de 8 de dano físico atinge alguém com RD física 3: perde <strong>5 PV</strong>. Se o mesmo 8 fosse dano mágico e a RD mágica fosse 0, perderia os 8.
      </Callout>
    </Section>
  );
}

function ManobrasSec({ go }: { go: (id: SectionId) => void }) {
  return (
    <Section id="manobras" title="Manobras de combate" lead="Às vezes ferir o inimigo não é o melhor golpe. Uma manobra troca o dano de um ataque corpo a corpo por um efeito: derrubar, agarrar, empurrar, desarmar ou quebrar o que ele segura.">
      <div className="ref-formula" aria-label="Fórmula da manobra">
        <span className="term">seu teste de manobra</span><span className="op">&gt;</span><span className="term gold">teste de manobra do alvo</span>
      </div>

      <Sub>Como funciona</Sub>
      <ul className="ref-list">
        <li><strong>Gasta o seu ataque.</strong> Você usa a manobra no lugar de um ataque corpo a corpo, então precisa estar ao alcance do alvo. A exceção é o Atropelar, feito durante o movimento.</li>
        <li><strong>Não rola contra a DEF.</strong> É um teste oposto: você e o alvo rolam o teste de manobra, que é o mesmo teste de ataque corpo a corpo de cada um, com os mesmos atributos e bônus.</li>
        <li><strong>Você precisa superar o alvo.</strong> Empate é falha. Se falhar, nada acontece: o alvo não sofre o efeito e você não sofre nada além de ter gasto o ataque.</li>
        <li><strong>Não causa dano</strong>, a não ser quando a descrição da manobra diz o contrário (Quebrar e estrangular).</li>
        <li><strong>Bônus e penalidades de ataque valem.</strong> Tudo que modifica testes de ataque também modifica o teste de manobra. Algumas habilidades dão bônus só em manobras, como a <em>Figre</em> do Ocultista, e o <em>Golpe Tático</em> do Combatente dá uma manobra extra quando acerta.</li>
      </ul>

      <Sub>Resumo</Sub>
      <div className="ref-table-wrap">
        <table className="ref-table">
          <thead><tr><th>Manobra</th><th>Use para</th><th>Se você vencer</th></tr></thead>
          <tbody>
            <tr><td className="nowrap"><strong>Agarrar</strong></td><td>Prender o alvo e impedir que fuja.</td><td>O alvo fica <Link to="condicoes" go={go}>agarrado</Link>.</td></tr>
            <tr><td className="nowrap"><strong>Derrubar</strong></td><td>Deixar o alvo vulnerável a golpes.</td><td>O alvo fica <Link to="condicoes" go={go}>caído</Link>.</td></tr>
            <tr><td className="nowrap"><strong>Desarmar</strong></td><td>Tirar uma arma, tocha ou catalisador da mão.</td><td>O alvo larga o item, que cai no espaço dele.</td></tr>
            <tr><td className="nowrap"><strong>Empurrar</strong></td><td>Afastar, abrir caminho ou jogar num perigo.</td><td>O alvo recua 1,5 m, mais 1,5 m a cada 5 pontos de diferença.</td></tr>
            <tr><td className="nowrap"><strong>Quebrar</strong></td><td>Destruir uma arma, escudo ou objeto.</td><td>Você causa dano ao item, que quebra com 0 PV.</td></tr>
            <tr><td className="nowrap"><strong>Atropelar</strong></td><td>Passar por uma criatura que bloqueia o caminho.</td><td>O alvo fica caído e você segue em frente.</td></tr>
          </tbody>
        </table>
      </div>

      <Sub>Agarrar</Sub>
      <p className="ref-p">Você segura o alvo com uma mão. Precisa ter <strong>uma mão livre</strong> para tentar. Se vencer, o alvo fica <Link to="condicoes" go={go}>agarrado</Link>: desprevenido (−5 na DEF), imóvel, com −2 nos ataques e só pode atacar com armas leves.</p>
      <ul className="ref-list">
        <li><strong>Para você:</strong> uma mão fica ocupada enquanto o agarrão durar. Você pode se mover com metade do deslocamento, arrastando o alvo junto. Soltar é ação livre.</li>
        <li><strong>Com a outra mão</strong> você pode atacar o alvo normalmente ou <strong>estrangulá-lo</strong>: um ataque corpo a corpo que causa <strong>1d3</strong> de dano.</li>
        <li><strong>Para se soltar,</strong> o alvo gasta a ação principal e precisa vencer um teste de manobra oposto contra você.</li>
        <li><strong>Atirar no agarrão é arriscado:</strong> ataques à distância contra qualquer um dos dois têm <strong>50% de chance</strong> de acertar a criatura errada.</li>
      </ul>

      <Sub>Derrubar</Sub>
      <p className="ref-p">Você joga o alvo no chão com uma rasteira, um encontrão ou um puxão. Se vencer, ele fica <Link to="condicoes" go={go}>caído</Link>: sofre −5 nos ataques corpo a corpo, anda só 1,5 m e fica mais fácil de acertar de perto (−5 na DEF contra corpo a corpo), mas mais difícil de acertar de longe (+5 na DEF contra ataques à distância). Levantar custa a ação de movimentação dele.</p>
      <Callout kind="tip">Derrubar funciona melhor quando seus aliados lutam corpo a corpo. Se o grupo está atirando, derrubar o alvo atrapalha vocês.</Callout>

      <Sub>Desarmar</Sub>
      <p className="ref-p">Você golpeia a mão ou o item para fazer o alvo largá-lo. Se vencer, ele derruba <strong>um item que esteja segurando</strong>. O item cai no espaço do alvo, a menos que não haja chão ali (ele está voando, sobre uma ponte, à beira de um poço etc.). Desarmar só tira o item da mão: não o danifica nem o coloca na sua.</p>

      <Sub>Empurrar</Sub>
      <p className="ref-p">Você força o alvo para trás, para longe de você. Se vencer, ele recua <strong>1,5 m</strong>, mais <strong>1,5 m a cada 5 pontos</strong> pelos quais seu resultado superou o dele. Se quiser manter a pressão, pode gastar sua ação de movimentação para avançar junto, até o limite do seu deslocamento.</p>
      <div className="ref-table-wrap">
        <table className="ref-table ref-compact">
          <tbody>
            <tr><th>Diferença</th><td>1 a 4</td><td>5 a 9</td><td>10 a 14</td><td>15 a 19</td></tr>
            <tr><th>Distância</th><td><strong>1,5 m</strong></td><td><strong>3 m</strong></td><td><strong>4,5 m</strong></td><td><strong>6 m</strong></td></tr>
          </tbody>
        </table>
      </div>
      <Callout kind="example">
        Você tenta empurrar um bandido para o rio. Seu teste dá <strong>17</strong>; o dele, <strong>11</strong>.
        A diferença é 6, então ele vai 1,5 m + 1,5 m = <strong>3 m</strong> para trás. Se os dois tirassem 11, o empate seria falha e ele não sairia do lugar.
      </Callout>

      <Sub>Quebrar</Sub>
      <p className="ref-p">Em vez de acertar a criatura, você mira no que ela segura, como uma arma, um escudo ou um catalisador. Se vencer, role o dano do seu ataque normalmente e desconte a RD do item; o que sobrar sai dos PV do item. Com <strong>0 PV, o item quebra</strong>. A criatura não sofre dano. Os PV e a RD de cada item estão em <Link to="itens" go={go}>Itens</Link>; itens resistentes podem precisar de mais de um golpe.</p>

      <Sub>Atropelar</Sub>
      <p className="ref-p">A única manobra que <strong>não gasta ataque</strong>: é uma <strong>ação livre</strong> feita durante o seu movimento, para passar pelo espaço de uma criatura. Quem está no caminho escolhe:</p>
      <ul className="ref-list">
        <li><strong>Dar passagem:</strong> você passa sem teste e continua o movimento.</li>
        <li><strong>Resistir:</strong> vocês fazem o teste oposto. Se você vencer, ela fica <Link to="condicoes" go={go}>caída</Link> e você segue. Se ela vencer (ou empatar), seu movimento termina ali, antes do espaço dela.</li>
      </ul>
    </Section>
  );
}

function CondicoesSec() {
  return (
    <Section id="condicoes" title="Condições" lead="Estados temporários que mudam o que uma criatura pode fazer. O mestre marca as condições na fila de combate, com a duração em rodadas.">
      <div className="ref-table-wrap">
        <table className="ref-table">
          <thead><tr><th>Condição</th><th>Efeito</th></tr></thead>
          <tbody>
            {CONDITIONS.map(([name, effect]) => <tr key={name}><td className="nowrap"><strong>{name}</strong></td><td>{effect}</td></tr>)}
          </tbody>
        </table>
      </div>
      <p className="small secondary mt">Uma condição pode trazer outras: quem está agarrado também está desprevenido e imóvel.</p>
    </Section>
  );
}

function InvestigacaoSec({ go }: { go: (id: SectionId) => void }) {
  return (
    <Section id="investigacao" title="Investigação" lead="Mistérios se resolvem com Clareza: a capacidade do personagem de enxergar o que está diante dele. Ela paga apurações e inquéritos.">
      <div className="ref-formula" aria-label="Fórmula da Clareza">
        <span className="term">{CLAREZA_BASE}</span><span className="op">+</span><span className="term">INT</span><span className="op">=</span><span className="term clareza">Clareza total</span>
      </div>
      <ul className="ref-list">
        <li>A habilidade <strong>Lampejos</strong> (Vidente) soma sua {A('PRE')} à Clareza total.</li>
        <li>A Clareza só volta no <Link to="vida" go={go}>descanso</Link>. Gaste com cuidado.</li>
        <li>O gasto é registrado na ficha (Clareza → Gastar), por você ou pelo mestre.</li>
      </ul>

      <Sub>Evidências e fatos</Sub>
      <div className="ref-table-wrap">
        <table className="ref-table">
          <tbody>
            <tr><td className="nowrap"><strong>Evidência</strong></td><td>Objeto ou registro da cena: a faca, um bilhete, pegadas na lama. Precisa ser estudada para dizer alguma coisa.</td></tr>
            <tr><td className="nowrap"><strong>Fato</strong></td><td>O que as evidências provam. Só se chega a um fato por apuração.</td></tr>
          </tbody>
        </table>
      </div>

      <Sub>Apuração</Sub>
      <ol className="ref-steps">
        <li><strong>Hipótese.</strong> Escolha uma ou mais evidências e diga o que você acha que elas mostram.</li>
        <li><strong>Custo.</strong> O mestre cobra em Clareza. Quanto mais difícil de provar, mais caro.</li>
        <li><strong>Pagar ou não.</strong> Se pagar, o mestre revela o fato e o registra no mural. Se desistir, nada é gasto.</li>
      </ol>
      <Callout kind="example">
        Sobre a evidência <em>Faca ensanguentada</em>, você levanta a hipótese: “a faca veio da cozinha da mansão”.
        O mestre cobra 2 de Clareza. Você paga e recebe o fato, que vai para o mural ligado à faca.
      </Callout>

      <Sub>Inquérito</Sub>
      <p className="small secondary">
        Faltou evidência para fechar o caso, ou você quer uma em particular? Abra um inquérito: descreva o <strong>motor da busca</strong>,
        ou seja, onde e como você procura. O mestre cobra em Clareza conforme a dificuldade. Se pagar, o resultado entra no mural como evidência.
      </p>
      <div className="ref-table-wrap">
        <table className="ref-table">
          <thead><tr><th>Busca</th><th>Custo</th></tr></thead>
          <tbody>
            <tr><td>Encontrar os dados de uma pessoa pelo CPF</td><td>Baixo</td></tr>
            <tr><td>Achar um livro específico numa biblioteca bagunçada</td><td>Alto</td></tr>
          </tbody>
        </table>
      </div>

      <Sub>O mural</Sub>
      <p className="small secondary">
        Cada caso tem um mural na aba <strong>Investigação</strong>, mantido pelo mestre: as evidências, os fatos e os fios que ligam o que se relaciona.
        Toque num cartão para ler o texto completo e ver o que está ligado a ele. O mestre prepara as mudanças à parte e publica de uma vez;
        cada publicação aparece no registro.
      </p>
      <Callout kind="tip">Antes de pagar, olhe o mural: às vezes duas evidências juntas provam mais barato do que uma sozinha.</Callout>
    </Section>
  );
}

function ItensSec() {
  const types = Object.keys(DEFAULT_DURABILITY) as ItemType[];
  return (
    <Section id="itens" title="Itens" lead="Itens só dão bônus enquanto estão equipados e inteiros. Eles também podem ser atacados e quebrar.">
      <ul className="ref-list">
        <li>O que você tem no começo é combinado com o mestre. Se não está no <strong>inventário</strong>, você não tem.</li>
        <li><strong>Equipar</strong> aplica os bônus do item (DEF, RD física, RD mágica) na sua ficha.</li>
        <li>Todo item é de <strong>1 mão</strong>, <strong>2 mãos</strong> ou <strong>veste</strong>. O personagem tem duas mãos: dá para equipar duas armas de uma mão, arma e escudo, ou uma arma de duas mãos. Armas que podem ser usadas dos dois jeitos contam como 1 mão; o resto se resolve na mesa.</li>
        <li><strong>Só uma proteção</strong> equipada por vez. Outras vestes (colar, óculos, máscara...) não têm limite; o mestre decide se elas se anulam ou dão desvantagem.</li>
        <li>Cada item tem <strong>durabilidade</strong>: PV, RD e DEF do próprio objeto, usados quando ele é o alvo.</li>
        <li>Item com <strong>0 PV está quebrado</strong> e para de dar bônus até ser reparado.</li>
        <li><strong>Catalisadores</strong> (sagrado, profano, etéreo) são exigidos por algumas habilidades. A descrição da habilidade diz qual.</li>
        <li><strong>Ouro</strong> fica à parte do inventário. O <strong>deslocamento</strong> padrão é {DEFAULT_MOVEMENT} m.</li>
      </ul>
      <Sub>Durabilidade padrão por tipo</Sub>
      <div className="ref-table-wrap">
        <table className="ref-table">
          <thead><tr><th>Tipo</th><th>PV</th><th>RD</th><th>DEF</th></tr></thead>
          <tbody>
            {types.map((t) => {
              const d = DEFAULT_DURABILITY[t];
              return <tr key={t}><td>{ITEM_TYPES[t]}</td><td>{d.pv}</td><td>{d.rd}</td><td>{d.def}</td></tr>;
            })}
          </tbody>
        </table>
      </div>
      <p className="small secondary mt">São valores sugeridos ao criar o item; o mestre pode mudar cada um.</p>
    </Section>
  );
}

function HabilidadesSec() {
  const [cls, setCls] = useState<BaseClassId>(CLASS_IDS[0]);
  const info = CLASSES[cls];
  return (
    <Section id="habilidades" title="Habilidades" lead="Escolha uma classe para ver todas as habilidades dela. Toque em uma habilidade para ler o texto completo.">
      <div className="ref-legend small secondary">
        <span><span className="badge">Passiva</span> sempre ativa, já somada na ficha</span>
        <span><span className="badge badge-gold">2 PE</span> ativa, mostra o custo de uso</span>
        <span><span className="badge">3º nível</span> nível mínimo na classe</span>
      </div>
      <div className="seg ref-class-seg" role="tablist" aria-label="Classe">
        {CLASS_IDS.map((c) => (
          <button key={c} role="tab" aria-selected={c === cls} className={c === cls ? 'on-inherit' : ''} onClick={() => setCls(c)}
            style={c === cls ? { color: CLASSES[c].color } : undefined}>
            {CLASSES[c].name}
          </button>
        ))}
      </div>
      <div className="ref-class-head">
        <h3 style={{ color: info.color }}>{info.name}</h3>
        <p className="small gold" style={{ fontStyle: 'italic' }}>{info.tagline}</p>
        <p className="small secondary">{info.description}</p>
      </div>
      <div className="col">
        {abilitiesOf(cls).map((a) => <AbilityCard key={a.id} ability={a} />)}
      </div>
    </Section>
  );
}

const GLOSSARY: Array<[string, ReactNode]> = [
  ['PV', 'Pontos de Vida. Chegou a 0, você cai.'],
  ['PE', 'Pontos de Energia. Pagam habilidades ativas e magia.'],
  ['Clareza', `Recurso de investigação: ${CLAREZA_BASE} + INT. Paga apurações e inquéritos; volta no descanso.`],
  ['Descanso', 'Concedido pelo mestre: recupera PV, PE e Clareza até o máximo.'],
  ['Evidência', 'Objeto ou registro de uma cena, estudado para extrair fatos.'],
  ['Fato', 'Conclusão provada por uma apuração.'],
  ['Hipótese', 'O que você acha que uma ou mais evidências mostram.'],
  ['Apuração', 'Pagar Clareza para provar uma hipótese e receber o fato.'],
  ['Inquérito', 'Pagar Clareza para buscar uma evidência nova.'],
  ['DEF', 'Defesa: 10 + DES. Alvo dos ataques contra você.'],
  ['VON', 'Vontade: 10 + FÉ. Alvo de efeitos sobrenaturais contra você.'],
  ['RD', 'Redução de Dano. Física ou mágica; descontada de cada golpe.'],
  ['Teste', '1d20 + atributo + bônus de nível, que precisa superar um alvo.'],
  ['CD', 'Classe de Dificuldade: o alvo de um teste que não é contra a defesa de ninguém. FÉ(20) é um teste de FÉ contra CD 20.'],
  ['Vantagem', 'Ajuda da situação: um bônus, uma CD menor ou um d20 extra para ficar com o melhor. A desvantagem é o contrário.'],
  ['Alcance', `Distância de um ataque ou habilidade: ${RANGES.map(([n, m]) => `${n.toLowerCase()} ${m} m`).join(', ')}.`],
  ['Bônus de nível', '+1 em todos os testes a cada nível par.'],
  ['Crítico', '20 natural no d20 (ou a margem indicada pela habilidade). Dobra os dados de dano; o 20 é sempre sucesso.'],
  ['Nível de classe', 'Quantos níveis você tem naquela classe. Diferente do nível do personagem.'],
  ['Título', 'Nome dado pela combinação das suas classes (ex.: Paladino).'],
  ['Classe especialista', `Classe dos níveis ${SPECIALIST_LEVEL + 1} a ${MAX_LEVEL}, definida pela combinação das suas classes (ex.: Necromago).`],
  ['Tormenta', 'Espírito abandonado no mundo dos mortos. O Necromago as convoca e comanda.'],
  ['Vinculum', 'O vínculo que prende um espírito às suas vontades, ideias e memórias.'],
  ['Passiva / Ativa', 'Passiva vale sempre; ativa precisa ser usada e costuma custar PE.'],
  ['Catalisador', 'Objeto sagrado, profano ou etéreo exigido por certas habilidades.'],
  ['Durabilidade', 'PV, RD e DEF de um objeto. Com 0 PV, ele quebra.'],
  ['Ação de movimentação', 'Deslocar-se ou fazer algo simples, como levantar ou sacar uma arma. Algumas habilidades a usam (ex.: Oração).'],
  ['Ação principal', 'A ação mais importante do turno, como atacar ou conjurar. Pode virar uma segunda ação de movimentação.'],
  ['Ação livre', 'Não gasta ação do turno.'],
  ['Manobra de combate', 'Ataque corpo a corpo para agarrar, derrubar, desarmar, empurrar, quebrar ou atropelar em vez de causar dano.'],
  ['Teste oposto', 'Os dois lados rolam; quem age precisa superar o resultado do outro.'],
  ['Condição', 'Estado temporário, como caído ou agarrado, com efeitos na ficha e no turno.'],
];

function GlossarioSec() {
  return (
    <Section id="glossario" title="Glossário" lead="Siglas e termos usados na ficha e nas habilidades.">
      <dl className="ref-gloss">
        {GLOSSARY.map(([t, d]) => (
          <div key={t}><dt>{t}</dt><dd>{d}</dd></div>
        ))}
      </dl>
    </Section>
  );
}
