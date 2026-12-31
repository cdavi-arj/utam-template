# Template UTAM para Salesforce

Kit Node para planejar, gerar e executar cenários Lightning com UTAM e WebdriverIO. O catálogo liga o critério aos arquivos do cenário, à seleção por impacto e à cobertura por app.

## Primeira execução local

Use Node 24 a partir de 24.22.1, npm e Git. Outras versões são recusadas. A CI usa 24.22.1. Os testes usam diretórios temporários, links simbólicos e um servidor WebDriver em loopback. Não exigem autenticação, Chrome ou Salesforce CLI.

~~~bash
npm ci
npm run utam -- init
npm run utam -- inspect --no-cache
npm run utam -- plan --input examples/intake.json --questions-only
npm run utam -- generate-plan --input examples/intake.json --answers examples/intake-answers.json --dry-run
npm test
npm run compile
npm run evaluate
npm run utam -- selectors --strict
npm run release:check
~~~

Execute `init` uma vez na cópia do kit. Se já houver configuração, preserve-a. Em uma pasta como `.utam-kit` na raiz do projeto, use `init --project-root ..`. O exemplo usa respostas fictícias e seletores ilustrativos. Revise os arquivos do dry-run, adapte as regras e repita sem `--dry-run` para gravar. Compile novamente após alterar um Page Object. Consulte [perguntas e respostas](docs/intake.md) e [adoção](docs/adoption.md).

## Gerar e selecionar

~~~bash
npm run utam -- generate --name accountHeader --suite smoke --component account --route /lightning/o/Account/list --root-selector main --content-selector h1 --kind text --expected Accounts
npm run compile
npm run utam -- changed --base HEAD
~~~

O gerador escreve em `src/`, `cases/`, `specs/` e no catálogo configurado. A cópia nova começa com `scenarios.json` vazio. O catálogo ilustrativo fica em `examples/scenarios.json`. Por padrão, `smoke` seleciona `specs/*.smoke.spec.js` e `regression` inclui todos os `specs/*.spec.js`. A geração usa regression por padrão. Veja os [sete modelos](docs/scenarios.md) e as [regras de impacto](docs/evolution.md).

## Executar em sandbox autorizada

Somente após confirmar o alvo, configure `SF_ORG_ALIAS` ou `orgAlias`, Salesforce CLI autenticado, Chrome e acesso ao driver compatível. O runner exige sandbox inclusive para leitura. Em `utam.project.json`, autorize separadamente a [massa](docs/fixtures.md) com `fixtureFactory` e `allowDataWrites`, e ações de interface com `allowUiWrites`. Ambas começam desabilitadas. Para vários apps configure também `appObserver` e os IDs em `routeParams`. As respostas do planejamento não alteram a configuração.

~~~bash
npm run utam -- run --suite smoke --scenario accountHeader
npm run utam -- report --failures
npm run utam -- report --html
~~~

`run` usa smoke por padrão. Com `run --changed --base HEAD` considera todas as suítes, salvo filtro explícito. Combine `--component`, `--scenario`, `--spec` e `--suite` para restringir o escopo. Use o código de saída de `run` na CI. Só há sucesso com todas as verificações planejadas aprovadas e limpeza concluída ou dispensada. Fora da CI, o run gera um HTML com prints e player; `--no-evidence` desliga e `--evidence` liga na CI ([evidências](docs/evidencias.md)). Consulte [logs e diagnóstico](docs/live-logs.md) para acompanhar com `monitor` (tela única), `live --follow` ou `progress --watch` e [recuperação](docs/fixtures.md) antes de repetir uma execução interrompida.

## Adotar e atualizar

Copie o kit para `.utam-kit` no projeto ou, com o consumidor em outro repositório, monte uma cópia executável. Veja os [três layouts](docs/adoption.md).

~~~bash
npm run utam -- assemble --consumer ../consumidor --config ../consumidor/projeto.local.json --dest /tmp/utam-consumidor
npm run utam -- check
npm run utam -- version
npm run utam -- upgrade --target /caminho/projeto/.utam-kit
~~~

`check` valida os cenários sem org. `version` confere os arquivos do kit com o manifesto. `upgrade` leva os arquivos deste kit para a cópia em `--target`.

## Referências

[Prompt de adoção](PROMPT.md) · [Skill UTAM](.agents/skills/utam-workflow/SKILL.md) · [Agente](.codex/agents/utam-specialist.toml) · [Evolução, CI e atualização](docs/evolution.md) · [Política de tokens](docs/token-policy.md). Use `npm run utam -- help` para consultar a CLI.
