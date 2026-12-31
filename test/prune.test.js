const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const prune = require('../lib/prune');

const NOW = Date.parse('2026-06-30T12:00:00Z');
const DAY = 86400000;
const id = n => String(n).padStart(24, '0');

function write(file, content = 'x', age = 0) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  const at = new Date(NOW - age * DAY);
  fs.utimesSync(file, at, at);
}
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-prune-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
// Run n is n days old.
function add(state, n, { exitCode = 0 } = {}) {
  const run = id(n), at = new Date(NOW - n * DAY);
  write(path.join(state, 'evidence', run, 'index.html'), 'evidence', n);
  write(path.join(state, 'live', run + '.jsonl'), '{}\n', n);
  write(path.join(state, 'live', run + '.log'), 'log', n);
  write(path.join(state, 'reports', run + '.json'), JSON.stringify({ run, exitCode }), n);
  fs.utimesSync(path.join(state, 'evidence', run), at, at);
}
function tree(t, count = 5) {
  const state = path.join(temp(t), '.utam-state');
  for (let n = 1; n <= count; n++) add(state, n);
  return state;
}
const planned = (state, options) => prune.plan({ stateDir: state, now: NOW, ...options }).runs.map(item => Number(item.run));
const has = (state, ...parts) => fs.existsSync(path.join(state, ...parts));
function terminal(tty, answer) {
  const input = new PassThrough(), output = new PassThrough();
  let text = '';
  input.isTTY = output.isTTY = tty;
  output.on('data', chunk => { text += chunk; });
  if (answer !== undefined) input.end(answer + '\n');
  return { input, output, env: {}, text: () => text };
}

test('keep, older-than e a combinação das duas regras', t => {
  const state = tree(t);
  assert.deepEqual(planned(state, { keep: 2 }), [3, 4, 5]);
  assert.deepEqual(planned(state, { keep: 0, olderThan: prune.duration('3d') }), [3, 4, 5]);
  // A run stays when either rule keeps it.
  assert.deepEqual(planned(state, { keep: 4, olderThan: 2 * DAY }), [5]);
  assert.deepEqual(planned(state, { keep: 1, olderThan: 4 * DAY }), [4, 5]);
  assert.deepEqual(planned(state, {}), []);
  assert.throws(() => prune.duration('7'), /Duração inválida/);
});

test('preserva a mais recente, as ativas, as com manifesto e a última falha', t => {
  const state = tree(t, 7);
  write(path.join(state, 'live', 'latest.json'), JSON.stringify({ run: id(2) }));
  write(path.join(state, 'live', id(3) + '.json'), JSON.stringify({ run: id(3), status: 'running' }));
  write(path.join(state, 'live', id(3) + '.jsonl'), JSON.stringify({ pid: process.pid }) + '\n', 3);
  write(path.join(state, 'runs', 'utam-' + id(4) + '.json'));
  add(state, 5, { exitCode: 1 });
  add(state, 6, { exitCode: 1 });
  assert.deepEqual(planned(state, { keep: 0 }), [1, 6, 7]);
  prune.remove(prune.plan({ stateDir: state, now: NOW, keep: 0, targets: ['evidence', 'logs', 'reports'] }));
  for (const run of [2, 3, 4, 5]) assert.ok(has(state, 'evidence', id(run)), 'execução ' + run);
  assert.ok(has(state, 'runs', 'utam-' + id(4) + '.json'));
  assert.ok(has(state, 'live', 'latest.json'));
});

test('alvos: padrão só evidência; logs e relatórios só quando pedidos', async t => {
  const state = tree(t, 3);
  const run = args => prune.command(args, { ...terminal(false), stateDir: state, now: NOW });
  await run(['--keep', '2', '--yes']);
  assert.ok(!has(state, 'evidence', id(3)));
  assert.ok(has(state, 'live', id(3) + '.log') && has(state, 'reports', id(3) + '.json'));
  await run(['--keep', '2', '--logs', '--reports', '--yes']);
  assert.ok(!has(state, 'live', id(3) + '.log') && !has(state, 'live', id(3) + '.jsonl'));
  assert.ok(!has(state, 'reports', id(3) + '.json') && has(state, 'evidence', id(2)));
});

test('dry-run, confirmação no terminal, --yes e sem terminal', async t => {
  const state = tree(t, 3);
  const run = async (args, io) => {
    await prune.command(['--keep', '2', ...args], { ...io, stateDir: state, now: NOW });
    return io.text();
  };
  const dry = await run(['--dry-run', '--yes'], terminal(true));
  assert.match(dry, /Execuções a remover: 1\nEspaço liberado: 0,0 MB\nMais antiga: 0+3 /);
  assert.match(await run([], terminal(false)), /Use --yes/);
  assert.match(await run([], terminal(true, '')), /\[s\/N\].*Nada foi removido/s);
  assert.ok(has(state, 'evidence', id(3)));
  assert.match(await run([], terminal(true, 's')), /Removidas: 1 execuções/);
  assert.ok(!has(state, 'evidence', id(3)));
  add(state, 3);
  await run(['--yes'], terminal(false));
  assert.ok(!has(state, 'evidence', id(3)));
  await assert.rejects(run(['--keeps', '0'], terminal(false)), /Opção desconhecida/);
  await assert.rejects(run(['--keep', '-1'], terminal(false)), /--keep/);
});

