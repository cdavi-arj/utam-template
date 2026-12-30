# Incorporar em outro projeto

## Preparar

Copie o kit para uma pasta como `.utam-kit`, excluindo `.git`, `node_modules`, `.utam-state`, `.env*`, `pageObjects` compilados e configuração local. Execute `npm ci` e `npm run utam -- init --project-root ..` na pasta do kit. Confirme a chave técnica do projeto separadamente de comunidade, cliente e marca. O arquivo `scenarios.json` passa a ser o catálogo do projeto depois da adoção; atualizações do template não o substituem.

Também é possível manter o kit separado e apontar `UTAM_PROJECT_CONFIG` para a configuração do projeto. Use um caminho absoluto em CI. Caminhos de specs, fábrica, appObserver, projectRoot e catálogo são relativos à pasta desse arquivo. runnerConfig é relativo à raiz do kit. Essa opção atende descoberta, impacto e execução. Os dois geradores exigem a configuração na cópia local do kit e catálogo JSON dentro dela. Mantenha os globs compatíveis com specs/*.smoke.spec.js e specs/*.spec.js. Configure `SF_ORG_ALIAS` no ambiente. A configuração inicial bloqueia escrita.

## Descobrir e planejar

Use `inspect --component nome --limit 10` para localizar arquivos .js-meta.xml, fontes .utam.json, specs e configurações do harness. O limite padrão é de 20 itens por grupo. Busque critérios separadamente na documentação e nas demandas do projeto. Descobertas são candidatas; confirme cada rota e regra em código, metadata ou critério de aceite.

Liste os apps e jornadas que entram no escopo. Relacione cada cenário aos apps e personas que realmente o suportam. Diferencie regra de negócio confirmada de comportamento encontrado no código. Pergunte antes de preencher valores obrigatórios sem fonte confiável.

Automação existente pode ajudar a localizar componentes e decisões. Não copie specs, Page Objects, fixtures ou configuração legados sem autorização explícita. Preserve os arquivos existentes até a nova estrutura compilar, executar e ter plano de migração revisado.

## Migrar uma cópia

- Preserve o catálogo, cases, specs, fontes UTAM e fábricas próprias. Remova do catálogo ativo apenas entradas ilustrativas sem spec na suíte, como o antigo exemplo exampleHeader. Compare o dry-run com os arquivos atuais. Migre diferenças de contrato manualmente, sem substituir os critérios do consumidor.
- Revise cenários criados antes destas regras. Transições precisam verificar o estado inicial no mesmo elemento e com a mesma leitura do resultado. Persistências precisam verificar que o sinal está ausente, salvar e marcar com `confirmsSave` o passo que comprova a gravação, antes da recarga. Sem um sinal observado na aplicação, confirme com o passo `record` ou use `pending` com o motivo. Passos `hidden` precisam de um [controle positivo](scenarios.md) na mesma execução. Regras com `authority: "user"` precisam de `source`. Os modelos `transition` e `persistence` receberam os bindings `from`, `success` e `message`. Troque IDs de app fixos nas rotas por `{{config.nome}}` e informe os valores em `routeParams`.
- Revise `cleanupRelations`. Uma relação com `ownership` e `markerField` juntos agora é recusada e o manifesto é preservado. Escolha uma das provas.
- Configure um alias explicitamente autorizado. Se a configuração autorizar escrita e definir orgAlias, SF_ORG_ALIAS deve coincidir. Use expectedOrgId para vincular a configuração a uma sandbox específica. Mantenha nomes de usuários, IDs e configuração privada fora do Git.
- Classifique specs personalizados no catálogo com writes e indique persona quando aplicável. Qualquer click ou set no executor genérico exige allowUiWrites, inclusive cliques de navegação. Revise o código de specs próprios, pois o kit depende da declaração de efeitos nesses arquivos.
- Para massa, reserve fixtures/example.js ao exemplo distribuído e use outro nome para a fábrica real. Revise [marcadores e recuperação](fixtures.md) antes da primeira execução. Faça um piloto autorizado com cada [app e persona](scenarios.md) e confira o relatório e a limpeza.

## Adaptar o runner

O runner padrão usa WebdriverIO. Para runner existente, configure `runnerConfig` e integre os hooks de `lib/fixtures`, `lib/report` e `lib/live-log`. O launcher chama a CLI do WDIO. Preserve UTAM_EXECUTION_ID, UTAM_SELECTION e UTAM_ORG_ID entre os processos, impeça a abertura de workers após falha de preparação e finalize o relatório da mesma execução. Outros runners exigem um adaptador próprio. Verifique os contratos de relatório, massa e limpeza com testes determinísticos antes da primeira execução na org. O `upgrade --target` mostra mudanças, conflitos e arquivos removidos do kit antes de aplicar; revise a lista e mantenha arquivos locais específicos do projeto.

Componentes gerados dentro de shadow roots da Flexipage podem ser carregados com `loadComponent(shell.driver, Page, tag)` de `lib/utam-component`. Use a tag observada na tela e um Page Object com seletor e elementos confirmados. O carregador recusa hosts ambíguos e deixa a interação para o Page Object UTAM.

Copie o agente e a skill para os diretórios correspondentes na raiz do projeto e incorpore somente as instruções úteis de `AGENTS.md`. Inicie com [PROMPT.md](../PROMPT.md). Não copie segredos, cookies, autenticação, HARs ou screenshots sensíveis.
