import { describe, expect, it } from 'vitest';
import { emptyAttributes, pointsLeft, isValidAttributeSet } from './attributes';
import { deriveStats, deathThreshold, titleOf } from './derive';
import {
  abilityOptions, validateDraft, validateLevelPick, classesAvailable, sanitizeLevels, resizeLevels, checkOptions, pruneChecks, levelsFromChecks,
} from './validate';
import { abilitiesOf, bencaoCost, bencaoDice, bencaoExtrasFor } from './abilities';
import { parseExpr, rollExpr, rollPassed } from './dice';
import type { LevelPick } from '../model/types';

const noLoss = { pv: 0, pe: 0 };

describe('atributos', () => {
  it('custo segue a tabela', () => {
    const a = { ...emptyAttributes(), FOR: 4, CON: 3 }; // 7 + 4 = 11
    expect(pointsLeft(a)).toBe(-1);
    expect(isValidAttributeSet(a)).toBe(false);
    const b = { ...a, PRE: -1 }; // devolve 1
    expect(pointsLeft(b)).toBe(0);
    expect(isValidAttributeSet(b)).toBe(true);
  });
  it('rejeita fora da faixa', () => {
    expect(isValidAttributeSet({ ...emptyAttributes(), FOR: 5 })).toBe(false);
    expect(isValidAttributeSet({ ...emptyAttributes(), FOR: -2 })).toBe(false);
  });
});

describe('resultado do teste', () => {
  const test = (d20: number, mod: number, target?: number) => ({ ...rollExpr('d20', mod, () => d20)!, target });
  it('precisa superar o alvo: empate é falha', () => {
    expect(rollPassed(test(10, 2, 12))).toBe(false);
    expect(rollPassed(test(11, 2, 12))).toBe(true);
    expect(rollPassed(test(11, 2))).toBe(null);
  });
  it('20 no d20 sempre passa e 1 sempre falha', () => {
    expect(rollPassed(test(20, 0, 30))).toBe(true);
    expect(rollPassed(test(1, 10, 5))).toBe(false);
  });
  it('fora do d20 vale só o total', () => {
    expect(rollPassed({ ...rollExpr('2d20', 0, () => 20)!, target: 40 })).toBe(false);
  });
});

describe('Benção', () => {
  it('1d4 ao superar 10 e mais 1d4 a cada 5 pontos, limitado pelo teto de PE', () => {
    expect(bencaoDice(10, 99)).toEqual({ dice: 0, earned: 0 });
    expect(bencaoDice(11, 99)).toEqual({ dice: 1, earned: 1 });
    expect(bencaoDice(14, 99)).toEqual({ dice: 1, earned: 1 });
    expect(bencaoDice(15, 99)).toEqual({ dice: 2, earned: 2 });
    expect(bencaoDice(20, 99)).toEqual({ dice: 3, earned: 3 });
    expect(bencaoDice(20, 6)).toEqual({ dice: 2, earned: 3 });
    expect(bencaoDice(20, 3)).toEqual({ dice: 1, earned: 3 });
    // Falhar custa o mesmo que 1d4.
    expect([0, 1, 2, 3].map(bencaoCost)).toEqual([3, 3, 5, 7]);
    expect([2, 3, 4, 5, 7].map(bencaoExtrasFor)).toEqual([0, 0, 0, 1, 2]);
  });
});

