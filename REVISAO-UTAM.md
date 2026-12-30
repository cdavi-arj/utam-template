# UTAM Template | Revisão técnica e plano de estabilização

## Situação depois da implementação local

Os itens abaixo descrevem o que mudou após a revisão inicial. O texto a partir de “Objetivo”, inclusive os números de linha, preserva o diagnóstico histórico. As caixas de aceite foram conferidas em 30/12/2026 contra o código e os testes. As marcadas têm evidência local. As abertas dependem do piloto, da revisão independente ou do commit da entrega. Para retomar, confira primeiro esta tabela e as pendências. Evite reimplementar as correções já cobertas.

| ID | Implementação | Evidência local |
|---|---|---|
| C01 | `lib/fixtures.js` valida a árvore declarada e o marcador de propriedade antes da primeira exclusão | `test/kit.test.js` preserva o ramo misto e remove filhos e netos da execução |
| C02 | `wdio.conf.js` registra falha de preparação e aciona erro fatal do serviço | `test/launcher.test.js` usa WDIO real, sentinela de worker, fábrica recusada e compensação com falha |
| A01 | `lib/scenario-contract.js` compara a asserção com o resultado, a posição e a sequência de ações | `test/stabilization.test.js` reproduz divergência de binding, visibilidade, transição e persistência |
| A02 | `lib/launch.js`, `lib/report.js`, `lib/run-state.js` e `lib/html.js` conciliam estado por execução e tentativa | Testes de configuração inválida, pendência Jasmine, relatório sem conclusão, retentativa e limpeza |
| A03 | `lib/changed.js` resolve o Git a partir do projeto e diferencia dependências, impacto comum e lacunas | Projeto temporário aninhado, case, PO, dependência compartilhada e metadata desconhecida |
| A04 | `lib/selection.js` combina suítes para impacto e registra exclusões explícitas | Seleção de regression isolada, união, filtro smoke e colisão entre título e app no Jasmine |
| A05 | `lib/access.js`, `lib/config.js`, `lib/salesforce.js` e executor conferem alvo, persona e permissões distintas | CLI falsa simula bloqueio de ambiente sem fábrica, persona e escrita recusada |
| A06 | `lib/intake.js` resolve rotas por app e `lib/scenario-runner.js` exige observação independente | Placeholder no segundo app, contexto divergente, ausência de confirmação e cobertura por par |
| A07 | `lib/sanitize.js` é aplicado no executor, na saída do launcher e nas evidências | Segredos fictícios em stdout, stderr, arquivos brutos, relatório, HTML e live |
| M01 | `lib/live-log.js` e CLI compartilham a execução e preservam linhas parciais | Integração entre launcher e worker locais, evento repartido e ID inexistente |
| M02 | Histórico de propriedade e progresso de exclusão separados | Retomada após exclusão do pai e falha no lote seguinte |
| M03 | Intenção persistida antes de inserir e reconciliação pelo marcador | Resposta perdida com quantidade ambígua, sucesso posterior e ausência de marcador |
| M04 | Executor preserva a causa técnica das esperas e omite valores | Sessão encerrada, elemento obsoleto, erro desconhecido e divergência de resultado |
| M05 | Geradores usam o mesmo contrato e a gravação de `lib/build.js` | Sete modelos, bindings ausentes, conflito, reversão de escrita e repetição |
| M06 | Configuração é resolvida antes da mudança de diretório e geração aceita catálogo interno próprio | CLI executada de outro diretório com configuração externa e seleção em catálogo personalizado |
| M07 | `lib/upgrade.js` e manifesto distribuem o núcleo, preservando catálogo e fábricas do consumidor | `test/evolution.test.js` cobre conflito, atualização e rollback. Verificação de integridade após geração |
| B01 | Exemplos usam a chave accountId da fábrica de exemplo e passos definidos | Plano, dry-run, gravação, compilação e seleção de ambos os IDs sem autenticação |
| B02 | README, guias, prompt, skill, agente e help refletem as opções atuais | CLI em cópia temporária, exemplos de modelo e plano, teste de help e fluxo local da CI |

**Verificações locais.** Node 24.22.1, em cópia limpa com `npm ci`. A suíte passou nos 90 testes e as oito avaliações determinísticas passaram. Compilação UTAM, lint estrito, conferência do manifesto e diff sem erros. A instalação limpa usa uma cópia dos arquivos rastreados e novos, sem configuração local ou estado anterior. Os testes do launcher usam Salesforce CLI simulado e WebDriver local sem navegador real.

## Continuação de 30/12/2026

| Item | O que faltava | Mudança | Evidência local |
|---|---|---|---|
| C01 | `ownership: 'parent'` aceitava como próprio qualquer filho do pai sintético, inclusive um registro anterior reassociado | `lib/fixtures.js` compara `CreatedDate` do filho e do pai e bloqueia a árvore se o filho for mais antigo ou não tiver data | `test/stabilization.test.js`, filho e neto anteriores |
| M04 | Elemento ausente em `text`, `value` e `attribute` virava possível defeito da aplicação. O erro de raiz não encontrada visto no piloto de leitura ficava como desconhecido | `lib/scenario-runner.js` e `lib/diagnostics.js` classificam os dois como problema de teste | Executor simulado |
| N01 | `hidden` passava com seletor inexistente | O relatório exige que o mesmo método do Page Object apareça visível na mesma execução e que a tela testada tenha um elemento visível no mesmo nível do Page Object. Sem isso, o cenário fica pendente | Execuções com e sem controle, com outro Page Object e em outra tela |
| N02 | Transição passava se o registro já estivesse no estado final | O contrato e o modelo exigem a verificação do estado inicial antes do último clique | Geração e conferência do caso antes da execução |
| N03 | Regra com `authority: "user"` e sem fonte ficava pronta | `lib/intake.js` devolve a pergunta | `test/intake.test.js` e a avaliação 08 |
| N04 | Persistência recarregava sem esperar a gravação | O contrato e o modelo exigem a confirmação de sucesso entre o clique e a recarga | Geração recusada em quatro sequências incorretas |
| Dependências | `npm audit` apontava 31 alertas | Correção sem troca de versão principal no `package-lock.json`. Restam 29, sendo 21 altos e 8 moderados, todos em dependências de desenvolvimento | Suíte repetida após `npm ci` |

A suíte também passou a cobrir aceites que não tinham teste: recusa de sandbox e de autorização no launcher, limpeza concluída e recusada, sinal durante o cenário, segredos em spec com falha, falha ao gravar o manifesto, resposta perdida na exclusão, manifesto antigo, raiz externa, relações repetidas, arquivos renomeados ou removidos, catálogo próprio em kit aninhado e equivalência entre os geradores.

O piloto de leitura no projeto consumidor também levou a três ajustes. O log ao vivo mostra o resultado final dos cenários com `hidden`, só anuncia massa quando há fábrica e a categoria `element-not-found` separa elemento não encontrado de possível defeito da aplicação.

**Piloto autorizado no projeto consumidor, em sandbox.** Leitura, persistência e transição de etapa passaram com código 0 e sem registros residuais. O cartão ausente na Home do segundo app ficou pendente nessa etapa, por falta de controle na região, e foi comprovado na seguinte. A chamada externa da aplicação não foi exercitada. A matriz da seção 7 segue parcial: faltam obrigatoriedade, entrada inválida, permissões por persona e recuperação após interrupção.

O piloto também levou ao núcleo o ajuste de Shadow DOM do ChromeDriver, a espera antes de `click` e `set`, o registro da limpeza feita por compensação e `--help` em qualquer comando. Com o ajuste e a espera já no núcleo, quatro jornadas de escrita foram repetidas e passaram com código 0, sem resíduos. O registro da compensação só tem prova em simulação. O comando `changed` com o kit fora do projeto e os processos restantes após uma interrupção foram tratados na etapa seguinte.

## Correções sobre o commit 5775143

Onze regressões do kit foram escritas antes dos ajustes e falharam no código de `5775143`. Os quatro testes do piloto do consumidor foram escritos junto com a montagem. Os sete achados se reproduziram. Mais cinco regressões cobrem o que a revisão independente e o QA encontraram, outra cobre a regra `sameAsParent` e três cobrem a confirmação por consulta.

| Achado | Arquivos | Teste de regressão | Resultado | Pendência |
|---|---|---|---|---|
| 1. Seis cenários reproduzíveis | `lib/data.js`, `lib/access.js`, `lib/intake.js`, `lib/scenario-contract.js` e, no piloto, `montar.js`, `cases/` e README | Rotas resolvidas por configuração, rota inválida sem criar massa e `test/montagem.test.js` no piloto | Local: a cópia limpa compila os dois Page Objects e seleciona os seis IDs. Configuração ausente e ID inválido são recusados | Nenhuma conhecida. Os quatro cenários com massa passaram na sandbox, ver abaixo |
| 2. Transição sem mudança | `lib/scenario-contract.js` | Transição exige a mesma leitura, nos dois geradores e em `verifyCase` | Local: o falso positivo é recusado e o caso de mudança de etapa continua válido | Nenhuma conhecida. O caso de mudança de etapa passou na sandbox |
| 3. Confirmação de gravação | `lib/scenario-contract.js`, `lib/scenario-runner.js`, modelo `persistence`, exemplo e guias | Persistência exige sinal declarado e caso com pendência não navega | Local: as sequências incorretas são recusadas | Nenhum toast ou alerta apareceu na edição em linha, ver abaixo. Os dois casos de descrição passaram a usar consulta ao registro |
| 4. Limpeza de massa | `lib/fixtures.js` e a fábrica do piloto | Relações ambíguas, árvore mista e retomada, e limpeza da fábrica do piloto | Local: nenhuma exclusão nos casos bloqueados | Limpeza de contas, oportunidade, item e membro de equipe concluída na sandbox. Um dos descendentes declarados não foi exercitado, porque a tela não criou nenhum. O membro é aceito só se for o criador da oportunidade sintética (`sameAsParent`), por decisão do responsável |
| 5. Impacto fora do projeto | `lib/changed.js`, `lib/launch.js`, `bin/utam-kit.js` | Kit e piloto em outro Git, sem Git, ignorados e com base própria, e bloqueio de `run --changed` | Local: a lacuna aparece em `gaps` e `complete` é `false` | Três limites de baixo impacto, ver abaixo |
| 6. Interrupção do launcher | `lib/launch.js` | Sinal no grupo, `SIGINT` direto com massa e `SIGTERM` direto | Local: uma entrega, código 130 ou 143, relatório finalizado e nenhum filho. Real: uma leitura com Chrome interrompida terminou com 130 e nenhum processo restante | Interrupção com massa real e no Windows não exercitadas |
| 7. Ausência no segundo app | `lib/scenario-runner.js`, `lib/report.js` e, no piloto, o Page Object da Home | Controle na região, em outra região e seletor incorreto | Observado na sandbox: cartão visível no primeiro app e ausente nas quatro regiões do segundo, cada uma com um componente visível | Nenhuma conhecida |

