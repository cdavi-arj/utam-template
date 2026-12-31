const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { create } = require('../lib/live-log');
const { render, watch, follow, WAITING } = require('../lib/progress');

const one = 'a'.repeat(24), two = 'b'.repeat(24);
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-progress-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = runId => create({ dir, runId, writeLine: () => {} });
  // Fixed times, so that duration and estimate are exact.
  const put = (run, events) => {
    log(run).start();
    fs.writeFileSync(path.join(dir, run + '.jsonl'), events.map(([second, type, details]) =>
      JSON.stringify({ at: new Date(second * 1000).toISOString(), type, ...details }) + '\n').join(''));
  };
  return { dir, log, put };
}
const scenario = (second, id, outcome) => [
  [second, 'scenario-start', { title: 'suite [' + id + '] caso' }],
  ...(outcome ? [[second + 10, 'scenario-finish', { title: 'suite [' + id + '] caso', outcome }]] : [])
];

test('resumo de execução em andamento, com falha e estimativa', t => {
  const { dir, put } = setup(t);
  put(one, [[0, 'run-start', { suite: 'regression', total: 4, filter: 'componente x' }],
    ...scenario(0, 'ok', 'passed'), ...scenario(10, 'ruim', 'failed'), ...scenario(20, 'atual'),
    [22, 'screen-step', { action: 'click salvar 006000000000001AAA' }],
    [23, 'warning', { title: 'O usuário da sessão tem Modify All Data e pode ignorar validações ou restrições em ok.' }]]);
  const view = render({ dir, now: 30000 });
  assert.match(view, /suíte regression · componente x · rodando/);
  assert.match(view, /3 iniciados de 4 · 1 passaram · 1 falharam · 30s · faltam ~20s/);
  assert.match(view, /atual: suite \[atual\]/);
  assert.match(view, /última ação: click salvar .*\(há 8s\)/);
  assert.match(view, /últimos: ok ✓, ruim ✗/);
  assert.match(view, /⚠ privileged-user:/);
  assert.doesNotMatch(view, /006000000000001AAA/);
  assert.ok(view.split('\n').length <= 8);
});

test('resumo encerrado mostra status, evidências e recuperação de cleanup-pending', t => {
  const { dir, put } = setup(t);
  put(one, [[0, 'run-start', {}], ...scenario(0, 'ok', 'awaiting-control'),
    [11, 'scenario-result', { title: 'suite [ok] caso', outcome: 'passed' }],
    [12, 'evidence-ready', { title: '.utam-state/evidence/x/index.html' }],
    [15, 'run-finish', { status: 'cleanup-pending', exitCode: 130, cleanupStatus: 'pending' }]]);
  const view = render({ dir, now: 90000 });
  assert.match(view, /encerrada \(cleanup-pending, código 130, limpeza pending\)/);
  assert.match(view, /1 cenário nesta execução · 1 passaram · 0 falharam · 15s$/m);
  assert.match(view, new RegExp('cleanup --run ' + one));
  assert.match(view, /evidências: \.utam-state\/evidence\/x\/index\.html/);
  assert.doesNotMatch(view, /atual:|faltam/);
});

test('run-start registra total e filtro da seleção', t => {
  const { dir, log } = setup(t);
  log(one).start({ suite: 'smoke', scenario: 'ok', total: 2 });
  assert.match(render({ dir }), /suíte smoke · cenário ok · rodando\ncenários: 0 iniciados de 2/);
});

test('sem execução aguarda; execução pedida e ausente falha', t => {
  const { dir } = setup(t);
  assert.equal(render({ dir }), WAITING);
  assert.throws(() => render({ dir, run: one }), /não encontrado/);
  assert.throws(() => render({ dir, run: '../x' }), /inválido/);
});

test('watch espera a primeira execução e troca para a nova', async t => {
  const { dir, log } = setup(t);
  const steps = [() => log(one).start(), () => log(one).finish({ exitCode: 0 }), () => log(two).start()];
  const views = [], waits = [];
  await watch({ dir, seconds: 5, write: view => views.push(view), keepGoing: () => views.length < 4,
    wait: async ms => { waits.push(ms); steps.shift()?.(); } });
  assert.equal(views[0], WAITING);
  assert.match(views[1], new RegExp(one + '.*rodando'));
  assert.match(views[2], new RegExp(one + '.*encerrada'));
  assert.match(views[3], new RegExp(two + '.*rodando'));
  assert.equal(waits[0], 5000);
});

test('follow aguarda e segue execuções sucessivas sem repetir eventos', async t => {
  const { dir, log } = setup(t);
  const steps = [() => log(one).start({ suite: 'um' }), () => log(one).finish({ exitCode: 0 }), () => {},
    () => log(two).start({ suite: 'dois' })];
  const output = [];
  let ticks = 0;
  await follow({ dir, write: line => output.push(line.replace(/^\[UTAM [^\]]*\] /, '')),
    keepGoing: () => ticks++ < 6, wait: async () => steps.shift()?.() });
  assert.equal(output.length, 5);
  assert.match(output[2], /execução encerrada/);
  assert.deepEqual([0, 1, 3, 4].map(i => output[i]), [WAITING, 'execução iniciada; suíte um',
    WAITING, 'execução iniciada; suíte dois']);
});
