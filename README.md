# Template UTAM para Salesforce

Kit Node que transforma critérios de aceite em cenários UTAM para Lightning, executa em sandbox e entrega evidências.

![versão 1.10.0](https://img.shields.io/badge/vers%C3%A3o-1.10.0-blue)
![Node >=24.22.1 <25](https://img.shields.io/badge/Node-%3E%3D24.22.1%20%3C25-339933)
![UTAM 4.0.8](https://img.shields.io/badge/UTAM-4.0.8-00a1e0)

## Para quem é

Times Salesforce que querem testes de interface ligados ao aceite, com massa controlada e evidência revisável.

## Principais recursos

- Massa sintética, com limpeza e recuperação.
- Guarda de sandbox e de org. Escrita desligada por padrão.
- Cenários a partir do aceite, com contrato (`plan`, `generate-plan`).
- Seleção por impacto (`changed`, `run --changed`).
- Descoberta de seletores (`explore`).
- Evidências em HTML com prints e player.
- Acompanhamento com `live`, `progress` e `monitor`.

## Início rápido

**Com um agente:** use o [prompt de instalação](docs/instalacao.md#a-instalar-no-projeto) e o [playbook UTAM](docs/agentes/playbook-utam.md) dentro do projeto.

**Manual:** com Node 24, npm, Git e a tag escolhida, na raiz do projeto Salesforce:

~~~bash
KIT_REPO='<url do repositório do kit>'
git clone --depth 1 --branch vX.Y.Z "$KIT_REPO" /tmp/utam-kit-src
mkdir .utam-kit && git -C /tmp/utam-kit-src archive HEAD | tar -x -C .utam-kit
npm ci --prefix .utam-kit
npm --prefix .utam-kit run utam -- init --project-root ..
~~~

No terminal, `npm run utam` sem comando abre um menu com as ferramentas mais usadas e mostra o comando de cada uma. O `run` pergunta como acompanhar, se gera evidências e se abre o relatório. Agentes, CI e pipes não veem perguntas. Veja [Perguntas do run](docs/live-logs.md#perguntas-do-run).

Depois, use o [prompt de adoção](PROMPT.md) para criar os cenários. Os comandos abaixo rodam dentro de `.utam-kit`, como `npm run utam -- <comando>`.

## Comandos

| Comando | O que faz |
|---|---|
| `menu` (ou sem comando) | Menu numerado, em terminal. |
| `init [--project-root ..]` | Cria `utam.project.json`. |
| `inspect [--component]` | Localiza fontes, specs e configurações do projeto. |
| `plan --input` | Aponta as perguntas e decisões pendentes. |
| `generate-plan --input [--dry-run]` | Gera os cenários de um plano. |
| `generate --name --route ...` | Gera um cenário direto. |
| `catalog` | Lista os modelos de cenário. |
| `explore --route` | Descobre seletores numa rota da sandbox. |
| `evaluate` | Roda as avaliações locais do planejador. |
| `selectors [--strict]` | Aponta seletores frágeis. |
| `check` | Valida os cenários, sem org. |
| `changed [--base]` | Mostra os cenários afetados. |
| `run [--suite] [--scenario] [--changed]` | Executa na sandbox. |
| `cleanup --run` | Limpa a massa de uma execução pendente. |
| `report [--failures] [--html]` | Mostra o resultado. |
| `live [--follow]` | Mostra o log. |
| `progress [--watch]` | Resume o andamento. |
| `monitor` | Tela única com progresso, log, falha e massa. |
| `prune [--keep n] [--older-than 7d] [--dry-run]` | Remove evidências antigas; `--logs` e `--reports` escolhem outros alvos. |
| `metrics` | Resume as métricas locais. |
| `assemble --consumer --dest` | Monta uma cópia para um consumidor separado. |
| `version` | Confere os arquivos do kit com o manifesto. |
| `upgrade --target [--apply \| --rollback id]` | Simula, aplica ou reverte uma atualização. |

Opções completas: `npm run utam -- help`. Antes do `run`, compile com `npm run compile`.

## Layouts

1. Kit em `.utam-kit` dentro do projeto: descobre, gera e executa.
2. Consumidor em repositório separado, com `assemble`: executa na cópia montada.
3. Configuração externa (`UTAM_PROJECT_CONFIG`): só descoberta e impacto.

Detalhes em [docs/adoption.md](docs/adoption.md).

## Segurança e dados

- Só sandbox, inclusive para leitura.
- `allowDataWrites` e `allowUiWrites` começam desligadas.
- Nenhuma credencial no repositório. A autenticação é a do Salesforce CLI.
- `utam.project.json` e `.utam-state` ficam fora do Git.
- Prints e relatórios são locais. Podem conter dados da org; revise antes de compartilhar.
- Veja [SECURITY.md](SECURITY.md).

## Documentação

| Documento | Assunto |
|---|---|
| [Instalação e atualização](docs/instalacao.md) | Prompts e passo a passo |
| [Playbook para agentes](docs/agentes/playbook-utam.md) | Operação e limites de autorização |
| [Migração corporativa](docs/migracao.md) | Checklist para publicar a base |
| [Adoção](docs/adoption.md) | Layouts e migração |
| [Perguntas e respostas](docs/intake.md) | Planejamento |
| [Cenários](docs/scenarios.md) | Modelos, contrato e seletores |
| [Massa](docs/fixtures.md) | Fábrica, limpeza e recuperação |
| [Evidências](docs/evidencias.md) | Relatório, personas e tema |
| [Logs](docs/live-logs.md) | `live`, `progress` e `monitor` |
| [Evolução](docs/evolution.md) | Impacto, CI e publicação |
| [Tokens](docs/token-policy.md) | Política de scripts e tokens |
| [Skill](.agents/skills/utam-workflow/SKILL.md) e [agente](.codex/agents/utam-specialist.toml) | Integrações opcionais |

## Versão e atualização

Versão atual: 1.10.0. Mudanças em [CHANGELOG.md](CHANGELOG.md). Para atualizar, use o [prompt de atualização](docs/instalacao.md#b-atualizar-a-versão).

Política SemVer:
- Maior: quebra configuração, case ou spec.
- Menor: recurso novo compatível.
- Correção (patch): só corrige.

## Como contribuir

Siga [CONTRIBUTING.md](CONTRIBUTING.md). Antes do PR, rode:

~~~bash
npm ci
npm test
npm run compile
npm run evaluate
npm run utam -- selectors --strict
npm run release:manifest
npm run release:check -- --strict
npm run audit:high
~~~

As exceções transitivas conhecidas do audit estão justificadas em [SECURITY.md](SECURITY.md).
