---
name: utam-workflow
description: Planejar, criar e executar testes Salesforce Lightning com UTAM, massa própria e perguntas focadas.
---

# Fluxo UTAM

1. Leia as instruções locais e extraia escopo, modo e decisões já informadas. Não repita perguntas respondidas na conversa.
2. Execute `inspect --component nome --limit 10`. Leia somente os critérios, Page Objects e specs relevantes. Referências encontradas são candidatos.
3. Monte o contexto de `plan` conforme docs/intake.md. Separe comportamento observado no código de resultado aceito pelo negócio. Inclua a origem e uma descrição legível de cada regra.
4. Use `plan --input contexto.json --questions-only`. Resolva tarefas técnicas com busca e reutilização. Pergunte ao usuário somente as decisões em `questions`, por prioridade, em grupos de até três. Use a ferramenta de perguntas disponível ou uma pergunta curta em chat. Mostre opções apenas quando forem reais.
5. Registre respostas explícitas em um arquivo de respostas e execute o plano novamente. Reutilize decisões compartilhadas. Se o usuário não souber, registre desconhecido e mantenha o cenário pendente. Não transforme suposições em aprovação.
6. Quando o plano estiver pronto e o modo for `generate` ou `execute`, use `generate-plan --input contexto.json --answers respostas.json --dry-run`; revise arquivos antes de repetir sem `--dry-run`. Compile Page Objects e specs. Reaproveite modelos de `catalog` com bindings explícitos quando reduzirem trabalho sem ocultar comportamento. Não sobrescreva arquivos divergentes.
7. Para execução, selecione somente a suíte ou cenários solicitados. `changed --base REV` mostra impacto e `run --changed --base REV` exige vínculo conhecido. Confirme o alias e o escopo antes de executar. Consulte `report --failures`. Registre lacunas e diferencie falha da aplicação, do teste e da infraestrutura.
8. Use sandbox identificada inclusive para leitura. Confirme separadamente allowDataWrites para a fábrica e allowUiWrites para click, set ou specs com escrita. Exija appObserver para comprovar apps. Valide o marcador de cada relação de limpeza e preserve manifestos incertos. Confira excluded e unobserved, o código de run e report --failures antes de declarar sucesso.
9. Escreva cenários que possam falhar. Verifique o estado inicial de uma transição no mesmo elemento e com a mesma leitura do resultado. Marque com `confirmsSave` o sinal observado de gravação antes de recarregar. Se a tela não mostrar sinal, confirme com o passo `record`, que consulta o registro da massa. Sem nenhuma das duas provas, use `pending` e registre o motivo. Dê a todo passo hidden um controle positivo na mesma execução. Registre em source a frase que confirma uma regra com authority user. Consulte docs/scenarios.md.

# Política de contexto

Scripts executam operações repetitivas, incluindo geração segura, seleção incremental e avaliações. Use `evaluate` para testar mudanças na política de perguntas. O agente interpreta regras e decide prioridades. Leia logs completos apenas para investigar uma falha específica. Cache e métricas ficam localmente em `.utam-state`; métricas de tokens só existem quando fornecidas pelo processo chamador.
Não invente critérios, seletores, permissões ou aliases. Não registre credenciais ou dados de sessão.
