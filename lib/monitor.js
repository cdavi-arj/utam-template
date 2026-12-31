// Full screen view of the runs, over the same event log as live and progress. Plain ANSI, no dependencies.
const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const { root } = require('./config');
const { clean } = require('./sanitize');
const { validRun } = require('./run-state');
const { formatEvent, defaultDir } = require('./live-log');
const progress = require('./progress');
const { describe } = require('./evidence');

const ENTER = '\x1b[?1049h\x1b[?25l\x1b[?7l';
const LEAVE = '\x1b[?7h\x1b[?25h\x1b[?1049l';
const COLORS = { green: '32', red: '31', yellow: '33', band: '1;97;41', stall: '30;43', dim: '2' };
const SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
const PLAIN_TAIL = 10;

// Nothing read from disk or from a child process may carry terminal control codes.
const printable = text => String(text).replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ');
const columnsOf = char => /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60\u{1f300}-\u{1faff}]/u.test(char) ? 2 : 1;
function cut(text, width) {
  let used = 0, out = '';
  for (const char of text) {
    used += columnsOf(char);
    if (used > width) return out.slice(0, -1) + '…';
    out += char;
  }
  return out;
}
// Header lines break between their fields, so that a narrow terminal keeps the state visible.
function wrap(text, width) {
  const lines = [];
  for (const part of text.split(' · ')) {
    const last = lines.at(-1);
    if (last !== undefined && last.length + part.length + 3 <= width) lines[lines.length - 1] = last + ' · ' + part;
    else lines.push(part);
  }
  return lines;
}

function read(file, files = fs) {
  let content;
  try { content = files.readFileSync(file, 'utf8'); } catch { return []; }
  // The last line may still be in the middle of a write.
  return content.slice(0, content.lastIndexOf('\n') + 1).split('\n').flatMap(line => {
    try {
      const event = JSON.parse(line);
      return event && typeof event === 'object' ? [event] : [];
    } catch { return []; }
  });
}
function latestRun(dir, files) {
  try {
    const { run } = JSON.parse(files.readFileSync(path.join(dir, 'latest.json'), 'utf8'));
    return validRun(run) ? run : undefined;
  } catch { return undefined; }
}

const idOf = title => String(title || '').match(/\[([A-Za-z][A-Za-z0-9_-]*)\](?:\[([^\]]+)\])?/);
function belongs(event, title) {
  if (event.title === title) return true;
  const match = idOf(title);
  return Boolean(match && event.scenario === match[1] && (!match[2] || !event.app || event.app === match[2]));
}
function failuresOf(events) {
  const failures = new Map();
  events.forEach((event, index) => {
    if (!['scenario-finish', 'scenario-result'].includes(event.type)) return;
    if (event.outcome !== 'failed') { failures.delete(event.title); return; }
    const step = events.slice(0, index).findLast(item => item.type === 'screen-step' && belongs(item, event.title));
    failures.set(event.title, { title: event.title, step: step?.action, key: event.title + '|' + event.type });
  });
  return [...failures.values()];
}

function alive(pid) {
  // EPERM also means that the process exists.
  try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; }
}
function defaultCasesDir() {
  try { return path.join(require('./config').config().baseDir, 'cases'); } catch { return path.join(root, 'cases'); }
}
// The sentence of the evidence report, from the "action target" of a screen-step event.
function stepLabel(text) {
  const [action, target = ''] = String(text || '').split(' ');
  if (action === 'dialog') return 'Preparou o diálogo';
  const [object, field] = target.split('.');
  return describe({ action, element: target, object, field }).trim();
}
// The scenario in progress: what it is, the step it is on and for how long.
function current(events, now, caseOf) {
  const index = events.findLastIndex(event => event.type === 'scenario-start');
  if (index < 0) return [];
  const { title, at } = events[index], after = events.slice(index + 1);
  if (after.some(event => event.type === 'scenario-finish' && event.title === title)) return [];
  const match = idOf(title);
  const mine = after.filter(event => ['navigation-start', 'screen-ready', 'screen-step'].includes(event.type) &&
    (!match || belongs(event, title)));
  const steps = mine.filter(event => event.type === 'screen-step');
  const id = match?.[1] || mine.find(event => event.scenario)?.scenario;
  const found = id && /^[A-Za-z][A-Za-z0-9_-]*$/.test(id) ? caseOf(id) : undefined;
  const kind = found?.kind || (match && String(title).replace(/.*\]\s*/, ''));
  const app = mine.find(event => event.app)?.app || match?.[2];
  const total = Array.isArray(found?.steps) && found.steps.length >= steps.length ? '/' + found.steps.length : '';
  const step = steps.at(-1);
  return [['cenário: ' + (id || progress.label(title)), kind, app && 'app ' + app].filter(Boolean).join(' · '),
    ['passo ' + steps.length + total + (step ? ': ' + stepLabel(step.action) : mine.length ? ': abrindo a tela' : ''),
      'no cenário ' + progress.duration(now - Date.parse(at)),
      ...(mine.length ? ['no passo ' + progress.duration(now - Date.parse((step || mine[0]).at))] : [])].join(' · ')];
}

