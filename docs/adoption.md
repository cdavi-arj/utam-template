# Incorporar em outro projeto

Copie o kit para uma pasta como `.utam-kit`, excluindo `.git`, `node_modules`, `.utam-state`, `.env*`, `pageObjects` e a configuração local. Execute `npm ci` e `npm run utam -- init --project-root ..` na pasta do kit.

Use `inspect --component nome` para encontrar candidatos. Os resultados de descoberta são referências possíveis e exigem revisão. Reutilize Page Objects e specs do projeto quando existirem.

Outra opção é manter o kit separado e apontar `UTAM_PROJECT_CONFIG` para o arquivo de configuração do projeto. Os caminhos de specs, fábrica e catálogo são relativos a esse arquivo. Configure o alias por `SF_ORG_ALIAS`. O runner padrão usa os hooks do kit.

Para um runner existente, configure `runnerConfig` e integre os hooks de `lib/fixtures` e `lib/report`. O kit usa WebdriverIO. Outros runners exigem um adaptador próprio.

Copie o agente e a skill para os diretórios correspondentes na raiz do projeto e incorpore as instruções úteis de AGENTS.md. Inicie com o prompt em PROMPT.md.
