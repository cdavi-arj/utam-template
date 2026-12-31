# Changelog

O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/). O projeto usa [SemVer](https://semver.org/lang/pt-BR/). Para atualizar uma cópia instalada, veja [docs/instalacao.md](docs/instalacao.md#b-atualizar-a-versão).

## [1.8.0] - 2026-12-31

### Adicionado
- Persona com `"loginAs": true`: a tela abre pelo Login As do administrador da sessão padrão, sem login próprio da persona. O runner confere pela tela que o usuário atual é o da persona e falha com explicação quando a org recusa a sessão dela (faixas de IP de login do perfil, políticas de sessão).

## [1.7.0] - 2026-12-31

### Adicionado
- `fixtureFactory` no catálogo ou no case: o cenário usa outra fábrica de massa, num grupo próprio, no mesmo manifesto e na mesma limpeza. Antes era preciso trocar a fábrica na configuração local para rodar esses cenários.

### Corrigido
- Uma execução cujo launcher foi morto à força deixava ChromeDriver, o Chrome do kit e workers do WDIO rodando por horas. A execução seguinte agora os encerra (só os do grupo daquela execução, em POSIX).

## [1.6.0] - 2026-12-31

### Adicionado
- Comando `prune`, para remover evidências antigas e, se pedido, logs e relatórios. Também no menu.
- `prune` mantém a evidência mais recente de cada cenário (`--no-keep-per-scenario` desliga).
- A criação da massa escreve o andamento no log ao vivo: o `monitor` mostra "massa: criando · X de N conjuntos · R registros criados" (no início, no fim e no máximo a cada 2 s).
- `cleanup --run` escreve no log ao vivo da execução: o `monitor` e o `live` mostram "limpando · X de N registros excluídos" e, ao fim, a massa como limpa e o cabeçalho com "limpeza completed pelo cleanup --run".

### Corrigido

- Cada execução usa um perfil do Chrome próprio em `.utam-state/tmp`, removido ao final, inclusive depois de Ctrl+C. Antes, o ChromeDriver deixava um perfil temporário na pasta do sistema a cada sessão encerrada à força (cerca de 35 MB cada). Perfis de execuções mortas são removidos na execução seguinte.

> Ao atualizar: os perfis antigos (`org.chromium.Chromium.scoped_dir.*` na pasta temporária do sistema) não são apagados pelo kit; remova os antigos manualmente, se ocuparem espaço.
- Retenção automática opcional no fim do `run`, com a chave `stateRetention`. Desligada por padrão.
- Aviso no início do `run` com menos de 1 GB livre no disco ou `.utam-state` acima de 500 MB.

## [1.5.0] - 2026-12-30

### Adicionado
- Relatório de evidências em HTML, com prints, player, dados da org, personas e temas (`neutral`, `itau`).
- Comando `progress`, com `--watch`.
- Comando `monitor`: progresso, log ao vivo, falha e massa numa tela.
- No `monitor`: totais da sessão (`--since`), histórico (tecla `h`), passo do cenário atual e aviso de travamento (`--stall`) ou de launcher encerrado. O `run-start` grava o `pid`.
- Perguntas do `run` em terminal (acompanhamento, evidências, abrir o relatório, limpeza pendente), com as opções `--monitor`, `--log`, `--monitor-window`, `--open-report`, `--ask`, `--yes` e `--no-input`. Preferências em `runPreferences`.
- Menu numerado em `npm run utam` sem comando, ou `menu`.
- Opções `--evidence` e `--no-evidence` no `run`. Chaves `evidence`, `evidenceIdentity`, `evidenceTheme` e `evidenceBrand`.
- `docs/instalacao.md`, `CHANGELOG.md`, `SECURITY.md` e modelos de PR e de issue.

### Alterado
- `live --follow` sem `--run` espera a primeira execução, segue as seguintes e só sai com Ctrl+C.

### Atualização
- A evidência fica ligada por padrão na execução local e desligada na CI. Use `--no-evidence` ou `"evidence": false` para desligar.
- Prints podem conter dados da org. Revise antes de compartilhar.
- O padrão de `evidenceIdentity` é `full`. Use `basic` para omitir nome e username.
- Em terminal fora da CI, o `run` passa a perguntar. Em scripts que rodam num terminal, use `--yes`.
- Em scripts que usavam `live --follow` sem `--run`, informe `--run`.

## [1.4.0] - 2026-12-30

### Adicionado
- Comando `explore` para descobrir seletores.
- `cleanupSummary`, estado `cleanup-pending` e `run --stop-after-fixtures`.
- `fixtureScope`, `fixtureGroup`, `fixtureParams`, `fixtureOrgAlias` e alias por persona.
- Ações `contains`, `match`, `check`, `uncheck` e `dialog`.
- Modelos `invalidRecovery` e `requiredOnSave`; `generate-plan --replace`.
- `lib/utam-component` para specs próprios.
- CI no Windows.

### Alterado
- A massa usa REST composite e consultas, no lugar de Apex anônimo.
- `run --scenario` ou `--spec` sem `--suite` infere a suíte pelo catálogo.

### Atualização
- Se a massa deve ser criada por outro usuário, configure `fixtureOrgAlias`, na mesma sandbox.
- A sessão do Salesforce CLI precisa permitir chamadas REST. No CLI 2.136.8 ou posterior, o token vem de `sf org auth show-access-token`.
- Termine ou limpe execuções pendentes antes de atualizar.

## [1.3.0] - 2026-12-30

### Adicionado
- Comandos `assemble`, `check` e `version`. `.npmrc` distribuído.

### Alterado
- O executor usa o clique nativo e confere se o alvo está coberto.
- `upgrade` recusa downgrade, falha em conflito e roda `check` no alvo.
- Node 25 passa a ser recusado.

### Atualização
- Um `.npmrc` próprio dentro da cópia do kit gera conflito. Mova o conteúdo para `~/.npmrc`.

## [1.2.0] - 2026-12-30

### Adicionado
- Contrato do aceite na geração, logs ao vivo (`live`) e guarda de acesso à org.

### Alterado
- A limpeza exige prova de propriedade dos registros.
- Falha de elemento passa a ser classificada como problema do teste, não como defeito da aplicação.

### Atualização
- Revise `cleanupRelations`, transições, persistências e passos `hidden`. Veja [migrar uma cópia](docs/adoption.md#migrar-uma-cópia).

[1.5.0]: https://github.com/cdavi-arj/utam-template/compare/v1.3.0...v1.5.0
[1.3.0]: https://github.com/cdavi-arj/utam-template/releases/tag/v1.3.0
