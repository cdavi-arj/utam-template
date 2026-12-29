const { UtamWdioService } = require('wdio-utam-service');
const { config } = require('./lib/config');
const fixtures = require('./lib/fixtures');
const report = require('./lib/report');
const { select } = require('./lib/selection');
const fs = require('node:fs');
const crypto = require('node:crypto');
let run;
const cfg = config();
const options = JSON.parse(process.env.UTAM_SELECTION || '{"suite":"smoke"}');
const selection = select(cfg, options);
if (!cfg.orgAlias) throw new Error('Configure SF_ORG_ALIAS.');
const grepIds = (options.scenario || options.component || options.ids) ? selection.expected.map(item => item.id) : [];
if ((options.scenario || options.component || options.ids) && !grepIds.length) throw new Error('Seleção sem cenários catalogados.');
if (grepIds.some(id => !/^[A-Za-z][A-Za-z0-9_-]*$/.test(id))) throw new Error('ID inválido.');
exports.config = {
  runner: 'local', specs: selection.files, maxInstances: 1,
  capabilities: [{ browserName: 'chrome', 'goog:chromeOptions': { args: ['--no-first-run'] } }],
  services: [[UtamWdioService, { implicitTimeout: 0,
    injectionConfigs: ['salesforce-pageobjects/ui-global-components.config.json'] }]],
  framework: 'jasmine', reporters: ['spec'], logLevel: 'error', waitforTimeout: 30000,
  jasmineOpts: { defaultTimeoutInterval: 120000,
    ...(grepIds.length ? { grep: '\\[(' + grepIds.join('|') + ')\\]' } : {}) },
  onPrepare() {
    fs.mkdirSync(report.dir, { recursive: true, mode: 0o700 });
    process.env.UTAM_EXECUTION_ID = crypto.randomBytes(12).toString('hex');
    run = fixtures.start(cfg, options);
    if (run) process.env.UTAM_FIXTURE_FILE = run.dataFile;
  },
  afterTest(test, _context, result) { report.event(test, result); },
  onComplete(exitCode) {
    let cleanupStatus = 'not-required';
    try {
      if (run) { fixtures.cleanup(cfg, run.run); cleanupStatus = 'completed'; }
    } catch (error) {
      report.finish(options, exitCode || 1, selection.expected, 'failed');
      throw error;
    }
    report.finish(options, exitCode, selection.expected, cleanupStatus);
  }
};