**Local.** Verificações desta etapa com Node 24.22.3. Simulações não comprovam comportamento da org.

**Observado na sandbox, somente leitura, com massa e escrita pela interface desabilitadas.** `run --suite smoke` terminou com código 0, dois cenários aprovados. A estrutura de regiões das duas Homes foi conferida na tela.

**Revisão independente e QA.** Duas rodadas encontraram e esta etapa corrigiu: controle positivo que ignorava filtros do seletor, lacunas de `changed` em dependências, runner e kit ignorados, transição que pulava a última leitura, app sem rota descoberto só no worker, sinal por atributo que nunca seria aprovado, `kind` divergente entre catálogo e caso, `pending` perdido na geração, cópia parcial após configuração recusada, exclusão em Git aninhado e dependência declarada como pasta. Os pareceres ficam no registro Worklab `2026-12-30-corrigir-achados-utam-piloto`.

**Limites conhecidos de `changed`.** O piloto não usa estas formas. Um glob sem prefixo fixo, como `**/*.cls`, pode não acusar a exclusão do último arquivo correspondente em um Git aninhado e ignorado pelo projeto. Uma dependência escrita com `./` não é reconhecida, então declare sem esse prefixo. Uma alteração sem vínculo em um Git aninhado bloqueia `run --changed`.

**Observação da edição em linha, 30/12/2026.** Foram duas execuções autorizadas, cada uma com a sua massa. A primeira na sandbox criou duas contas, uma oportunidade e um item. Nenhuma mensagem apareceu antes de editar nem nos 6 segundos após cancelar, e o cancelamento fechou o formulário sem alterar o campo. O roteiro parou antes de salvar, porque não rolou até a seção depois de recarregar. A segunda salvou uma vez. O formulário fechou cerca de 1,6 s após o clique e nenhuma mensagem apareceu em 15 s. A consulta ao registro e a tela recarregada mostraram o valor novo, e a etapa não mudou. Como o formulário também fecha ao cancelar, ele não comprova a gravação. O registrador só procurou toasts e alertas, então outra indicação na tela não seria vista. A consulta foi feita cerca de 15 s após o clique. Nas duas execuções a limpeza terminou e a consulta pelo marcador retornou zero.

**Confirmação por consulta.** O passo `record` consulta um campo de um registro da massa entre salvar e recarregar, conforme escolha do responsável em 30/12/2026. O contrato exige o mesmo campo e o mesmo valor na edição, na consulta e na leitura final. O executor recusa registro fora do manifesto e valor que já estava igual antes de salvar. O relatório informa que a prova veio da consulta. Veja [cenários](docs/scenarios.md).

**Cenários com massa na sandbox, 30/12/2026.** Uma execução autorizada de cada, com massa própria de duas contas, uma oportunidade e um item. As consultas pelo marcador retornaram zero depois de cada limpeza.

| Cenário | Código | Resultado |
|---|---|---|
| `opportunityRead` | 0 | Etapa inicial e produto visíveis |
| `opportunityDescription` | 0 | Gravação comprovada por consulta e valor lido após a recarga |
| `opportunityDescriptionWait` | 0 | Gravação comprovada por consulta e valor lido após a recarga |
| `opportunityStageChange` | 0 | Da etapa inicial para a seguinte. A aplicação incluiu um membro de equipe, apagado pela regra `sameAsParent` |

Nos dois casos de descrição, o primeiro clique em editar foi interceptado por outro elemento, o driver registrou o erro e a execução seguiu e abriu o formulário. Um resultado por cenário não mede estabilidade.

**Diagnóstico da interrupção.** O WebdriverIO 9.33.1 carrega `create-wdio`, que registra um `SIGINT` próprio e sai na hora, sem encerrar os workers. Por isso o launcher converte a interrupção em um único `SIGTERM`, que encerra as sessões, e depois elimina o que restar no grupo.

**WebdriverIO 10.** Em cópia temporária, a versão 10.2.0 passou nos testes do launcher e reduziu os alertas para 25. A troca não foi feita porque falta validar em navegador real.

**Migração.** Cenários de transição, persistência e `hidden` criados antes desta etapa precisam ser revisados. Veja [adoção](docs/adoption.md). O exemplo saiu do catálogo ativo. Mantenha as entradas próprias e revise casos antigos antes de atualizar, especialmente writes, appObserver, allowUiWrites e markerField. A geração externa permanece restrita ao kit local. Antes de reverter, preserve os arquivos do consumidor, os manifestos de massa e o backup da atualização. Consulte [adoção](docs/adoption.md), [diagnóstico](docs/live-logs.md) e [recuperação](docs/fixtures.md).

**Ainda a demonstrar.** Existe registro local de uma execução somente leitura do `exampleHeader`, que falhou porque o seletor ilustrativo `main` não foi encontrado. O piloto da seção 7 foi feito em parte. Confirmar a identidade da sessão real, observação de apps, permissões, cascatas e automações, recuperação após interrupção no DML e ausência de resíduos. As simulações locais não cobrem todas as combinações de sinal, queda de energia, escrita interrompida ou logs personalizados. Os resultados da revisão independente e do QA ficam no registro Worklab `2026-12-29-estabilizar-utam-template`. A aprovação de entrega permanece separada.

---

## Registro da revisão inicial

**Objetivo** — permitir que outra sessão implemente, valide e acompanhe as melhorias sem depender da conversa original. O primeiro lote protege os dados e interrompe execuções sem precondições válidas.

| Referência | Valor observado |
|---|---|
| Projeto | cópia local do `utam-template` |
| Base da revisão | `main`, `4c7d12181994813df8413c029be69f35688a8fde`, versão `1.1.0`, mais mudanças locais |
| Stack | Node.js `>=24.22.1 <25`, CommonJS, UTAM e wdio-utam-service 4.0.8, WebdriverIO 9.33.1, Jasmine, Chrome e Salesforce CLI |
| Trabalho concluído | Revisão estática, inspeção local e simulações de CLI descritas abaixo |
| Escopo pendente | Implementação, testes de regressão, compilação, integração com o launcher e validação Lightning autorizada |
| Acesso à org | Nenhuma org foi utilizada na revisão. A escolha de projeto consumidor, sandbox e autorização de escrita pertence ao piloto |
| Inventário original | 18 achados, sendo 2 críticos, 7 altos, 7 médios e 2 baixos. A06, M01, M07 e B02 já têm avanços no diretório local |

## 1. Como retomar

### Prompt pronto para a próxima sessão

> Leia REVISAO-UTAM.md na raiz do utam-template, AGENTS.md, as instruções aplicáveis do Worklab e a skill utam-workflow. Quero executar a estabilização descrita no documento, começando pelo lote 1, em ambiente local. Confira o HEAD, os arquivos modificados e os novos antes de editar. Reconcilie cada achado com o código atual e preserve o trabalho já realizado. Para o primeiro lote, implemente as proteções de C01, C02, A05, A07, M02 e M03, incluindo a sinalização mínima de falha de A02. Crie e execute os testes determinísticos pertinentes com dados sintéticos e substitutos locais para Salesforce e navegador. Preserve compatibilidade com manifestos existentes. Registre evidências, arquivos, comandos, resultados e lacunas por ID. Siga as regras de revisão do Worklab aplicáveis. Mantenha a execução local. Qualquer piloto Salesforce depende da definição explícita do projeto, alias e autorização de massa. Entregue o resultado do lote e o ponto de retomada.

### Conferência inicial

1. Ler [AGENTS.md](AGENTS.md), o `AGENTS.md` do Worklab, [skill do projeto](.agents/skills/utam-workflow/SKILL.md), [README](README.md) e [guia de adoção](docs/adoption.md). Ao abrir uma demanda de implementação Worklab, aplicar `worklab-demand-lifecycle`. Para o piloto de UI, usar `salesforce-utam` e o harness do consumidor.
2. Comparar a revisão abaixo com o estado real. O diretório recebeu edições concorrentes durante a análise. Um checkout limpo de `4c7d121` perde funcionalidades e testes locais discutidos aqui. Se estiver em outra máquina, conferir se os arquivos novos acompanharam as mudanças rastreadas.
3. Localizar cada achado pela função indicada. As linhas correspondem ao recorte revisado e podem mudar. Ao encontrar uma correção existente, demonstrar o comportamento por teste e mover o item para validado se o aceite estiver completo.
4. Manter segredos, credenciais, URLs autenticadas, cookies, HARs e capturas sensíveis fora do Git e dos relatórios. Não inferir um alias de exemplos ou do histórico. Usar dados sintéticos em todas as reproduções.

~~~bash
git status --short --branch
git rev-parse HEAD
git diff --stat HEAD
git ls-files --others --exclude-standard
node --version
npm --version
~~~

Em uma cópia sem `utam.project.json`, a descoberta pode usar o exemplo no próprio comando. O escopo das variáveis termina junto com o comando.

~~~bash
UTAM_DISABLE_METRICS=1 UTAM_PROJECT_CONFIG=utam.project.example.json npm run utam -- inspect --no-cache
~~~

Se o consumidor já tiver configuração própria, usar a configuração dele e `npm run utam -- inspect --component nomeDoComponente --limit 10`. O `init` cria arquivo. A instalação e compilação escrevem no diretório local. Planejar essas operações na cópia de desenvolvimento.

### Estado local usado para esta passagem de contexto

