// Motor da mesa: toda mudança passa por aqui, no navegador do mestre.
// Jogador nunca altera estado direto — manda uma GameAction, o motor confere
// dono da ficha, regra e permissão (livre / solicitar / bloqueada) e aplica.
import type {
  ActionPermission, Actor, Character, MapAction, RequestKind, CharacterDraft, CharacterKind, ClueCard, ClueKind, Combat, Combatant, GameAction, InventoryItem,
  InvestigationCase, ItemData, ItemSlot, ItemType, PendingRequest, RollResult, TableState, Threat, ThreatCategory, ThreatData,
  ArcStatus, CampaignArc, CampaignCheck, CampaignSession, CampaignSessionData, SessionCastRef, SessionReport, Affinity,
} from '../model/types';
import { caseChanges, snapshotOf } from '../model/cases';
import { emptyCampaign } from '../model/campaign';
import { sanitizeAvatar } from '../model/avatar';
import {
  BOARD_SIZE, CLUE_KINDS, CLUE_SIZE, DEFAULT_DURABILITY, DEFAULT_MOVEMENT, DEFAULT_SLOT, GM_OWNER, ITEM_SLOTS, ITEM_TYPES, isStackable,
  THREAT_CATEGORIES, ARC_STATUS, MAX_ITEM_LIGHT, AFFINITY_LEVELS,
} from '../model/types';
import { equipBlock } from '../rules/equipment';
import {
  DEFAULT_PERMISSIONS, effectivePermissions, isPermissionKey, isPermissionValue, permissionFor, PERMISSION_LABELS,
} from '../model/permissions';
import { ATTR_KEYS, ATTRIBUTES, fmtMod } from '../rules/attributes';
import { CLASSES, MAX_LEVEL } from '../rules/classes';
import { BENCAO, bencaoCost, bencaoDice, bencaoExtrasFor, getAbility } from '../rules/abilities';
import { deriveStats } from '../rules/derive';
import { LIMITS, validateDraft, validateLevelPick } from '../rules/validate';
import { cryptoRng, naturalD20, rollExpr, rollPassed, type Rng } from '../rules/dice';
import {
  combatantInfo, conditionExpired, GROUP_OPS, groupDamageResult, MAX_COMBATANTS, nameInstances, rdFor, threatInstance,
} from './combat';
import { Fail, fail, int, log, record, str } from './guard';
import { applyMapAction, describeMapMove, describeStairs, dropTokens, getMap, releaseTokens } from './mapActions';
import { moveGate, planPlayerMove, planStairs } from './maps';

export interface EngineCtx {
  now: () => number;
  newId: () => string;
  rng: Rng;
}

export const defaultCtx: EngineCtx = {
  now: () => Date.now(),
  newId: () => {
    const b = new Uint8Array(9);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  },
  rng: cryptoRng,
};

export type DispatchResult =
  /** id: o que a ação criou (cartão, fio…), quando cria algo. */
  | { ok: true; state: TableState; requested?: boolean; message?: string; id?: string }
  | { ok: false; state: TableState; error: string };

const MAX_REQUESTS_KEPT = 200;
const MAX_PENDING_PER_PLAYER = 20;
const MAX_CHARACTERS_PER_PLAYER = 10;
const MAX_ITEMS = 200;
/** Unidades de um item no inventário (e num pacote). */
const MAX_QTY = 999;
/** Itens na biblioteca do mestre, no máximo. */
export const MAX_LIBRARY = 500;
const MAX_NPCS = 200;
/** Ameaças no painel do mestre, no máximo. */
export const MAX_THREATS = 300;
const MAX_GOLD = 9_999_999;
const MAX_CONDITIONS = 12;
const MAX_SPAWN = 20;
const MAX_CASES = 30;
const MAX_CLUES = 150;
const MAX_LINKS = 400;
const MAX_REMOVED_KEPT = 100;
const MAX_RELATIONS = 5000;
const { w: CLUE_W, h: CLUE_H } = CLUE_SIZE;

// ── Criação ──────────────────────────────────────────────────────────────────

export function newTable(name: string, gmName: string, roomCode: string, ctx: EngineCtx = defaultCtx): TableState {
  const now = ctx.now();
  return {
    schema: 1,
    id: ctx.newId(),
    name: name.trim().slice(0, LIMITS.tableName) || 'Mesa sem nome',
    gmName,
    roomCode,
    createdAt: now,
    updatedAt: now,
    startLevel: 1,
    players: {},
    removedPlayers: {},
    characters: {},
    threats: {},
    itemLibrary: {},
    cases: {},
    relations: [],
    bonds: [],
    campaign: emptyCampaign(),
    permissions: { global: { ...DEFAULT_PERMISSIONS }, perPlayer: {} },
    requests: [],
    log: [],
    combat: null,
    maps: {},
    activeMapId: null,
  };
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function cleanItem(raw: unknown): ItemData {
  if (!raw || typeof raw !== 'object') return fail('Item inválido.');
  const r = raw as Record<string, unknown>;
  const type = (typeof r.type === 'string' && r.type in ITEM_TYPES ? r.type : 'outro') as ItemType;
  const dur = (r.durability && typeof r.durability === 'object' ? r.durability : DEFAULT_DURABILITY[type]) as Record<string, unknown>;
  // Proteção é sempre vestida; nos demais, empunhadura desconhecida cai no padrão do tipo.
  const slot: ItemSlot = type === 'protecao' ? 'veste'
    : typeof r.slot === 'string' && r.slot in ITEM_SLOTS ? r.slot as ItemSlot : DEFAULT_SLOT[type];
  return {
    name: str(r.name, LIMITS.itemName, 'Nome do item', true),
    type,
    slot,
    description: str(r.description ?? '', LIMITS.itemText, 'Descrição'),
    damage: str(r.damage ?? '', LIMITS.itemDamage, 'Dano'),
    effects: (() => {
      const e = (r.effects && typeof r.effects === 'object' ? r.effects : {}) as Record<string, unknown>;
      const light = int(e.light ?? 0, 0, MAX_ITEM_LIGHT, 'Alcance da luz');
      return {
        def: int(e.def ?? r.defBonus ?? 0, -20, 20, 'Bônus de DEF'),
        rdPhysical: int(e.rdPhysical ?? 0, -20, 20, 'Bônus de RD física'),
        rdMagic: int(e.rdMagic ?? 0, -20, 20, 'Bônus de RD mágica'),
        ...(light ? { light } : {}),
      };
    })(),
    value: int(r.value ?? 0, 0, 9_999_999, 'Valor'),
    durability: {
      pv: int(dur.pv, 1, 9999, 'PV do item'),
      rd: int(dur.rd ?? 0, 0, 99, 'RD do item'),
      def: int(dur.def ?? 10, 0, 99, 'Defesa do item'),
    },
    pack: int(r.pack ?? 1, 1, MAX_QTY, 'Unidades por pacote'),
  };
}

/**
 * Põe `qty` unidades no inventário. Munição e consumíveis da biblioteca somam
 * na pilha que já existe (a caixa nova completa a que está no bolso).
 */
function receiveItem(c: Character, item: ItemData, qty: number, libraryId: string | undefined, ctx: EngineCtx): InventoryItem {
  const stack = libraryId && isStackable(item)
    ? c.inventory.find((i) => i.libraryId === libraryId && isStackable(i))
    : undefined;
  if (stack) {
    stack.qty = Math.min(MAX_QTY, stack.qty + qty);
    return stack;
  }
  if (c.inventory.length >= MAX_ITEMS) fail('Inventário cheio.');
  const inv: InventoryItem = { ...structuredClone(item), id: ctx.newId(), qty, equipped: false, pv: item.durability.pv, ...(libraryId ? { libraryId } : {}) };
  c.inventory.push(inv);
  return inv;
}

/** "Balas .38 ×50", e o total quando somou numa pilha. */
function receivedLabel(item: ItemData, qty: number, inv: InventoryItem) {
  return `${itemLabel(item, qty)}${inv.qty !== qty ? ` (agora ${inv.qty})` : ''}`;
}

function cleanDraft(raw: unknown, level?: number): CharacterDraft {
  const err = validateDraft(raw, level);
  if (err) fail(err);
  const d = raw as CharacterDraft;
  const attributes = Object.fromEntries(ATTR_KEYS.map((k) => [k, d.attributes[k]])) as CharacterDraft['attributes'];
  return {
    name: d.name.trim(),
    concept: d.concept.trim(),
    notes: d.notes,
    attributes,
    levels: d.levels.map((l) => ({ classId: l.classId, abilityId: l.abilityId ?? null })),
    ...(d.avatar != null ? { avatar: sanitizeAvatar(d.avatar) } : {}),
  };
}

function getChar(s: TableState, id: unknown): Character {
  const c = typeof id === 'string' ? s.characters[id] : undefined;
  return c ?? fail('Ficha não encontrada.');
}

function getCase(s: TableState, id: unknown): InvestigationCase {
  const c = typeof id === 'string' ? s.cases[id] : undefined;
  return c ?? fail('Caso não encontrado.');
}

function getClue(k: InvestigationCase, id: unknown): ClueCard {
  const c = typeof id === 'string' ? k.cards[id] : undefined;
  return c ?? fail('Cartão não encontrado.');
}

/** Posição de cartão dentro do quadro (arredonda e prende nas bordas). */
function boardPos(v: unknown, max: number, field: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fail(`${field} inválido.`);
  return Math.max(0, Math.min(max, Math.round(v)));
}

function getThreat(s: TableState, id: unknown): Threat {
  const t = typeof id === 'string' ? s.threats[id] : undefined;
  return t ?? fail('Ameaça não encontrada.');
}

function buildCharacter(draft: CharacterDraft, ownerId: string, kind: CharacterKind, ctx: EngineCtx): Character {
  const now = ctx.now();
  const c: Character = {
    id: ctx.newId(),
    kind,
    visible: false,
    ownerId,
    name: draft.name,
    concept: draft.concept,
    attributes: draft.attributes,
    levels: draft.levels,
    current: { pv: 0, pe: 0, clareza: 0 },
    permanentLoss: { pv: 0, pe: 0 },
    rdBonus: { physical: 0, magic: 0 },
    movement: DEFAULT_MOVEMENT,
    gold: 0,
    inventory: [],
    notes: draft.notes,
    ...(draft.avatar ? { avatar: draft.avatar } : {}),
    status: kind === 'npc' ? 'approved' : 'pending',
    createdAt: now,
    updatedAt: now,
  };
  fillResources(c);
  return c;
}

/** PV, PE e Clareza no máximo. */
function fillResources(c: Character) {
  const d = deriveStats(c);
  c.current = { pv: d.pvMax, pe: d.peMax, clareza: d.clarezaMax };
}

/**
 * Ficha vinda de um arquivo exportado: mesmas regras da criação (sem exigir o
 * nível inicial da mesa), com inventário, ouro, ajustes do mestre e PV/PE/Clareza
 * atuais preservados. Ids são novos; o vínculo com a biblioteca só vale se o
 * item existir na biblioteca desta mesa.
 */
function importCharacter(s: TableState, raw: unknown, ownerId: string, kind: CharacterKind, ctx: EngineCtx): Character {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('Ficha inválida no arquivo.');
  const r = raw as Record<string, unknown>;
  const label = typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, LIMITS.name) : 'Ficha sem nome';
  try {
    const draft = cleanDraft({
      name: r.name, concept: r.concept ?? '', notes: r.notes ?? '', attributes: r.attributes, levels: r.levels, avatar: r.avatar,
    });
    const c = buildCharacter(draft, ownerId, kind, ctx);
    const loss = record(r.permanentLoss);
    c.permanentLoss = { pv: int(loss.pv ?? 0, 0, 999, 'Perda de PV'), pe: int(loss.pe ?? 0, 0, 999, 'Perda de PE') };
    const rd = record(r.rdBonus);
    c.rdBonus = { physical: int(rd.physical ?? 0, -99, 99, 'RD física'), magic: int(rd.magic ?? 0, -99, 99, 'RD mágica') };
    c.movement = int(r.movement ?? DEFAULT_MOVEMENT, 0, 999, 'Deslocamento');
    c.gold = int(r.gold ?? 0, 0, MAX_GOLD, 'Ouro');

    const items = r.inventory ?? [];
    if (!Array.isArray(items)) fail('Inventário inválido.');
    if ((items as unknown[]).length > MAX_ITEMS) fail(`Máximo de ${MAX_ITEMS} itens no inventário.`);
    for (const rawItem of items as unknown[]) {
      const item = cleanItem(rawItem);
      const ri = record(rawItem);
      const qty = int(ri.qty ?? 1, isStackable(item) ? 0 : 1, MAX_QTY, `Quantidade de ${item.name}`);
      const pv = Math.max(0, Math.min(item.durability.pv, int(ri.pv ?? item.durability.pv, -9999, 9999, `PV de ${item.name}`)));
      const libraryId = typeof ri.libraryId === 'string' && s.itemLibrary[ri.libraryId] ? ri.libraryId : undefined;
      const inv: InventoryItem = { ...item, id: ctx.newId(), qty, pv, equipped: false, ...(libraryId ? { libraryId } : {}) };
      // O que não cabe mais (duas mãos, uma proteção) entra desequipado.
      inv.equipped = ri.equipped === true && !equipBlock(c.inventory, inv);
      c.inventory.push(inv);
    }

    // Recursos atuais depois do inventário e das perdas, que mudam os máximos. Ausentes: cheios.
    fillResources(c);
    const cur = record(r.current);
    const keep = (v: unknown, max: number, field: string) => (v === undefined ? max : int(v, -99999, 99999, field));
    c.current = {
      pv: keep(cur.pv, c.current.pv, 'PV'),
      pe: keep(cur.pe, c.current.pe, 'PE'),
      clareza: keep(cur.clareza, c.current.clareza, 'Clareza'),
    };
    clampCurrent(c);
    return c;
  } catch (e) {
    if (e instanceof Fail) fail(`${label}: ${e.message}`);
    throw e;
  }
}

