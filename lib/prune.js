// Removes old run artifacts from .utam-state. It never touches runs/ or latest.json.
const fs = require('node:fs');
const path = require('node:path');
const { root } = require('./config');
const { interactive, prompter } = require('./prompts');
const { clean } = require('./sanitize');

const defaultState = path.join(root, '.utam-state');
const RUN = /^(?:utam-)?([a-f0-9]{24})$/;
const KINDS = ['evidence', 'logs', 'reports'];
const FOLDERS = { evidence: 'evidence', logs: 'live', reports: 'reports' };
// Which entry of each folder belongs to a run. Evidence is a directory, the rest are files.
const ENTRY = {
  evidence: RUN,
  logs: /^(?:utam-)?([a-f0-9]{24})\.(?:jsonl|log)$/,
  reports: /^(?:utam-)?([a-f0-9]{24})(?:\.[A-Za-z0-9]+)+$/
};
const UNITS = { m: 60000, h: 3600000, d: 86400000 };
const DEFAULT_KEEP = 20;
const LOW_DISK = 1024 ** 3;
const LARGE_STATE = 500 * 1024 ** 2;

function duration(value) {
  const match = /^(\d+)([mhd])$/.exec(String(value));
  if (!match) throw new Error('Duração inválida: use por exemplo 30m, 12h ou 7d.');
  return Number(match[1]) * UNITS[match[2]];
}
function keepCount(value) {
  if (!/^\d+$/.test(String(value))) throw new Error('Informe --keep com um número inteiro a partir de 0.');
  return Number(value);
}
const lstat = file => { try { return fs.lstatSync(file); } catch { return undefined; } };
const list = dir => { try { return fs.readdirSync(dir); } catch { return []; } };
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; } };

// Links are counted as links, never followed.
function sizeOf(file) {
  const stat = lstat(file);
  if (!stat) return 0;
  if (!stat.isDirectory()) return stat.size;
  return list(file).reduce((sum, name) => sum + sizeOf(path.join(file, name)), 0);
}

// A folder that is a link to somewhere outside the state directory is left alone.
function folder(state, name) {
  try {
    const real = fs.realpathSync(path.join(state, name));
    return real.startsWith(state + path.sep) && path.basename(real) !== 'runs' ? real : undefined;
  } catch { return undefined; }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}
// latest.json, the current process and any run whose launcher is still there.
function activeRuns(state, extra) {
  const active = new Set([process.env.UTAM_EXECUTION_ID, ...extra].filter(Boolean));
  for (const name of ['live', 'reports']) {
    const latest = readJson(path.join(state, name, 'latest.json'));
    if (latest?.run) active.add(latest.run);
  }
  const live = path.join(state, 'live');
  for (const file of list(live)) {
    const run = /^([a-f0-9]{24})\.json$/.exec(file)?.[1];
    if (!run || readJson(path.join(live, file))?.status !== 'running') continue;
    let pid;
    try {
      const first = fs.readFileSync(path.join(live, run + '.jsonl'), 'utf8').split('\n')[0];
      pid = JSON.parse(first).pid;
    } catch { /* Unknown launcher: kept. */ }
    if (!pid || alive(pid)) active.add(run);
  }
  return active;
}

function failed(state, run) {
  const report = readJson(path.join(state, 'reports', run + '.json'));
  if (report) return report.exitCode !== 0;
  return ['failed', 'blocked', 'infrastructure-error', 'cleanup-failed', 'cleanup-pending', 'incomplete']
    .includes(readJson(path.join(state, 'live', run + '.json'))?.status);
}

