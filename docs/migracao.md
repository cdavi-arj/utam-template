# Migração para o repositório corporativo

1. Copie uma revisão aprovada com `git archive HEAD | tar -x -C <destino-vazio>` para levar somente a árvore atual, sem histórico de desenvolvimento.
2. Defina a URL aprovada em `KIT_REPO`, o registry npm corporativo, a licença e o canal interno de segurança com os responsáveis. Não invente esses valores e não grave credenciais em `.npmrc`.
3. Configure `npm config set registry <URL>` no ambiente de instalação ou no `~/.npmrc` sem versionar credenciais. Use `node` e `npm` da mesma instalação Node 24. O lockfile mantém URLs públicas; valide `npm ci` num runner corporativo e adapte a resolução somente se a plataforma exigir.
4. Mantenha GitHub Actions se for a esteira aprovada. Em outra esteira, porte a sequência de `.github/workflows/ci.yml`: Node 24, `npm ci`, audit, testes, compilação, `release:check -- --strict`, avaliação, seletores estritos, `check` e montagem do consumidor de exemplo. Aplique as regras corporativas de runner e actions.
5. Faça varredura final dos arquivos versionados por nomes, caminhos pessoais, aliases de org, URLs, e-mails e dados sensíveis. Revise o resultado antes do primeiro push. A verificação automatizada em `test/portability.test.js` cobre identificadores conhecidos, mas não substitui essa revisão.

Permanecem pendentes de decisão do mantenedor: URL do Git, URL e política do registry, licença, canal de segurança e esteira aprovada. Nenhuma compatibilidade com proxy ou org é afirmada até a validação no ambiente de destino.
