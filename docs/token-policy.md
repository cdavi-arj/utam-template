# Política de scripts e tokens

1. Execute `inspect --component nome --limit 10` antes de ler o projeto.
2. Use buscas por nomes e leia apenas arquivos relevantes. A descoberta retorna candidatos, não prova cobertura.
3. Gere arquivos com `generate`. Use planos para ações repetitivas.
4. Execute por `--scenario` ou `--component` durante a investigação.
5. Consulte `report --failures` antes de abrir logs completos.
6. Reserve interpretação para regras de negócio, desenho de cenários e causas ambíguas.

Scripts cuidam de operações determinísticas. O agente registra decisões e evidências em resumos curtos. Não compartilhe credenciais ou URLs de autenticação.
