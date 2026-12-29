# Política de scripts e tokens

1. Execute `inspect --component nome --limit 10` antes de explorar o projeto. Use `--no-cache` quando precisar forçar descoberta nova.
2. Busque nomes e leia só arquivos relevantes. Descobertas são candidatas, não prova de cobertura.
3. Use `plan --questions-only` para agrupar decisões ausentes. Preserve respostas num JSON separado e evite repetir perguntas resolvidas.
4. Use `generate-plan --dry-run` para revisar a lista de arquivos e padrões do `catalog` com bindings explícitos. Só depois grave, compile e revise os cenários.
5. Use `changed` e `run --changed` para limitar seleção ao impacto mapeado. Resolva arquivos sem mapeamento antes de ampliar a execução.
6. Use `selectors --strict` e `evaluate` para verificações rápidas e reproduzíveis.
7. Consulte `report --failures` antes de abrir logs completos. Leia saída integral somente para falha específica.
8. Reserve interpretação para regras de negócio, critérios de aceite, desenho de cenários e causas ambíguas.

Os scripts cuidam de operações determinísticas. Cache, relatórios e métricas ficam em `.utam-state`, fora do Git. Métricas registram duração e resultado. Consumo de tokens é registrado somente se o processo chamador fornecer `UTAM_AGENT_INPUT_TOKENS` e `UTAM_AGENT_OUTPUT_TOKENS`. O kit não estima uso nem trata essas variáveis como fonte auditada. Nunca persista credenciais, cookies ou URLs de autenticação.
