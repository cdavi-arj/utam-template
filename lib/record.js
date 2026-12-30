const fs = require('node:fs');
const path = require('node:path');
const { connect, fixtureAlias, sessionFor } = require('./salesforce');
const { data, needsValue, fillStep } = require('./data');
const { fileFor, relatedRows } = require('./fixtures');

const validName = name => typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(name);
const MAX_WAIT = 60000;
const MAX_CHILDREN = 50;
// Steps that prove that nothing was stored. They hold for the whole time given to them.
const negative = step => step.expectUnchanged === true || step.parent !== undefined && step.expectCount === 0;
function recordProblem(step) {
  const child = step.parent !== undefined;
  if (![step.object, child ? step.parent : step.record].every(validName) ||
      (!child || step.field !== undefined) && !validName(step.field))
    return child ? 'nome inválido na consulta. Informe object e parent, a chave do pai devolvida pela fábrica.'
      : 'nome inválido na consulta. Informe object, field e record, a chave devolvida pela fábrica.';
  if (step.expectUnchanged !== undefined && step.expectUnchanged !== true) return 'expectUnchanged aceita somente true.';
  if (child) {
    if (step.record !== undefined || step.expected !== undefined) return 'a consulta a filhos usa parent, expectCount, field e equals.';
    if (!Number.isInteger(step.expectCount) || step.expectCount < 0 || step.expectCount > MAX_CHILDREN)
      return 'informe em expectCount a quantidade de filhos, até ' + MAX_CHILDREN + '.';
    if ((step.field === undefined) !== (step.equals === undefined) || step.equals !== undefined &&
        (typeof step.equals !== 'string' || !step.equals.trim() || step.expectCount === 0))
      return 'use field e equals juntos, com pelo menos um filho esperado.';
  } else if (step.expectCount !== undefined || step.equals !== undefined) return 'expectCount e equals exigem parent.';
  else if (step.expectUnchanged) {
    if (step.expected !== undefined) return 'use expected ou expectUnchanged.';
  } else if (typeof step.expected !== 'string' || !step.expected.trim()) return 'informe em expected o valor gravado.';
  if (step.element !== undefined) return 'a consulta ao registro não usa element.';
  if (negative(step)) {
    if (step.confirmsSave !== undefined) return 'uma consulta negativa não confirma gravação. Remova confirmsSave.';
  } else if (!child && step.confirmsSave !== true) return 'a consulta ao registro só serve com confirmsSave.';
  else if (step.confirmsSave !== undefined && step.confirmsSave !== true) return 'confirmsSave aceita somente true.';
  if (step.timeoutMs !== undefined && !(Number.isFinite(step.timeoutMs) && step.timeoutMs > 0 && step.timeoutMs <= MAX_WAIT))
    return 'timeoutMs da consulta deve ficar entre 1 e ' + MAX_WAIT + '.';
  return null;
}
// Only a record created by this run can be read, so an ID from elsewhere is never a proof.
function ownRecord(key, object) {
  const run = 'utam-' + process.env.UTAM_EXECUTION_ID, file = fileFor(run);
  const values = data();
  const id = Object.hasOwn(values, key) ? values[key] : undefined;
  const ledger = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const name = path.basename(process.env.UTAM_FIXTURE_FILE);
  const row = typeof id === 'string' && ledger.owned?.find(item => item.id === id && (object === undefined || item.object === object));
  if (!name.startsWith(run + '.') || !name.endsWith('.data.json') || ledger.run !== run ||
      ledger.orgId !== process.env.UTAM_ORG_ID || !row)
    throw new Error('Registro fora do manifesto desta execução: ' + key);
  return { ...row, ledger };
}
const text = value => value == null ? null : String(value);
// A proof reads one org from beginning to end, even if the alias changes meanwhile.
function openRun(cfg) {
  const connection = connect(fixtureAlias(cfg));
  if (connection.orgId !== process.env.UTAM_ORG_ID) throw new Error('A identidade da org mudou durante a execução.');
  return connection;
}
function readField(connection, { object, id }, field) {
  const rows = connection.query('SELECT Id, ' + field + ' FROM ' + object + " WHERE Id = '" + id + "'").records;
  if (rows.length !== 1 || rows[0].Id !== id)
    throw new Error('A consulta ao registro não devolveu o registro da massa.');
  return text(rows[0][field]);
}
// Uses the login of the persona and fills {{run}} and {{fixture.key[.Field]}} before the screen opens.
function prepareScenario(cfg, scenario) {
  const session = sessionFor(cfg, scenario);
  if (!Array.isArray(scenario.steps) || !scenario.steps.some(needsValue)) return { cfg: session, scenario };
  let connection;
  const lookup = (key, field) => {
    if (!key) return 'utam-' + process.env.UTAM_EXECUTION_ID;
    const values = data(), value = Object.hasOwn(values, key) ? values[key] : undefined;
    let found = value;
    if (field && value !== null && typeof value === 'object') found = Object.hasOwn(value, field) ? value[field] : undefined;
    else if (field) {
      connection ||= openRun(session);
      found = readField(connection, ownRecord(key), field);
    }
    if (!['string', 'number', 'boolean'].includes(typeof found) || found === '')
      throw new Error('Valor ausente na massa: ' + key + (field ? '.' + field : ''));
    return String(found);
  };
  return { cfg: session, scenario: { ...scenario, steps: scenario.steps.map(step => fillStep(step, lookup)) } };
}
async function waitForValue(read, expected, timeout, interval = 1000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await read() === expected) return true;
    const left = deadline - Date.now();
    if (left <= 0) return false;
    await new Promise(resolve => setTimeout(resolve, Math.min(interval, left)));
  }
}
// An absence is only proven by looking until the end: an asynchronous save may come late.
async function holds(check, timeout, interval = 1000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (!await check()) return false;
    const left = deadline - Date.now();
    if (left <= 0) return true;
    await new Promise(resolve => setTimeout(resolve, Math.min(interval, left)));
  }
}
// What a step reads: the value of a field, or the children the cleanup would also recognize.
function reader(connection, step) {
  if (step.parent === undefined) {
    const own = ownRecord(step.record, step.object);
    return { read: () => readField(connection(), own, step.field), reached: value => value === step.expected };
  }
  const { id, object, ledger } = ownRecord(step.parent);
  const relations = (Array.isArray(ledger.cleanupRelations) ? ledger.cleanupRelations : [])
    .filter(item => item?.object === step.object && item.parentIds?.includes(id));
  if (relations.length !== 1) throw new Error('Declare uma relação de ' + step.object + ' com ' + step.parent + ' em cleanupRelations.');
  return {
    read() {
      const rows = relatedRows(connection(), ledger, relations[0], object, [id], step.field ? [step.field] : []);
      if (rows.some(item => !item.proven)) throw new Error('Filho sem propriedade comprovada em ' + step.object + '.');
      return JSON.stringify(rows.map(({ row }) => [row.Id, step.field ? text(row[step.field]) : null]).sort());
    },
    reached: value => {
      const rows = JSON.parse(value);
      return rows.length === step.expectCount && (step.field === undefined || rows.every(([, found]) => found === step.equals));
    }
  };
}
const target = step => JSON.stringify([step.object, step.record, step.parent, step.parent ? null : step.field]);
// Runs around the clicks: a positive query must be false before the last click and true
// after it. A negative one keeps what was read before the screen opened.
function saveProof(cfg, steps) {
  const checks = new Map();
  let opened;
  const connection = () => opened ||= openRun(cfg);
  const guard = () => connection().assertOrg(process.env.UTAM_ORG_ID);
  for (const [index, step] of steps.entries()) {
    if (step.action !== 'record') continue;
    const problem = recordProblem(step), fail = message => { throw new Error('Passo ' + (index + 1) + ' (record): ' + message); };
    if (problem) fail(problem);
    const click = steps.findLastIndex((other, i) => i < index && other.action === 'click');
    if (click < 0) fail('a consulta deve ficar depois do clique de salvar.');
    if (!negative(step) && steps.slice(click, index).some(other => other.action === 'reload'))
      fail('a consulta deve ficar entre salvar e recarregar.');
    checks.set(index, { step, click, ready: false, ...reader(connection, step) });
  }
  if (!checks.size) return null;
  const baseline = item => {
    item.initial = item.read();
    if (item.step.parent && !item.reached(item.initial)) throw new Error('A massa já diverge da quantidade esperada antes da ação.');
    item.ready = true;
  };
  const negatives = [...checks.values()].filter(item => negative(item.step));
  if (negatives.length) guard();
  negatives.forEach(baseline);
  const done = [];
  return {
    before(index) {
      for (const item of checks.values()) if (item.click === index && !negative(item.step)) {
        guard();
        if (item.reached(item.read())) throw new Error('O registro já tinha o valor esperado antes de salvar. A consulta não comprovaria a gravação.');
        item.ready = true;
      }
    },
    async confirm(index) {
      const item = checks.get(index), { step } = item;
      if (!item.ready) throw new Error('A consulta deve ficar depois do clique de salvar.');
      guard();
      const failed = message => { throw Object.assign(new Error(message), { category: 'application-candidate' }); };
      if (negative(step)) {
        if (!await holds(() => item.read() === item.initial, step.timeoutMs || 3000)) failed('O registro mudou, mas nada deveria ser gravado.');
      } else {
        if (!await waitForValue(() => item.reached(item.read()), true, step.timeoutMs || 10000)) failed('Registro sem o valor esperado após salvar.');
        // A proven save is the new starting point for later negative checks of the same data.
        for (const [other, later] of checks) if (other > index && negative(later.step) && target(later.step) === target(step)) baseline(later);
      }
      done.push({ source: 'record-query', object: step.object, ...(step.field ? { field: step.field } : {}),
        ...(step.parent ? { count: step.expectCount } : {}), ...(negative(step) ? { unchanged: true } : {}) });
      const main = done.find(proof => !proof.unchanged) || done[0];
      return done.length > 1 ? { ...main, checks: [...done] } : main;
    } };
}
module.exports = { recordProblem, saveProof, prepareScenario, waitForValue, validName };
