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
function chunks(rows, size = 50) {
  return Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size));
}
function start(cfg, selection) {
  if (!cfg.fixtureFactory) return null;
  if (cfg.allowDataWrites !== true) throw new Error('Habilite allowDataWrites para criar massa.');
  const orgId = sandbox(cfg.orgAlias);
  const run = 'utam-' + crypto.randomBytes(12).toString('hex');
  const file = fileFor(run);
  const ledger = { run, orgId, alias: cfg.orgAlias, records: [] };
  save(file, ledger);
  console.log('Manifesto de massa: ' + run);
  function createMany(object, values) {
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
      const result = apex(cfg.orgAlias, orgId, 'create', batch);
      if (result.length !== batch.length || result.some(r => !r.error && !validId(r.id)))
        throw new Error('Resultado de criação inválido. Verifique a massa de ' + run);
      const created = result.filter(r => r.id).map(r => ({ object, id: r.id }));
      ledger.records.push(...created);
      try { save(file, ledger); }
      catch {
        try { removeBatch(cfg, ledger, object, created.map(r => r.id)); }
        catch { throw new Error('Falha ao salvar ou compensar IDs: ' + created.map(r => r.id).join(',')); }
        ledger.records.splice(ledger.records.length - created.length, created.length);
        throw new Error('Falha ao salvar manifesto. Massa do lote compensada.');
      }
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
    const data = factory.create(context);
    const dataFile = path.join(dir, run + '.data.json');
    fs.writeFileSync(dataFile, JSON.stringify(data), { mode: 0o600 });
    return { run, dataFile };
  } catch (error) {
    try { cleanup(cfg, run); } catch { throw new Error(error.message + '. Recupere com cleanup ' + run); }
    throw error;
  }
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
function cleanup(cfg, run) {
  const file = fileFor(run);
  const ledger = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (cfg.allowDataWrites !== true || cfg.orgAlias !== ledger.alias || sandbox(cfg.orgAlias) !== ledger.orgId)
    throw new Error('Org ou autorização de escrita diverge da execução.');
  while (ledger.records.length) {
    const last = ledger.records.at(-1);
    const batch = [];
    for (let i = ledger.records.length - 1; i >= 0 && batch.length < 50 && ledger.records[i].object === last.object; i--)
      batch.push(ledger.records[i].id);
    removeBatch(cfg, ledger, last.object, batch);
    ledger.records.splice(ledger.records.length - batch.length, batch.length);
    save(file, ledger);
  }
  fs.rmSync(path.join(dir, run + '.data.json'), { force: true });
  fs.rmSync(file);
}
module.exports = { start, cleanup, fileFor, chunks };