const THREAT_ATTR_MIN = -10;
const THREAT_ATTR_MAX = 30;
const MAX_THREAT_ENTRIES = 30;

function cleanThreat(raw: unknown, ctx: EngineCtx): ThreatData {
  if (!raw || typeof raw !== 'object') return fail('Ameaça inválida.');
  const r = raw as Record<string, unknown>;
  const attrsRaw = (r.attributes ?? {}) as Record<string, unknown>;
  const attributes = Object.fromEntries(
    ATTR_KEYS.map((k) => [k, int(attrsRaw[k] ?? 0, THREAT_ATTR_MIN, THREAT_ATTR_MAX, `${ATTRIBUTES[k].short}`)]),
  ) as ThreatData['attributes'];
  const list = (v: unknown, field: string): Record<string, unknown>[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v)) return fail(`${field} inválido.`);
    if (v.length > MAX_THREAT_ENTRIES) fail(`Máximo de ${MAX_THREAT_ENTRIES} ${field.toLowerCase()}.`);
    return v.map((x) => (x && typeof x === 'object' ? x as Record<string, unknown> : fail(`${field} inválido.`)));
  };
  const id = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : ctx.newId());
  return {
    name: str(r.name, LIMITS.name, 'Nome', true),
    concept: str(r.concept ?? '', LIMITS.concept, 'Descrição'),
    category: typeof r.category === 'string' && r.category in THREAT_CATEGORIES ? r.category as ThreatCategory : 'humano',
    attributes,
    pvMax: int(r.pvMax, 1, 9999, 'PV máximo'),
    peMax: int(r.peMax ?? 0, 0, 9999, 'PE máximo'),
    def: int(r.def, 0, 99, 'Defesa'),
    von: int(r.von, 0, 99, 'Vontade'),
    rdPhysical: int(r.rdPhysical ?? r.rd ?? 0, 0, 99, 'RD física'),
    rdMagic: int(r.rdMagic ?? 0, 0, 99, 'RD mágica'),
    movement: int(r.movement ?? DEFAULT_MOVEMENT, 0, 999, 'Deslocamento'),
    attacks: list(r.attacks, 'Ataques').map((a) => ({
      id: id(a.id),
      name: str(a.name, LIMITS.itemName, 'Nome do ataque', true),
      bonus: int(a.bonus ?? 0, -20, 50, 'Bônus de ataque'),
      damage: str(a.damage ?? '', LIMITS.itemDamage, 'Dano'),
      notes: str(a.notes ?? '', 300, 'Observação do ataque'),
    })),
    abilities: list(r.abilities, 'Habilidades').map((a) => ({
      id: id(a.id),
      name: str(a.name, LIMITS.itemName, 'Nome da habilidade', true),
      cost: str(a.cost ?? '', 40, 'Custo'),
      text: str(a.text ?? '', LIMITS.itemText, 'Texto da habilidade'),
    })),
    notes: str(r.notes ?? '', LIMITS.notes, 'Anotações'),
  };
}

// ── Campanha ─────────────────────────────────────────────────────────────────

const MAX_ARCS = 50;
const MAX_SESSIONS = 400;
const MAX_CHECKS = 80;

function cleanChecks(raw: unknown, field: string, ctx: EngineCtx): CampaignCheck[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return fail(`${field} inválido.`);
  if (raw.length > MAX_CHECKS) fail(`Máximo de ${MAX_CHECKS} itens em ${field.toLowerCase()}.`);
  const seen = new Set<string>();
  return raw.map((x) => {
    const r = record(x);
    let id = typeof r.id === 'string' && /^[\w-]{1,40}$/.test(r.id) ? r.id : ctx.newId();
    if (seen.has(id)) id = ctx.newId();
    seen.add(id);
    return { id, text: str(r.text ?? '', LIMITS.campaignLine, field), done: !!r.done };
  });
}

function cleanSession(s: TableState, raw: unknown, ctx: EngineCtx): CampaignSessionData {
  const r = record(raw);
  const plan = record(r.plan);
  const rep = record(r.report);
  const date = typeof r.date === 'string' ? r.date : '';
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) fail('Data inválida.');
  const arcId = typeof r.arcId === 'string' && s.campaign.arcs.some((a) => a.id === r.arcId) ? r.arcId : null;
  const castRaw = Array.isArray(plan.cast) ? plan.cast.slice(0, MAX_CHECKS) : [];
  const cast: SessionCastRef[] = [];
  for (const x of castRaw) {
    const c = record(x);
    const ok = (c.kind === 'npc' && typeof c.id === 'string' && s.characters[c.id]?.kind === 'npc')
      || (c.kind === 'threat' && typeof c.id === 'string' && !!s.threats[c.id]);
    if (ok && !cast.some((y) => y.kind === c.kind && y.id === c.id)) cast.push({ kind: c.kind as SessionCastRef['kind'], id: c.id as string });
  }
  const attendees: SessionReport['attendees'] = [];
  for (const x of Array.isArray(rep.attendees) ? rep.attendees.slice(0, 50) : []) {
    const a = record(x);
    if (typeof a.id !== 'string' || attendees.some((y) => y.id === a.id)) continue;
    const name = s.players[a.id]?.name ?? (typeof a.name === 'string' ? a.name.trim().slice(0, LIMITS.userName) : '');
    if (name) attendees.push({ id: a.id, name });
  }
  const text = (v: unknown, field: string) => str(v ?? '', LIMITS.campaignText, field);
  return {
    number: int(r.number ?? 0, 0, 9999, 'Número da sessão'),
    title: str(r.title ?? '', LIMITS.campaignTitle, 'Título da sessão'),
    date,
    arcId,
    status: r.status === 'jogada' ? 'jogada' : 'planejada',
    plan: {
      goal: str(plan.goal ?? '', LIMITS.campaignLine, 'Objetivo'),
      opening: text(plan.opening, 'Abertura'),
      outline: text(plan.outline, 'Roteiro'),
      secrets: cleanChecks(plan.secrets, 'Segredos e pistas', ctx),
      cast,
      prep: cleanChecks(plan.prep, 'Preparativos', ctx),
    },
    report: {
      attendees,
      guests: str(rep.guests ?? '', LIMITS.campaignLine, 'Outros presentes'),
      live: text(rep.live, 'Anotações da mesa'),
      recap: text(rep.recap, 'Resumo'),
      hooks: text(rep.hooks, 'Ganchos'),
    },
  };
}

function getArc(s: TableState, id: unknown): CampaignArc {
  return s.campaign.arcs.find((a) => a.id === id) ?? fail('Arco não encontrado.');
}

function getSession(s: TableState, id: unknown): CampaignSession {
  const x = typeof id === 'string' ? s.campaign.sessions[id] : undefined;
  return x ?? fail('Sessão não encontrada.');
}

function clampCurrent(c: Character) {
  const d = deriveStats(c);
  c.current.pv = Math.max(d.deathAt, Math.min(d.pvMax, c.current.pv));
  c.current.pe = Math.max(0, Math.min(d.peMax, c.current.pe));
  c.current.clareza = Math.max(0, Math.min(d.clarezaMax, c.current.clareza));
}

/** Cópia de uma ameaça com PV/PE cheios e o próximo número livre no nome. */
function duplicateThreat(s: TableState, src: Threat, ctx: EngineCtx): Threat {
  if (Object.keys(s.threats).length >= MAX_THREATS) fail('Limite de ameaças atingido.');
  const base = src.name.replace(/ \d+$/, '');
  const same = Object.values(s.threats).filter((t) => t.name.replace(/ \d+$/, '') === base).length;
  const now = ctx.now();
  const copy: Threat = {
    ...structuredClone(src),
    id: ctx.newId(),
    name: `${base} ${same + 1}`.slice(0, LIMITS.name),
    current: { pv: src.pvMax, pe: src.peMax },
    visible: false,
    createdAt: now,
    updatedAt: now,
  };
  s.threats[copy.id] = copy;
  return copy;
}

// ── Combate ──────────────────────────────────────────────────────────────────

function getCombat(s: TableState): Combat {
  return s.combat ?? fail('Nenhum combate aberto.');
}

function getCombatant(c: Combat, id: unknown): Combatant {
  return c.order.find((x) => x.id === id) ?? fail('Combatente não encontrado na fila.');
}

function combatantName(s: TableState, cb: Combatant): string {
  return combatantInfo(s, cb)?.name ?? '?';
}

/** Depois de mexer na fila, mantém o turno em quem estava agindo (ou na posição de reserva). */
function keepTurn(c: Combat, currentId: string | undefined, fallback: number) {
  const idx = currentId ? c.order.findIndex((x) => x.id === currentId) : -1;
  c.turn = idx >= 0 ? idx : Math.max(0, Math.min(fallback, c.order.length - 1));
}

