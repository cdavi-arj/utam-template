# Evolução do kit UTAM

O kit é uma base enxuta para planejar, gerar, selecionar e executar cenários UTAM. A avaliação local valida o comportamento determinístico do planejador. Ela não simula conversa com um modelo de linguagem nem comprova compatibilidade com uma org Salesforce.

## Início

Requer Node.js 24 a partir da versão 24.22.1. Na cópia do kit, execute `npm ci`, `npm test`, `npm run compile` e `npm run utam -- evaluate`. Comece com `npm run utam -- plan --input examples/intake.json --questions-only`. As respostas ficam num JSON separado passado por `--answers`, evitando reescrever o contexto original. O planejador faz perguntas prioritárias em lotes pequenos, aponta conflito de fonte e separa descobertas técnicas de decisões de negócio.

Para gerar, primeiro rode `npm run utam -- generate-plan --input contexto.json --answers respostas.json --dry-run`. Revise a lista de arquivos. Depois repita sem `--dry-run` e rode `npm run compile`. A geração exige plano pronto, rota e Page Object existente ou seletores, resultado esperado com fonte, e passos verificáveis. Conflitos de arquivo interrompem a operação. A geração é idempotente quando o conteúdo já coincide.

## Uso no projeto

Escolha um dos [layouts de adoção](adoption.md). Ajuste `utam.project.json`, alias e catálogo para a estrutura real. O kit não instala configuração em outro repositório por conta própria.

`npm run utam -- catalog` lista os oito modelos iniciais. Para simular um modelo com os bindings do exemplo, execute o comando abaixo.

~~~bash
npm run utam -- generate --name checkVisibility --route /lightning/o/Account/list --root-selector main --content-selector h1 --pattern visibility --bindings examples/visibility-bindings.json --dry-run
npm run utam -- generate --name invalidExample --kind invalid --route /lightning/o/Account/list --root-selector main --content-selector h1 --plan examples/plans/invalid.json --dry-run
~~~

Revise os passos e os seletores gerados antes de executar.

`npm run utam -- changed --base HEAD` mostra cenários ligados aos arquivos modificados. `run --changed --base HEAD` executa apenas os mapeados e bloqueia arquivos Salesforce sem vínculo conhecido. O resultado da análise depende do catálogo de cenários e dos padrões de dependência configurados.

`npm run utam -- selectors --strict` sinaliza heurísticas de seletores frágeis. Sem `--dir`, lê `src` na pasta da configuração e em projectRoot. `directories` mostra as pastas lidas. Um aviso requer revisão humana e não prova que um seletor falhará. Relatórios podem ser consultados em JSON ou com `report --html`. O HTML escapa conteúdo do relatório.

## Interpretar o impacto

A base precisa existir no Git local. Em CI com histórico raso, faça checkout da revisão de referência antes de calcular o impacto. HEAD compara a árvore atual com o último commit. Para uma PR em checkout limpo use como base o commit de comparação da PR. Entram arquivos versionados, inclusive no índice, exclusões, nomes antigos e novos e arquivos novos não ignorados.

A análise cobre projectRoot, a pasta da configuração, o kit e as entradas do catálogo, mesmo fora do projeto. `roots` mostra cada pasta e a revisão usada. Pastas de outro repositório são comparadas com o HEAD dele quando a base é HEAD. Para outra base, informe `--consumer-base` para a pasta da configuração e `--kit-base` para o kit. Também conferem como entrada os arquivos de `dependencies`, que aceita arquivo, pasta ou glob, o `runnerConfig` e o núcleo do kit. Um Page Object compilado é representado pelo fonte em `src/`. Entradas sem Git, sem commit, sem revisão informada ou ignoradas pelo Git, e caminhos de dependência que não existem, aparecem em `gaps`, com o motivo, e deixam `complete` como `false`. Nesse caso `run --changed` é bloqueado, e `--allow-unmapped` aceita a lacuna. A configuração privada ignorada pelo Git aparece só em `ignored`.

Numa cópia montada por `assemble`, sem Git próprio, `.utam-kit-origin.json` diz onde comparar: o repositório do consumidor, desde o commit da montagem. `--consumer-base` troca a revisão, e `--base` também vale quando o projeto está no mesmo repositório. Arquivo que difere entre o consumidor e a cópia aparece em `gaps` como cópia desatualizada: monte novamente antes de `run --changed`. Consumidor ausente, sem Git ou sem o commit da montagem também aparece em `gaps`.

O catálogo associa spec, case, fonte UTAM, componente e padrões de dependencies relativos a projectRoot. Declare explicitamente helpers, POs compartilhados, classes e metadados usados pelo cenário. Código comum do kit, configuração, fábrica e catálogo atingem toda a seleção. Confira reasons, unmapped e ignored. complete indica ausência de pendências reconhecidas pelo detector. Revise também arquivos ignorados e efeitos indiretos.

`run --scenario` ou `run --spec` sem `--suite` usa a suíte que contém o spec, com preferência por smoke e depois regression.

Sem suíte explícita, run --changed combina as suítes sem duplicar arquivos. Filtros explícitos restringem o escopo e registram excluded. Seleção vazia falha. Por padrão há bloqueio para impacto sem vínculo. Use --allow-unmapped somente ao aceitar e registrar a lacuna. Esse parâmetro não transforma um arquivo sem vínculo em cobertura.

## Atualização, dados e custo

