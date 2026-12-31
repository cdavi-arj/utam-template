const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { sandbox, connect, createRecords, deleteRecords, fixtureAlias } = require('./salesforce');
const { root } = require('./config');
const dir = path.join(root, '.utam-state', 'runs');
const validObject = name => typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(name);
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9]{15,18}$/.test(id);
function fileFor(run) {
  if (!/^utam-[a-f0-9]{24}$/.test(run || '')) throw new Error('Identificador de execução inválido.');
  return path.join(dir, run + '.json');
}
function save(file, data) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(temp, file);
}
function recoveryError(run, cause, detail) {
  const error = new Error(cause.message + '. ' + detail + '. Recupere com cleanup --run ' + run, { cause });
  error.fixtureRun = run;
  error.recoveryRequired = true;
  return error;
}
function chunks(rows, size = 50) {
  return Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size));
}
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// Same content, same text, whatever the order of the keys.
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (plain(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
// A factory of a case, as a path inside the project: it is loaded as code, like the default one.
function factoryPath(value, id) {
  const file = typeof value === 'string' ? value.replaceAll('\\', '/') : '';
  const normal = path.posix.normalize(file);
  if (!file || path.isAbsolute(file) || /^[A-Za-z]:/.test(file) || normal.startsWith('../') || normal === '..' ||
      !/\.(c?js|ts)$/.test(normal)) throw new Error('fixtureFactory inválida: ' + id + '. Use um caminho .js ou .ts dentro do projeto.');
  return normal.startsWith('./') ? normal : './' + normal;
}
// fixtureGroup, fixtureParams and fixtureFactory may come from the catalog, the case or both, when equal.
function variant(item, data = {}) {
  const pick = name => {
    if (item[name] != null && data[name] != null && canonical(item[name]) !== canonical(data[name]))
      throw new Error(name + ' divergente entre catálogo e caso: ' + item.id);
    return item[name] ?? data[name] ?? null;
  };
  const group = pick('fixtureGroup'), params = pick('fixtureParams'), own = pick('fixtureFactory');
  const factory = own === null ? null : factoryPath(own, item.id);
  if (group !== null && !(typeof group === 'string' && /^[A-Za-z][A-Za-z0-9_-]*$/.test(group)))
    throw new Error('fixtureGroup inválido: ' + item.id);
  if (params !== null && !plain(params)) throw new Error('fixtureParams deve ser um objeto JSON: ' + item.id);
  return { group, params, factory };
}
function caseOf(cfg, id) {
  const file = path.join(cfg.baseDir, 'cases', id + '.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined;
}
const DEFAULT_GROUP = { key: '', group: null, params: {}, factory: null, scenarios: [] };
// Scenarios that share synthetic data. The launcher and each worker reach the same keys.
function groups(cfg, items = []) {
  const scope = cfg.fixtureScope ?? 'run';
  if (!['run', 'scenario'].includes(scope)) throw new Error('fixtureScope aceita run ou scenario.');
  const found = new Map();
  for (const item of items) {
    const { group, params, factory: own } = variant(item, caseOf(cfg, item.id));
    // The default factory, named or not, is the same data: only another factory makes another group.
    const factory = own && cfg.fixtureFactory && path.resolve(cfg.baseDir, cfg.fixtureFactory) === path.resolve(cfg.baseDir, own) ? null : own;
    const owner = group !== null ? ['group', group] : scope === 'scenario' ? ['scenario', item.id] : null;
    const parts = factory ? [owner, params, factory] : [owner, params];
    const key = !owner && params === null && !factory ? '' : crypto.createHash('sha256').update(canonical(parts)).digest('hex').slice(0, 12);
    if (!found.has(key)) found.set(key, { key, group: owner && owner[1], params: params || {}, factory, scenarios: [] });
    found.get(key).scenarios.push(item.id);
  }
  return found.size ? [...found.values()] : [{ ...DEFAULT_GROUP }];
}
const dataFileFor = (run, key) => path.join(path.dirname(fileFor(run)), run + (key ? '.' + key : '') + '.data.json');
// compensation follows the cleanup of a preparation that failed: { start, progress, finish }.
function start(cfg, selection, sets = [DEFAULT_GROUP], onProgress, compensation) {
  if (!cfg.fixtureFactory) return null;
  if (cfg.allowDataWrites !== true) throw new Error('Habilite allowDataWrites para criar massa.');
  const alias = fixtureAlias(cfg), connection = connect(alias), { orgId } = connection;
  if (alias !== cfg.orgAlias && sandbox(cfg.orgAlias) !== orgId)
    throw new Error('fixtureOrgAlias e orgAlias apontam para orgs diferentes.');
  if (process.env.UTAM_ORG_ID && orgId !== process.env.UTAM_ORG_ID)
    throw new Error('A identidade da org mudou antes da preparação da massa.');
  const run = 'utam-' + (process.env.UTAM_EXECUTION_ID || crypto.randomBytes(12).toString('hex'));
  const file = fileFor(run);
  const ledger = { run, orgId, alias, records: [], owned: [], cleanupRelations: [] };
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(ledger), { flag: 'wx', mode: 0o600 });
  console.log('Manifesto de massa: ' + run);
  let active, done = 0;
  const report = () => { try { onProgress?.({ done, total: sets.length, records: ledger.owned.length }); } catch { /* Progress never stops the preparation. */ } };
  const tell = (name, ...details) => { try { compensation?.[name](...details); } catch { /* Neither the compensation. */ } };
  function createMany(set, object, values) {
    if (active !== set) throw new Error('A fábrica já terminou.');
    if (ledger.intent) throw new Error('Lote anterior aguarda reconciliação.');
    if (!validObject(object) || !Array.isArray(values) || !values.length) throw new Error('Lote inválido.');
    const payload = values.map(row => {
      if (!row || typeof row !== 'object' || Array.isArray(row) || Object.hasOwn(row, 'attributes'))
        throw new Error('Campos inválidos.');
      for (const [key, value] of Object.entries(row)) {
        if (!validObject(key) || !['string', 'number', 'boolean'].includes(typeof value) && value !== null ||
            typeof value === 'number' && !Number.isFinite(value)) throw new Error('Campo ou valor inválido.');
      }
      return { attributes: { type: object }, ...row };
    });
    const ids = [];
    for (const batch of chunks(payload)) {
      // Record the intent before Salesforce can commit. Never persist field values.
      const markerField = Object.keys(batch[0]).find(key => batch.every(row => row[key] === run));
      ledger.intent = { object, count: batch.length, markerField };
      save(file, ledger);
      const result = createRecords(connection, orgId, batch);
      if (!Array.isArray(result) || result.length !== batch.length ||
          result.some(r => !r || (r.error ? r.id != null : !validId(r.id))))
        throw new Error('Resultado de criação inválido. Verifique a massa de ' + run);
      const created = result.filter(r => r.id).map(r => ({ object, id: r.id }));
      confirmBatch(file, ledger, created);
      ids.push(...created.map(r => r.id));
      report();
      const errors = result.filter(r => r.error).map(r => r.error);
      if (errors.length) throw new Error('Criação parcial: ' + [...new Set(errors)].join(', '));
    }
    return ids;
  }
  const contextOf = set => ({ run, selection, group: set.group, params: structuredClone(set.params),
    createMany: (object, values) => createMany(set, object, values),
    create: (object, values) => createMany(set, object, [values])[0],
    query: soql => connection.query(soql).records
  });
  try {
    const load = file => require(path.resolve(cfg.baseDir, file));
    const files = {};
    report();
    for (const set of sets) {
      let data;
      active = set;
      try { data = load(set.factory || cfg.fixtureFactory).create(contextOf(set)); }
      finally { active = undefined; }
      // Reject asynchronous factories and consume a late rejection from a blocked write.
      if (typeof data?.then === 'function') Promise.resolve(data).catch(() => {});
      if (!data || typeof data !== 'object' || typeof data.then === 'function')
        throw new Error('A fábrica deve devolver um objeto síncrono.');
      if (ledger.intent) throw new Error('A fábrica terminou com criação pendente.');
      // One manifest covers every group, so an interruption leaves a single run to recover.
      const relations = data.cleanupRelations ?? [];
      ledger.cleanupRelations = Array.isArray(relations) ? ledger.cleanupRelations.concat(relations) : relations;
      save(file, ledger);
      checkRelations(ledger.cleanupRelations);
      files[set.key] = dataFileFor(run, set.key);
      fs.writeFileSync(files[set.key], JSON.stringify(data), { mode: 0o600 });
      done++;
      report();
    }
    return { run, dataFile: files[''], files };
  } catch (error) {
    // No cleanup was attempted here: the outcome of the creation is still unknown.
    if (ledger.intent) throw Object.assign(recoveryError(run, error, 'Criação sem confirmação persistida'), { cleanupPending: true });
    const created = ledger.owned.length > 0;
    let cleanupSummary;
    if (created) tell('start');
    try { cleanupSummary = cleanup(cfg, run, connection, created ? step => tell('progress', step) : undefined); }
    catch (failure) {
      tell('finish', 'failed', describeCleanup(failure.cleanupSummary), failure);
      throw Object.assign(recoveryError(run, error, 'Falha na compensação: ' + failure.message), { cleanupSummary: failure.cleanupSummary });
    }
    if (created) tell('finish', 'completed', describeCleanup(cleanupSummary));
    if (created && error && typeof error === 'object') Object.assign(error, { compensated: true, cleanupSummary });
    throw error;
  }
}
function confirmBatch(file, ledger, created) {
  const ids = new Set(ledger.owned.map(row => row.id));
  for (const row of created) {
    if (ids.has(row.id)) throw new Error('ID repetido na confirmação de criação.');
    ids.add(row.id);
  }
  const next = { ...ledger, records: ledger.records.concat(created), owned: ledger.owned.concat(created) };
  delete next.intent;
  save(file, next);
  Object.assign(ledger, next);
  delete ledger.intent;
}

function queryComplete(connection, soql) {
  const result = connection.query(soql);
  if (!Array.isArray(result?.records) || result.done === false ||
      (result.totalSize != null && result.totalSize !== result.records.length) ||
      result.records.some(row => !validId(row?.Id)))
    throw new Error('Consulta de limpeza incompleta ou inválida. Revise a massa.');
  return result.records;
}

function reconcile(connection, file, ledger) {
  const { object, markerField, count } = ledger.intent;
  if (!validObject(object) || !validObject(markerField) || !Number.isInteger(count) || count < 1 || count > 50)
    throw new Error('Criação sem marcador confiável. Reconciliação manual necessária.');
  const rows = queryComplete(connection, 'SELECT Id, ' + markerField + ' FROM ' + object +
    ' WHERE ' + markerField + " = '" + ledger.run + "'");
  const known = new Set(ledger.owned.map(row => row.id));
  const found = rows.filter(row => !known.has(row.Id));
  if (found.length !== count || found.some(row => row[markerField] !== ledger.run))
    throw new Error('Resultado de criação incerto. Reconciliação manual necessária.');
  confirmBatch(file, ledger, found.map(row => ({ object, id: row.Id })));
}
function removeBatch(connection, ledger, object, ids) {
  if (!ids.length) return;
  if (!validObject(object) || ids.some(id => !validId(id))) throw new Error('Registro inválido.');
  const result = deleteRecords(connection, ledger.orgId, object, ids);
  const returned = new Set(result.filter(r => !r.error).map(r => r.id));
  const errors = result.filter(r => r.error);
  const fail = message => { throw Object.assign(new Error(message), { deleted: ids.filter(id => returned.has(id)).length }); };
  if (errors.every(r => r.error === 'UNCONFIRMED') && ids.some(id => !returned.has(id))) fail('Exclusão sem confirmação para ' + object);
  if (errors.length) fail('Falha ao excluir ' + object + ': ' + errors.map(r => r.error).join(', '));
}
// Discover and validate the entire tree before any deletion, including parents
// whose removal might cascade to an unrelated child.
// A record older than its synthetic parent existed before this run and was
// reassociated, so the parent link alone does not prove ownership.
function parentRows(connection, object, ids, fields) {
  const rows = queryComplete(connection, 'SELECT ' + ['Id', 'CreatedDate', ...fields].join(', ') + ' FROM ' + object +
    ' WHERE Id IN (' + ids.map(id => "'" + id + "'").join(',') + ')');
  return new Map(rows.map(row => [row.Id, row]));
}
// Each relation declares one kind of proof. With two, a mismatch in one of them would be
// silently ignored, so the whole declaration is refused before any query.
function checkRelations(relations, depth = 0) {
  if (!Array.isArray(relations)) throw new Error('cleanupRelations deve ser uma lista.');
  for (const relation of relations) {
    const { object, parentField, markerField, ownership, sameAsParent, children = [] } = relation || {};
    if (depth > 8 || !validObject(object) || !validObject(parentField) || !Array.isArray(children) ||
        (ownership == null ? !validObject(markerField) : !['parent', 'unproven'].includes(ownership)))
      throw new Error('Relação de limpeza inválida. Configure markerField e revise os descendentes.');
    if (ownership != null && markerField != null)
      throw new Error('Relação de limpeza ambígua em ' + object + '. Use markerField ou ownership.');
    // sameAsParent narrows ownership 'parent': { childField: parentField } must hold for every row.
    if (sameAsParent !== undefined && (ownership !== 'parent' || !sameAsParent || typeof sameAsParent !== 'object' ||
        !Object.keys(sameAsParent).length || !Object.entries(sameAsParent).flat().every(validObject)))
      throw new Error('Relação de limpeza inválida em ' + object + '. sameAsParent relaciona campos do filho e do pai com ownership parent.');
    checkRelations(children, depth + 1);
  }
}
// Children of the given parents, each with the result of the ownership proof its relation declares.
function relatedRows(connection, ledger, relation, parentObject, batch, extra = []) {
  const { object, markerField, parentField, ownership } = relation;
  const owned = new Set(ledger.owned.map(row => row.id));
  const byParent = ownership === 'parent', same = Object.entries(relation.sameAsParent || {});
  const values = batch.map(id => "'" + id + "'").join(',');
  const fields = byParent ? [parentField, 'CreatedDate', ...same.map(([own]) => own)] : [markerField || parentField];
  const rows = queryComplete(connection, 'SELECT ' + [...new Set(['Id', ...fields, ...extra])].join(', ') + ' FROM ' + object +
    ' WHERE ' + parentField + ' IN (' + values + ')');
  const origin = byParent && rows.some(row => !owned.has(row.Id))
    ? parentRows(connection, parentObject, batch, [...new Set(same.map(([, field]) => field))].filter(field => !['Id', 'CreatedDate'].includes(field))) : new Map();
  return rows.map(row => {
    const source = origin.get(row[parentField]);
    const proven = byParent ? Date.parse(row.CreatedDate) >= Date.parse(source?.CreatedDate) &&
        same.every(([own, field]) => row[own] != null && row[own] === source[field])
      : markerField != null && row[markerField] === ledger.run;
    return { row, proven: owned.has(row.Id) || proven };
  });
}
// Every child seen goes to observed, only for the summary. Being seen never makes it owned.
function discover(connection, ledger, observed) {
  checkRelations(ledger.cleanupRelations);
  const owned = new Set(ledger.owned.map(row => row.id));
  const pending = new Set(ledger.records.map(row => row.id));
  const additions = new Map();
  let blocked;
  function visit(relation, parentObject, parents) {
    const { object } = relation, children = [];
    for (const batch of chunks([...new Set(parents)])) {
      const rows = relatedRows(connection, ledger, relation, parentObject, batch);
      for (const { row, proven } of rows) {
        observed.set(row.Id, object);
        if (!proven) { blocked ||= object; continue; }
        if (!owned.has(row.Id)) additions.set(row.Id, { object, id: row.Id });
        children.push(row.Id);
      }
    }
    for (const child of relation.children || []) visit(child, object, children);
  }
  function visitRoot(relation) {
    const parents = relation?.parentIds;
    if (!Array.isArray(parents) || parents.some(id => !validId(id) || !owned.has(id)))
      throw new Error('cleanupRelations exige pais do manifesto desta execução.');
    const active = parents.filter(id => pending.has(id));
    const objects = new Set(ledger.owned.filter(row => active.includes(row.id)).map(row => row.object));
    if (relation.ownership === 'parent' && objects.size > 1) throw new Error('Separe cleanupRelations por objeto pai.');
    visit(relation, [...objects][0], active);
  }
  // The rest of the tree is still read after a block, so the summary is complete.
  try { ledger.cleanupRelations.forEach(visitRoot); }
  catch (error) { if (!blocked) throw error; }
  if (blocked) throw new Error('Descendente sem propriedade comprovada. Limpeza bloqueada para ' + blocked);
  return [...additions.values()];
}
// Counts per object, never IDs. "preserved" is everything found whose deletion was not confirmed.
function summarize(ledger, observed, error) {
  const rows = new Map();
  const add = (object, found, deleted) => {
    const row = rows.get(object) || { object, found: 0, deleted: 0, preserved: 0 };
    row.found += found; row.deleted += deleted; row.preserved = row.found - row.deleted;
    rows.set(object, row);
  };
  const pending = new Set(ledger.records.map(row => row.id));
  for (const { object, id } of ledger.owned) add(object, 1, Number(!pending.has(id)));
  if (error?.deleted) add(ledger.records.at(-1).object, 0, error.deleted);
  const owned = new Set(ledger.owned.map(row => row.id));
  for (const [id, object] of observed) if (!owned.has(id)) add(object, 1, 0);
  return [...rows.values()];
}
const describeCleanup = (rows = []) => rows.map(row => row.object + ': ' + row.found + ' encontrados, ' +
  row.deleted + ' excluídos, ' + row.preserved + ' preservados').join('; ');
// Reads, ownership proofs and deletions share one session, opened here or by the preparation.
function cleanup(cfg, run, opened, onProgress) {
  const file = fileFor(run);
  const ledger = JSON.parse(fs.readFileSync(file, 'utf8'));
  const refuse = () => { throw new Error('Org ou autorização de escrita diverge da execução.'); };
  if ((cfg.expectedOrgId && ledger.orgId !== cfg.expectedOrgId) || ledger.run !== run || cfg.allowDataWrites !== true || fixtureAlias(cfg) !== ledger.alias) refuse();
  const connection = opened || connect(ledger.alias);
  // The session alias too: a configuration that mixes orgs is not the one that was authorized.
  if (connection.orgId !== ledger.orgId || cfg.orgAlias !== ledger.alias && sandbox(cfg.orgAlias) !== ledger.orgId) refuse();
  const dataFile = path.join(dir, run + '.data.json');
  ledger.owned ??= [...ledger.records];
  if (ledger.cleanupRelations === undefined) {
    const data = fs.existsSync(dataFile) ? JSON.parse(fs.readFileSync(dataFile, 'utf8')) : {};
    ledger.cleanupRelations = data.cleanupRelations ?? [];
  }
  const observed = new Map();
  try {
    if (ledger.intent) reconcile(connection, file, ledger);
    const descendants = discover(connection, ledger, observed);
    if (descendants.length) confirmBatch(file, ledger, descendants);
    else save(file, ledger);
    const total = ledger.records.length;
    const report = () => { try { onProgress?.({ total, remaining: ledger.records.length, object: ledger.records.at(-1)?.object }); } catch { /* Progress never stops the cleanup. */ } };
    report();
    while (ledger.records.length) {
      const last = ledger.records.at(-1);
      const batch = [];
      for (let i = ledger.records.length - 1; i >= 0 && batch.length < 50 && ledger.records[i].object === last.object; i--)
        batch.push(ledger.records[i].id);
      removeBatch(connection, ledger, last.object, batch);
      ledger.records.splice(ledger.records.length - batch.length, batch.length);
      save(file, ledger);
      report();
    }
  } catch (error) { throw Object.assign(error, { cleanupSummary: summarize(ledger, observed, error) }); }
  for (const name of fs.readdirSync(dir))
    if (name.startsWith(run + '.') && name.endsWith('.data.json')) fs.rmSync(path.join(dir, name), { force: true });
  fs.rmSync(file);
  return summarize(ledger, observed);
}
// The factories of the cases, besides the default one, for checks and impact.
const factories = (cfg, items = []) => [...new Set(groups(cfg, items).map(set => set.factory).filter(Boolean))];
module.exports = { factories, start, cleanup: (cfg, run, onProgress) => cleanup(cfg, run, undefined, onProgress), describeCleanup, fileFor, chunks, groups, variant, dataFileFor, relatedRows, queryComplete };
