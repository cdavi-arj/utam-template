# Massa gerenciada

Configure o caminho de uma fábrica CommonJS em `fixtureFactory` e habilite `allowDataWrites` apenas na sandbox autorizada. A criação e a limpeza usam a API REST com a sessão que o Salesforce CLI já tem para o alias, com as permissões desse usuário. A conta precisa de acesso à API e de permissão para consultar, criar e excluir os registros. Regras de atribuição automática não são acionadas.

Cada preparação ou limpeza obtém a sessão uma vez e a usa nas conferências da org, nas consultas de propriedade e nas gravações. Se o alias passar a apontar para outra org no meio da operação, o destino não muda. O token vem de `sf org auth show-access-token` ou, nas versões do CLI sem esse comando, de `sf org display`. Ele fica só em memória. O kit confirma o ID e o indicador de sandbox antes de cada lote e para se a sessão faltar ou expirar. O kit não usa Apex anônimo e não depende dos logs de depuração, que deixam de sair quando a org atinge o limite diário.

A exclusão conta como feita quando a API confirma o item ou quando o registro aparece na lixeira. Um registro que não é encontrado nem na lixeira fica sem confirmação e mantém o manifesto.

Ações pela interface têm autorização separada em `allowUiWrites`.

## Fábrica e propriedade

Copie `fixtures/example.js` com outro nome. Exporte `create(ctx)` síncrona e devolva um objeto JSON com as chaves referenciadas nas rotas, como `accountId` para `{{accountId}}`. O contexto oferece `run`, `selection`, `query(soql)`, `create(objeto, campos)` e `createMany(objeto, lista)`. Use registros sintéticos e não devolva credenciais nem valores pessoais.

Cada lote de até 50 registros tem uma intenção gravada antes do envio e IDs confirmados depois. Para permitir reconciliação, use em **todas** as linhas do lote um mesmo campo pesquisável cujo valor seja exatamente `ctx.run`. Um prefixo ou sufixo adicional impede essa recuperação. Escolha um marcador exclusivo e que a automação preserve.

~~~js
exports.create = ctx => {
  const accountId = ctx.create('Account', { Name: ctx.run });
  return {
    accountId,
    cleanupRelations: [{
      object: 'Opportunity', parentField: 'AccountId',
      markerField: 'TestRun__c', parentIds: [accountId],
      children: [{
        object: 'OpportunityLineItem', parentField: 'OpportunityId',
        markerField: 'TestRun__c'
      }]
    }]
  };
};
~~~

O campo `TestRun__c` é ilustrativo. A UI ou automação do consumidor precisa gravar o mesmo marcador em cada descendente criado fora da fábrica. Declare apenas relações reais. A raiz deve pertencer ao manifesto. A limpeza valida a árvore declarada antes de apagar, registra os descendentes comprovados e processa os lotes em ordem inversa. Um filho sem ID próprio conhecido e sem marcador exato bloqueia inclusive a remoção do pai. Manifestos legados com relações sem marcador exigem revisão.

Quando a UI cria filhos exclusivos de um pai sintético recém-criado e não oferece campo de marcador, declare `ownership: 'parent'` no lugar de `markerField`. A limpeza confere o vínculo retornado com o pai da execução e compara `CreatedDate`. Um filho mais antigo que o pai sintético já existia, foi reassociado e bloqueia a limpeza da árvore inteira. Os objetos da relação precisam expor `CreatedDate` e cada relação desse tipo aceita um só objeto pai. A data não identifica um registro de terceiros criado durante a execução. Use essa opção somente para relações em que todo filho do pai sintético pertence ao teste. A opção pode ser aplicada a cada nível da árvore. Não combine `ownership` com `markerField` na mesma relação. A árvore inteira é conferida antes da primeira consulta e, se houver combinação ambígua, nada é excluído e o manifesto é preservado.

Quando só um registro específico é esperado, acrescente `sameAsParent` com pares de campo do filho e campo do pai. Por exemplo, `{ UserId: 'CreatedById' }` aceita só o membro que é o usuário criador do pai. Um valor diferente ou ausente bloqueia a limpeza da árvore inteira, sem exclusões.

Se nenhum campo guarda o marcador e a exclusividade não tem evidência, declare `ownership: 'unproven'`. Qualquer registro encontrado nessa relação bloqueia a limpeza inteira para revisão. Sem registros, a limpeza continua.

Confira permissões de leitura, relacionamentos em cascata, automações assíncronas e vínculos que podem mudar entre a consulta e o DML. A proteção depende das relações declaradas e visíveis. Se a propriedade dos dados não puder ser comprovada, suspenda a limpeza automática e investigue com o responsável pelo projeto.

## Massa por grupo e variantes

Por padrão, todos os cenários da execução dividem a mesma massa. Quando um deles muda o estado de um registro, separe:

