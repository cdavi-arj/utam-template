# Massa gerenciada

Uma fábrica CommonJS exporta `create(ctx)` de forma síncrona. O contexto oferece `run`, `selection`, `query(soql)`, `create(objeto, campos)` e `createMany(objeto, listaDeCampos)`. A fábrica devolve um objeto JSON com IDs usados pelos specs. Consulte `fixtures/example.js`.

Configure `fixtureFactory` e `allowDataWrites: true` somente para a sandbox autorizada. Os registros são inseridos em lotes de até 50. O Apex verifica a identidade da org e IsSandbox na mesma transação do DML. A escrita usa modo de usuário.

Inclua `ctx.run` em campos pesquisáveis dos registros sintéticos. O manifesto guarda IDs e permite limpeza em ordem inversa. Para recuperar uma execução interrompida, use `npm run utam -- cleanup --run <identificador>` com o mesmo alias e autorização de escrita.

Uma interrupção entre o DML e a gravação do manifesto pode deixar registros sem ID local. Consulte a org pelo identificador da execução e revise as relações antes da limpeza. Automações podem criar registros adicionais fora do manifesto. A fábrica deve prever sua limpeza específica.