// State of the synthetic data, told only by the events.
function mass(run, events, cleaned, dead) {
  let state, tone;
  for (const event of events) {
    if (event.type === 'fixture-setup-start') state = 'criando';
    else if (event.type === 'fixture-progress') state = 'criando · ' + event.title;
    else if (event.type === 'fixtures-ready') state = 'criada';
    else if (event.type === 'scenario-start' && state === 'criada') state = 'em uso';
    else if (event.type === 'cleanup-start') state = 'limpando';
    else if (event.type === 'cleanup-progress') state = 'limpando · ' + event.title;
    else if (event.type === 'cleanup-finish') state = event.cleanupStatus === 'completed' ? 'limpa' : 'limpeza falhou';
  }
  // A cleanup after the end of the run (cleanup --run) is newer than what the run reported.
  const endAt = events.findLastIndex(event => event.type === 'run-finish');
  const lastCleanup = events.findLastIndex(event => event.type.startsWith('cleanup-'));
  const manual = lastCleanup > endAt && (endAt >= 0 || dead) && events[lastCleanup];
  if (manual?.type === 'cleanup-finish' && manual.cleanupStatus === 'completed') return { text: 'massa: limpa (cleanup --run)', tone: 'green', recover: false };
  if (manual && manual.type !== 'cleanup-finish') return { text: 'massa: ' + state + ' (cleanup --run)', tone: 'yellow', recover: false };
  const end = events.findLast(event => event.type === 'run-finish');
  const recover = end && ['pending', 'failed'].includes(end.cleanupStatus);
  if (cleaned) return { text: 'massa: limpa (cleanup pelo monitor)', tone: 'green', recover: false };
  const command = 'recupere com npm run utam -- cleanup --run ' + run;
  // A dead launcher cleans nothing anymore: the data it created is left to the operator.
  if (dead && state && state !== 'limpa' && !cleaned)
    return { text: 'massa: ' + state + ' · ' + command, tone: 'yellow', recover: true };
  if (recover) return { text: 'massa: cleanup-' + end.cleanupStatus + ' · ' + command,
    tone: end.cleanupStatus === 'failed' ? 'red' : 'yellow', recover };
  if (end?.cleanupStatus === 'completed') state = 'limpa';
  else if (end?.cleanupStatus === 'not-required') state = 'sem massa a limpar';
  if (state === 'limpa') tone = 'green';
  else if (state === 'limpeza falhou') tone = 'red';
  return { text: 'massa: ' + (state || 'nenhuma até agora'), tone, recover: false };
}

function logLine(event) {
  const finished = ['scenario-finish', 'scenario-result', 'cleanup-finish'].includes(event.type);
  const result = event.type === 'cleanup-finish' ? event.cleanupStatus : event.outcome;
  let mark = '', tone;
  if (finished && ['passed', 'completed'].includes(result)) { mark = '✓ '; tone = 'green'; }
  else if (finished && result === 'failed' || event.type === 'run-finish' && Number(event.exitCode) !== 0) { mark = '✗ '; tone = 'red'; }
  else if (event.type === 'warning' || event.type === 'load-check-timeout') { mark = '⚠ '; tone = 'yellow'; }
  else if (event.type === 'run-finish') { mark = '✓ '; tone = 'green'; }
  return { text: printable(mark + formatEvent(event)), tone };
}

