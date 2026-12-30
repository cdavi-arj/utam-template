const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// Evidence is on by default outside CI; these tests count browser calls, so they turn it off.
process.env.UTAM_EVIDENCE = '0';
const { once } = require('node:events');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');

function temp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'utam-operacao-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function put(dir, rel, value) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
}
const read = (dir, rel) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
function copy(dir) {
  for (const item of ['package.json', 'kit-manifest.json', 'bin', 'lib', 'templates', 'wdio.conf.js', 'utam.config.js', 'utam.project.example.json'])
    fs.cpSync(path.join(root, item), path.join(dir, item), { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
}
const scenario = { id: 'so', component: 'x', spec: 'specs/so.regression.spec.js', writes: false };
// A kit copy with one scenario that only the regression suite holds, and a simulated org.
function project(t, extra = {}) {
  require('./posix')(t);
  const dir = temp(t);
  copy(dir);
  fs.copyFileSync(path.join(root, 'test/fake-sf.js'), path.join(dir, 'sf'));
  fs.chmodSync(path.join(dir, 'sf'), 0o755);
  put(dir, 'state.json', { sandbox: true, orgId: '00D000000000001AAA', counter: 0, records: {}, username: 'simulated' });
  put(dir, 'utam.project.json', { ...read(root, 'utam.project.example.json'), allowDataWrites: true,
    fixtureFactory: './factory.js', ...extra });
  put(dir, 'factory.js', "exports.create = c => ({ accountId: c.create('Account', { Name: c.run }) });");
  put(dir, 'scenarios.json', [scenario]);
  put(dir, scenario.spec, "describe('s', () => it('[so] ok', () => {}));");
  const env = { NODE_OPTIONS: require('./posix').restStub, PATH: [dir, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter),
    HOME: dir, FAKE_SF_STATE: path.join(dir, 'state.json'), UTAM_DISABLE_METRICS: '1', SF_ORG_ALIAS: 'local-test' };
  const cli = (...args) => spawnSync(process.execPath, ['bin/utam-kit.js', ...args], { cwd: dir, env, encoding: 'utf8', timeout: 30000 });
  return { dir, env, cli };
}

test('massa criada sem limpeza fica cleanup-pending, com comando, e a recuperação aceita o id sem prefixo', t => {
  const { dir, cli } = project(t);
  // Without --suite, the scenario is found in regression.
  const stopped = cli('run', '--scenario', 'so', '--stop-after-fixtures');
  assert.equal(stopped.status, 1, stopped.stdout + stopped.stderr);
  const report = read(dir, '.utam-state/reports/latest.json');
  const command = 'npm run utam -- cleanup --run ' + report.run;
  assert.equal(report.status, 'cleanup-pending', stopped.stderr);
  assert.equal(report.cleanupStatus, 'pending');
  assert.equal(report.selection.suite, 'regression');
  assert.equal(report.recovery.command, command);
  assert.match(report.recovery.message, /interrompida antes da limpeza/);
  assert.equal(Object.keys(read(dir, 'state.json').records).length, 1);
  assert.ok(stopped.stdout.includes(command), stopped.stdout);
  assert.ok(cli('live').stdout.includes(command));
  cli('report', '--html', '--output', 'r.html');
  assert.ok(fs.readFileSync(path.join(dir, 'r.html'), 'utf8').includes(command));

  const unknown = cli('cleanup', '--run', 'f'.repeat(24));
  assert.equal(unknown.status, 1);
  assert.ok(unknown.stderr.includes('Pendentes: ' + report.run), unknown.stderr);
  const cleaned = cli('cleanup', '--run', report.run);
  assert.equal(cleaned.status, 0, cleaned.stderr);
  assert.deepEqual(read(dir, 'state.json').records, {});
  assert.match(cli('cleanup', '--run', 'utam-' + report.run).stderr, /Não há manifestos pendentes/);
});

test('--stop-after-fixtures sem autorização não cria massa', t => {
  const { dir, cli } = project(t, { allowDataWrites: false });
  assert.equal(cli('run', '--scenario', 'so', '--stop-after-fixtures').status, 1);
  assert.deepEqual(read(dir, 'state.json').records, {});
  assert.equal(read(dir, '.utam-state/reports/latest.json').status, 'blocked');
});

test('suíte inferida pelo catálogo, e o erro cita a usada e as disponíveis', t => {
  const { inferSuite, select } = require('../lib/selection');
  const dir = temp(t);
  put(dir, 'scenarios.json', [scenario, { id: 'fora', spec: 'other/a.spec.js' }]);
  put(dir, scenario.spec, '');
  put(dir, 'other/a.spec.js', '');
  const cfg = { baseDir: dir, suites: read(root, 'utam.project.example.json').suites };
  assert.equal(inferSuite(cfg, { scenario: 'so' }), 'regression');
  assert.equal(inferSuite(cfg, { spec: scenario.spec }), 'regression');
  assert.equal(inferSuite(cfg, {}), 'smoke');
  assert.throws(() => select(cfg, { suite: inferSuite(cfg, { scenario: 'fora' }), scenario: 'fora' }),
    /Suíte usada: smoke\. Suítes disponíveis: smoke, regression/);
});

test('conferência de carga executa describe e só recusa módulo ausente', t => {
  const dir = temp(t);
  const check = body => {
    put(dir, 'a.spec.js', body);
    return spawnSync(process.execPath, [path.join(root, 'lib/load-check.js'), path.join(dir, 'a.spec.js')],
      { stdio: ['ignore', 'ignore', 'ignore', 'pipe'], encoding: 'utf8' }).output[3];
  };
  for (const name of ['describe', 'xdescribe', 'fdescribe'])
    assert.match(check(name + "('s', () => { describe('t', () => require('./ausente')); });"), /ausente/);
  assert.equal(check("describe('s', () => { throw new Error('x'); });"), '');
  assert.equal(check("describe('s', () => { it('t', () => require('./ausente')); beforeAll(() => require('./ausente')); });"), '');
});

for (const signal of ['SIGTERM', 'SIGINT']) test(signal + ' durante a conferência de carga não deixa processos órfãos',
  { skip: process.platform === 'win32' && 'Windows não entrega sinais a um processo' }, async t => {
    const { dir, env } = project(t);
    put(dir, scenario.spec, "require('node:fs').writeFileSync(" + JSON.stringify(path.join(dir, 'pid')) +
      ", String(process.pid)); for (;;) {}");
    const child = spawn(process.execPath, ['bin/utam-kit.js', 'run', '--scenario', 'so'],
      { cwd: dir, env: { ...env, UTAM_LOAD_CHECK_TIMEOUT_MS: '60000' }, stdio: 'ignore' });
    let pid;
    t.after(() => { child.kill('SIGKILL'); if (pid) try { process.kill(pid, 'SIGKILL'); } catch { /* já encerrado */ } });
    const closed = once(child, 'close');
    for (const limit = Date.now() + 15000; !pid && Date.now() < limit; await new Promise(done => setTimeout(done, 100)))
      try { pid = Number(fs.readFileSync(path.join(dir, 'pid'), 'utf8')); } catch { /* ainda não começou */ }
    assert.ok(pid);
    child.kill(signal);
    const [code] = await closed;
    assert.equal(code, 128 + os.constants.signals[signal]);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    assert.deepEqual(read(dir, 'state.json').records, {});
  });

function git(dir, ...args) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args], { cwd: dir, encoding: 'utf8' }).trim();
}
// A consumer with Git and a mounted copy without it, as assemble leaves them.
function mounted(t, { versioned = true } = {}) {
  const base = temp(t), consumer = path.join(base, 'consumer'), dest = path.join(base, 'copy');
  put(consumer, 'scenarios.json', [{ ...scenario, dependencies: ['app/x.js'] }]);
  put(consumer, scenario.spec, '// v1');
  put(consumer, 'app/x.js', '// v1');
  let commit = null;
  if (versioned) {
    git(consumer, 'init', '-q'); git(consumer, 'add', '.'); git(consumer, 'commit', '-qm', 'um');
    commit = git(consumer, 'rev-parse', 'HEAD');
  }
  fs.mkdirSync(dest);
  copy(dest);
  for (const file of ['scenarios.json', scenario.spec]) put(dest, file, fs.readFileSync(path.join(consumer, file), 'utf8'));
  put(dest, '.utam-kit-origin.json', { consumer, consumerCommit: commit, include: ['scenarios.json', 'specs'],
    consumerFiles: { 'scenarios.json': '', [scenario.spec]: '' }, manifestSha256: require('../lib/identity').readManifest(dest).sha256 });
  const cfg = { root: dest, baseDir: dest, projectRoot: dest, suites: {} };
  return { consumer, dest, cfg };
}
// The manifest of the working tree may be behind while the kit is being edited.
function seal(dest) {
  const { manifest } = require('../lib/upgrade');
  const files = Object.keys(read(dest, 'kit-manifest.json').files).filter(file => fs.existsSync(path.join(dest, file)));
  put(dest, 'kit-manifest.json', manifest(dest, files, read(dest, 'package.json').version));
  put(dest, '.utam-kit-origin.json', { ...read(dest, '.utam-kit-origin.json'),
    manifestSha256: require('../lib/identity').readManifest(dest).sha256 });
}

