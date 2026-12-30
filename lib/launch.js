const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { constants } = require('node:os');
const { root } = require('./config');
const { select } = require('./selection');
const { changed } = require('./changed');
const { preflight } = require('./access');
const { clean } = require('./sanitize');
const report = require('./report');
const live = require('./live-log');

function worker(cli, runner, env) {
  // In its own group the runner only receives the signals sent here. The terminal signals the
  // whole foreground group, and npm repeats the signal to its child.
  const detached = process.platform !== 'win32';
  const child = spawn(process.execPath, [cli, 'run', runner], { cwd: root, env, detached, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const [input, output] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    createInterface({ input }).on('line', line => output.write(clean(line) + '\n'));
  }
  const group = signal => {
    try { return process.kill(detached ? -child.pid : child.pid, signal); }
    catch { return false; /* Nobody left in the group. */ }
  };
  let interruption;
  // WDIO 9 quits at once on SIGINT and abandons its workers. SIGTERM ends the sessions first.
  // A second request, apart from repeated deliveries of the same Ctrl+C, stops everything.
  const interrupt = signal => {
    if (!interruption) { interruption = { signal, at: performance.now() }; child.kill('SIGTERM'); }
    else if (performance.now() - interruption.at > 1000) group('SIGKILL');
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const signal of signals) process.on(signal, interrupt);
  // Workers and ChromeDriver can outlive the runner and would keep its output open.
  async function finishGroup() {
    if (!detached || !group('SIGTERM')) return;
    const limit = performance.now() + 8000;
    while (group(0)) {
      if (performance.now() > limit) { group('SIGKILL'); return; }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', () => finishGroup().catch(reject));
    child.once('close', code => finishGroup().then(() =>
      resolve(interruption ? 128 + constants.signals[interruption.signal] : code ?? 1), reject));
  }).finally(() => { for (const signal of signals) process.off(signal, interrupt); });
}

async function launch(options, impactBase, allowUnmapped) {
  const run = randomBytes(12).toString('hex');
  const logger = live.create({ runId: run });
  let phase = 'preflight';
  report.begin(options, run);
  logger.start(options);
  let code = 1, failure;
  try {
    const cfg = require('./config').config();
    if (!cfg.orgAlias) throw new Error('Configure SF_ORG_ALIAS.');
    if (impactBase) {
      const impact = changed(cfg, impactBase.project, impactBase);
      options.ids = impact.scenarios;
      options.unmapped = [...impact.unmapped, ...impact.gaps.map(gap => gap.path + ': ' + gap.reason)];
      report.begin(options, run, [], false);
      if (impact.gaps.length && !allowUnmapped)
        throw new Error('Há entradas sem referência: ' + impact.gaps.map(gap => gap.path + ' (' + gap.reason + ')').join(', ') + '. Consulte changed ou use --allow-unmapped.');
      if (!impact.complete && !allowUnmapped) throw new Error('Há alterações sem mapeamento. Consulte changed ou use --allow-unmapped.');
      if (!impact.scenarios.length) throw new Error('Nenhum cenário impactado mapeado.');
    }
    const selection = select(cfg, options);
    options.selected = selection.selected;
    options.excluded = selection.excluded;
    report.begin(options, run, selection.expected, false);
    if (impactBase) console.log(JSON.stringify(report.read(run).selection));
    const runner = path.resolve(root, cfg.runnerConfig || 'wdio.conf.js');
    const env = { ...process.env, UTAM_EXECUTION_ID: run, UTAM_SELECTION: JSON.stringify(options),
      UTAM_SUITE: options.suite || '', UTAM_KIT_ROOT: root, UTAM_PROJECT_CONFIG: cfg.configFile,
      WDIO_LOG_MASKING_PATTERNS: String.raw`/https?:\/\/\S+/gi,/(?:authorization|cookie|password|token|sid)\s*[:=].*/gi` };
    delete env.UTAM_FIXTURE_FILE;
    delete env.UTAM_ORG_ID;
    if (runner !== path.join(root, 'wdio.conf.js')) env.UTAM_ORG_ID = preflight(cfg, selection);
    const cli = path.join(root, 'node_modules/@wdio/cli/bin/wdio.js');
    phase = 'launcher';
    if (!fs.existsSync(cli)) throw new Error('Execute npm ci.');
    code = await worker(cli, runner, env);
  } catch (error) {
    failure = { phase, category: phase === 'launcher' ? 'infrastructure' : 'selection', message: clean(error.message) };
    console.error(failure.message);
  }
  const result = report.reconcile(run, code, failure);
  logger.finish(result);
  return result.exitCode;
}
module.exports = { launch };
