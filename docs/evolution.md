# Evolução do kit UTAM

O kit é uma base enxuta para planejar, gerar, selecionar e executar cenários UTAM. A avaliação local valida o comportamento determinístico do planejador. Ela não simula conversa com um modelo de linguagem nem comprova compatibilidade com uma org Salesforce.

## Início

Requer Node.js 24 a partir da versão 24.22.1. Na cópia do kit, execute `npm ci`, `npm test`, `npm run compile` e `npm run utam -- evaluate`. Comece com `npm run utam -- plan --input examples/intake.json --questions-only`. As respostas ficam num JSON separado passado por `--answers`, evitando reescrever o contexto original. O planejador faz perguntas prioritárias em lotes pequenos, aponta conflito de fonte e separa descobertas técnicas de decisões de negócio.

Para gerar, primeiro rode `npm run utam -- generate-plan --input contexto.json --answers respostas.json --dry-run`. Revise a lista de arquivos. Depois repita sem `--dry-run` e rode `npm run compile`. A geração exige plano pronto, rota e Page Object existente ou seletores, resultado esperado com fonte, e passos verificáveis. Conflitos de arquivo interrompem a operação. A geração é idempotente quando o conteúdo já coincide.

## Uso no projeto

Copie o repositório do kit para uma pasta do projeto. Execute `npm ci` nessa cópia. Crie a configuração com `npm run utam -- init --project-root ..` e ajuste `utam.project.json`, alias e catálogo para a estrutura real. O kit não instala configuração em outro repositório por conta própria.

`npm run utam -- catalog` lista os oito modelos iniciais. Para simular um modelo com os bindings do exemplo, execute o comando abaixo.

~~~bash
npm run utam -- generate --name checkVisibility --route /lightning/o/Account/list --root-selector main --content-selector h1 --pattern visibility --bindings examples/visibility-bindings.json --dry-run
npm run utam -- generate --name invalidExample --kind invalid --route /lightning/o/Account/list --root-selector main --content-selector h1 --plan examples/plans/invalid.json --dry-run
~~~

Revise os passos e os seletores gerados antes de executar.

`npm run utam -- changed --base HEAD` mostra cenários ligados aos arquivos modificados. `run --changed --base HEAD` executa apenas os mapeados e bloqueia arquivos Salesforce sem vínculo conhecido. O resultado da análise depende do catálogo de cenários e dos padrões de dependência configurados.

`npm run utam -- selectors --strict` sinaliza heurísticas de seletores frágeis. Um aviso requer revisão humana e não prova que um seletor falhará. Relatórios podem ser consultados em JSON ou com `report --html`. O HTML escapa conteúdo do relatório.

## Interpretar o impacto

A base precisa existir no Git local. Em CI com histórico raso, faça checkout da revisão de referência antes de calcular o impacto. HEAD compara a árvore atual com o último commit. Para uma PR em checkout limpo use como base o commit de comparação da PR. Entram arquivos versionados, inclusive no índice, exclusões, nomes antigos e novos e arquivos novos não ignorados.

A análise cobre projectRoot, a pasta da configuração, o kit e as entradas do catálogo, mesmo fora do projeto. `roots` mostra cada pasta e a revisão usada. Pastas de outro repositório são comparadas com o HEAD dele quando a base é HEAD. Para outra base, informe `--consumer-base` para a pasta da configuração e `--kit-base` para o kit. Também conferem como entrada os arquivos de `dependencies`, que aceita arquivo, pasta ou glob, o `runnerConfig` e o núcleo do kit. Um Page Object compilado é representado pelo fonte em `src/`. Entradas sem Git, sem commit, sem revisão informada ou ignoradas pelo Git, e caminhos de dependência que não existem, aparecem em `gaps`, com o motivo, e deixam `complete` como `false`. Nesse caso `run --changed` é bloqueado, e `--allow-unmapped` aceita a lacuna. A configuração privada ignorada pelo Git aparece só em `ignored`.

O catálogo associa spec, case, fonte UTAM, componente e padrões de dependencies relativos a projectRoot. Declare explicitamente helpers, POs compartilhados, classes e metadados usados pelo cenário. Código comum do kit, configuração, fábrica e catálogo atingem toda a seleção. Confira reasons, unmapped e ignored. complete indica ausência de pendências reconhecidas pelo detector. Revise também arquivos ignorados e efeitos indiretos.

Sem suíte explícita, run --changed combina as suítes sem duplicar arquivos. Filtros explícitos restringem o escopo e registram excluded. Seleção vazia falha. Por padrão há bloqueio para impacto sem vínculo. Use --allow-unmapped somente ao aceitar e registrar a lacuna. Esse parâmetro não transforma um arquivo sem vínculo em cobertura.

## Atualização, dados e custo

`version` informa a versão. Para inspecionar uma atualização, use `upgrade --target /caminho/para/outra-copia`. Leia conflitos e alterações antes de `upgrade --target ... --apply`. A atualização guarda arquivos anteriores e seu ID de rollback. `upgrade --target ... --rollback ID` restaura somente se os arquivos continuarem iguais à versão aplicada. Mantenha a origem confiável e revise a diferença antes de aplicar.

`inspect` guarda cache local em `.utam-state`; use `--no-cache` para ignorá-lo. Métricas locais registram duração, resultado e, quando fornecidos pelo processo chamador, contagem de tokens. Não inferem consumo de tokens. Estado, relatórios e cache são ignorados pelo Git.

A execução Salesforce continua dependente de credenciais locais, configuração, disponibilidade da org e dados de sandbox. Use a estratégia de fixture do projeto, alias explicitamente autorizado e limpeza validada. Testes locais, CI e avaliações de intake não afirmam que cenários foram executados numa org.

## Limites da avaliação

Os casos `examples/evaluations/*.json` fixam perguntas esperadas para entradas representativas, incluindo critério completo, regra do usuário sem fonte, descoberta, conflito, decisão compartilhada, persona, condição e autorização de escrita. Eles cobrem a função de intake e não avaliam a qualidade de respostas livres de agentes. CI roda os mesmos casos, testes, compilação UTAM e lint estático.

## Dependências

`npm audit` ainda aponta alertas nas dependências de desenvolvimento do WebdriverIO 9 e do UTAM. Não use `npm audit fix --force`, que instala o WDIO 10 e volta o UTAM para a versão 1.7.0. A migração para o WDIO 10 remove só parte dos alertas e deve ser validada em navegador real numa mudança própria.

## Publicar uma versão do kit

Na origem, após alterar arquivos distribuídos, rode npm run release:manifest e revise o diff. A CI executa npm ci, npm test, npm run compile, npm run release:check -- --strict, npm run evaluate e o lint estrito. No consumidor, npm run release:check verifica os arquivos distribuídos e aceita arquivos próprios adicionais. Uma falha de integridade pede revisão do pacote na origem. Evite regenerar o manifesto do consumidor para ocultar conflitos. A lista removed informa saídas do pacote e preserva os arquivos no destino. O rollback restaura arquivos do kit e não desfaz operações na org.
