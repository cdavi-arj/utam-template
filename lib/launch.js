const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { root } = require('./config');
const { select } = require('./selection');
const { changed } = require('./changed');
const { preflight } = require('./access');
const { clean } = require('./sanitize');
const report = require('./report');
const live = require('./live-log');

function worker(cli, runner, env) {
  const child = spawn(process.execPath, [cli, 'run', runner], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const [input, output] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    createInterface({ input }).on('line', line => output.write(clean(line) + '\n'));
  }
  const interrupt = () => child.kill('SIGINT');
  const terminate = () => child.kill('SIGTERM');
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => resolve(code ?? 1));
  }).finally(() => {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  });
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
      const impact = changed(cfg, impactBase);
      options.ids = impact.scenarios;
      options.unmapped = impact.unmapped;
      report.begin(options, run, [], false);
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
