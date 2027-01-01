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
const NOTICE = 10000;

// Nothing read from disk or from a child process may carry terminal control codes.
const printable = text => String(text).replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ');
const columnsOf = char => /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60\u{1f300}-\u{1faff}]/u.test(char) ? 2 : 1;
function cut(text, width) {
  let used = 0, out = '';
  for (const char of text) {
    used += columnsOf(char);
    if (used > width) return [...out].slice(0, -1).join('') + '…';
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

// A long message breaks between words, up to a number of lines.
function fold(text, width, max) {
  const lines = [''];
  for (const word of printable(text).split(' ')) {
    if (lines.at(-1) && lines.at(-1).length + word.length + 1 > width) lines.push(word);
    else lines[lines.length - 1] += (lines.at(-1) ? ' ' : '') + word;
  }
  return lines.length > max ? [...lines.slice(0, max - 1), lines.slice(max - 1).join(' ')] : lines;
}

function read(file, files = fs, parse = progress.parse) {
  let content;
  try { content = files.readFileSync(file, 'utf8'); } catch { return []; }
  // The last line may still be in the middle of a write.
  return content.slice(0, content.lastIndexOf('\n') + 1).split('\n').flatMap(line => {
    const row = parse(line);
    return row ? [row] : [];
  });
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
    const known = failures.get(event.title);
    failures.delete(event.title);
    if (event.outcome !== 'failed') return;
    // The final result repeats a failure already told. A new attempt that fails is another one.
    if (known && event.type === 'scenario-result') { failures.set(event.title, known); return; }
    const before = events.slice(0, index);
    const start = before.findLastIndex(item => item.type === 'scenario-start' && item.title === event.title);
    const step = before.slice(start + 1).findLast(item => item.type === 'screen-step' && belongs(item, event.title));
    failures.set(event.title, { title: event.title, step: step?.action, key: event.title + '|' + index });
  });
  return [...failures.values()];
}

function defaultCasesDir() {
  try { return path.join(require('./config').config().baseDir, 'cases'); } catch { return path.join(root, 'cases'); }
}
// The sentence of the evidence report, from the "action target" of a screen-step event. The event
// comes before the action, so the step is told as under way.
const ONGOING = { Clicou: 'Clicando', Preencheu: 'Preenchendo', Marcou: 'Marcando', Desmarcou: 'Desmarcando', Conferiu: 'Conferindo',
  Recarregou: 'Recarregando', Executou: 'Executando' };
function stepLabel(text) {
  const [action, target = ''] = String(text || '').split(' ');
  if (action === 'dialog') return 'Preparando o diálogo';
  const [object, field] = target.split('.');
  return describe({ action, element: target, object, field }).trim().replace(/^\S+/, word => ONGOING[word] || word);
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
    [step ? 'passo ' + steps.length + total + ': ' + stepLabel(step.action)
      : !mine.length ? 'sem passos registrados' : mine.at(-1).type === 'screen-ready' ? 'tela carregada' : 'abrindo a tela',
      'no cenário ' + progress.duration(now - Date.parse(at)),
      ...(step ? ['no passo ' + progress.duration(now - Date.parse(step.at))] : [])].join(' · ')];
}