// The scenarios a run covered: from its evidence, or else from its live log.
function scenariosOf(state, run) {
  const ids = new Set(), dir = folder(state, FOLDERS.evidence);
  for (const name of dir ? list(path.join(dir, run)) : []) {
    if (!name.endsWith('.jsonl')) continue;
    try {
      const first = JSON.parse(fs.readFileSync(path.join(dir, run, name), 'utf8').split('\n')[0]);
      if (first.type === 'scenario' && typeof first.id === 'string') ids.add(first.id);
    } catch { /* an unreadable file covers nothing */ }
  }
  if (ids.size) return ids;
  try {
    for (const line of fs.readFileSync(path.join(state, 'live', run + '.jsonl'), 'utf8').split('\n')) {
      if (!line.includes('"scenario-start"')) continue;
      const id = String(JSON.parse(line).title || '').split(' ')[0];
      if (id) ids.add(id);
    }
  } catch { /* no live log */ }
  return ids;
}

// What would be removed. Nothing is changed here.
function plan({ stateDir = defaultState, targets = ['evidence'], keep = DEFAULT_KEEP, olderThan,
  now = Date.now(), protect = [], perScenario = true } = {}) {
  const empty = { runs: [], bytes: 0 };
  let state;
  try { state = fs.realpathSync(stateDir); } catch { return empty; }
  const runs = new Map();
  for (const kind of KINDS) {
    const dir = folder(state, FOLDERS[kind]);
    if (!dir) continue;
    for (const name of list(dir)) {
      const run = ENTRY[kind].exec(name)?.[1];
      if (!run) continue;
      const file = path.join(dir, name), stat = lstat(file);
      if (!stat || (kind === 'evidence' ? !stat.isDirectory() : !stat.isFile())) continue;
      const item = runs.get(run) || { run, at: 0, items: [] };
      // The age of a run comes from all it left, selected or not.
      item.at = Math.max(item.at, stat.mtimeMs);
      if (targets.includes(kind)) item.items.push(file);
      runs.set(run, item);
    }
  }
  const candidates = [...runs.values()].filter(item => item.items.length)
    .sort((a, b) => b.at - a.at || a.run.localeCompare(b.run));
  const active = activeRuns(state, protect);
  const manifests = new Set(list(path.join(state, 'runs')).map(name => /^utam-([a-f0-9]{24})\.json$/.exec(name)?.[1]));
  const lastFailure = candidates.find(item => !active.has(item.run) && failed(state, item.run))?.run;
  // A run that has the newest evidence of any scenario stays, so every scenario keeps one.
  const latest = new Set();
  if (perScenario) {
    const seen = new Set();
    for (const item of candidates) {
      const fresh = [...scenariosOf(state, item.run)].filter(id => !seen.has(id));
      fresh.forEach(id => seen.add(id));
      if (fresh.length) latest.add(item.run);
    }
  }
  const removed = candidates.filter((item, index) => index >= keep && !latest.has(item.run) &&
    !(olderThan !== undefined && now - item.at < olderThan) &&
    !active.has(item.run) && !manifests.has(item.run) && item.run !== lastFailure);
  for (const item of removed) item.bytes = item.items.reduce((sum, file) => sum + sizeOf(file), 0);
  return { state, runs: removed, bytes: removed.reduce((sum, item) => sum + item.bytes, 0) };
}

function remove(planned) {
  let runs = 0, bytes = 0;
  const errors = [];
  for (const item of planned.runs) {
    // A manifest may have appeared while the question was on the screen.
    if (lstat(path.join(planned.state, 'runs', 'utam-' + item.run + '.json'))) continue;
    let complete = true;
    for (const file of item.items) {
      try {
        // The parent is resolved again: a folder swapped for a link must not lead outside.
        const parent = fs.realpathSync(path.dirname(file));
        if (!parent.startsWith(planned.state + path.sep) || lstat(file)?.isSymbolicLink()) continue;
        const size = sizeOf(file);
        fs.rmSync(file, { recursive: true, force: true });
        bytes += size;
      } catch (error) { complete = false; errors.push(clean(error.message)); }
    }
    if (complete) runs++;
  }
  return { runs, bytes, errors };
}

const megabytes = bytes => (bytes / 1024 ** 2).toFixed(1).replace('.', ',') + ' MB';
const when = at => new Date(at).toLocaleString('pt-BR');