- **18 modificados** — `kit-manifest.json`, `PROMPT.md`, `README.md`, `bin/utam-kit.js`, `docs/{adoption,fixtures,intake,scenarios}.md`, `lib/{build,fixtures,intake,report,scenario-runner}.js`, `templates/scenario.spec.js`, `test/{fake-sf,intake.test,kit.test}.js` e `wdio.conf.js`.
- **3 novos** — `docs/live-logs.md`, `lib/live-log.js` e `test/live-log.test.js`. O runner importa o novo módulo diretamente.
- **Alterações posteriores à análise inicial** — `lib/intake.js` passou a considerar placeholders das rotas por app, `wdio.conf.js` passou a criar o logger no worker e o README passou a mostrar `live --follow`. Surgiram novos exemplos e testes. O registro abaixo distingue o achado original do estado mais recente observado.
- **Distribuição** — este documento está na raiz para ficar fora da lista de arquivos distribuídos por [scripts/release-manifest.js](scripts/release-manifest.js). O manifesto do kit e o manifesto de dados de uma execução têm propósitos distintos.

## 2. Propósito, arquitetura e limites de responsabilidade

O kit transforma critérios de Salesforce Lightning em cenários repetíveis. O agente interpreta requisitos e pede decisões de negócio. A CLI organiza a descoberta, materializa artefatos, calcula impacto e aciona o executor. A evidência esperada liga o critério à verificação executada na aplicação e persona corretas, com recuperação de massa rastreável.

~~~mermaid
flowchart LR
  A[Critério e código Salesforce] --> B[inspect]
  B --> C[plan e respostas]
  C --> D[generate-plan]
  E[generate] --> F[Page Object, case, spec e catálogo]
  D --> F
  F --> G[compile]
  F --> H[changed e select]
  H --> I[run e WebdriverIO]
  G --> I
  I --> J[onPrepare e fixtures]
  J --> K[Worker Jasmine e UTAM]
  K --> L[Eventos por cenário e app]
  L --> M[onComplete e limpeza]
  M --> N[report e HTML]
  J --> O[live]
  L --> O
  M --> O
~~~

| Etapa | Implementação e dados | Ponto de atenção |
|---|---|---|
| Descoberta | [config](lib/config.js), [inspect](lib/inspect.js) e [cache](lib/cache.js) | `projectRoot` define a árvore consultada. Um candidato encontrado pode ser um exemplo ou template. |
| Planejamento | [intake](lib/intake.js), [contrato](docs/intake.md) e [avaliações](lib/evaluate.js) | Autoridade, conflito, prioridade, decisão compartilhada, perguntas e tarefas formam `effective`. |
| Geração | [CLI](bin/utam-kit.js), [build](lib/build.js), [modelos](lib/patterns.js) e [catálogo de modelos](templates/catalog/scenarios.json) | Dois caminhos validam e gravam artefatos com regras diferentes. |
| Execução compilada | [configuração UTAM](utam.config.js), [template](templates/scenario.spec.js) e [executor](lib/scenario-runner.js) | `src/*.utam.json` vira `pageObjects/*.js`. O spec carrega o Page Object e o JSON de `cases/`. |
| Impacto | [changed](lib/changed.js), [selection](lib/selection.js) e [catálogo](scenarios.json) | O diff é relativo a uma revisão. O catálogo vincula IDs, componentes, globs e specs. A suíte restringe os arquivos. |
| Massa e acesso | [fixtures](lib/fixtures.js), [salesforce](lib/salesforce.js), [data](lib/data.js) e [fábrica](fixtures/example.js) | Alias vem de `SF_ORG_ALIAS` ou da configuração. O manifesto contém IDs. O arquivo de dados alimenta os placeholders da rota. |
| Evidência | [WDIO](wdio.conf.js), [report](lib/report.js), [live](lib/live-log.js), [diagnostics](lib/diagnostics.js) e [HTML](lib/html.js) | Launcher e workers compartilham identificador por ambiente. Os eventos alimentam contagens e cobertura. |
| Manutenção | [upgrade](lib/upgrade.js), [manifesto](kit-manifest.json), [CI](.github/workflows/ci.yml) e [métricas](lib/metrics.js) | Integridade de release, conflitos locais, backup, rollback e métricas fornecidas pelo chamador. |

**Exemplo de rastreamento.** O `accountHeader` ilustrado no README geraria `src/accountHeader.utam.json`, `cases/accountHeader.json`, `specs/accountHeader.smoke.spec.js` e uma entrada em `scenarios.json`. A compilação produziria `pageObjects/accountHeader.js`. A seleção encontra o spec, o filtro Jasmine procura `[accountHeader]`, o executor resolve rota e passos, e o relatório extrai o ID do título. Com apps, o título fica `[accountHeader][SalesApp]`. O relatório conta pares ID/app. O catálogo inicial contém apenas `exampleHeader` em `examples/`, fora dos globs padrão de `specs/`. Para a primeira execução, gerar ou integrar um cenário e compilar o Page Object.

**O que preservar.** Reutilização de decisões e prioridades do intake, separação entre aceite e comportamento observado, bindings explícitos, staging e reversão do build, verificação de identidade e sandbox dentro da transação Apex, DML em modo do usuário, cache desativável, escape de HTML, backup do upgrade e métricas de tokens apenas quando informadas. A revisão encontrou boa separação nesses pontos. O risco principal aparece nas passagens de uma etapa para outra.

**Divisão pretendida.** O núcleo mantém CLI, contratos, geração, seleção, executor, infraestrutura de dados, eventos e distribuição. Cada adoção mantém critérios, catálogo de negócio, apps, personas, dependências Salesforce, Page Objects, cases, specs, factories e regras específicas de recuperação. Reutilizar código existente do consumidor conforme autorização e compatibilidade. Preservar automação anterior durante a migração.

## 3. Ordem de execução e controle

A gravidade descreve o impacto. A prioridade organiza a sequência de implementação. As caixas abaixo devem ser marcadas somente com evidência de aceite.

| Lote | Prioridade | Itens | Saída verificável |
|---|---|---|---|
| 1. Segurança e recuperação | P0 | C01, C02, A05, A07, M02, M03 e sinalização de A02 | Preparação fatal, ambiente validado, propriedade de dados comprovada, retomada segura e saídas protegidas |
| 2. Fidelidade e impacto | P0 | A01, A03, A04, A06, M05 | Um contrato executável e seleção que explicita todos os cenários impactados e excluídos |
| 3. Diagnóstico e evidências | P1 | A02, M01, M04 | Resultado coerente entre processo, JSON, HTML e live, com causa e fase da falha |
| 4. Adoção e distribuição | P2 | M06, M07, B01, B02 | Exemplo completo, atualização preservando arquivos do consumidor e CI aprovado |
| 5. Piloto Lightning | P1, após os pré-requisitos | Matriz da seção 7 | Evidência do comportamento real, por app e persona, e confirmação da limpeza |

Tratar a atualização do manifesto em M07 também ao fechar cada entrega que altere arquivos distribuídos. Preferir mudanças pequenas e reversíveis. Evitar uma reescrita geral. Em cada lote, guardar revisão, IDs tratados, regressões adicionadas, comandos e códigos de saída, diferenças de comportamento, lacunas e próximo ponto de retomada.

## 4. Backlog técnico por gravidade

**Legenda.** Base indica código já presente no commit de referência. Local indica mudança no diretório de trabalho. Misto combina os dois. Uma hipótese de org descreve efeito possível que depende do ambiente. Os critérios de aceite a seguir são propostas para a implementação.

### Críticos

#### C01 — Exclusão de descendentes sem comprovar propriedade

**Local · lote 1 · análise estática.** [lib/fixtures.js](lib/fixtures.js) linhas 86–116, `cleanupRelations`. Conferir [docs/fixtures.md](docs/fixtures.md) e [test/kit.test.js](test/kit.test.js) linha 65.

A função valida os IDs dos pais iniciais no manifesto, consulta filhos por relacionamento, desce recursivamente e exclui os IDs fora do manifesto que ainda não tratou. Um filho externo associado ao pai sintético também satisfaz a consulta. O teste existente mantém o registro externo ligado a outro pai, o que deixa esse caso descoberto. A reassociação por automação em uma org real é uma hipótese. O critério de seleção para exclusão está no código.

**Correção mínima.** Exigir evidência de criação por execução em cada nível, por exemplo ID capturado na criação pela UI ou marcador único verificável definido pela fábrica. Persistir a evidência antes de excluir. Se houver ambiguidade, bloquear o ramo e avaliar se remover o pai provocaria exclusão em cascata. Registrar pendência recuperável. Ajustar o guia, o teste positivo e a mensagem de `cleanup-start` para refletir a política efetiva.

- [x] Sob o mesmo pai, criar no simulador um filho próprio e um registro anterior reassociado. O anterior e seus descendentes devem sobreviver. Com propriedade incerta, preservar também o pai quando necessário.
- [x] Cobrir filhos e netos próprios, raiz externa, relações repetidas, marcador ausente e um ramo misto. Conferir os IDs efetivamente enviados ao DML no simulador.

#### C02 — Falha da preparação pode deixar o launcher prosseguir

**Base · lote 1 · integração a confirmar.** [wdio.conf.js](wdio.conf.js) linhas 30–38 e 51–68, [lib/fixtures.js](lib/fixtures.js) linha 22. No WDIO 9.33.1 instalado, consultar `node_modules/@wdio/cli/build/index.js`, `runLauncherHook` nas linhas 356–373 e chamada próxima à linha 899.

`fixtures.start` lança erros comuns para escrita bloqueada, sandbox recusada, falha da fábrica ou criação parcial. O hook do launcher registra erros comuns e propaga a classe fatal `SevereServiceError`. Um spec que dispense dados pode chegar ao navegador após a falha. O teste unitário da fábrica cobre sua exceção, mas não a decisão do launcher.

**Correção mínima.** Persistir o resultado de preparação antes de propagar uma falha fatal reconhecida pela versão instalada do WDIO. Manter a causa sanitizada, a indicação de recuperação e o código de saída. Evitar que `onComplete` sobrescreva a falha de preparação. Proteger a limpeza de falhas secundárias no logger.

