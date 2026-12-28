# Perguntas para desenhar cenários

O comando plan organiza decisões de negócio antes da geração. Ele não acessa Salesforce nem conversa diretamente com o usuário. O agente reúne o contexto, executa o comando e apresenta as perguntas retornadas.

~~~bash
npm run utam -- plan --input examples/intake.json --questions-only
npm run utam -- plan --input examples/intake.json --answers examples/intake-answers.json --questions-only
~~~

## Entrada

Informe um JSON com:

- `scope` e `mode` com `plan`, `generate` ou `execute`. O modo padrão é `plan`.
- `orgAlias` e `allowDataWrites` quando conhecidos e explicitamente autorizados. A execução com registros exige autorização de massa.
- `fixtureStrategy` com o caminho de uma fábrica existente. Sem fábrica, o agente recebe uma tarefa técnica.
- `rules` com ID único, tipo, ação, resultado esperado, prioridade, origem e autoridade da regra.
- Para geração ou execução, inclua `route` e `pageObject` ou `selectors` com `root` e `content`. Use informações descobertas no projeto.

Tipos disponíveis são `text`, `visibility`, `required`, `invalid`, `persistence`, `transition` e `permission`. Uma regra pode informar `condition`, `input`, `from`, `to` ou `persona` conforme o tipo. Use `recordRequired` quando o cenário exigir um registro.

A autoridade pode ser `user`, `acceptance` ou `code`. Um resultado encontrado apenas no código precisa de confirmação de negócio. Use `conflict: true` quando houver fontes conflitantes. `observed` pode resumir o comportamento atual em linguagem de negócio.

Use `decisionKey` e `decisionLabel` para regras que dependem da mesma decisão. Compartilhe a chave apenas quando uma única resposta resolver todas elas.

## Rodadas

O resultado traz até três perguntas por padrão, ordenadas por prioridade. Ajuste com `--limit`. `--questions-only` reduz o retorno para perguntas, pendências e tarefas técnicas.

O agente apresenta as perguntas em linguagem natural. Registre respostas explícitas em um JSON de chaves iguais aos IDs retornados.

~~~json
{
  "orgAlias": "minha-sandbox",
  "allowDataWrites": true,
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