test('changed na cópia montada compara o consumidor desde o commit da montagem', t => {
  const { changed } = require('../lib/changed');
  const { consumer, cfg, dest } = mounted(t);
  seal(dest);
  assert.deepEqual(changed(cfg).gaps, []);
  put(consumer, 'app/x.js', '// v2');
  git(consumer, 'commit', '-qam', 'dois');
  const impact = changed(cfg);
  assert.deepEqual(impact.files, ['app/x.js']);
  assert.deepEqual(impact.scenarios, ['so']);
  assert.equal(impact.complete, true);
  assert.deepEqual(changed(cfg, 'HEAD', { consumer: 'HEAD' }).scenarios, []);
  // A copied file that changed means the copy no longer runs what the consumer holds.
  put(consumer, scenario.spec, '// v2');
  const stale = changed(cfg);
  assert.equal(stale.complete, false);
  assert.match(stale.gaps.find(gap => gap.path === scenario.spec).reason, /desatualizada/);
});

test('changed na cópia montada sem Git no consumidor declara a lacuna', t => {
  const { changed } = require('../lib/changed');
  const { cfg, dest, consumer } = mounted(t, { versioned: false });
  seal(dest);
  const impact = changed(cfg);
  assert.equal(impact.complete, false);
  assert.ok(impact.gaps.some(gap => gap.reason === 'sem Git'), JSON.stringify(impact.gaps));
  fs.rmSync(consumer, { recursive: true });
  assert.match(changed(cfg).gaps[0].reason, /não encontrado/);
});

