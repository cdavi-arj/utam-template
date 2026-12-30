const fs = require('node:fs');
const path = require('node:path');
const { sf, assertOrg } = require('./salesforce');
const { data } = require('./data');
const { fileFor } = require('./fixtures');

const validName = name => typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(name);
const MAX_WAIT = 60000, QUERY_LIMIT = 30000;
function recordProblem(step) {
  if (![step.object, step.field, step.record].every(validName))
    return 'nome inválido na consulta. Informe object, field e record, a chave devolvida pela fábrica.';
  if (typeof step.expected !== 'string' || !step.expected.trim()) return 'informe em expected o valor gravado.';
  if (step.element !== undefined) return 'a consulta ao registro não usa element.';
  if (step.confirmsSave !== true) return 'a consulta ao registro só serve com confirmsSave.';
  if (step.timeoutMs !== undefined && !(Number.isFinite(step.timeoutMs) && step.timeoutMs > 0 && step.timeoutMs <= MAX_WAIT))
    return 'timeoutMs da consulta deve ficar entre 1 e ' + MAX_WAIT + '.';
  return null;
}
// Only a record created by this run can be read, so an ID from elsewhere is never a proof.
function ownRecord(step) {
  const run = 'utam-' + process.env.UTAM_EXECUTION_ID, file = fileFor(run);
  const values = data();
  const id = Object.hasOwn(values, step.record) ? values[step.record] : undefined;
  const ledger = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  if (path.basename(process.env.UTAM_FIXTURE_FILE) !== run + '.data.json' || ledger.run !== run ||
      ledger.orgId !== process.env.UTAM_ORG_ID || typeof id !== 'string' ||
      !ledger.owned?.some(row => row.id === id && row.object === step.object))
    throw new Error('Registro fora do manifesto desta execução: ' + step.record);
  return id;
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
// Returns the two moments of the proof: before the save click and before the first reload.
function saveProof(cfg, steps) {
  const index = steps.findIndex(step => step.action === 'record');
  if (index < 0) return null;
  const step = steps[index], problem = recordProblem(step);
  if (problem) throw new Error('Passo ' + (index + 1) + ' (record): ' + problem);
  const click = steps.findLastIndex((other, i) => i < index && other.action === 'click');
  if (click < 0 || steps.slice(click, index).some(other => other.action === 'reload'))
    throw new Error('Passo ' + (index + 1) + ' (record): a consulta deve ficar entre salvar e recarregar.');
  const id = ownRecord(step);
  const read = () => {
    const rows = sf(cfg.orgAlias, ['data', 'query', '--query',
      'SELECT Id, ' + step.field + ' FROM ' + step.object + " WHERE Id = '" + id + "'"], { timeout: QUERY_LIMIT })?.records;
    if (!Array.isArray(rows) || rows.length !== 1 || rows[0].Id !== id)
      throw new Error('A consulta ao registro não devolveu o registro da massa.');
    const value = rows[0][step.field];
    return value == null ? null : String(value);
  };
  let changed = false;
  return { click, index,
    before() {
      assertOrg(cfg.orgAlias, process.env.UTAM_ORG_ID);
      if (read() === step.expected) throw new Error('O registro já tinha o valor esperado antes de salvar. A consulta não comprovaria a gravação.');
      changed = true;
    },
    async confirm() {
      if (!changed) throw new Error('A consulta deve ficar depois do clique de salvar.');
      assertOrg(cfg.orgAlias, process.env.UTAM_ORG_ID);
      if (!await waitForValue(read, step.expected, step.timeoutMs || 10000))
        throw Object.assign(new Error('Registro sem o valor esperado após salvar.'), { category: 'application-candidate' });
      return { source: 'record-query', object: step.object, field: step.field };
    } };
}
module.exports = { recordProblem, saveProof, waitForValue, validName };