test('não sai de .utam-state por link e ignora nomes inválidos', t => {
  const state = tree(t, 2), outside = temp(t);
  write(path.join(outside, id(9), 'keep.txt'), 'x', 30);
  write(path.join(outside, id(8) + '.log'), 'x', 30);
  fs.symlinkSync(path.join(outside, id(9)), path.join(state, 'evidence', id(9)), 'dir');
  fs.symlinkSync(path.join(outside, id(9)), path.join(state, 'evidence', id(2), 'link'), 'dir');
  fs.rmSync(path.join(state, 'live'), { recursive: true });
  fs.symlinkSync(outside, path.join(state, 'live'), 'dir');
  for (const name of ['nota', 'a'.repeat(23), 'utam-x']) write(path.join(state, 'evidence', name, 'f'), 'x', 30);
  write(path.join(state, 'evidence', 'utam-' + id(7), 'f'), 'x', 30);
  const result = prune.plan({ stateDir: state, now: NOW, keep: 0, targets: ['evidence', 'logs'] });
  assert.deepEqual(result.runs.map(item => Number(item.run)).sort(), [1, 2, 7]);
  prune.remove(result);
  assert.ok(has(outside, id(9), 'keep.txt') && has(outside, id(8) + '.log'));
  for (const name of ['nota', 'a'.repeat(23), 'utam-x', id(9)]) assert.ok(has(state, 'evidence', name), name);
  assert.ok(!has(state, 'evidence', 'utam-' + id(7)));
});

test('retenção automática: desligada por padrão, inválida não apaga', t => {
  const state = tree(t);
  const options = { stateDir: state, now: NOW };
  assert.equal(prune.retain({}, options), undefined);
  assert.match(prune.retain({ stateRetention: { olderThan: 'ontem' } }, options), /inválido/);
  assert.ok(has(state, 'evidence', id(5)));
  assert.equal(prune.retain({ stateRetention: { keep: 1, olderThan: '3d' } }, { ...options, run: id(4) }),
    'estado antigo removido: 2 execuções, 0,0 MB');
  assert.ok(has(state, 'evidence', id(4)) && !has(state, 'evidence', id(5)) && has(state, 'live', id(5) + '.log'));
});

test('o fim do run aplica a retenção e registra uma linha no log', async t => {
  const dir = temp(t), state = path.join(dir, '.utam-state');
  fs.cpSync(path.resolve(__dirname, '../lib'), path.join(dir, 'lib'), { recursive: true });
  write(path.join(dir, 'utam.project.json'), JSON.stringify({ suites: {}, stateRetention: { keep: 1 } }));
  for (let n = 1; n <= 3; n++) add(state, n);
  const saved = { ...process.env };
  delete process.env.UTAM_PROJECT_CONFIG;
  delete process.env.SF_ORG_ALIAS;
  t.after(() => Object.assign(process.env, saved));
  const lines = [];
  // Without an org alias the run stops before any org or browser.
  await require(path.join(dir, 'lib', 'launch')).launch({ suite: 'smoke' }, undefined, false,
    { sink: () => ({ write: line => lines.push(line) }) });
  assert.match(lines.join(''), /estado antigo removido: 2 execuções[\s\S]*execução encerrada/);
  assert.ok(has(state, 'evidence', id(1)) && !has(state, 'evidence', id(3)));
});

test('aviso de pouco disco e de estado grande', t => {
  const state = tree(t, 1);
  const statfs = free => () => ({ bavail: free, bsize: 1 });
  assert.deepEqual(prune.warnings({ stateDir: state, statfs: statfs(2 * 1024 ** 3) }), []);
  assert.match(prune.warnings({ stateDir: state, statfs: statfs(5 * 1024 ** 2) })[0], /5,0 MB.*prune/);
  assert.deepEqual(prune.warnings({ stateDir: state, statfs: null }), []);
  // Sparse file: large in size, nothing on disk.
  fs.truncateSync(path.join(state, 'evidence', id(1), 'index.html'), 501 * 1024 ** 2);
  assert.match(prune.warnings({ stateDir: state, statfs: null })[0], /\.utam-state ocupa/);
});

test('mantém a evidência mais recente de cada cenário, mesmo fora das últimas execuções', t => {
  const state = tree(t, 6);
  // One scenario per run: run 1 and 2 cover A, run 3 covers B (also in 4), 5 covers C only once.
  const cover = { 1: 'A', 2: 'A', 3: 'B', 4: 'B', 5: 'C', 6: 'A' };
  for (const [n, scenario] of Object.entries(cover))
  {
    write(path.join(state, 'evidence', id(n), 'x.jsonl'), JSON.stringify({ type: 'scenario', id: scenario }) + '\n', Number(n));
    const at = new Date(NOW - Number(n) * DAY);
    fs.utimesSync(path.join(state, 'evidence', id(n)), at, at);
  }
  // keep 0: only the per-scenario rule keeps runs. Newest of A is 1, of B is 3, of C is 5.
  assert.deepEqual(planned(state, { keep: 0 }), [2, 4, 6]);
  assert.deepEqual(planned(state, { keep: 0, perScenario: false }), [1, 2, 3, 4, 5, 6]);
});
test('sem evidência, os cenários vêm do log ao vivo', t => {
  const state = tree(t, 3);
  for (const n of [1, 2, 3])
    write(path.join(state, 'live', id(n) + '.jsonl'), JSON.stringify({ type: 'scenario-start', title: (n === 3 ? 'B' : 'A') + ' [x] visibility' }) + '\n', n);
  assert.deepEqual(planned(state, { keep: 0 }), [2]);
});
