// The questions around a run. Without a person at the terminal, only explicit flags change anything.
const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { root } = require('./config');
const { interactive, prompter } = require('./prompts');
const { clean } = require('./sanitize');

const FOLLOW = ['monitor', 'log', 'window'];
const FOLLOW_FLAGS = { '--monitor': 'monitor', '--log': 'log', '--monitor-window': 'window' };

function flagsOf(args) {
  const follow = Object.keys(FOLLOW_FLAGS).filter(flag => args.includes(flag));
  if (follow.length > 1) throw new Error('Use só um entre ' + follow.join(', ') + '.');
  return { follow: FOLLOW_FLAGS[follow[0]],
    evidence: args.includes('--no-evidence') ? false : args.includes('--evidence') ? true : undefined,
    openReport: args.includes('--open-report') ? true : undefined, ask: args.includes('--ask') };
}

function savePreferences(file, preferences) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const temp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, JSON.stringify({ ...data, runPreferences: preferences }, null, 2) + '\n', { flag: 'wx' });
  fs.renameSync(temp, file);
}

async function questions(flags, cfg, { env, prompt }) {
  const saved = flags.ask ? {} : cfg.runPreferences || {};
  let follow = flags.follow ?? (FOLLOW.includes(saved.follow) ? saved.follow : undefined);
  // The evidence question is always asked in a terminal: a saved choice only becomes its default.
  let evidence = flags.evidence;
  let openReport = flags.openReport ?? (typeof saved.openReport === 'boolean' ? saved.openReport : undefined);
  let asked = false, io;
  const ask = () => { asked = true; return io ||= prompt(); };
  try {
    if (follow === undefined) follow = FOLLOW[await ask().choose('Como quer acompanhar?',
      ['monitor nesta janela', 'log simples', 'monitor em outra janela'], 0)];
    const byRule = typeof saved.evidence === 'boolean' ? saved.evidence : require('./evidence').enabled(cfg, { ...env, UTAM_EVIDENCE: '' });
    if (evidence === undefined) evidence = await ask().confirm('Gerar o relatório HTML com prints e vídeo (player)?', byRule);
    if (evidence && openReport === undefined) openReport = await ask().confirm('Abrir o relatório de evidências ao final?', true);
    if (asked && await io.confirm('Lembrar estas escolhas neste projeto?', false)) {
      try { savePreferences(cfg.configFile, { follow, evidence, openReport: Boolean(openReport) }); }
      catch (error) { console.error('Não foi possível salvar as escolhas: ' + clean(error.message)); }
    }
  } finally { io?.close(); }
  return { follow, evidence, openReport: Boolean(evidence && openReport) };
}

// No keys here: the terminal stays as it is, so Ctrl+C reaches the launcher as always. The monitor
// ignores the signals and stays on screen while the launcher finishes and cleans up.
function embedded(monitor, run, { output, env }) {
  const signals = new EventEmitter();
  const view = monitor({ run, output, env, input: { isTTY: false },
    signals: { on: (name, handler) => (name === 'exit' ? process : signals).on(name, handler),
      removeListener: (name, handler) => (name === 'exit' ? process : signals).removeListener(name, handler) } });
  view.done.catch(error => {
    output.write('O monitor parou (' + clean(error.message) + '). A execução continua: npm run utam -- live --run ' + run + '\n');
  });
  return view;
}

async function runFlow({ selection, impact, allowUnmapped, args = [] }, deps = {}) {
  const { input = process.stdin, output = process.stdout, env = process.env, platform = process.platform,
    stateDir = path.join(root, '.utam-state'), bin = path.join(root, 'bin', 'utam-kit.js'),
    launch = require('./launch').launch, monitor = require('./monitor').monitor,
    config = require('./config').config, spawn = childProcess.spawn,
    openFile = require('./terminal').openFile, openWindow = require('./terminal').openMonitorWindow,
    readReport = run => require('./report').read(run) } = deps;
  const say = text => output.write(text + '\n');
  const prompt = () => prompter({ input, output });
  const person = interactive({ input, output, env, args });
  const flags = flagsOf(args);
  let { follow, evidence, openReport } = flags;
  if (person) {
    let cfg;
    // An unreadable configuration is reported by the launcher itself.
    try { cfg = config(); } catch { /* No questions. */ }
    if (cfg) {
      try { ({ follow, evidence, openReport } = await questions(flags, cfg, { env, prompt })); }
      catch (error) {
        if (!error.cancelled) throw error;
        say('Execução cancelada.');
        return error.exitCode;
      }
    }
  }
  if (follow === 'window' && !await openWindow({ platform, env })) {
    say('Não foi possível abrir outra janela. O monitor fica nesta.');
    follow = 'monitor';
  }
  if (follow === 'monitor' && (!output.isTTY || env.TERM === 'dumb')) {
    say('Este terminal não desenha o monitor. Segue o log simples.');
    follow = 'log';
  }
  let run, view, logFile;
  const options = { evidence, onStart: id => {
    run = id;
    if (follow === 'monitor') view = embedded(monitor, id, { output, env });
  } };
  if (follow === 'monitor') options.sink = id => {
    logFile = path.join(stateDir, 'live', id + '.log');
    return { write: text => {
      try {
        fs.mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
        fs.appendFileSync(logFile, text, { mode: 0o600 });
      } catch { /* The output must not stop the run. */ }
    } };
  };
  let code;
  try { code = await launch(selection, impact, allowUnmapped, options); }
  finally { view?.stop(0); }

  let report;
  try { report = readReport(run); } catch { /* Nothing to tell. */ }
  if (view) {
    try { say(require('./progress').render({ dir: path.join(stateDir, 'live'), run })); } catch { /* No log. */ }
    if (report?.failure?.message) say(clean(report.failure.message));
    say('Código de saída ' + code + '. Saída completa: ' + logFile);
  }
  const html = run && path.join(stateDir, 'evidence', run, 'index.html');
  const evidencePage = html && fs.existsSync(html) ? html : undefined;
  const open = async () => {
    if (!await openFile(evidencePage, { platform })) say('Não foi possível abrir; arquivo: ' + evidencePage);
  };
  if (!person) {
    if (flags.openReport && evidencePage) await open();
    return code;
  }
  const interrupted = [129, 130, 143].includes(code);
  let io;
  const ask = () => io ||= prompt();
  try {
    if (evidencePage && !interrupted) {
      // The report opens on the first failed scenario by itself.
      if (code !== 0) { if (await ask().confirm('Abrir a evidência no cenário com falha?', true)) await open(); }
      else if (openReport) await open();
    }
    if (run && ['pending', 'failed'].includes(report?.cleanupStatus)) {
      say('Limpeza pendente. Comando: npm run utam -- cleanup --run ' + run);
      if (await ask().confirm('Executar a limpeza agora?', false)) {
        io.close();
        io = undefined;
        await new Promise(resolve => {
          const child = spawn(process.execPath, [bin, 'cleanup', '--run', run], { stdio: 'inherit', env });
          child.once('error', error => { say(clean(error.message)); resolve(); });
          child.once('close', resolve);
        });
      }
    }
  } catch (error) {
    if (!error.cancelled) throw error;
  } finally { io?.close(); }
  return code;
}

module.exports = { runFlow, flagsOf, savePreferences };
