const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { pathToFileURL } = require('node:url');
const { constants } = require('node:os');
const { root } = require('./config');
const { select } = require('./selection');
const { changed } = require('./changed');
const { preflight } = require('./access');
const { clean, opensTag } = require('./sanitize');
const report = require('./report');
const live = require('./live-log');

// An attribute value can span lines. Join a few so that the whole tag is removed. A tag
// that stays open is ordinary output, so then each line goes out on its own.
function forward(input, output) {
  let held = [];
  const write = line => output.write(clean(line) + '\n');
  const flush = () => { if (held.length) write(held.join(' ')); held = []; };
  const release = () => { held.forEach(write); held = []; };
  createInterface({ input }).on('line', line => {
    held.push(line);
    if (!opensTag(held.join(' '))) flush();
    else if (held.length >= 10) release();
  }).on('close', release);
}

function worker(cli, runner, env, sink) {
  // In its own group the runner only receives the signals sent here. The terminal signals the
  // whole foreground group, and npm repeats the signal to its child.
  const detached = process.platform !== 'win32';
  const child = spawn(process.execPath, [cli, 'run', runner], { cwd: root, env, detached, stdio: ['ignore', 'pipe', 'pipe'] });
  const marker = detached ? require('./browser-profile').mark(path.join(root, '.utam-state'), child.pid) : undefined;
  for (const [input, output] of [[child.stdout, sink || process.stdout], [child.stderr, sink || process.stderr]]) {
    forward(input, output);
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
  }).finally(() => {
    for (const signal of signals) process.off(signal, interrupt);
    require('./browser-profile').unmark(marker);
  });
}

const ASSEMBLE = ' Com o projeto em outro repositório, monte uma cópia executável com assemble (docs/adoption.md, layout 2).';
// A spec may leave processes of its own behind, so the whole tree of a check is ended. On
// POSIX each check leads a process group, which outlives it while a descendant remains.
function killTree(child) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Nobody left in the group. */ }
}

// Loads one spec in a child process and tells what it could not find, if anything.
function loadCheck(args, env, timeout, running) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, env, detached: process.platform !== 'win32',
      stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
    running.add(child);
    child.once('close', () => running.delete(child));
    let found = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeout);
    // A descendant may survive a check that ended on its own.
    if (process.platform !== 'win32') child.once('exit', () => killTree(child));
    child.stdio[3].on('data', data => { found += data; });
    child.once('error', reject);
    child.once('close', () => { clearTimeout(timer); resolve({ found, timedOut }); });
  });
}
// Loads each spec before any query to the org, synthetic data or browser session. Only a
// missing module refuses the run; the worker judges everything else, slow loads included.
async function requireLoadable(cfg, files, logger) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(SF_|SFDX_)|^UTAM_(ORG_ID|FIXTURE_FILE)$/.test(key)));
  Object.assign(env, { UTAM_KIT_ROOT: root, UTAM_PROJECT_CONFIG: cfg.configFile });
  // The WebdriverIO worker loads TypeScript through tsx, so the check does too.
  let loader = [];
  try { loader = ['--import', pathToFileURL(require.resolve('tsx')).href]; } catch { /* Node strips plain types. */ }
  const timeout = Number(process.env.UTAM_LOAD_CHECK_TIMEOUT_MS) || 5000;
  const results = [];
  let next = 0, interrupted;
  const running = new Set();
  async function lane() {
    while (next < files.length && !interrupted) {
      const index = next++, file = files[index];
      results[index] = await loadCheck([...loader, path.join(__dirname, 'load-check.js'), file], env, timeout, running);
      if (results[index].timedOut)
        logger.emit('load-check-timeout', { title: path.relative(cfg.baseDir, file) });
    }
  }
  // A signal sent only to this process would leave the checks running on their own.
  const stop = signal => {
    interrupted ||= signal;
    for (const child of running) killTree(child);
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const signal of signals) process.on(signal, stop);
  try { await Promise.all(Array.from({ length: 4 }, lane)); }
  finally { for (const signal of signals) process.off(signal, stop); }
  if (interrupted) throw Object.assign(new Error('Execução interrompida durante a conferência de carga.'),
    { exitCode: 128 + constants.signals[interrupted] });
  const failed = results.find(result => result.found);
  if (!failed) return;
  const { name, by } = JSON.parse(failed.found);
  throw new Error('O kit não carrega ' + name + ', usado por ' + by + '. Compile os Page Objects ou revise o caminho.' + ASSEMBLE);
}
function requireResolvable(cfg, items = []) {
  // Without allowDataWrites the factory is never loaded and the authorization is what fails.
  const writes = cfg.allowDataWrites === true && cfg.fixtureFactory;
  const own = writes ? require('./fixtures').factories(cfg, items) : [];
  for (const module of [writes, ...own, cfg.appObserver].filter(Boolean)) {
    const file = path.resolve(cfg.baseDir, module);
    try { require.resolve(file); }
    catch {
      if (['.ts', '.cts', '.mts', '.tsx'].some(extension => fs.existsSync(file + extension))) continue;
      throw new Error('O kit não carrega ' + module + '.' + ASSEMBLE);
    }
  }
}

