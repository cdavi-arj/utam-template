# Logs UTAM em tempo real

`npm run utam -- run ...` mostra eventos conforme o WebdriverIO executa a suíte. Os mesmos eventos ficam em `.utam-state/live/<execução>.jsonl`; `latest.json` aponta para a execução ativa ou mais recente.

Em outro terminal, acompanhe uma execução ativa:

~~~bash
npm run utam -- live --follow
~~~

Consulte os eventos da última execução concluída:

~~~bash
npm run utam -- live
~~~

Sem `--run`, o `live --follow` espera a primeira execução ("aguardando execução..."), segue as seguintes e só sai com Ctrl+C. Com `--run`, acompanha apenas aquela execução.

## Progresso

~~~bash
npm run utam -- progress
npm run utam -- progress --watch 10
npm run utam -- progress --run "$ID"
~~~

`progress` resume em poucas linhas a execução mais recente: suíte e filtro, estado, cenários iniciados e esperados, aprovados, falhos, pendentes, sem resultado e não iniciados, tempo decorrido, estimativa de término, cenário atual, última ação, até 8 concluídos (✓ aprovado, ✗ falhou, … pendente), os que falharam, a massa, avisos e o caminho do relatório de evidências. `--watch [segundos]` (padrão 30) limpa a tela e repete até Ctrl+C, passando sozinho para a execução nova. Com `--run`, fica na execução informada. O total esperado vem da seleção; com `--changed`, aparece depois de calculado o impacto. A estimativa cobre só os cenários, sem a limpeza nem as evidências: usa a duração média mais o intervalo entre eles, e some durante a limpeza. Uma execução que termina antes dos cenários mostra o motivo. Se o processo morreu, o estado é "interrompida", e não "rodando". Sem total, o resumo mostra quantos cenários há na própria execução ("1 cenário nesta execução").

O runner registra início e fim de cenário, setup e limpeza quando há fábrica configurada. Um cenário com `hidden` fica como aguardando controle e recebe o resultado final quando a execução termina. O executor genérico também registra navegação, tela e ações sem gravar valores dos campos. Specs personalizados podem emitir eventos por app/contexto com `require('../lib/live-log').create()`.

O log evita valores pessoais, URLs, IDs de Salesforce e credenciais. Arquivos ficam sob `.utam-state`, são locais e devem permanecer ignorados pelo Git. Mantenha a saída curta, com uma linha por etapa significativa.

A saída do WebdriverIO passa por uma limpeza que reduz o HTML ao nome do elemento. Ela vale linha a linha, com dois limites. Um atributo que continua na linha seguinte é juntado por até 10 linhas. Acima disso, ou se a saída terminar com ele aberto, as linhas saem separadas e a continuação do valor aparece. O conteúdo de um elemento que se espalha por várias linhas também aparece. Não escreva HTML, `outerHTML` nem dados da tela no console de specs e Page Objects. Trate o console bruto da CI como dado sensível.

## Monitor

~~~bash
npm run utam -- monitor
npm run utam -- monitor --interval 500
npm run utam -- monitor --run "$ID"
npm run utam -- monitor --since 2h --stall 300
~~~

`monitor` ocupa a tela do terminal e a redesenha a cada `--interval` milissegundos (padrão 1000, de 100 a 60000). No topo fica o resumo do `progress` e a linha da massa. Embaixo, o fim do log, na altura que sobrar. Sem `--run`, passa sozinho para cada execução nova. A tela anterior volta ao sair, inclusive em erro, Ctrl+C e `SIGTERM`. `NO_COLOR` desliga as cores. Sem TTY, sai texto simples a cada intervalo, sem teclas; se ainda não houver execução, informa isso e sai com código 1.

Quando um cenário falha, uma faixa vermelha mostra o cenário, o último passo e a mensagem sanitizada, até a execução acabar.

A mensagem longa ocupa até três linhas. Uma falha dispensada só volta se o cenário falhar de novo em outra tentativa.

Em terminal baixo, as linhas secundárias (histórico, últimos, evidências) saem primeiro; estado, falha e recuperação da massa ficam.

