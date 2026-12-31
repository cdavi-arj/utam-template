const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { PassThrough } = require('node:stream');
const { EventEmitter } = require('node:events');
const { runFlow } = require('../lib/run-flow');
const { menu } = require('../lib/menu');
const { openMonitorWindow } = require('../lib/terminal');

const RUN = 'a'.repeat(24);
function terminal(answers = [], tty = true) {
  const input = new PassThrough(), output = new PassThrough();
  input.isTTY = output.isTTY = tty;
  let text = '';
  output.on('data', chunk => { text += chunk; });
  // One line for each question, as a person would answer.
  const write = output.write.bind(output);
  output.write = (chunk, ...rest) => {
    const result = write(chunk, ...rest);
    if (/(\[S\/n\] |\[s\/N\] |: )$/.test(String(chunk)) && answers.length)
      setImmediate(() => input.write(answers.shift() + '\n'));
    return result;
  };
  return { input, output, text: () => text };
}
function child(code = 0) {
  const item = new EventEmitter();
  item.unref = item.kill = () => {};
  setImmediate(() => { item.emit('spawn'); item.emit('close', code); });
  return item;
}
function setup({ answers, tty, preferences, env = {}, code = 0, cleanupStatus = 'completed', evidence = true, window = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-flow-'));
  const configFile = path.join(dir, 'utam.project.json');
  fs.writeFileSync(configFile, JSON.stringify({ suites: {}, ...(preferences && { runPreferences: preferences }) }));
  const io = terminal(answers, tty);
  const seen = { monitors: [], stopped: 0, opened: [], spawned: [], windows: 0 };
  const deps = { ...io, env, stateDir: dir, platform: 'darwin',
    config: () => ({ ...JSON.parse(fs.readFileSync(configFile, 'utf8')), configFile }),
    launch: async (selection, impact, allow, options) => {
      seen.options = options;
      options.sink?.(RUN).write('wdio\n');
      options.onStart(RUN);
      if (evidence) {
        fs.mkdirSync(path.join(dir, 'evidence', RUN), { recursive: true });
        fs.writeFileSync(path.join(dir, 'evidence', RUN, 'index.html'), '');
      }
      return code;
    },
    monitor: options => { seen.monitors.push(options); return { done: Promise.resolve(0), stop: () => seen.stopped++ }; },
    openWindow: async () => { seen.windows++; return window; },
    openFile: async file => { seen.opened.push(file); return true; },
    spawn: (command, args, options) => { seen.spawned.push({ command, args, options }); return child(); },
    readReport: () => ({ cleanupStatus }) };
  return { ...io, seen, dir, saved: () => JSON.parse(fs.readFileSync(configFile, 'utf8')).runPreferences,
    run: (args = []) => runFlow({ selection: {}, args }, deps) };
}
const asked = text => /\[S\/n\]|\[s\/N\]|Como quer/.test(text);

test('sem TTY, na CI ou com --yes não há pergunta e as preferências são ignoradas', async () => {
  for (const [options, args] of [[{ tty: false }, []], [{ env: { CI: 'true' } }, []], [{}, ['--yes']], [{}, ['--no-input']]]) {
    const flow = setup({ ...options, preferences: { follow: 'window', evidence: false }, code: 1, cleanupStatus: 'pending' });
    assert.equal(await flow.run(args), 1);
    assert.equal(asked(flow.text()), false);
    assert.equal(flow.seen.options.evidence, undefined);
    assert.equal(flow.seen.options.sink, undefined);
    assert.equal(flow.seen.windows + flow.seen.opened.length + flow.seen.spawned.length, 0);
  }
});
test('os padrões abrem o monitor embutido, abrem o relatório e não salvam', async () => {
  const flow = setup({ answers: ['', '', '', ''] });
  assert.equal(await flow.run(), 0);
  assert.equal(flow.seen.monitors[0].run, RUN);
  assert.equal(flow.seen.monitors[0].input.isTTY, false);
  assert.equal(flow.seen.stopped, 1);
  assert.equal(flow.seen.options.evidence, true);
  assert.equal(flow.seen.opened.length, 1);
  assert.equal(flow.saved(), undefined);
  assert.equal(fs.readFileSync(path.join(flow.dir, 'live', RUN + '.log'), 'utf8'), 'wdio\n');
});
test('flags pulam as perguntas', async () => {
  const flow = setup({ evidence: false });
  await flow.run(['--log', '--no-evidence']);
  assert.equal(asked(flow.text()), false);
  assert.equal(flow.seen.options.evidence, false);
  assert.equal(flow.seen.monitors.length, 0);
  await assert.rejects(setup().run(['--log', '--monitor']), /só um/);
});
test('preferências salvas pulam as perguntas, menos a da evidência, e --ask pergunta de novo', async () => {
  const flow = setup({ answers: ['2', 'n', 's'] });
  await flow.run();
  assert.deepEqual(flow.saved(), { follow: 'log', evidence: false, openReport: false });
  // The evidence question is always asked; the saved choice is only its default (Enter keeps it).
  const saved = setup({ preferences: flow.saved(), evidence: false, answers: ['', 'n'] });
  await saved.run();
  assert.match(saved.text(), /relatório HTML com prints e vídeo/);
  assert.doesNotMatch(saved.text(), /Como quer acompanhar/);
  assert.equal(saved.seen.options.evidence, false);
  const flag = setup({ preferences: flow.saved(), evidence: false });
  await flag.run(['--no-evidence']);
  assert.equal(asked(flag.text()), false);
  const again = setup({ preferences: flow.saved(), answers: ['2', 's', 'n', 'n'] });
  await again.run(['--ask']);
  assert.match(again.text(), /Como quer acompanhar/);
  assert.equal(again.seen.options.evidence, true);
  assert.equal(again.seen.opened.length, 0);
});
test('outra janela que não abre cai para o monitor embutido', async () => {
  const opened = setup();
  await opened.run(['--monitor-window', '--no-evidence']);
  assert.equal(opened.seen.monitors.length, 0);
  const failed = setup({ window: false });
  await failed.run(['--monitor-window', '--no-evidence']);
  assert.equal(failed.seen.monitors.length, 1);
});
test('depois da falha pergunta pela evidência e pela limpeza, que por padrão não roda', async () => {
  const no = setup({ answers: ['n', ''], code: 1, cleanupStatus: 'pending' });
  assert.equal(await no.run(['--log', '--evidence', '--open-report']), 1);
  assert.match(no.text(), /cleanup --run a{24}/);
  assert.equal(no.seen.opened.length + no.seen.spawned.length, 0);
  const yes = setup({ answers: ['', 's'], code: 1, cleanupStatus: 'failed' });
  await yes.run(['--log', '--evidence', '--open-report']);
  assert.equal(yes.seen.opened.length, 1);
  assert.deepEqual(yes.seen.spawned[0].args.slice(1), ['cleanup', '--run', RUN]);
  assert.equal(yes.seen.spawned[0].options.shell, undefined);
});
test('a janela do monitor usa o comando de cada plataforma, sem shell', async () => {
  const cwd = '/tmp/a b\'; x';
  const open = async (platform, env = {}, fail = []) => {
    const calls = [];
    const result = await openMonitorWindow({ platform, env, cwd, node: '/n', spawn: (command, args, options) => {
      calls.push({ command, args, options });
      if (!fail.includes(command)) return child();
      const item = new EventEmitter();
      setImmediate(() => item.emit('error', new Error('ENOENT')));
      return item;
    } });
    return { result, calls };
  };
  const mac = await open('darwin');
  assert.equal(mac.calls[0].command, 'osascript');
  assert.equal(mac.calls[0].args.at(-3), cwd);
  assert.ok(!mac.calls[0].args.slice(0, -3).join(' ').includes(cwd));
  const windows = await open('win32');
  assert.equal(windows.calls[0].command, 'cmd.exe');
  assert.ok(!windows.calls[0].args.join(' ').includes(cwd));
  const linux = await open('linux', { DISPLAY: ':0' }, ['x-terminal-emulator']);
  assert.deepEqual(linux.calls.map(call => call.command), ['x-terminal-emulator', 'gnome-terminal']);
  assert.equal(linux.result, true);
  assert.equal((await open('linux')).result, false);
});
test('o menu mostra o comando equivalente antes de rodar', async () => {
  const io = terminal(['1', '', '--x', 'CT01']);
  const calls = [];
  const code = await menu({ ...io, signals: new EventEmitter(), config: () => ({ suites: { smoke: [] } }),
    spawn: (command, args) => { calls.push(args); return child(3); } });
  assert.equal(code, 3);
  assert.match(io.text(), /Comando: npm run utam -- run --suite smoke --scenario CT01/);
  assert.deepEqual(calls[0].slice(1), ['run', '--suite', 'smoke', '--scenario', 'CT01']);
});
