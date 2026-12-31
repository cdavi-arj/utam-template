# Instalação e atualização

Cada seção tem um prompt para colar num agente (Claude Code ou Codex) e o passo a passo manual.

## A. Instalar no projeto

### Prompt

~~~text
Instale o kit UTAM neste projeto Salesforce.

Projeto: [caminho do projeto]
Alias da sandbox: [alias da sandbox]
Versão: [versão, padrão: última tag]

Kit: https://github.com/cdavi-arj/utam-template

Passos:
1. Confira `node -v` (>=24.22.1 <25), npm, git e `sf --version`. Se faltar algo, pare e informe.
2. Rode `sf org display --target-org <alias> --json` sem exibir token. Depois confirme com
   `sf data query --target-org <alias> -q "SELECT IsSandbox FROM Organization"`.
   Se IsSandbox não for true, pare.
3. Sem versão informada, descubra a última tag vX.Y.Z com
   `git ls-remote --tags --refs https://github.com/cdavi-arj/utam-template.git`, ordenando por versão.
4. Se `.utam-kit` já existir, pare e sugira o prompt de atualização.
5. Numa pasta temporária nova: `git clone --depth 1 --branch vX.Y.Z <URL> <tmp>`.
   Crie `.utam-kit` e rode `git -C <tmp> archive HEAD | tar -x -C <projeto>/.utam-kit`.
6. Em `.utam-kit`: `npm ci`, `npm run utam -- init --project-root ..`,
   `npm run utam -- version`, `npm run utam -- inspect`.
7. Não ligue allowDataWrites nem allowUiWrites.
8. Com `git check-ignore`, confirme que `.utam-kit/node_modules`, `.utam-kit/.utam-state` e
   `.utam-kit/utam.project.json` estão ignorados. O `.gitignore` do kit já cobre isso.
   Só altere o `.gitignore` do projeto se algum não estiver.
9. Rode `npm run utam -- check` e `npm test`.
10. Informe versão, saída de `version`, arquivos criados e próximos passos: usar
    `.utam-kit/PROMPT.md` para adotar os cenários.

Regras: não toque em mudanças que já existem no repositório. Não faça commit sem eu pedir.
Nunca use produção.
~~~

### Passo a passo manual

~~~bash
cd /caminho/projeto
node -v && sf --version
sf data query --target-org ALIAS -q "SELECT IsSandbox FROM Organization"   # precisa ser true
git ls-remote --tags --refs https://github.com/cdavi-arj/utam-template.git
kit=$(mktemp -d)
git clone --depth 1 --branch vX.Y.Z https://github.com/cdavi-arj/utam-template.git "$kit"
mkdir .utam-kit && git -C "$kit" archive HEAD | tar -x -C .utam-kit
cd .utam-kit
npm ci
npm run utam -- init --project-root ..
npm run utam -- version
npm run utam -- inspect
npm run utam -- check
npm test
git check-ignore -v node_modules utam.project.json
~~~

O alias fica em `orgAlias` no `utam.project.json`, ou na variável `SF_ORG_ALIAS`. Deixe `allowDataWrites` e `allowUiWrites` desligadas. Depois siga o [PROMPT.md](../PROMPT.md).

## B. Atualizar a versão

### O que o upgrade preserva

O `upgrade` só grava os arquivos listados no `kit-manifest.json` da versão nova. Ficam como estão:

- `utam.project.json`, `scenarios.json`, `cases/`, `specs/`, `src/` e `pageObjects/`;
- suas fábricas em `fixtures/` (só `fixtures/example.js` é do kit);
- `.utam-state/`.

Arquivo do kit alterado por você aparece em `conflicts` e bloqueia toda a atualização. Arquivos que saíram do pacote aparecem em `removed` e não são apagados.

### Prompt

~~~text
Atualize o kit UTAM deste projeto.

Projeto: [caminho do projeto]
Alias da sandbox: [alias da sandbox]
Versão: [versão, padrão: última tag]

Kit: https://github.com/cdavi-arj/utam-template

Passos:
1. Em `.utam-kit`, rode `npm run utam -- version` e anote a versão. Pare se houver
   execução com limpeza pendente.
2. Descubra a tag nova com `git ls-remote --tags --refs <URL>`, ordenando por versão.
3. Clone a tag numa pasta temporária nova: `git clone --depth 1 --branch vX.Y.Z <URL> <tmp>`.
4. Leia `<tmp>/CHANGELOG.md` entre as duas versões e me mostre as ações de atualização.
5. Na cópia nova, simule: `npm run utam -- upgrade --target <projeto>/.utam-kit`.
   Mostre changes, conflicts e removed. Com conflito, pare. Não use --allow-downgrade.
6. Aplique: o mesmo comando com `--apply`. Guarde o `id` do backup.
7. Em `.utam-kit`: `npm ci`, `npm run compile`, `npm run utam -- check`, `npm test`,
   `npm run utam -- version`.
8. Smoke na sandbox só se eu autorizar. Antes, confirme que o alias é sandbox.
9. Em caso de falha, na cópia nova rode
   `npm run utam -- upgrade --target <projeto>/.utam-kit --rollback <id>`,
   rode `npm ci` em `.utam-kit` e me informe o erro.
10. Confirme que utam.project.json, cases, specs, src e fixtures do projeto não mudaram.

Regras: não toque em mudanças que já existem no repositório. Não faça commit sem eu pedir.
Nunca use produção.
~~~

### Passo a passo manual

~~~bash
cd /caminho/projeto/.utam-kit && npm run utam -- version
git ls-remote --tags --refs https://github.com/cdavi-arj/utam-template.git
new=$(mktemp -d)
git clone --depth 1 --branch vX.Y.Z https://github.com/cdavi-arj/utam-template.git "$new"
# Leia "$new/CHANGELOG.md".
cd "$new"
npm run utam -- upgrade --target /caminho/projeto/.utam-kit           # simula
npm run utam -- upgrade --target /caminho/projeto/.utam-kit --apply   # aplica e mostra o id
cd /caminho/projeto/.utam-kit
npm ci && npm run compile && npm run utam -- check && npm test && npm run utam -- version
~~~

Para reverter:

~~~bash
cd "$new" && npm run utam -- upgrade --target /caminho/projeto/.utam-kit --rollback ID
cd /caminho/projeto/.utam-kit && npm ci
~~~

O rollback não desfaz operações na org. Mais detalhes em [evolução](evolution.md#atualização-dados-e-custo).