describe('PV/PE pelas faixas do livro', () => {
  const lv = (n: number, c: LevelPick['classId']): LevelPick[] => Array.from({ length: n }, () => ({ classId: c, abilityId: null }));
  it('Acólito', () => {
    const at = (CON: number, FE: number) => ({ ...emptyAttributes(), CON, FE });
    expect(deriveStats({ attributes: at(0, 0), levels: lv(1, 'acolito'), permanentLoss: noLoss }).pvMax).toBe(10);
    expect(deriveStats({ attributes: at(4, 0), levels: lv(1, 'acolito'), permanentLoss: noLoss }).pvMax).toBe(14);
    const l6min = deriveStats({ attributes: at(0, 0), levels: lv(6, 'acolito'), permanentLoss: noLoss });
    const l6max = deriveStats({ attributes: at(4, 4), levels: lv(6, 'acolito'), permanentLoss: noLoss });
    expect([l6min.pvMax, l6max.pvMax]).toEqual([25, 49]);
    expect([l6min.peMax, l6max.peMax]).toEqual([12, 32]);
    const l9max = deriveStats({ attributes: at(4, 4), levels: lv(9, 'acolito'), permanentLoss: noLoss });
    expect([l9max.pvMax, l9max.peMax]).toEqual([70, 50]);
  });
  it('Combatente', () => {
    const d = deriveStats({ attributes: { ...emptyAttributes(), CON: 4 }, levels: lv(9, 'combatente'), permanentLoss: noLoss });
    expect(d.pvMax).toBe(80);
    expect(d.peMax).toBe(19);
  });
  it('Vidente e Ocultista', () => {
    expect(deriveStats({ attributes: emptyAttributes(), levels: lv(9, 'vidente'), permanentLoss: noLoss }).pvMax).toBe(22);
    expect(deriveStats({ attributes: { ...emptyAttributes(), CON: 4 }, levels: lv(9, 'ocultista'), permanentLoss: noLoss }).pvMax).toBe(60);
  });
  it('bônus de teste em nível par, DEF e VON', () => {
    const d = deriveStats({ attributes: { ...emptyAttributes(), DES: 2, FE: 3 }, levels: lv(5, 'combatente'), permanentLoss: noLoss });
    expect(d.testBonus).toBe(2);
    expect(d.def).toBe(12);
    expect(d.von).toBe(13);
  });
});

describe('habilidades passivas', () => {
  it('somam na ficha', () => {
    const attrs = { ...emptyAttributes(), FE: 2, PRE: 3, CON: 1 };
    const levels: LevelPick[] = [
      { classId: 'acolito', abilityId: 'fortificado' },
      { classId: 'vidente', abilityId: 'sexto-sentido' },
      { classId: 'acolito', abilityId: 'clareza' },
    ];
    const d = deriveStats({ attributes: attrs, levels, permanentLoss: noLoss });
    // PV: 10+1 (ac 1) + 2+1 (vid) + 3+1 (ac) + 2+FÉ(4) = 11+3+4+4 = 22
    expect(d.pvMax).toBe(22);
    // PE: 2 + (2+PRE=5) + (2+FÉ=4) + clareza(2+FÉ=4) = 15
    expect(d.peMax).toBe(15);
    expect(d.def).toBe(13);
    expect(d.title).toBe('Peregrino');
  });
  it('Clareza: 6 + INT, e Lampejos soma PRE sem mexer no PE', () => {
    const attrs = { ...emptyAttributes(), INT: 2, PRE: 3 };
    const sem = deriveStats({ attributes: attrs, levels: [{ classId: 'vidente', abilityId: 'sexto-sentido' }], permanentLoss: noLoss });
    const com = deriveStats({ attributes: attrs, levels: [{ classId: 'vidente', abilityId: 'lampejos' }], permanentLoss: noLoss });
    expect(sem.clarezaMax).toBe(8);
    expect(com.clarezaMax).toBe(11);
    expect(com.peMax).toBe(sem.peMax);
    expect(com.breakdown.clareza).toEqual(['Base: 6 + INT = 8', 'Lampejos: PRE = 3']);
    const burro = deriveStats({ attributes: { ...emptyAttributes(), INT: -1 }, levels: [{ classId: 'combatente', abilityId: null }], permanentLoss: noLoss });
    expect(burro.clarezaMax).toBe(5);
  });
});

