# Contribuição

Crie uma branch para cada mudança e abra um PR com escopo, impacto e resultado dos testes. Preserve arquivos do consumidor e reveja o diff antes de publicar.

Com Node 24, rode `npm ci`, `npm test`, `npm run compile`, `npm run evaluate`, `npm run utam -- selectors --strict` e `npm run audit:high`. Se alterar arquivo distribuído, rode `npm run release:manifest` e depois `npm run release:check -- --strict`. Registre falhas e verificações que não pôde executar.

Arquivos pessoais de contexto ou de ferramentas locais ficam fora do Git por `.git/info/exclude`, que vale só para o seu clone. Não os acrescente ao `.gitignore` distribuído.

Não inclua em issues, PRs ou commits credenciais, configuração local, dados da org ou evidências sensíveis. Consulte [SECURITY.md](SECURITY.md) para reportar vulnerabilidades.