function openCommand(platform) {
  // explorer.exe opens the file without going through cmd and its quoting rules.
  return platform === 'darwin' ? 'open' : platform === 'win32' ? 'explorer.exe' : 'xdg-open';
}

function monitor({ dir = defaultDir, reportsDir = path.join(root, '.utam-state', 'reports'),
  evidenceDir = path.join(root, '.utam-state', 'evidence'), run: fixed, interval = 1000,
  input = process.stdin, output = process.stdout, env = process.env, platform = process.platform,
  spawn = childProcess.spawn, bin = path.join(root, 'bin', 'utam-kit.js'), signals = process, now = Date.now,
  since, stall = 120, fs: files = fs, isAlive = alive, casesDir = defaultCasesDir() } = {}) {
  if (fixed !== undefined && !validRun(fixed)) throw new Error('Identificador de log inválido.');
  progress.sinceTime(since);
  if (fixed && !files.existsSync(path.join(dir, fixed + '.jsonl'))) throw new Error('Log UTAM não encontrado para a execução solicitada.');
  const screen = Boolean(output.isTTY) && env.TERM !== 'dumb';
  const keys = screen && Boolean(input.isTTY);
  const color = screen && !env.NO_COLOR;
  let run = fixed, events = [], filter, notice = '', confirming, cleaning, stopped = false, timer, exitCode = 0, settle, fail;
  let history = false, dead = false, runs = [];
  const logs = new Map(), cases = new Map();
  const dismissed = new Set(), cleaned = new Set(), listeners = [];
  const done = new Promise((resolve, reject) => { settle = resolve; fail = reject; });
  const paint = (text, tone) => color && tone ? '\x1b[' + COLORS[tone] + 'm' + text + '\x1b[0m' : text;

  function load() {
    if (!fixed) {
      const next = latestRun(dir, files);
      if (next && next !== run && files.existsSync(path.join(dir, next + '.jsonl'))) {
        run = next;
        filter = undefined;
        notice = confirming ? 'nova execução: confirmação cancelada' : '';
        confirming = undefined;
        dismissed.clear();
      }
    }
    events = run ? read(path.join(dir, run + '.jsonl'), files) : [];
    dead = gone(events);
    // The launcher may have closed the log just before it left.
    if (dead) {
      events = read(path.join(dir, run + '.jsonl'), files);
      dead = gone(events);
    }
    runs = loadRuns();
  }
  function gone(list) {
    const pid = list.find(event => event.type === 'run-start')?.pid;
    return Number.isInteger(pid) && pid > 0 && !list.some(event => event.type === 'run-finish') && !isAlive(pid);
  }
  // Older logs are read again only when they change.
  function loadRuns() {
    let names;
    try { names = files.readdirSync(dir); } catch { return []; }
    return names.flatMap(name => {
      const id = name.replace(/\.jsonl$/, '');
      if (id === name || !validRun(id)) return [];
      const file = path.join(dir, name);
      let stamp;
      try { const stat = files.statSync(file); stamp = stat.size + ':' + stat.mtimeMs; } catch { return []; }
      let entry = logs.get(id);
      if (entry?.stamp !== stamp) logs.set(id, entry = { stamp, events: read(file, files) });
      return [{ run: id, events: entry.events, dead: gone(entry.events) }];
    });
  }
  function caseOf(id) {
    if (!cases.has(id)) {
      try { cases.set(id, JSON.parse(files.readFileSync(path.join(casesDir, id + '.json'), 'utf8'))); } catch { return undefined; }
    }
    return cases.get(id);
  }
  const ended = () => events.some(event => event.type === 'run-finish');
  function messageOf(title) {
    const row = read(path.join(reportsDir, run + '.jsonl'), files).findLast(item => item.title === title);
    return row?.error ? clean(row.error) : 'mensagem ainda não disponível no relatório';
  }

  function frame(width, height) {
    const line = (text, tone) => paint(cut(printable(text), width), tone);
    const band = (text, tone = 'band') => paint(cut(printable(text), width).padEnd(width), tone);
    const time = now(), total = progress.session(runs, progress.sinceTime(since, time), time);
    const top = wrap(progress.sessionLine(total), width).map(part => line(part));
    if (!events.length) top.push(line(progress.WAITING));
    else {
      const detail = ended() ? [] : current(events, time, caseOf);
      const hidden = detail.length ? /^(⚠ cleanup-|atual: |última ação: )/ : /^⚠ cleanup-/;
      const summary = progress.summarize(run, events, time).split('\n').filter(item => !hidden.test(item));
      for (const text of [...summary, ...detail]) {
        const tone = text.startsWith('⚠') ? 'yellow' : undefined;
        top.push(...wrap(printable(text), width).map(part => line(part, tone)));
      }
      const idle = time - Date.parse(events.at(-1).at);
      if (dead) top.push(band('⚠ processo encerrado sem fechar o log', 'stall'));
      else if (!ended() && idle > stall * 1000)
        top.push(...wrap('sem atividade há ' + (idle < 60000 ? progress.duration(idle) : Math.floor(idle / 60000) + ' min') +
          ' — possível travamento', width).map(part => band('⚠ ' + part, 'stall')));
      const failures = ended() ? [] : failuresOf(events).filter(item => !dismissed.has(item.key));
      if (failures.length) {
        const failure = failures.at(-1);
        top.push(band('✗ FALHA' + (failures.length > 1 ? ' (+' + (failures.length - 1) + ')' : '') + ' · ' + failure.title),
          band('  passo: ' + (failure.step || 'não informado')), band('  ' + messageOf(failure.title)));
      }
      const data = mass(run, events, cleaned.has(run), dead);
      // The recovery command is never truncated.
      top.push(...wrap(data.text, width).flatMap(part => part.length > width && data.recover
        ? part.match(new RegExp('.{1,' + width + '}', 'g')) : [part]).map(part => line(part, data.tone)));
    }
    const bottom = [];
    const status = confirming ? 'Rodar cleanup --run ' + confirming + '? (y/N)' : notice;
    if (status) bottom.push(...status.split('\n').map(text => line(text, 'yellow')));
    if (keys) bottom.push(line('q sair · d dispensar falha · e evidências · h ' + (history ? 'log' : 'histórico') + ' · f ' +
      (filter ? 'remover filtro' : 'filtrar falha') + (canCleanup() ? ' · c limpar massa' : ''), 'dim'));
    const shown = filter ? events.filter(event => belongs(event, filter)) : events;
    const room = height === undefined ? PLAIN_TAIL : Math.max(0, height - top.length - bottom.length - 1);
    const tail = !room ? [] : history
      ? total.rows.slice(0, room).map(row => line(progress.historyLine(row), row.failed ? 'red' : undefined))
      : shown.slice(-room).map(logLine).map(item => line(item.text, item.tone));
    const divider = line(history ? '── histórico da sessão (mais recentes primeiro)' : filter ? '── log filtrado: ' + filter + ' ' : '── log ' + '─'.repeat(Math.max(0, width - 7)), 'dim');
    if (height === undefined) return [...top, divider, ...tail, ...bottom];
    const body = [...top, divider, ...tail].slice(0, Math.max(0, height - bottom.length));
    while (body.length + bottom.length < height) body.push('');
    return [...body, ...bottom].slice(-height);
  }

  function draw() {
    if (stopped) return;
    if (!screen) return void output.write(frame(Number(env.COLUMNS) || 120).join('\n') + '\n\n');
    const lines = frame(output.columns || 80, output.rows || 24);
    output.write('\x1b[H' + lines.map(text => text + '\x1b[K').join('\r\n') + '\x1b[J');
  }
  // Any error leaves the terminal as it was found.
  const guard = action => (...args) => {
    try { action(...args); } catch (error) { stop(1, error); }
  };
  const tick = guard(() => { load(); draw(); });

  const canCleanup = () => !cleaning && Boolean(run) && (ended() || dead) && mass(run, events, cleaned.has(run), dead).recover;

  function cleanup(target) {
    notice = 'limpando a massa de ' + target + '...';
    let text = '', finished = false;
    const finish = (code, error) => {
      if (finished) return;
      finished = true;
      cleaning = undefined;
      if (code === 0) cleaned.add(target);
      const summary = error ? clean(error.message) : clean(text.trim().split('\n').slice(-3).join(' · '));
      const result = (code === 0 ? 'cleanup concluído' : 'cleanup falhou (código ' + code + ')') + (summary ? ': ' + summary : '');
      notice = result;
      if (stopped) {
        output.write(result + '\n');
        release(code === 0 ? exitCode : 1);
      } else draw();
    };
    try {
      cleaning = spawn(process.execPath, [bin, 'cleanup', '--run', target], { stdio: ['ignore', 'pipe', 'pipe'], env });
      for (const stream of [cleaning.stdout, cleaning.stderr])
        stream?.on('data', chunk => { text = (text + chunk).slice(-4000); });
      cleaning.on('error', guard(error => finish(1, error)));
      cleaning.on('close', guard(code => finish(code ?? 1)));
    } catch (error) { finish(1, error); }
  }

  function evidence() {
    const file = run && path.join(evidenceDir, run, 'index.html');
    if (!file || !events.some(event => event.type === 'evidence-ready') || !fs.existsSync(file)) {
      notice = 'evidência ainda não gerada';
      return;
    }
    notice = 'abrindo ' + file;
    const failed = () => { notice = 'não foi possível abrir; arquivo: ' + file; draw(); };
    try {
      const child = spawn(openCommand(platform), [file], { stdio: 'ignore', detached: true });
      child.on('error', guard(failed));
      child.unref?.();
    } catch { failed(); }
  }

  const key = guard(chunk => {
    const char = String(chunk);
    if (char === '\x03') return stop(0);
    // Escape sequences and pasted text are not commands, and never confirm one.
    if (char.length !== 1) return;
    if (confirming) {
      const target = confirming;
      confirming = undefined;
      load();
      if ((char === 'y' || char === 'Y') && run === target && canCleanup()) cleanup(target);
      else notice = 'cleanup cancelado';
    } else {
      const command = char.toLowerCase();
      if (command === 'q') return stop(0);
      load();
      if (command === 'd') {
        for (const failure of failuresOf(events)) dismissed.add(failure.key);
        notice = '';
      } else if (command === 'e') evidence();
      else if (command === 'h') history = !history;
      else if (command === 'f') {
        filter = filter ? undefined : failuresOf(events).at(-1)?.title;
        notice = filter || failuresOf(events).length ? '' : 'nenhum cenário com falha';
      } else if (command === 'c') {
        if (canCleanup()) confirming = run;
        else notice = cleaning ? 'cleanup em andamento' : run && !ended() && !dead ? 'execução em andamento: cleanup recusado' : 'não há limpeza pendente';
      } else return;
    }
    draw();
  });

  function listen(target, name, handler) {
    target.on(name, handler);
    listeners.push(() => target.removeListener(name, handler));
  }
  function restore() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    if (keys) {
      try { input.setRawMode(false); } catch { /* The terminal may be gone. */ }
      input.pause();
    }
    if (screen) {
      try { output.write(LEAVE); } catch { /* The terminal may be gone. */ }
    }
  }
  function release(code) {
    for (const remove of listeners.splice(0)) remove();
    settle(code);
  }
  function stop(code = 0, error) {
    // A second interruption while waiting for the cleanup gives up on it.
    if (stopped) return release(code);
    restore();
    exitCode = code;
    if (error) {
      for (const remove of listeners.splice(0)) remove();
      return fail(error);
    }
    if (cleaning) output.write('aguardando o fim do cleanup...\n');
    else release(code);
  }

  try {
    for (const [name, code] of Object.entries(SIGNALS)) listen(signals, name, () => stop(code));
    listen(signals, 'exit', restore);
    listen(output, 'error', () => stop(1));
    if (screen) {
      output.write(ENTER);
      listen(output, 'resize', tick);
    }
    if (keys) {
      input.setRawMode(true);
      input.setEncoding?.('utf8');
      listen(input, 'data', key);
      input.resume();
    }
    tick();
    if (!stopped) timer = setInterval(tick, interval);
  } catch (error) { stop(1, error); }
  return { done, tick, stop };
}

module.exports = { monitor, openCommand };
