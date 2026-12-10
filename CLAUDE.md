# Founders OS (o app): guia para o Claude

Este repositório é o app local do Founders OS: o mapa do segundo cérebro, o Mission Control e
os agentes no OpenBot. O cérebro em si é outra pasta (`BRAIN_DIR`, ou `../founders-os-brain`).
O `README.md` é a referência completa; aqui fica o que você precisa para instalar, configurar e
ajudar a pessoa a deixar o app do jeito dela.

## Regras

- Não mude nada fora da pasta do app e da pasta do cérebro. Não faça commit sem a pessoa pedir.
- **Nunca peça senha, chave de API, ID ou chave secreta do Google no chat.** O cliente OAuth do
  Google é colado pela própria pessoa no widget Agenda. Se ela colar no chat mesmo assim, não
  repita o valor e diga para colar no widget.
- Não versione o que é de cada pessoa: `config/agenda.json`, `sessoes/` e o cérebro. O
  `.gitignore` já cobre os dois primeiros; confira antes de qualquer `git add`.
- Antes de instalar algo (Node, git, OpenBot), mostre o que vai instalar, de onde (só sites
  oficiais) e o comando, e espere o ok.

## Instalar e rodar

1. Confira as versões: git, Node.js (22.5+ ideal; 20 funciona sem o histórico das conversas do
   OpenBot), npm e o Claude Code logado (`claude auth status`).
2. `npm install` e `npm run dev`. O app abre em http://localhost:5178.
3. Sem cérebro na pasta, o app abre a criação guiada. Com um cérebro em outro lugar:
   `BRAIN_DIR=/caminho/do/cerebro npm run dev`.
4. Confira com `npm run typecheck` se algo parecer quebrado depois de uma mudança no código.

## Configurar, um passo de cada vez

Pergunte o que a pessoa quer usar e guie só isso. Tudo é opcional, menos o passo 1.

1. **Claude Code no PATH e logado** (`claude auth login`). Sem isso, o Rodar, o Processar, a
   criação do cérebro e o desenho do time não funcionam. `CLAUDE_BIN` aponta outro executável.
2. **Agentes no OpenBot**: README, seção "Agentes (OpenBot)". No app: robô da barra de baixo ›
   Configurar.
3. **Agenda do Google** (widget Agenda e calendário das Tarefas): README, seção "Agenda do
   Google". É o passo que mais trava; conduza assim:
   - Pergunte se a conta é do Google Workspace (e-mail da empresa) ou Gmail. Isso decide o
     público-alvo: Interno no Workspace; Externo no Gmail, e aí o app precisa ser publicado
     (Público-alvo › Publicar app), senão o login cai a cada 7 dias.
   - Mande um link por vez e espere a pessoa dizer que terminou: criar o projeto, ativar a
     Google Calendar API, configurar a tela de login, criar o cliente do tipo **App para
     computador** (não "Aplicativo da Web"; esse tipo não precisa de URI de redirecionamento).
   - No fim, a pessoa cola o ID e a chave secreta no widget Agenda e clica em Entrar com Google.
     No Gmail, avise antes que vai aparecer "O Google não verificou este app": é o app dela, e
     o caminho é Avançado › Acessar.
   - Se der erro, use a tabela "Se algo der errado" do README. Para recomeçar do zero, apague
     `config/agenda.json` e recarregue o app.
4. **Barra de ferramentas** (atalhos embaixo): Personalizar › Ferramentas. A pessoa troca nome,
   link e imagem de cada atalho ali, sem mexer no código. Para um logo padrão no repositório,
   salve em `public/logos/<id sem o t->.png` (ou `.svg`) e registre em `public/logos/README.md`.
5. **Anel de aplicações** (em volta da empresa, no mapa): mostra sozinho os conectores do Claude
   que estão conectados (`claude mcp list`). Se uma marca aparece só com a letra, acrescente a
   silhueta em `config/app-icons.json` (chave: o nome do conector em minúsculas, só letras e
   números; valor: o path 24x24 do Simple Icons) ou uma imagem em `public/app-logos/<chave>.png`.

## Onde mora cada coisa

- Tarefas: `memory/to-dos.md` no cérebro (formato da skill `/todo`; os campos estão no README,
  seção "Mission Control"). O quadro, o `/todo` e os agentes leem o mesmo arquivo.
- Ajustes do Personalizar (widgets, atalhos, imagens dos atalhos): `localStorage` do navegador.
- Login do Google: `config/agenda.json`. Vínculo tarefa ↔ evento: `sessoes/agenda/tarefas.json`.
- Código: `server/` (a API local, montada no Vite em `server/brainApi.ts`) e `src/` (a interface).
  O mapa da estrutura está no README, seção "Estrutura".
