const fs = require('node:fs');
const path = require('node:path');
const { root } = require('./config');
const dir = path.join(root, '.utam-state', 'reports');
const { classify } = require('./diagnostics');
function message(error) {
  if (!error) return null;
  return String(error.message || 'Falha sem mensagem')
    .replace(/https?:\/\/\S+/gi, '[URL omitida]')
    .replace(/\b[a-zA-Z0-9]{15,18}\b/g, '[ID omitido]')
    .replace(/(token|password|authorization|sid)\s*[:=]\s*\S+/gi, '$1=[omitido]')
    .slice(0, 800);
}
function event(test, result) {
  const run = process.env.UTAM_EXECUTION_ID;
  if (!run || !/^[a-f0-9]{24}$/.test(run)) return;
  const outcome = result.passed ? 'passed' : result.error ? 'failed' : 'pending';
  const record = { title: test.fullName || test.title, outcome,
    durationMs: result.duration || null, error: message(result.error),
    ...(result.error ? { diagnostic: classify(message(result.error)) } : {}) };
  fs.appendFileSync(path.join(dir, run + '.jsonl'), JSON.stringify(record) + '\n', { mode: 0o600 });
}
function finish(selection, exitCode, catalog, cleanupStatus) {
  const run = process.env.UTAM_EXECUTION_ID;
  if (!run || !/^[a-f0-9]{24}$/.test(run)) return;
  const file = path.join(dir, run + '.jsonl');
  let rows = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
  const ids = new Set(catalog.map(item => item.id));
  const idFor = row => String(row.title).match(/\[([A-Za-z][A-Za-z0-9_-]*)\]/)?.[1];
  if (selection.scenario || selection.component || selection.ids) rows = rows.filter(row => ids.has(idFor(row)));
  const counts = { passed: 0, failed: 0, pending: 0 };
  for (const row of rows) counts[row.outcome]++;
  const observed = new Set(rows.map(idFor).filter(Boolean));
  const coverage = { planned: catalog.length, observed: catalog.filter(item => observed.has(item.id)).length,
    passed: catalog.filter(item => rows.some(row => idFor(row) === item.id && row.outcome === 'passed')).length,
    unobserved: catalog.filter(item => !observed.has(item.id)).map(item => item.id) };
  const report = { status: 'completed', run, selection, cleanupStatus, finishedAt: new Date().toISOString(),
    exitCode, counts, coverage, scenarios: rows };
  fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
}
module.exports = { dir, event, finish };
