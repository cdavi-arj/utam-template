const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { sandbox, sf, apex } = require('./salesforce');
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
function start(cfg, selection) {
  if (!cfg.fixtureFactory) return null;
  if (cfg.allowDataWrites !== true) throw new Error('Habilite allowDataWrites para criar massa.');
  const orgId = sandbox(cfg.orgAlias);
  if (process.env.UTAM_ORG_ID && orgId !== process.env.UTAM_ORG_ID)
    throw new Error('A identidade da org mudou antes da preparação da massa.');
  const run = 'utam-' + (process.env.UTAM_EXECUTION_ID || crypto.randomBytes(12).toString('hex'));
  const file = fileFor(run);
  const ledger = { run, orgId, alias: cfg.orgAlias, records: [], owned: [], cleanupRelations: [] };
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(ledger), { flag: 'wx', mode: 0o600 });
  console.log('Manifesto de massa: ' + run);
  let active = true;
  function createMany(object, values) {
    if (!active) throw new Error('A fábrica já terminou.');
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
      const result = apex(cfg.orgAlias, orgId, 'create', batch);
      if (!Array.isArray(result) || result.length !== batch.length ||
          result.some(r => !r || (r.error ? r.id != null : !validId(r.id))))
        throw new Error('Resultado de criação inválido. Verifique a massa de ' + run);
      const created = result.filter(r => r.id).map(r => ({ object, id: r.id }));
      confirmBatch(file, ledger, created);
      ids.push(...created.map(r => r.id));
      const errors = result.filter(r => r.error).map(r => r.error);
      if (errors.length) throw new Error('Criação parcial: ' + [...new Set(errors)].join(', '));
    }
    return ids;
  }
  const context = { run, selection, createMany,
    create: (object, values) => createMany(object, [values])[0],
    query: soql => sf(cfg.orgAlias, ['data', 'query', '--query', soql]).records || []
  };
  try {
    const factory = require(path.resolve(cfg.baseDir, cfg.fixtureFactory));
    let data;
    try { data = factory.create(context); }
    finally { active = false; }
    // Reject asynchronous factories and consume a late rejection from a blocked write.
    if (typeof data?.then === 'function') Promise.resolve(data).catch(() => {});
    if (!data || typeof data !== 'object' || typeof data.then === 'function')
      throw new Error('A fábrica deve devolver um objeto síncrono.');
    if (ledger.intent) throw new Error('A fábrica terminou com criação pendente.');
    ledger.cleanupRelations = data?.cleanupRelations ?? [];
    save(file, ledger);
    checkRelations(ledger.cleanupRelations);
    const dataFile = path.join(dir, run + '.data.json');
    fs.writeFileSync(dataFile, JSON.stringify(data), { mode: 0o600 });
    return { run, dataFile };
  } catch (error) {
    if (ledger.intent) throw recoveryError(run, error, 'Criação sem confirmação persistida');
    const created = ledger.owned.length > 0;
    try { cleanup(cfg, run); }
    catch (failure) { throw recoveryError(run, error, 'Falha na compensação: ' + failure.message); }
    if (created && error && typeof error === 'object') error.compensated = true;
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

function queryComplete(cfg, soql) {
  const result = sf(cfg.orgAlias, ['data', 'query', '--query', soql]);
  if (!Array.isArray(result?.records) || result.done === false ||
      (result.totalSize != null && result.totalSize !== result.records.length) ||
      result.records.some(row => !validId(row?.Id)))
    throw new Error('Consulta de limpeza incompleta ou inválida. Revise a massa.');
  return result.records;
}

function reconcile(cfg, file, ledger) {
  const { object, markerField, count } = ledger.intent;
  if (!validObject(object) || !validObject(markerField) || !Number.isInteger(count) || count < 1 || count > 50)
    throw new Error('Criação sem marcador confiável. Reconciliação manual necessária.');
  const rows = queryComplete(cfg, 'SELECT Id, ' + markerField + ' FROM ' + object +
    ' WHERE ' + markerField + " = '" + ledger.run + "'");
  const known = new Set(ledger.owned.map(row => row.id));
  const found = rows.filter(row => !known.has(row.Id));
  if (found.length !== count || found.some(row => row[markerField] !== ledger.run))
    throw new Error('Resultado de criação incerto. Reconciliação manual necessária.');
  confirmBatch(file, ledger, found.map(row => ({ object, id: row.Id })));
}
function removeBatch(cfg, ledger, object, ids) {
  if (!ids.length) return;
  if (!validObject(object) || ids.some(id => !validId(id))) throw new Error('Registro inválido.');
  const result = apex(cfg.orgAlias, ledger.orgId, 'delete', { object, ids });
  const returned = new Set(result.filter(r => !r.error).map(r => r.id));
  const errors = result.filter(r => r.error);
  if (ids.some(id => !returned.has(id)) && !errors.length) throw new Error('Exclusão sem confirmação para ' + object);
  if (errors.length) throw new Error('Falha ao excluir ' + object + ': ' + errors.map(r => r.error).join(', '));
}
// Discover and validate the entire tree before any deletion, including parents
// whose removal might cascade to an unrelated child.
// A record older than its synthetic parent existed before this run and was
// reassociated, so the parent link alone does not prove ownership.
function parentRows(cfg, object, ids, fields) {
  const rows = queryComplete(cfg, 'SELECT ' + ['Id', 'CreatedDate', ...fields].join(', ') + ' FROM ' + object +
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
function discover(cfg, ledger) {
  checkRelations(ledger.cleanupRelations);
  const owned = new Set(ledger.owned.map(row => row.id));
  const pending = new Set(ledger.records.map(row => row.id));
  const additions = new Map();
  function visit(relation, parentObject, parents) {
    const { object, markerField, parentField, ownership } = relation;
    const byParent = ownership === 'parent', same = Object.entries(relation.sameAsParent || {});
    const children = [];
    for (const batch of chunks([...new Set(parents)])) {
      const values = batch.map(id => "'" + id + "'").join(',');
      const field = byParent ? [...new Set([parentField, 'CreatedDate', ...same.map(([own]) => own)])].join(', ') : markerField || parentField;
      const rows = queryComplete(cfg, 'SELECT Id, ' + field + ' FROM ' + object +
        ' WHERE ' + parentField + ' IN (' + values + ')');
      const origin = byParent && rows.some(row => !owned.has(row.Id))
        ? parentRows(cfg, parentObject, batch, [...new Set(same.map(([, field]) => field))].filter(field => !['Id', 'CreatedDate'].includes(field))) : new Map();
      for (const row of rows) {
        const source = origin.get(row[parentField]);
        const proven = byParent ? Date.parse(row.CreatedDate) >= Date.parse(source?.CreatedDate) &&
            same.every(([own, field]) => row[own] != null && row[own] === source[field])
          : markerField != null && row[markerField] === ledger.run;
        if (!owned.has(row.Id) && !proven)
          throw new Error('Descendente sem propriedade comprovada. Limpeza bloqueada para ' + object);
        if (!owned.has(row.Id)) additions.set(row.Id, { object, id: row.Id });
        children.push(row.Id);
      }
    }
    for (const child of relation.children || []) visit(child, object, children);
  }
  for (const relation of ledger.cleanupRelations) {
    const parents = relation?.parentIds;
    if (!Array.isArray(parents) || parents.some(id => !validId(id) || !owned.has(id)))
      throw new Error('cleanupRelations exige pais do manifesto desta execução.');
    const active = parents.filter(id => pending.has(id));
    const objects = new Set(ledger.owned.filter(row => active.includes(row.id)).map(row => row.object));
    if (relation.ownership === 'parent' && objects.size > 1) throw new Error('Separe cleanupRelations por objeto pai.');
    visit(relation, [...objects][0], active);
  }
  return [...additions.values()];
}
function cleanup(cfg, run) {
  const file = fileFor(run);
  const ledger = JSON.parse(fs.readFileSync(file, 'utf8'));
  if ((cfg.expectedOrgId && ledger.orgId !== cfg.expectedOrgId) || ledger.run !== run || cfg.allowDataWrites !== true || cfg.orgAlias !== ledger.alias || sandbox(cfg.orgAlias) !== ledger.orgId)
    throw new Error('Org ou autorização de escrita diverge da execução.');
  const dataFile = path.join(dir, run + '.data.json');
  ledger.owned ??= [...ledger.records];
  if (ledger.cleanupRelations === undefined) {
    const data = fs.existsSync(dataFile) ? JSON.parse(fs.readFileSync(dataFile, 'utf8')) : {};
    ledger.cleanupRelations = data.cleanupRelations ?? [];
  }
  if (ledger.intent) reconcile(cfg, file, ledger);
  const descendants = discover(cfg, ledger);
  if (descendants.length) confirmBatch(file, ledger, descendants);
  else save(file, ledger);
  while (ledger.records.length) {
    const last = ledger.records.at(-1);
    const batch = [];
    for (let i = ledger.records.length - 1; i >= 0 && batch.length < 50 && ledger.records[i].object === last.object; i--)
      batch.push(ledger.records[i].id);
    removeBatch(cfg, ledger, last.object, batch);
    ledger.records.splice(ledger.records.length - batch.length, batch.length);
    save(file, ledger);
  }
  fs.rmSync(dataFile, { force: true });
  fs.rmSync(file);
}
module.exports = { start, cleanup, fileFor, chunks };
