# Cenários

O catálogo `scenarios.json` relaciona ID, componente, origem, resultado esperado e spec. Use `[ID]` no título do teste. A cobertura considera a seleção solicitada e distingue observado de aprovado.

O gerador aceita `--kind` e `--plan caminho.json`. O plano contém `elements`, `steps` e, para permissões, `persona`. Cada elemento usa o formato de elemento UTAM. Consulte os exemplos em `examples/plans/` e revise os seletores.

Quando um cenário cobre vários apps, registre `appContexts` no catálogo e na entrada de `cases/`. O spec gerado executa o caso em cada contexto e usa `routes` quando os caminhos diferem. Dê a cada teste o título `[scenarioId][appContext] ...`; o relatório conta cada par como cobertura separada.

Ações disponíveis são `visible`, `hidden`, `text`, `value`, `attribute`, `click`, `set`, `reload` e `record`. Informe o método do Page Object em `element` e o resultado em `expected` para verificações de texto, valor e atributo. `attribute` também exige `attribute`. Use `timeoutMs` para ajustar a espera. Elementos condicionais devem ser nullable no Page Object.

Para validação negativa, configure entrada inválida, ação e mensagem esperada. Para persistência, salve, verifique a confirmação de gravação, recarregue e confira o valor. Para transições, verifique o estado inicial, execute a ação e verifique o novo estado. A geração e a execução recusam casos fora destas regras.

Na transição, a última verificação do elemento antes do clique final precisa ler o mesmo elemento da mesma forma que o resultado. Para `attribute`, use o mesmo nome de atributo. `visible` e `hidden` contam como a mesma leitura. O valor inicial precisa coincidir com `from`, quando informado, e ser diferente do final.

Na persistência, marque com `"confirmsSave": true` o único passo que comprova a gravação. Ele fica entre o clique de salvar e a primeira recarga e verifica um sinal que só aparece depois de gravar, como a mensagem de sucesso. O botão de salvar, o campo editado, o elemento do resultado e o valor digitado são recusados. Antes do clique, verifique com `hidden` que o sinal ainda não aparece. Depois de `hidden`, a confirmação precisa ser `visible` ou um texto não vazio. Se o sinal já existir na tela, leia o valor anterior do mesmo modo. Escolha um sinal observado na aplicação. O kit confere a estrutura e não sabe se a mensagem escolhida corresponde mesmo à gravação, nem se dois métodos apontam para o mesmo elemento.

Quando a tela não mostra um sinal, use a ação `record` como confirmação. Ela consulta, só para leitura, um campo de um registro criado pela fábrica nesta execução.

~~~json
{ "action": "record", "object": "Account", "record": "accountId", "field": "Description",
  "expected": "UTAM sintético", "confirmsSave": true, "timeoutMs": 20000 }
~~~

`record` é a chave devolvida pela fábrica. O passo fica entre o clique de salvar e a primeira recarga. Informe o mesmo `field` no `set` e na leitura final, com o mesmo valor nos três. O kit confere o campo antes do clique e recusa a prova se ele já tiver o valor esperado. Depois do clique, repete a consulta até `timeoutMs`, no máximo 60000. O prazo decide se haverá nova consulta. A última pode terminar depois dele, com limite próprio de 30 segundos. Registro fora do manifesto, erro de consulta ou valor diferente falham o cenário. O relatório registra `saveProof` com a origem `record-query`. O valor é comparado como texto com o que a API devolve, então prefira campos sem formatação na tela. Cenários que dividem o registro, ou um cenário com vários apps, precisam gravar valores diferentes. Um valor repetido já estaria lá antes de salvar e falharia. A consulta comprova o dado gravado, não que a aplicação avisou o usuário. O kit não sabe se o `field` informado é mesmo o campo do elemento editado.

Se faltar essa evidência, registre `"pending": "motivo"` no plano ou no arquivo de `cases/`. O cenário continua selecionado, não abre a tela, fica pendente e impede a aprovação da execução.

Nas rotas, `{{config.nome}}` recebe um ID fixo de `routeParams` em `utam.project.json`, como o ID de um app. `{{accountId}}` recebe um registro criado pela fábrica. O kit resolve os parâmetros de configuração e confere todas as rotas selecionadas antes de criar massa ou abrir o navegador. Depois de `/lightning/app/` só aceita ID iniciado por `06m`.

Um passo `hidden` precisa de controle positivo, pois um seletor errado também parece oculto. A execução só aprova o cenário com duas provas. O mesmo método, ou outro do mesmo Page Object com seletor CSS idêntico e sem filtro ou parâmetro, precisa aparecer visível, no próprio cenário ou em outro da mesma execução. Na tela testada, definida pelo app e pela rota, precisa aparecer visível esse método ou outro declarado no mesmo nível do Page Object. A segunda prova evita aprovar um seletor que funciona em um app e não alcança a estrutura de outro. Elementos dentro de outro elemento ou de `shadow` contam como outro nível. Sem o fonte `src/<nome>.utam.json`, só vale o próprio método na mesma tela. Contam como visíveis um `visible`, um `text` não vazio, um `click` ou um `set`. O kit não consegue saber se a tela tem uma região fora desse nível, então declare o elemento oculto na região em que ele apareceria, ao lado de um elemento visível dessa região. Se ele puder aparecer em várias, declare um método para cada uma com o mesmo seletor. Para cenários separados, reutilize o arquivo com `pageObject`, porque cada geração por seletores cria um Page Object próprio. Sem o controle, o cenário fica pendente e `run` termina com erro. Ao filtrar com `--scenario`, prefira incluir o controle no próprio cenário.