// The load check only lets a spec start esbuild, so a script with that name stands for a grandchild.
for (const [name, end] of [['sinal', 'signal'], ['tempo esgotado', 'timeout']])
  test(name + ' na conferência de carga encerra também o neto',
    { skip: process.platform === 'win32' && 'O neto simulado é um script POSIX' }, async t => {
      const { dir, env } = project(t);
      const pids = path.join(dir, 'grandchild'), tool = path.join(dir, 'esbuild');
      put(dir, 'esbuild', '#!/bin/sh\necho $$ > "' + pids + '"\nexec sleep 60\n');
      fs.chmodSync(tool, 0o755);
      put(dir, scenario.spec, "require('node:child_process').spawn(" + JSON.stringify(tool) + ", [], { stdio: 'ignore' }); for (;;) {}");
      const child = spawn(process.execPath, ['bin/utam-kit.js', 'run', '--scenario', 'so', '--stop-after-fixtures'],
        { cwd: dir, env: { ...env, UTAM_LOAD_CHECK_TIMEOUT_MS: end === 'timeout' ? '2000' : '60000' }, stdio: 'ignore' });
      let pid;
      t.after(() => { child.kill('SIGKILL'); if (pid) try { process.kill(pid, 'SIGKILL'); } catch { /* já encerrado */ } });
      const closed = once(child, 'close');
      for (const limit = Date.now() + 15000; !pid && Date.now() < limit; await new Promise(done => setTimeout(done, 50)))
        try { pid = Number(fs.readFileSync(pids, 'utf8')); } catch { /* ainda não começou */ }
      assert.ok(pid);
      if (end === 'signal') child.kill('SIGTERM');
      const [code] = await closed;
      assert.equal(code, end === 'signal' ? 128 + os.constants.signals.SIGTERM : 1);
      // The orphan is reaped by the system, which may take a moment.
      const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
      for (const limit = Date.now() + 5000; alive() && Date.now() < limit;) await new Promise(done => setTimeout(done, 50));
      assert.equal(alive(), false);
    });

test('changed na cópia montada acusa arquivo que existe só na cópia', t => {
  const { changed } = require('../lib/changed');
  const { cfg, dest, consumer } = mounted(t);
  put(consumer, 'scenarios.json', [{ ...scenario, dependencies: ['specs/**'] }]);
  git(consumer, 'commit', '-qam', 'dois');
  put(dest, 'scenarios.json', fs.readFileSync(path.join(consumer, 'scenarios.json'), 'utf8'));
  // What assemble leaves in an included folder without it being the consumer's is not a divergence.
  put(dest, '.utam-kit-origin.json', { ...read(dest, '.utam-kit-origin.json'), consumerCommit: git(consumer, 'rev-parse', 'HEAD'),
    include: ['scenarios.json', 'specs', 'pageObjects'], compiledFiles: { 'pageObjects/so.js': '' } });
  put(dest, 'pageObjects/so.js', '');
  put(dest, 'specs/.env', 'x');
  seal(dest);
  assert.deepEqual(changed(cfg).gaps, []);
  put(dest, 'specs/extra.js', '// só na cópia');
  const impact = changed(cfg);
  assert.equal(impact.complete, false);
  assert.deepEqual(impact.gaps.map(gap => gap.path), ['specs/extra.js']);
  assert.deepEqual(impact.scenarios, ['so']);
});
