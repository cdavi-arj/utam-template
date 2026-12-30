# Massa gerenciada

Configure o caminho de uma fábrica CommonJS em `fixtureFactory` e habilite `allowDataWrites` apenas na sandbox autorizada. A criação e a limpeza usam Apex anônimo com DML em modo de usuário. A conta precisa executar Apex, consultar os objetos e campos usados e criar e excluir os registros. O Apex confirma o ID e o indicador de sandbox na transação. Ações pela interface têm autorização separada em `allowUiWrites`.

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

## Retomar uma execução

1. Consulte `npm run utam -- report --failures`. O ID do relatório tem 24 caracteres hexadecimais. O ID da massa aparece em `fixtureRun` e no início da preparação como `utam-` seguido desse ID. Em execuções antigas confira o ID real em `.utam-state/runs/`.
2. Preserve o manifesto e o arquivo de dados. Confirme que a execução parou, que o alias e a org são os mesmos e que continua autorizada a escrita. Execute `npm run utam -- cleanup --run "$ID_DA_MASSA"` com o identificador completo. Esse comando faz DML.
3. A retomada mantém o histórico de propriedade separado dos lotes pendentes. Se houve perda da resposta de criação, a consulta pelo marcador precisa retornar exatamente a quantidade de novos IDs prevista. Ausência de marcador, contagem ambígua ou exclusão sem confirmação deixam o manifesto disponível para reconciliação manual. Não apague os arquivos locais nem refaça a carga para contornar o bloqueio.
4. Após a limpeza, confirme a ausência de resíduos na sandbox. O relatório original registra o desfecho daquela tentativa. Uma recuperação posterior deve ter evidência própria.