describe('morte e títulos', () => {
  it('limiar é o mais negativo', () => {
    expect(deathThreshold(12)).toBe(-10);
    expect(deathThreshold(40)).toBe(-20);
    expect(deathThreshold(41)).toBe(-20);
  });
  it('títulos', () => {
    expect(titleOf([{ classId: 'combatente', abilityId: null }])).toBe('Combatente');
    expect(titleOf([{ classId: 'combatente', abilityId: null }, { classId: 'combatente', abilityId: null }])).toBe('Combatente');
    expect(titleOf(Array.from({ length: 8 }, () => ({ classId: 'combatente' as const, abilityId: null })))).toBe('Combatente');
    expect(titleOf(Array.from({ length: 9 }, () => ({ classId: 'combatente' as const, abilityId: null })))).toBe('Veterano');
    expect(titleOf(Array.from({ length: 9 }, () => ({ classId: 'vidente' as const, abilityId: null })))).toBe('Oráculo');
    expect(titleOf([{ classId: 'ocultista', abilityId: null }, { classId: 'combatente', abilityId: null }])).toBe('Bruxo');
  });
});

describe('progressão', () => {
  it('máximo de 2 classes', () => {
    const levels: LevelPick[] = [{ classId: 'acolito', abilityId: 'fortificado' }, { classId: 'vidente', abilityId: 'lampejos' }];
    expect(classesAvailable(levels)).toEqual(['acolito', 'vidente']);
    expect(validateLevelPick(emptyAttributes(), levels, { classId: 'ocultista', abilityId: 'estudo' })).toMatch(/Máximo/);
  });
  it('requisito de nível de classe', () => {
    const levels: LevelPick[] = [{ classId: 'acolito', abilityId: 'fortificado' }];
    expect(validateLevelPick(emptyAttributes(), levels, { classId: 'acolito', abilityId: 'oracao' })).toMatch(/3º nível/);
    const l2: LevelPick[] = [...levels, { classId: 'acolito', abilityId: 'clareza' }];
    expect(validateLevelPick(emptyAttributes(), l2, { classId: 'acolito', abilityId: 'oracao' })).toBeNull();
  });
  it('Violência exige FOR 1+, Cronus exige Premonição', () => {
    expect(validateLevelPick(emptyAttributes(), [], { classId: 'combatente', abilityId: 'violencia' })).toMatch(/FOR 1\+/);
    const v5: LevelPick[] = Array.from({ length: 5 }, (_, i) => ({ classId: 'vidente' as const, abilityId: ['lampejos', 'sexto-sentido', 'personalidade', 'memorium-vitre', 'religare'][i] }));
    const opts = abilityOptions(emptyAttributes(), v5, 'vidente');
    expect(opts.find((o) => o.ability.id === 'cronus')?.eligible).toBe(false);
  });
  it('sem habilidade só quando não há opção', () => {
    expect(validateLevelPick(emptyAttributes(), [], { classId: 'acolito', abilityId: null })).toMatch(/Escolha/);
  });
  it('rascunho acima do nível 1 segue a progressão', () => {
    const base = { name: 'Mizael', concept: '', notes: '', attributes: { ...emptyAttributes(), FE: 3, PRE: 2, INT: 2, DES: 1, CON: 1 } };
    // Nível 3 não libera três habilidades de 3º nível: duas de base primeiro.
    expect(validateDraft({ ...base, levels: [{ classId: 'acolito', abilityId: 'oracao' }, { classId: 'acolito', abilityId: 'clareza' }, { classId: 'acolito', abilityId: 'devocao' }] })).toMatch(/Nível 1: .*3º nível/);
    expect(validateDraft({ ...base, levels: [{ classId: 'acolito', abilityId: 'devocao' }, { classId: 'acolito', abilityId: 'oracao' }, { classId: 'acolito', abilityId: 'clareza' }] })).toMatch(/Nível 2: .*3º nível/);
    const ok: LevelPick[] = [{ classId: 'acolito', abilityId: 'devocao' }, { classId: 'acolito', abilityId: 'clareza' }, { classId: 'acolito', abilityId: 'oracao' }];
    expect(validateDraft({ ...base, levels: ok })).toBeNull();
    expect(validateDraft({ ...base, levels: ok }, 3)).toBeNull();
    expect(validateDraft({ ...base, levels: ok }, 2)).toMatch(/nível 2/);
    expect(validateDraft({ ...base, levels: [...ok, { classId: 'acolito', abilityId: 'devocao' }] })).toMatch(/Nível 4: .*Já possui/);
  });
  it('ajuste de níveis desmarca o que deixou de valer', () => {
    const levels: LevelPick[] = [{ classId: 'acolito', abilityId: 'devocao' }, { classId: 'acolito', abilityId: 'clareza' }, { classId: 'acolito', abilityId: 'oracao' }];
    // Nível 2 vira Vidente: Oração fica com só 2 níveis de Acólito.
    const changed = sanitizeLevels(emptyAttributes(), [levels[0], { classId: 'vidente', abilityId: 'lampejos' }, levels[2]]);
    expect(changed[2]).toEqual({ classId: 'acolito', abilityId: null });
    // Terceira classe não cabe: volta para a classe do nível anterior.
    const third = sanitizeLevels(emptyAttributes(), [levels[0], { classId: 'vidente', abilityId: null }, { classId: 'ocultista', abilityId: null }]);
    expect(third[2].classId).toBe('vidente');
    expect(resizeLevels(emptyAttributes(), levels, 1)).toEqual([levels[0]]);
    expect(resizeLevels(emptyAttributes(), [levels[0]], 3)).toEqual([levels[0], { classId: 'acolito', abilityId: null }, { classId: 'acolito', abilityId: null }]);
  });
  it('marcando de uma vez: 3º nível pede 2 de nível menor, 6º pede 5', () => {
    const attrs = emptyAttributes();
    const opt = (ids: string[], id: string) => checkOptions(attrs, 'acolito', ids).find((o) => o.ability.id === id)!;
    expect(opt(['devocao'], 'oracao').eligible).toBe(false);
    expect(opt(['devocao', 'clareza'], 'oracao').eligible).toBe(true);
    // Outra habilidade de 3º nível não conta para liberar a de 3º.
    expect(opt(['devocao', 'clareza', 'oracao', 'bencao'], 'rogar').eligible).toBe(false);
    expect(opt(['devocao', 'clareza', 'oracao', 'bencao', 'repreensao'], 'rogar').eligible).toBe(true);
    // Desmarcar uma de base derruba as que dependiam dela.
    expect(pruneChecks(attrs, ['clareza', 'oracao', 'devocao', 'rogar'])).toEqual(['clareza', 'oracao', 'devocao']);
    expect(pruneChecks(attrs, ['clareza', 'oracao'])).toEqual(['clareza']);
    expect(pruneChecks(attrs, ['violencia', 'atencao'])).toEqual(['atencao']);
  });
  it('níveis montados das marcadas seguem a progressão', () => {
    const attrs = { ...emptyAttributes(), FE: 3, PRE: 2, INT: 2, DES: 1, CON: 1 };
    const base = { name: 'Mizael', concept: '', notes: '', attributes: attrs };
    const levels = levelsFromChecks(attrs, 'acolito', ['oracao', 'lampejos', 'clareza', 'devocao'], 4);
    expect(levels.map((l) => l.abilityId)).toEqual(['clareza', 'devocao', 'oracao', 'lampejos']);
    expect(validateDraft({ ...base, levels }, 4)).toBeNull();
    // Faltando marcar: o nível vazio fica na classe inicial e é inválido.
    const short = levelsFromChecks(attrs, 'acolito', ['devocao'], 2);
    expect(short).toEqual([{ classId: 'acolito', abilityId: 'devocao' }, { classId: 'acolito', abilityId: null }]);
    expect(validateDraft({ ...base, levels: short })).toMatch(/Nível 2: Escolha/);
    // Sem nenhuma da classe inicial, o 1º nível continua nela.
    expect(levelsFromChecks(attrs, 'acolito', ['lampejos'], 2)[0]).toEqual({ classId: 'acolito', abilityId: null });
    // Classe esgotada: os níveis que sobram vêm sem habilidade e valem.
    const all = levelsFromChecks(attrs, 'acolito', abilitiesOf('acolito').map((a) => a.id), 12);
    expect(all.slice(10)).toEqual([{ classId: 'acolito', abilityId: null }, { classId: 'acolito', abilityId: null }]);
    expect(validateDraft({ ...base, levels: all })).toBeNull();
  });
  it('rascunho válido', () => {
    expect(validateDraft({ name: 'Mizael', concept: '', notes: '', attributes: { ...emptyAttributes(), FE: 3, PRE: 2, INT: 2, DES: 1, CON: 1 }, levels: [{ classId: 'acolito', abilityId: 'devocao' }] })).toBeNull();
  });
});

