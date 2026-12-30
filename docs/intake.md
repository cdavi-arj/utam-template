# Perguntas para desenhar cenários

O comando plan organiza decisões de negócio antes da geração. Ele não acessa Salesforce nem conversa diretamente com o usuário. O agente reúne o contexto, executa o comando e apresenta as perguntas retornadas.

~~~bash
npm run utam -- plan --input examples/intake.json --questions-only
npm run utam -- plan --input examples/intake.json --answers examples/intake-answers.json --questions-only
~~~

## Entrada

O contexto JSON aceita os seguintes campos.

- `scope` e `mode` com `plan`, `generate` ou `execute`. O modo padrão é `plan`.
- `orgAlias` e `allowDataWrites` quando conhecidos e explicitamente autorizados. A execução com registros exige autorização de massa. Informe allowUiWrites separadamente para ações de interface com escrita.
- `fixtureStrategy` com o caminho de uma fábrica existente. Sem fábrica, o agente recebe uma tarefa técnica.
- `source` em cada regra com a referência do critério ou, para `authority: "user"`, a frase ou mensagem que a confirma. Uma regra do usuário sem fonte volta como pergunta e não fica pronta.
- `rules` com ID único, tipo, ação, resultado esperado, prioridade, origem e autoridade da regra.
- `appContexts` no nível de entrada ou da regra para registrar os apps cobertos. Uma regra pode sobrescrever a lista global.
- Para geração ou execução, inclua `route` e `pageObject` ou `selectors` com `root` e `content`. Se cada app tiver uma rota diferente, use `routes` mapeada pela chave de `appContexts`.

Tipos disponíveis são `text`, `visibility`, `required`, `invalid`, `persistence`, `transition` e `permission`. Uma regra pode informar `condition`, `input`, `from`, `to` ou `persona` conforme o tipo. Use `recordRequired` quando o cenário exigir um registro.

A autoridade pode ser `user`, `acceptance` ou `code`. Um resultado encontrado apenas no código precisa de confirmação de negócio. Use `conflict: true` quando houver fontes conflitantes. `observed` pode resumir o comportamento atual em linguagem de negócio.

Use `decisionKey` e `decisionLabel` para regras que dependem da mesma decisão. Compartilhe a chave apenas quando uma única resposta resolver todas elas.

O exemplo abaixo depende do Page Object compilado e de uma fábrica do consumidor.

~~~json
{
  "scope": "Consulta de oportunidade",
  "mode": "generate",
  "fixtureStrategy": "./fixtures/opportunity.js",
  "appContexts": ["SalesApp", "OpsApp"],
  "rules": [{
    "id": "opportunityStatus",
    "kind": "text",
    "action": "abrir a oportunidade",
    "expected": "Em andamento",
    "authority": "acceptance",
    "source": "AC-12",
    "routes": {
      "SalesApp": "/lightning/app/SalesAppId/r/Opportunity/{{recordId}}/view",
      "OpsApp": "/lightning/app/OpsAppId/r/Opportunity/{{recordId}}/view"
    },
    "pageObject": "pageObjects/opportunity"
  }]
}
~~~

Rotas e Page Objects precisam ser confirmados por app. Uma rota global pode ser usada quando o projeto confirmar que é a mesma nos contextos listados.

## Rodadas

O resultado traz até três perguntas por padrão, ordenadas por prioridade. Ajuste com `--limit`. `--questions-only` reduz o retorno para perguntas, pendências e tarefas técnicas.

O agente apresenta as perguntas em linguagem natural. Registre respostas explícitas em um JSON de chaves iguais aos IDs retornados.

~~~json
{
  "orgAlias": "minha-sandbox",
  "allowDataWrites": true,
  "allowUiWrites": true,
  "rules.fieldVisibility.expected": "visible",
  "fixtureStrategy": "./fixtures/example.js"
}
~~~

Use `--answers arquivo.json` na próxima rodada. Para respostas compartilhadas, a chave usa `decisions.<chave>.expected`. Use `null` ou `unknown` quando a decisão continuar desconhecida. A pendência permanece sem repetir automaticamente a pergunta.

Para uma resposta livre sobre comportamento, transforme a resposta em uma regra estruturada com sua origem. Tarefas de busca de seletores e criação de fábricas são trabalho do agente.

## Limites

O resultado `ready` indica contexto suficiente para o plano informado. Não comprova execução nem valida o alias na org. A verificação da sandbox continua no executor.

## Contrato para geração

Depois de resolver as perguntas, execute sem `--questions-only`. Cada cenário retorna `effective` com ação, resultado, condições, rota e outros dados resolvidos. Use esse contrato para gerar os specs. `expectedSource` e `expectedReference` registram a origem da confirmação.

Para visibilidade, use `visible`, `hidden` ou `conditional`. O agente também aceita os rótulos em português. Uma resposta condicional exige `visibilityCondition`. Valores desconhecidos permanecem pendentes.


Para geração, use um caminho de Page Object a partir da raiz do kit, ou seletores. Para visibilidade inicial explícita, use `initialState` com valor verdadeiro. Em verificações condicionais declare passos e `resultStep`. O dry-run aplica o [contrato executável](scenarios.md). Um placeholder em qualquer rota requer estratégia de massa, inclusive quando está apenas na rota do último app. As respostas ilustrativas não concedem autorização de execução nem alteram a configuração do runner.