// Creates the data and stops where an interruption would, to rehearse the recovery without
// a browser. It always ends as a failure, with the manifest left for cleanup.
function stopAfterFixtures(cfg, selection, options, run, logger) {
  const previous = { run: process.env.UTAM_EXECUTION_ID, org: process.env.UTAM_ORG_ID };
  const restore = (key, value) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; };
  try {
    process.env.UTAM_EXECUTION_ID = run;
    process.env.UTAM_ORG_ID = preflight(cfg, selection);
    logger.emit('fixture-setup-start');
    const fixtures = require('./fixtures');
    fixtures.start(cfg, options, fixtures.groups?.(cfg, selection.expected), live.fixtureProgress(logger), live.cleanupLog(logger));
    logger.emit('fixtures-ready');
  } finally {
    restore('UTAM_EXECUTION_ID', previous.run);
    restore('UTAM_ORG_ID', previous.org);
  }
  throw new Error('Execução encerrada após a massa (--stop-after-fixtures), sem abrir o navegador.');
}

// One test per app context.
function plannedTotal(selection) {
  return selection.expected.reduce((sum, item) => sum + (item.appContexts?.length || 1), 0);
}

async function launch(options, impactBase, allowUnmapped, { evidence, sink, onStart } = {}) {
  const run = randomBytes(12).toString('hex');
  // With a sink, nothing of the run reaches the terminal.
  const quiet = sink?.(run);
  const print = (line, fallback) => quiet ? quiet.write(line + '\n') : fallback(line);
  const logger = live.create({ runId: run, ...(quiet ? { writeLine: line => quiet.write(line + '\n') } : {}) });
  let phase = 'preflight';
  report.begin(options, run);
  // Only for the progress view. A selection that fails is reported below, by the run itself.
  let total;
  if (!impactBase) {
    try { total = plannedTotal(select(require('./config').config(), options)); } catch { /* Unknown. */ }
  }
  logger.start({ ...options, total });
  onStart?.(run);
  // Housekeeping never changes the result of a run.
  try { for (const title of require('./prune').warnings()) logger.emit('warning', { title }); } catch { /* Optional. */ }
  let code = 1, failure;
  try {
    const cfg = require('./config').config();
    if (!cfg.orgAlias) throw new Error('Configure SF_ORG_ALIAS.');
    const flags = { ...process.env, UTAM_EVIDENCE: evidence === undefined ? '' : evidence ? '1' : '0' };
    logger.emit('evidence-state', { title: require('./evidence').status(cfg, flags) });
    const runner = path.resolve(root, cfg.runnerConfig || 'wdio.conf.js');
    // A runner of the project's own may set up how modules load, so it answers for that.
    const ownRunner = runner !== path.join(root, 'wdio.conf.js');
    if (!ownRunner) requireResolvable(cfg);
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
    if (options.stopAfterFixtures && (cfg.allowDataWrites !== true || !cfg.fixtureFactory))
      throw new Error('--stop-after-fixtures exige fixtureFactory e allowDataWrites.');
    const selection = select(cfg, options);
    if (!ownRunner) requireResolvable(cfg, selection.expected);
    if (!ownRunner) await requireLoadable(cfg, selection.files, logger);
    options.selected = selection.selected;
    options.excluded = selection.excluded;
    report.begin(options, run, selection.expected, false);
    // The impact is only known now, after run-start.
    if (impactBase) logger.emit('selection', { count: plannedTotal(selection) });
    if (impactBase) print(JSON.stringify(report.read(run).selection), console.log);
    if (options.stopAfterFixtures) {
      phase = 'setup';
      stopAfterFixtures(cfg, selection, options, run, logger);
    }
    const env = { ...process.env, UTAM_EXECUTION_ID: run, UTAM_SELECTION: JSON.stringify(options),
      UTAM_SUITE: options.suite || '', UTAM_KIT_ROOT: root, UTAM_PROJECT_CONFIG: cfg.configFile,
      WDIO_LOG_MASKING_PATTERNS: String.raw`/https?:\/\/\S+/gi,/(?:authorization|cookie|password|token|sid)\s*[:=].*/gi` };
    delete env.UTAM_FIXTURE_FILE;
    delete env.UTAM_ORG_ID;
    delete env.UTAM_EVIDENCE;
    if (evidence !== undefined) env.UTAM_EVIDENCE = evidence ? '1' : '0';
    if (ownRunner) env.UTAM_ORG_ID = preflight(cfg, selection);
    const cli = path.join(root, 'node_modules/@wdio/cli/bin/wdio.js');
    phase = 'launcher';
    if (!fs.existsSync(cli)) throw new Error('Execute npm ci.');
    const profiles = require('./browser-profile');
    env.UTAM_CHROME_PROFILE = profiles.create(path.join(root, '.utam-state'), run);
    try { code = await worker(cli, runner, env, quiet); }
    finally { profiles.remove(env.UTAM_CHROME_PROFILE); }
  } catch (error) {
    if (error.exitCode) code = error.exitCode;
    failure = { phase, category: phase === 'launcher' || error.exitCode ? 'infrastructure' : phase === 'setup' ? 'data' : 'selection',
      message: clean(error.message) };
    if (phase === 'setup') {
      if (error.compensated) failure.compensated = true;
      if (error.recoveryRequired && !error.cleanupPending) failure.cleanupFailure = failure.message;
      report.preparationFailure(run, { ...failure, cleanupPending: error.cleanupPending, cleanupSummary: error.cleanupSummary });
    }
    print(failure.message, console.error);
  }
  const result = report.reconcile(run, code, failure);
  try {
    const title = require('./prune').retain(require('./config').config(), { run });
    if (title) logger.emit('state-pruned', { title });
  } catch { /* An unreadable configuration was already reported. */ }
  logger.finish(result);
  return result.exitCode;
}
module.exports = { launch, forward };
