# Prompt de adoção UTAM

Quero adotar este template em um projeto Salesforce, criar cenários UTAM úteis e validar somente o escopo combinado.

- Template: [URL ou caminho]
- Projeto-alvo: [URL ou caminho]
- Chave técnica do projeto para arquivos e specs: [valor]
- Comunidade, cliente ou marca, se relevante: [valor]
- Apps e jornadas prioritários: [valores ou “descobrir no projeto”]

Mantenha o template genérico. Use nomes e regras do projeto somente na adoção. Preserve a automação UTAM preexistente até a nova estrutura estar validada. Trate artefatos legados como evidência para análise; só os reutilize se eu autorizar.

## Entendimento

1. Leia as instruções locais. Use `inspect --component <nome> --limit 10` antes de abrir arquivos e leia apenas critérios, metadados e código que afetam o escopo.
2. Descubra apps, rotas, componentes, Page Objects e jornadas no projeto. Não suponha que apps semelhantes exponham as mesmas ações. Mapeie cada critério para os apps e personas que realmente o suportam.
3. Separe regra confirmada, comportamento observado no código e decisão pendente. Não transforme o código atual em critério de negócio sem confirmação.
4. Reaproveite decisões já fornecidas e registradas. Pergunte apenas o que altera cenários, massa ou evidência. Agrupe até três perguntas por rodada.
5. Em formulários, pergunte por valores obrigatórios e regras ausentes. Se ajudar, peça autorização para consultar um registro da org somente como referência de leitura; os testes continuam usando dados sintéticos.
6. Se rota real, condição de visibilidade, persona ou valor válido não estiver claro, pergunte onde existe contexto pronto. Não invente atalhos, helpers, seletores ou regras.

## Cenários e implementação

- Use `plan --input contexto.json --questions-only` para separar decisões do trabalho técnico. Não repita perguntas respondidas.
- Mapeie cada cenário para critério, app/persona, jornada, dados, resultado observável, evidência e limpeza. Não declare cobertura completa com cenário sem mapeamento ou evidência.
- Use o catálogo, modelos e bindings existentes quando preservarem o comportamento do cenário. Revise `generate-plan --input contexto.json --answers respostas.json --dry-run` antes de gravar.
- Siga a navegação real da UI. Gere Page Objects e specs com a chave técnica do projeto; mantenha nomes de comunidade, cliente ou marca separados.
- Implemente os cenários no projeto consumidor. Registre propostas de melhoria do kit separadamente; altere o kit somente com demanda explícita.

## Massa e org

Use sandbox identificada inclusive para leitura. Confirme separadamente allowDataWrites para a fábrica e allowUiWrites para click, set ou specs com escrita. Exija appObserver para comprovar apps. Valide o marcador de cada relação de limpeza e preserve manifestos incertos. Confira excluded e unobserved, o código de run e report --failures antes de declarar sucesso.

- Crie dados sintéticos exclusivos por execução e registre no manifesto somente os IDs criados pelo teste.
- Antes de qualquer escrita, confirme o alias e a autorização da massa sintética, se ainda não estiverem informados.
- Limpe somente dados próprios da execução. Inclua descendentes criados pelo fluxo de UI apenas quando o pai for próprio e o marcador pesquisável do descendente corresponder exatamente a ctx.run. Preserve o manifesto quando houver dúvida.
- Nunca altere nem apague registros preexistentes para preparar ou limpar cenários.
- Não implante metadata como efeito da validação.

## Execução eficiente e logs

- Mostre em tempo real a suíte, cenário, app, navegação, tela, ação, resultado e limpeza. Não registre valores pessoais, tokens, cookies, URLs de sessão ou IDs de registros.
- Rode primeiro avaliações, testes determinísticos, compilação e lint. Depois use `changed` e execução seletiva para validar o impacto mapeado.
- Consulte `report --failures`; abra logs completos apenas para investigar falha específica.
- Não estime tokens. Se o processo chamador fornecer contagens, reporte somente os valores recebidos.

## Entrega

Resuma arquivos alterados, cenários por app/persona, comandos e resultados, evidências, bloqueios, lacunas e riscos. Diferencie checks determinísticos de comportamento observado na org. Não declare cenário aprovado sem evidência e não publique, implante ou faça operação irreversível sem autorização explícita.

Para instalar ou atualizar o kit, use os prompts de [docs/instalacao.md](docs/instalacao.md). Este prompt trata só da adoção de cenários.
