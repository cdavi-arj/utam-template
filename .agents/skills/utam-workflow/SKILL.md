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
6. Gere cenários com resultados observáveis e massa própria. Compile, execute a suíte solicitada e consulte `report --failures`. Registre lacunas e diferencie falha da aplicação, do teste e da infraestrutura.

# Política de contexto

Scripts executam operações repetitivas. O agente interpreta regras e decide prioridades. Leia logs completos apenas para investigar uma falha específica.
Não invente critérios, seletores, permissões ou aliases. Não registre credenciais ou dados de sessão.
