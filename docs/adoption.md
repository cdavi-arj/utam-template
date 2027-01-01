# Incorporar em outro projeto

## Escolher o layout

| Layout | Descoberta e impacto | Geração | Execução |
|---|---|---|---|
| 1. Kit em `.utam-kit` dentro do consumidor | sim | sim | sim |
| 2. Consumidor em repositório separado, montado com `assemble` | na cópia montada | faça no layout 1 e [ajuste as dependências](#dependências-do-catálogo-entre-layouts), ou escreva os arquivos no consumidor | sim |
| 3. `UTAM_PROJECT_CONFIG` externo | sim | não | não |

Confirme a chave técnica do projeto separadamente de comunidade, cliente e marca. A configuração inicial bloqueia escrita.

### 1. Kit dentro do consumidor

No checkout do kit, copie uma revisão com `git archive`. Só entram arquivos versionados, sem configuração local, dependências nem pastas de ferramentas.

~~~bash
mkdir -p /caminho/projeto/.utam-kit
git archive HEAD | tar -x -C /caminho/projeto/.utam-kit
cd /caminho/projeto/.utam-kit
npm ci
npm run utam -- init --project-root ..
npm run utam -- version
~~~

Sem Git na origem, copie somente os arquivos listados em `kit-manifest.json`, o próprio manifesto e crie `scenarios.json` com `[]`. O arquivo `scenarios.json` passa a ser o catálogo do projeto depois da adoção; atualizações do template não o substituem.

### 2. Consumidor em repositório separado

`assemble` cria uma cópia executável com os arquivos distribuídos do kit e os do consumidor. Nenhuma das origens é alterada. Este é o único modo com execução para um repositório separado. Em qualquer layout com execução, use `npm run utam -- run`, não `wdio run` direto. O preflight de sandbox, rotas e permissões roda nos dois, no `onPrepare` do `wdio.conf.js`. Só `run` confere antes se os specs carregam, limpa o console do runner, encerra os processos numa interrupção e fecha o relatório quando o runner cai.

Antes da montagem, confirme que o consumidor existe, que cada caminho de `--include` e `--config` existe, que o destino está vazio e que há ao menos um spec nas suítes configuradas. Os arquivos do kit e do consumidor citados em `dependencies` devem estar entre os copiados. No kit, execute:

~~~bash
npm run utam -- assemble --consumer ../consumidor --dest /tmp/utam-consumidor \
  --include cases,fixtures,specs,src,scenarios.json \
  --config ../consumidor/config.json --config ../consumidor/projeto.local.json
cd /tmp/utam-consumidor
npm run utam -- run --suite smoke
~~~

- `--include` lista pastas e arquivos relativos ao consumidor. Sem ele, entram `cases`, `fixtures`, `specs`, `src` e `scenarios.json`, quando existirem. Inclua também a pasta do `appObserver`. `.DS_Store`, `.git`, `node_modules` e `.utam-state` nunca são copiados. Também ficam de fora `*.local.json`, `.env*` (exceto `.env.example`), `.netrc`, chaves e certificados, como `*.pem`, `*.key` e `*.p12`. Eles aparecem em `excluded` no resultado. Um arquivo indicado em `--config` é lido mesmo com um desses nomes.
- Cada `--config` sobrepõe as chaves de primeiro nível do anterior, a partir de `utam.project.example.json`. Os caminhos são relativos à pasta atual, que é a do kit em `npm run`. O resultado fica em `utam.project.json`, com acesso só do usuário.
- `--reuse-deps` usa um link para o `node_modules` do kit em vez de `npm ci`.
- Um `projectRoot` relativo que sairia da cópia, como `..`, vira `.` e a troca fica em `origin.projectRoot`. Um caminho absoluto é mantido. Para calcular impacto sobre o código da aplicação, use `changed` no layout 1 ou 3.
- O comando recusa destino não vazio, dentro das origens ou que seja um link, links simbólicos em qualquer parte dos caminhos do consumidor, Page Object compilado que tenha fonte em `src`, arquivo do consumidor que substitua um do kit, origem diferente do manifesto, rota inválida e dependência que passa pela pasta do kit embutido, como `.utam-kit/`. Uma falha de cópia, instalação ou compilação desfaz a montagem. Se o `check` final acusar cenário inválido, a cópia permanece para análise e o código de saída é 1.
- Para atualizar o kit ou os cenários, monte de novo em outra pasta vazia. Não edite a cópia montada.

`.utam-kit-origin.json` registra versão, digest do manifesto, commits e situação das duas origens, o SHA-256 de cada arquivo copiado do consumidor, o digest da lista, o de cada `--config` e o de cada Page Object compilado. O conteúdo das configurações não é gravado ali. Isso identifica a origem mesmo sem Git. `version` sai com código 1 se algo mudar, inclusive em `pageObjects`. A compilação grava a data nos arquivos, então recompilar na cópia também conta como mudança: monte de novo. Consulte [como provar a versão executada](evolution.md#provar-a-versão-executada).

### 3. Configuração externa

`UTAM_PROJECT_CONFIG` aponta um kit separado para a configuração do projeto e atende somente descoberta e impacto: `inspect`, `changed`, `selectors` e `check`. `init` cria o arquivo nesse caminho:

~~~bash
export UTAM_PROJECT_CONFIG=/caminho/consumidor/utam.project.json
npm run utam -- init
npm run utam -- changed --base HEAD
~~~

Use um caminho absoluto em CI. Caminhos de specs, fábrica, appObserver, projectRoot e catálogo são relativos à pasta desse arquivo. runnerConfig é relativo à raiz do kit. Os specs gerados carregam o kit e os Page Objects por caminho relativo e `npm run compile` só compila o `src` do kit, por isso a execução exige o layout 1 ou 2. Antes de consultar a org, criar massa ou abrir o navegador, `run` carrega cada spec selecionado num processo separado, sem variáveis `SF_*`, rede nem navegador, e sem executar o conteúdo de `describe` e `it`. Ele recusa quando um arquivo do projeto pede um módulo que não existe, ou quando fábrica ou appObserver não resolvem. Outros erros ficam para o runner. A conferência roda até quatro specs ao mesmo tempo. A carga que passa de 5 segundos, ou do valor em `UTAM_LOAD_CHECK_TIMEOUT_MS`, é interrompida, aparece no log pelo nome do spec e segue para o runner. Para fábrica e appObserver, a conferência olha só o próprio arquivo: uma dependência ausente deles aparece depois da consulta à org, antes de criar registro ou abrir sessão no caso da fábrica. O código no nível de módulo dos specs é executado nessa conferência. `check` acusa Page Object não compilado neste layout. O kit separado precisa ser um checkout Git: sem histórico, `changed` registra a lacuna `sem Git`, devolve `complete: false` e `run --changed` fica bloqueado.

### Dependências do catálogo entre layouts

Os caminhos em `dependencies` são relativos a `projectRoot`. No layout 1, com `projectRoot: ".."`, o gerador grava `.utam-kit/cases/nome.json` e `.utam-kit/src/nome.utam.json`. Esse catálogo não é portátil para os layouts 2 e 3: sem a pasta `.utam-kit`, `changed` registra `dependência sem arquivo correspondente`, devolve `complete: false` e `run --changed` fica bloqueado.

Ao mover arquivos gerados para um repositório separado, reescreva as dependências em relação ao novo `projectRoot`. Com `projectRoot: "."`, use `cases/nome.json` e `src/nome.utam.json`. `assemble` recusa dependências que passam pela pasta do kit embutido. `check` acusa arquivo do kit ou do consumidor que não resolve (cases, specs, fontes UTAM, Page Objects, fábricas e código do kit). Glob sem correspondência e arquivo da aplicação ausente não invalidam o cenário; o `changed` continua registrando como lacuna o caminho literal ausente. Confira com `changed` antes de usar a seleção por impacto.

### Configuração local

O kit ignora `utam.project.json` no Git. Em repositório separado, acrescente o arquivo e `*.local.json` ao `.gitignore` do consumidor. Versione apenas um exemplo sem alias, usuários ou IDs. Se o arquivo já estava versionado, use `git rm --cached utam.project.json`. Configure `SF_ORG_ALIAS` no ambiente. Mantenha os globs compatíveis com specs/*.smoke.spec.js e specs/*.spec.js.

O kit exige a faixa de Node de `engines`. `.npmrc` faz `npm ci` falhar fora dela e a CLI termina com código 1. `UTAM_ALLOW_UNSUPPORTED_NODE=1` libera somente a CLI, por decisão consciente. Use `node` e `npm` da mesma instalação Node 24. Configure o registry aprovado com `npm config set registry <URL>` no ambiente ou em `~/.npmrc`; nunca grave credenciais na `.npmrc` distribuída. O lockfile usa URLs do registry público até que o ambiente corporativo comprove outra resolução.

## Descobrir e planejar

Use `inspect --component nome --limit 10` para localizar arquivos .js-meta.xml, fontes .utam.json, specs e configurações do harness. O limite padrão é de 20 itens por grupo. Busque critérios separadamente na documentação e nas demandas do projeto. Descobertas são candidatas; confirme cada rota e regra em código, metadata ou critério de aceite.

Liste os apps e jornadas que entram no escopo. Relacione cada cenário aos apps e personas que realmente o suportam. Diferencie regra de negócio confirmada de comportamento encontrado no código. Pergunte antes de preencher valores obrigatórios sem fonte confiável.

Automação existente pode ajudar a localizar componentes e decisões. Não copie specs, Page Objects, fixtures ou configuração legados sem autorização explícita. Preserve os arquivos existentes até a nova estrutura compilar, executar e ter plano de migração revisado.

## Migrar uma cópia

- Rode `npm run utam -- check` para listar, sem acessar a org, casos, rotas, specs e Page Objects inválidos.
- Preserve o catálogo, cases, specs, fontes UTAM e fábricas próprias. Remova do catálogo ativo apenas entradas ilustrativas sem spec na suíte, como o antigo exemplo exampleHeader. Compare o dry-run com os arquivos atuais. Migre diferenças de contrato manualmente, sem substituir os critérios do consumidor.
- Revise cenários criados antes destas regras. Transições precisam verificar o estado inicial no mesmo elemento e com a mesma leitura do resultado. Persistências precisam verificar que o sinal está ausente, salvar e marcar com `confirmsSave` o passo que comprova a gravação, antes da recarga. Sem um sinal observado na aplicação, confirme com o passo `record` ou use `pending` com o motivo. Passos `hidden` precisam de um [controle positivo](scenarios.md) na mesma execução. Regras com `authority: "user"` precisam de `source`. Os modelos `transition` e `persistence` receberam os bindings `from`, `success` e `message`. Troque IDs de app fixos nas rotas por `{{config.nome}}` e informe os valores em `routeParams`.
- Revise `cleanupRelations`. Uma relação com `ownership` e `markerField` juntos agora é recusada e o manifesto é preservado. Escolha uma das provas.
- Configure um alias explicitamente autorizado. Se a configuração autorizar escrita e definir orgAlias, SF_ORG_ALIAS deve coincidir. Use expectedOrgId para vincular a configuração a uma sandbox específica. Mantenha nomes de usuários, IDs e configuração privada fora do Git.
- Classifique specs personalizados no catálogo com writes e indique persona quando aplicável. Qualquer click ou set no executor genérico exige allowUiWrites, inclusive cliques de navegação. Revise o código de specs próprios, pois o kit depende da declaração de efeitos nesses arquivos.
- Para massa, reserve fixtures/example.js ao exemplo distribuído e use outro nome para a fábrica real. Revise [marcadores e recuperação](fixtures.md) antes da primeira execução. Faça um piloto autorizado com cada [app e persona](scenarios.md) e confira o relatório e a limpeza.

## Adaptar o runner

O runner padrão usa WebdriverIO. Para runner existente, configure `runnerConfig` e integre os hooks de `lib/fixtures`, `lib/report` e `lib/live-log`. O launcher chama a CLI do WDIO. Com um `runnerConfig` próprio, `run` não faz a conferência de carga de specs, fábrica e appObserver, porque o runner pode preparar a resolução de módulos. A carga passa a ser responsabilidade dele, e a recusa antecipada de projeto que o kit não carrega só vale com o runner padrão. Preserve UTAM_EXECUTION_ID, UTAM_SELECTION e UTAM_ORG_ID entre os processos, impeça a abertura de workers após falha de preparação e finalize o relatório da mesma execução. Outros runners exigem um adaptador próprio. Verifique os contratos de relatório, massa e limpeza com testes determinísticos antes da primeira execução na org. O `upgrade --target` mostra mudanças, conflitos e arquivos removidos do kit antes de aplicar; revise a lista e mantenha arquivos locais específicos do projeto.

Componentes gerados dentro de shadow roots da Flexipage podem ser carregados com `loadComponent(shell.driver, Page, tag)` de `lib/utam-component`. Use a tag observada na tela e um Page Object com seletor e elementos confirmados. O carregador recusa hosts ambíguos e deixa a interação para o Page Object UTAM.

Copie o agente e a skill para os diretórios correspondentes na raiz do projeto e incorpore somente as instruções úteis de `AGENTS.md`. Inicie com [PROMPT.md](../PROMPT.md). Não copie segredos, cookies, autenticação, HARs ou screenshots sensíveis.
