const fs = require('node:fs');
const path = require('node:path');
const { verifyCase } = require('./scenario-contract');
const { sandbox, sf } = require('./salesforce');
const { checkRoute, needsRecord } = require('./data');
const { resolveRoutes } = require('./intake');

function checkScenario(cfg, scenario) {
  const writes = scenario.writes === true || scenario.steps?.some(step => ['click', 'set'].includes(step.action));
  if (writes && cfg.allowUiWrites !== true)
    throw new Error('Ações pela interface exigem allowUiWrites na sandbox autorizada.');
  if (scenario.persona) {
    const username = cfg.personas?.[scenario.persona];
    if (!username || sf(cfg.orgAlias, ['org', 'display']).username !== username)
      throw new Error('A sessão Salesforce não corresponde à persona solicitada.');
  }
  if (scenario.appContexts?.length && !cfg.appObserver)
    throw new Error('Configure appObserver para verificar o app ativo.');
}

// Offline rules shared with the check command.
function checkCase(item, data, params) {
  if (JSON.stringify(item.appContexts || []) !== JSON.stringify(data.appContexts || []))
    throw new Error('Apps divergentes entre catálogo e caso: ' + item.id);
  const routes = [data.route, ...Object.values(data.routes || {})].filter(route => route != null);
  for (const route of routes) checkRoute(route, item.id, params);
  if (data.steps?.length && data.pending == null && !resolveRoutes(data.route, data.routes ?? undefined, data.appContexts).routeReady)
    throw new Error('Rota ausente para um dos apps de ' + item.id);
  verifyCase(item, data);
  if (item.persona && item.persona !== data.persona)
    throw new Error('Persona divergente entre catálogo e caso.');
  return routes;
}

function preflight(cfg, selection) {
  const orgId = sandbox(cfg.orgAlias);
  if (cfg.expectedOrgId && cfg.expectedOrgId !== orgId)
    throw new Error('A sandbox diverge da identidade configurada.');
  const files = new Set();
  for (const item of selection.expected) {
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(item.id)) throw new Error('ID inválido no catálogo.');
    files.add(path.resolve(cfg.baseDir, item.spec));
    checkScenario(cfg, item);
    const file = path.join(cfg.baseDir, 'cases', item.id + '.json');
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      const routes = checkCase(item, data, cfg.routeParams || {});
      if (!cfg.fixtureFactory && routes.some(needsRecord))
        throw new Error('Configure fixtureFactory para preencher a rota de ' + item.id);
      if (!cfg.fixtureFactory && data.pending == null && data.steps?.some(step => step?.action === 'record'))
        throw new Error('Configure fixtureFactory para consultar o registro de ' + item.id);
      checkScenario(cfg, data);
    } else if (typeof item.writes !== 'boolean') {
      throw new Error('Classifique o spec personalizado com writes no catálogo: ' + item.id);
    }
  }
  if (selection.files.some(file => !files.has(file))) throw new Error('Spec sem cenário catalogado.');
  return orgId;
}
module.exports = { preflight, checkScenario, checkCase };