- [x] Simular recusa de ambiente, autorização ausente, erro da fábrica e lote parcialmente criado. Usar um spec sentinela e comprovar zero workers ou zero specs iniciados conforme a fronteira exercitada, zero navegação e saída diferente de zero.
- [x] Forçar falhas conjuntas de preparação e compensação. Exibir ambas, com indicação recuperável da execução. Confirmar o caminho de sucesso.

### Altos

#### A01 — O resultado executado pode contrariar o aceite

**Base · lote 2 · reproduzido em dry-run.** [lib/build.js](lib/build.js) linhas 20–36 e 56–61, [lib/intake.js](lib/intake.js) em `effective` e [lib/patterns.js](lib/patterns.js) em `expand`.

O catálogo recebe `e.expected`. Os passos explícitos ou expandidos pelo modelo podem verificar outro resultado. O dry-run aceitou quatro artefatos para o exemplo abaixo. Se a tela mostrar “Inativo”, a asserção pode passar apesar do aceite “Ativo”.

~~~json
{
  "scope": "Estado da conta",
  "mode": "generate",
  "rules": [{
    "id": "reviewStatus",
    "kind": "text",
    "action": "abrir",
    "authority": "user",
    "expected": "Ativo",
    "route": "/lightning/o/Account/list",
    "selectors": { "root": "main", "content": "h1" },
    "steps": [{ "action": "text", "element": "getContent", "expected": "Inativo" }]
  }]
}
~~~

**Correção mínima.** Validar o resultado após resolver respostas, passos e bindings. Para comparações escalares diretas, derivar a asserção da mesma fonte ou rejeitar divergências. Para regras compostas, mapear explicitamente a verificação final ao critério. Permitir asserções intermediárias distintas. Validar a ordem das ações relevantes, como verificar persistência depois de recarregar.

- [x] O exemplo falha antes da gravação, identifica regra e passo e deixa o catálogo intacto. A versão coerente passa no dry-run.
- [x] Exercitar divergência por binding, visibilidade oposta, transição verificada apenas antes do clique e persistência verificada apenas antes do reload. Aceitar múltiplas verificações legítimas.

#### A02 — Status, código de saída e cobertura podem divergir

**Misto · lotes 1 e 3 · análise estática.** [lib/report.js](lib/report.js) linhas 24–46, [wdio.conf.js](wdio.conf.js) linha 51, [bin/utam-kit.js](bin/utam-kit.js) linhas 173–193 e [lib/html.js](lib/html.js) linha 3. Conferir `@wdio/cli/build/index.js` linhas 890–938.

`finish` grava `completed` inclusive em erro, limpeza falha ou ausência de eventos. O launcher pode chamar `onComplete` no `finally` com código ainda zero e propagar uma exceção depois. O processo pai repassa o código efetivo, sem reconciliar o arquivo. `report --failures` só lista linhas com `outcome=failed`. Isso pode deixar uma falha de infraestrutura com lista vazia. O conjunto de aprovados também admite qualquer passagem anterior de um ID/app, mesmo havendo um resultado posterior diferente.

**Correção mínima.** Identificar a execução antes do subprocesso, conservar a fase, resultado, falha primária, limpeza, cobertura e código final. Reconciliar somente artefatos do mesmo ID. Separar término do processamento e aprovação. Definir a política de múltiplas tentativas. Se houver consumidores do JSON atual, preservar os campos ou versionar o formato.

| Resultado proposto | Condição mínima |
|---|---|
| `passed` | Execução válida, cobertura exigida aprovada, nenhum bloqueio e limpeza bem-sucedida ou dispensada |
| `failed` | Falha de cenário confirmada |
| `blocked` | Precondição ausente ou negada |
| `incomplete` | Cenários exigidos pendentes ou sem evidência suficiente |
| `infrastructure-error` | Falha de launcher, sessão, navegador ou infraestrutura |
| `cleanup-failed` | Limpeza pendente de recuperação, mantendo também a causa primária |

- [x] Simular falha antes do primeiro teste, falha em cenário, apenas pendências, ausência de evento, encerramento por sinal, falha de limpeza isolada e combinada. O CI deve distinguir condições bloqueantes pelo código de `run`.
- [x] Conferir resultado equivalente no JSON, `report --failures`, HTML e live. Verificar IDs repetidos, tentativa final falha e duas execuções concorrentes. Exibir faltantes, fase e situação da limpeza mesmo sem falha de spec.

#### A03 — O cálculo de impacto ignora mudanças com efeito em testes

**Base · lote 2 · observado e analisado.** [lib/changed.js](lib/changed.js) linhas 8–23 e [test/evolution.test.js](test/evolution.test.js) linha 89.

O vínculo automático usa caminho de spec, componente em `lwc`/`aura` e globs de dependências. A lista de metadata sem vínculo é limitada. Cases, fontes de Page Objects, bibliotecas compartilhadas, factories e catálogo podem cair em `ignored`. Na revisão, `changed --base HEAD` classificou como ignorados inclusive runner, fixtures e template, retornando `complete: true` e nenhum ID. O catálogo inicial contém apenas um exemplo. O efeito de omitir um cenário real deve ser reproduzido em projeto de teste com catálogo populado.

**Correção mínima.** Registrar caminhos das dependências geradas e reutilizadas, normalizar caminhos relativos à raiz Git e tratar arquivos compartilhados por regra explícita de impacto amplo ou pendência. Diferenciar arquivos comprovadamente irrelevantes de alterações sem mapeamento suficiente. Manter visíveis as exceções de `--allow-unmapped`.

- [x] Cobrir modificação isolada de case, PO próprio e compartilhado, fábrica, catálogo, runner, metadata sem vínculo e documentação. Repetir com kit aninhado e arquivos novos, removidos ou renomeados.
- [x] Verificar a lista de IDs, o motivo da inclusão e a coerência de `complete`. Toda mudança relevante tem vínculo ou pendência explícita.

#### A04 — A suíte padrão pode excluir regressões impactadas

**Base · lote 2 · análise estática.** [bin/utam-kit.js](bin/utam-kit.js) linhas 59 e 160–170, [lib/selection.js](lib/selection.js) linhas 7–32 e [configuração de exemplo](utam.project.example.json).

`generate` usa `regression` por padrão. `run` assume `smoke`. Com A smoke e B apenas regression impactados, `run --changed` pode executar A e reportar 1/1. Se houver somente B, pode ocorrer seleção vazia. O relatório parte da interseção já reduzida.

**Correção mínima.** Distinguir suíte explícita de valor padrão. Na execução por impacto sem filtro, abranger os IDs mapeados nas suítes configuradas ou bloquear avisando quais seriam omitidos. Preservar o comportamento do `run` simples. Apresentar impactados, selecionados, excluídos e motivo ao combinar filtros.

- [x] Cobrir A+B, somente B, filtro explícito smoke, componente, spec, cenário, IDs no mesmo arquivo e seleção vazia. Evitar duplicação quando regression já inclui smoke.

#### A05 — A proteção do DML não alcança toda navegação

**Base · lote 1 · hipótese de consequência na org.** [lib/fixtures.js](lib/fixtures.js) linhas 22–26, [lib/salesforce.js](lib/salesforce.js) linhas 16–35, [lib/scenario-runner.js](lib/scenario-runner.js) linhas 7–18 e 30–35, [lib/config.js](lib/config.js) linha 11.

Sem fábrica, `start` retorna antes da verificação de sandbox. A CLI exige alias, mas a navegação aceita uma rota Lightning após obter a URL. Um clique pode gravar pela UI mesmo que a fábrica esteja desativada. O planejamento e o runner consomem a autorização de fontes diferentes. O efeito real de uma jornada depende da tela e das permissões.

**Correção mínima.** Validar a org no início de toda execução Salesforce, fixar sua identidade e conferi-la antes de ações sensíveis. Tornar explícita a intenção de escrita e a autorização de jornada mutável. Tratar o caso de specs legados sem classificação. Manter a guarda transacional Apex e a conferência de persona. Definir o comportamento quando a configuração divergir do plano autorizado.

- [x] Simular ambiente não sandbox sem factory, alias trocado, persona errada, escrita sem autorização e leitura autorizada. Bloquear antes de abrir o navegador nos casos de ambiente recusado.
- [ ] Confirmar em piloto autorizado que a identidade da sessão real corresponde à org e à persona esperadas. Evitar validação negativa contra produção real.

#### A06 — Cobertura por app pode depender apenas do título

**Local · lote 2 · parcialmente tratado.** [lib/intake.js](lib/intake.js) linhas 121–139, [template](templates/scenario.spec.js) linha 6, [executor](lib/scenario-runner.js) linha 14 e [relatório](lib/report.js) linhas 30–43.

Na primeira revisão, `routes.Sales` com `/lightning/r/Account/{{accountId}}/view` e sem `route` produziu `recordRequired: false`. A versão local posterior soma `route` e os valores de `routes` em `routePatterns`. Ela também rejeita chaves de rotas fora dos contextos. Confirmar essas alterações com regressão antes de modificar esse trecho.

Permanece uma lacuna de evidência. O template repete o caso por app, uma rota global pode atender a todos e o relatório extrai o contexto do título. Se a UI permanecer no mesmo app, duas execuções na mesma tela podem ser creditadas a apps diferentes. A permanência no app anterior depende do Lightning.

**Correção mínima.** Fornecer uma verificação de contexto ativo reutilizável pelo consumidor, com evidência independente do rótulo. Registrar app solicitado e observado. Conservar o cenário de um app e rotas globais legítimas. Validar os caracteres dos identificadores usados em títulos ou transmitir a identidade em campos estruturados.

- [x] Em `execute`, placeholder apenas na rota do segundo app deve pedir estratégia de massa e autorização se ausentes. Cobrir rota global e específica, chave desconhecida e contexto repetido.
- [x] Dois apps com a mesma rota e somente um app confirmado devem produzir no máximo uma aprovação. Exercitar pessoa usuária divergente e cenário legado sem contexto.

#### A07 — Dados sensíveis podem alcançar as evidências

**Misto · lote 1 · revisão dos canais de saída.** [lib/report.js](lib/report.js) linhas 6–21, [lib/live-log.js](lib/live-log.js) linhas 8–13 e 49–59, [lib/scenario-runner.js](lib/scenario-runner.js) linhas 18 e 51–55, [wdio.conf.js](wdio.conf.js) linha 27.