Para permissão, indique `persona` no plano e configure `personas` em `utam.project.json` com o usuário Salesforce esperado. Execute com o alias autenticado dessa persona. O runner confere a identidade da sessão. Não há troca automática de usuário.

Priorize regras distintas e registre a origem. Um cenário observado com falha ou pendência não conta como aprovado.

## Particularidades do Lightning

- O shadow sintético do LWC faz o ChromeDriver tratar elementos válidos como `stale element` ao ler texto ou digitar. O executor corrige isso na aba de teste antes de cada comando. Specs próprios podem usar `alignShadowRoot` de `lib/scenario-runner`. O ajuste depende de um nome interno do ChromeDriver, e a mensagem de erro avisa quando ele não está disponível.
- `click` e `set` esperam o elemento ficar visível, até `timeoutMs`.
- Antes de `click` e `set`, o executor rola o elemento para o centro com a API do DOM, inclusive em contêineres com rolagem interna. O `click` é sempre o nativo, sem o clique por JavaScript que o UTAM usa como alternativa. `timeoutMs` é o prazo da espera por visibilidade somada às repetições da ação. Um comando já enviado ao driver não é interrompido e pode passar do prazo. No fim do prazo, um alvo coberto falha como `click-intercepted`, e um sem área ou que o driver recusa, como `not-interactable`. A mensagem do driver não é repetida, porque pode trazer o HTML da tela. Só elementos declarados no Page Object são repetidos. Um `click()`, `setText()` ou `clearAndType()` escrito no próprio Page Object roda uma única vez, porque pode ter gravado antes de falhar, e mantém o comportamento do UTAM, assim como os specs próprios. A saída do runner no console tem o HTML reduzido ao nome do elemento.
- Após recarregar, o Salesforce só desenha os campos da área visível. Crie no Page Object um método com `scrollToCenter` na seção e verifique-o com `visible` antes de ler o campo.
- O Path pode mudar na tela antes de gravar. Verifique o aviso de sucesso antes de recarregar.

## Contrato do aceite

O comando `catalog` lista os modelos e suas chaves de substituição. Em `generate`, informe `--pattern` e `--bindings` ou forneça um plano com `--plan`. Para visibilidade também existem os atalhos `--kind visible` e `--kind hidden`. Veja [comandos completos](evolution.md).

| Modelo | Bindings |
|---|---|
| text | element, expected |
| visibility | element, visibility |
| required | element |
| invalid | input, value, save, error, expected |
| persistence | input, value, save, success, message, output, expected |
| persistenceRecord | input, value, save, object, record, field, output, expected |
| transition | status, from, action, expected |
| permission | persona, element, visibility |

Os bindings de elementos contêm nomes de métodos públicos, por exemplo `getContent`. Os modelos não criam automaticamente métodos adicionais no Page Object. Forneça os elementos do plano ou reutilize um objeto compilado. Verifique se o atributo de obrigatoriedade corresponde ao contrato real do campo.

O último passo comprova o resultado por padrão. Para múltiplas asserções, indique em `resultStep` a posição da verificação principal, contando de 1, após a última ação. Resultado, visibilidade e estado de destino devem concordar com a regra. Para visibilidade condicional informe a condição, os passos e a posição da verificação. O gerador direto permite rascunhos sem passos em tipos complexos. Eles ficam pendentes e impedem aprovação. A geração por plano exige passos executáveis.

## Comprovar o app ativo

Configure `appObserver` com o caminho de um módulo CommonJS relativo à configuração. O exemplo pressupõe um método do Page Object do consumidor que lê a chave real do app.

~~~js
module.exports = async ({ page }) => {
  const label = await page.getActiveAppLabel();
  return (await label.getText()).trim();
};
~~~

O observador também recebe `alignShadowRoot`. Se ele esperar o cabeçalho do app montar, chame `await alignShadowRoot(browser)` depois da espera e antes de ler o texto.

Mapeie o valor observado à chave cadastrada em `appContexts`. Evite deduzir o app pelo título do teste ou pela rota solicitada. O executor genérico confere a observação após carregar ou recarregar a página, antes das mutações e ao final. Em specs personalizados use esse executor para produzir a evidência. Títulos com app sem observação não aprovam cobertura. Casos sem app continuam com uma única dimensão.

O primeiro identificador entre colchetes no nome completo Jasmine identifica o cenário. Reserve um único ID por entrada e reutilize-o apenas nas variações de app ou nas retentativas. O relatório mantém a última tentativa por par e guarda o histórico quando houver repetição.
