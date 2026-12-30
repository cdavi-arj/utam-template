const fs = require('node:fs');
const path = require('node:path');
const { root } = require('./config');
const { clean } = require('./sanitize');
const { publish, validRun } = require('./run-state');
const { classify } = require('./diagnostics');
const { takeSightings, takeSaveProof } = require('./scenario-runner');
const dir = path.join(root, '.utam-state', 'reports');
const runsDir = path.join(root, '.utam-state', 'runs');
const PENDING_REASON = 'execução interrompida antes da limpeza';
// Manifests of runs whose synthetic data is still in the org.
function pendingManifests() {
  if (!fs.existsSync(runsDir)) return [];
  return fs.readdirSync(runsDir).filter(name => /^utam-[a-f0-9]{24}\.json$/.test(name)).map(name => name.slice(5, -5)).sort();
}

function safeSelection(selection) {
  const result = {};
  for (const [key, value] of Object.entries(selection)) {
    if (Array.isArray(value)) result[key] = value.map(clean);
    else if (typeof value === 'string') result[key] = clean(value);
  }
  return result;
}
function begin(selection, run, catalog = [], latest = true) {
  publish(dir, { status: 'incomplete', run, selection: safeSelection(selection), coverage: coverage(catalog, []),
    cleanupStatus: 'unknown', startedAt: new Date().toISOString(), scenarios: [], exitCode: 1 }, latest);
}
function event(test, result) {
  const sightings = takeSightings(), saveProof = takeSaveProof();
  const run = process.env.UTAM_EXECUTION_ID;
  if (!validRun(run)) return;
  const rawTitle = String(test.fullName || test.title || '');
  const title = clean(rawTitle);
  const match = rawTitle.match(/\[([A-Za-z][A-Za-z0-9_-]*)\](?:\[([^\]]+)\])?/);
  const app = clean(match?.[2]) || null;
  const observedApp = clean(test.observedApp) || null;
  const error = result.error ? clean(result.error.message || 'Falha sem mensagem') : null;
  const confirmed = !match?.[2] || test.observedApp === match[2];
  const outcome = error ? 'failed' : result.passed && confirmed ? 'passed' : 'pending';
  const id = test.catalogIds?.has(match?.[1]) ? match[1] : clean(match?.[1]) || undefined;
  const persona = test.personas?.get(id);
  const record = { title, id, app, observedApp, outcome, ...(persona ? { persona: clean(persona) } : {}),
    durationMs: result.duration ?? null, error,
    ...(saveProof ? { saveProof } : {}),
    ...(sightings?.seen.length ? { seen: sightings.seen } : {}),
    ...(sightings?.hidden.length ? { hidden: sightings.hidden } : {}),
    ...(error ? { diagnostic: classify(error, { category: result.error.category }) } : {}) };
  fs.appendFileSync(path.join(dir, run + '.jsonl'), JSON.stringify(record) + '\n', { mode: 0o600 });
  return record;
}
// The control may run in another spec, so it is only known when the run ends. It needs the
// element, or the same selector in the same Page Object, visible somewhere and the same
// search scope visible on the screen under test.
function requireControls(scenarios, rows) {
  const seen = rows.flatMap(row => row.seen || []);
  return scenarios.map(row => {
    if (row.outcome !== 'passed') return row;
    const problems = (row.hidden || []).flatMap(item => {
      if (!seen.some(other => other.element === item.element || item.selector && other.selector === item.selector)) return ['sem controle positivo: ' + clean(item.element)];
      if (!seen.some(other => other.screen === item.screen && (other.element === item.element || other.scope === item.scope)))
        return ['sem prova de alcance nesta tela: ' + clean(item.element)];
      return [];
    });
    if (!problems.length) return row;
    return { ...row, outcome: 'pending', error: 'Oculto ' + problems.join('; '),
      diagnostic: { category: 'test', confidence: 'high',
        next: 'Execute junto um cenário em que o elemento apareça e verifique, nesta tela, um elemento visível declarado no mesmo nível do Page Object.' } };
  });
}
const key = row => JSON.stringify([row.id || row.title, row.app || null]);
function coverage(catalog, rows) {
  const expected = catalog.flatMap(item => (item.appContexts?.length ? item.appContexts : [null])
    .map(app => ({ id: item.id, app })));
  const outcomes = new Map(rows.map(row => [key(row), row.outcome]));
  const missing = expected.filter(item => !outcomes.has(key(item)));
  return { planned: expected.length, observed: expected.length - missing.length,
    passed: expected.filter(item => outcomes.get(key(item)) === 'passed').length,
    unobserved: missing.map(item => item.app ? item.id + '@' + clean(item.app) : item.id) };
}
function statusOf(report) {
  if (report.cleanupStatus === 'failed') return 'cleanup-failed';
  if (report.cleanupStatus === 'pending') return 'cleanup-pending';
  if (report.failure?.category === 'infrastructure') return 'infrastructure-error';
  if (report.failure) return 'blocked';
  if (report.scenarios.some(row => row.diagnostic?.category === 'infrastructure')) return 'infrastructure-error';
  if (report.counts.failed) return 'failed';
  if (report.runnerExitCode) return 'infrastructure-error';
  if (report.counts.pending || !report.coverage.planned || report.coverage.passed !== report.coverage.planned) return 'incomplete';
  return 'passed';
}
// Counts per object without IDs, and what the preflight found worth telling.
function addNotes(report, { cleanupSummary, warnings } = {}) {
  if (cleanupSummary?.length) report.cleanupSummary = cleanupSummary;
  if (warnings?.length) report.warnings = warnings.map(note => ({ ...note, message: clean(note.message) }));
}
function preparationFailure(run, { cleanupSummary, cleanupPending, ...failure }, warnings) {
  const report = read(run);
  report.failure = failure;
  addNotes(report, { cleanupSummary, warnings });
  report.status = failure.cleanupFailure ? 'cleanup-failed' : cleanupPending ? 'cleanup-pending' : 'blocked';
  report.cleanupStatus = failure.cleanupFailure ? 'failed' : cleanupPending ? 'pending' : failure.compensated ? 'completed' : 'not-required';
  if (failure.cleanupFailure || cleanupPending) report.fixtureRun = 'utam-' + run;
  publish(dir, report);
}
function finish(selection, exitCode, catalog, cleanupStatus, failure, notes) {
  const run = process.env.UTAM_EXECUTION_ID;
  if (!validRun(run)) throw new Error('Execução ausente.');
  const file = path.join(dir, run + '.jsonl');
  const rows = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : [];
  const ids = new Set(catalog.map(item => item.id));
  const scoped = selection.scenario || selection.component || selection.ids;
  const attempts = scoped ? rows.filter(row => ids.has(row.id)) : rows;
  const scenarios = requireControls([...new Map(attempts.map(row => [key(row), row])).values()], rows);
  const counts = { passed: 0, failed: 0, pending: 0 };
  for (const row of scenarios) counts[row.outcome]++;
  const report = { run, selection: safeSelection(selection), cleanupStatus, finishedAt: new Date().toISOString(),
    runnerExitCode: exitCode, counts, coverage: coverage(catalog, scenarios), scenarios };
  if (attempts.length !== scenarios.length) report.attempts = attempts;
  if (failure) report.failure = { phase: failure.phase, category: failure.category, message: clean(failure.message),
    ...(failure.cleanupFailure ? { cleanupFailure: clean(failure.cleanupFailure) } : {}) };
  addNotes(report, notes);
  if (cleanupStatus !== 'not-required') report.fixtureRun = 'utam-' + run;
  report.status = statusOf(report);
  report.exitCode = exitCode || Number(report.status !== 'passed');
  publish(dir, report);
  return report;
}
function read(run) {
  if (run !== undefined && !validRun(run)) throw new Error('ID de execução inválido.');
  const file = path.join(dir, (run || 'latest') + '.json');
  if (!fs.existsSync(file)) throw new Error('Nenhum relatório disponível.');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function reconcile(run, processExitCode, failure) {
  const report = read(run);
  if (failure || (!report.finishedAt && !report.failure) || (processExitCode && !report.runnerExitCode && !report.failure && !report.counts?.failed)) {
    report.failure = failure ? { ...failure, message: clean(failure.message) } :
      { phase: 'launcher', category: 'infrastructure', message: 'Runner interrompido ou encerrado sem confirmar sucesso.' };
    // Refused before the runner started, so there was never anything to clean.
    if (failure?.phase === 'preflight' && report.cleanupStatus === 'unknown') report.cleanupStatus = 'not-started';
    report.status = report.failure.category === 'infrastructure' ? 'infrastructure-error' : 'blocked';
  }
  if (fs.existsSync(path.join(runsDir, 'utam-' + run + '.json'))) {
    report.fixtureRun = 'utam-' + run;
    // A manifest left behind by a cleanup that never ran is not a cleanup that failed.
    if (report.cleanupStatus !== 'failed') {
      report.cleanupStatus = 'pending';
      const command = 'npm run utam -- cleanup --run ' + run;
      report.recovery = { reason: PENDING_REASON, command, message: PENDING_REASON + '. Recupere com ' + command };
    }
    report.status = report.cleanupStatus === 'pending' ? 'cleanup-pending' : 'cleanup-failed';
    report.exitCode ||= 1;
  }
  report.processExitCode = processExitCode;
  report.exitCode = processExitCode || report.exitCode;
  report.finishedAt ||= new Date().toISOString();
  publish(dir, report);
  return report;
}
function failures(report) {
  const { scenarios = [], attempts, ...rest } = report;
  return { ...rest, failures: scenarios.filter(row => row.outcome === 'failed'),
    pending: scenarios.filter(row => row.outcome === 'pending') };
}
module.exports = { dir, pendingManifests, begin, event, preparationFailure, finish, read, reconcile, failures };
