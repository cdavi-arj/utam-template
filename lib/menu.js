// A short numbered menu that shows the command behind each choice, then runs it.
const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const { root } = require('./config');
const { prompter } = require('./prompts');
const { validRun } = require('./run-state');
const { openCommand } = require('./monitor');

const quoted = value => /^[\w@%+=:,./\\-]+$/.test(value) ? value : "'" + value.replace(/'/g, "'\\''") + "'";
const cli = args => 'npm run utam -- ' + args.map(quoted).join(' ');

// A typed value never becomes an option of the command.
async function value(io, text, required) {
  for (;;) {
    const answer = await io.ask(text);
    if (answer.startsWith('-') || required && !answer) continue;
    return answer;
  }
}
function latestEvidence(dir) {
  let names;
  try { names = fs.readdirSync(dir); } catch { return undefined; }
  return names.filter(validRun).map(name => path.join(dir, name, 'index.html')).filter(file => fs.existsSync(file))
    .map(file => ({ file, at: fs.statSync(file).mtimeMs })).sort((a, b) => b.at - a.at)[0]?.file;
}

const ITEMS = [
  ['executar suíte', async (io, { config }) => {
    let suites = [];
    try { suites = Object.keys(config().suites); } catch { /* Typed instead. */ }
    const suite = suites.length ? suites[await io.choose('Qual suíte?', suites, 0)] : await value(io, 'Suíte: ', true);
    const scenario = await value(io, 'Cenário (Enter para todos): ');
    return ['run', '--suite', suite, ...(scenario ? ['--scenario', scenario] : [])];
  }],
  ['monitor', () => ['monitor']],
  ['progress', () => ['progress']],
  ['live', () => ['live']],
  ['relatório da última execução', () => ['report']],
  ['abrir evidência'],
  ['explore', async io => ['explore', '--route', await value(io, 'Rota: ', true)]],
  ['cleanup pendente', async (io, { pending, say }) => {
    const runs = pending();
    if (!runs.length) return say('Não há limpeza pendente.');
    return ['cleanup', '--run', runs[await io.choose('Qual execução?', runs)]];
  }],
  ['limpar evidências antigas', () => ['prune']],
  ['check', () => ['check']],
  ['version', () => ['version']]
];

async function menu(deps = {}) {
  const { input = process.stdin, output = process.stdout, env = process.env, platform = process.platform,
    spawn = childProcess.spawn, bin = path.join(root, 'bin', 'utam-kit.js'), signals = process,
    evidenceDir = path.join(root, '.utam-state', 'evidence'), config = require('./config').config,
    pending = () => require('./report').pendingManifests() } = deps;
  const say = text => void output.write(text + '\n');
  const io = prompter({ input, output });
  let command, args;
  try {
    const index = await io.choose('O que fazer?', [...ITEMS.map(item => item[0]), 'sair']);
    if (index === ITEMS.length) return 0;
    if (ITEMS[index][0] === 'abrir evidência') {
      const file = latestEvidence(evidenceDir);
      if (!file) return say('Nenhuma evidência gerada ainda.') ?? 0;
      command = openCommand(platform);
      args = [file];
      say('Comando: ' + [command, ...args].map(quoted).join(' '));
    } else {
      const chosen = await ITEMS[index][1](io, { config, pending, say });
      if (!chosen) return 0;
      say('Comando: ' + cli(chosen));
      command = process.execPath;
      args = [bin, ...chosen];
    }
  } catch (error) {
    if (error.cancelled) return 0;
    throw error;
  } finally { io.close(); }
  // The command handles the terminal signals. Leaving first would give the prompt back while it cleans up.
  let child;
  const handlers = ['SIGINT', 'SIGTERM', 'SIGHUP'].map(name =>
    [name, () => { if (name !== 'SIGINT') child?.kill(name); }]);
  for (const [name, handler] of handlers) signals.on(name, handler);
  try {
    return await new Promise(resolve => {
      child = spawn(command, args, { stdio: 'inherit', env });
      child.once('error', error => { say(error.message); resolve(1); });
      child.once('close', code => resolve(code ?? 1));
    });
  } finally {
    for (const [name, handler] of handlers) signals.removeListener(name, handler);
  }
}

module.exports = { menu };
