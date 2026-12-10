# EVA 3 — instruções para o Claude

## Exploração de código: use o codebase-memory-MCP

Sempre use as ferramentas do **codebase-memory-mcp** primeiro para explorar o código
(projeto `C-Users-leona-OneDrive-Documentos-Visual-Studio-Code-eva3`):

- `search_graph` para achar funções, componentes, tipos e variáveis;
- `get_code_snippet` para ler o código de um símbolo;
- `trace_path` para cadeias de chamada;
- `search_code` para busca textual enriquecida pelo grafo;
- `get_architecture` para a visão geral.

Se o projeto não estiver indexado (ou o índice estiver desatualizado após mudanças grandes),
rode `index_repository` antes. Grep/Glob/Read ficam para textos, configs e arquivos não-código,
e sempre leia o arquivo antes de editá-lo.

## Versão e notas de atualização: em todo commit

O app mostra a versão no canto inferior esquerdo e as notas na aba **Novidades**. A fonte é
`src/release/releases.ts` (lista `RELEASES`, da mais nova para a mais antiga; a primeira é a versão atual).
Formato `MAIOR.MENOR.AJUSTE`:

- **último número** (3.1.1 → 3.1.2): ajustes — correções, retoques de texto ou visual, conteúdo novo nas regras
  (tabelas, textos) e **qualquer ajuste em classes e habilidades** (custo, efeito, limite, habilidade nova ou trocada);
- **número do meio** (3.1.x → 3.2.0): só com funcionalidades do app adicionadas ou alteradas de forma significativa
  (uma tela, ferramenta ou fluxo novo); zera o último.

Em **todo commit**, antes de commitar:

1. Suba a versão conforme o tamanho da mudança e adicione uma entrada nova no topo de `RELEASES`
   (versão, data de hoje, título de uma linha e as notas).
2. As notas são para quem joga: só o que é importante para o usuário, em linguagem simples. Nada de detalhes
   técnicos, nomes de arquivo, refatorações ou mudanças invisíveis (se não há nada visível, uma nota curta como
   "Correções e melhorias de desempenho" basta).
3. Atualize o `version` do `package.json` (e as duas ocorrências no topo do `package-lock.json`) para a mesma versão;
   há teste conferindo.

Mudanças só nas instruções do Claude (este `CLAUDE.md`) não sobem a versão nem entram nas notas.

## Publicar: sempre subir ao terminar

Ao terminar qualquer alteração (com `npx tsc --noEmit -p .` e `npm test` passando), suba sem perguntar:

1. Atualize a versão e as notas (seção acima).
2. Commit no `main` só com os arquivos da tarefa, mensagem em português começando pela versão (ex.: `3.1.2: ...`).
3. `git push origin main`. O Netlify publica o site sozinho a cada push no `main`.
4. Se a pasta `server/` mudou, publique também o servidor de salas: `npx wrangler deploy` dentro de `server/`
   (o `publicar.ps1` faz o mesmo, mas espera Enter no fim).

Se a verificação falhar, não suba: corrija ou avise.

O Git em `C:\Program Files\Git` está sem o suporte a HTTPS (o push falha com `git: 'remote-https' is not a git command`).
Use o Git do GitHub Desktop, no PowerShell:

```powershell
$gd = (Get-ChildItem "$env:LOCALAPPDATA\GitHubDesktop\app-*" -Directory | Sort-Object Name | Select-Object -Last 1).FullName + '\resources\app\git'
$env:PATH = "$gd\cmd;$gd\mingw64\bin;$gd\usr\bin;$env:PATH"
git push origin main
```

## Projeto

- React + TypeScript + Vite. Verificação: `npx tsc --noEmit -p .` e `npm test`.
- Interface e textos em português do Brasil.
- Ações do jogo passam por `useAct().act(...)` (`src/components/act.tsx`); botões ligados a permissões usam `ActButton`.
- Alterações de PV, PE e durabilidade de itens usam o modal compartilhado `src/components/common/ResourceAdjust.tsx`.
