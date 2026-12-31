// Full screen view of the runs, over the same event log as live and progress. Plain ANSI, no dependencies.
const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const { root } = require('./config');
const { clean } = require('./sanitize');
const { validRun } = require('./run-state');
const { formatEvent, defaultDir } = require('./live-log');
const progress = require('./progress');

const ENTER = '\x1b[?1049h\x1b[?25l\x1b[?7l';
const LEAVE = '\x1b[?7h\x1b[?25h\x1b[?1049l';
const COLORS = { green: '32', red: '31', yellow: '33', band: '1;97;41', dim: '2' };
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

function read(file) {
  let content;
  try { content = fs.readFileSync(file, 'utf8'); } catch { return []; }
  // The last line may still be in the middle of a write.
  return content.slice(0, content.lastIndexOf('\n') + 1).split('\n').flatMap(line => {
    try {
      const event = JSON.parse(line);
      return event && typeof event === 'object' ? [event] : [];
    } catch { return []; }
  });
}
function latestRun(dir) {
  try {
    const { run } = JSON.parse(fs.readFileSync(path.join(dir, 'latest.json'), 'utf8'));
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

// State of the synthetic data, told only by the events.
function mass(run, events, cleaned) {
  let state, tone;
  for (const event of events) {
    if (event.type === 'fixture-setup-start') state = 'criando';
    else if (event.type === 'fixtures-ready') state = 'criada';
    else if (event.type === 'scenario-start' && state === 'criada') state = 'em uso';
    else if (event.type === 'cleanup-start') state = 'limpando';
    else if (event.type === 'cleanup-finish') state = event.cleanupStatus === 'completed' ? 'limpa' : 'limpeza falhou';
  }
  const end = events.findLast(event => event.type === 'run-finish');
  const recover = end && ['pending', 'failed'].includes(end.cleanupStatus);
  if (cleaned) return { text: 'massa: limpa (cleanup pelo monitor)', tone: 'green', recover: false };
  if (recover) return { text: 'massa: cleanup-' + end.cleanupStatus + ' · recupere com npm run utam -- cleanup --run ' + run,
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
  spawn = childProcess.spawn, bin = path.join(root, 'bin', 'utam-kit.js'), signals = process, now = Date.now } = {}) {
  if (fixed !== undefined && !validRun(fixed)) throw new Error('Identificador de log inválido.');
  if (fixed && !fs.existsSync(path.join(dir, fixed + '.jsonl'))) throw new Error('Log UTAM não encontrado para a execução solicitada.');
  const screen = Boolean(output.isTTY) && env.TERM !== 'dumb';
  const keys = screen && Boolean(input.isTTY);
  const color = screen && !env.NO_COLOR;
  let run = fixed, events = [], filter, notice = '', confirming, cleaning, stopped = false, timer, exitCode = 0, settle, fail;
  const dismissed = new Set(), cleaned = new Set(), listeners = [];
  const done = new Promise((resolve, reject) => { settle = resolve; fail = reject; });
  const paint = (text, tone) => color && tone ? '\x1b[' + COLORS[tone] + 'm' + text + '\x1b[0m' : text;

  function load() {
    if (!fixed) {
      const next = latestRun(dir);
      if (next && next !== run && fs.existsSync(path.join(dir, next + '.jsonl'))) {
        run = next;
        filter = undefined;
        notice = confirming ? 'nova execução: confirmação cancelada' : '';
        confirming = undefined;
        dismissed.clear();
      }
    }
    events = run ? read(path.join(dir, run + '.jsonl')) : [];
  }
  const ended = () => events.some(event => event.type === 'run-finish');
  function messageOf(title) {
    const row = read(path.join(reportsDir, run + '.jsonl')).findLast(item => item.title === title);
    return row?.error ? clean(row.error) : 'mensagem ainda não disponível no relatório';
  }

  function frame(width, height) {
    const line = (text, tone) => paint(cut(printable(text), width), tone);
    const top = [];
    if (!events.length) top.push(line(progress.WAITING));
    else {
      for (const text of progress.summarize(run, events, now()).split('\n').filter(item => !item.startsWith('⚠ cleanup-'))) {
        const tone = text.startsWith('⚠') ? 'yellow' : undefined;
        top.push(...wrap(printable(text), width).map(part => line(part, tone)));
      }
      const failures = ended() ? [] : failuresOf(events).filter(item => !dismissed.has(item.key));
      if (failures.length) {
        const failure = failures.at(-1);
        const band = text => paint(cut(printable(text), width).padEnd(width), 'band');
        top.push(band('✗ FALHA' + (failures.length > 1 ? ' (+' + (failures.length - 1) + ')' : '') + ' · ' + failure.title),
          band('  passo: ' + (failure.step || 'não informado')), band('  ' + messageOf(failure.title)));
      }
      const data = mass(run, events, cleaned.has(run));
      // The recovery command is never truncated.
      top.push(...wrap(data.text, width).flatMap(part => part.length > width && data.recover
        ? part.match(new RegExp('.{1,' + width + '}', 'g')) : [part]).map(part => line(part, data.tone)));
    }
    const bottom = [];
    const status = confirming ? 'Rodar cleanup --run ' + confirming + '? (y/N)' : notice;
    if (status) bottom.push(...status.split('\n').map(text => line(text, 'yellow')));
    if (keys) bottom.push(line('q sair · d dispensar falha · e evidências · f ' +
      (filter ? 'remover filtro' : 'filtrar falha') + (canCleanup() ? ' · c limpar massa' : ''), 'dim'));
    const shown = filter ? events.filter(event => belongs(event, filter)) : events;
    const room = height === undefined ? PLAIN_TAIL : Math.max(0, height - top.length - bottom.length - 1);
    const tail = room ? shown.slice(-room).map(logLine).map(item => line(item.text, item.tone)) : [];
    const divider = line(filter ? '── log filtrado: ' + filter + ' ' : '── log ' + '─'.repeat(Math.max(0, width - 7)), 'dim');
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

  const canCleanup = () => !cleaning && Boolean(run) && ended() && mass(run, events, cleaned.has(run)).recover;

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
      else if (command === 'f') {
        filter = filter ? undefined : failuresOf(events).at(-1)?.title;
        notice = filter || failuresOf(events).length ? '' : 'nenhum cenário com falha';
      } else if (command === 'c') {
        if (canCleanup()) confirming = run;
        else notice = cleaning ? 'cleanup em andamento' : run && !ended() ? 'execução em andamento: cleanup recusado' : 'não há limpeza pendente';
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

module.exports = { monitor };