O JSONL do relatório recebe o título sem sanitização. A comparação inclui os valores esperado e observado. O padrão atual de autorização pode consumir apenas a primeira palavra do cabeçalho. O reporter `spec` recebe erros e stacks originais. A implementação instalada de `browser.url` inclui a URL em certas mensagens de timeout, conforme `node_modules/webdriverio/build/node.js` linha 6415. Uma URL autenticada poderia aparecer na saída de falha. A revisão identificou caminhos possíveis, sem observar credenciais reais.

**Correção mínima.** Centralizar sanitização antes de gravar ou emitir, limitar dados por campo, proteger títulos, mensagens, causas e stacks, configurar mascaramento do WDIO e substituir falhas de navegação por mensagens seguras. Manter a identidade lógica do cenário separada do título exibido. Evitar que a expressão para IDs apague nomes de cenário válidos. Preservar os IDs necessários à recuperação no manifesto local protegido.

- [x] Usar marcadores totalmente fictícios em URL, título, cabeçalho de autorização com esquema e valor, cookie, erro de navegação e mensagem de asserção. Inspecionar stdout, stderr, JSONL, JSON, HTML, live e saída do reporter.
- [x] Garantir que o segredo fictício desapareça de todos os canais, mantendo cenário, etapa e categoria úteis. O teste de relatório atual injeta um erro e depois filtra a linha, o que não demonstra sanitização do arquivo bruto.

### Médios

#### M01 — Eventos de início e fim entre launcher e worker

**Local · lote 3 · correção presente, validação pendente.** [wdio.conf.js](wdio.conf.js) linhas 9–14 e 40–49, [test/live-log.test.js](test/live-log.test.js) e `node_modules/@wdio/local-runner/build/index.js` linha 262.

O launcher e os workers têm memória separada. Originalmente, só `onPrepare` inicializava `live`. A versão atual usa `liveLogger()` nos hooks e recria a instância com `UTAM_EXECUTION_ID`. Os testes do logger isolado comprovam a intenção de persistência e mascaramento, mas não exercitam o caminho entre processos.

**Correção mínima.** Primeiro validar a alteração existente. Em [bin/utam-kit.js](bin/utam-kit.js) linhas 32–51, o leitor de `live --follow` avança o deslocamento antes de confirmar uma linha completa. Se o último fragmento estiver incompleto, ele pode se perder. Conservar o fragmento até a próxima quebra de linha e definir como sair após interrupção ou ID inexistente.

- [x] Executar dois processos locais com o mesmo ID e saída isolada. Exigir eventos de início e fim por cenário, resultado e limpeza de uma única execução. Verificar que outra execução não mistura eventos.
- [x] Simular a última linha em duas escritas. Ler `run-finish` uma vez e encerrar o acompanhamento. Verificar erro de setup e arquivo inexistente.

#### M02 — A retomada pode rejeitar um pai já limpo

**Local · lote 1.** [lib/fixtures.js](lib/fixtures.js) linhas 90–99 e 118–135.

`cleanupRelations` valida os pais contra os IDs ainda em `ledger.records`. A cada lote excluído, a limpeza remove os IDs e salva o manifesto. Se o pai de uma relação saiu no primeiro lote e o próximo falhou, a nova tentativa lê os mesmos `parentIds` do arquivo de dados e pode recusar o pai já removido.

**Correção mínima.** Separar propriedade original e progresso pendente. Registrar o avanço de relações e lotes confirmados. Migrar manifestos antigos de forma conservadora. Jamais reconstruir propriedade presumida a partir de um relacionamento atual.

- [x] Usar dois tipos de objeto ou mais de 50 registros para produzir dois lotes. Falhar após persistir a remoção de um pai e retomar pelo mesmo ID. O segundo comando deve concluir o restante sem atingir terceiros.
- [x] Simular interrupção depois do DML e antes de salvar o progresso, manifesto antigo e ausência de confirmação remota. Preservar evidência quando o resultado permanecer incerto.

#### M03 — Janela entre o DML e a gravação do manifesto

**Base · lote 1.** [lib/fixtures.js](lib/fixtures.js) linhas 43–58 e 66–75, [lib/salesforce.js](lib/salesforce.js) linhas 61–71 e [guia de massa](docs/fixtures.md).

O Apex devolve IDs por marcador `UTAM_RESULT` nos logs. Se o DML confirmar e a resposta se perder, o processo pode desconhecer os IDs. A compensação atual ajuda quando os IDs chegaram e o salvamento falhou. Se a resposta estiver ausente, a limpeza automática de uma lista vazia pode remover os arquivos úteis para investigar.

**Correção mínima.** Gravar intenção identificável antes de cada lote. Exigir da fábrica uma forma de reconciliar por marcador de execução para objetos que a suportem. Distinguir falha confirmada de resultado desconhecido. Conservar o estado incerto e evitar duplicação em nova tentativa. Para objetos sem marcador confiável, descrever a recuperação assistida com evidência mínima.

- [x] Simular sucesso remoto seguido de log truncado, resposta inválida, queda do processo, falha de gravação e falha da compensação. O manifesto precisa permitir reconciliação sem apagar terceiros.
- [x] Distinguir o ID hexadecimal de relatório/live do identificador `utam-…` da massa. Hoje são gerados independentemente. Registrar a associação segura e orientar `npm run utam -- cleanup --run ID_DA_MASSA` apenas na sandbox autorizada.

#### M04 — Exceções técnicas viram divergências de negócio

**Base · lote 3.** [lib/scenario-runner.js](lib/scenario-runner.js) linhas 37–55 e [lib/diagnostics.js](lib/diagnostics.js) linhas 1–12.

O `catch` de `waitUntil` converte toda rejeição em “Esperado …, observado …”. O classificador entende “esperado” como indício de defeito da aplicação. Falhas de sessão, elemento obsoleto e erros do método podem perder a origem.

**Correção mínima.** Distinguir uma comparação realizada e vencida por timeout de falha ao obter o valor. Preservar uma causa sanitizada e classificar por fase e tipo antes de recorrer a texto. Manter a categoria de aplicação como hipótese até confirmação do critério.

- [x] Simular valor diferente, elemento indisponível, seletor inválido, sessão encerrada, falha de rede e erro desconhecido. Verificar categorias, passo, evidência segura e próxima ação. Evitar classificação de infraestrutura como reprovação funcional.

#### M05 — Dois geradores com regras incompatíveis

**Misto · lote 2.** [bin/utam-kit.js](bin/utam-kit.js) linhas 54–102 e [lib/build.js](lib/build.js) linhas 8–108.

| Capacidade | `generate` | `generate-plan` |
|---|---|---|
| Visibilidade | `visible` e `hidden` | `visibility` com resultado |
| PO existente e dependências | Caminho fixo para novo PO | Aceita reuso dentro do destino e dependências |
| Ações e asserções | Verificação parcial, aceita alguns casos pendentes | Exige verificação e condições mínimas para transição e persistência |
| Escrita | Gravação sequencial, conflito em repetição | Dry-run, comparação de conteúdo, staging e reversão |
| Vários apps | Plano direto descarta esses campos | Propaga rotas e contextos |

A gravação direta pode parar antes de atualizar o catálogo e impedir uma repetição. Um plano apenas com ações pode chegar ao fim sem verificar o comportamento pretendido.

**Correção mínima.** Adaptar as duas interfaces para uma representação executável comum e um gravador compartilhado. Preservar parâmetros, seletores e compatibilidade de casos pendentes documentados, distinguindo um rascunho de um cenário aprovável. Reusar a validação de rota nos dois caminhos.

- [x] Entradas equivalentes devem produzir comportamento equivalente. Forçar erro na gravação do catálogo e repetir. Preservar arquivos divergentes e conferir os sete modelos com bindings válidos e ausentes.

#### M06 — Configuração externa e caminhos fixos

**Base · lote 4.** [lib/config.js](lib/config.js) linhas 4–11, [lib/build.js](lib/build.js) linhas 12 e 37–51, [bin/utam-kit.js](bin/utam-kit.js) linhas 55–71, 132 e 176, [utam.config.js](utam.config.js) e [README](README.md).

Descoberta e execução aceitam configuração externa. O catálogo, suítes e fábrica são lidos em relação a `baseDir`. A geração escreve em caminhos fixos, inclusive `scenarios.json`, e recusa um arquivo de configuração externo. Mesmo na cópia local, alterar `scenarioCatalog` pode separar o arquivo gravado do lido. O runner personalizado é resolvido pela raiz do kit. A compilação e os imports assumem o layout do template.

**Correção mínima.** Documentar os modos suportados e compartilhar resolução de caminhos. Honrar o catálogo escolhido ou falhar antes da escrita explicando o limite. Especificar a base de `runnerConfig`. Manter geração dentro do destino autorizado e imports portáveis.

- [x] Validar cópia em `.utam-kit` com `projectRoot: ".."`, catálogo personalizado, execução com configuração externa e diretório de trabalho diferente. Comprovar que o cenário gerado aparece em `select` e no impacto do projeto certo.

#### M07 — Manifesto de release e conflitos com o consumidor

**Misto · lote 4 e fechamento de cada entrega · integridade local restabelecida, atualização do consumidor pendente.** [scripts/release-manifest.js](scripts/release-manifest.js) linhas 5–19, [lib/upgrade.js](lib/upgrade.js) linhas 45–54 e [CI](.github/workflows/ci.yml) linha 19.

A revisão obteve erro de manifesto desatualizado. Na preparação deste documento, 17 arquivos já listados tinham conteúdo diferente e `lib/live-log.js` estava fora do manifesto. Durante a redação, outra alteração atualizou `kit-manifest.json`. A última execução local de `npm run release:check` terminou com código 0. Os três arquivos novos de live agora constam no manifesto e precisam acompanhar a entrega. Não regenerar por causa do diagnóstico anterior. Há outra questão independente. O catálogo `scenarios.json` é editado durante a adoção, mas também entra na distribuição. Divergência local frente à origem e à base vira conflito e impede aplicar o conjunto de mudanças.

