# Playbook UTAM para agentes

Este guia vale para qualquer agente que instala ou adota o kit. Leia [AGENTS.md](../../AGENTS.md), [README.md](../../README.md), [adoção](../adoption.md), [cenários](../scenarios.md) e [massa](../fixtures.md). A skill em `.agents/skills` e o agente em `.codex/agents` são integrações opcionais. Preserve alterações existentes e implemente regras específicas no consumidor; altere o kit somente por demanda explícita.

## Onde rodar e sequência mínima

Rode os comandos na raiz do kit: `.utam-kit/` quando ele está dentro do consumidor (layout 1), o checkout do kit quando é separado, ou a pasta montada por `assemble` (layout 2).

~~~bash
cd .utam-kit
npm ci
npm run utam -- init --project-root ..   # layout 1, uma vez; cria utam.project.json
export SF_ORG_ALIAS=<alias-da-sandbox>   # ou "orgAlias" em utam.project.json
sf data query --target-org "$SF_ORG_ALIAS" -q "SELECT IsSandbox FROM Organization"   # precisa ser true
npm run utam -- run --suite smoke        # ou --scenario <id>
npm run utam -- report --failures
npm run utam -- cleanup --run <id>       # só se restar massa pendente; faz DML
~~~

As permissões ficam em `utam.project.json` (`allowDataWrites`, `allowUiWrites`), começam em `false` e só mudam com autorização explícita. O ID para `cleanup --run` aparece na saída de `run`; leia [massa](../fixtures.md) antes de limpar.

No layout 1, o `AGENTS.md` do kit não fica na raiz do consumidor. Acrescente ao `AGENTS.md` da raiz (ou ao arquivo de instruções que o agente lê):

~~~markdown
Testes UTAM: antes de operar, leia `.utam-kit/AGENTS.md` e `.utam-kit/docs/agentes/playbook-utam.md`. Rode os comandos do kit dentro de `.utam-kit/`.
~~~

## Fluxo

1. Descubra o projeto com `npm run utam -- inspect --component <nome> --limit 10`. Separe aceite confirmado, comportamento observado no código e decisões pendentes. Não infira regra, rota, persona ou alias. Pergunte apenas decisões que mudem cenário, massa ou autorização.
2. Planeje com `plan --input <arquivo> --questions-only`, registre respostas explícitas e revise `generate-plan --dry-run`. Mantenha critérios, seletores, fixtures e specs do projeto no consumidor.
3. Use Node 24 para `npm ci`, `npm test`, `npm run compile`, `npm run evaluate`, `npm run utam -- selectors --strict` e `npm run utam -- check`. Informe resultados reais. Esses comandos não comprovam execução na org.
4. Antes de qualquer acesso Salesforce, obtenha alias e escopo explícitos e confirme `Organization.IsSandbox`. Não use produção. Confirme separadamente `allowDataWrites` para criar massa e `allowUiWrites` para click, set ou specs que escrevem. Sem autorização, não execute a operação correspondente. Exija `appObserver` para comprovar apps.
5. Crie somente massa sintética exclusiva da execução. Nunca altere nem apague dados preexistentes. Confira marcadores de propriedade na limpeza e preserve manifestos incertos. Consulte `report --failures` e confira `excluded` e `unobserved` antes de declarar cobertura.
6. Guarde evidências em `.utam-state`, revise prints e relatórios antes de compartilhar e não grave tokens, cookies, URLs de sessão, IDs ou dados da org no Git. Entregue arquivos alterados, critérios cobertos, comandos com resultado, evidências e riscos. Publicação e operações irreversíveis exigem autorização explícita.
