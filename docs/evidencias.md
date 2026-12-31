# Relatório de evidências

Ligado por padrão na execução local e desligado na CI (`CI`, `GITHUB_ACTIONS`, `GITLAB_CI`, `TF_BUILD`, `JENKINS_URL`, `BUILDKITE`, `CIRCLECI` ou `TEAMCITY_VERSION` preenchidas e diferentes de `0`/`false`). A ordem é: `--evidence` ou `--no-evidence`; depois `evidence` na configuração; depois a regra local/CI. O início do run informa o estado.

~~~bash
npm run utam -- run --suite smoke --no-evidence
~~~

~~~json
{ "evidence": false }
~~~

Ao fim do run sai `.utam-state/evidence/<execução>/index.html`, com as capturas ao lado (JPEG qualidade 80 com WebDriver BiDi; senão PNG). O caminho aparece no fim da execução e em `live`. Abra o arquivo no navegador, sem rede. Para enviar, leve a pasta inteira.

**Prints podem conter dados da org; revise antes de compartilhar fora do time.** O texto dos cenários não traz valores digitados, nomes de registros, IDs, URLs ou tokens; a identificação de quem executou segue `evidenceIdentity` (abaixo). `title` e `description` de uma regra do `generate-plan` são copiados para o catálogo. O objetivo vem do primeiro texto do catálogo ou do case entre `objective`, `title`, `description`, `acceptance`, `criterion` e `criterionText` (não deve conter dados reais); sem nenhum, é montado do tipo e do componente. O aceite é uma frase fixa por tipo, só com nomes de elementos e campos. `source` aparece como "Fonte". A massa aparece como contagem por objeto da execução inteira.

Havendo falha, o relatório abre no primeiro cenário com falha, com o player no quadro da falha e a mensagem abaixo dele; o topo lista os links dos que falharam.

O relatório tem, por cenário, o passo a passo e um player (espaço: tocar ou pausar; ←/→: quadro anterior ou próximo; 1x/2x; clique no quadro abre em tamanho real). Os prints são da área visível: tela carregada, antes (com o alvo destacado) e depois de cada ação, depois de cada conferência e no momento da falha. Falha de captura gera aviso e não muda o resultado. Cada captura aumenta o tempo do cenário, que continua sujeito ao limite do Jasmine.

## Org, usuário e personas

O topo traz "Onde e como rodou" (org, tipo, domínio My Domain, pod, orgId, alias, versão do kit, navegador, Node, suíte e filtro, início, fim, duração, local ou CI) e a tabela "Personas nesta execução", com filtro por persona. Cada cenário mostra a persona (`scenario.persona`, ou "sessão padrão"), usuário, username, perfil, papel, idioma, locale, fuso, permission sets e grupos, e o alerta de privilégio (System Administrator, Modify All Data, View All Data ou nome de `validationBypass`).

As consultas são feitas uma vez por persona, ao montar o relatório, pela API REST com a sessão de `fixtureOrgAlias` (ou `orgAlias`); o login da persona só identifica o usuário. Valem, portanto, os dados do fim do run. O que não puder ser lido aparece como "indisponível", sem mudar o resultado. E-mail, telefone e foto não são consultados.

~~~json
{ "evidenceIdentity": "basic" }
~~~

| Valor | Conteúdo |
|---|---|
| `full` (padrão) | tudo o que está acima |
| `basic` | org (sem orgId), persona, perfil e alerta de privilégio; sem nome, username, papel, idioma e permission sets; alias com `@` é omitido |
| `none` | nenhuma consulta, sem bloco de usuário, tabela ou dados da org |

Um valor desconhecido vale como `basic`. O username costuma ter formato de e-mail: use `basic` antes de compartilhar fora do time. Os prints podem mostrar o nome do usuário na tela, em qualquer um dos valores.

## Tema e marca

Na configuração do projeto:

~~~json
{ "evidenceTheme": "itau" }
~~~

`evidenceTheme` aceita `neutral` (padrão) ou `itau` (laranja `#EC7000`, azul-marinho `#003A70`, nome "Itaú BBA · Evidências UTAM"). Só cor e texto: o kit não traz logotipo nem fontes. Para outro cliente, `evidenceBrand` substitui o nome ou as cores do preset; cores em `#rgb` ou `#rrggbb`, valores inválidos são ignorados.

~~~json
{ "evidenceBrand": { "name": "Cliente · Evidências", "primary": "#123456", "accent": "#e05a00" } }
~~~

O botão do cabeçalho alterna claro e escuro. No primeiro acesso vale a preferência do sistema; depois, a escolha guardada no navegador. As cores de texto são ajustadas para manter contraste AA, então um tom da marca pode aparecer um pouco mais claro ou escuro. O contorno de foco e a barra de progresso usam contraste mínimo de 3:1.

## Specs próprios

O executor genérico registra os passos sozinho. Em um spec próprio, envolva os trechos que devem aparecer:

~~~js
const evidence = require('../lib/evidence');
await evidence.step('Abriu o painel de ajuda', () => page.openHelp());
~~~

O rótulo é exibido como escrito: não inclua dados de registro. Com a evidência desligada, `step` apenas executa a função.

## Retenção

As evidências acumulam a cada execução. Para remover as antigas:

~~~bash
npm run utam -- prune --dry-run
npm run utam -- prune --keep 10 --older-than 7d
~~~

- Alvos: sem opção, só as evidências. `--evidence`, `--logs` (`live/<run>.jsonl` e `.log`) e `--reports` (`reports/<run>.*`) escolhem exatamente o que entra.
- Ficam as `--keep` execuções mais recentes (padrão 20) e, com `--older-than` (`m`, `h` ou `d`), também tudo que for mais novo que o prazo.
- Também fica a execução com a evidência mais recente de cada cenário, para que todo cenário mantenha uma. Isso importa quando cada execução roda um cenário só. `--no-keep-per-scenario` desliga a regra; na retenção automática, use `"keepPerScenario": false`.
- Sempre ficam: a execução mais recente ou em andamento, as que têm manifesto em `.utam-state/runs` e a última com falha.
- O comando mostra o que vai sair e pergunta antes. Fora de um terminal, só remove com `--yes`.
- `runs/`, `latest.json` e o que estiver fora de `.utam-state` nunca são apagados.

A retenção automática vem desligada. Em `utam.project.json`, ela vale para as evidências ao fim de cada `run`:

~~~json
{ "stateRetention": { "keep": 20, "olderThan": "14d" } }
~~~

O `run` também avisa quando o disco tem menos de 1 GB livre ou `.utam-state` passa de 500 MB.

## Perfil do navegador

Cada `run` usa um perfil do Chrome em `.utam-state/tmp/chrome-<pid>-<execução>` e o remove ao terminar, inclusive após Ctrl+C. Se o processo for morto à força, a execução seguinte remove o perfil e encerra o que sobrou dela: ChromeDriver, o Chrome aberto com o perfil do kit e os workers do WDIO. Só processos do grupo daquela execução e com esses nomes são encerrados (POSIX). Executar o WDIO direto, sem o kit, mantém o perfil temporário padrão do ChromeDriver.