describe('classes especialistas', () => {
  const attrs = { ...emptyAttributes(), FE: 3, PRE: 2, INT: 2, DES: 1, CON: 1 };
  const base = { name: 'Corvo', concept: '', notes: '', attributes: attrs };
  const ocultista = ['combusto', 'figre', 'cliostra', 'estudo', 'sobriedade', 'aplicacao'];
  const vidente = ['lampejos', 'sexto-sentido', 'personalidade'];
  const necromago = abilitiesOf('necromago').map((a) => a.id);

  it('a combinação define a especialista no nível 9, não a proporção', () => {
    for (const [o, v] of [[6, 3], [8, 1], [5, 4]]) {
      const levels: LevelPick[] = [
        ...Array.from({ length: o }, () => ({ classId: 'ocultista' as const, abilityId: null })),
        ...Array.from({ length: v }, () => ({ classId: 'vidente' as const, abilityId: null })),
      ];
      expect(classesAvailable(levels)).toEqual(['necromago']);
      expect(classesAvailable(levels.slice(0, 8))).not.toContain('necromago');
    }
    // Combinação sem especialista nas regras ainda: segue nas classes base.
    const acolito: LevelPick[] = Array.from({ length: 9 }, () => ({ classId: 'acolito', abilityId: null }));
    expect(classesAvailable(acolito)).toEqual(['acolito', 'ocultista', 'vidente', 'combatente']);
  });

  it('níveis 10 a 12 montados das marcadas, com PV e PE fixos', () => {
    const levels = levelsFromChecks(attrs, 'ocultista', [...ocultista, ...vidente, ...necromago], 12);
    expect(levels.slice(9).map((l) => l.classId)).toEqual(['necromago', 'necromago', 'necromago']);
    expect(validateDraft({ ...base, levels })).toBeNull();
    const d9 = deriveStats({ attributes: attrs, levels: levels.slice(0, 9), permanentLoss: noLoss });
    const d12 = deriveStats({ attributes: attrs, levels, permanentLoss: noLoss });
    expect(d12.pvMax - d9.pvMax).toBe(18);
    expect(d12.peMax - d9.peMax).toBe(18);
    expect(d12.title).toBe('Necromago');
    expect(d12.classLevels.necromago).toBe(3);
    // Nível 10 em classe base não vale mais; habilidade da especialista também não antes do 10.
    expect(validateLevelPick(attrs, levels.slice(0, 9), { classId: 'ocultista', abilityId: null })).toMatch(/especialista \(Necromago\)/);
    expect(validateLevelPick(attrs, levels.slice(0, 8), { classId: 'necromago', abilityId: 'refatorar' })).toMatch(/não é a classe especialista/);
    // Ajuste de níveis leva o nível 10 para a especialista.
    expect(sanitizeLevels(attrs, [...levels.slice(0, 9), { classId: 'vidente', abilityId: null }])[9].classId).toBe('necromago');
  });
});

describe('dados', () => {
  it('interpreta expressões', () => {
    expect(parseExpr('2d6+3')).toEqual({ terms: [{ sign: 1, count: 2, sides: 6 }], modifier: 3 });
    expect(parseExpr('d20')).not.toBeNull();
    expect(parseExpr('abc')).toBeNull();
    expect(parseExpr('100d6')).toBeNull();
  });
  it('rola com rng fixo', () => {
    const r = rollExpr('2d6+1', 2, () => 4)!;
    expect(r.total).toBe(11);
  });
});