function logLine(event) {
  const finished = ['scenario-finish', 'scenario-result', 'cleanup-finish'].includes(event.type);
  const result = event.type === 'cleanup-finish' ? event.cleanupStatus : event.outcome;
  let mark = '', tone;
  if (finished && ['passed', 'completed'].includes(result)) { mark = '✓ '; tone = 'green'; }
  else if (finished && result === 'failed' || event.type === 'run-finish' && Number(event.exitCode) !== 0) { mark = '✗ '; tone = 'red'; }
  else if (finished) { mark = '… '; tone = 'yellow'; }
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
  since, stall = 120, fs: files = fs, isAlive = progress.alive, casesDir = defaultCasesDir() } = {}) {
  if (fixed !== undefined && !validRun(fixed)) throw new Error('Identificador de log inválido.');
  progress.sinceTime(since);
  if (fixed && !files.existsSync(path.join(dir, fixed + '.jsonl'))) throw new Error('Log UTAM não encontrado para a execução solicitada.');
  const screen = Boolean(output.isTTY) && env.TERM !== 'dumb';
  if (!screen && !fixed && !progress.latestRun(dir, files)) {
    output.write('Nenhuma execução disponível para monitorar. Informe --run ou inicie uma execução.\n');
    return { done: Promise.resolve(1), tick: () => {}, stop: () => {} };
  }
  const keys = screen && Boolean(input.isTTY);
  const color = screen && !env.NO_COLOR;
  let run = fixed, events = [], filter, notice = '', confirming, noticeUntil, cleaning, stopped = false, timer, exitCode = 0, settle, fail;
  let history = false, info = progress.inspect([]), runs = [];
  const logs = new Map(), cases = new Map();
  const dismissed = new Set(), cleaned = new Set(), listeners = [];
  const done = new Promise((resolve, reject) => { settle = resolve; fail = reject; });
  // A notice about a key leaves by itself. What a cleanup said stays until the next key.
  const say = (text, kept = false) => { notice = text; noticeUntil = kept ? Infinity : now() + NOTICE; };
  const paint = (text, tone) => color && tone ? '\x1b[' + COLORS[tone] + 'm' + text + '\x1b[0m' : text;

  function load() {
    if (!fixed) {
      const next = progress.latestRun(dir, files);
      if (next && next !== run && files.existsSync(path.join(dir, next + '.jsonl'))) {
        run = next;
        filter = undefined;
        if (confirming) say('nova execução: confirmação cancelada');
        else if (!cleaning) say('');
        confirming = undefined;
        dismissed.clear();
        cases.clear();
      }
    }
    events = run ? read(path.join(dir, run + '.jsonl'), files) : [];
    info = progress.inspect(events, isAlive, now());
    // The launcher may have closed the log just before it left.
    if (info.dead || info.unknown) {
      events = read(path.join(dir, run + '.jsonl'), files);
      info = progress.inspect(events, isAlive, now());
    }
    runs = loadRuns();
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
      return [{ run: id, events: entry.events }];
    });
  }
  function caseOf(id) {
    if (!cases.has(id)) {
      try { cases.set(id, JSON.parse(files.readFileSync(path.join(casesDir, id + '.json'), 'utf8'))); } catch { return undefined; }
    }
    return cases.get(id);
  }
  const ended = () => Boolean(info.end);
  const massOf = () => progress.mass(run, info, cleaned.has(run));
  const failing = () => ended() ? [] : failuresOf(events).filter(item => !dismissed.has(item.key));
  function messageOf(title) {
    const row = read(path.join(reportsDir, run + '.jsonl'), files, line => {
      try { return JSON.parse(line); } catch { return undefined; }
    }).findLast(item => item.title === title);
    return row?.error ? clean(row.error) : 'mensagem ainda não disponível no relatório';
  }

  function frame(width, height) {
    const line = (text, tone) => paint(cut(printable(text), width), tone);
    const band = (text, tone = 'band') => paint(cut(printable(text), width).padEnd(width), tone);
    const time = now(), total = progress.session(runs, progress.sinceTime(since, time), time, isAlive);
    // Each block has a priority: what does not fit in a short terminal leaves from the lowest.
    const blocks = [];
    const add = (priority, lines) => blocks.push({ priority, lines });
    const failures = failing();
    add(1, wrap(progress.sessionLine(total), width).map(part => line(part)));
    if (!events.length) add(9, [line(progress.WAITING)]);
    else {
      const detail = info.end || info.dead || info.stale || info.cleaning ? [] : current(info.own, time, caseOf);
      const hidden = detail.length ? /^(⚠ )?massa: |^(atual|última ação): / : /^(⚠ )?massa: /;
      const summary = progress.summarize(run, events, time, isAlive).split('\n').filter(item => !hidden.test(item));
      const priorities = [[/^motivo: /, 8], [/^cenários: /, 7], [/^(últimos|evidências): /, 2], [/^(falharam: |⚠)/, 4]];
      summary.forEach((text, index) => add(index ? priorities.find(([pattern]) => pattern.test(text))?.[1] ?? 6 : 9,
        wrap(printable(text), width).map(part => line(part, text.startsWith('⚠') ? 'yellow' : undefined))));
      for (const text of detail) add(6, wrap(printable(text), width).map(part => line(part)));
      const idle = time - Date.parse(events.at(-1).at);
      if (info.dead) add(8, [band('⚠ processo encerrado sem fechar o log', 'stall')]);
      else if (info.unknown || info.stale) add(8, wrap((info.unknown ? 'processo encerrado, runner sem PID: estado desconhecido'
        : 'sem PID para conferir se a execução parou') + (massOf().recover ? ' · confira antes de limpar' : ''), width).map(part => band('⚠ ' + part, 'stall')));
      else if (!ended() && info.start && idle > stall * 1000)
        add(8, wrap('sem atividade há ' + (idle < 60000 ? progress.duration(idle) : Math.floor(idle / 60000) + ' min') +
          ' — possível travamento', width).map(part => band('⚠ ' + part, 'stall')));
      if (failures.length) {
        const failure = failures.at(-1);
        add(8, [band('✗ FALHA' + (failures.length > 1 ? ' (+' + (failures.length - 1) + ')' : '') + ' · ' + failure.title),
          band('  passo: ' + (failure.step || 'não informado')),
          ...fold(messageOf(failure.title), Math.max(1, width - 2), 3).map(part => band('  ' + part))]);
      }
      const data = massOf();
      // The recovery command is never truncated.
      add(data.recover ? 9 : 6, wrap(printable(data.text), width).flatMap(part => part.length > width && data.recover
        ? part.match(new RegExp('.{1,' + width + '}', 'g')) : [part]).map(part => line(part, data.tone)));
    }
    const bottom = [];
    if (now() > noticeUntil) notice = '';
    // The question of a confirmation always fits: the run is the one on screen.
    const question = confirming && 'Rodar cleanup --run ' + confirming + '? (y/N)';
    const status = question ? question.length > width ? 'Limpar a massa? (y/N)' : question : notice;
    if (status) bottom.push(...fold(status, width, 3).map(text => line(text, 'yellow')));
    if (keys) {
      const names = [['q sair', 'q sair'], ...(canCleanup() ? [['c limpar massa', 'c limpar']] : []),
        ...(failures.length ? [['d dispensar falha', 'd dispensar']] : []), ['e evidências', 'e evid.'], history ? ['h log', 'h log'] : ['h histórico', 'h hist.'],
        filter ? ['f remover filtro', 'f sem filtro'] : ['f filtrar falha', 'f filtrar']];
      const footer = names.map(([full]) => full).join(' · ');
      bottom.push(line(footer.length > width ? names.map(([, brief]) => brief).join(' · ') : footer, 'dim'));
    }
    if (height !== undefined) {
      const size = () => blocks.reduce((sum, block) => sum + block.lines.length, 0);
      const drop = (limit, room) => {
        while (size() > room) {
          const lowest = blocks.reduce((found, block, index) => block.priority < limit &&
            (found < 0 || block.priority <= blocks[found].priority) ? index : found, -1);
          if (lowest < 0) return;
          blocks.splice(lowest, 1);
        }
      };
      const space = height - bottom.length - 1;
      // The secondary lines also give way to a few lines of log.
      drop(5, space - 3);
      drop(9, space);
    }
    const top = blocks.flatMap(block => block.lines);
    const shown = filter ? events.filter(event => belongs(event, filter)) : events;
    const room = height === undefined ? PLAIN_TAIL : Math.max(0, height - top.length - bottom.length - 1);
    const rows = total.rows.slice(0, room);
    const tail = !room ? [] : history
      ? rows.map(row => line(progress.historyLine(row, time), row.failed ? 'red' : undefined))
      : shown.slice(-room).map(logLine).map(item => line(item.text, item.tone));
    const divider = line(history ? '── histórico (mais recentes primeiro' + (rows.length < total.rows.length ? ', ' + rows.length + ' de ' + total.rows.length : '') + ')'
      : filter ? '── log filtrado: ' + filter + ' ' : '── log ' + '─'.repeat(Math.max(0, width - 7)), 'dim');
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

  // A run that only looks interrupted is not enough: its runner may still use the data.
  const canCleanup = () => !cleaning && Boolean(run) && (ended() || info.dead) && massOf().recover;

  function cleanup(target) {
    say('limpando a massa de ' + target + '...', true);
    let text = '', finished = false;
    const finish = (code, error) => {
      if (finished) return;
      finished = true;
      cleaning = undefined;
      if (code === 0) cleaned.add(target);
      const summary = error ? clean(error.message) : clean(text.trim().split('\n').slice(-3).join(' · '));
      const result = (code === 0 ? 'cleanup concluído' : 'cleanup falhou (código ' + code + ')') + (summary ? ': ' + summary : '');
      say(result, true);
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
      say(ended() || info.dead ? 'não há evidência desta execução' : 'evidência ainda não gerada');
      return;
    }
    say('abrindo ' + file);
    const failed = () => { say('não foi possível abrir; arquivo: ' + file, true); draw(); };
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
      else say('cleanup cancelado');
    } else {
      const command = char.toLowerCase();
      if (command === 'q') return stop(0);
      load();
      // Only a cleanup under way keeps its notice.
      if ('dehfc'.includes(command) && !cleaning) say('');
      if (command === 'd') {
        for (const failure of failuresOf(events)) dismissed.add(failure.key);
      } else if (command === 'e') evidence();
      else if (command === 'h') history = !history;
      else if (command === 'f') {
        // The failure on screen first, and then the last one.
        const found = filter ? undefined : (failing().at(-1) || failuresOf(events).at(-1))?.title;
        if (!filter && !found) say('nenhum cenário com falha');
        filter = found;
      } else if (command === 'c') {
        if (canCleanup()) confirming = run;
        else say(cleaning || info.manual === 'running' ? 'cleanup em andamento'
          : info.unknown || info.stale ? massOf().recover ? 'estado do runner desconhecido: cleanup recusado, confira antes de limpar' : 'não há limpeza pendente'
          : info.start && !ended() && !info.dead ? 'execução em andamento: cleanup recusado' : 'não há limpeza pendente', Boolean(cleaning));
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