**Correção mínima.** Separar arquivos de exemplo e dados geridos pelo consumidor. Planejar migração das cópias antigas, preservar catálogo e fábricas locais. Rever a lista real de arquivos publicados antes de regenerar o manifesto. Incluir módulos novos referenciados, testes e documentação. Evitar incorporar alterações alheias no release.

- [x] Em cópia temporária, gerar um cenário do consumidor, atualizar o núcleo, confirmar o catálogo preservado e testar rollback. Modificações locais no núcleo devem continuar produzindo conflito explícito.
- [x] Após consolidar o conjunto de entrega, executar `npm run release:manifest` e `npm run release:check`. Conferir o diff e a integridade em checkout limpo. O comando de geração modifica o manifesto.

### Baixos

#### B01 — O exemplo com respostas fica pronto e falha no dry-run

**Base com exemplo local adicional · lote 4 · reproduzido.** [examples/intake.json](examples/intake.json) linhas 6–34, [respostas](examples/intake-answers.json), [fábrica](fixtures/example.js) linha 3 e [docs/intake.md](docs/intake.md) linha 43.

`plan` retorna `ready: true` sem decisões ou tarefas. `generate-plan --dry-run` retorna “Informe passos explícitos ou um modelo válido para statusTransition”. O cenário também referencia `recordPage` ausente e espera `recordId`, enquanto a fábrica devolve `accountId`. O novo exemplo multi-app usa `../pageObjects/opportunity`, fora do destino aceito por `build`.

**Correção mínima.** Oferecer um exemplo completo e autocontido com seletores ou PO existente, passos, rota, bindings, chaves e fábrica coerentes. Explicar prontidão de decisões versus capacidade de gerar. Garantir que a skill indique qual pendência resolver em cada fase.

- [x] Partir de uma cópia nova. Planejar, aplicar respostas, simular, gerar, compilar e selecionar o mesmo ID. Verificar o caso produzido, os imports e as chaves da massa sem autenticar em Salesforce.

#### B02 — Descoberta, modelos e help divergem da documentação

**Misto · lote 4 · parcialmente tratado.** [docs/adoption.md](docs/adoption.md) linha 11, [lib/inspect.js](lib/inspect.js) linhas 23–27, [docs/evolution.md](docs/evolution.md) linha 15 e [CLI](bin/utam-kit.js) linhas 59–86, 155 e 197.

`inspect` retorna componentes, Page Objects, specs e harness. O guia cita critérios, cuja identificação exige busca complementar. `generate --pattern invalid --bindings arquivo.json` omite argumentos obrigatórios e `--kind invalid`. O modelo `visibility` não corresponde diretamente aos tipos aceitos por `generate`. O help exemplifica limite 10 e a implementação usa 20 por padrão. A skill recomenda 10, uma escolha válida para economizar contexto. O README local já oferece `live --follow` e [docs/live-logs.md](docs/live-logs.md) explica os eventos.

**Correção mínima.** Publicar exemplos completos e indicar quando um trecho é parcial. Explicitar limite padrão, diferença entre descoberta técnica e busca de aceite, modo externo, pré-requisitos de compilação, autorização de massa e recuperação. Sincronizar [PROMPT.md](PROMPT.md), skill, [agente](.codex/agents/utam-specialist.toml), README e ajuda. Rever a instrução de implementar melhorias no prompt de adoção conforme o escopo concedido em cada projeto.

- [x] Conferir comandos do guia numa cópia descartável. Validar argumentos exigidos, saída do help, exemplo de cada modelo e separação entre comandos locais e comandos que tocam a org.

## 5. Desenho técnico recomendado

O fluxo pode evoluir em CommonJS. Começar pelo compartilhamento das validações e da persistência entre os dois geradores. Preservar os formatos atuais quando suficientes. O contrato a seguir descreve informações necessárias, sem impor uma classe ou biblioteca nova.

| Grupo | Dados que precisam sobreviver até a evidência |
|---|---|
| Identidade | ID estável do cenário, componente, suíte, prioridade, ID da execução, tentativa e vínculo com o manifesto de massa |
| Aceite | Origem, referência, autoridade, ação, condição, resultado confirmado e qual passo comprova cada resultado |
| Contexto | Persona, app solicitado, app observado, rota efetiva, pré-condições e escopo de escrita |
| Execução | PO e métodos, elementos, passos ordenados, asserções, timeouts e dependências reais |
| Dados | Estratégia da fábrica, placeholders, marcador de propriedade, fase do lote, pendências e recuperação |
| Resultado | Impactados, selecionados, excluídos, planejados, observados, aprovados, falhas, causa sanitizada, limpeza e código de saída |

**Compatibilidade.** Ler catálogos antigos sem `appContexts` como cenário único. Preservar `[ID]` para specs antigos e `[ID][app]` para os novos até haver uma migração explícita. Manter os globs smoke e regression existentes. Tratar manifestos antigos com evidência insuficiente como recuperação pendente. Reusar o staging do build e a proteção transacional de Apex. O simulador `test/fake-sf.js` precisa representar os novos estados de falha e diferenciar confirmação de ausência de resposta.

**Diagnóstico desejado.** Para investigar uma execução, obter em uma consulta a etapa da falha, ID lógico, app e persona, ação, categoria, evidência segura, pendências e próxima ação. Começar por `report --failures`, aprofundar no relatório completo e consultar um trecho do live quando necessário. Separar erros de dados, teste, infraestrutura, possível defeito de aplicação e causa desconhecida. Registrar falha do logger sem impedir limpeza de massa.

## 6. Evidências locais e plano de validação

### O que a revisão executou

| Operação | Resultado observado |
|---|---|
| Git, instruções, módulos, exemplos, workflow, dependências instaladas e testes | Leitura estática. `git diff --check` não apontou problemas na revisão |
| Descoberta com configuração de exemplo e cache desligado | 82 arquivos na primeira revisão e 84 na atualização, 0 componentes, 2 POs, 2 specs e 2 arquivos de harness. Inclui templates e exemplos |
| CLI de planejamento e dry-run do exemplo oficial | Planejamento pronto e geração recusada em `statusTransition` |
| Dry-run com critério oposto ao passo | Quatro artefatos previstos, conforme A01 |
| Planejamento com placeholder em rota específica | Lacuna reproduzida na versão anterior. Mudança local posterior em A06 ainda requer regressão |
| `changed --base HEAD` | No diff revisado, `complete: true`, zero cenários, zero unmapped e alterações compartilhadas ignoradas |
| `npm run release:check` | Falhou na revisão inicial. Passou com código 0 após a atualização concorrente do manifesto |
| Ambiente | Node padrão 25.6.1 fora da faixa. Verificações principais repetidas com Node 24.24.0 compatível. CI fixa 24.22.1 |

A revisão não executou `npm test`, compilação, suites WebdriverIO, autenticação, consultas, DML nem deploy. A contagem de declarações abaixo descreve leitura de código. O resultado das suítes continua em aberto.

### Cobertura encontrada

| Arquivo | Declarações observadas | Comportamentos cobertos no código |
|---|---:|---|
| [test/intake.test.js](test/intake.test.js) | 25 | Prioridade, conflitos, decisões compartilhadas, autorização, rotas e apps |
| [test/evolution.test.js](test/evolution.test.js) | 14 | Avaliação, idempotência, rollback, impacto básico, modelos, cache, HTML, lint e diagnóstico |
| [test/kit.test.js](test/kit.test.js) | 9 | CLI, seleção, fake-sf, relações, cobertura por app, geração de contextos e compilação de exemplo |
| [test/live-log.test.js](test/live-log.test.js) | 2 | Eventos, persistência local e ocultação de ID fictício |
| **Total observado na atualização** | **50** | A revisão original encontrou 49. Foi acrescentado um caso de geração por app |

Os sete exemplos de `examples/evaluations/` verificam decisões do planejador. O `evaluate` compara IDs de perguntas ordenados, prontidão e unicidade. A ordem de prioridade possui teste unitário próprio. A compilação verifica Page Objects. A execução de um spec requer validação adicional.

### Comandos de reprodução somente leitura do projeto

Usar Node 24 compatível, a partir da raiz. Interromper a interpretação ao encontrar um estado diferente e registrar a revisão correspondente. Os exemplos abaixo incluem comandos que falharam durante a revisão.

~~~bash
UTAM_DISABLE_METRICS=1 npm run utam -- plan --input examples/intake.json --answers examples/intake-answers.json --questions-only
UTAM_DISABLE_METRICS=1 npm run utam -- generate-plan --input examples/intake.json --answers examples/intake-answers.json --dry-run
UTAM_DISABLE_METRICS=1 npm run utam -- changed --base HEAD
npm run release:check
~~~

Para reproduzir A01, salvar o JSON do item em arquivo temporário fora do repositório e passar seu caminho a `generate-plan --input CAMINHO --dry-run`. Para A06, usar a mesma base com modo `execute`, alias sintético apenas no JSON do planejador, remover `route` e `steps` e incluir `"appContexts":["Sales"]` e `"routes":{"Sales":"/lightning/r/Account/{{accountId}}/view"}`. Rodar somente `plan`. O resultado esperado após correção exige massa e autorização.

### Comandos para a futura implementação local

O CI atual executa as seis primeiras operações abaixo em Ubuntu com Node 24.22.1. Usar cópia de desenvolvimento preparada para gravações. `npm ci` reinstala as dependências. Os testes usam arquivos temporários e alguns comandos gravam cache, métricas ou saídas compiladas. Remover variáveis externas apontando a projetos reais do ambiente isolado. Garantir que o simulador intercepte todo acesso Salesforce dos testes.

~~~bash
npm ci
npm test
npm run compile
npm run release:check
npm run evaluate
node bin/utam-kit.js selectors --strict
git diff --check
git status --short
~~~

Para isolar regressões, executar `node --test test/kit.test.js`, `node --test test/intake.test.js`, `node --test test/evolution.test.js` ou `node --test test/live-log.test.js` conforme os arquivos alterados. Incluir os testes novos na execução completa. Comparar o resultado anterior e posterior de cada falha. No CI, escolher uma revisão Git de comparação disponível para avaliar mudanças de PR. `HEAD` em checkout limpo pode representar um diff vazio.

### Matriz mínima de regressão local