function describe(planned) {
  if (!planned.runs.length) return 'Nada a remover.';
  const newest = planned.runs[0], oldest = planned.runs.at(-1);
  return ['Execuções a remover: ' + planned.runs.length, 'Espaço liberado: ' + megabytes(planned.bytes),
    'Mais antiga: ' + oldest.run + ' (' + when(oldest.at) + ')',
    'Mais nova: ' + newest.run + ' (' + when(newest.at) + ')'].join('\n');
}

async function command(args, deps = {}) {
  const { input = process.stdin, output = process.stdout, env = process.env, stateDir, now } = deps;
  const say = text => output.write(text + '\n');
  const known = ['--keep', '--older-than', '--evidence', '--logs', '--reports', '--dry-run', '--yes', '--no-input',
    '--no-keep-per-scenario'];
  let keep = DEFAULT_KEEP, olderThan;
  const targets = [];
  // Anything unknown stops the command, so that a typo never widens what is removed.
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!known.includes(arg)) throw new Error('Opção desconhecida no prune: ' + arg);
    if (arg === '--keep') keep = keepCount(args[++i]);
    else if (arg === '--older-than') olderThan = duration(args[++i]);
    else if (KINDS.includes(arg.slice(2))) targets.push(arg.slice(2));
  }
  const planned = plan({ stateDir, targets: targets.length ? targets : ['evidence'], keep, olderThan, now,
    perScenario: !args.includes('--no-keep-per-scenario') });
  say(describe(planned));
  if (!planned.runs.length || args.includes('--dry-run')) return 0;
  if (!args.includes('--yes')) {
    if (!interactive({ input, output, env, args })) {
      say('Aviso: sem terminal para confirmar, nada foi removido. Use --yes para remover.');
      return 0;
    }
    const io = prompter({ input, output });
    try {
      if (!await io.confirm('Remover?', false)) { say('Nada foi removido.'); return 0; }
    } catch (error) {
      if (!error.cancelled) throw error;
      say('Nada foi removido.');
      return error.exitCode;
    } finally { io.close(); }
  }
  const result = remove(planned);
  say('Removidas: ' + result.runs + ' execuções, ' + megabytes(result.bytes) + '.');
  for (const message of result.errors) say('Falha ao remover: ' + message);
  return result.errors.length ? 1 : 0;
}

// The optional retention of the project, applied after a run. Returns the line for the log, if any.
function retain(cfg, { stateDir, run, now } = {}) {
  const settings = cfg?.stateRetention;
  if (!settings || typeof settings !== 'object') return undefined;
  let keep, olderThan;
  try {
    keep = settings.keep === undefined ? DEFAULT_KEEP : keepCount(settings.keep);
    olderThan = settings.olderThan === undefined ? undefined : duration(settings.olderThan);
  } catch { return 'stateRetention inválido: nada foi removido'; }
  const result = remove(plan({ stateDir, keep, olderThan, now, protect: run ? [run] : [],
    perScenario: settings.keepPerScenario !== false }));
  return result.runs ? 'estado antigo removido: ' + result.runs + ' execuções, ' + megabytes(result.bytes) : undefined;
}

function warnings({ stateDir = defaultState, statfs = fs.statfsSync } = {}) {
  const found = [], hint = ' Veja npm run utam -- prune.';
  try {
    const disk = statfs?.(fs.existsSync(stateDir) ? stateDir : path.dirname(stateDir));
    const free = disk && disk.bavail * disk.bsize;
    if (free < LOW_DISK) found.push('pouco espaço livre no disco (' + megabytes(free) + ').' + hint);
  } catch { /* Not available here. */ }
  const size = sizeOf(stateDir);
  if (size > LARGE_STATE) found.push('.utam-state ocupa ' + megabytes(size) + '.' + hint);
  return found;
}

module.exports = { plan, remove, command, retain, warnings, duration, describe };