/** Ao começar um turno, encerra as condições cujo ponto final a vez alcançou. */
function startTurn(s: TableState, c: Combat, ctx: EngineCtx) {
  // Turno novo, deslocamento inteiro.
  c.moved = undefined;
  for (const cb of c.order) {
    const ended = cb.conditions.filter((x) => conditionExpired(c, x));
    if (!ended.length) continue;
    cb.conditions = cb.conditions.filter((x) => !ended.includes(x));
    const name = combatantName(s, cb);
    log(s, ctx, {
      kind: 'system', actorName: 'Combate', characterName: name,
      text: `${ended.map((x) => x.name).join(', ')} de ${name} ${ended.length > 1 ? 'acabaram' : 'acabou'}.`, hidden: cb.hidden,
    });
  }
}

/**
 * Quem sai da fila deixa a posição para o seguinte: as condições ancoradas
 * nele passam a terminar na vez de quem ficou no lugar. Se era o último da
 * fila, o lugar dele é o fim da rodada, ou seja, o começo da seguinte.
 */
function reanchorConditions(before: Combatant[], removed: Set<string>) {
  const kept = before.filter((x) => !removed.has(x.id));
  for (const cb of kept) {
    for (const cond of cb.conditions) {
      if (!cond.sourceId || !removed.has(cond.sourceId)) continue;
      const i = before.findIndex((x) => x.id === cond.sourceId);
      const heir = before.slice(i + 1).find((x) => !removed.has(x.id));
      if (heir) {
        cond.sourceId = heir.id;
      } else {
        cond.sourceId = kept[0]?.id ?? null;
        if (cond.endsAtRound !== null) cond.endsAtRound += 1;
      }
    }
  }
}

/** Passa a vez para frente ou para trás, pulando quem está fora de combate. */
function advance(s: TableState, ctx: EngineCtx, dir: 1 | -1) {
  const c = getCombat(s);
  if (!c.round) fail('Inicie o combate primeiro.');
  const n = c.order.length;
  if (!n) fail('A fila está vazia.');
  let idx = c.turn;
  let round = c.round;
  for (let step = 0; step < n; step++) {
    idx += dir;
    if (idx >= n) { idx = 0; round += 1; }
    if (idx < 0) {
      if (round <= 1) fail('Este já é o primeiro turno.');
      idx = n - 1;
      round -= 1;
    }
    if (!combatantInfo(s, c.order[idx])?.down) {
      if (round > c.round) log(s, ctx, { kind: 'system', actorName: 'Combate', text: `Rodada ${round} começou.` });
      c.turn = idx;
      c.round = round;
      if (dir === 1) startTurn(s, c, ctx);
      return;
    }
  }
  fail('Todos os combatentes estão fora de combate.');
}

/** Remove combatentes da fila; se quem agia saiu, a vez passa ao seguinte. */
function removeCombatants(s: TableState, ctx: EngineCtx, drop: (cb: Combatant) => boolean) {
  const c = s.combat;
  if (!c || !c.order.some(drop)) return;
  const cur = c.order[c.turn];
  const removedBefore = c.order.slice(0, c.turn).filter(drop).length;
  const curRemoved = !!cur && drop(cur);
  const before = c.order;
  const removed = new Set(before.filter(drop).map((x) => x.id));
  c.order = c.order.filter((x) => !drop(x));
  reanchorConditions(before, removed);
  // Ameaça que sai da fila fica no mapa, solta (só sai quando o mestre tira o token).
  releaseTokens(s, before.filter((x) => removed.has(x.id)));
  keepTurn(c, curRemoved ? undefined : cur?.id, c.turn - removedBefore);
  if (!curRemoved || !c.round || !c.order.length) return;
  if (combatantInfo(s, c.order[c.turn])?.down) {
    c.turn = (c.turn - 1 + c.order.length) % c.order.length;
    try { advance(s, ctx, 1); } catch (e) { if (!(e instanceof Fail)) throw e; }
  } else {
    startTurn(s, c, ctx);
  }
}

/** Ficha excluída sai da fila, dos mapas e das relações. (Ameaças não: a instância independe do molde.) */
function dropCharacterFromCombat(s: TableState, ctx: EngineCtx, characterId: string) {
  removeCombatants(s, ctx, (x) => x.ref.kind === 'character' && x.ref.id === characterId);
  dropTokens(s, (t) => t.ref.kind === 'character' && t.ref.id === characterId);
  s.relations = s.relations.filter((r) => r.pcId !== characterId && r.npcId !== characterId);
  s.bonds = s.bonds.filter((b) => b.fromId !== characterId && b.toId !== characterId);
}

/** Lista de ids de fichas aprovadas do tipo pedido, sem repetição. */
function relationIds(s: TableState, v: unknown, kind: CharacterKind): Character[] {
  if (!Array.isArray(v) || !v.length) return fail(kind === 'pc' ? 'Escolha ao menos um personagem.' : 'Escolha ao menos um NPC.');
  if (v.length > MAX_NPCS) fail('Fichas demais de uma vez.');
  return [...new Set(v)].map((id) => {
    const c = getChar(s, id);
    if (c.kind !== kind) fail(kind === 'pc' ? 'Só personagens de jogador são apresentados.' : 'Só NPCs são apresentados.');
    if (c.status !== 'approved') fail(`A ficha de ${c.name} ainda não foi aprovada.`);
    return c;
  });
}

function findRelation(s: TableState, pcId: string, npcId: string) {
  return s.relations.find((r) => r.pcId === pcId && r.npcId === npcId);
}

const isAffinity = (v: unknown): v is Affinity => AFFINITY_LEVELS.includes(v as Affinity);

