# Cenários

O catálogo `scenarios.json` relaciona ID, componente, origem, resultado esperado e spec. Use `[ID]` no título do teste. A cobertura considera a seleção solicitada e distingue observado de aprovado.

O gerador aceita `--kind` e `--plan caminho.json`. O plano contém `elements`, `steps` e, para permissões, `persona`. Cada elemento usa o formato de elemento UTAM. Consulte os exemplos em `examples/plans/` e revise os seletores.

Ações disponíveis são `visible`, `hidden`, `text`, `value`, `attribute`, `click`, `set` e `reload`. Informe o método do Page Object em `element` e o resultado em `expected` para verificações de texto, valor e atributo. `attribute` também exige `attribute`. Use `timeoutMs` para ajustar a espera. Elementos condicionais devem ser nullable no Page Object.

Para validação negativa, configure entrada inválida, ação e mensagem esperada. Para persistência, salve, recarregue e confira o valor. Para transições, execute a ação e verifique o novo estado.

Para permissão, indique `persona` no plano e configure `personas` em `utam.project.json` com o usuário Salesforce esperado. Execute com o alias autenticado dessa persona. O runner confere a identidade da sessão. Não há troca automática de usuário.

Priorize regras distintas e registre a origem. Um cenário observado com falha ou pendência não conta como aprovado.
