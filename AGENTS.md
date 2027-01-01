# Kit UTAM

Leia [README.md](README.md) e [docs/agentes/playbook-utam.md](docs/agentes/playbook-utam.md) antes de operar. As integrações em `.agents/skills` e `.codex/agents` são opcionais.

Use `npm run utam -- inspect --component <nome> --limit 10` para descobrir o projeto. Confirme o alias e que a org é sandbox, inclusive para leitura. Escritas de massa e de UI exigem autorizações separadas (`allowDataWrites`, `allowUiWrites`). Use apenas massa sintética própria, preserve manifestos de limpeza incertos e revise evidências antes de compartilhá-las.

Mantenha regras específicas em fixtures e specs do consumidor. Não altere o kit durante a adoção sem demanda explícita. Consulte `report --failures` antes de ler logs completos.
