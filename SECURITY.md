# Segurança

## Como reportar

Reporte vulnerabilidades pelo canal interno de segurança definido pelo mantenedor. Não publique detalhes em issues ou PRs.

## O que não enviar

Não publique em issues nem PRs: dados de org, IDs de registros, usernames, domínios, tokens, cookies, HARs, prints, relatórios de evidência ou o conteúdo de `.utam-state` e `utam.project.json`.

## Versões

Só a versão mais recente recebe correções.

## Dependências de desenvolvimento

Em Node 24, o audit do lockfile registra 12 ocorrências altas transitivas em `webdriverio -> cheerio -> domutils@3.2.2`, derivadas de dois avisos de consumo excessivo de CPU com documentos HTML muito profundos ou largos (GHSA-42h4-gpjh-8xhf e GHSA-67qx-9g9r-35qr). O kit usa Cheerio no runner para consultar o DOM da sandbox; conteúdo não confiável poderia causar indisponibilidade local da execução. O teste de seletores em `test/dependencias.test.js` falha ao forçar `domutils@4.1.2` com o WDIO 9 atual. O risco residual permanece até uma cadeia compatível ser publicada e validada em navegador real.

`npm run audit:high` executa `npm audit --json` na CI, permite somente esses dois avisos documentados e falha para qualquer novo aviso alto ou crítico. Falha de rede ou resposta inválida também falha o comando. `release:check` continua offline.
