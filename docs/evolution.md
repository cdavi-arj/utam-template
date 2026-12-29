# Evolução do kit UTAM

O kit é uma base enxuta para planejar, gerar, selecionar e executar cenários UTAM. A avaliação local valida o comportamento determinístico do planejador. Ela não simula conversa com um modelo de linguagem nem comprova compatibilidade com uma org Salesforce.

## Início

Requer Node.js 24.22.1. Na cópia do kit, execute `npm ci`, `npm test`, `npm run compile` e `npm run utam -- evaluate`. Comece com `npm run utam -- plan --input examples/intake.json --questions-only`. As respostas ficam num JSON separado passado por `--answers`, evitando reescrever o contexto original. O planejador faz perguntas prioritárias em lotes pequenos, aponta conflito de fonte e separa descobertas técnicas de decisões de negócio.

Para gerar, primeiro rode `npm run utam -- generate-plan --input contexto.json --answers respostas.json --dry-run`. Revise a lista de arquivos. Depois repita sem `--dry-run` e rode `npm run compile`. A geração exige plano pronto, rota e Page Object existente ou seletores, resultado esperado com fonte, e passos verificáveis. Conflitos de arquivo interrompem a operação. A geração é idempotente quando o conteúdo já coincide.

## Uso no projeto

Copie o repositório do kit para uma pasta do projeto. Execute `npm ci` nessa cópia. Crie a configuração com `npm run utam -- init --project-root ..` e ajuste `utam.project.json`, alias e catálogo para a estrutura real. O kit não instala configuração em outro repositório por conta própria.

`npm run utam -- catalog` lista os sete modelos iniciais. `generate --pattern invalid --bindings arquivo.json` usa bindings tipados do arquivo JSON. Revise os passos e os seletores gerados antes de executar.

`npm run utam -- changed --base HEAD` mostra cenários ligados aos arquivos modificados. `run --changed --base HEAD` executa apenas os mapeados e bloqueia arquivos Salesforce sem vínculo conhecido. O resultado da análise depende do catálogo de cenários e dos padrões de dependência configurados.

`npm run utam -- selectors --strict` sinaliza heurísticas de seletores frágeis. Um aviso requer revisão humana e não prova que um seletor falhará. Relatórios podem ser consultados em JSON ou com `report --html`. O HTML escapa conteúdo do relatório.

## Atualização, dados e custo

`version` informa a versão. Para inspecionar uma atualização, use `upgrade --target /caminho/para/outra-copia`. Leia conflitos e alterações antes de `upgrade --target ... --apply`. A atualização guarda arquivos anteriores e seu ID de rollback. `upgrade --target ... --rollback ID` restaura somente se os arquivos continuarem iguais à versão aplicada. Mantenha a origem confiável e revise a diferença antes de aplicar.

`inspect` guarda cache local em `.utam-state`; use `--no-cache` para ignorá-lo. Métricas locais registram duração, resultado e, quando fornecidos pelo processo chamador, contagem de tokens. Não inferem consumo de tokens. Estado, relatórios e cache são ignorados pelo Git.

A execução Salesforce continua dependente de credenciais locais, configuração, disponibilidade da org e dados de sandbox. Use a estratégia de fixture do projeto, alias explicitamente autorizado e limpeza validada. Testes locais, CI e avaliações de intake não afirmam que cenários foram executados numa org.

## Limites da avaliação

Os casos `examples/evaluations/*.json` fixam perguntas esperadas para entradas representativas, incluindo critério completo, descoberta, conflito, decisão compartilhada, persona, condição e autorização de escrita. Eles cobrem a função de intake e não avaliam a qualidade de respostas livres de agentes. CI roda os mesmos casos, testes, compilação UTAM e lint estático.
