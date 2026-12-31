const { UtamWdioService } = require('wdio-utam-service');
const crypto = require('node:crypto');
const { config } = require('./lib/config');
const { preflight, warnings } = require('./lib/access');
const { clean } = require('./lib/sanitize');
const { takeObservedApp } = require('./lib/scenario-runner');
const fixtures = require('./lib/fixtures');
const report = require('./lib/report');
const { create, fixtureProgress, cleanupLog } = require('./lib/live-log');
const { select } = require('./lib/selection');
const evidence = require('./lib/evidence');
const path = require('node:path');
const cfg = config();
const options = JSON.parse(process.env.UTAM_SELECTION || '{"suite":"smoke"}');
const selection = select(cfg, options);
const ids = selection.expected.map(item => item.id);
if (ids.some(id => !/^[A-Za-z][A-Za-z0-9_-]*$/.test(id))) throw new Error('ID inválido.');
const catalogIds = new Set(ids);
const personas = new Map(selection.expected.map(item => [item.id, item.persona]));
const standalone = !process.env.UTAM_EXECUTION_ID;
// Each scenario reads the data of its own group. Without a factory there is nothing to choose.
const groupOf = new Map(cfg.fixtureFactory ? fixtures.groups(cfg, selection.expected).flatMap(set => set.scenarios.map(id => [id, set.key])) : []);
const sharedFixture = process.env.UTAM_FIXTURE_FILE;
function useFixture(file) {
  if (file) process.env.UTAM_FIXTURE_FILE = file; else delete process.env.UTAM_FIXTURE_FILE;
}
const startedAt = new Date().toISOString();
let live, run, failure, notes = [], cleanupSummary;
function logger() {
  return live ||= create();
}

// WDIO 9 recognizes fatal errors by name in service hooks, including when
// the CLI and runner have different installed copies of webdriverio.
class Preparation {
  onPrepare() {
    let phase = 'preflight';
    try {
      if (standalone) {
        process.env.UTAM_EXECUTION_ID = crypto.randomBytes(12).toString('hex');
        report.begin(options, process.env.UTAM_EXECUTION_ID, selection.expected);
        logger().start({ ...options,
          total: selection.expected.reduce((sum, item) => sum + (item.appContexts?.length || 1), 0) });
        logger().emit('evidence-state', { title: evidence.status(cfg) });
      }
      delete process.env.UTAM_FIXTURE_FILE;
      process.env.UTAM_ORG_ID = preflight(cfg, selection);
      notes = warnings(cfg, selection);
      for (const note of notes) logger().emit('warning', { title: note.message });
      phase = 'setup';
      if (cfg.fixtureFactory) logger().emit('fixture-setup-start');
      run = fixtures.start(cfg, options, fixtures.groups(cfg, selection.expected), fixtureProgress(logger()), cleanupLog(logger()));
      if (run) useFixture(run.dataFile);
      if (run) logger().emit('fixtures-ready');
    } catch (error) {
      failure = { phase, category: phase === 'setup' ? 'data' : 'access', message: clean(error.message) };
      if (error.compensated) failure.compensated = true;
      if (error.cleanupSummary) failure.cleanupSummary = error.cleanupSummary;
      if (error.cleanupPending) failure.cleanupPending = true;
      else if (error.recoveryRequired) failure.cleanupFailure = failure.message;
      try { report.preparationFailure(process.env.UTAM_EXECUTION_ID, failure, notes); }
      catch { /* Keep the fatal preparation error even if the disk is unavailable. */ }
      throw Object.assign(new Error(failure.message), { name: 'SevereServiceError' });
    }
  }
}

exports.config = {
  runner: 'local', specs: selection.files, maxInstances: 1,
  // Evidence frames are taken at 1x: a 2x (retina) screen quadruples their size for no extra detail.
  capabilities: [{ browserName: 'chrome', 'goog:chromeOptions': { args: ['--no-first-run', ...require('./lib/browser-profile').args(), ...(evidence.enabled(cfg) ? ['--force-device-scale-factor=1'] : [])] } }],
  services: [[Preparation, {}], [UtamWdioService, { implicitTimeout: 0,
    injectionConfigs: ['salesforce-pageobjects/ui-global-components.config.json'] }]],
  framework: 'jasmine', reporters: ['spec'], logLevel: 'error', waitforTimeout: 30000,
  jasmineOpts: { defaultTimeoutInterval: 120000,
    ...(ids.length ? { grep: '^[^\\[]*\\[(' + ids.join('|') + ')\\]' } : {}) },
  beforeTest(test) {
    takeObservedApp();
    evidence.testStart(test.fullName || test.title);
    const id = String(test.fullName || test.title || '').match(/\[([A-Za-z][A-Za-z0-9_-]*)\]/)?.[1];
    if (groupOf.get(id)) useFixture(fixtures.dataFileFor('utam-' + process.env.UTAM_EXECUTION_ID, groupOf.get(id)));
    logger().emit('scenario-start', { title: test.fullName || test.title });
  },
  afterTest(test, _context, result) {
    useFixture(sharedFixture);
    const record = report.event({ ...test, catalogIds, personas, observedApp: takeObservedApp() }, result);
    logger().emit('scenario-finish', { title: record.title, outcome: record.outcome === 'passed' && record.hidden ? 'awaiting-control' : record.outcome });
  },
  onComplete(exitCode) {
    let cleanupStatus = failure?.cleanupFailure ? 'failed' : failure?.cleanupPending ? 'pending' : failure?.compensated ? 'completed' : 'not-required';
    if (run) {
      const log = cleanupLog(logger());
      let problem;
      log.start();
      try {
        cleanupSummary = fixtures.cleanup(cfg, run.run, log.progress);
        cleanupStatus = 'completed';
      } catch (error) {
        cleanupStatus = 'failed';
        problem = error;
        cleanupSummary = error.cleanupSummary;
        failure ||= { phase: 'cleanup', category: 'data', message: clean(error.message) };
        failure.cleanupFailure = clean(error.message);
      }
      log.finish(cleanupStatus, fixtures.describeCleanup(cleanupSummary), problem);
    }
    const result = report.finish(options, exitCode, selection.expected, cleanupStatus, failure,
      { cleanupSummary: cleanupSummary || failure?.cleanupSummary, warnings: notes });
    for (const row of result.scenarios.filter(item => item.hidden))
      logger().emit('scenario-result', { title: row.title, outcome: row.outcome });
    if (evidence.enabled(cfg)) {
      logger().emit('evidence-start');
      try {
        const file = evidence.assemble(process.env.UTAM_EXECUTION_ID, { report: result, suite: options.suite,
          theme: cfg.evidenceTheme, brand: cfg.evidenceBrand, startedAt,
          identify: names => require('./lib/evidence-identity').collect(cfg, names) });
        logger().emit('evidence-ready', { title: path.relative(cfg.root, file) });
      } catch { logger().emit('warning', { title: 'Não foi possível montar o relatório de evidências.' }); }
    }
    if (standalone) logger().finish(result);
    if (['failed', 'pending'].includes(cleanupStatus) || (standalone && result.exitCode && !exitCode))
      throw new Error('Execução UTAM encerrada com estado ' + result.status);
  }
};
