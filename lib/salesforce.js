const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// On Windows sf is a .cmd, which Node only starts through a shell. Its JavaScript entry is
// started instead, so no argument is ever parsed by cmd.exe.
let resolved;
function sfCommand({ platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  if (platform !== 'win32') return { file: 'sf', prefix: [] };
  const { join, dirname } = path.win32;
  const name = Object.keys(env).find(key => key.toUpperCase() === 'PATH');
  for (const entry of (env[name] || '').split(';')) {
    const dir = entry.trim().replace(/^"(.*)"$/, '$1');
    if (!dir) continue;
    if (exists(join(dir, 'sf.exe'))) return { file: join(dir, 'sf.exe'), prefix: [] };
    if (!exists(join(dir, 'sf.cmd'))) continue;
    const scripts = [join(dir, 'node_modules', '@salesforce', 'cli', 'bin', 'run.js'),
      // The installer keeps updates in LOCALAPPDATA and the original next to its own bin.
      ...[env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'sf', 'client', 'bin'), join(dir, '..', 'client', 'bin'), dir]
        .filter(Boolean).map(bin => join(bin, 'run.js'))];
    const script = scripts.find(exists);
    if (!script) throw new Error('Instalação do Salesforce CLI não reconhecida em ' + dir + '. Instale com npm install --global @salesforce/cli.');
    const node = [join(dirname(script), 'node.exe'), join(dir, 'node.exe')].find(exists);
    return { file: node || process.execPath, prefix: [script] };
  }
  throw new Error('Salesforce CLI não encontrado no PATH.');
}
function sf(alias, args, options = {}) {
  if (!alias || !/^[a-zA-Z0-9_.@+-]+$/.test(alias)) throw new Error('Informe um alias Salesforce válido.');
  const { file, prefix } = process.platform === 'win32' ? resolved ||= sfCommand() : sfCommand();
  const result = spawnSync(file, [...prefix, ...args, '--target-org', alias, '--json'], {
    encoding: 'utf8', maxBuffer: 30 * 1024 * 1024, ...options
  });
  if (result.error || result.status !== 0) throw new Error('Falha no Salesforce CLI. Confira autenticação e permissões.');
  let body;
  try { body = JSON.parse(result.stdout); } catch { throw new Error('Resposta inválida do Salesforce CLI.'); }
  if (body.status !== 0) throw new Error('Operação Salesforce falhou.');
  return body.result;
}
function sandbox(alias) {
  return sandboxId(sf(alias, ['data', 'query', '--query', 'SELECT Id, IsSandbox FROM Organization']).records?.[0]);
}
function sandboxId(org) {
  if (org?.IsSandbox !== true || !/^00D[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/.test(org.Id)) throw new Error('Execução permitida somente em sandbox identificada.');
  return org.Id;
}
function assertOrg(alias, expected) {
  if (sandbox(alias) !== expected) throw new Error('A identidade da org mudou durante a execução.');
}
// Who creates, reads back and cleans the synthetic data. The session may be a restricted persona.
const fixtureAlias = cfg => cfg.fixtureOrgAlias || cfg.orgAlias;
// personas maps a name to the expected username, or to { username, alias } with its own login,
// or to { username, loginAs: true }: the default session enters as that user with Login As.
function personaOf(cfg, name) {
  const entry = Object.hasOwn(cfg.personas || {}, name) ? cfg.personas[name] : undefined;
  return typeof entry === 'string' ? { username: entry } : entry || {};
}
function sessionFor(cfg, scenario) {
  const persona = scenario?.persona && personaOf(cfg, scenario.persona);
  if (persona?.loginAs === true && !persona.alias)
    return { ...cfg, loginAs: { persona: scenario.persona, username: persona.username } };
  return persona?.alias ? { ...cfg, orgAlias: persona.alias, fixtureOrgAlias: fixtureAlias(cfg) } : cfg;
}
const USERNAME = /^[^'\\\s]+@[^'\\\s]+$/;
// The active user behind a Login As persona, read with the default session.
const users = new Map();
function userIdOf(alias, username) {
  if (!USERNAME.test(username || '')) throw new Error('Informe o username da persona com loginAs.');
  if (users.has(username)) return users.get(username);
  const rows = sf(alias, ['data', 'query', '--query', "SELECT Id, IsActive FROM User WHERE Username = '" + username + "'"]).records || [];
  if (rows.length !== 1 || rows[0].IsActive !== true || !/^005[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/.test(rows[0].Id))
    throw new Error('Usuário da persona inexistente ou inativo na org.');
  users.set(username, rows[0].Id);
  return rows[0].Id;
}
// The screen of a route as another user: the admin session opens Login As and lands on the route.
function loginAsUrl(alias, orgId, userId, route) {
  if (!/^\/lightning\/[a-zA-Z0-9/_?=&.-]+$/.test(route)) throw new Error('Rota Lightning inválida.');
  if (!/^00D[a-zA-Z0-9]{12,15}$/.test(orgId || '') || !/^005[a-zA-Z0-9]{12,15}$/.test(userId || '')) throw new Error('Login As sem org ou usuário válido.');
  const target = encodeURIComponent(route);
  const url = sf(alias, ['org', 'open', '--url-only', '--path',
    '/servlet/servlet.su?oid=' + orgId + '&suorgadminid=' + userId + '&retURL=' + target + '&targetURL=' + target]).url;
  if (!url || !url.startsWith('https://')) throw new Error('URL Salesforce indisponível.');
  return url;
}
function recordUrl(alias, route) {
  if (!/^\/lightning\/[a-zA-Z0-9/_?=&.-]+$/.test(route)) throw new Error('Rota Lightning inválida.');
  const url = sf(alias, ['org', 'open', '--url-only', '--path', route]).url;
  if (!url || !url.startsWith('https://')) throw new Error('URL Salesforce indisponível.');
  return url;
}
const API = '/services/data/v60.0/';
const errorCode = value => /^[A-Z][A-Z0-9_]*$/.test(value || '') ? value : 'UNKNOWN_ERROR';
// Recent versions of the CLI hide the token in org display and have a command only for it. The
// older ones have no such command. Asking for help is offline and tells them apart.
let hasTokenCommand;
function tokenCommand() {
  const { file, prefix } = sfCommand();
  const result = spawnSync(file, [...prefix, 'org', 'auth', 'show-access-token', '--help'], { stdio: 'ignore' });
  return !result.error && result.status === 0;
}
// A hidden token is replaced by a sentence, which has spaces.
const usableToken = value => typeof value === 'string' && /^[\x21-\x7e]{15,}$/.test(value);
// That command returns nothing but the token, so it is asked by username: the alias may have
// moved since org display was read.
function tokenOf(display) {
  let token;
  if (hasTokenCommand ??= tokenCommand()) {
    try { token = sf(display.username, ['org', 'auth', 'show-access-token'])?.accessToken; } catch { /* Explained below. */ }
  }
  token = [token, display.accessToken].find(usableToken);
  if (!token) throw new Error('O Salesforce CLI não forneceu o token de acesso, nem por org auth show-access-token nem por org display. ' +
    'Atualize o CLI e autentique o alias novamente.');
  return token;
}
// One authenticated session for a whole operation on the data. The alias is read once: if it
// starts to point to another org, the guard, the queries and the DML still reach the same one.
// The token stays in this closure and in the memory of the process that sends the request.
function connect(alias) {
  const display = sf(alias, ['org', 'display']) || {}, { instanceUrl, username } = display;
  let origin;
  try { const url = new URL(instanceUrl); if (url.protocol === 'https:' && !url.username) origin = url.origin; } catch { /* Refused below. */ }
  if (!origin || !username || !/^00D[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/.test(display.id || ''))
    throw new Error('O Salesforce CLI não informou uma sessão utilizável. Autentique o alias novamente.');
  const accessToken = tokenOf(display);
  function request(method, url, payload) {
    const result = spawnSync(process.execPath, [path.join(__dirname, 'rest-request.js')], {
      input: JSON.stringify({ url: origin + url, method, token: accessToken, payload, timeout: method === 'GET' ? 30000 : 120000 }),
      encoding: 'utf8', maxBuffer: 60 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, NODE_USE_ENV_PROXY: '1' } });
    let status, body;
    try { const answer = JSON.parse(result.stdout); status = answer.status; body = JSON.parse(answer.text); } catch { /* No usable answer. */ }
    if (status === 401) throw new Error('A sessão do Salesforce expirou ou foi recusada pela API REST. Autentique o alias novamente.');
    if (!(status >= 200 && status < 300) || body === undefined) {
      const code = Array.isArray(body) && body[0]?.errorCode;
      throw Object.assign(new Error('Falha na API REST do Salesforce' + (code ? ': ' + errorCode(code) : '') + '. Confira a conexão e as permissões.'),
        code ? { code: errorCode(code) } : {});
    }
    return body;
  }
  function query(soql, resource = 'query') {
    const records = [];
    for (let url = API + resource + '?q=' + encodeURIComponent(soql); ;) {
      const page = request('GET', url);
      if (!Array.isArray(page?.records)) throw new Error('Consulta sem resultado utilizável.');
      records.push(...page.records);
      if (page.done === true) return { records, totalSize: page.totalSize, done: true };
      if (!/^\/services\/data\/v[\d.]+\/query/.test(page.nextRecordsUrl || '')) throw new Error('Consulta incompleta.');
      url = page.nextRecordsUrl;
    }
  }
  function assertOrg(expected) {
    const org = sandboxId(query('SELECT Id, IsSandbox FROM Organization').records[0]);
    if (expected !== undefined && org !== expected) throw new Error('A identidade da org mudou durante a execução.');
    return org;
  }
  const orgId = assertOrg();
  // The answer comes from the token, so it also proves that both readings name the same org.
  if (orgId.slice(0, 15) !== display.id.slice(0, 15)) throw new Error('O token não pertence à org informada pelo alias.');
  return Object.freeze({ alias, orgId, username, origin, assertOrg, query,
    dml: (method, url, payload) => request(method, API + url, payload) });
}
const itemResult = row => row?.success === true ? {} : { error: errorCode(row?.errors?.[0]?.statusCode) };
// The org is confirmed right before each batch, in the session that sends it.
function createRecords(connection, orgId, rows) {
  connection.assertOrg(orgId);
  const result = connection.dml('POST', 'composite/sobjects', { allOrNone: false, records: rows });
  if (!Array.isArray(result) || result.length !== rows.length || result.some(row => typeof row?.success !== 'boolean'))
    throw new Error('Resultado de criação indisponível. Verifique registros pelo identificador da execução.');
  return result.map(row => row.success ? { id: row.id } : itemResult(row));
}
// Whether each record is active (false) or in the recycle bin (true). Unknown records are absent.
function deletionState(connection, object, ids) {
  const read = fields => {
    const soql = 'SELECT ' + fields + ' FROM ' + object + ' WHERE Id IN (' + ids.map(id => "'" + id + "'").join(',') + ')';
    return new Map(connection.query(soql, 'queryAll').records.map(row => [row.Id, row.IsDeleted === true]));
  };
  try { return read('Id, IsDeleted'); }
  catch (error) {
    if (error.code !== 'INVALID_FIELD') throw error;
    return read('Id'); // Some objects have no recycle bin.
  }
}
function deleteRecords(connection, orgId, object, ids) {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(object || '') || !Array.isArray(ids) || !ids.length || ids.some(id => !/^[A-Za-z0-9]{15,18}$/.test(id)))
    throw new Error('Lote de exclusão inválido.');
  connection.assertOrg(orgId);
  const before = deletionState(connection, object, ids), outcome = new Map();
  for (const id of ids) if (before.get(id) !== false) outcome.set(id, before.has(id) ? {} : { error: 'UNCONFIRMED' });
  const active = ids.filter(id => !outcome.has(id));
  let lost;
  if (active.length) {
    let result;
    try { result = connection.dml('DELETE', 'composite/sobjects?ids=' + active.join(',') + '&allOrNone=false'); }
    catch (error) { lost = error; }
    if (Array.isArray(result) && result.length === active.length) active.forEach((id, index) => outcome.set(id, itemResult(result[index])));
    else active.forEach(id => outcome.set(id, { error: 'UNCONFIRMED' }));
    // A lost answer, or a record that went with its parent, is settled by reading it again.
    const open = active.filter(id => outcome.get(id).error);
    if (open.length) {
      let after = new Map();
      try { after = deletionState(connection, object, open); } catch (error) { lost ||= error; }
      for (const id of open) if (after.get(id) === true) outcome.set(id, {});
    }
  }
  const rows = ids.map(id => ({ id, ...outcome.get(id) }));
  if (lost && rows.some(row => row.error)) throw Object.assign(lost, { deleted: rows.filter(row => !row.error).length });
  return rows;
}
module.exports = { sf, sfCommand, sandbox, assertOrg, fixtureAlias, personaOf, sessionFor, userIdOf, loginAsUrl, recordUrl, connect, createRecords, deleteRecords };
