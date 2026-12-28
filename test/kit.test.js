const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-kit-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('geração separa smoke e regression e preserva arquivos', t => {
  const dir = temp(t);
  for (const p of ['bin', 'lib', 'templates', 'utam.project.example.json', 'scenarios.json'])
    fs.cpSync(path.join(root, p), path.join(dir, p), { recursive: true });
  const cli = (...args) => spawnSync(process.execPath, [path.join(dir, 'bin/utam-kit.js'), ...args], { encoding: 'utf8' });
  assert.equal(cli('init').status, 0);
  assert.notEqual(cli('init').status, 0);
  const args = ['generate', '--name', 'header', '--route', '/lightning/o/Account/list',
    '--root-selector', 'main', '--content-selector', 'h1', '--expected', 'Accounts', '--suite', 'smoke'];
  assert.equal(cli(...args).status, 0);
  assert.notEqual(cli(...args).status, 0);
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'utam.project.json')));
  const { select } = require(path.join(dir, 'lib/selection'));
  cfg.baseDir = dir;
  assert.equal(select(cfg, { suite: 'smoke', scenario: 'header' }).files.length, 1);
  assert.throws(() => select(cfg, { suite: 'smoke', scenario: 'missing' }));
  assert.equal(select(cfg, { suite: 'regression', component: 'header' }).expected.length, 1);
});
test('massa em lote, falha parcial, recuperação e bloqueio de org', t => {
  const dir = temp(t);
  fs.cpSync(path.join(root, 'lib'), path.join(dir, 'lib'), { recursive: true });
  fs.copyFileSync(path.join(root, 'test/fake-sf.js'), path.join(dir, 'sf'));
  fs.chmodSync(path.join(dir, 'sf'), 0o755);
  const stateFile = path.join(dir, 'state.json');
  const initial = { orgId: '00D000000000001AAA', sandbox: true, counter: 0, records: {} };
  fs.writeFileSync(stateFile, JSON.stringify(initial));
  const oldPath = process.env.PATH, oldState = process.env.FAKE_SF_STATE;
  process.env.PATH = dir + path.delimiter + oldPath; process.env.FAKE_SF_STATE = stateFile;
  t.after(() => { process.env.PATH = oldPath; if (oldState === undefined) delete process.env.FAKE_SF_STATE; else process.env.FAKE_SF_STATE = oldState; });
  fs.writeFileSync(path.join(dir, 'factory.js'), "exports.create = c => ({ ids: c.createMany('Account', [{Name:'one'}, {Name:'FAIL'}]) });");
  const fixtures = require(path.join(dir, 'lib/fixtures'));
  const cfg = { baseDir: dir, orgAlias: 'sandbox', allowDataWrites: true, fixtureFactory: './factory.js' };
  assert.throws(() => fixtures.start(cfg, {}), /Criação parcial/);
  assert.deepEqual(JSON.parse(fs.readFileSync(stateFile)).records, {});
  fs.writeFileSync(path.join(dir, 'ok.js'), "exports.create = c => ({ ids: c.createMany('Account', [{Name:'one'}, {Name:'two'}]) });");
  cfg.fixtureFactory = './ok.js';
  const run = fixtures.start(cfg, {});
  const state = JSON.parse(fs.readFileSync(stateFile)); state.orgId = '00D000000000002AAA';
  fs.writeFileSync(stateFile, JSON.stringify(state));
  assert.throws(() => fixtures.cleanup(cfg, run.run), /diverge/);
  state.orgId = initial.orgId;
  const firstId = Object.keys(state.records)[0], saved = state.records[firstId];
  delete state.records[firstId];
  fs.writeFileSync(stateFile, JSON.stringify(state));
  assert.throws(() => fixtures.cleanup(cfg, run.run), /confirmação/);
  assert.ok(fs.existsSync(fixtures.fileFor(run.run)));
  state.records[firstId] = saved; fs.writeFileSync(stateFile, JSON.stringify(state));
  fixtures.cleanup(cfg, run.run);
  assert.deepEqual(JSON.parse(fs.readFileSync(stateFile)).records, {});
  state.sandbox = false; fs.writeFileSync(stateFile, JSON.stringify(state));
  assert.throws(() => fixtures.start(cfg, {}), /sandbox/);
});
test('relatório conta aprovação separadamente de observação e filtra escopo', t => {
  const dir = temp(t);
  fs.cpSync(path.join(root, 'lib'), path.join(dir, 'lib'), { recursive: true });
  const report = require(path.join(dir, 'lib/report'));
  fs.mkdirSync(report.dir, { recursive: true });
  const previous = process.env.UTAM_EXECUTION_ID;
  process.env.UTAM_EXECUTION_ID = 'a'.repeat(24);
  t.after(() => { if (previous === undefined) delete process.env.UTAM_EXECUTION_ID; else process.env.UTAM_EXECUTION_ID = previous; });
  report.event({ title: '[one] ok' }, { passed: true, duration: 2 });
  report.event({ title: '[two] error' }, { passed: false, error: new Error('token=secret') });
  report.event({ title: '[other] pending' }, { passed: false });
  report.finish({ scenario: 'one' }, 0, [{ id: 'one' }, { id: 'missing' }], 'completed');
  const result = JSON.parse(fs.readFileSync(path.join(report.dir, 'latest.json')));
  assert.deepEqual(result.counts, { passed: 1, failed: 0, pending: 0 });
  assert.deepEqual(result.coverage.unobserved, ['missing']);
  assert.equal(result.coverage.passed, 1);
});
test('descoberta por componente encontra referências e limita a saída', t => {
  const dir = temp(t);
  fs.writeFileSync(path.join(dir, 'other.spec.js'), 'use productDetail');
  fs.writeFileSync(path.join(dir, 'example_productDetail.js-meta.xml'), '<metadata/>');
  const { inspect } = require('../lib/inspect');
  const result = inspect(dir, 'example_productDetail', 1);
  assert.equal(result.counts.components, 1);
  assert.deepEqual(result.files.specs, ['other.spec.js']);
});
test('Page Object gerado com plano compila no UTAM', t => {
  const dir = temp(t);
  for (const p of ['bin', 'lib', 'templates', 'utam.project.example.json', 'scenarios.json', 'utam.config.js'])
    fs.cpSync(path.join(root, p), path.join(dir, p), { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  const plan = path.join(root, 'examples/plans/transition.json');
  const generated = spawnSync(process.execPath, [path.join(dir, 'bin/utam-kit.js'), 'generate',
    '--name', 'advance', '--route', '/lightning/o/Account/list', '--root-selector', 'main',
    '--content-selector', 'h1', '--kind', 'transition', '--plan', plan], { encoding: 'utf8' });
  assert.equal(generated.status, 0, generated.stderr);
  const compiled = spawnSync(path.join(root, 'node_modules/.bin/utam'), ['-c', 'utam.config.js'], { cwd: dir, encoding: 'utf8' });
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'pageObjects/advance.js')));
});
