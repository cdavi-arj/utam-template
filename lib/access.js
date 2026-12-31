const fs = require('node:fs');
const path = require('node:path');
const { verifyCase } = require('./scenario-contract');
const { sandbox, sf, connect, fixtureAlias, personaOf, sessionFor, userIdOf } = require('./salesforce');
const { checkRoute, needsRecord, needsValue } = require('./data');
const { groups, variant } = require('./fixtures');
const { resolveRoutes } = require('./intake');

function checkScenario(cfg, scenario) {
  const writes = scenario.writes === true || scenario.steps?.some(step => ['click', 'set', 'check', 'uncheck'].includes(step.action));
  if (writes && cfg.allowUiWrites !== true)
    throw new Error('Ações pela interface exigem allowUiWrites na sandbox autorizada.');
  const session = scenario.persona && sessionFor(cfg, scenario);
  // With Login As the screen proves who it is; the user must exist and be active.
  if (session?.loginAs) userIdOf(cfg.orgAlias, session.loginAs.username);
  else if (scenario.persona) {
    const username = personaOf(cfg, scenario.persona).username;
    if (!username || sf(session.orgAlias, ['org', 'display']).username !== username)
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
  variant(item, data);
  if (item.persona && item.persona !== data.persona)
    throw new Error('Persona divergente entre catálogo e caso.');
  return routes;
}

function preflight(cfg, selection) {
  const orgId = sandbox(cfg.orgAlias);
  if (cfg.expectedOrgId && cfg.expectedOrgId !== orgId)
    throw new Error('A sandbox diverge da identidade configurada.');
  if (cfg.fixtureFactory && connect(fixtureAlias(cfg)).orgId !== orgId)
    throw new Error('fixtureOrgAlias e orgAlias apontam para orgs diferentes.');
  const parameterized = groups(cfg, selection.expected).some(set => Object.keys(set.params).length);
  if (parameterized && !cfg.fixtureFactory) throw new Error('Configure fixtureFactory para usar fixtureParams.');
  if (!cfg.fixtureFactory && groups(cfg, selection.expected).some(set => set.factory))
    throw new Error('Configure a fixtureFactory padrão do projeto para usar fixtureFactory num caso.');
  const aliases = new Set([cfg.orgAlias]);
  const checkAlias = scenario => {
    const { orgAlias } = sessionFor(cfg, scenario);
    if (!aliases.has(orgAlias) && sandbox(orgAlias) !== orgId)
      throw new Error('O alias da persona aponta para outra org: ' + scenario.persona);
    aliases.add(orgAlias);
  };
  const files = new Set();
  for (const item of selection.expected) {
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(item.id)) throw new Error('ID inválido no catálogo.');
    files.add(path.resolve(cfg.baseDir, item.spec));
    checkAlias(item);
    checkScenario(cfg, item);
    const file = path.join(cfg.baseDir, 'cases', item.id + '.json');
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      const routes = checkCase(item, data, cfg.routeParams || {});
      if (!cfg.fixtureFactory && routes.some(needsRecord))
        throw new Error('Configure fixtureFactory para preencher a rota de ' + item.id);
      if (!cfg.fixtureFactory && data.pending == null && data.steps?.some(step => step?.action === 'record'))
        throw new Error('Configure fixtureFactory para consultar o registro de ' + item.id);
      if (!cfg.fixtureFactory && data.pending == null && data.steps?.some(needsValue))
        throw new Error('Configure fixtureFactory para preencher os valores de ' + item.id);
      checkAlias(data);
      checkScenario(cfg, data);
    } else if (typeof item.writes !== 'boolean') {
      throw new Error('Classifique o spec personalizado com writes no catálogo: ' + item.id);
    }
  }
  if (selection.files.some(file => !files.has(file))) throw new Error('Spec sem cenário catalogado.');
  return orgId;
}
// Records a scenario opens or reads back. Null when a custom spec leaves it unknown.
function recordKeys(data) {
  if (!data) return null;
  const routes = [data.route, ...Object.values(data.routes || {})].filter(route => typeof route === 'string');
  return new Set([...routes.flatMap(route => [...route.matchAll(/\{\{([a-zA-Z][a-zA-Z0-9]*)\}\}/g)].map(match => match[1])),
    ...(data.steps || []).flatMap(step => step?.action === 'record' ? [step.record || step.parent] : [])]);
}
// Warnings never stop the run: they explain results that a green or red line would hide.
function sharedWarnings(cfg, items) {
  if (!cfg.fixtureFactory) return [];
  const byId = new Map(items.map(item => [item.id, { ...item, keys: recordKeys(item.data) }]));
  return groups(cfg, items).flatMap(set => {
    const members = set.scenarios.map(id => byId.get(id)).filter(item => item?.data?.pending == null);
    return members.filter(item => ['transition', 'persistence'].includes(item.kind || item.data?.kind) ||
      item.data?.steps?.some(step => step?.confirmsSave)).flatMap(writer => {
      const others = members.filter(item => item !== writer &&
        (!item.keys || !writer.keys || [...writer.keys].some(key => item.keys.has(key)))).map(item => item.id);
      return others.length ? [{ code: 'shared-fixture', scenarios: [writer.id, ...others],
        message: writer.id + ' altera massa compartilhada com ' + others.join(', ') + '. Use fixtureGroup ou fixtureScope "scenario" para separar.' }] : [];
    });
  });
}
const SENSITIVE = ['invalid', 'required', 'permission'];
const permissionQuery = username => 'SELECT PermissionSet.Name, PermissionSet.IsOwnedByProfile, ' +
  'PermissionSet.Profile.Name, PermissionSet.PermissionsModifyAllData, PermissionSet.PermissionsViewAllData, ' +
  "PermissionSetGroup.DeveloperName FROM PermissionSetAssignment WHERE Assignee.Username = '" + username + "'";