- `"fixtureScope": "scenario"` em `utam.project.json` cria uma massa para cada cenário. O padrão é `"run"`.
- `"fixtureGroup": "fechamento"` no catálogo ou no case cria uma massa para os cenários com o mesmo nome de grupo e vale mais que `fixtureScope`.
- `"fixtureParams": { "industry": "Banking" }` no catálogo ou no case chega à fábrica em `ctx.params`. Cenários com parâmetros diferentes recebem massas diferentes, inclusive dentro do mesmo grupo.

~~~json
{ "id": "contaBanco", "spec": "specs/conta.spec.js", "fixtureParams": { "industry": "Banking" } }
~~~

### Fábrica por caso

Um cenário pode usar outra fábrica com `"fixtureFactory": "fixtures/vg.js"` no catálogo ou no case. A `fixtureFactory` da configuração continua sendo o padrão do projeto e precisa existir. Cada fábrica forma um grupo próprio, e todos os grupos ficam no mesmo manifesto e saem na mesma limpeza.

~~~json
{ "fixtureFactory": "fixtures/vg.js", "fixtureParams": { "product": "Vida em Grupo" } }
~~~

O caminho é relativo ao projeto, termina em `.js`, `.cjs` ou `.ts` e não pode sair da pasta. Como a fábrica padrão, ele é carregado como código: revise-o como qualquer arquivo do projeto. Uma mudança numa fábrica conta, no `changed`, como mudança compartilhada.

A fábrica roda uma vez por massa. `ctx.group` traz o nome do grupo, o ID do cenário no escopo `scenario` ou `null`. Sem parâmetros, `ctx.params` é `{}`. `fixtures/example.js` mostra o uso. `ctx.run` é igual em todas as massas, porque um único manifesto cobre a execução. Se uma regra de duplicidade recusar nomes iguais, guarde o marcador em outro campo e diferencie o nome com `ctx.group`. Se catálogo e case informarem valores diferentes, a execução é recusada.

Cada teste recebe a massa do cenário indicado no título. Em specs próprios, leia a massa dentro do `it`, não em `beforeAll` ou `beforeEach`. Um cenário com vários apps usa a mesma massa em todos eles.

O log ao vivo e `warnings` no relatório avisam quando um cenário de transição ou persistência usa um registro que outro cenário da execução também usa. O aviso compara as chaves das rotas e dos passos `record`. Um spec sem case conta como uso possível.

## Quem cria a massa

`fixtureOrgAlias` define o login que cria, consulta e limpa a massa. Sem ele, vale `orgAlias`. Use-o quando a sessão for de um usuário restrito, que não deve ser criador dos registros. Os aliases precisam apontar para a mesma sandbox. A limpeza confere os dois aliases contra a org do manifesto antes de excluir. O manifesto guarda o alias da criação e a limpeza recusa outro, então limpe as execuções pendentes antes de mudar essa configuração.

## Resumo da limpeza

`cleanupSummary` no relatório, o HTML, o log ao vivo e o comando `cleanup` mostram, por objeto, quantos registros foram encontrados, excluídos e preservados, sem IDs. A contagem inclui os filhos de `cleanupRelations`. Preservado é todo registro encontrado cuja exclusão não foi confirmada, inclusive os descendentes que bloquearam a limpeza por falta de prova de propriedade. Eles entram só na contagem e nunca no manifesto.

Se a criação ficou sem confirmação, nenhuma limpeza foi tentada e o estado é `cleanup-pending`. Se a compensação foi tentada e falhou, é `cleanup-failed`.

## Retomar uma execução

1. Consulte `npm run utam -- report --failures`. `cleanup-pending` indica que a execução parou antes da limpeza, e `recovery.command` traz o comando. `cleanup-failed` indica que a limpeza rodou e falhou. O ID do relatório tem 24 caracteres hexadecimais, e o da massa é o mesmo com `utam-` na frente.
2. Preserve o manifesto e o arquivo de dados. Confirme que a execução parou, que o alias e a org são os mesmos e que continua autorizada a escrita. Execute `npm run utam -- cleanup --run "$ID"`, com ou sem o prefixo `utam-`. Um ID sem manifesto é recusado e a mensagem lista os pendentes. Esse comando faz DML.
3. A retomada mantém o histórico de propriedade separado dos lotes pendentes. Se houve perda da resposta de criação, a consulta pelo marcador precisa retornar exatamente a quantidade de novos IDs prevista. Ausência de marcador, contagem ambígua ou exclusão sem confirmação deixam o manifesto disponível para reconciliação manual. Não apague os arquivos locais nem refaça a carga para contornar o bloqueio.
4. Após a limpeza, confirme a ausência de resíduos na sandbox. O relatório original registra o desfecho daquela tentativa. Uma recuperação posterior deve ter evidência própria.

### Ensaiar a recuperação

Na sandbox autorizada, o roteiro abaixo cria a massa, grava o manifesto e para sem abrir o navegador, no mesmo estado de uma interrupção. O primeiro comando termina com código 1.

~~~bash
npm run utam -- run --scenario meuCenario --stop-after-fixtures
npm run utam -- report
npm run utam -- cleanup --run "$ID"
~~~

Exige `fixtureFactory` e `allowDataWrites`. O ensaio não cobre registros criados pela tela.
