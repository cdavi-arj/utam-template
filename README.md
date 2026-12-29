# Template UTAM para Salesforce

Kit Node para gerar e executar cenários Lightning com UTAM e WebdriverIO. Inclui descoberta por componente, massa por execução e relatório de cobertura por suíte.

## Inicializar

Use Node 24.22.1 ou superior da linha 24, npm, Chrome e Salesforce CLI autenticado na sandbox.

~~~bash
npm ci
npm run utam -- init
npm run utam -- inspect --component nomeDoComponente
npm run test
~~~

Configure `SF_ORG_ALIAS` no ambiente. A configuração inicial desabilita escrita. Para cenários que exigem massa, configure `fixtureFactory` e `allowDataWrites` em `utam.project.json`. Consulte [massa](docs/fixtures.md).

## Gerar e executar

~~~bash
npm run utam -- generate --name accountHeader --suite smoke --component account --route /lightning/o/Account/list --root-selector 'main' --content-selector 'h1' --kind text --expected Accounts
npm run compile
npm run utam -- run --suite smoke --component account
npm run utam -- run --suite smoke --scenario accountHeader
npm run utam -- report --failures
~~~

Seletores e texto são ilustrativos. Confirme-os no projeto. O gerador cria Page Object, caso em `cases/`, spec e entrada em `scenarios.json`. `smoke` seleciona arquivos `*.smoke.spec.js`; `regression` inclui todos os `*.spec.js`. Use `--spec caminho` para um arquivo dentro da suíte.

Tipos disponíveis são `text`, `visible`, `hidden`, `required`, `invalid`, `persistence`, `transition` e `permission`. Para ações específicas, forneça `--plan arquivo.json` com elementos e passos. Veja [cenários](docs/scenarios.md) e os planos em `examples/plans/`. Casos sem passos ficam pendentes. Execute `npm run compile` depois de alterar Page Objects.

O relatório distingue resultados e cobertura dos cenários selecionados. Resultados ficam em `.utam-state/`. Falhas de inicialização podem deixar o relatório incompleto. A saída do runner traz detalhes adicionais.

## Planejar com perguntas

Use `npm run utam -- plan --input examples/intake.json --questions-only` para ver as decisões ausentes. O agente reaproveita respostas e resolve buscas técnicas antes de perguntar. Consulte [o fluxo de perguntas](docs/intake.md).

## Automação e manutenção do kit

Consulte [a evolução do kit](docs/evolution.md) para avaliação local, geração a partir do intake, modelos de cenário, execução por impacto, lint de seletores, métricas e atualizações com rollback. `npm run utam -- evaluate` verifica sete exemplos determinísticos sem se conectar à Salesforce. CI executa testes, compilação UTAM, avaliações e lint.

~~~bash
npm run utam -- generate-plan --input contexto.json --answers respostas.json --dry-run
npm run utam -- changed --base HEAD
npm run utam -- selectors --strict
npm run utam -- version
~~~

## Adoção

Siga [o guia de adoção](docs/adoption.md) e use [o prompt](PROMPT.md). O agente e a skill estão em `.codex/agents/` e `.agents/skills/`. Veja a [política de tokens](docs/token-policy.md).

A configuração também aceita `UTAM_PROJECT_CONFIG` apontando para um arquivo de outro projeto. Caminhos de suítes, catálogo e fábrica são relativos à pasta desse arquivo. O runner padrão continua no kit. Para outro runner, integre os hooks de massa e relatório.

## Manutenção

~~~bash
npm run test
npm run utam -- cleanup --run <identificador>
~~~

O DML de massa usa Apex anônimo com verificação da sandbox e da identidade da org dentro da transação. Requer permissão para executar Apex e permissões de escrita nos objetos usados. Consulte [recuperação](docs/fixtures.md).