// Why the user of these assignments may ignore validations or restrictions.
function privilege(cfg, rows) {
  const profile = rows.find(row => row.PermissionSet?.IsOwnedByProfile)?.PermissionSet.Profile?.Name;
  const names = rows.flatMap(row => [row.PermissionSet?.Name, row.PermissionSetGroup?.DeveloperName, row.PermissionSet?.Profile?.Name]);
  return { profile, reasons: [
    ...(profile === 'System Administrator' ? ['perfil System Administrator'] : []),
    ...(rows.some(row => row.PermissionSet?.PermissionsModifyAllData === true) ? ['permissão Modify All Data'] : []),
    ...(cfg.validationBypass || []).filter(name => names.includes(name)).map(name => 'bypass ' + name)] };
}
function userWarnings(cfg, items) {
  const sessions = new Map();
  for (const item of items) {
    const kind = item.kind || item.data?.kind, persona = item.persona || item.data?.persona;
    if (item.data?.pending != null || !(SENSITIVE.includes(kind) || persona)) continue;
    const session = sessionFor(cfg, { persona });
    const key = session.loginAs ? 'as:' + session.loginAs.username : session.orgAlias;
    if (!sessions.has(key)) sessions.set(key, []);
    sessions.get(key).push(item.id);
  }
  return [...sessions].flatMap(([key, scenarios]) => {
    let rows;
    try {
      const { username } = key.startsWith('as:') ? { username: key.slice(3) } : sf(key, ['org', 'display']);
      if (!/^[^'\\\s]+$/.test(username || '')) throw new Error('Usuário não identificado.');
      // Every user has the permission set of its own profile, so no rows means no answer.
      rows = sf(fixtureAlias(cfg), ['data', 'query', '--query', permissionQuery(username)]).records;
      if (!rows?.length) throw new Error('Sem permissões visíveis.');
    } catch {
      return [{ code: 'session-user-unknown', scenarios,
        message: 'Não foi possível conferir o perfil do usuário da sessão. Confirme que ele não ignora validações em ' + scenarios.join(', ') + '.' }];
    }
    const { profile, reasons } = privilege(cfg, rows);
    return reasons.length ? [{ code: 'privileged-user', scenarios, ...(profile ? { profile } : {}),
      message: 'O usuário da sessão tem ' + reasons.join(', ') + ' e pode ignorar validações ou restrições em ' + scenarios.join(', ') + '.' }] : [];
  });
}
function warnings(cfg, selection) {
  const items = selection.expected.map(item => {
    const file = path.join(cfg.baseDir, 'cases', item.id + '.json');
    return { ...item, data: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined };
  });
  return [...sharedWarnings(cfg, items), ...userWarnings(cfg, items)];
}
module.exports = { preflight, warnings, checkScenario, checkCase, permissionQuery, privilege };
