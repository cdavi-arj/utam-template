const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { promisify } = require('node:util');
const { once } = require('node:events');
const { spawn, execFileSync } = require('node:child_process');
const exec = promisify(require('node:child_process').execFile);
const root = path.resolve(__dirname, '..');

async function setup(t, target) {
  const dir = target || fs.mkdtempSync(path.join(os.tmpdir(), 'utam-launch-'));
  fs.mkdirSync(dir, { recursive: true });
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const put = (name, data) => fs.writeFileSync(path.join(dir, name), typeof data === 'string' ? data : JSON.stringify(data));
  const read = name => fs.readFileSync(path.join(dir, name), 'utf8');
  for (const item of ['package.json', 'kit-manifest.json', 'bin', 'lib', 'templates', 'wdio.conf.js', 'utam.config.js', 'utam.project.example.json', 'examples'])
    fs.cpSync(path.join(root, item), path.join(dir, item), { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  require('./posix')(t);
  fs.copyFileSync(path.join(root, 'test/fake-sf.js'), path.join(dir, 'sf'));
  fs.chmodSync(path.join(dir, 'sf'), 0o755);
  const env = { NODE_OPTIONS: require('./posix').restStub, PATH: [dir, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter),
    HOME: dir, FAKE_SF_STATE: path.join(dir, 'state.json'), UTAM_DISABLE_METRICS: '1', SF_ORG_ALIAS: 'local-test' };
  const state = { sandbox: true, orgId: '00D000000000001AAA', records: {}, username: 'simulated' };
  put('state.json', state);
  // Explicit, so that the result does not depend on the CI variables of the machine.
  const cfg = { ...require('../utam.project.example.json'), evidence: false };
  put('utam.project.json', cfg);
  const cli = (...args) => exec(process.execPath, ['bin/utam-kit.js', ...args], { cwd: dir, env, timeout: 20000 });
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.method + ' ' + req.url);
    req.resume();
    const value = req.url === '/session' ? { sessionId: 'simulation', capabilities: {
      browserName: 'chrome', browserVersion: '120', platformName: 'mac', pageLoadStrategy: 'normal' } } : null;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ value }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  fs.appendFileSync(path.join(dir, 'wdio.conf.js'), [
    "Object.assign(exports.config, { hostname: '127.0.0.1', port: " + server.address().port + ", path: '/',",
    "connectionRetryCount: 0, connectionRetryTimeout: 2000, capabilities: [{browserName: 'chrome', 'wdio:enforceWebDriverClassic':true}],",
    "onWorkerStart() { require('node:fs').writeFileSync('worker.started','yes'); } });"
  ].join('\n'));
  await cli('generate', '--name', 'localCheck', '--suite', 'smoke', '--route', '/lightning/o/Account/list',
    '--root-selector', 'main', '--content-selector', 'h1', '--kind', 'visible');
  put('specs/localCheck.smoke.spec.js', "describe('suite', () => it('[localCheck] sentinel', () => expect(true).toBe(true)));");
  const latest = () => JSON.parse(read('.utam-state/reports/latest.json'));
  return { dir, put, read, cli, cfg, state, requests, latest, env };
}

test('WDIO real interrompe o launcher antes do worker em falha de preparação', async t => {
  const { dir, put, cli, cfg, requests, latest } = await setup(t);
  put('utam.project.json', { ...cfg, fixtureFactory: './factory.js', allowDataWrites: true });
  put('factory.js', "exports.create = () => { throw new Error('Recusa simulada. Authorization: Bearer OMIT_ME'); };");
  await assert.rejects(cli('run'), error => {
    assert.doesNotMatch(error.stdout + error.stderr, /OMIT_ME/);
    assert.equal(error.code, 1);
    return true;
  });
  const result = latest();
  assert.equal(result.failure?.phase, 'setup', JSON.stringify(result));
  assert.equal(result.status, 'blocked');
  assert.doesNotMatch(JSON.stringify(result), /OMIT_ME/);
  assert.equal(fs.existsSync(path.join(dir, 'worker.started')), false);
  assert.deepEqual(requests, []);
});

