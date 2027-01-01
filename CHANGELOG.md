# Changelog

O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/). O projeto usa [SemVer](https://semver.org/lang/pt-BR/). Para atualizar uma cópia instalada, veja [docs/instalacao.md](docs/instalacao.md#b-atualizar-a-versão).

## [1.10.0] - 2026-12-31

### Adicionado
- Playbook de agentes, guia de contribuição e checklist de migração corporativa.
- Versão Node 24 em `.nvmrc` e `.node-version`; audit de segurança na CI.

### Corrigido
- `check` acusa dependências do kit e do consumidor que não resolvem; glob sem correspondência e arquivo da aplicação ausente continuam válidos. `assemble` recusa dependências do layout embutido com instrução de migração.
- `audit:high` executa no Windows.
- `monitor` sem TTY e sem execução termina com mensagem e código 1.
- Dependências transitivas corrigidas sem trocar a versão principal do WebdriverIO.

## [1.9.0] - 2026-12-31

### Alterado
- `monitor` e `progress`: enquanto a massa é criada, a linha de cenários diz "aguardando a massa · N previstos" em vez de "0 iniciados de N", e a última ação mostra a contagem de conjuntos. A primeira linha do monitor passa de "sessão desde" para "histórico desde", deixando claro que soma todas as execuções do período.
- `monitor` e `progress`: resultados de cenário e de limpeza em português (`passou`, `limpeza concluída`). O estado da execução mantém o código do `report`.
- `monitor`: em terminal baixo ou estreito, as linhas secundárias saem antes do estado, da falha e da recuperação; o histórico traz o resultado antes dos cenários e lista até três; o rodapé mostra `c` e `d` só quando valem.

### Adicionado
- Limpeza ao fim da execução e compensação de uma preparação que falhou com contagem no log (`cleanup-progress`), e `evidence-start` na montagem das evidências.
- `progress`: linha da massa, cenários que falharam e motivo de uma execução encerrada antes dos cenários.
- Cada evento do log grava o PID de quem o escreveu.

### Corrigido
- Estimativa de término: considera o intervalo entre cenários e o tempo do cenário atual, e some na limpeza e com o processo morto.
- Contadores: "aguardando controle", "sem resultado" e "não iniciados" aparecem à parte; uma nova tentativa substitui o resultado anterior; total zero ou menor que o iniciado não gera "2 iniciados de 1".
- `progress` mostrava como rodando uma execução cujo processo morreu, e pedia recuperação depois de um `cleanup --run` concluído.
- `monitor` e `progress`: em log de versão anterior, que só tem o PID do launcher, a morte dele não prova que o runner parou. O estado aparece como desconhecido e o `c` só é liberado com o evento final ou com todos os PIDs do log mortos.
- `monitor` e `progress`: log sem evento final, sem processo que se possa conferir e parado há mais de 1 hora aparece como "provavelmente interrompida (sem atividade há X)", e não "rodando".
- `monitor`: a primeira linha contava como pendente o cenário que aguarda controle; agora os dois aparecem à parte.
- `monitor`: a limpeza da própria execução aparecia como `cleanup --run`; um `cleanup --run` que falhou ou morreu não aparecia; o `c` era liberado com o runner ainda ativo; o cenário atual continuava na tela durante a limpeza.
- `monitor`: uma falha dispensada voltava no resultado final e uma nova falha do mesmo cenário não aparecia; o passo podia vir da tentativa anterior; avisos de tecla não saíam da tela; uma linha do log sem tipo derrubava a tela.
- Histórico: execução em andamento com falha aparecia como encerrada, 100% com falhas por arredondamento, duração somava a limpeza posterior, e log só de limpeza contava como execução. `--since` com hora futura vale para ontem.
- A criação de um conjunto grande registra cada lote, sem falso aviso de travamento. A causa de uma limpeza que falhou vai para o log.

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
- Relatório de evidências em HTML, com prints, player, dados da org, personas e temas configuráveis.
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
