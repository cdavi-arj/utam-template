const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { publish } = require('../lib/run-state');
const { monitor } = require('../lib/monitor');
const { sinceTime, session, sessionLine, historyLine } = require('../lib/progress');
const { create } = require('../lib/live-log');

const one = 'a'.repeat(24), two = 'b'.repeat(24);
const title = 'suite [ruim] caso';
const failing = [[0, 'run-start', { suite: 'smoke', total: 2 }], [1, 'fixture-setup-start'], [2, 'fixtures-ready'],
  [3, 'scenario-start', { title: 'suite [ok] caso' }], [4, 'scenario-finish', { title: 'suite [ok] caso', outcome: 'passed' }],
  [5, 'scenario-start', { title }], [6, 'screen-step', { scenario: 'ruim', action: 'click salvar' }],
  [7, 'scenario-finish', { title, outcome: 'failed' }]];
const pending = [...failing, [9, 'run-finish', { status: 'cleanup-pending', exitCode: 130, cleanupStatus: 'pending' }]];

class Terminal extends EventEmitter {
  constructor(tty = true, columns = 100, rows = 30) {
    super();
    Object.assign(this, { isTTY: tty, columns, rows, text: '', raw: false });
  }
  write(chunk) { this.text += chunk; return true; }
  setRawMode(value) { this.raw = value; }
  setEncoding() {}
  resume() {}
  pause() {}
  // The last frame, without the control codes.
  screen() { return this.text.slice(this.text.lastIndexOf('\x1b[H')).replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').replace(/\r/g, ''); }
}
function child() {
  const fake = new EventEmitter();
  fake.stdout = new EventEmitter();
  fake.stderr = new EventEmitter();
  return fake;
}
function setup(t, { tty = true, columns, rows, ...options } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-monitor-'));
  const output = new Terminal(tty, columns, rows), input = new Terminal(tty), signals = new EventEmitter();
  const spawned = [];
  const put = (run, events) => {
    publish(dir, { run, status: 'running' }, true);
    fs.writeFileSync(path.join(dir, run + '.jsonl'), events.map(([second, type, details]) =>
      JSON.stringify({ at: new Date(second * 1000).toISOString(), type, ...details }) + '\n').join(''));
  };
  let view;
  const start = () => view = monitor({ dir, reportsDir: dir + '/reports', evidenceDir: dir + '/evidence', interval: 60000,
    input, output, signals, env: {}, platform: 'linux', bin: '/kit/bin.js', now: () => 10000,
    spawn: (command, args, settings) => { const process = child(); spawned.push({ command, args, settings, process }); return process; },
    ...options });
  t.after(() => { view?.stop(); view?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const press = key => input.emit('data', key);
  return { dir, put, start, press, input, output, signals, spawned };
}

test('tela com cabeçalho, log colorido e rodapé, dentro da altura e da largura', t => {
  const { put, start, output, input } = setup(t, { columns: 60, rows: 20 });
  put(one, failing.slice(0, 6));
  start();
  assert.ok(output.text.startsWith('\x1b[?1049h\x1b[?25l'));
  assert.equal(input.raw, true);
  const screen = output.screen().split('\n');
  assert.equal(screen.length, 20);
  assert.ok(screen.every(line => line.length <= 60));
  assert.match(output.screen(), /suíte smoke\nrodando/);
  assert.match(output.screen(), /2 iniciados de 2/);
  assert.match(output.screen(), /massa: em uso/);
  assert.match(screen.at(-1), /q sair/);
  assert.match(output.text, /\x1b\[32m✓ /);
  output.rows = 8;
  output.emit('resize');
  assert.equal(output.screen().split('\n').length, 8);
});

test('NO_COLOR não pinta e sem TTY sai texto simples, sem teclas', t => {
  const plain = setup(t, { env: { NO_COLOR: '1' } });
  plain.put(one, failing);
  plain.start();
  assert.doesNotMatch(plain.output.text, /\x1b\[[0-9;]*m/);
  const piped = setup(t, { tty: false });
  piped.put(one, failing);
  const view = piped.start();
  assert.doesNotMatch(piped.output.text, /\x1b|q sair/);
  assert.match(piped.output.text, /✗ FALHA/);
  const before = piped.output.text.length;
  view.tick();
  assert.ok(piped.output.text.length > before);
  assert.equal(piped.input.listenerCount('data'), 0);
});

test('sem execução aguarda e depois segue as execuções sucessivas', t => {
  const { put, start, output } = setup(t);
  const view = start();
  assert.match(output.screen(), /aguardando execução/);
  put(one, failing);
  view.tick();
  assert.match(output.screen(), new RegExp(one));
  put(two, [[20, 'run-start', { suite: 'regression' }]]);
  view.tick();
  assert.match(output.screen(), new RegExp(two));
  assert.doesNotMatch(output.screen(), new RegExp(one + '|FALHA'));
});

test('sem TTY e sem execução termina com código claro', async t => {
  const { start, output } = setup(t, { tty: false });
  const view = start();
  assert.equal(await view.done, 1);
  assert.match(output.text, /Nenhuma execução disponível/);
});

test('faixa de falha com passo e mensagem, filtro e dispensa', t => {
  const { dir, put, start, press, output } = setup(t);
  put(one, failing);
  fs.mkdirSync(dir + '/reports');
  fs.writeFileSync(dir + '/reports/' + one + '.jsonl',
    JSON.stringify({ title, error: 'Passo 1 (click): \x1b]0;x\x07 não achou 006000000000001AAA' }) + '\n');
  start();
  assert.match(output.screen(), /✗ FALHA · suite \[ruim\] caso\s*\n\s*passo: click salvar\s*\n\s*Passo 1 \(click\)/);
  assert.match(output.text, /\x1b\[1;97;41m/);
  assert.doesNotMatch(output.text, /006000000000001AAA|\x07/);
  press('f');
  const log = output.screen().split('── log')[1];
  assert.match(log, /click salvar/);
  assert.doesNotMatch(log, /\[ok\]|massa sintética/);
  press('f');
  assert.match(output.screen().split('── log')[1], /\[ok\]/);
  press('d');
  assert.doesNotMatch(output.screen(), /✗ FALHA/);
  put(one, pending);
  assert.doesNotMatch(output.screen(), /✗ FALHA/);
});

test('evidências só abrem depois de geradas, com o caminho como argumento', t => {
  const { dir, put, start, press, output, spawned } = setup(t);
  put(one, failing);
  const view = start();
  press('e');
  assert.match(output.screen(), /evidência ainda não gerada/);
  assert.equal(spawned.length, 0);
  fs.mkdirSync(dir + '/evidence/' + one, { recursive: true });
  fs.writeFileSync(dir + '/evidence/' + one + '/index.html', 'x');
  put(one, [...failing, [8, 'evidence-ready', { title: '/outro; rm -rf x' }]]);
  view.tick();
  press('e');
  assert.equal(spawned[0].command, 'xdg-open');
  assert.deepEqual(spawned[0].args, [path.join(dir + '/evidence', one, 'index.html')]);
  assert.equal(spawned[0].settings.shell, undefined);
});

test('estados da massa seguem os eventos', t => {
  const { put, start, output } = setup(t, { columns: 160 });
  const view = start();
  const expect = (events, pattern) => { put(one, [[0, 'run-start', {}], ...events]); view.tick(); assert.match(output.screen(), pattern); };
  expect([], /massa: nenhuma até agora/);
  expect([[1, 'fixture-setup-start']], /massa: criando/);
  expect([[1, 'fixture-setup-start'], [2, 'fixture-progress', { title: '3 de 10 conjuntos · 15 registros criados' }]],
    /massa: criando · 3 de 10 conjuntos/);
  expect([[1, 'fixtures-ready']], /massa: criada/);
  expect([[1, 'fixtures-ready'], [2, 'cleanup-start']], /massa: limpando/);
  expect([[2, 'cleanup-finish', { cleanupStatus: 'completed' }]], /massa: limpa/);
  expect([[2, 'cleanup-finish', { cleanupStatus: 'failed' }]], /massa: limpeza falhou/);
  expect([[3, 'run-finish', { cleanupStatus: 'failed', exitCode: 1 }]], new RegExp('cleanup-failed · recupere com npm run utam -- cleanup --run ' + one));
});

test('c é recusado enquanto roda; encerrada, só y confirma e roda o próprio bin', t => {
  const { put, start, press, output, spawned } = setup(t, { columns: 160 });
  put(one, failing);
  const view = start();
  press('c');
  press('y');
  assert.match(output.screen(), /recusado/);
  assert.equal(spawned.length, 0);
  put(one, pending);
  view.tick();
  press('c');
  assert.match(output.screen(), /\(y\/N\)/);
  press('\r');
  press('c');
  press('\x1b[A');
  press('n');
  assert.equal(spawned.length, 0);
  press('c');
  press('y');
  assert.equal(spawned[0].command, process.execPath);
  assert.deepEqual(spawned[0].args, ['/kit/bin.js', 'cleanup', '--run', one]);
  assert.equal(spawned[0].settings.shell, undefined);
  press('c');
  assert.equal(spawned.length, 1);
  spawned[0].process.stdout.emit('data', 'Limpeza concluída. Account: 1 encontrados, 1 excluídos, 0 preservados\n');
  spawned[0].process.emit('close', 0);
  assert.match(output.screen(), /cleanup concluído: Limpeza concluída\. Account/);
  assert.match(output.screen(), /massa: limpa/);
  press('c');
  assert.match(output.screen(), /não há limpeza pendente/);
});

test('sair durante o cleanup restaura a tela e espera o resultado', async t => {
  const { put, start, press, output, spawned, input } = setup(t);
  put(one, pending);
  const view = start();
  press('c');
  press('y');
  press('q');
  assert.equal(input.raw, false);
  assert.match(output.text, /\x1b\[\?1049laguardando o fim do cleanup/);
  spawned[0].process.emit('close', 1);
  assert.equal(await view.done, 1);
  assert.match(output.text, /cleanup falhou \(código 1\)\n$/);
});

test('q, sinais e erro restauram o terminal e removem os ouvintes', async t => {
  for (const [act, code] of [[({ press }) => press('q'), 0], [({ press }) => press('\x03'), 0],
    [({ signals }) => signals.emit('SIGINT'), 130], [({ signals }) => signals.emit('SIGTERM'), 143]]) {
    const context = setup(t);
    const view = context.start();
    act(context);
    assert.equal(await view.done, code);
    assert.ok(context.output.text.endsWith('\x1b[?25h\x1b[?1049l'));
    assert.equal(context.input.raw, false);
    assert.equal(context.signals.listenerCount('SIGINT') + context.input.listenerCount('data'), 0);
  }
  const broken = setup(t, { now: () => { throw new Error('quebrou'); } });
  broken.put(one, failing);
  await assert.rejects(broken.start().done, /quebrou/);
  assert.ok(broken.output.text.endsWith('\x1b[?1049l'));
  assert.equal(broken.input.raw, false);
});

const events = list => list.map(([second, type, details]) => ({ at: new Date(second * 1000).toISOString(), type, ...details }));

test('--since aceita hora do dia e intervalo; o padrão é a meia-noite local', () => {
  const now = new Date(2026, 11, 30, 15, 20).getTime();
  assert.equal(sinceTime(undefined, now), new Date(2026, 11, 30).getTime());
  assert.equal(sinceTime('09:30', now), new Date(2026, 11, 30, 9, 30).getTime());
  assert.equal(sinceTime('2h', now), now - 7200000);
  assert.equal(sinceTime('30m', now), now - 1800000);
  assert.throws(() => sinceTime('ontem', now), /--since/);
});

test('sessão soma as execuções, ignora as anteriores e marca o cenário instável', () => {
  const run = (start, outcome) => ({ run: one, events: events([[start, 'run-start'],
    [start + 1, 'scenario-start', { title: '[campo] visibility' }],
    [start + 11, 'scenario-finish', { title: '[campo] visibility', outcome }],
    [start + 12, 'run-finish', { exitCode: outcome === 'passed' ? 0 : 1, cleanupStatus: 'completed' }]]) });
  const total = session([run(200, 'passed'), run(100, 'failed'), run(1, 'failed')], 50000, 300000);
  assert.deepEqual([total.runs, total.passed, total.failed, total.average], [2, 1, 1, 10000]);
  assert.deepEqual(total.rows.map(row => [row.result, row.unstable]), [['passou', true], ['falhou', true]]);
  assert.match(sessionLine(total), /2 execuções · 1✓ 1✗ \(50%\) · ~10s\/cenário · última falha: campo /);
});

test('painel da sessão fica visível e h alterna log e histórico', t => {
  const { put, start, press, output } = setup(t, { columns: 160 });
  put(one, failing);
  put(two, [[20, 'run-start', {}], [21, 'scenario-start', { title: '[novo] text' }]]);
  start();
  assert.match(output.screen(), /histórico desde .* 2 execuções · 1✓ 1✗ \(50%\)/);
  assert.match(output.screen(), /1 cenário nesta execução/);
  press('h');
  const history = output.screen().split('── histórico')[1];
  assert.match(history, /… .* rodando · .* · novo/);
  assert.match(history, /✗ .* rodando com falhas · 10s · 1✓ 1✗ · falhas: ruim/);
  assert.match(output.text, /\x1b\[31m✗ /);
  press('h');
  assert.match(output.screen(), /── log/);
});

test('cenário atual com tipo, app, passo N/M e tempos', t => {
  const scenario = { title: '[caso][SalesApp] visibility' };
  const unknown = setup(t, { columns: 160 });
  unknown.put(one, [[0, 'run-start', {}], [1, 'scenario-start', scenario],
    [2, 'navigation-start', { scenario: 'caso', app: 'SalesApp' }],
    [4, 'screen-step', { scenario: 'caso', app: 'SalesApp', action: 'click getEncerrar' }]]);
  unknown.start();
  assert.match(unknown.output.screen(), /cenário: caso · visibility · app SalesApp/);
  assert.match(unknown.output.screen(), /passo 1: Clicando em Encerrar · no cenário 9s · no passo 6s/);
  const cases = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-cases-'));
  t.after(() => fs.rmSync(cases, { recursive: true, force: true }));
  fs.writeFileSync(cases + '/caso.json', JSON.stringify({ kind: 'persistence', steps: [{}, {}, {}] }));
  const known = setup(t, { columns: 160, casesDir: cases });
  known.put(one, [[0, 'run-start', {}], [1, 'scenario-start', scenario],
    [4, 'screen-step', { scenario: 'caso', app: 'SalesApp', action: 'record Case.Status' }]]);
  known.start();
  assert.match(known.output.screen(), /cenário: caso · persistence · app SalesApp/);
  assert.match(known.output.screen(), /passo 1\/3: Conferindo no banco Case · Status/);
});

test('sem eventos além de --stall avisa; no limite ou encerrada não avisa', t => {
  let time = 120000;
  const { put, start, output } = setup(t, { now: () => time });
  put(one, [[0, 'run-start', {}]]);
  const view = start();
  assert.doesNotMatch(output.screen(), /sem atividade/);
  time = 185000;
  view.tick();
  assert.match(output.screen(), /sem atividade há 3 min — possível travamento/);
  put(one, pending);
  view.tick();
  assert.doesNotMatch(output.screen(), /sem atividade/);
});

test('launcher morto sem fechar o log libera c, com confirmação', t => {
  let running = true;
  const { put, start, press, output, spawned } = setup(t, { columns: 160, isAlive: pid => { assert.equal(pid, 4242); return running; } });
  put(one, [[0, 'run-start', { pid: 4242 }], [1, 'fixtures-ready', { pid: 4242 }]]);
  const view = start();
  press('c');
  assert.match(output.screen(), /recusado/);
  running = false;
  view.tick();
  assert.match(output.screen(), /processo encerrado sem fechar o log/);
  assert.match(output.screen(), new RegExp('cleanup --run ' + one));
  press('c');
  assert.equal(spawned.length, 0);
  press('y');
  assert.deepEqual(spawned[0].args, ['/kit/bin.js', 'cleanup', '--run', one]);
});

test('run-start grava o pid do launcher', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-pid-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(create({ dir, runId: one, writeLine: () => {} }).start({}).pid, process.pid);
});

test('cleanup --run depois da execução aparece na massa, com o progresso', t => {
  const { put, start, output } = setup(t, { columns: 100, rows: 30 });
  put(one, [...pending, [10, 'cleanup-start', { title: 'cleanup --run' }],
    [11, 'cleanup-progress', { title: '50 de 420 registros excluídos · agora Account', count: 50, total: 420 }]]);
  start();
  assert.match(output.screen(), /massa: limpando · 50 de 420 registros excluídos · agora Account \(cleanup --run\)/);
  assert.doesNotMatch(output.screen(), /massa: cleanup-pending/);
  assert.match(output.screen(), /limpando massa: 50 de 420/);
});
test('cleanup --run concluído marca a massa como limpa', t => {
  const { put, start, output } = setup(t);
  put(one, [...pending, [10, 'cleanup-start'], [12, 'cleanup-finish', { cleanupStatus: 'completed', title: 'Account: 2 encontrados, 2 excluídos, 0 preservados' }]]);
  start();
  assert.match(output.screen(), /massa: limpa \(cleanup --run\)/);
  assert.match(output.screen(), /limpeza concluída pelo cleanup --run\)/);
});
test('a criação da massa mostra o andamento por conjunto', t => {
  const { put, start, output } = setup(t);
  put(one, [[0, 'run-start', { suite: 'regression', total: 210 }], [1, 'fixture-setup-start'],
    [5, 'fixture-progress', { title: '120 de 210 conjuntos · 480 registros criados', count: 120, total: 210 }]]);
  start();
  assert.match(output.screen(), /massa: criando · 120 de 210 conjuntos · 480 registros criados/);
  assert.match(output.screen(), /criando massa: 120 de 210/);
});
test('o progresso da massa vai ao log no início, no fim e no máximo a cada 2 s', () => {
  const events = [];
  let clock = 0;
  const progress = require('../lib/live-log').fixtureProgress({ emit: (type, details) => events.push(details.title) }, () => clock);
  progress({ done: 0, total: 3, records: 0 });
  clock = 1000; progress({ done: 1, total: 3, records: 4 });
  clock = 2500; progress({ done: 2, total: 3, records: 8 });
  clock = 2600; progress({ done: 3, total: 3, records: 12 });
  assert.deepEqual(events, ['0 de 3 conjuntos · 0 registros criados', '2 de 3 conjuntos · 8 registros criados', '3 de 3 conjuntos · 12 registros criados']);
});

test('enquanto cria a massa, a linha de cenários diz que aguarda a massa', t => {
  const { put, start, output } = setup(t, { columns: 160 });
  const view = start();
  put(one, [[0, 'run-start', { total: 273 }], [1, 'fixture-setup-start'], [2, 'fixture-progress', { title: '128 de 268 conjuntos · 632 registros criados' }]]);
  view.tick();
  assert.match(output.screen(), /cenários: aguardando a massa · 273 previstos/);
  assert.doesNotMatch(output.screen(), /0 iniciados de 273/);
  put(one, [[0, 'run-start', { total: 273 }], [1, 'fixture-setup-start'], [2, 'fixtures-ready'], [3, 'scenario-start', { title: 'a [a] visibility' }]]);
  view.tick();
  assert.match(output.screen(), /cenários: 1 iniciados de 273 · 0 passaram · 0 falharam/);
});

test('falha dispensada não volta no resultado final, mas uma nova tentativa que falha aparece', t => {
  const { put, start, press, output } = setup(t);
  put(one, failing);
  const view = start();
  press('d');
  put(one, [...failing, [8, 'scenario-result', { title, outcome: 'failed' }]]);
  view.tick();
  assert.doesNotMatch(output.screen(), /✗ FALHA/);
  put(one, [...failing, [8, 'scenario-start', { title }], [9, 'scenario-finish', { title, outcome: 'failed' }]]);
  view.tick();
  // O passo da tentativa anterior não explica a nova falha.
  assert.match(output.screen(), /✗ FALHA · suite \[ruim\] caso\s*\n\s*passo: não informado/);
});

test('terminal baixo ou estreito mantém estado, falha, recuperação e a pergunta inteira', t => {
  const { put, start, press, output } = setup(t, { columns: 40, rows: 14 });
  put(one, pending);
  start();
  const text = () => output.screen().replace(/\n/g, '');
  assert.match(text(), /encerrada/);
  assert.ok(text().includes('npm run utam -- cleanup --run ' + one));
  assert.ok(output.screen().split('\n').every(line => line.length <= 40));
  press('c');
  assert.match(output.screen(), /Limpar a massa\? \(y\/N\)/);
  const running = setup(t, { columns: 60, rows: 12 });
  running.put(one, failing);
  running.start();
  assert.match(running.output.screen(), /rodando[\s\S]*cenários: [\s\S]*✗ FALHA/);
  assert.doesNotMatch(running.output.screen(), /histórico desde/);
});

test('mensagem de falha longa quebra em linhas; o aviso de tecla some sozinho', t => {
  let time = 10000;
  const { dir, put, start, press, output } = setup(t, { columns: 50, now: () => time });
  put(one, failing);
  fs.mkdirSync(dir + '/reports');
  fs.writeFileSync(dir + '/reports/' + one + '.jsonl', JSON.stringify({ title, error: 'Passo 1 (click): Resultado esperado não apareceu na tela, elemento presente' }) + '\n');
  const view = start();
  assert.match(output.screen(), /apareceu[\s\S]*elemento presente/);
  press('e');
  assert.match(output.screen(), /evidência ainda não gerada/);
  time = 21000;
  view.tick();
  assert.doesNotMatch(output.screen(), /evidência ainda/);
});

test('launcher morto com o runner vivo recusa o cleanup', t => {
  const { put, start, press, output } = setup(t, { columns: 160, isAlive: pid => pid === 11 });
  put(one, [[0, 'run-start', { pid: 10 }], [1, 'fixtures-ready', { pid: 11 }]]);
  start();
  assert.doesNotMatch(output.screen(), /processo encerrado/);
  press('c');
  assert.match(output.screen(), /recusado/);
});

test('uma linha do log sem tipo não derruba o monitor', t => {
  const { put, start, output } = setup(t);
  put(one, [[0, 'run-start', {}], [1, undefined, {}], [2, 7, {}]]);
  start();
  assert.match(output.screen(), /rodando/);
});

test('histórico: regressão grande mostra o resultado, interrompida e log só de limpeza', () => {
  const many = Array.from({ length: 50 }, (_, index) => [[101, 'scenario-start', { title: '[c' + index + '] text' }],
    [102, 'scenario-finish', { title: '[c' + index + '] text', outcome: index ? 'passed' : 'failed' }]]).flat();
  const total = session([
    { run: one, events: events([[100, 'run-start'], ...many, [103, 'run-finish', { status: 'failed', exitCode: 1, cleanupStatus: 'pending' }],
      [200, 'cleanup-start'], [201, 'cleanup-finish', { cleanupStatus: 'completed' }]]) },
    { run: two, events: events([[110, 'run-start', { pid: 5 }], [111, 'scenario-start', { title: '[x] text', pid: 5 }]]) },
    { run: 'c'.repeat(24), events: events([[120, 'cleanup-start', { title: 'cleanup --run' }]]) }], 0, 300000, () => false);
  assert.equal(total.runs, 2);
  assert.match(sessionLine(total), /49✓ 1✗ \(98%\)/);
  assert.match(historyLine(total.rows[0], 300000), /^… .* interrompida · 1s · 0✓ 0✗ · limpeza sem registro · x$/);
  assert.match(historyLine(total.rows[1], 300000), /^✗ .* falhou · 3s · 49✓ 1✗ · limpeza concluída · falhas: c0$/);
});

test('--since com hora futura é a de ontem, e o painel mostra o dia', () => {
  const now = new Date(2026, 11, 30, 1, 0).getTime();
  assert.equal(sinceTime('23:00', now), new Date(2026, 11, 29, 23, 0).getTime());
  assert.match(sessionLine(session([], sinceTime('23:00', now), now)), /desde 29\/12 23:00/);
});

test('launcher morto e eventos do runner sem PID: estado desconhecido, sem liberar o c', t => {
  const alive = new Set();
  const { put, start, press, output, spawned } = setup(t, { columns: 200, isAlive: pid => alive.has(pid) });
  // Kit 1.8.0: only the run-start has a PID, and it is the launcher's.
  const old = [[0, 'run-start', { suite: 'smoke', total: 2, pid: 10 }], [1, 'fixture-setup-start'], [2, 'fixtures-ready'],
    [3, 'scenario-start', { title }]];
  put(one, old);
  const view = start();
  assert.match(output.screen(), /⚠ processo encerrado, runner sem PID: estado desconhecido · confira antes de limpar/);
  assert.match(output.screen(), /massa: criada, sem registro de limpeza · confira se o runner terminou antes de rodar npm run utam -- cleanup --run a{24}/);
  assert.doesNotMatch(output.screen(), /c limpar|sem fechar o log|recupere/);
  press('c');
  assert.match(output.screen(), /estado do runner desconhecido: cleanup recusado, confira antes de limpar/);
  press('y');
  // One event without PID is enough: its writer may be the one still alive.
  put(one, old.map(([at, type, details], index) => [at, type, index === 1 ? details : { ...details, pid: 10 }]));
  view.tick();
  assert.doesNotMatch(output.screen(), /c limpar/);
  // The writer of any event still alive, even if not of the last one, also refuses.
  const all = old.map(([at, type, details], index) => [at, type, { ...details, pid: 10 + index }]);
  alive.add(11);
  put(one, all);
  view.tick();
  assert.match(output.screen(), /rodando sem o launcher/);
  assert.doesNotMatch(output.screen(), /c limpar/);
  alive.clear();
  view.tick();
  assert.match(output.screen(), /processo encerrado sem fechar o log/);
  assert.match(output.screen(), /c limpar massa/);
  assert.equal(spawned.length, 0);
  // The end of the run also proves it, with or without PIDs.
  put(one, [...old, [5, 'run-finish', { status: 'cleanup-pending', exitCode: 130, cleanupStatus: 'pending' }]]);
  view.tick();
  assert.match(output.screen(), /c limpar massa/);
});

test('log sem PID e sem atividade aparece como provavelmente interrompida, sem liberar o c', t => {
  let time = 7000 + 3600000;
  const { put, start, press, output, spawned } = setup(t, { columns: 200, now: () => time, since: '24h', isAlive: () => false });
  put(one, failing);
  const view = start();
  assert.match(output.screen(), /· rodando/);
  time = 7000 + 13 * 3600000 + 32 * 60000;
  view.tick();
  const screen = output.screen();
  assert.match(screen, /provavelmente interrompida \(sem atividade há 13h32m\)/);
  assert.match(screen, /⚠ sem PID para conferir se a execução parou · confira antes de limpar/);
  assert.doesNotMatch(screen, /rodando|possível travamento|c limpar|última ação/);
  press('c');
  assert.match(output.screen(), /cleanup recusado/);
  press('y');
  assert.equal(spawned.length, 0);
  press('h');
  assert.match(output.screen(), /provavelmente interrompida \(sem atividade há 13h32m\) · 7s · 1✓ 1✗ · limpeza sem registro/);
});

test('PID vivo segue rodando, mesmo sem atividade', () => {
  const at = second => new Date(second * 1000).toISOString();
  const events = [{ at: at(0), type: 'run-start', pid: 10 }, { at: at(1), type: 'scenario-start', title }];
  const result = isAlive => session([{ run: one, events }], 0, 50000000, isAlive).rows[0].result;
  assert.equal(result(() => true), 'rodando');
  assert.match(result(() => false), /^provavelmente interrompida/);
});

test('histórico separa aguardando controle de pendente', () => {
  const at = second => new Date(second * 1000).toISOString();
  const finish = (id, outcome) => ({ at: at(2), type: 'scenario-finish', title: '[' + id + '] caso', outcome });
  const line = (...ends) => sessionLine(session([{ run: one, events: [{ at: at(0), type: 'run-start' }, ...ends] }], 0, 5000));
  assert.match(line(finish('a', 'awaiting-control'), finish('b', 'awaiting-control')), / · 2 aguardando controle$/);
  assert.match(line(finish('a', 'awaiting-control'), finish('b', 'pending')), / · 1 aguardando controle · 1 pendente$/);
});