test('launcher e worker reais compartilham relatório e live usando servidor WebDriver local', async t => {
  const { cli, requests, latest, read } = await setup(t);
  try { await cli('run'); }
  catch (error) { assert.fail(error.stdout + error.stderr); }
  const result = latest();
  assert.equal(result.status, 'passed');
  assert.equal(result.coverage.passed, 1);
  assert.ok(requests.includes('POST /session'));
  const events = read('.utam-state/live/' + result.run + '.jsonl').trim().split('\n').map(JSON.parse);
  assert.deepEqual(events.map(event => event.type), ['run-start', 'evidence-state',
    'scenario-start', 'scenario-finish', 'run-finish']);
  assert.match(events[1].title, /^desligadas \(ligue com --evidence/);
  assert.equal(events.at(-1).exitCode, 0);
  const summary = JSON.parse((await cli('report', '--run', result.run, '--failures')).stdout);
  assert.equal(summary.run, result.run);
  assert.deepEqual(summary.failures, []);
  // The flags beat the configuration, all the way to the worker.
  for (const [flag, on] of [['--evidence', true], ['--no-evidence', false]]) {
    await cli('run', flag);
    const id = latest().run;
    assert.equal(read('.utam-state/live/' + id + '.jsonl').includes('evidence-ready'), on, flag);
  }
});

test('exemplo de adoção gera, compila e seleciona em catálogo personalizado', async t => {
  const { dir, put, cfg, cli, read } = await setup(t);
  put('utam.project.json', { ...cfg, scenarioCatalog: 'catalog/consumer.json' });
  const args = ['--input', 'examples/intake.json', '--answers', 'examples/intake-answers.json'];
  assert.equal(JSON.parse((await cli('plan', ...args)).stdout).ready, true);
  await cli('generate-plan', ...args, '--dry-run');
  await cli('generate-plan', ...args);
  await exec(path.join(root, 'node_modules/.bin/utam'), ['-c', 'utam.config.js'], { cwd: dir,
    env: { ...process.env, PATH: path.dirname(process.execPath) + path.delimiter + process.env.PATH } });
  const files = JSON.parse(read('catalog/consumer.json'));
  assert.equal(files.length, 2);
  const { select } = require('../lib/selection');
  for (const row of files) {
    assert.ok(fs.existsSync(path.join(dir, 'pageObjects', row.id + '.js')));
    const selection = select({ ...cfg, baseDir: dir, scenarioCatalog: 'catalog/consumer.json' },
      { suite: 'regression', scenario: row.id });
    assert.deepEqual(selection.selected, [row.id]);
  }
});

test('filtro de cenário não seleciona outro ID pelo nome de app ou por texto posterior', async t => {
  const { cli, put, latest } = await setup(t);
  put('specs/localCheck.smoke.spec.js', [
    "describe('suite', () => {",
    "it('[other][localCheck] outro app', () => fail('seleção indevida'));",
    "it('[other] referência a [localCheck]', () => fail('seleção indevida'));",
    "it('[localCheck] sentinela', () => expect(true).toBe(true));",
    "});"
  ].join('\n'));
  await cli('run', '--scenario', 'localCheck');
  assert.equal(latest().status, 'passed');
  assert.equal(latest().coverage.passed, 1);
});

test('live --follow preserva evento parcial e termina uma vez, ID inexistente falha', async t => {
  const { cli, dir, put } = await setup(t);
  const run = 'd'.repeat(24);
  await assert.rejects(cli('live', '--run', run, '--follow'), /não encontrado/);
  fs.mkdirSync(path.join(dir, '.utam-state/live'), { recursive: true });
  const file = '.utam-state/live/' + run + '.jsonl';
  put(file, '{"type":"run-start"}' + '\n' + '{"type":"run-fi');
  const follow = exec(process.execPath, ['bin/utam-kit.js', 'live', '--run', run, '--follow'],
    { cwd: dir, timeout: 6000 });
  follow.child.stdout.once('data', () =>
    fs.appendFileSync(path.join(dir, file), 'nish","exitCode":0,"status":"passed"}\n'));
  const { stdout, stderr } = await follow;
  assert.equal(stderr, '');
  assert.equal(stdout.match(/execução encerrada passed/g)?.length, 1);
});

test('pendência no Jasmine bloqueia sucesso mesmo se o runner sair com zero', async t => {
  const { cli, latest, put } = await setup(t);
  put('specs/localCheck.smoke.spec.js', "it('[localCheck] caso pendente', () => pending('pendente'));");
  await assert.rejects(cli('run'));
  const report = latest();
  assert.equal(report.status, 'incomplete', JSON.stringify(report));
  assert.equal(report.coverage.passed, 0);
  assert.notEqual(report.exitCode, 0);
});

test('falha parcial com compensação recusada registra a massa e não inicia o worker', async t => {
  const { cli, latest, cfg, state, put, dir, requests } = await setup(t);
  put('state.json', { ...state, counter: 0, failDelete: 'Account' });
  put('utam.project.json', { ...cfg, fixtureFactory: './factory.js', allowDataWrites: true });
  put('factory.js', "exports.create = c => ({ids:c.createMany('Account', [{ Name:c.run }, { Name:'FAIL' }])});");
  await assert.rejects(cli('run'));
  const report = latest();
  assert.equal(report.status, 'cleanup-failed');
  assert.match(report.failure.message, /Criação parcial/);
  assert.match(report.failure.cleanupFailure, /compensação/);
  assert.equal(report.fixtureRun, 'utam-' + report.run);
  assert.equal(fs.existsSync(path.join(dir, 'worker.started')), false);
  assert.deepEqual(requests, []);
  assert.ok(fs.existsSync(path.join(dir, '.utam-state/runs/' + report.fixtureRun + '.json')));
});

test('massa própria é limpa ao final e limpeza recusada reprova a execução', async t => {
  const { cli, latest, cfg, state, put, read } = await setup(t);
  put('state.json', { ...state, counter: 0 });
  put('utam.project.json', { ...cfg, fixtureFactory: './factory.js', allowDataWrites: true });
  put('factory.js', "exports.create = c => ({ accountId: c.create('Account', { Name: c.run }) });");
  await cli('run');
  assert.equal(latest().status, 'passed');
  assert.equal(latest().cleanupStatus, 'completed');
  assert.deepEqual(JSON.parse(read('state.json')).records, {});
  assert.match(read('.utam-state/live/' + latest().run + '.jsonl'), /"fixture-setup-start"[\s\S]*"fixtures-ready"[\s\S]*"cleanup-start"[\s\S]*"cleanup-finish"[\s\S]*"run-finish"/);
  put('state.json', { ...JSON.parse(read('state.json')), failDelete: 'Account' });
  await assert.rejects(cli('run'));
  assert.equal(latest().status, 'cleanup-failed');
  assert.equal(latest().coverage.passed, 1);
  assert.notEqual(latest().exitCode, 0);
  const recovery = latest().fixtureRun;
  put('state.json', { ...JSON.parse(read('state.json')), failDelete: null });
  await cli('cleanup', '--run', recovery);
  assert.deepEqual(JSON.parse(read('state.json')).records, {});
});

test('live mostra o resultado final de um oculto sem controle', async t => {
  const { cli, latest, put, read, dir } = await setup(t);
  const runner = JSON.stringify(path.join(dir, 'lib/scenario-runner'));
  put('page.js', 'module.exports = class Page {};');
  put('specs/localCheck.smoke.spec.js', "const { execute } = require(" + runner + ");" +
    "it('[localCheck] ausente', async () => { utam.load = async () => ({ getContent: () => null });" +
    "await execute({ orgAlias: 'local-test' }, require('../page.js'), { scenarioId: 'localCheck', route: '/lightning/o/Account/list'," +
    "steps: [{ action: 'hidden', element: 'getContent' }] }); });");
  await assert.rejects(cli('run'), error => {
    assert.match(error.stdout, /aguardando controle/);
    assert.match(error.stdout, /resultado final pendente/);
    assert.doesNotMatch(error.stdout, /cenário passou/);
    return true;
  });
  assert.equal(latest().status, 'incomplete');
  assert.match(read('.utam-state/live/' + latest().run + '.jsonl'), /"scenario-result".*"pending"/);
});

test('ambiente recusado e autorização ausente bloqueiam antes do worker', async t => {
  const { cli, latest, cfg, state, put, dir, requests } = await setup(t);
  put('state.json', { ...state, sandbox: false });
  await assert.rejects(cli('run'), /sandbox/);
  assert.equal(latest().status, 'blocked');
  assert.equal(latest().failure.phase, 'preflight');
  put('state.json', state);
  put('utam.project.json', { ...cfg, fixtureFactory: './factory.js' });
  await assert.rejects(cli('run'), /allowDataWrites/);
  assert.equal(latest().failure.phase, 'setup');
  assert.equal(fs.existsSync(path.join(dir, 'worker.started')), false);
  assert.deepEqual(requests, []);
});

test('falha de spec com segredos fictícios não vaza em nenhum canal', async t => {
  const { cli, latest, put, dir } = await setup(t);
  put('specs/localCheck.smoke.spec.js', "it('[localCheck] https://example.invalid/?sid=FAKE_SECRET', () => " +
    "{ console.log('ERROR webdriver: element click intercepted: Element <button title=\\\"Dado\\nCliente\\\">...</button> is not clickable'); " +
    "throw new Error('Authorization: Bearer FAKE_SECRET\\nCookie: sid=FAKE_SECRET'); });");
  await assert.rejects(cli('run'), error => {
    assert.match(error.stdout, /localCheck/);
    assert.match(error.stdout, /click intercepted: Element \[html button\] is not clickable/);
    assert.doesNotMatch(error.stdout + error.stderr, /Dado|Cliente/);
    assert.doesNotMatch(error.stdout + error.stderr, /FAKE_SECRET/);
    return true;
  });
  const { run, status, scenarios } = latest();
  assert.equal(status, 'failed');
  assert.equal(scenarios[0].id, 'localCheck');
  assert.ok(scenarios[0].diagnostic.category);
  await cli('report', '--run', run, '--html');
  const state = path.join(dir, '.utam-state');
  const files = fs.readdirSync(state, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile());
  assert.ok(files.length >= 5);
  for (const entry of files)
    assert.doesNotMatch(fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8'), /FAKE_SECRET/, entry.name);
});

test('sinal durante o cenário encerra com falha registrada', async t => {
  const { put, dir, env, latest } = await setup(t);
  put('specs/localCheck.smoke.spec.js', "it('[localCheck] espera', () => new Promise(done => setTimeout(done, 15000)), 20000);");
  const child = spawn(process.execPath, ['bin/utam-kit.js', 'run'], { cwd: dir, env });
  let output = '';
  child.stderr.resume();
  child.stdout.on('data', data => {
    if (!output.includes('cenário iniciado') && (output += data).includes('cenário iniciado')) child.kill('SIGTERM');
  });
  const [code] = await once(child, 'close');
  assert.notEqual(code, 0);
  assert.notEqual(latest().status, 'passed');
  assert.notEqual(latest().exitCode, 0);
  assert.equal(latest().coverage?.passed ?? 0, 0);
});

test('compensação concluída após falha da fábrica aparece como limpeza feita', async t => {
  const { cli, latest, cfg, state, put, read } = await setup(t);
  put('state.json', { ...state, counter: 0 });
  put('utam.project.json', { ...cfg, fixtureFactory: './factory.js', allowDataWrites: true });
  put('factory.js', "exports.create = c => { c.create('Account', { Name: c.run }); throw new Error('falha posterior'); };");
  await assert.rejects(cli('run'));
  assert.equal(latest().status, 'blocked');
  assert.equal(latest().cleanupStatus, 'completed');
  assert.deepEqual(JSON.parse(read('state.json')).records, {});
});

test('configuração externa relativa é resolvida antes de trocar o diretório do launcher', async t => {
  const { dir, put, cfg, env, latest } = await setup(t);
  const consumer = path.join(dir, 'consumer');
  fs.mkdirSync(consumer);
  put('consumer/settings.json', { ...cfg, scenarioCatalog: 'checks.json', suites: { smoke: ['*.spec.js'] } });
  put('consumer/checks.json', [{ id: 'external', spec: 'external.spec.js', writes: false }]);
  put('consumer/external.spec.js', "it('[external] leitura', () => expect(true).toBe(true));");
  await exec(process.execPath, ['../bin/utam-kit.js', 'run'], { cwd: consumer, timeout: 20000,
    env: { ...env, UTAM_PROJECT_CONFIG: 'settings.json' } });
  assert.equal(latest().status, 'passed');
  assert.deepEqual(latest().selection.selected, ['external']);
});

test('erro na configuração deixa relatório da nova execução e nunca reaproveita o anterior', async t => {
  const { cli, put, latest } = await setup(t);
  put('utam.project.json', {});
  await assert.rejects(cli('run'), /suites/);
  assert.equal(latest().status, 'blocked');
  assert.equal(latest().failure.phase, 'preflight');
  assert.notEqual(latest().exitCode, 0);
});

// Registra os sinais que chegam ao processo principal do WDIO e deixa um neto que ignora o encerramento.
async function interrupted(t, send, options = {}) {
  const context = await setup(t);
  const { put, dir, env, cfg, state, latest } = context;
  fs.appendFileSync(path.join(dir, 'wdio.conf.js'), "\nif (process.argv[1].includes('@wdio/cli')) for (const name of ['SIGINT', 'SIGTERM'])" +
    " process.on(name, () => require('node:fs').appendFileSync('signals', name + ' '));\n");
  if (options.fixture) {
    put('state.json', { ...state, counter: 0 });
    put('utam.project.json', { ...cfg, fixtureFactory: './factory.js', allowDataWrites: true });
    put('factory.js', "exports.create = c => ({ accountId: c.create('Account', { Name: c.run }) });");
  }
  const driver = 'driver-' + path.basename(dir);
  put('specs/localCheck.smoke.spec.js', "it('[localCheck] espera', () => { require('node:child_process').spawn(process.execPath," +
    "['-e', 'setTimeout(() => {}, 60000)', '" + driver + "'], { stdio: 'ignore' }); return new Promise(done => setTimeout(done, 25000)); }, 30000);");
  const child = spawn(process.execPath, ['bin/utam-kit.js', 'run'], { cwd: dir, env, detached: true });
  const alive = () => execFileSync('ps', ['-axo', 'pid,command'], { encoding: 'utf8' }).split('\n')
    .filter(line => line.includes(path.basename(dir)));
  t.after(() => { for (const line of alive()) try { process.kill(parseInt(line, 10), 'SIGKILL'); } catch { /* já encerrado */ } });
  let output = '', sent = false;
  child.stderr.resume();
  child.stdout.on('data', data => {
    if (sent || !(output += data).includes('cenário iniciado')) return;
    sent = true;
    setTimeout(() => send(child), 300);
  });
  const [code] = await once(child, 'close');
  assert.deepEqual(context.read('signals').trim().split(' '), ['SIGTERM'], 'entrega única');
  assert.deepEqual(alive(), []);
  assert.notEqual(code, 0);
  assert.notEqual(latest().exitCode, 0);
  assert.ok(latest().finishedAt);
  assert.equal(latest().coverage?.passed ?? 0, 0);
  return { ...context, code };
}

test('Ctrl+C no grupo do terminal entrega uma única interrupção ao WDIO', async t => {
  // O npm também repassa ao kit o sinal que o terminal já entregou.
  const { latest, code } = await interrupted(t, child => { process.kill(-child.pid, 'SIGINT'); child.kill('SIGINT'); });
  assert.equal(code, 130);
  assert.equal(latest().processExitCode, 130);
});

test('sinal direto encerra os filhos e mantém a massa pendente no relatório', async t => {
  const { latest, dir } = await interrupted(t, child => child.kill('SIGINT'), { fixture: true });
  const manifest = path.join(dir, '.utam-state/runs/utam-' + latest().run + '.json');
  if (fs.existsSync(manifest)) assert.equal(latest().status, 'cleanup-pending');
  else assert.equal(latest().cleanupStatus, 'completed');
  assert.notEqual(latest().status, 'passed');
});

test('SIGTERM direto é entregue uma vez e encerra os filhos', async t => {
  await interrupted(t, child => child.kill('SIGTERM'));
});

test('run --changed bloqueia entrada fora do Git e rota inválida não prepara massa', async t => {
  const { dir, put, cfg, cli, state, read, latest } = await setup(t);
  fs.mkdirSync(path.join(dir, 'projeto'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Local', '-c', 'user.email=test@example.invalid', ...args],
    { cwd: path.join(dir, 'projeto') });
  put('projeto/README.md', 'base');
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'base');
  put('utam.project.json', { ...cfg, projectRoot: 'projeto' });
  await assert.rejects(cli('run', '--changed'), /sem referência/);
  assert.equal(latest().status, 'blocked');
  put('state.json', { ...state, counter: 0 });
  put('utam.project.json', { ...cfg, fixtureFactory: './factory.js', allowDataWrites: true });
  put('factory.js', "exports.create = c => ({ accountId: c.create('Account', { Name: c.run }) });");
  const scenario = JSON.parse(read('cases/localCheck.json'));
  put('cases/localCheck.json', { ...scenario, route: '/lightning/app/{{config.appId}}/n/Home' });
  await assert.rejects(cli('run'), /routeParams\.appId/);
  assert.equal(latest().failure.phase, 'preflight');
  assert.equal(JSON.parse(read('state.json')).counter, 0);
  assert.equal(fs.existsSync(path.join(dir, 'worker.started')), false);
});

test('repasse do console não perde linhas e junta só atributo aberto', async () => {
  const { forward } = require('../lib/launch');
  const { Readable } = require('node:stream');
  const { finished } = require('node:stream/promises');
  async function pass(lines) {
    let output = '';
    const input = Readable.from([lines.join('\n') + '\n']);
    forward(input, { write: text => { output += text; } });
    await finished(input);
    await new Promise(setImmediate);
    return output.trimEnd().split('\n');
  }
  const filler = Array.from({ length: 30 }, (_, index) => 'linha ' + index + ' ' + 'x'.repeat(100));
  for (const first of ['valor <palavra', 'valor <b c', 'valor <div title="aberto']) {
    const output = await pass([first, ...filler]);
    assert.equal(output.length, 31, first);
    assert.deepEqual(output.slice(1), filler);
  }
  assert.deepEqual(await pass(['Element <button title="Dado', 'Cliente">...</button> não clicável', 'fim']),
    ['Element [html button] não clicável', 'fim']);
});

test('run recusa o que o kit não carrega antes de sf, massa e navegador', async t => {
  const { dir, put, cfg, env, requests, latest } = await setup(t);
  const consumer = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-consumer-'));
  t.after(() => fs.rmSync(consumer, { force: true, recursive: true }));
  const write = (name, data) => fs.writeFileSync(path.join(consumer, name), typeof data === 'string' ? data : JSON.stringify(data));
  const called = path.join(dir, 'sf.called'), loaded = path.join(dir, 'factory.loaded');
  fs.writeFileSync(path.join(dir, 'sf'), '#!/bin/sh\necho "$@" >> "' + called + '"\nexit 1\n');
  const factory = "require('node:fs').writeFileSync(" + JSON.stringify(loaded) + ", 'x'); exports.create = () => ({});";
  write('utam.project.json', { ...cfg, suites: { smoke: ['*.spec.js'] }, fixtureFactory: './factory.js', allowDataWrites: true });
  write('scenarios.json', [{ id: 'external', spec: 'external.spec.js', writes: false }]);
  write('external.spec.js', "const { config } = require('../lib/config');\nit('[external] leitura', () => {});");
  write('factory.js', factory);
  execFileSync('git', ['init', '-q'], { cwd: consumer });
  execFileSync('git', ['add', '.'], { cwd: consumer });
  execFileSync('git', ['-c', 'user.name=Local', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'base'], { cwd: consumer });
  async function refused(args, message, extra = {}) {
    await assert.rejects(exec(process.execPath, ['bin/utam-kit.js', 'run', ...args],
      { cwd: dir, env: { ...env, ...extra }, timeout: 20000 }), error => {
      assert.match(error.stderr, message);
      assert.match(error.stderr, /assemble \(docs\/adoption\.md, layout 2\)/);
      assert.match(error.stdout, /limpeza não iniciada/);
      return true;
    });
    assert.equal(latest().status, 'blocked');
    assert.equal(latest().failure.phase, 'preflight');
    assert.equal(latest().cleanupStatus, 'not-started');
    for (const file of [called, loaded, path.join(dir, 'worker.started')]) assert.equal(fs.existsSync(file), false, file);
    assert.deepEqual(requests, []);
  }
  const external = { UTAM_PROJECT_CONFIG: path.join(consumer, 'utam.project.json') };
  await refused([], /não carrega \.\.\/lib\/config/, external);
  write('external.spec.js', "const { config } = require('../lib/config');\nit('[external] alterado', () => {});");
  await refused(['--changed', '--allow-unmapped'], /não carrega \.\.\/lib\/config/, external);
  put('specs/localCheck.smoke.spec.js', "require('../pageObjects/ausente'); it('[localCheck] x', () => {});");
  await refused([], /não carrega \.\.\/pageObjects\/ausente/);
  // Desestruturação em várias linhas, carga por um helper e import também são conferidos.
  write('external.spec.js', "const {\n  config\n} = require('../lib/config');\nit('[external] leitura', () => {});");
  await refused(['--changed', '--allow-unmapped'], /não carrega \.\.\/lib\/config/, external);
  put('scenarios.json', [{ id: 'localCheck', spec: 'specs/localCheck.smoke.spec.js', writes: false }]);
  put('specs/helper.js', "require('./sumiu');");
  put('specs/localCheck.smoke.spec.js', "require('./helper'); it('[localCheck] x', () => {});");
  await refused([], /não carrega \.\/sumiu, usado por .*helper\.js/);
  // Um helper do consumidor em lib/ não é arquivo do kit.
  put('lib/consumer-helper.js', "require('./sumiu-lib');");
  put('specs/localCheck.smoke.spec.js', "require('../lib/consumer-helper'); it('[localCheck] x', () => {});");
  put('factory.js', factory);
  put('utam.project.json', { ...cfg, fixtureFactory: './factory.js', allowDataWrites: true });
  await refused([], /não carrega \.\/sumiu-lib, usado por .*lib.consumer-helper\.js/);
  put('utam.project.json', { ...cfg, fixtureFactory: './ausente.js', allowDataWrites: true });
  await refused([], /não carrega \.\/ausente\.js/);
});

test('conferência de carga só recusa módulo ausente e não alcança a org', async t => {
  const { dir, put, cli, latest } = await setup(t);
  put('specs/helper.ts', 'const value: string = \'ok\'; module.exports = value;');
  put('specs/localCheck.smoke.spec.js', [
    "const value = require('./helper');",
    "try {", "  const brace = '}';", "  require('./opcional');", "} catch {}",
    "it('[localCheck] helper', () => expect(value).toBe('ok'));"].join('\n'));
  await cli('run');
  assert.equal(latest().status, 'passed');
  // Um erro que não é de módulo ausente fica para o runner; a carga não chama a CLI nem vê SF_*.
  const probe = path.join(dir, 'probe.txt');
  put('specs/localCheck.smoke.spec.js', [
    "const fs = require('node:fs');",
    "if (!process.env.UTAM_EXECUTION_ID) {",
    "  let called = 'bloqueado';",
    "  try { require('node:child_process').execFileSync('sf', ['org', 'display']); called = 'chamou'; } catch {}",
    "  fs.writeFileSync(" + JSON.stringify(probe) + ", called + ' ' + Object.keys(process.env).filter(key => /^SF_/.test(key)).length);",
    "  throw new TypeError('só na carga');",
    "}",
    "it('[localCheck] segue', () => expect(true).toBe(true));"].join('\n'));
  await cli('run');
  assert.equal(latest().status, 'passed');
  assert.equal(fs.readFileSync(probe, 'utf8'), 'bloqueado 0');
});

test('consumidor com o kit em .utam-kit executa arquivos fora da raiz do kit', async t => {
  const consumer = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-layout1-'));
  t.after(() => fs.rmSync(consumer, { force: true, recursive: true }));
  const { dir, put, cfg, env, latest, read } = await setup(t, path.join(consumer, '.utam-kit'));
  const e2e = path.join(consumer, 'e2e');
  fs.mkdirSync(e2e);
  const write = (name, data) => fs.writeFileSync(path.join(consumer, name), typeof data === 'string' ? data : JSON.stringify(data));
  write('e2e/factory.js', "exports.create = c => ({ accountId: c.create('Account', { Name: c.run }) });");
  write('e2e/obs.js', 'module.exports = async () => undefined;');
  // Cargas opcionais e comentadas não impedem a execução.
  const spec = kit => [
    "const { config } = require('" + kit + "/lib/config');",
    "try { require('./opcional'); } catch {}",
    "try {", "require('./outro');", "} catch {}",
    '/*', "require('./antigo');", '*/',
    "// require('./velho');",
    "it('[external] leitura', () => expect(true).toBe(true));"].join('\n');
  write('e2e/external.spec.js', spec('../.utam-kit'));
  const rows = [{ id: 'external', spec: '../e2e/external.spec.js', writes: false }];
  write('e2e/scenarios.json', rows);
  const state = JSON.parse(read('state.json'));
  put('state.json', { ...state, counter: 0 });
  put('utam.project.json', { ...cfg, projectRoot: '..', suites: { smoke: ['../e2e/*.spec.js'] }, allowDataWrites: true,
    scenarioCatalog: '../e2e/scenarios.json', fixtureFactory: '../e2e/factory.js', appObserver: '../e2e/obs.js' });
  async function passes(extra = {}) {
    try { await exec(process.execPath, ['bin/utam-kit.js', 'run'], { cwd: dir, env: { ...env, ...extra }, timeout: 20000 }); }
    catch (error) { assert.fail(error.stdout + error.stderr); }
    assert.equal(latest().status, 'passed');
    assert.equal(latest().coverage.passed, 1);
  }
  await passes();
  assert.equal(latest().cleanupStatus, 'completed');
  // Configuração na raiz do consumidor.
  write('utam.project.json', { ...cfg, suites: { smoke: ['e2e/*.spec.js'] }, scenarioCatalog: 'e2e/scenarios.json' });
  write('e2e/scenarios.json', [{ ...rows[0], spec: 'e2e/external.spec.js' }]);
  await passes({ UTAM_PROJECT_CONFIG: path.join(consumer, 'utam.project.json') });
});

test('runner próprio responde pela carga e carga lenta avisa sem recusar', async t => {
  const { dir, put, cfg, env, latest } = await setup(t);
  const run = extra => exec(process.execPath, ['bin/utam-kit.js', 'run'], { cwd: dir, env: { ...env, ...extra }, timeout: 20000 });
  async function passes(extra = {}) {
    try { const output = await run(extra); assert.equal(latest().status, 'passed'); return output; }
    catch (error) { assert.fail(error.stdout + error.stderr); }
  }
  put('specs/localCheck.smoke.spec.js', "if (!process.env.UTAM_EXECUTION_ID) for (;;) {}\n" +
    "it('[localCheck] lento', () => expect(true).toBe(true));");
  const started = Date.now();
  assert.match((await passes({ UTAM_LOAD_CHECK_TIMEOUT_MS: '500' })).stdout,
    /conferência de carga excedeu o tempo, segue para o runner: specs\/localCheck\.smoke\.spec\.js/);
  assert.ok(Date.now() - started < 10000);
  // Alias registrado e arquivo gerado pelo runner do projeto.
  const custom = setup => put('custom.conf.js', setup + "\nexports.config = require('./wdio.conf.js').config;");
  put('utam.project.json', { ...cfg, runnerConfig: './custom.conf.js' });
  put('alias.js', "module.exports = 'ok';");
  custom("const Module = require('node:module'), path = require('node:path'), resolve = Module._resolveFilename;\n" +
    "Module._resolveFilename = function (name, ...rest) {\n" +
    "  return resolve.call(this, name === '@app/x' ? path.join(__dirname, 'alias.js') : name, ...rest); };");
  put('specs/localCheck.smoke.spec.js', "const value = require('@app/x');\nit('[localCheck] alias', () => expect(value).toBe('ok'));");
  await passes();
  custom("require('node:fs').writeFileSync(require('node:path').join(__dirname, 'gerado.js'), \"module.exports = 'ok';\");");
  put('specs/localCheck.smoke.spec.js', "const value = require('../gerado');\nit('[localCheck] gerado', () => expect(value).toBe('ok'));");
  await passes();
});

