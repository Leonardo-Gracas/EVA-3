// Versões do EVA 3 e as notas de cada uma, da mais nova para a mais antiga.
// Formato MAIOR.MENOR.AJUSTE: o último número sobe com ajustes (correções, retoques, conteúdo novo nas regras e
// mudanças em classes e habilidades); o do meio sobe só com funcionalidades novas ou alteradas de forma
// significativa, e zera o último.
// A primeira entrada é a versão atual; o package.json acompanha (há teste conferindo).
// As notas são para quem joga: só o que muda no uso, sem detalhes técnicos.

export interface Release {
  version: string;
  /** Data no formato AAAA-MM-DD. */
  date: string;
  /** Resumo de uma linha da atualização. */
  title: string;
  notes: string[];
}

export const RELEASES: Release[] = [
  {
    version: '3.3.7',
    date: '2026-12-27',
    title: 'Vídeo de como jogar na tela inicial',
    notes: [
      'A tela inicial tem um link para o novo vídeo que ensina a jogar: testes, classes, combate, investigação e níveis, em 8 minutos. O vídeo sobre o site continua ao lado.',
    ],
  },
  {
    version: '3.3.6',
    date: '2026-12-27',
    title: 'Regras de turno, ataque e alcance',
    notes: [
      'Nova seção Turno e ataque nas regras: quem age primeiro, o que cabe no turno, quando atacar com FOR ou DES e quanto vale cada alcance em metros.',
      '20 no dado agora é sempre sucesso e dobra os dados de dano; 1 no dado é sempre falha. O registro de rolagens segue essa regra, e a Benção também.',
      'Testes e dados ganhou uma tabela de dificuldade, de 10 a 30, e a explicação de vantagem e desvantagem.',
      'Condições tem nove novas, como Amedrontado, Atordoado, Cego, Envenenado e Sangrando.',
      'As regras explicam que o mestre decide quando subir de nível (não existe XP), o que cada um tem no começo e o que acontece com quem cai a 0 PV.',
    ],
  },
  {
    version: '3.3.5',
    date: '2026-12-24',
    title: 'Vídeo explicativo na tela inicial',
    notes: [
      'A tela inicial tem um link para o vídeo que mostra o que cada parte do site faz. Ele abre no YouTube, em outra aba.',
    ],
  },
  {
    version: '3.3.4',
    date: '2026-12-12',
    title: 'Manobras de combate explicadas',
    notes: [
      'A seção Manobras de combate das regras foi reescrita: explica como o teste oposto funciona, o que acontece na falha e traz um resumo de quando usar cada manobra.',
      'Cada manobra ganhou uma explicação própria, com os efeitos da condição que ela causa, e o Empurrar ganhou uma tabela de distância.',
    ],
  },
  {
    version: '3.3.3',
    date: '2026-12-09',
    title: 'Premonição do Vidente revista',
    notes: [
      'Premonição agora custa 15 PE e só pode ser usada uma vez por descanso longo.',
      'Se você já agiu na rodada, a Premonição só permite uma comunicação rápida. Se ainda não agiu, pode adiantar seu turno e agir na hora, mas não joga mais naquela rodada.',
    ],
  },
  {
    version: '3.3.2',
    date: '2026-12-04',
    title: 'Bravura com limite por rodada',
    notes: [
      'Bravura converte no máximo um número de PE igual ao seu nível de Combatente por rodada.',
      'A tela de uso da Bravura mostra o limite e não deixa converter mais que ele de uma vez.',
    ],
  },
  {
    version: '3.3.1',
    date: '2026-12-04',
    title: 'Projeção com duas classes: atributos de −1 a +4',
    notes: [
      'No gráfico de duas classes, os atributos agora vão de −1 a +4: o ponto anda pela faixa de uma ponta à outra.',
      'A tabela das classes base acompanha o valor escolhido no gráfico.',
    ],
  },
  {
    version: '3.3.0',
    date: '2026-12-04',
    title: 'Gráficos de PV e PE nas regras',
    notes: [
      'Nas Regras, em Classes e níveis, a projeção de PV e PE das classes base virou gráfico: uma linha por classe, do nível 1 ao 9, com os atributos à sua escolha de −1 a +4.',
      'A projeção com duas classes também ganhou gráfico: cada caso mostra uma faixa do pior ao melhor atributo e um ponto no cenário do meio.',
      'Passe o mouse ou o dedo nos gráficos para ver os números. As tabelas continuam disponíveis em "Ver tabela".',
    ],
  },
  {
    version: '3.2.3',
    date: '2026-12-04',
    title: 'Projeção de PV e PE com duas classes',
    notes: [
      'Nas Regras, em Classes e níveis, uma nova tabela mostra o PV e o PE no nível 9 de cada combinação de duas classes (6 níveis numa e 3 na outra), escolhendo qual delas é a classe do nível 1.',
      'Nas projeções, o cenário do meio agora pode ser ajustado entre +0 e +3.',
    ],
  },
  {
    version: '3.2.2',
    date: '2026-12-04',
    title: 'Projeção de PV e PE nas regras',
    notes: [
      'Nas Regras, em Classes e níveis, uma tabela mostra o PV e o PE máximos de cada classe base nos níveis 1, 3, 6 e 9, com atributos no máximo (+4), zerados e no mínimo (−1).',
    ],
  },
  {
    version: '3.2.1',
    date: '2026-12-04',
    title: 'Combatente: Revolta no lugar da Postura Defensiva',
    notes: [
      'Nova habilidade do Combatente, Revolta: o primeiro dano que sofrer na rodada recupera 1 PE, e seu primeiro ataque até a próxima rodada causa +2 de dano. Ela substitui a Postura Defensiva, inclusive em quem já a tinha.',
      'Bravura agora pode ser usada como ação livre.',
      'Fúria passa a custar 3 PE e, durante ela, os resultados 1 e 2 nos dados são rolados de novo (depois de 3 vezes no mesmo dado, vale no mínimo 3).',
    ],
  },
  {
    version: '3.2.0',
    date: '2026-11-27',
    title: 'Mudar o nome do personagem',
    notes: [
      'O jogador pode mudar o nome do próprio personagem pelo lápis ao lado do nome, na ficha.',
      'O mestre também pode mudar o nome dos personagens dos jogadores e dos NPCs.',
      'A troca de nome de um personagem aparece no registro da mesa.',
    ],
  },
  {
    version: '3.1.1',
    date: '2026-11-27',
    title: 'Versão de lançamento',
    notes: [
      'Mesas online: o mestre cria a sala e os jogadores entram pelo código, link ou QR, do computador ou do celular.',
      'Fichas com atributos, classes, títulos, classes especialistas e habilidades, montadas no assistente e aprovadas pelo mestre.',
      'Permissões por ação (livre, solicitar ou bloqueada), com pedidos que o mestre aprova na aba Admin.',
      'Itens com durabilidade e equipamento, NPCs, ameaças, mapas com combate por turnos, investigação com mural de pistas e relações.',
      'Trilha sonora do YouTube na tela do mestre, backup da mesa em arquivo e o manual de regras na aba Regras.',
    ],
  },
];

export const VERSION = RELEASES[0].version;

/** Data da versão em português (ex.: 27/11/2026). */
export const releaseDate = (r: Release) => r.date.split('-').reverse().join('/');
