// Short view of the live log, and the loops that keep following it.
const fs = require('node:fs');
const path = require('node:path');
const { clean } = require('./sanitize');
const { validRun } = require('./run-state');
const { formatEvent, cleanupName, reasonOf, defaultDir } = require('./live-log');

const WAITING = 'aguardando execução...';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const logFile = (dir, run) => path.join(dir, run + '.jsonl');

function latestRun(dir, files = fs) {
  try {
    const { run } = JSON.parse(files.readFileSync(path.join(dir, 'latest.json'), 'utf8'));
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
  try {
    const event = JSON.parse(line);
    return typeof event?.type === 'string' ? event : undefined;
  } catch { return undefined; }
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

function alive(pid) {
  // EPERM also means that the process exists.
  try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; }
}
// Without a PID to check, a run this long without any event is told as probably interrupted.
const STALE = 60 * 60000;
const plural = (count, one, many) => count + ' ' + (count === 1 ? one : many);

// What the events say about the run itself, apart from a cleanup --run that came later.
function inspect(events, isAlive = alive, now = Date.now()) {
  const gone = event => Number.isInteger(event?.pid) && event.pid > 0 && !isAlive(event.pid);
  const endAt = events.findLastIndex(event => event.type === 'run-finish');
  const manualAt = events.findIndex((event, index) => event.type === 'cleanup-start' &&
    (event.title === 'cleanup --run' || endAt >= 0 && index > endAt));
  const manual = [], own = [];
  events.forEach((event, index) =>
    (manualAt >= 0 && index >= manualAt && event.type.startsWith('cleanup-') ? manual : own).push(event));
  const start = own.find(event => event.type === 'run-start'), end = events[endAt];
  // Killed by force, the launcher leaves behind a runner that still works and cleans up. Only the
  // PIDs of all the events prove that nobody writes anymore: older kits recorded just the launcher's.
  const known = event => Number.isInteger(event.pid) && event.pid > 0;
  const left = !end && gone(start), latest = own.at(-1);
  const active = !end && [...new Set(own.filter(known).map(event => event.pid))].some(isAlive);
  const orphan = left && active, unknown = left && !active && !own.every(known), dead = left && !active && !unknown;
  const idle = now - Date.parse(latest?.at);
  // Only for display: it proves nothing about the processes, and never allows a cleanup.
  const stale = !end && !active && !dead && idle > STALE;
  const last = manual.at(-1);
  return { own, start, end, orphan, unknown, dead, stale, idle, last: latest,
    cleaning: own.some(event => event.type === 'cleanup-start'),
    // The cleanup --run: running, interrupted, or how it ended.
    manual: last && (last.type === 'cleanup-finish' ? last.cleanupStatus : gone(last) ? 'interrupted' : 'running'), manualLast: last };
}

// The scenarios of one run. A scenario that starts again has no result until it finishes again.
function tally(own) {
  const started = new Map(), done = new Map(), spent = [];
  let current, first, last;
  for (const event of own) {
    const at = Date.parse(event.at);
    if (event.type === 'scenario-start') {
      started.set(event.title, at);
      done.delete(event.title);
      current = event.title;
      first ??= at;
    } else if (event.type === 'scenario-finish' || event.type === 'scenario-result') {
      if (event.type === 'scenario-finish') {
        const time = at - started.get(event.title);
        if (Number.isFinite(time)) { spent.push(time); last = at; }
        if (event.title === current) current = undefined;
      }
      if (!started.has(event.title)) started.set(event.title, at);
      done.delete(event.title);
      done.set(event.title, { outcome: event.outcome, at: event.at });
    }
  }
  const count = outcome => [...done.values()].filter(item => item.outcome === outcome).length;
  const passed = count('passed'), failed = count('failed'), awaiting = count('awaiting-control');
  return { started, done, spent, current, first, last, passed, failed, awaiting, pending: done.size - passed - failed - awaiting };
}

// Time left for the scenarios. The pace includes what goes on between them, as opening the browser.
function remaining({ spent, first, last, done }, total, now) {
  const left = total - done.size;
  if (!(left > 0) || !spent.length) return 0;
  const busy = spent.reduce((sum, time) => sum + time, 0);
  const gap = spent.length > 1 ? Math.max(0, last - first - busy) / (spent.length - 1) : 0;
  const pace = busy / spent.length + gap;
  return Math.max(0, pace - (now - last)) + (left - 1) * pace;
}

// State of the synthetic data, told only by the events.
function mass(run, info, cleaned = false) {
  let state, tone, detail = '';
  for (const event of info.own) {
    const next = { 'fixture-setup-start': 'criando', 'fixture-progress': 'criando', 'fixtures-ready': 'criada',
      'cleanup-start': 'limpando', 'cleanup-progress': 'limpando' }[event.type];
    if (next) { state = next; detail = /-progress$/.test(event.type) && event.title ? ' · ' + event.title : ''; }
    else if (event.type === 'scenario-start' && state === 'criada') state = 'em uso';
    else if (event.type === 'cleanup-finish') { state = event.cleanupStatus === 'completed' ? 'limpa' : 'limpeza falhou'; detail = ''; }
  }
  const { end, dead, manual, manualLast } = info, unsure = info.unknown || info.stale;
  const command = (unsure ? ' · confira se o runner terminou antes de rodar' : ' · recupere com') + ' npm run utam -- cleanup --run ' + run;
  if (manual === 'completed') return { known: true, text: 'massa: limpa (cleanup --run)', tone: 'green', recover: false };
  if (manual === 'running') return { known: true, tone: 'yellow', recover: false,
    text: 'massa: limpando' + (manualLast.type === 'cleanup-progress' ? ' · ' + manualLast.title : '') + ' (cleanup --run)' };
  if (cleaned) return { known: true, text: 'massa: limpa (cleanup pelo monitor)', tone: 'green', recover: false };
  if (manual) return { known: true, tone: 'red', recover: true,
    text: 'massa: cleanup --run ' + (manual === 'interrupted' ? 'interrompido'
      : 'falhou' + (manualLast.title ? ': ' + short(manualLast.title, 160) : '')) + command };
  // A dead launcher cleans nothing anymore: the data it created is left to the operator.
  if (dead && state && state !== 'limpa') return { known: true, tone: 'yellow', recover: true,
    text: 'massa: ' + ({ criando: 'criação interrompida', limpando: 'limpeza interrompida', 'limpeza falhou': state }[state] || 'criada e não limpa') + detail + command };
  if (unsure && state && state !== 'limpa') return { known: true, tone: 'yellow', recover: true,
    text: 'massa: ' + ({ criando: 'criação sem fim registrado', limpando: 'limpeza sem fim registrado', 'limpeza falhou': state }[state] || 'criada, sem registro de limpeza') + detail + command };
  if (end && ['pending', 'failed'].includes(end.cleanupStatus)) return { known: true, recover: true,
    tone: end.cleanupStatus === 'failed' ? 'red' : 'yellow', text: 'massa: cleanup-' + end.cleanupStatus + command };
  const known = Boolean(state);
  if (end) {
    detail = '';
    state = { completed: 'limpa', 'not-required': 'sem massa a limpar', 'not-started': 'nenhuma criada' }[end.cleanupStatus] ||
      (state ? state === 'limpa' ? state : 'situação da limpeza desconhecida' : 'nenhuma registrada');
  }
  if (state === 'limpa') tone = 'green';
  else if (state === 'limpeza falhou') tone = 'red';
  return { known, text: 'massa: ' + (state || 'nenhuma até agora') + detail, tone, recover: false };
}

function summarize(run, events, now = Date.now(), isAlive = alive) {
  const info = inspect(events, isAlive, now), { own, start, end, dead, orphan, unknown, stale, cleaning } = info;
  const counts = tally(own), { started, done, passed, failed, awaiting, pending } = counts;
  const over = Boolean(end || dead || stale), warnings = own.filter(event => event.type === 'warning').map(event => event.title);
  const evidence = own.findLast(event => event.type === 'evidence-ready')?.title;
  // Without a catalog entry the selection counts zero: the total is unknown, not zero.
  const total = Number(start?.total ?? own.findLast(event => event.type === 'selection')?.count) || undefined;
  const current = over || cleaning ? undefined : counts.current;
  let action;
  for (const event of own) {
    if (event.type === 'scenario-start') action = undefined;
    else if (!['warning', 'evidence-ready', 'run-finish'].includes(event.type)) action = event;
  }
  const from = Date.parse(start?.at ?? events[0]?.at);
  const until = end ? Date.parse(end.at) : dead || stale ? Date.parse(info.last.at) : now;
  const cleanup = info.manual === 'running' ? 'em andamento' : info.manual === 'interrupted' ? 'interrompida' : cleanupName(info.manual || end?.cleanupStatus);
  const state = end ? 'encerrada (' + clean(end.status || 'sem status') + ', código ' + Number(end.exitCode ?? 1) +
      ', limpeza ' + cleanup + (info.manual ? ' pelo cleanup --run' : '') + ')'
    : dead ? 'interrompida: processo encerrado sem fechar o log'
    : orphan ? 'rodando sem o launcher, que foi encerrado'
    : stale && (start || !info.manual) ? probably(info)
    : unknown ? 'processo encerrado, runner sem PID: estado desconhecido'
    : !start && info.manual ? 'sem registro da execução, só da limpeza' : 'rodando';
  const lines = [[new Date(now).toLocaleTimeString('pt-BR', { hour12: false }), 'execução ' + run,
    short('suíte ' + (start?.suite || 'não informada') + (start?.filter ? ' · ' + start.filter : ''), 70), state].join(' · ')];
  if (reasonOf(end)) lines.push('motivo: ' + short(reasonOf(end), 300));
  // Before the first scenario the run is creating its synthetic data: say so instead of "0 iniciados".
  const waiting = !over && !cleaning && !started.size && own.some(event => event.type === 'fixture-setup-start')
    && !own.some(event => event.type === 'fixtures-ready');
  const lost = started.size - done.size - (current === undefined ? 0 : 1);
  const eta = over || unknown || cleaning || total === undefined ? 0 : remaining(counts, total, now);
  lines.push(['cenários: ' + (waiting ? 'aguardando a massa' + (total === undefined ? '' : ' · ' + plural(total, 'previsto', 'previstos'))
      : total === undefined ? plural(started.size, 'cenário', 'cenários') + ' nesta execução'
      : started.size > total ? started.size + ' iniciados · ' + plural(total, 'previsto', 'previstos')
      : started.size + ' iniciados de ' + total),
    ...(waiting ? [] : [passed + ' passaram', failed + ' falharam']),
    ...(awaiting ? [awaiting + ' aguardando controle'] : []),
    ...(pending ? [plural(pending, 'pendente', 'pendentes')] : []),
    ...(lost > 0 ? [lost + ' sem resultado'] : []),
    ...((over || cleaning) && total > started.size ? [plural(total - started.size, 'não iniciado', 'não iniciados')] : []),
    ...(Number.isFinite(from) ? [duration(until - from)] : []),
    ...(eta >= 1000 ? ['faltam ~' + duration(eta) + ' de cenários' + (eta >= 60000 ? ' (até ~' + when(now + eta, now) + ')' : '')] : [])].join(' · '));
  if ((dead || stale) && counts.current !== undefined && !cleaning) lines.push('parou em: ' + short(counts.current));
  if (!over) {
    if (current !== undefined) lines.push('atual: ' + short(current));
    if (action) lines.push('última ação: ' + short(formatEvent(action).replace(/^\[UTAM [^\]]*\] /, '')) +
      (Number.isFinite(Date.parse(action.at)) ? ' (há ' + duration(now - Date.parse(action.at)) + ')' : ''));
  }
  if (done.size) lines.push('últimos: ' + [...done].slice(-8)
    .map(([title, { outcome }]) => label(title) + ' ' + (outcome === 'passed' ? '✓' : outcome === 'failed' ? '✗' : '…')).join(', '));
  if (failed) lines.push('falharam: ' + some([...done].filter(([, item]) => item.outcome === 'failed').map(([title]) => label(title)).reverse(), 8));
  const data = mass(run, info);
  if (data.known) lines.push((data.recover ? '⚠ ' : '') + data.text);
  const privileged = warnings.filter(text => /pode ignorar validações/.test(text));
  if (privileged.length) lines.push('⚠ privileged-user: ' + short(privileged[0], 120) +
    (privileged.length > 1 ? ' (+' + (privileged.length - 1) + ')' : ''));
  const others = warnings.length - privileged.length;
  if (others) lines.push('⚠ ' + (privileged.length ? plural(others, 'outro aviso', 'outros avisos') : plural(others, 'aviso', 'avisos')) +
    '; veja npm run utam -- live --run ' + run);
  if (evidence) lines.push('evidências: ' + clean(evidence));
  return lines.join('\n');
}
const probably = info => 'provavelmente interrompida (sem atividade há ' + duration(info.idle) + ')';
const some = (items, limit) => items.slice(0, limit).join(', ') + (items.length > limit ? ' (+' + (items.length - limit) + ')' : '');
// The hour, with the day when it is not today.
function when(value, now = Date.now()) {
  const date = new Date(value);
  return (date.toDateString() === new Date(now).toDateString() ? ''
    : date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ') +
    date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', hour12: false });
}

// Start of the session: local midnight, "HH:MM" of today, or a span back such as "2h" or "30m".
function sinceTime(value, now = Date.now()) {
  if (value === undefined) return new Date(now).setHours(0, 0, 0, 0);
  const clockTime = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (clockTime) {
    const date = new Date(now);
    date.setHours(Number(clockTime[1]), Number(clockTime[2]), 0, 0);
    // An hour still to come is the one of yesterday, for a session that crosses midnight.
    if (date > now) date.setDate(date.getDate() - 1);
    return date.getTime();
  }
  const span = /^(\d{1,4})([mh])$/.exec(value);
  if (span) return now - Number(span[1]) * (span[2] === 'h' ? 3600000 : 60000);
  throw new Error('Informe --since como HH:MM, 2h ou 30m.');
}

// Totals across the runs active in the session. Each run is { run, events }.
function session(runs, since, now = Date.now(), isAlive = alive) {
  const rows = [], spent = [], outcomes = new Map(), unstable = new Set();
  let passed = 0, failed = 0, awaiting = 0, pending = 0, lastFailure;
  // A log without run-start only holds the cleanup of a run whose log was pruned.
  // Old logs leave before anything else is read from them: the monitor does this at every redraw.
  const ordered = runs.filter(({ events }) => Date.parse(events.at(-1)?.at) >= since).map(({ run, events }) => ({ run, info: inspect(events, isAlive, now) }))
    .filter(({ info }) => info.start && Date.parse(info.last.at) >= since)
    .sort((a, b) => Date.parse(a.info.start.at) - Date.parse(b.info.start.at));
  for (const { run, info } of ordered) {
    const { start, end, dead, stale } = info, counts = tally(info.own);
    spent.push(...counts.spent);
    for (const [title, { outcome, at }] of counts.done) {
      // A run that crossed the start of the session only adds what came after it.
      if (Date.parse(at) < since) continue;
      const id = label(title);
      if (outcome === 'passed') {
        passed++;
        if (outcomes.get(id) === 'failed') unstable.add(id);
      } else if (outcome === 'failed') {
        failed++;
        if (!lastFailure || Date.parse(at) >= Date.parse(lastFailure.at)) lastFailure = { id, at };
      } else if (outcome === 'awaiting-control') { awaiting++; continue; }
      else { pending++; continue; }
      outcomes.set(id, outcome);
    }
    const ids = [...new Set([...counts.started.keys()].map(label))];
    const failures = [...new Set([...counts.done].filter(([, item]) => item.outcome === 'failed').map(([title]) => label(title)))];
    const bad = counts.failed > 0 || Boolean(end && Number(end.exitCode ?? 1) !== 0);
    const until = end ? Date.parse(end.at) : dead || stale ? Date.parse(info.last.at) : now;
    rows.push({ run, at: start.at, ids, failures, failed: bad, passed: counts.passed, failedCount: counts.failed,
      result: dead || [129, 130, 143].includes(end?.exitCode) ? 'interrompida'
        : stale ? probably(info)
        : info.unknown ? 'estado desconhecido'
        : !end ? 'rodando' + (bad ? ' com falhas' : '')
        : counts.failed ? 'falhou' : bad ? clean(end.status || 'falhou') : 'passou',
      duration: until - Date.parse(start.at),
      cleanup: info.manual === 'running' ? 'em andamento' : info.manual === 'interrupted' ? 'interrompida'
        : info.manual || end ? cleanupName(info.manual || end.cleanupStatus) : dead || stale ? 'sem registro' : undefined });
  }
  for (const row of rows) row.unstable = row.ids.some(id => unstable.has(id));
  return { since, now, runs: rows.length, passed, failed, awaiting, pending, lastFailure, rows: rows.reverse(),
    average: spent.length ? spent.reduce((sum, time) => sum + time, 0) / spent.length : undefined };
}
function sessionLine(total) {
  const judged = total.passed + total.failed;
  return ['histórico desde ' + when(total.since, total.now), total.runs + (total.runs === 1 ? ' execução' : ' execuções'),
    // Rounded down: 100% only without any failure.
    total.passed + '✓ ' + total.failed + '✗' + (judged ? ' (' + Math.floor(total.passed * 100 / judged) + '%)' : ''),
    ...(total.awaiting ? [total.awaiting + ' aguardando controle'] : []),
    ...(total.pending ? [plural(total.pending, 'pendente', 'pendentes')] : []),
    ...(total.average === undefined ? [] : ['~' + duration(total.average) + '/cenário']),
    ...(total.lastFailure ? ['última falha: ' + total.lastFailure.id + ' ' + when(total.lastFailure.at, total.now)] : [])].join(' · ');
}
// The result comes before the scenarios: a regression has hundreds of them.
const historyLine = (row, now) => (row.failed ? '✗ ' : row.result === 'passou' ? '✓ ' : '… ') + [when(row.at, now), row.result, duration(row.duration),
  row.passed + '✓ ' + row.failedCount + '✗', ...(row.cleanup ? ['limpeza ' + row.cleanup] : []), ...(row.unstable ? ['instável'] : []),
  row.failures.length ? 'falhas: ' + some(row.failures, 3) : some(row.ids, 3) || 'sem cenários'].join(' · ');

// One view of the requested run, or of the most recent one.
function render({ dir = defaultDir, run, now = Date.now(), isAlive = alive } = {}) {
  if (run !== undefined && !validRun(run)) throw new Error('Identificador de log inválido.');
  const id = run || latestRun(dir);
  const load = () => id ? readLines(logFile(dir, id)).map(parse).filter(Boolean) : [];
  let events = load();
  // The launcher may have closed the log just before it left.
  const { dead, unknown } = inspect(events, isAlive, now);
  if (dead || unknown) events = load();
  if (events.length) return summarize(id, events, now, isAlive);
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

module.exports = { render, summarize, inspect, tally, mass, parse, latestRun, alive, watch, follow, sinceTime, session, sessionLine, historyLine, label, duration, WAITING };
