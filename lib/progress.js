// Short view of the live log, and the loops that keep following it.
const fs = require('node:fs');
const path = require('node:path');
const { clean } = require('./sanitize');
const { validRun } = require('./run-state');
const { formatEvent, defaultDir } = require('./live-log');

const WAITING = 'aguardando execução...';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const logFile = (dir, run) => path.join(dir, run + '.jsonl');

function latestRun(dir) {
  try {
    const { run } = JSON.parse(fs.readFileSync(path.join(dir, 'latest.json'), 'utf8'));
    return validRun(run) ? run : undefined;
  } catch { return undefined; }
}
// Only complete lines: the last one may still be in the middle of a write.
function readLines(file) {
  let content;
  try { content = fs.readFileSync(file, 'utf8'); } catch { return []; }
  return content.slice(0, content.lastIndexOf('\n') + 1).split('\n').filter(Boolean);
}
function parse(line) {
  try { return JSON.parse(line) || undefined; } catch { return undefined; }
}
function duration(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
  if (hours) return hours + 'h' + String(minutes % 60).padStart(2, '0') + 'm';
  return minutes ? minutes + 'm' + String(seconds % 60).padStart(2, '0') + 's' : seconds + 's';
}
const short = (value, size = 100) => {
  const text = clean(value);
  return text.length > size ? text.slice(0, size - 1) + '…' : text;
};
// The catalog ID, with the app when there is one. A title without them is shown cut.
function label(title) {
  const match = String(title || '').match(/\[([A-Za-z][A-Za-z0-9_-]*)\](?:\[([^\]]+)\])?/);
  return match ? clean(match[1] + (match[2] ? '@' + match[2] : '')) : short(title || 'sem título', 30);
}

function summarize(run, events, now = Date.now()) {
  const first = events.find(event => event.type === 'run-start');
  const end = events.findLast(event => event.type === 'run-finish');
  const total = first?.total ?? events.findLast(event => event.type === 'selection')?.count;
  const scenarios = new Map(), done = new Map(), spent = [], warnings = [];
  let current, action, evidence;
  for (const event of events) {
    if (event.type === 'scenario-start') {
      scenarios.set(event.title, Date.parse(event.at));
      current = event.title;
      action = undefined;
    } else if (event.type === 'scenario-finish' || event.type === 'scenario-result') {
      if (event.type === 'scenario-finish') {
        const time = Date.parse(event.at) - scenarios.get(event.title);
        if (Number.isFinite(time)) spent.push(time);
        if (event.title === current) current = undefined;
      }
      done.delete(event.title);
      done.set(event.title, event.outcome);
    } else if (['navigation-start', 'screen-ready', 'screen-step', 'fields-checked', 'fixture-setup-start', 'fixtures-ready', 'cleanup-start'].includes(event.type)) action = event;
    else if (event.type === 'warning') warnings.push(event.title);
    else if (event.type === 'evidence-ready') evidence = event.title;
  }
  const count = outcome => [...done.values()].filter(value => value === outcome).length;
  const passed = count('passed'), failed = count('failed'), pending = done.size - passed - failed;
  const started = Date.parse(first?.at ?? events[0]?.at);
  const finished = end ? Date.parse(end.at) : now;
  const left = total - done.size;
  const average = spent.reduce((sum, time) => sum + time, 0) / spent.length;
  const lines = [[new Date(now).toLocaleTimeString('pt-BR', { hour12: false }), 'execução ' + run,
    short('suíte ' + (first?.suite || 'não informada') + (first?.filter ? ' · ' + first.filter : ''), 70),
    end ? 'encerrada (' + clean(end.status || 'sem status') + ', código ' + Number(end.exitCode ?? 1) +
      ', limpeza ' + clean(end.cleanupStatus || 'desconhecida') + ')' : 'rodando'].join(' · ')];
  lines.push('cenários: ' + scenarios.size + ' iniciados' + (total == null ? '' : ' de ' + Number(total)) +
    ' · ' + passed + ' passaram · ' + failed + ' falharam' + (pending ? ' · ' + pending + ' pendentes' : '') +
    (Number.isFinite(started) ? ' · ' + duration(finished - started) : '') +
    (!end && left > 0 && spent.length ? ' · faltam ~' + duration(left * average) : ''));
  if (!end) {
    if (current !== undefined) lines.push('atual: ' + short(current));
    if (action) lines.push('última ação: ' + short(formatEvent(action).replace(/^\[UTAM [^\]]*\] /, '')) +
      (Number.isFinite(Date.parse(action.at)) ? ' (há ' + duration(now - Date.parse(action.at)) + ')' : ''));
  }
  if (done.size) lines.push('últimos: ' + [...done].slice(-8)
    .map(([title, outcome]) => label(title) + ' ' + (outcome === 'passed' ? '✓' : outcome === 'failed' ? '✗' : '…')).join(', '));
  if (end?.cleanupStatus === 'pending') lines.push('⚠ cleanup-pending · recupere com npm run utam -- cleanup --run ' + run);
  else if (end?.cleanupStatus === 'failed') lines.push('⚠ cleanup-failed · consulte npm run utam -- report --run ' + run + ' --failures');
  const privileged = warnings.filter(text => /pode ignorar validações/.test(text));
  if (privileged.length) lines.push('⚠ privileged-user: ' + short(privileged[0], 120) +
    (privileged.length > 1 ? ' (+' + (privileged.length - 1) + ')' : ''));
  const others = warnings.length - privileged.length;
  if (others) lines.push('⚠ ' + others + ' outro(s) aviso(s); veja npm run utam -- live --run ' + run);
  if (evidence) lines.push('evidências: ' + clean(evidence));
  return lines.join('\n');
}

// One view of the requested run, or of the most recent one.
function render({ dir = defaultDir, run, now = Date.now() } = {}) {
  if (run !== undefined && !validRun(run)) throw new Error('Identificador de log inválido.');
  const id = run || latestRun(dir);
  const events = id ? readLines(logFile(dir, id)).map(parse).filter(Boolean) : [];
  if (events.length) return summarize(id, events, now);
  if (run) throw new Error('Log UTAM não encontrado para a execução solicitada.');
  return WAITING;
}

async function watch({ dir, run, seconds = 30, now = Date.now, write, wait = sleep, keepGoing = () => true }) {
  while (keepGoing()) {
    write(render({ dir, run, now: now() }));
    await wait(seconds * 1000);
  }
}

// Follows the latest run and then each new one, until interrupted.
async function follow({ dir = defaultDir, write, writeError = write, wait = sleep, interval = 500, keepGoing = () => true }) {
  let run, printed = 0, finished = false, waiting = false;
  function drain() {
    if (!run) return;
    const lines = readLines(logFile(dir, run));
    for (const line of lines.slice(printed)) {
      const event = parse(line);
      if (!event) { writeError('Evento inválido no log UTAM.'); continue; }
      write(formatEvent(event));
      if (event.type === 'run-finish') finished = true;
    }
    printed = Math.max(printed, lines.length);
  }
  while (keepGoing()) {
    drain();
    const next = latestRun(dir);
    if (next && next !== run && fs.existsSync(logFile(dir, next))) {
      drain();
      run = next; printed = 0; finished = false; waiting = false;
      drain();
    }
    if ((!run || finished) && !waiting) { write(WAITING); waiting = true; }
    await wait(interval);
  }
}

module.exports = { render, summarize, watch, follow, WAITING };