/** "A", "A e B", "A, B e C". */
function joinNames(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

/** Aviso da publicação: o registro é público, então só fala do que os jogadores passam a ver. */
function publishText(k: InvestigationCase, first: boolean, added: ClueCard[]): string {
  const news = added.length
    ? `${added.length > 1 ? 'novas pistas' : added[0].kind === 'fato' ? 'novo fato' : 'nova evidência'}: ${joinNames(added.map((c) => c.title))}`
    : '';
  if (first) return `abriu o caso ${k.title} no mural${news ? `, com ${news}` : ''}.`;
  return `atualizou o mural do caso ${k.title}${news ? `: ${news}` : ''}.`;
}

/** Lista de ids de cartões do caso, sem repetição. */
function clueIds(k: InvestigationCase, v: unknown): string[] {
  if (!Array.isArray(v) || !v.length) return fail('Escolha ao menos um cartão.');
  if (v.length > MAX_CLUES) fail('Cartões demais de uma vez.');
  return [...new Set(v.map((id) => getClue(k, id).id))];
}

/** Cartão vindo de fora (desfazer): mesmas regras do upsert, id preservado. */
function cleanClue(raw: unknown, now: number): ClueCard {
  if (!raw || typeof raw !== 'object') return fail('Cartão inválido.');
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' && /^[\w-]{1,40}$/.test(r.id) ? r.id : fail('Cartão inválido.');
  const kind: ClueKind = typeof r.kind === 'string' && r.kind in CLUE_KINDS ? r.kind as ClueKind : fail('Tipo de cartão inválido.');
  return {
    id, kind,
    title: str(r.title, LIMITS.clueTitle, 'Título', true),
    text: str(r.text ?? '', LIMITS.clueText, 'Texto'),
    x: boardPos(r.x, BOARD_SIZE.w - CLUE_W, 'Posição'),
    y: boardPos(r.y, BOARD_SIZE.h - CLUE_H, 'Posição'),
    hidden: !!r.hidden,
    createdAt: typeof r.createdAt === 'number' ? r.createdAt : now,
    updatedAt: now,
  };
}

function linked(k: InvestigationCase, a: string, b: string): boolean {
  return k.links.some((l) => (l.from === a && l.to === b) || (l.from === b && l.to === a));
}

function itemLabel(it: ItemData, qty?: number) {
  return `${it.name}${qty && qty > 1 ? ` ×${qty}` : ''}`;
}

// ── Autorização (dono / papel) ───────────────────────────────────────────────

const GM_ONLY = new Set<GameAction['type']>([
  'character/approve', 'character/reject', 'character/permanentLoss', 'character/rdBonus', 'character/movement',
  'npc/create', 'npc/visibility',
  'threat/upsert', 'threat/duplicate', 'threat/delete', 'threat/resource', 'threat/visibility',
  'library/upsert', 'library/delete', 'library/give',
  'combat/create', 'combat/end', 'combat/add', 'combat/remove', 'combat/move', 'combat/start', 'combat/next', 'combat/prev',
  'combat/setTurn', 'combat/hidden', 'combat/conditionAdd', 'combat/conditionRemove', 'combat/groupDamage', 'combat/resource',
  'permissions/global', 'permissions/player', 'player/remove', 'request/resolve', 'table/rename', 'table/startLevel', 'log/clear',
  'rest',
  'case/upsert', 'case/delete', 'case/publish', 'case/unpublish', 'case/archive',
  'clue/upsert', 'clue/move', 'clue/hidden', 'clue/delete', 'clue/restore', 'clue/link', 'clue/unlink',
  'campaign/update', 'campaign/arcUpsert', 'campaign/arcDelete', 'campaign/arcMove', 'campaign/sessionUpsert', 'campaign/sessionDelete',
  'relation/introduce', 'relation/forget',
]);

const isMapAction = (a: GameAction): a is MapAction => typeof a.type === 'string' && a.type.startsWith('map/');

function authorize(s: TableState, actor: Actor, a: GameAction) {
  if (actor.role === 'gm') return;
  if (GM_ONLY.has(a.type)) fail('Apenas o mestre pode fazer isso.');
  // Do mapa, o jogador só move a própria ficha (andando ou pela escada).
  if (isMapAction(a) && a.type !== 'map/move' && a.type !== 'map/stairs') fail('Apenas o mestre pode fazer isso.');
  if ((a.type === 'map/move' || a.type === 'map/stairs') && typeof a.characterId !== 'string') fail('Escolha a ficha que vai se mover.');
  if (a.type === 'roll' && (a.threatId || a.combatantId)) fail('Apenas o mestre rola pelas ameaças.');
  // Ações antigas (ou montadas à mão) podem trazer `null` no lugar de `undefined`: os dois significam "sem ficha".
  if ('characterId' in a && a.characterId != null) {
    const c = getChar(s, a.characterId);
    if (c.ownerId !== actor.playerId) fail('Essa ficha não é sua.');
    const needsApproved = !['character/resubmit', 'character/delete', 'character/avatar', 'character/rename'].includes(a.type);
    if (needsApproved && c.status !== 'approved') fail('A ficha ainda não foi aprovada pelo mestre.');
  }
}

// ── Aplicação ────────────────────────────────────────────────────────────────

function apply(s: TableState, actor: Actor, a: GameAction, ctx: EngineCtx): string | undefined {
  if (isMapAction(a)) return applyMapAction(s, actor, a, ctx);
  const now = ctx.now();
  const who = actor.name;

  switch (a.type) {
    case 'character/create': {
      if (actor.role !== 'player') return fail('Apenas jogadores criam fichas.');
      const draft = cleanDraft(a.draft, s.startLevel);
      const mine = Object.values(s.characters).filter((c) => c.ownerId === actor.playerId);
      if (mine.length >= MAX_CHARACTERS_PER_PLAYER) fail('Limite de fichas atingido.');
      const c = buildCharacter(draft, actor.playerId, 'pc', ctx);
      s.characters[c.id] = c;
      log(s, ctx, { kind: 'system', actorName: who, characterName: c.name, text: `enviou a ficha de ${c.name} para aprovação.` });
      return c.id;
    }

    case 'character/import': {
      if (!Array.isArray(a.characters) || !a.characters.length) fail('Nenhuma ficha no arquivo.');
      const npc = actor.role === 'gm' && a.as === 'npc';
      let ownerId: string = GM_OWNER;
      if (actor.role === 'player') ownerId = actor.playerId;
      else if (!npc) ownerId = (typeof a.ownerId === 'string' ? s.players[a.ownerId] : undefined)?.id ?? fail('Jogador não encontrado.');
      const has = Object.values(s.characters).filter((c) => (npc ? c.kind === 'npc' : c.ownerId === ownerId)).length;
      if (has + a.characters.length > (npc ? MAX_NPCS : MAX_CHARACTERS_PER_PLAYER)) {
        fail(npc ? 'Limite de NPCs atingido.' : 'Limite de fichas atingido.');
      }
      const made = a.characters.map((raw) => importCharacter(s, raw, ownerId, npc ? 'npc' : 'pc', ctx));
      for (const c of made) {
        // Do jogador, passa pela aprovação como uma ficha nova; do mestre, já vale.
        if (actor.role === 'gm') c.status = 'approved';
        s.characters[c.id] = c;
      }
      const names = joinNames(made.map((c) => c.name));
      const fichas = made.length > 1 ? 'as fichas' : 'a ficha';
      // NPCs são do mestre: não aparecem no registro, como na criação.
      if (actor.role === 'player') {
        log(s, ctx, { kind: 'system', actorName: who, characterName: made[0].name, text: `importou ${fichas} de ${names} para aprovação.` });
      } else if (!npc) {
        log(s, ctx, { kind: 'system', actorName: who, characterName: made[0].name, text: `importou ${fichas} de ${names} para ${s.players[ownerId].name}.` });
      }
      return made[0].id;
    }

    case 'npc/create': {
      const draft = cleanDraft(a.draft);
      const npcs = Object.values(s.characters).filter((c) => c.kind === 'npc');
      if (npcs.length >= MAX_NPCS) fail('Limite de NPCs atingido.');
      const c = buildCharacter(draft, GM_OWNER, 'npc', ctx);
      s.characters[c.id] = c;
      return c.id;
    }

    case 'npc/visibility': {
      const c = getChar(s, a.characterId);
      if (c.kind !== 'npc') fail('Só NPCs têm visibilidade.');
      c.visible = !!a.visible;
      c.updatedAt = now;
      return;
    }

    case 'threat/upsert': {
      const data = cleanThreat(a.data, ctx);
      if (a.threatId) {
        const t = getThreat(s, a.threatId);
        Object.assign(t, data, { updatedAt: now });
        t.current.pv = Math.min(t.current.pv, t.pvMax);
        t.current.pe = Math.min(t.current.pe, t.peMax);
        return t.id;
      }
      if (Object.keys(s.threats).length >= MAX_THREATS) fail('Limite de ameaças atingido.');
      const t: Threat = { ...data, id: ctx.newId(), current: { pv: data.pvMax, pe: data.peMax }, visible: false, createdAt: now, updatedAt: now };
      s.threats[t.id] = t;
      return t.id;
    }

    case 'threat/duplicate': {
      return duplicateThreat(s, getThreat(s, a.threatId), ctx).id;
    }

    case 'threat/delete': {
      const t = getThreat(s, a.threatId);
      delete s.threats[t.id];
      return;
    }

    case 'threat/resource': {
      const t = getThreat(s, a.threatId);
      const pv = int(a.pv, -9999, t.pvMax, 'PV');
      const pe = int(a.pe, 0, t.peMax, 'PE');
      const before = { ...t.current };
      t.current = { pv, pe };
      t.updatedAt = now;
      const parts: string[] = [];
      if (before.pv !== pv) parts.push(`PV ${before.pv} → ${pv}`);
      if (before.pe !== pe) parts.push(`PE ${before.pe} → ${pe}`);
      if (!parts.length) return;
      const reason = a.reason ? str(a.reason, 120, 'Motivo') : '';
      log(s, ctx, { kind: 'resource', actorName: who, characterName: t.name, text: `${t.name}: ${parts.join(', ')}${reason ? ` (${reason})` : ''}.`, hidden: !t.visible });
      return;
    }

    case 'threat/visibility': {
      const t = getThreat(s, a.threatId);
      t.visible = !!a.visible;
      t.updatedAt = now;
      return;
    }

    case 'character/resubmit': {
      const c = getChar(s, a.characterId);
      if (c.status === 'approved') fail('Ficha aprovada não pode ser refeita.');
      const draft = cleanDraft(a.draft, c.kind === 'pc' ? s.startLevel : undefined);
      Object.assign(c, {
        name: draft.name, concept: draft.concept, notes: draft.notes, attributes: draft.attributes,
        levels: draft.levels, avatar: draft.avatar ?? c.avatar,
        status: 'pending', rejectReason: undefined, updatedAt: now,
      });
      fillResources(c);
      log(s, ctx, { kind: 'system', actorName: who, characterName: c.name, text: `reenviou a ficha de ${c.name}.` });
      return;
    }

    case 'character/approve': {
      const c = getChar(s, a.characterId);
      if (c.status === 'approved') return;
      c.status = 'approved';
      c.rejectReason = undefined;
      // Fichas criadas ou refeitas já estão cheias; importadas mantêm o estado do arquivo.
      clampCurrent(c);
      c.updatedAt = now;
      log(s, ctx, { kind: 'system', actorName: who, characterName: c.name, text: `aprovou a ficha de ${c.name}.` });
      return;
    }

    case 'character/reject': {
      const c = getChar(s, a.characterId);
      if (c.status === 'approved') fail('Ficha já aprovada.');
      c.status = 'rejected';
      c.rejectReason = str(a.reason ?? '', 300, 'Motivo');
      c.updatedAt = now;
      log(s, ctx, { kind: 'system', actorName: who, characterName: c.name, text: `devolveu a ficha de ${c.name} para ajustes.` });
      return;
    }

    case 'character/delete': {
      const c = getChar(s, a.characterId);
      if (actor.role === 'player' && c.status === 'approved') fail('Só o mestre pode excluir uma ficha aprovada.');
      delete s.characters[c.id];
      dropCharacterFromCombat(s, ctx, c.id);
      s.requests = s.requests.filter((r) => r.characterId !== c.id || r.status !== 'pending');
      log(s, ctx, { kind: 'system', actorName: who, characterName: c.name, text: `excluiu a ficha de ${c.name}.` });
      return;
    }

    case 'character/permanentLoss': {
      const c = getChar(s, a.characterId);
      c.permanentLoss = { pv: int(a.pv, 0, 999, 'Perda de PV'), pe: int(a.pe, 0, 999, 'Perda de PE') };
      clampCurrent(c);
      c.updatedAt = now;
      log(s, ctx, { kind: 'resource', actorName: who, characterName: c.name, text: `definiu perda permanente de ${c.name}: ${c.permanentLoss.pv} PV, ${c.permanentLoss.pe} PE.` });
      return;
    }

    case 'resource/set': {
      const c = getChar(s, a.characterId);
      const d = deriveStats(c);
      const pv = int(a.pv, d.deathAt - 999, d.pvMax, 'PV');
      const pe = int(a.pe, 0, d.peMax, 'PE');
      const clareza = a.clareza == null ? c.current.clareza : int(a.clareza, 0, d.clarezaMax, 'Clareza');
      const before = { ...c.current };
      c.current = { pv: Math.max(d.deathAt, pv), pe, clareza };
      c.updatedAt = now;
      const parts: string[] = [];
      if (before.pv !== c.current.pv) parts.push(`PV ${before.pv} → ${c.current.pv}`);
      if (before.pe !== c.current.pe) parts.push(`PE ${before.pe} → ${c.current.pe}`);
      if (before.clareza !== c.current.clareza) parts.push(`Clareza ${before.clareza} → ${c.current.clareza}`);
      if (!parts.length) return;
      const reason = a.reason ? str(a.reason, 120, 'Motivo') : '';
      log(s, ctx, { kind: 'resource', actorName: who, characterName: c.name, text: `${c.name}: ${parts.join(', ')}${reason ? ` (${reason})` : ''}.` });
      return;
    }

    case 'ability/use': {
      const c = getChar(s, a.characterId);
      const ab = getAbility(String(a.abilityId));
      if (!ab || !c.levels.some((l) => l.abilityId === ab.id)) fail('Habilidade não encontrada na ficha.');
      if (ab!.passive) fail('Habilidade passiva não precisa ser usada.');
      const d = deriveStats(c);
      let pe = int(a.pe, 0, 999, 'PE');
      let pv = int(a.pv, 0, 999, 'PV');
      let extra = '';
      let roll: RollResult | undefined;
      if (ab!.id === 'cssml') pe = c.current.pe;
      if (ab!.id === 'bencao') {
        // O PE do pedido é o teto que o jogador topa gastar; o custo sai do teste de FÉ.
        if (c.current.pe < BENCAO.baseCost) fail(`PE insuficiente (${c.current.pe} disponível, precisa de ${BENCAO.baseCost}).`);
        const limit = Math.min(c.current.pe, Math.max(BENCAO.baseCost, pe));
        const levelBonus = Math.floor(c.levels.length / 2);
        roll = rollExpr('d20', c.attributes.FE + levelBonus, ctx.rng)!;
        roll.attr = 'FE';
        roll.levelBonus = levelBonus;
        roll.target = BENCAO.cd;
        const { dice, earned } = rollPassed(roll) ? bencaoDice(roll.total, limit) : { dice: 0, earned: 0 };
        pv = 0;
        pe = bencaoCost(dice);
        if (!dice) {
          extra = ` e falhou no teste de FÉ (${naturalD20(roll) === 1 ? '1 no dado' : `${roll.total}, precisava superar ${BENCAO.cd}`}), sem cura`;
        } else {
          const heal = rollExpr(`${dice}d4`, 0, ctx.rng)!;
          const capped = dice < earned
            ? `; o teste permitia ${earned}d4, ${limit < c.current.pe ? 'escolheu' : 'o PE só pagou'} ${dice}d4`
            : '';
          extra = `: FÉ ${roll.total} → cura ${heal.total} PV (${dice}d4: ${heal.dice.map((x) => x.value).join(', ')}${capped})`;
        }
      }
      if (ab!.id === 'bravura' && pe > d.classLevels.combatente) {
        fail(`Bravura converte no máximo ${d.classLevels.combatente} PE por rodada (seu nível de Combatente).`);
      }
      if (pe > c.current.pe) fail(`PE insuficiente (${c.current.pe} disponível).`);
      c.current.pe -= pe;
      if (ab!.id === 'bravura') {
        const gain = pe * 2;
        pv = 0;
        c.current.pv = Math.min(d.pvMax, c.current.pv + gain);
        extra = ` e converteu em ${gain} PV`;
      } else if (ab!.id === 'oracao') {
        const bonus = 2 * c.attributes.FE;
        const r = rollExpr('1d6', bonus, ctx.rng)!;
        c.current.pe = Math.min(d.peMax, c.current.pe + r.total);
        extra = ` e recuperou ${r.total} PE (1d6 + ${bonus})`;
      }
      if (pv) c.current.pv = Math.max(d.deathAt, c.current.pv - pv);
      c.updatedAt = now;
      const cost = [pe ? `${pe} PE` : '', pv ? `${pv} PV` : ''].filter(Boolean).join(' e ');
      const note = a.note ? str(a.note, 160, 'Nota') : '';
      log(s, ctx, {
        kind: 'ability', actorName: who, characterName: c.name,
        text: `${c.name} usou ${ab!.name}${cost ? ` (−${cost})` : ''}${extra}${note ? ` — ${note}` : ''}.`,
        roll,
      });
      return;
    }

    case 'level/up': {
      const c = getChar(s, a.characterId);
      const pick = { classId: a.classId, abilityId: a.abilityId ?? null };
      const err = validateLevelPick(c.attributes, c.levels, pick);
      if (err) fail(err);
      const before = deriveStats(c);
      c.levels.push(pick);
      const after = deriveStats(c);
      c.current.pv += after.pvMax - before.pvMax;
      c.current.pe += after.peMax - before.peMax;
      c.current.clareza += after.clarezaMax - before.clarezaMax;
      clampCurrent(c);
      c.updatedAt = now;
      const ab = pick.abilityId ? getAbility(pick.abilityId) : null;
      log(s, ctx, {
        kind: 'level', actorName: who, characterName: c.name,
        text: `${c.name} chegou ao nível ${after.level} (${CLASSES[pick.classId].name}${ab ? `, ${ab.name}` : ''}).`,
      });
      return;
    }

    case 'item/add': {
      const c = getChar(s, a.characterId);
      const qty = int(a.qty ?? 1, 1, MAX_QTY, 'Quantidade');
      let item: ItemData;
      let libraryId: string | undefined;
      if (a.libraryId) {
        // Da biblioteca: vale o item como está lá agora, não o que o cliente mandou.
        const lib = s.itemLibrary[a.libraryId] ?? fail('Item não encontrado na biblioteca.');
        const { id: _id, createdAt: _c, updatedAt: _u, ...data } = lib;
        item = structuredClone(data);
        libraryId = lib.id;
      } else {
        item = cleanItem(a.item);
        if (a.toLibrary) {
          if (Object.keys(s.itemLibrary).length >= MAX_LIBRARY) fail('Biblioteca cheia.');
          libraryId = ctx.newId();
          s.itemLibrary[libraryId] = { ...structuredClone(item), id: libraryId, createdAt: now, updatedAt: now };
        }
      }
      const inv = receiveItem(c, item, qty, libraryId, ctx);
      c.updatedAt = now;
      log(s, ctx, { kind: 'item', actorName: who, characterName: c.name, text: `${c.name} recebeu ${receivedLabel(item, qty, inv)}.` });
      return;
    }

    case 'item/update': {
      const c = getChar(s, a.characterId);
      const it = c.inventory.find((i) => i.id === a.itemId) ?? fail('Item não encontrado.');
      const item = cleanItem(a.item);
      // Munição e consumíveis podem ficar esgotados (0) sem sair do inventário.
      const qty = int(a.qty ?? it.qty, isStackable(item) ? 0 : 1, MAX_QTY, 'Quantidade');
      // Item inteiro continua inteiro se o máximo mudar; avariado mantém o dano.
      const pv = it.pv >= it.durability.pv ? item.durability.pv : Math.min(it.pv, item.durability.pv);
      Object.assign(it, item, { qty, pv });
      // Mudou de empunhadura ou virou proteção e não cabe mais: sai do corpo.
      const dropped = it.equipped && !!equipBlock(c.inventory, it);
      if (dropped) it.equipped = false;
      c.updatedAt = now;
      log(s, ctx, {
        kind: 'item', actorName: who, characterName: c.name,
        text: `${c.name} editou ${itemLabel(item, qty)}${dropped ? ' (desequipado: não cabe mais com o que já está equipado)' : ''}.`,
      });
      return;
    }

    case 'item/remove': {
      const c = getChar(s, a.characterId);
      const it = c.inventory.find((i) => i.id === a.itemId) ?? fail('Item não encontrado.');
      c.inventory = c.inventory.filter((i) => i.id !== it.id);
      clampCurrent(c);
      c.updatedAt = now;
      log(s, ctx, { kind: 'item', actorName: who, characterName: c.name, text: `${c.name} descartou ${itemLabel(it, it.qty)}.` });
      return;
    }

    case 'item/equip': {
      const c = getChar(s, a.characterId);
      const it = c.inventory.find((i) => i.id === a.itemId) ?? fail('Item não encontrado.');
      if (a.equipped && !it.equipped) {
        const block = equipBlock(c.inventory, it);
        if (block) fail(block);
      }
      it.equipped = !!a.equipped;
      c.updatedAt = now;
      log(s, ctx, { kind: 'item', actorName: who, characterName: c.name, text: `${c.name} ${it.equipped ? 'equipou' : 'desequipou'} ${it.name}.` });
      return;
    }

    case 'item/durability': {
      const c = getChar(s, a.characterId);
      const it = c.inventory.find((i) => i.id === a.itemId) ?? fail('Item não encontrado.');
      const pv = Math.max(0, Math.min(it.durability.pv, int(a.pv, -9999, 9999, 'PV do item')));
      if (pv === it.pv) return;
      const before = it.pv;
      it.pv = pv;
      c.updatedAt = now;
      const reason = a.reason ? str(a.reason, 120, 'Motivo') : '';
      log(s, ctx, {
        kind: 'item', actorName: who, characterName: c.name,
        text: `${it.name} de ${c.name}: PV ${before} → ${pv}${pv === 0 ? ' (quebrado)' : ''}${reason ? ` (${reason})` : ''}.`,
      });
      return;
    }

    case 'item/use': {
      const c = getChar(s, a.characterId);
      const it = c.inventory.find((i) => i.id === a.itemId) ?? fail('Item não encontrado.');
      if (!isStackable(it)) fail(`${it.name} não é munição nem consumível.`);
      const amount = int(a.amount, -MAX_QTY, MAX_QTY, 'Quantidade');
      if (amount > it.qty) fail(it.qty ? `Só restam ${it.qty} de ${it.name}.` : `${it.name} está esgotado.`);
      const before = it.qty;
      it.qty = Math.min(MAX_QTY, it.qty - amount);
      if (it.qty === before) return;
      c.updatedAt = now;
      const reason = a.reason ? str(a.reason, 120, 'Motivo') : '';
      log(s, ctx, {
        kind: 'item', actorName: who, characterName: c.name,
        text: `${it.name} de ${c.name}: ${before} → ${it.qty}${it.qty === 0 ? ' (esgotado)' : ''}${reason ? ` (${reason})` : ''}.`,
      });
      return;
    }

    case 'character/rdBonus': {
      const c = getChar(s, a.characterId);
      c.rdBonus = { physical: int(a.physical, -99, 99, 'RD física'), magic: int(a.magic, -99, 99, 'RD mágica') };
      c.updatedAt = now;
      return;
    }

    case 'character/movement': {
      const c = getChar(s, a.characterId);
      c.movement = int(a.movement, 0, 999, 'Deslocamento');
      c.updatedAt = now;
      return;
    }

    case 'gold/set': {
      const c = getChar(s, a.characterId);
      const gold = int(a.gold, 0, MAX_GOLD, 'Ouro');
      if (gold === c.gold) return;
      const before = c.gold;
      c.gold = gold;
      c.updatedAt = now;
      const reason = a.reason ? str(a.reason, 120, 'Motivo') : '';
      log(s, ctx, { kind: 'item', actorName: who, characterName: c.name, text: `${c.name}: ouro ${before} → ${gold}${reason ? ` (${reason})` : ''}.` });
      return;
    }

    case 'notes/update': {
      const c = getChar(s, a.characterId);
      if (typeof a.notes !== 'string' || a.notes.length > LIMITS.notes) fail('Anotações longas demais.');
      c.notes = a.notes;
      c.updatedAt = now;
      return;
    }

    case 'character/avatar': {
      const c = getChar(s, a.characterId);
      c.avatar = sanitizeAvatar(a.avatar);
      c.updatedAt = now;
      return;
    }

    case 'character/rename': {
      const c = getChar(s, a.characterId);
      const name = str(a.name, LIMITS.name, 'Nome', true);
      if (name === c.name) return;
      const before = c.name;
      c.name = name;
      c.updatedAt = now;
      // NPCs são do mestre: não aparecem no registro.
      if (c.kind === 'pc') log(s, ctx, { kind: 'system', actorName: who, characterName: name, text: `${before} agora se chama ${name}.` });
      return;
    }

    case 'library/upsert': {
      const item = cleanItem(a.item);
      if (a.itemId) {
        const ex = s.itemLibrary[a.itemId] ?? fail('Item não encontrado.');
        Object.assign(ex, item, { updatedAt: now });
      } else {
        if (Object.keys(s.itemLibrary).length >= MAX_LIBRARY) fail('Biblioteca cheia.');
        const id = ctx.newId();
        s.itemLibrary[id] = { ...item, id, createdAt: now, updatedAt: now };
      }
      return;
    }

    case 'library/delete': {
      if (!s.itemLibrary[a.itemId]) fail('Item não encontrado.');
      delete s.itemLibrary[a.itemId];
      return;
    }

    case 'library/give': {
      const lib = s.itemLibrary[a.itemId] ?? fail('Item não encontrado.');
      const c = getChar(s, a.characterId);
      const qty = int(a.qty ?? 1, 1, MAX_QTY, 'Quantidade');
      const { id: _id, createdAt: _c, updatedAt: _u, ...data } = lib;
      const inv = receiveItem(c, data, qty, lib.id, ctx);
      c.updatedAt = now;
      log(s, ctx, { kind: 'item', actorName: who, characterName: c.name, text: `${c.name} recebeu ${receivedLabel(lib, qty, inv)} do mestre.` });
      return;
    }

    case 'relation/introduce': {
      const pcs = relationIds(s, a.pcIds, 'pc');
      const npcs = relationIds(s, a.npcIds, 'npc');
      // Por personagem, os NPCs que ele ainda não conhecia.
      const fresh = pcs.map((pc) => ({ pc, npcs: npcs.filter((npc) => !findRelation(s, pc.id, npc.id)) })).filter((x) => x.npcs.length);
      const total = fresh.reduce((n, x) => n + x.npcs.length, 0);
      if (!total) fail(pcs.length * npcs.length > 1 ? 'Todos já se conhecem.' : `${pcs[0].name} já conhece ${npcs[0].name}.`);
      if (s.relations.length + total > MAX_RELATIONS) fail('Limite de relações atingido.');
      for (const { pc, npcs: met } of fresh) {
        for (const npc of met) s.relations.push({ pcId: pc.id, npcId: npc.id, pc: 0, npc: 0, createdAt: now });
        // Só o mestre e o dono veem: o NPC pode estar oculto para os outros.
        log(s, ctx, {
          kind: 'system', actorName: who, characterName: pc.name, hidden: true, playerId: pc.ownerId,
          text: `apresentou ${joinNames(met.map((n) => n.name))} a ${pc.name}.`,
        });
      }
      return;
    }

    case 'relation/forget': {
      const r = findRelation(s, String(a.pcId), String(a.npcId)) ?? fail('Eles não se conhecem.');
      s.relations = s.relations.filter((x) => x !== r);
      return;
    }

    case 'relation/feel': {
      const pc = getChar(s, a.characterId);
      const npc = getChar(s, a.npcId);
      if (pc.kind !== 'pc' || npc.kind !== 'npc') fail('Relação inválida.');
      const r = findRelation(s, pc.id, npc.id) ?? fail(`${pc.name} ainda não conhece ${npc.name}.`);
      if (!isAffinity(a.level)) fail('Nível inválido.');
      if (actor.role === 'gm') r.npc = a.level;
      else r.pc = a.level;
      return;
    }

    case 'relation/bond': {
      if (actor.role !== 'player') return fail('Esse lado é do jogador.');
      const from = getChar(s, a.characterId);
      const to = getChar(s, a.otherId);
      if (from.kind !== 'pc' || to.kind !== 'pc' || from.id === to.id) fail('Relação inválida.');
      if (to.status !== 'approved') fail(`A ficha de ${to.name} ainda não foi aprovada.`);
      if (!isAffinity(a.level)) fail('Nível inválido.');
      const old = s.bonds.find((b) => b.fromId === from.id && b.toId === to.id);
      if (a.level === 0) s.bonds = s.bonds.filter((b) => b !== old);
      else if (old) old.level = a.level;
      else if (s.bonds.length >= MAX_RELATIONS) fail('Limite de relações atingido.');
      else s.bonds.push({ fromId: from.id, toId: to.id, level: a.level });
      return;
    }

    case 'permissions/global': {
      if (!isPermissionKey(a.key) || !isPermissionValue(a.value)) fail('Permissão inválida.');
      s.permissions.global[a.key] = a.value;
      return;
    }

    case 'permissions/player': {
      if (!s.players[a.playerId]) fail('Jogador não encontrado.');
      if (!isPermissionKey(a.key) || (a.value !== null && !isPermissionValue(a.value))) fail('Permissão inválida.');
      const p = { ...(s.permissions.perPlayer[a.playerId] ?? {}) };
      if (a.value === null) delete p[a.key];
      else p[a.key] = a.value;
      s.permissions.perPlayer[a.playerId] = p;
      return;
    }

    case 'player/remove': {
      const p = s.players[a.playerId] ?? fail('Jogador não encontrado.');
      const chars = Object.values(s.characters).filter((c) => c.ownerId === p.id);
      for (const c of chars) {
        delete s.characters[c.id];
        dropCharacterFromCombat(s, ctx, c.id);
      }
      s.requests = s.requests.filter((r) => r.playerId !== p.id);
      delete s.permissions.perPlayer[p.id];
      delete s.players[p.id];
      // O host avisa quem está conectado e apaga a marca; quem estava fora fica sabendo ao voltar.
      s.removedPlayers[p.id] = now;
      const marks = Object.entries(s.removedPlayers).sort((x, y) => x[1] - y[1]);
      for (const [id] of marks.slice(0, Math.max(0, marks.length - MAX_REMOVED_KEPT))) delete s.removedPlayers[id];
      const lost = chars.length ? ` e excluiu ${chars.length > 1 ? 'as fichas' : 'a ficha'} de ${joinNames(chars.map((c) => c.name))}` : '';
      log(s, ctx, { kind: 'system', actorName: who, text: `removeu ${p.name} da mesa${lost}.` });
      return;
    }

    case 'request/resolve': {
      const req = s.requests.find((r) => r.id === a.requestId) ?? fail('Pedido não encontrado.');
      if (req.status !== 'pending') fail('Pedido já resolvido.');
      req.resolvedAt = now;
      const player = s.players[req.playerId];
      const reqActor: Actor = { role: 'player', playerId: req.playerId, name: player?.name ?? 'Jogador' };
      if (!a.approve) {
        req.status = 'denied';
        log(s, ctx, { kind: 'request', actorName: who, text: `negou o pedido de ${reqActor.name}: ${req.summary}`, playerId: req.playerId });
        return;
      }
      try {
        authorize(s, reqActor, req.action);
        apply(s, reqActor, req.action, ctx);
        req.status = 'approved';
        log(s, ctx, { kind: 'request', actorName: who, text: `aprovou o pedido de ${reqActor.name}: ${req.summary}`, playerId: req.playerId });
      } catch (e) {
        if (!(e instanceof Fail)) throw e;
        req.status = 'denied';
        req.error = e.message;
        log(s, ctx, { kind: 'request', actorName: who, text: `pedido de ${reqActor.name} não pôde ser aplicado: ${e.message}`, playerId: req.playerId });
      }
      return;
    }

    case 'roll': {
      const label = a.label ? str(a.label, 80, 'Rótulo') : '';
      let extra = 0;
      let charName: string | undefined;
      let levelBonus: number | undefined;
      let attr = a.attr;
      if (attr !== undefined && !ATTR_KEYS.includes(attr)) fail('Atributo inválido.');
      if (a.combatantId) {
        const t = getCombatant(getCombat(s), a.combatantId).threat ?? fail('Só ameaças em combate rolam por aqui.');
        charName = t.name;
        if (attr) extra = t.attributes[attr];
      } else if (a.threatId) {
        const t = getThreat(s, a.threatId);
        charName = t.name;
        if (attr) extra = t.attributes[attr];
      } else if (a.characterId) {
        const c = getChar(s, a.characterId);
        charName = c.name;
        if (attr) {
          levelBonus = Math.floor(c.levels.length / 2);
          extra = c.attributes[attr] + levelBonus;
        }
      } else if (attr) {
        fail('Escolha uma ficha para rolar atributo.');
      }
      const expr = typeof a.expr === 'string' && a.expr.trim() ? a.expr.trim() : 'd20';
      const r = rollExpr(expr, extra, ctx.rng) ?? fail('Expressão de dados inválida. Ex.: d20, 2d6+3');
      if (attr) { r.attr = attr; r.levelBonus = levelBonus; }
      if (a.target !== undefined && a.target !== null) r.target = int(a.target, 0, 999, 'Alvo');
      const what = attr ? `teste de ${ATTRIBUTES[attr].name} (${fmtMod(extra)})` : expr;
      log(s, ctx, {
        kind: 'roll', actorName: who, characterName: charName,
        text: `${label ? `${label}: ` : ''}${what}`,
        roll: r,
        hidden: !!a.hidden,
        playerId: actor.role === 'player' ? actor.playerId : undefined,
      });
      return;
    }

    case 'combat/create': {
      if (s.combat) fail('Já existe um combate aberto.');
      s.combat = { id: ctx.newId(), round: 0, turn: 0, order: [], startedAt: now, mapId: null };
      return;
    }

    case 'combat/end': {
      const c = getCombat(s);
      if (c.round > 0) {
        const down = c.order.filter((cb) => combatantInfo(s, cb)?.down).length;
        log(s, ctx, {
          kind: 'system', actorName: who,
          text: `encerrou o combate após ${c.round} rodada${c.round > 1 ? 's' : ''}${down ? ` (${down} fora de combate)` : ''}.`,
        });
      }
      // As ameaças ficam nos mapas, soltas e com o PV de agora, até o mestre tirá-las.
      releaseTokens(s, c.order);
      s.combat = null;
      return;
    }

    case 'combat/add': {
      const c = getCombat(s);
      if (!Array.isArray(a.refs) || !a.refs.length) fail('Escolha quem entra no combate.');
      const qty = int(a.qty ?? 1, 1, MAX_SPAWN, 'Quantidade');
      const added: Combatant[] = [];
      const push = (cb: Omit<Combatant, 'id' | 'hidden' | 'conditions'>) => {
        if (c.order.length >= MAX_COMBATANTS) fail(`Máximo de ${MAX_COMBATANTS} combatentes.`);
        const full: Combatant = { id: ctx.newId(), hidden: false, conditions: [], ...cb };
        c.order.push(full);
        added.push(full);
      };
      for (const ref of a.refs) {
        if (ref?.kind === 'character') {
          const ch = getChar(s, ref.id);
          if (ch.status !== 'approved') fail(`A ficha de ${ch.name} ainda não foi aprovada.`);
          if (!c.order.some((x) => x.ref.id === ch.id)) push({ ref: { kind: 'character', id: ch.id } });
        } else if (ref?.kind === 'threat') {
          // O livro é só o molde: cada entidade na fila é uma instância própria.
          const t = getThreat(s, ref.id);
          for (let i = 0; i < qty; i++) push({ ref: { kind: 'threat', id: t.id }, threat: threatInstance(t, t.name) });
          nameInstances(c, t.id, t.name);
        } else {
          fail('Combatente inválido.');
        }
      }
      if (c.round > 0 && added.length) {
        const names = added.map((x) => combatantName(s, x));
        log(s, ctx, { kind: 'system', actorName: who, text: `${names.join(', ')} ${names.length > 1 ? 'entraram' : 'entrou'} no combate.`, hidden: true });
      }
      return;
    }

    case 'combat/resource': {
      const cb = getCombatant(getCombat(s), a.combatantId);
      const t = cb.threat ?? fail('Só ameaças em combate usam este ajuste.');
      const pv = int(a.pv, -9999, t.pvMax, 'PV');
      const pe = int(a.pe, 0, t.peMax, 'PE');
      const before = { ...t.current };
      t.current = { pv, pe };
      const parts: string[] = [];
      if (before.pv !== pv) parts.push(`PV ${before.pv} → ${pv}`);
      if (before.pe !== pe) parts.push(`PE ${before.pe} → ${pe}`);
      if (!parts.length) return;
      const reason = a.reason ? str(a.reason, 120, 'Motivo') : '';
      log(s, ctx, { kind: 'resource', actorName: who, characterName: t.name, text: `${t.name}: ${parts.join(', ')}${reason ? ` (${reason})` : ''}.`, hidden: cb.hidden });
      return;
    }

    case 'combat/remove': {
      getCombat(s);
      const ids = new Set(Array.isArray(a.combatantIds) ? a.combatantIds : []);
      if (!ids.size) fail('Nada para remover.');
      removeCombatants(s, ctx, (x) => ids.has(x.id));
      return;
    }

    case 'combat/move': {
      const c = getCombat(s);
      const cb = getCombatant(c, a.combatantId);
      const to = int(a.to, 0, Math.max(0, c.order.length - 1), 'Posição');
      const cur = c.order[c.turn]?.id;
      c.order = c.order.filter((x) => x.id !== cb.id);
      c.order.splice(to, 0, cb);
      keepTurn(c, cur, c.turn);
      return;
    }

    case 'combat/start': {
      const c = getCombat(s);
      if (c.round > 0) fail('O combate já começou.');
      if (!c.order.length) fail('Adicione alguém à fila primeiro.');
      const first = c.order.findIndex((x) => !combatantInfo(s, x)?.down);
      if (first < 0) fail('Todos os combatentes estão fora de combate.');
      c.round = 1;
      c.turn = first;
      c.startedAt = now;
      log(s, ctx, { kind: 'system', actorName: who, text: 'iniciou o combate. Rodada 1.' });
      startTurn(s, c, ctx);
      return;
    }

    case 'combat/next': {
      advance(s, ctx, 1);
      return;
    }

    case 'combat/prev': {
      advance(s, ctx, -1);
      return;
    }

    case 'combat/endTurn': {
      const c = getCombat(s);
      const cur = c.round ? c.order[c.turn] : undefined;
      // O id evita que um toque duplo pule o turno de outro.
      if (!cur || cur.id !== a.combatantId) fail('Não é a vez desse personagem.');
      if (actor.role === 'player') {
        const ch = cur!.ref.kind === 'character' ? s.characters[cur!.ref.id] : undefined;
        if (!ch || ch.ownerId !== actor.playerId) fail('Não é a vez do seu personagem.');
      }
      advance(s, ctx, 1);
      return;
    }

    case 'combat/setTurn': {
      const c = getCombat(s);
      if (!c.round) fail('Inicie o combate primeiro.');
      const idx = c.order.findIndex((x) => x.id === a.combatantId);
      if (idx < 0) fail('Combatente não encontrado na fila.');
      c.turn = idx;
      startTurn(s, c, ctx);
      return;
    }

    case 'combat/hidden': {
      const cb = getCombatant(getCombat(s), a.combatantId);
      cb.hidden = !!a.hidden;
      return;
    }

    case 'combat/conditionAdd': {
      const c = getCombat(s);
      const name = str(a.name, 40, 'Condição', true);
      const rounds = a.rounds === null || a.rounds === undefined ? null : int(a.rounds, 1, 99, 'Duração');
      const ids = Array.isArray(a.combatantIds) ? a.combatantIds : [];
      if (!ids.length) fail('Escolha quem recebe a condição.');
      // Termina na vez de quem está agindo agora, N rodadas adiante.
      const source = c.round > 0 ? c.order[c.turn] : undefined;
      const timing = {
        rounds,
        sourceId: source?.id ?? null,
        endsAtRound: rounds === null ? null : source ? c.round + rounds : rounds + 1,
      };
      for (const cb of ids.map((id) => getCombatant(c, id))) {
        // A mesma condição de novo renova a duração em vez de duplicar.
        const same = cb.conditions.find((x) => x.name.toLowerCase() === name.toLowerCase());
        if (same) { Object.assign(same, timing); continue; }
        if (cb.conditions.length >= MAX_CONDITIONS) fail(`${combatantName(s, cb)} já tem condições demais.`);
        cb.conditions.push({ id: ctx.newId(), name, ...timing });
      }
      return;
    }

    case 'combat/conditionRemove': {
      const cb = getCombatant(getCombat(s), a.combatantId);
      cb.conditions = cb.conditions.filter((x) => x.id !== a.conditionId);
      return;
    }

    case 'combat/groupDamage': {
      const c = getCombat(s);
      const op = a.op in GROUP_OPS ? a.op : fail('Operação inválida.');
      const amount = int(a.amount, 1, 9999, 'Quantidade');
      const ids = Array.isArray(a.combatantIds) ? [...new Set(a.combatantIds)] : [];
      if (!ids.length) fail('Escolha os alvos.');
      const parts: string[] = [];
      let allHidden = true;
      for (const cb of ids.map((id) => getCombatant(c, id))) {
        const info = combatantInfo(s, cb) ?? fail('Combatente sem ficha.');
        const pv = groupDamageResult(op, amount, info);
        if (!cb.hidden) allHidden = false;
        if (pv === info.pv) continue;
        if (info.character) {
          info.character.current.pv = pv;
          info.character.updatedAt = now;
        } else {
          info.threat!.current.pv = pv;
        }
        const rd = rdFor(op, info);
        parts.push(`${info.name} ${info.pv} → ${pv}${rd ? ` (RD ${rd})` : ''}`);
      }
      if (!parts.length) return;
      const reason = a.reason ? str(a.reason, 120, 'Motivo') : '';
      log(s, ctx, {
        kind: 'resource', actorName: who,
        text: `${GROUP_OPS[op].label} ${amount}${reason ? ` (${reason})` : ''}: ${parts.join('; ')}.`,
        hidden: allHidden,
      });
      return;
    }

    case 'rest': {
      if (!Array.isArray(a.characterIds) || !a.characterIds.length) fail('Escolha quem descansa.');
      const shown: string[] = [];
      const hiddenNames: string[] = [];
      for (const id of new Set(a.characterIds)) {
        const c = getChar(s, id);
        if (c.status !== 'approved') continue;
        if (c.current.pv <= deriveStats(c).deathAt) continue;
        fillResources(c);
        c.updatedAt = now;
        (c.kind === 'npc' && !c.visible ? hiddenNames : shown).push(c.name);
      }
      if (!shown.length && !hiddenNames.length) fail('Nenhuma ficha pode descansar.');
      const text = (names: string[]) =>
        `Descanso: ${joinNames(names)} ${names.length > 1 ? 'recuperaram' : 'recuperou'} PV, PE e Clareza.`;
      if (shown.length) log(s, ctx, { kind: 'resource', actorName: who, text: text(shown) });
      if (hiddenNames.length) log(s, ctx, { kind: 'resource', actorName: who, text: text(hiddenNames), hidden: true });
      return;
    }

    case 'case/upsert': {
      const title = str(a.title, LIMITS.caseTitle, 'Título do caso', true);
      const description = str(a.description ?? '', LIMITS.caseText, 'Descrição do caso');
      if (a.caseId) {
        const k = getCase(s, a.caseId);
        Object.assign(k, { title, description, updatedAt: now });
        return k.id;
      }
      if (Object.keys(s.cases).length >= MAX_CASES) fail('Limite de casos atingido.');
      const k: InvestigationCase = {
        id: ctx.newId(), title, description, visible: false, archived: false, cards: {}, links: [], published: null, createdAt: now, updatedAt: now,
      };
      s.cases[k.id] = k;
      return k.id;
    }

    case 'case/delete': {
      const k = getCase(s, a.caseId);
      delete s.cases[k.id];
      return;
    }

    case 'case/publish': {
      const k = getCase(s, a.caseId);
      if (k.archived) fail('Reabra o caso antes de publicar.');
      const first = !k.visible;
      const changes = caseChanges(k);
      if (!first && !changes.total) fail('Nada novo para publicar.');
      k.published = snapshotOf(k, now);
      k.visible = true;
      log(s, ctx, { kind: 'system', actorName: who, text: publishText(k, first, changes.added) });
      return;
    }

    case 'case/unpublish': {
      const k = getCase(s, a.caseId);
      if (!k.visible) return;
      k.visible = false;
      return;
    }

    case 'case/archive': {
      const k = getCase(s, a.caseId);
      k.archived = !!a.archived;
      k.updatedAt = now;
      return;
    }

    case 'clue/upsert': {
      const k = getCase(s, a.caseId);
      const kind: ClueKind = typeof a.kind === 'string' && a.kind in CLUE_KINDS ? a.kind : fail('Tipo de cartão inválido.');
      const title = str(a.title, LIMITS.clueTitle, 'Título', true);
      const text = str(a.text ?? '', LIMITS.clueText, 'Texto');
      if (a.cardId) {
        const card = getClue(k, a.cardId);
        Object.assign(card, { kind, title, text, updatedAt: now });
        if (a.hidden != null) card.hidden = !!a.hidden;
        if (a.x != null) card.x = boardPos(a.x, BOARD_SIZE.w - CLUE_W, 'Posição');
        if (a.y != null) card.y = boardPos(a.y, BOARD_SIZE.h - CLUE_H, 'Posição');
        k.updatedAt = now;
        return card.id;
      }
      const n = Object.keys(k.cards).length;
      if (n >= MAX_CLUES) fail('Limite de cartões neste caso.');
      // Sem posição: perto do centro, em escada para não empilhar.
      const step = (n % 6) * 40;
      const card: ClueCard = {
        id: ctx.newId(), kind, title, text, hidden: !!a.hidden,
        x: boardPos(a.x ?? BOARD_SIZE.w / 2 - CLUE_W / 2 + step, BOARD_SIZE.w - CLUE_W, 'Posição'),
        y: boardPos(a.y ?? BOARD_SIZE.h / 2 - CLUE_H / 2 + step, BOARD_SIZE.h - CLUE_H, 'Posição'),
        createdAt: now, updatedAt: now,
      };
      k.cards[card.id] = card;
      k.updatedAt = now;
      return card.id;
    }

    case 'clue/move': {
      const k = getCase(s, a.caseId);
      if (!Array.isArray(a.moves) || !a.moves.length) fail('Nada para mover.');
      if (a.moves.length > MAX_CLUES) fail('Cartões demais de uma vez.');
      for (const m of a.moves) {
        const card = getClue(k, m?.cardId);
        card.x = boardPos(m.x, BOARD_SIZE.w - CLUE_W, 'Posição');
        card.y = boardPos(m.y, BOARD_SIZE.h - CLUE_H, 'Posição');
      }
      return;
    }

    case 'clue/hidden': {
      const k = getCase(s, a.caseId);
      for (const id of clueIds(k, a.cardIds)) {
        k.cards[id].hidden = !!a.hidden;
        k.cards[id].updatedAt = now;
      }
      k.updatedAt = now;
      return;
    }

    case 'clue/delete': {
      const k = getCase(s, a.caseId);
      const ids = new Set(clueIds(k, a.cardIds));
      for (const id of ids) delete k.cards[id];
      k.links = k.links.filter((l) => !ids.has(l.from) && !ids.has(l.to));
      k.updatedAt = now;
      return;
    }

    case 'clue/restore': {
      const k = getCase(s, a.caseId);
      const cards = Array.isArray(a.cards) ? a.cards.map((c) => cleanClue(c, now)) : [];
      const links = Array.isArray(a.links) ? a.links : [];
      if (!cards.length && !links.length) fail('Nada para restaurar.');
      if (cards.some((c) => k.cards[c.id])) fail('Esse cartão já está no mural.');
      if (Object.keys(k.cards).length + cards.length > MAX_CLUES) fail('Limite de cartões neste caso.');
      for (const c of cards) k.cards[c.id] = c;
      for (const l of links) {
        const ok = l && typeof l.id === 'string' && /^[\w-]{1,40}$/.test(l.id) && k.cards[l.from] && k.cards[l.to] && l.from !== l.to;
        if (!ok || linked(k, l.from, l.to) || k.links.some((x) => x.id === l.id)) continue;
        if (k.links.length >= MAX_LINKS) break;
        k.links.push({ id: l.id, from: l.from, to: l.to });
      }
      k.updatedAt = now;
      return;
    }

    case 'clue/link': {
      const k = getCase(s, a.caseId);
      const from = getClue(k, a.from);
      const to = getClue(k, a.to);
      if (from.id === to.id) fail('Escolha dois cartões diferentes.');
      if (linked(k, from.id, to.id)) fail('Esses cartões já estão ligados.');
      if (k.links.length >= MAX_LINKS) fail('Limite de ligações neste caso.');
      const id = ctx.newId();
      k.links.push({ id, from: from.id, to: to.id });
      k.updatedAt = now;
      return id;
    }

    case 'clue/unlink': {
      const k = getCase(s, a.caseId);
      const before = k.links.length;
      k.links = k.links.filter((l) => l.id !== a.linkId);
      if (k.links.length === before) fail('Ligação não encontrada.');
      k.updatedAt = now;
      return;
    }

    case 'campaign/update': {
      const d = record(a.data);
      const c = s.campaign;
      if (d.title !== undefined) c.title = str(d.title, LIMITS.campaignTitle, 'Nome da campanha');
      if (d.premise !== undefined) c.premise = str(d.premise, LIMITS.campaignText, 'Premissa');
      if (d.notes !== undefined) c.notes = str(d.notes, LIMITS.campaignText, 'Anotações');
      if (d.threads !== undefined) c.threads = cleanChecks(d.threads, 'Fios soltos', ctx);
      return;
    }

    case 'campaign/arcUpsert': {
      const title = str(a.title, LIMITS.campaignTitle, 'Nome do arco', true);
      const summary = str(a.summary ?? '', LIMITS.campaignText, 'Resumo do arco');
      const status: ArcStatus = typeof a.status === 'string' && a.status in ARC_STATUS ? a.status : 'planejado';
      if (a.arcId) {
        Object.assign(getArc(s, a.arcId), { title, summary, status });
        return a.arcId;
      }
      if (s.campaign.arcs.length >= MAX_ARCS) fail('Limite de arcos atingido.');
      const arc: CampaignArc = { id: ctx.newId(), title, summary, status };
      s.campaign.arcs.push(arc);
      return arc.id;
    }

    case 'campaign/arcDelete': {
      const arc = getArc(s, a.arcId);
      s.campaign.arcs = s.campaign.arcs.filter((x) => x.id !== arc.id);
      for (const x of Object.values(s.campaign.sessions)) if (x.arcId === arc.id) x.arcId = null;
      return;
    }

    case 'campaign/arcMove': {
      const arc = getArc(s, a.arcId);
      const arcs = s.campaign.arcs.filter((x) => x.id !== arc.id);
      arcs.splice(int(a.to, 0, arcs.length, 'Posição'), 0, arc);
      s.campaign.arcs = arcs;
      return;
    }

    case 'campaign/sessionUpsert': {
      const data = cleanSession(s, a.data, ctx);
      const all = Object.values(s.campaign.sessions);
      if (a.sessionId) {
        const x = getSession(s, a.sessionId);
        Object.assign(x, data, { number: data.number || x.number, updatedAt: now });
        return x.id;
      }
      if (all.length >= MAX_SESSIONS) fail('Limite de sessões atingido.');
      const x: CampaignSession = {
        ...data,
        number: data.number || all.reduce((m, y) => Math.max(m, y.number), 0) + 1,
        id: ctx.newId(), createdAt: now, updatedAt: now,
      };
      s.campaign.sessions[x.id] = x;
      return x.id;
    }

    case 'campaign/sessionDelete': {
      delete s.campaign.sessions[getSession(s, a.sessionId).id];
      return;
    }

    case 'table/rename': {
      s.name = str(a.name, LIMITS.tableName, 'Nome da mesa', true);
      return;
    }

    case 'table/startLevel': {
      s.startLevel = int(a.level, 1, MAX_LEVEL, 'Nível inicial');
      return;
    }

    case 'log/clear': {
      s.log = [];
      return;
    }

    default:
      fail('Ação desconhecida.');
  }
}

// ── Resumo legível (fila de pedidos) ─────────────────────────────────────────

export function describeAction(s: TableState, a: GameAction): string {
  const c = 'characterId' in a && a.characterId ? s.characters[a.characterId] : undefined;
  const n = c?.name ?? 'ficha';
  switch (a.type) {
    case 'resource/set': {
      const parts: string[] = [];
      if (c && c.current.pv !== a.pv) parts.push(`PV ${c.current.pv} → ${a.pv}`);
      if (c && c.current.pe !== a.pe) parts.push(`PE ${c.current.pe} → ${a.pe}`);
      if (c && a.clareza != null && c.current.clareza !== a.clareza) parts.push(`Clareza ${c.current.clareza} → ${a.clareza}`);
      return `${n}: ${parts.join(', ') || 'sem mudança'}${a.reason ? ` (${a.reason})` : ''}`;
    }
    case 'ability/use': {
      const ab = getAbility(a.abilityId);
      if (ab?.id === 'bencao') {
        const extras = bencaoExtrasFor(a.pe);
        const opt = extras ? `até ${extras} d4 extra${extras > 1 ? 's' : ''}, até ${bencaoCost(1 + extras)} PE` : `${BENCAO.baseCost} PE, sem d4 extras`;
        return `${n}: usar ${ab.name} (teste de FÉ(${BENCAO.cd}); ${opt})${a.note ? ` — ${a.note}` : ''}`;
      }
      const cost = [a.pe ? `${a.pe} PE` : '', a.pv ? `${a.pv} PV` : ''].filter(Boolean).join(' e ');
      return `${n}: usar ${ab?.name ?? a.abilityId}${cost ? ` (−${cost})` : ''}${a.note ? ` — ${a.note}` : ''}`;
    }
    case 'level/up': {
      const ab = a.abilityId ? getAbility(a.abilityId) : null;
      return `${n}: subir para nível ${(c?.levels.length ?? 0) + 1} — ${CLASSES[a.classId]?.name ?? a.classId}${ab ? `, ${ab.name}` : ''}`;
    }
    case 'item/add': {
      const lib = a.libraryId ? s.itemLibrary[a.libraryId] : undefined;
      return `${n}: adicionar ${itemLabel(lib ?? a.item, a.qty)}${lib ? ' (da biblioteca)' : a.toLibrary ? ' (novo, vai para a biblioteca)' : ''}`;
    }
    case 'gold/set': return `${n}: ouro ${c?.gold ?? '?'} → ${a.gold}${a.reason ? ` (${a.reason})` : ''}`;
    case 'item/update': {
      const it = c?.inventory.find((i) => i.id === a.itemId);
      return `${n}: editar ${it?.name ?? 'item'} → ${itemLabel(a.item, a.qty)}`;
    }
    case 'item/remove': {
      const it = c?.inventory.find((i) => i.id === a.itemId);
      return `${n}: remover ${it ? itemLabel(it, it.qty) : 'item'}`;
    }
    case 'item/equip': {
      const it = c?.inventory.find((i) => i.id === a.itemId);
      return `${n}: ${a.equipped ? 'equipar' : 'desequipar'} ${it?.name ?? 'item'}`;
    }
    case 'item/durability': {
      const it = c?.inventory.find((i) => i.id === a.itemId);
      return `${n}: ${it?.name ?? 'item'} PV ${it?.pv ?? '?'} → ${a.pv}${a.reason ? ` (${a.reason})` : ''}`;
    }
    case 'item/use': {
      const it = c?.inventory.find((i) => i.id === a.itemId);
      return `${n}: ${a.amount > 0 ? 'gastar' : 'repor'} ${Math.abs(a.amount)} de ${it?.name ?? 'item'}${it ? ` (${it.qty} → ${it.qty - a.amount})` : ''}${a.reason ? ` (${a.reason})` : ''}`;
    }
    case 'notes/update': return `${n}: editar anotações`;
    case 'character/avatar': return `${n}: mudar aparência`;
    case 'character/rename': return `${n}: mudar o nome para ${a.name}`;
    case 'map/move': return describeMapMove(s, a);
    case 'map/stairs': return describeStairs(s, a);
    default: return a.type;
  }
}

// ── Portão do jogador (livre / pedir / bloqueado) ───────────────────────────

interface PlayerGate {
  kind: RequestKind;
  perm: ActionPermission;
  /** Mensagem quando bloqueado. */
  blocked: string;
}

/** Como a ação do jogador passa: pelas permissões do painel. null = não depende de permissão. */
function playerGate(s: TableState, actor: Extract<Actor, { role: 'player' }>, a: GameAction): PlayerGate | null {
  if (a.type === 'map/move') {
    // No mapa, quem decide é o modo de locomoção (e a fila do combate), não o painel.
    const m = getMap(s, a.mapId);
    const g = moveGate(s, m, a.characterId!);
    let perm: ActionPermission = g.gate;
    // Na própria vez, passar do deslocamento vira pedido.
    if (perm === 'free' && g.extra) {
      const plan = planPlayerMove(s, m, a.characterId!, a.x, a.y, a.path);
      if (!('error' in plan) && plan.over) perm = 'request';
    }
    return { kind: 'map_move', perm, blocked: g.reason ?? 'Você não pode se mover agora.' };
  }
  if (a.type === 'map/stairs') {
    const m = getMap(s, a.mapId);
    const g = moveGate(s, m, a.characterId);
    let perm: ActionPermission = g.gate;
    // Na própria vez, a escada pede um deslocamento inteiro: quem já andou pede ao mestre.
    if (perm === 'free' && g.extra) {
      const plan = planStairs(s, m, a.characterId, a.toMapId);
      if (!('error' in plan) && plan.over) perm = 'request';
    }
    return { kind: 'map_move', perm, blocked: g.reason ?? 'Você não pode se mover agora.' };
  }
  const key = permissionFor(a);
  if (!key) return null;
  return {
    kind: key,
    perm: effectivePermissions(s.permissions, actor.playerId)[key],
    blocked: `O mestre bloqueou: ${PERMISSION_LABELS[key].label}.`,
  };
}

/** Põe a ação na fila do mestre. Antes, ensaia num clone para não enfileirar pedido que daria erro. */
function enqueueRequest(s: TableState, actor: Extract<Actor, { role: 'player' }>, action: GameAction, kind: RequestKind, ctx: EngineCtx) {
  apply(structuredClone(s), actor, action, ctx);
  // Um movimento pedido de novo substitui o anterior da mesma ficha (o jogador mudou de ideia).
  if (action.type === 'map/move' || action.type === 'map/stairs') {
    s.requests = s.requests.filter((r) => !(r.status === 'pending' && r.playerId === actor.playerId
      && (r.action.type === 'map/move' || r.action.type === 'map/stairs') && r.characterId === action.characterId));
  }
  const pending = s.requests.filter((r) => r.playerId === actor.playerId && r.status === 'pending');
  if (pending.length >= MAX_PENDING_PER_PLAYER) fail('Muitos pedidos pendentes. Aguarde o mestre.');
  const req: PendingRequest = {
    id: ctx.newId(),
    playerId: actor.playerId,
    characterId: (action as { characterId: string }).characterId,
    permission: kind,
    action: structuredClone(action),
    summary: describeAction(s, action),
    status: 'pending',
    createdAt: ctx.now(),
  };
  s.requests.push(req);
  // Mantém todos os pendentes e só os resolvidos mais recentes.
  const resolved = s.requests.filter((r) => r.status !== 'pending');
  if (resolved.length > MAX_REQUESTS_KEPT) {
    const drop = new Set(resolved.slice(0, resolved.length - MAX_REQUESTS_KEPT).map((r) => r.id));
    s.requests = s.requests.filter((r) => !drop.has(r.id));
  }
}

// ── Entrada principal ────────────────────────────────────────────────────────

export function dispatch(state: TableState, actor: Actor, action: GameAction, ctx: EngineCtx = defaultCtx): DispatchResult {
  if (!action || typeof action !== 'object' || typeof (action as GameAction).type !== 'string') {
    return { ok: false, state, error: 'Ação inválida.' };
  }
  const draft: TableState = structuredClone(state);
  try {
    authorize(draft, actor, action);

    if (actor.role === 'player') {
      const gate = playerGate(draft, actor, action);
      if (gate?.perm === 'blocked') fail(gate.blocked);
      if (gate?.perm === 'request') {
        enqueueRequest(draft, actor, action, gate.kind, ctx);
        draft.updatedAt = ctx.now();
        return { ok: true, state: draft, requested: true, message: 'Pedido enviado ao mestre.' };
      }
    }

    const id = apply(draft, actor, action, ctx);
    draft.updatedAt = ctx.now();
    return { ok: true, state: draft, ...(id ? { id } : {}) };
  } catch (e) {
    if (e instanceof Fail) return { ok: false, state, error: e.message };
    console.error(e);
    return { ok: false, state, error: 'Erro interno ao aplicar a ação.' };
  }
}
