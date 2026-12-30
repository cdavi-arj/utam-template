const { UtamWdioService } = require('wdio-utam-service');
const crypto = require('node:crypto');
const { config } = require('./lib/config');
const { preflight } = require('./lib/access');
const { clean } = require('./lib/sanitize');
const { takeObservedApp } = require('./lib/scenario-runner');
const fixtures = require('./lib/fixtures');
const report = require('./lib/report');
const { create } = require('./lib/live-log');
const { select } = require('./lib/selection');
const cfg = config();
const options = JSON.parse(process.env.UTAM_SELECTION || '{"suite":"smoke"}');
const selection = select(cfg, options);
const ids = selection.expected.map(item => item.id);
if (ids.some(id => !/^[A-Za-z][A-Za-z0-9_-]*$/.test(id))) throw new Error('ID inválido.');
const catalogIds = new Set(ids);
const personas = new Map(selection.expected.map(item => [item.id, item.persona]));
const standalone = !process.env.UTAM_EXECUTION_ID;
let live, run, failure;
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
        logger().start(options);
      }
      delete process.env.UTAM_FIXTURE_FILE;
      process.env.UTAM_ORG_ID = preflight(cfg, selection);
      phase = 'setup';
      if (cfg.fixtureFactory) logger().emit('fixture-setup-start');
      run = fixtures.start(cfg, options);
      if (run) process.env.UTAM_FIXTURE_FILE = run.dataFile;
      if (run) logger().emit('fixtures-ready');
    } catch (error) {
      failure = { phase, category: phase === 'setup' ? 'data' : 'access', message: clean(error.message) };
      if (error.compensated) failure.compensated = true;
      if (error.recoveryRequired) failure.cleanupFailure = failure.message;
      try { report.preparationFailure(process.env.UTAM_EXECUTION_ID, failure); }
      catch { /* Keep the fatal preparation error even if the disk is unavailable. */ }
      throw Object.assign(new Error(failure.message), { name: 'SevereServiceError' });
    }
  }
}

exports.config = {
  runner: 'local', specs: selection.files, maxInstances: 1,
  capabilities: [{ browserName: 'chrome', 'goog:chromeOptions': { args: ['--no-first-run'] } }],
  services: [[Preparation, {}], [UtamWdioService, { implicitTimeout: 0,
    injectionConfigs: ['salesforce-pageobjects/ui-global-components.config.json'] }]],
  framework: 'jasmine', reporters: ['spec'], logLevel: 'error', waitforTimeout: 30000,
  jasmineOpts: { defaultTimeoutInterval: 120000,
    ...(ids.length ? { grep: '^[^\\[]*\\[(' + ids.join('|') + ')\\]' } : {}) },
  beforeTest(test) {
    takeObservedApp();
    logger().emit('scenario-start', { title: test.fullName || test.title });
  },
  afterTest(test, _context, result) {
    const record = report.event({ ...test, catalogIds, personas, observedApp: takeObservedApp() }, result);
    logger().emit('scenario-finish', { title: record.title, outcome: record.outcome === 'passed' && record.hidden ? 'awaiting-control' : record.outcome });
  },
  onComplete(exitCode) {
    let cleanupStatus = failure?.cleanupFailure ? 'failed' : failure?.compensated ? 'completed' : 'not-required';
    if (run) {
      logger().emit('cleanup-start');
      try {
        fixtures.cleanup(cfg, run.run);
        cleanupStatus = 'completed';
      } catch (error) {
        cleanupStatus = 'failed';
        failure ||= { phase: 'cleanup', category: 'data', message: clean(error.message) };
        failure.cleanupFailure = clean(error.message);
      }
      logger().emit('cleanup-finish', { cleanupStatus });
    }
    const result = report.finish(options, exitCode, selection.expected, cleanupStatus, failure);
    for (const row of result.scenarios.filter(item => item.hidden))
      logger().emit('scenario-result', { title: row.title, outcome: row.outcome });
    if (standalone) logger().finish(result);
    if (cleanupStatus === 'failed' || (standalone && result.exitCode && !exitCode))
      throw new Error('Execução UTAM encerrada com estado ' + result.status);
  }
};