A primeira linha soma a **sessão**: execuções ativas desde a meia-noite local (ou desde `--since HH:MM`, `2h`, `30m`; uma hora que ainda não chegou é a de ontem), cenários ✓/✗, taxa, duração média por cenário e a última falha. Assim, quem roda um cenário por execução continua vendo o avanço.

A tecla `h` troca o log pelo **histórico** da sessão, do mais recente ao mais antigo: hora, resultado, duração, contagem, limpeza e até três cenários, com prioridade para os que falharam. "instável" marca a execução com um cenário que falhou e depois passou na sessão.

Durante um cenário aparecem id, tipo, app, o passo `N/M` (M vem de `cases/<id>.json`; sem o arquivo, só N), a ação em andamento em linguagem simples e o tempo no cenário e no passo.

Sem evento novo por mais de `--stall` segundos (padrão 120), uma faixa amarela avisa possível travamento. Cada evento grava o PID de quem o escreveu. Se o launcher não existir mais, mas o runner continuar vivo, o estado é "rodando sem o launcher" e o `c` segue recusado. Se todos os eventos tiverem PID, nenhum desses processos existir e o log não tiver o evento final, aparece "processo encerrado sem fechar o log" e, havendo massa criada, o `c` é liberado. Logs de versões até a 1.8.0 só têm o PID do launcher: com ele morto, o estado do runner é desconhecido, o `c` fica recusado e a tela pede para conferir antes de limpar. Um log sem evento final e sem processo que se possa conferir, parado há mais de 1 hora, aparece como "provavelmente interrompida (sem atividade há X)"; isso só muda a exibição e não libera o `c`.

| Tecla | Ação |
|---|---|
| d | Dispensa a faixa de falha. Aparece no rodapé quando há faixa. |
| e | Abre o relatório de evidências, quando já gerado. |
| h | Alterna entre o log e o histórico da sessão. |
| f | Mostra no log só o cenário com falha; de novo, remove o filtro. |
| c | Com limpeza pendente ou falha, ou com todos os processos do log mortos e massa criada, pede confirmação (y/N) e roda `cleanup --run <id>`. |
| q, Ctrl+C | Sai do monitor. A execução observada continua. |

A linha da massa mostra criando, criada, em uso, limpando, limpa ou falha, conforme os eventos. Se a execução terminar com `cleanup-pending` ou `cleanup-failed`, traz o comando de recuperação. Ao sair durante um cleanup iniciado pelo monitor, o processo espera o fim dele. Logs sem PID (de versões anteriores) e um PID já reutilizado pelo sistema continuam aparecendo como rodando, com o `c` indisponível. Nesses casos, confirme que ela parou e rode o `cleanup` pelo terminal.

## Perguntas do run

O `run` só pergunta quando stdin e stdout são um terminal, fora da CI e sem `--yes` ou `--no-input`. Fora disso o comportamento não muda e as preferências salvas são ignoradas.

| Pergunta | Padrão | Flag que pula |
|---|---|---|
| Como acompanhar: monitor nesta janela, log simples ou monitor em outra janela | monitor nesta janela | `--monitor`, `--log`, `--monitor-window` |
| Gerar o relatório HTML com prints e vídeo (player)? Sempre perguntada no terminal, mesmo com preferências salvas | a escolha salva ou a regra da evidência | `--evidence`, `--no-evidence` |
| Abrir o relatório ao final? (com evidência ligada) | sim | `--open-report` |
| Lembrar as escolhas neste projeto? | não | |

As escolhas lembradas vão para `runPreferences` (`follow`, `evidence`, `openReport`) no `utam.project.json`, que o Git ignora. A pergunta da evidência aparece sempre; a escolha salva vira só o padrão. `--ask` ignora as preferências e pergunta tudo de novo.

No monitor nesta janela não há teclas: o Ctrl+C continua interrompendo a execução, e o monitor fica na tela durante a limpeza. A saída do WebdriverIO vai só para `.utam-state/live/<id>.log`. Ao terminar, o resumo aparece na tela normal.