A origem do `upgrade` é o kit onde o comando roda. O alvo, em `--target`, é a cópia que recebe os arquivos. Execute sempre no kit novo:

~~~bash
cd /caminho/kit-novo
npm run utam -- upgrade --target /caminho/projeto/.utam-kit
npm run utam -- upgrade --target /caminho/projeto/.utam-kit --apply
cd /caminho/projeto/.utam-kit
npm ci && npm run compile && npm run utam -- check
~~~

Leia `source`, `target`, conflitos e alterações antes de `--apply`. Uma origem mais antiga, ou de mesma versão com manifesto diferente, é recusada. Use `--allow-downgrade` somente após confirmar a direção. Com conflitos, `--apply` não altera nada e termina com código 1. Para resolver, leve a mudança local para um arquivo próprio do projeto, restaure o arquivo distribuído da versão instalada e repita.

A versão 1.3.0 passou a distribuir `.npmrc`. Se a cópia já tinha um `.npmrc` próprio, ele aparece em `conflicts` e bloqueia a atualização inteira. Mova registro e credenciais para `~/.npmrc` do usuário ou da CI, retire o arquivo da cópia do kit e repita. Não junte credenciais ao arquivo distribuído.

Depois de aplicar, o comando roda o `check` do alvo e inclui o resultado em `check`. Casos que não atendem ao contrato novo geram código 1. A atualização permanece aplicada e `id` permite o rollback. Page Object ainda não compilado aparece na lista, mas não muda o código de saída do upgrade.

A atualização guarda arquivos anteriores e seu ID de rollback. `upgrade --target ... --rollback ID` restaura somente se os arquivos continuarem iguais à versão aplicada. Mantenha a origem confiável e revise a diferença antes de aplicar.

`inspect` guarda cache local em `.utam-state`; use `--no-cache` para ignorá-lo. Métricas locais registram duração, resultado e, quando fornecidos pelo processo chamador, contagem de tokens. Não inferem consumo de tokens. Estado, relatórios e cache são ignorados pelo Git.

A execução Salesforce continua dependente de credenciais locais, configuração, disponibilidade da org e dados de sandbox. Use a estratégia de fixture do projeto, alias explicitamente autorizado e limpeza validada. Testes locais, CI e avaliações de intake não afirmam que cenários foram executados numa org.

## Conferir cenários sem org

`npm run utam -- check` valida cada entrada do catálogo: contrato do case, rotas com `routeParams`, spec existente e Page Object compilado. Compile antes. Há código 1 se algum cenário for inválido. Sem configuração, só o formato das rotas é conferido. O comando não verifica massa, permissões nem a tela.

## Provar a versão executada

`npm run utam -- version` compara os arquivos distribuídos com `kit-manifest.json` e devolve a versão, `manifestSha256`, `files` (`ok` ou `modified`, com a lista) e `origin`, quando a cópia veio de `assemble`. O código é 1 se algum arquivo divergir. `originMatches: false` indica que o manifesto mudou depois da montagem.

Em cópia montada, `version` também compara os arquivos do consumidor e `utam.project.json` com a origem. `consumerFiles` é `ok` ou `modified`, com a lista em `modifiedConsumer`, que inclui arquivos acrescentados nas pastas copiadas. Divergência também gera código 1. `origin.consumerSha256` é o SHA-256 da lista ordenada por caminho, com uma linha `hash  caminho` por arquivo. Para conferir uma `--config`, compare `shasum -a 256 arquivo` com `origin.configs`.

O resultado `ok` prova só que a cópia coincide com o próprio manifesto. Para ligá-la a uma revisão, compare `manifestSha256` com o manifesto do commit no repositório do kit:

~~~bash
git show COMMIT:kit-manifest.json | shasum -a 256
~~~

Guarde a saída de `version` com o relatório da execução. Em `origin`, `clean: false` ou `consumerClean: false` indica alterações sem commit ou arquivos usados que o Git não versiona, inclusive ignorados. Valor nulo indica origem sem Git próprio.

## Limites da avaliação

Os casos `examples/evaluations/*.json` fixam perguntas esperadas para entradas representativas, incluindo critério completo, regra do usuário sem fonte, descoberta, conflito, decisão compartilhada, persona, condição e autorização de escrita. Eles cobrem a função de intake e não avaliam a qualidade de respostas livres de agentes. CI roda os mesmos casos, testes, compilação UTAM e lint estático.

## Dependências

`npm run audit:high` consulta o registry e falha em vulnerabilidades altas ou críticas novas; a CI executa esse comando. As duas exceções transitivas em `domutils` e seu alcance estão em [SECURITY.md](../SECURITY.md). `release:check` continua offline para conferir o manifesto. Não use `npm audit fix --force`: uma migração de versão principal do WDIO exige validação própria em navegador real.

## Publicar uma versão do kit

Na origem, após alterar arquivos distribuídos, rode npm run release:manifest e revise o diff. A CI executa npm ci, npm test, npm run compile, npm run release:check -- --strict, npm run evaluate e o lint estrito. No consumidor, npm run release:check verifica os arquivos distribuídos e aceita arquivos próprios adicionais. Uma falha de integridade pede revisão do pacote na origem. Evite regenerar o manifesto do consumidor para ocultar conflitos. A lista removed informa saídas do pacote e preserva os arquivos no destino. O rollback restaura arquivos do kit e não desfaz operações na org.