| Prioridade | IDs | Estímulo | Evidência de aprovação |
|---|---|---|---|
| P0 | C01 | Filho de outra origem sob o mesmo pai | Nenhuma remoção direta ou indireta do terceiro |
| P0 | C02, A02 | Exceção no setup com spec independente de dados | Zero navegação, falha preservada, código diferente de zero |
| P0 | A05 | Ambiente recusado sem fábrica ou persona divergente | Acesso bloqueado antes da ação |
| P0 | M02, M03 | Interrupção depois de criar e entre lotes de exclusão | Recuperação repetível com evidência dos registros próprios |
| P0 | A07 | Segredos fictícios em campos, erro e título | Ausência em todos os canais de saída |
| P0 | A01, M05 | Aceite e passo opostos nos dois geradores | Erro identificável antes da escrita |
| P0 | A02, M04 | Navegador indisponível e falha técnica em espera | Causa técnica preservada, sem aprovação |
| P1 | A03, A04 | Mudança isolada de case ou PO e impacto smoke + regression | IDs completos e exclusões justificadas |
| P1 | A06 | Rota com placeholder em um app e app efetivo divergente | Massa exigida e cobertura limitada ao contexto comprovado |
| P1 | M01 | Launcher e worker reais em processos separados com navegador simulado | Eventos completos e isolados por execução |
| P1 | M06, M07 | Adoção com catálogo próprio, upgrade e rollback | Dados do consumidor preservados |
| P1 | B01, B02 | Sequência documentada a partir de uma cópia nova | Exemplo gerado, compilado e selecionado |

## 7. Piloto em projeto Salesforce

Escolher um consumidor representativo depois dos testes locais. Registrar projeto técnico, componente, critério de aceite, apps aplicáveis, personas, alias exato da sandbox, autorização para massa e operações de UI, fábrica, estratégia de recuperação e responsáveis. Usar o harness UTAM do projeto. Confirmar acesso humano quando necessário. Manter o piloto restrito às jornadas aprovadas e à massa própria.

| Jornada | Verificação em Lightning | Evidência mínima |
|---|---|---|
| Visibilidade | Condição verdadeira, falsa e mudança de estado após carregamento | Contexto confirmado e contagem de elementos visíveis e ocultos |
| Obrigatoriedade | Campo obrigatório, opcional e condicional, tentativa de salvar vazio | Estado do campo e mensagem correspondente |
| Entrada inválida | Valor inválido, correção e nova tentativa | Mensagem esperada e recuperação |
| Persistência | Alterar, salvar, aguardar confirmação, recarregar e reler | Resultado após a recarga |
| Transição | Estado inicial conhecido, ação permitida, destino e bloqueio quando aplicável | Estado antes e depois e resultado da ação |
| Permissões | Persona autorizada e restrita, com sessão confirmada para cada uma | Acesso ou bloqueio coerente com o critério |
| Vários apps | Repetir a jornada nos contextos suportados | App solicitado e observado, evidência separada por par |
| Massa | Criar dados exclusivos, registrar os filhos da UI e limpar | IDs próprios reconciliados no manifesto protegido e resumo sem IDs sensíveis |
| Recuperação | Interrupção controlada com dados sintéticos e retomada autorizada | Progresso preservado e ausência de resíduos próprios conhecidos |
| Impacto | Comparar alteração conhecida com cenários selecionados | Lista esperada, observada, excluídos e motivos |

Mapear controles, alternativas de filtros e combinações relevantes individualmente quando fizerem parte dos critérios. Em caso de dúvida de propriedade, preservar o registro e documentar a pendência. Usar `report --failures` como primeiro diagnóstico, `report` para cobertura completa, `live --follow` para uma execução ativa e `report --html` apenas em diretório permitido. Tratar autenticação, permissões, automações da org, comportamento do app e limpeza real como evidências específicas do piloto.

## 8. Encerramento e próxima passagem de contexto

### Organização sugerida

A sessão responsável coordena o escopo e mantém a rastreabilidade por ID. Para uma demanda Worklab, seguir o roteamento local vigente de análise, desenvolvimento, QA e revisão independente. Alocar o especialista UTAM às interfaces entre WDIO, Page Objects e Lightning. A implementação e a revisão devem referenciar a mesma revisão e descrever o que foi exercitado.

Na conversa original, a sugestão de modelos foi Astra 6.3 com raciocínio alto para arquitetura e revisão, extra alto para riscos críticos, e Sol 6.2 alto para implementação corrente e testes. Essa preferência é opcional. Conferir a disponibilidade e o roteamento da sessão que assumir o trabalho.

### Critérios de encerramento por entrega

- [x] Relacionar cada achado ao estado atual, arquivos, regressão e resultado. Separar correção já presente, correção implementada, validada localmente, validada em org e pendência.
- [x] Identificar diferenças de configuração, compatibilidade e migração antes de atualizar consumidores. Para reverter, preservar os dados do projeto e os manifestos ainda necessários à recuperação. O rollback do kit restaura arquivos e não desfaz efeitos Salesforce.
- [ ] Registrar resultados dos testes, compilação, avaliações, lint, integridade do manifesto e revisão independente. Descrever falhas preexistentes e as introduzidas pelo lote.
- [ ] Conferir que a entrega inclui os arquivos novos necessários, que o estado local sensível ficou fora do Git e que o diff contém somente as alterações pretendidas.
- [x] Manter bloqueios críticos e lacunas do piloto explícitos. Se existir uma demanda formal, apontar os artefatos e o relatório de fechamento correspondentes.

### Modelo de registro para retomar depois de cada lote

~~~markdown
## Lote e revisão

- Repositório, branch, HEAD e alterações locais relevantes
- Objetivo e IDs tratados
- Correções preexistentes confirmadas
- Arquivos alterados e decisões de compatibilidade

| ID | Estado | Reprodução anterior | Evidência depois da mudança | Risco pendente |
|---|---|---|---|---|

## Verificações

| Comando ou cenário | Ambiente | Resultado e código | Evidência segura |
|---|---|---|---|

## Continuidade

- Bloqueios, motivo e operação afetada
- Situação da massa e caminho protegido do manifesto, se aplicável
- Procedimento de reversão
- Próximo ID, arquivo, função e critério de aceite
~~~

**Primeira ação de implementação** — reproduzir C01 em `test/kit.test.js` com um filho reassociado ao mesmo pai sintético e C02 com uma falha de preparação diante do launcher. Esses dois casos delimitam as proteções de dados e execução antes das demais mudanças.
## Estabilização para adoção, versão 1.3.0, 30/12/2026

Base `b4d4507`. A versão candidata está na árvore de trabalho, ainda sem commit. Inclua no commit os sete arquivos novos: `.npmrc`, `lib/assemble.js`, `lib/check.js`, `lib/identity.js`, `lib/load-check.js`, `lib/node-version.js` e `test/adoption.test.js`. Sem eles, `git archive` gera uma cópia incompleta e o passo novo da CI falha. A revisão aprovada é a rev10, de fingerprint `c3c2dac20f4764a8`. Claude Opus aprovou a rev9 e o Codex aprovou a rev10. Ele é o sha256 de `git diff HEAD -- . ':!REVISAO-UTAM.md'` mais o conteúdo dos arquivos não rastreados.

| ID | Problema | Correção |
|---|---|---|
| K1, R1–R3, R9–R11 | O `click()` do UTAM troca, sem aviso, um clique interceptado por um clique via JavaScript. No piloto, a barra de utilitários cobria o "Edit Description" | O executor genérico rola o alvo com o `scrollIntoView` do DOM, confere se outro elemento cobre o ponto do clique e usa o clique nativo. Só repete em elemento básico do UTAM, dentro do prazo único `timeoutMs`. Métodos compostos rodam uma vez. Criou as categorias `click-intercepted` e `not-interactable` |
| R12–R21 | HTML do driver chegava ao console, ao live log e ao relatório | `clean()` neutraliza HTML em passada linear. O launcher junta no máximo 10 linhas de um atributo aberto. A categoria vem da mensagem limpa |
| F1, F2, F8, F10, N2 | Faltava um modo suportado para consumidor em repositório separado | Novo `assemble`. Ele copia os arquivos do manifesto conferindo os hashes, acrescenta os do consumidor e grava a config com permissão 0600. Também compila, roda `check` e grava a origem. Exclui `.env*`, `.npmrc`, chaves e certificados. A documentação descreve três layouts |
| F4, R4, N3 | Não havia como provar a versão em uso | `version` informa a versão, o digest do manifesto e o estado dos arquivos. Também confere os digests do consumidor, das configs e dos Page Objects compilados. Sai com código 1 quando há divergência |
| F5, F6, F7, F15 | `upgrade` podia rebaixar a versão sem aviso, saía com código 0 em conflito e não validava cenários | O `upgrade` recusa downgrade, sai com código diferente de zero em conflito e roda `check` no alvo. `check` é um comando offline. O rollback repetido é idempotente |
| N1, R19, R22–R28 | Com `UTAM_PROJECT_CONFIG` externo, `run` chamava `sf` e o navegador antes de falhar | Com o runner padrão, o preflight carrega cada spec em um processo filho, sem `SF_*`, sem rede e com prazo de 5 s. Só recusa quando falta um módulo pedido por arquivo do projeto, e isso acontece antes de `sf`, da fábrica e do WebDriver. Com runner próprio, a conferência não roda e a carga fica com esse runner |
| X1, X2 | O rollback do `assemble` apagava o destino inteiro. A conferência de carga ignorava helpers do consumidor em `lib/` | A montagem é feita em uma pasta temporária e publicada com `rename` só se o destino continuar vazio. Só os caminhos do manifesto contam como arquivos do kit |
| F3, F9, F11–F14, R5–R8 | `selectors` lia o `src` do kit. A config local não era ignorada pelo Git. `init` ignorava `UTAM_PROJECT_CONFIG`. Node 25 era aceito | `selectors` segue a config. `utam.project.json` entrou no `.gitignore`. `init` respeita `UTAM_PROJECT_CONFIG`. A versão do Node passa a ser conferida pela guarda na CLI e pelo `.npmrc`. O `assemble` recusa links simbólicos. A CI roda `version`, `check` e um smoke de `assemble` |