O monitor em outra janela usa o Terminal no macOS, `start` no Windows e `x-terminal-emulator` ou `gnome-terminal` no Linux. Sem suporte, o monitor fica na mesma janela.

Depois da execução: com falha e evidência, pergunta se abre a evidência; com limpeza pendente ou falha, mostra o comando e pergunta se executa (padrão não); com sucesso, abre o relatório se você pediu.

## Investigar uma falha na CI

Guarde o código de saída de `run`. Os comandos de consulta devolvem o resultado da leitura. Use o mesmo ID hexadecimal para evitar confusão entre execuções simultâneas. Os ponteiros `latest.json` são links simbólicos para a última execução iniciada. O ambiente deve permitir criar esses links.

~~~bash
npm run utam -- report --run "$ID" --failures
npm run utam -- report --run "$ID" --html --output ".utam-state/reports/$ID.html"
npm run utam -- live --run "$ID" --follow
~~~

Com `--run`, o acompanhamento espera a linha completa, encerra no evento final e expira após cinco minutos sem progresso. Se o log não existir, a consulta falha. O relatório em `.utam-state/reports/` é a referência quando o log ao vivo falha.

| Estado | Ação |
|---|---|
| passed | Confira se a seleção cobre o impacto solicitado. |
| blocked | Confira a fase, o alvo, a persona, as autorizações e a preparação da massa. |
| incomplete | Examine pendências e coverage.unobserved, inclusive o app que faltou. |
| failed | Revise o passo, a categoria e a próxima ação em diagnostic. |
| infrastructure-error | Confira a sessão, o driver, a rede e o processo do launcher. |
| cleanup-pending | A execução parou antes da limpeza. Rode o comando mostrado em `recovery.command`. |
| cleanup-failed | A limpeza rodou e falhou. Leia a causa em `failure.cleanupFailure`, preserve o manifesto e siga a [recuperação](fixtures.md). |

A categoria `element-not-found` indica que um `visible` nunca encontrou o elemento. Pode ser seletor errado ou ausência real. Uma classificação de aplicação é uma hipótese. Confira primeiro o Page Object, os dados e o critério. Um processo morto antes da finalização pode deixar o relatório inicial incompleto. Verifique também os manifestos pendentes. Use títulos e mensagens técnicas sem conteúdo de campos. A filtragem de padrões conhecidos não protege texto arbitrário emitido por código personalizado. Não publique o diretório de estado bruto.

## Interromper uma execução

Um Ctrl+C encerra a execução com código 130. O launcher recebe o sinal e envia ao WebdriverIO um único `SIGTERM`, porque com `SIGINT` a versão 9 sai na hora e abandona os workers. Repetições do mesmo Ctrl+C em até um segundo são ignoradas. Outro Ctrl+C depois disso encerra todos os processos à força. Em macOS e Linux o launcher também encerra workers e drivers que sobrarem. O relatório é finalizado e, se havia massa, o estado é `cleanup-pending`, com o comando de recuperação no relatório, no HTML e no evento final do log. Um sinal durante a conferência de carga também encerra os processos da conferência. Siga a [recuperação](fixtures.md).

## Criação da massa

Com uma fábrica de massa, a preparação emite `fixture-progress` a cada lote de registros e a cada conjunto criado (no máximo a cada 2 segundos, sempre no início e no fim): `X de N conjuntos · R registros criados`. O `monitor` mostra o andamento na linha da massa, e o aviso de travamento não dispara enquanto ela avança.

## Limpeza

A limpeza ao fim da execução, e a compensação de uma preparação que falhou, emitem `cleanup-start`, `cleanup-progress` (`X de N registros excluídos`) e `cleanup-finish`, com a causa quando falha. A montagem das evidências começa com `evidence-start`.

## Limpeza manual

`npm run utam -- cleanup --run <id>` escreve no log ao vivo da própria execução (`cleanup-start`, `cleanup-progress` a cada lote, no máximo a cada 2 segundos, e `cleanup-finish`). O `monitor` mostra o andamento na linha da massa e, ao fim, a execução com a limpeza concluída. Se o processo da limpeza morrer ou falhar, a linha volta a trazer o comando de recuperação.
