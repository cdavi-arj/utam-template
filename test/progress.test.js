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
  assert.match(view, /3 iniciados de 4 · 1 passaram · 1 falharam · 30s · faltam ~10s de cenários/);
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
  assert.match(view, /encerrada \(cleanup-pending, código 130, limpeza pendente\)/);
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

const summary = (dir, now, isAlive) => render({ dir, now, isAlive });
test('a estimativa usa o ritmo real, com o intervalo entre cenários, e some quando não vale', t => {
  const { dir, put } = setup(t);
  // 10 s de cenário e 20 s de navegador entre eles: 30 s por cenário a partir do segundo.
  const events = [[0, 'run-start', { total: 5 }], ...scenario(0, 'a', 'passed'), ...scenario(30, 'b', 'passed'), ...scenario(60, 'c')];
  put(one, events);
  assert.match(summary(dir, 60000), /faltam ~1m10s de cenários/);
  // Acima do ritmo, o cenário atual não reduz a parte dos que nem começaram.
  assert.match(summary(dir, 300000), /faltam ~1m00s de cenários/);
  put(one, [...events, [61, 'cleanup-start']]);
  assert.doesNotMatch(summary(dir, 62000), /faltam|atual:/);
  assert.match(summary(dir, 62000), /1 sem resultado · 2 não iniciados/);
});

test('os contadores fecham: aguardando controle, sem resultado, não iniciado e nova tentativa', t => {
  const { dir, put } = setup(t);
  put(one, [[0, 'run-start', { total: 6 }], ...scenario(0, 'a', 'awaiting-control'), ...scenario(10, 'b'),
    ...scenario(20, 'c', 'failed'), ...scenario(30, 'd', 'pending'), [41, 'run-finish', { status: 'failed', exitCode: 1, cleanupStatus: 'not-required' }]]);
  const view = summary(dir, 50000);
  assert.match(view, /4 iniciados de 6 · 0 passaram · 1 falharam · 1 aguardando controle · 1 pendente · 1 sem resultado · 2 não iniciados · 41s/);
  assert.match(view, /falharam: c$/m);
  put(one, [[0, 'run-start', { total: 2 }], ...scenario(0, 'a', 'failed'), ...scenario(10, 'a')]);
  assert.match(summary(dir, 12000), /1 iniciados de 2 · 0 passaram · 0 falharam · 12s/);
  put(one, [[0, 'run-start', { total: 0 }], ...scenario(0, 'a', 'passed')]);
  assert.match(summary(dir, 12000), /1 cenário nesta execução/);
  put(one, [[0, 'run-start', { total: 1 }], ...scenario(0, 'a', 'passed'), ...scenario(10, 'b', 'passed')]);
  assert.match(summary(dir, 22000), /2 iniciados · 1 previsto · 2 passaram/);
});

test('processo morto não aparece rodando, e o runner que sobrou não é dado como morto', t => {
  const { dir, put } = setup(t);
  const events = [[0, 'run-start', { total: 2, pid: 10 }], [1, 'fixtures-ready', { pid: 11 }], [2, 'scenario-start', { title: '[a] text', pid: 12 }]];
  put(one, events);
  const dead = summary(dir, 900000, () => false);
  assert.match(dead, /interrompida: processo encerrado sem fechar o log/);
  assert.match(dead, /1 sem resultado · 1 não iniciado · 2s\nparou em: \[a\] text/);
  assert.match(dead, new RegExp('massa: criada e não limpa · recupere com npm run utam -- cleanup --run ' + one));
  assert.doesNotMatch(dead, /rodando|faltam|atual:/);
  const orphan = summary(dir, 3000, pid => pid === 11);
  assert.match(orphan, /rodando sem o launcher/);
  assert.doesNotMatch(orphan, /recupere/);
});

test('a limpeza da própria execução não vira cleanup --run; a manual corrige o estado final', t => {
  const { dir, put } = setup(t);
  const start = [[0, 'run-start', { pid: 10 }], [1, 'fixtures-ready', { pid: 10 }]];
  put(one, [...start, [2, 'cleanup-start', { pid: 10 }], [3, 'cleanup-finish', { cleanupStatus: 'completed', pid: 10 }]]);
  assert.match(summary(dir, 9000, () => false), /massa: limpa$/m);
  const ended = [...start, [4, 'run-finish', { status: 'cleanup-pending', exitCode: 130, cleanupStatus: 'pending' }],
    [5, 'cleanup-start', { title: 'cleanup --run', pid: 20 }]];
  put(one, ended);
  assert.match(summary(dir, 9000, () => true), /limpeza em andamento pelo cleanup --run[\s\S]*massa: limpando \(cleanup --run\)/);
  assert.match(summary(dir, 9000, () => false), /massa: cleanup --run interrompido · recupere/);
  put(one, [...ended, [6, 'cleanup-finish', { cleanupStatus: 'failed', title: 'Falha ao excluir Account' }]]);
  assert.match(summary(dir, 9000), /limpeza falhou pelo cleanup --run[\s\S]*cleanup --run falhou: Falha ao excluir Account · recupere/);
  put(one, [...ended, [6, 'cleanup-finish', { cleanupStatus: 'completed' }]]);
  assert.doesNotMatch(summary(dir, 9000), /recupere|⚠/);
});

test('o fim mostra o motivo quando a execução não chegou aos cenários', t => {
  const { dir, log } = setup(t);
  log(one).start({ total: 3 });
  log(one).finish({ status: 'blocked', exitCode: 1, cleanupStatus: 'not-started', failure: { phase: 'preflight', message: 'Configure SF_ORG_ALIAS.' } });
  const view = render({ dir });
  assert.match(view, /encerrada \(blocked, código 1, limpeza não iniciada\)\nmotivo: preparação: Configure SF_ORG_ALIAS\./);
  assert.match(view, /3 não iniciados/);
});

test('log de kit antigo: runner sem PID é desconhecido, e parado há mais de 1h é provavelmente interrompido', t => {
  const { dir, put } = setup(t);
  put(one, [[0, 'run-start', { total: 5, pid: 10 }], [1, 'fixtures-ready'], ...scenario(2, 'ok', 'passed'), ...scenario(12, 'x')]);
  const recent = summary(dir, 30000, () => false);
  assert.match(recent, /processo encerrado, runner sem PID: estado desconhecido/);
  assert.match(recent, /confira se o runner terminou antes de rodar npm run utam -- cleanup --run a{24}/);
  assert.doesNotMatch(recent, /faltam|recupere|sem fechar o log/);
  const later = summary(dir, 12000 + 2 * 3600000, () => false);
  assert.match(later, /provavelmente interrompida \(sem atividade há 2h00m\)/);
  assert.match(later, /3 não iniciados · 12s\n/);
  assert.match(later, /parou em: suite \[x\] caso/);
  assert.doesNotMatch(later, /rodando|última ação/);
  assert.match(summary(dir, 12000 + 2 * 3600000, () => true), / · rodando\n/);
});