**Local, Node 24.24.0.** 144/144 testes. `compile`, `evaluate`, `selectors --strict`, `release:check --strict`, `check` e `version` terminaram com código 0. Também terminaram com código 0 os 12 passos do README em uma cópia limpa. A CI foi simulada com Node 24.22.1 no macOS. A CI remota não foi executada.

**Piloto em `pocseguros`, montado com `assemble`, sem alterar o piloto.**

| Execução | Kit | Resultado |
|---|---|---|
| Linha de base: smoke e regression | 1.2.0, `b4d4507`, `montar.js` | 2/2 e 6/6, código 0, limpeza concluída, sem resíduos. Dois cliques interceptados |
| Regression em cada revisão intermediária | 1.3.0, da rev1 à rev9 | Sempre 6/6, código 0, limpeza concluída, sem resíduos e nenhum clique interceptado |
| Smoke e regression, duas sessões independentes | 1.3.0, rev10 | 2/2 e 6/6 nas duas, código 0, limpeza concluída, sem resíduos, nenhum HTML nos logs |

**Patch proposto para o piloto, aprovado e ainda não aplicado.** Ele remove o `montar.js` e passa o README a usar `assemble`. Aplique só depois do commit do kit 1.3.0.

**Riscos e pendências não bloqueantes.**
- R29: um SIGTERM durante a conferência de um spec em laço infinito deixa o processo filho órfão.
- Com runner próprio, a conferência de carga não roda.
- Um `require` dentro de `describe` não é conferido.
- `wdio run` chamado diretamente cria massa antes de falhar no layout 3. A documentação orienta a usar `npm run utam -- run`.
- Click e set de Page Object próprio mantêm o fallback JavaScript do UTAM.
- Windows e CI remota não foram exercitados.
- Restam 29 alertas do `npm audit` em dependências de desenvolvimento.

## Estabilização para uso, versão 1.4.0

Base `8ae3b26`. A versão candidata está na árvore de trabalho, ainda sem commit. Inclua no commit os arquivos novos: `lib/explore.js`, `lib/rest-request.js`, `test/dependencias.test.js`, `test/executor.test.js`, `test/fake-fetch.js`, `test/geracao.test.js`, `test/massa.test.js`, `test/operacao.test.js` e `test/posix.js`. A revisão foi feita pelo Codex (`gpt-6.2-sol`) em quatro rodadas. Não houve APPROVED formal, porque o limite do Codex se esgotou: a quarta rodada não apontou bloqueante em REST-02 e EXP-01, e os demais achados foram confirmados como resolvidos na terceira. O fingerprint da revisão final validada é `298e574d95a7233b`, pela mesma fórmula da 1.3.0, sem este arquivo.

| ID | Problema | Correção |
|---|---|---|
| 1 | O relatório não dizia o que a limpeza apagou | `cleanupSummary` no relatório, HTML, log ao vivo e `cleanup` conta por objeto os registros encontrados, excluídos e preservados, sem IDs, inclusive filhos de `cleanupRelations` |
| 2 | Interrupção com massa virava `cleanup-failed` sem causa, e `cleanup --run` exigia o prefixo | Estado `cleanup-pending`, com motivo e comando em `recovery`. `cleanup --run` aceita o ID com ou sem `utam-` e lista os manifestos pendentes |
| 3 | Uma massa por execução deixava um cenário afetar os seguintes | `fixtureScope` (`run` ou `scenario`) e `fixtureGroup` separam a massa sob o mesmo manifesto. Há aviso quando transição ou persistência usa registro compartilhado |
| 4 | `record` não provava ausência de gravação, não lia filhos e não interpolava | `expectUnchanged`, consulta a filhos por `parent` e `expectCount`, e `{{run}}` e `{{fixture.chave}}` nos valores esperados e no `set` |
| 5 | A massa nascia com o usuário da persona e não havia aviso de bypass | `fixtureOrgAlias` e alias por persona em `personas`, na mesma sandbox. O preflight emite o aviso `privileged-user`, com os nomes de `validationBypass` |
| 6 | Descobrir seletores custava várias execuções | Comando `explore --route`, com massa própria quando a rota pede e limpeza no fim |
| 7 | Ações do executor não cobriam texto parcial, checkbox SLDS nem diálogo nativo | `contains`, `match`, `check`, `uncheck` e `dialog` com `accept` ou `dismiss`, além do diagnóstico "presente, mas invisível" |
| 8 | Faltavam modelos e regeneração | Modelos `invalidRecovery` e `requiredOnSave`, `verifiedValue`, `component` na regra e `generate-plan --replace` |
| 9 | `plan` não mostrava a proposta nem os elementos ausentes | A pergunta mostra a proposta com fonte e authority, e `tasks` lista métodos e bindings ausentes |
| 10 | `run --scenario` sem `--suite` caía em smoke e falhava sem explicar | A suíte é inferida pelo catálogo, e o erro cita a usada e as disponíveis |
| 11 | `changed` no layout 2 exigia Git na cópia | Compara no repositório do consumidor desde o commit da montagem. Divergência entre consumidor e cópia aparece em `gaps` |
| 12 | Não havia variantes de massa por cenário | `fixtureParams` chega à fábrica em `ctx.params` e separa a massa |
| 13 | Specs próprios não atravessavam o shadow sintético | `lib/utam-component` exporta `loadComponent`, `alignShadowRoot`, `queryShadow` e `nativeClick` |
| 14 | Ensaiar a recuperação dependia de matar o processo na hora certa | `run --stop-after-fixtures`, seguido de `cleanup --run`. Os roteiros estão em `docs/fixtures.md` e `docs/intake.md` |
| 15 | O DML por Apex anônimo ficava cego quando a org atingia o limite diário de logs | A massa usa REST composite e consultas na mesma sessão autenticada |
| 16 | Riscos deixados pela 1.3.0 e dependências | A conferência de carga encerra a árvore de processos e entra em `describe`. A CI ganhou matriz com Windows. Overrides do npm reduzem o `npm audit` de 29 para 12 alertas |

**Achados da revisão Codex, corrigidos.**

| ID | Problema | Correção |
|---|---|---|
| A1-01 | A conferência de carga deixava um processo neto vivo após o sinal | O grupo de processos inteiro é encerrado no sinal e no timeout |
| A1-02 | Arquivo que existia só na cópia montada resultava em `complete: true` | `changed` compara a união dos arquivos do consumidor e da cópia, com as exclusões do `assemble` |
| A1-03 | Criação sem confirmação e compensação falha tinham a mesma marca | Criação incerta vira `cleanup-pending`. Compensação que falhou vira `cleanup-failed`, no launcher e no WDIO |
| A2-01 | A recuperação conferia só `fixtureOrgAlias` e podia chegar ao delete com `orgAlias` em outra sandbox | Os dois aliases são conferidos contra o `orgId` do manifesto antes de qualquer DML |
| A2-02 | O resumo contava um só de dois filhos quando um era alheio | Conta todos os filhos observados, sem promovê-los a propriedade do manifesto |
| B1-01 | `match` aceitava valor errado para o aceite | A regex é lida token a token, o aceite precisa ser uma sequência de literais obrigatórios e padrão que aceita vazio é recusado |
| B2-01 | Os modelos novos aceitavam reler outro campo, direção invertida de `aria-required` e releitura do valor antigo | Edição, releitura e consulta ficam presas ao mesmo campo, só de não obrigatório para obrigatório. O `saved` aprovado fica no catálogo e é revalidado |
| B2-02 | `verifiedValue` se perdia na geração e o case adulterado passava | Persiste no catálogo. Sem ele, o aceite exige `true` |
| B2-03 | `generate-plan --replace` de outro plano tomava um ID registrado | Outro plano não escreve em ID alheio, e entrada sem registro não ganha dono |
| REST-01 | A guarda de org e o DML resolviam o alias em subprocessos distintos | Uma sessão única para guarda, consultas de propriedade, `queryAll` e DML, com o token só em memória e passado por stdin |
| REST-02 | O CLI 2.136.8 ou posterior oculta o token em `sf org display` | Token por `sf org auth show-access-token`, com fallback ao visível. A org do token precisa ser a mesma do display |
| EXP-01 | `explore` gravava nomes e valores da tela | Por padrão grava só o nome do atributo. Valor só para API name do describe da rota ou componente `lightning-`, `c-`, `force-` ou `records-`. `--match` grava só o caminho. `--object` soma objetos ao describe, e a saída avisa quando um valor foi omitido |

**Local.** 197/197 testes. A instalação limpa pelos 12 passos do README terminou sem erro. Manifesto `bbe690ef67b241f342439877bed04054400a5d706d17e095ceeb5e0b37a78b53`, fingerprint da árvore `4f0cbaa7f7b5b2ba` (mesma fórmula da 1.3.0, sem este arquivo).

**Piloto em `pocseguros`.** Regressão 9/9 com `fixtureScope` `run` e `scenario`, `explore`, recuperação com `run --stop-after-fixtures` e `cleanup --run`, e smoke em sessão independente. `explore --object OpportunityLineItem` entregou `lightning-output-field[data-id="Quantidade_de_Vidas__c"]` sem dados de registro. Não ficaram resíduos e nenhum log trouxe token.

**Riscos e pendências não bloqueantes.**
- Windows é coberto pela CI remota, que passou no Ubuntu e no Windows (PR #3). Os testes com o `sf` simulado são ignorados no Windows, então execução real contra org nessa plataforma não foi feita.
- `org auth show-access-token` só foi exercitado com CLI simulado. O CLI local é o 2.111.7.
- Proxy corporativo não foi testado.
- Não havia persona restrita disponível para o piloto.
- Restam 12 alertas `high` do `npm audit`, todos de `domutils`. A migração para o WDIO 10 foi avaliada e adiada.
- `explore` grava rótulos de campos.
- `ctx.run` é igual em todos os grupos de massa.
- Um smoke perdeu a sessão do Chrome (`invalid session id`) enquanto outro Chrome local rodava testes, e o WebdriverIO ficou parado até a interrupção manual. A execução terminou em `cleanup-pending` e `cleanup --run` removeu a massa. Repetido sozinho, passou.
- A revisão Codex (gpt-6.2-sol, 4 rodadas) confirmou todos os achados resolvidos, mas não emitiu APPROVED formal porque o limite de uso acabou.
