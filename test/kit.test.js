const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// Evidence is on by default outside CI; these tests count browser calls, so they turn it off.
process.env.UTAM_EVIDENCE = '0';
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-kit-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('geração separa smoke e regression e preserva arquivos', t => {
  const dir = temp(t);
  for (const p of ['package.json', 'bin', 'lib', 'templates', 'utam.project.example.json', 'scenarios.json'])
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
  require('./posix')(t);
  fs.copyFileSync(path.join(root, 'test/fake-sf.js'), path.join(dir, 'sf'));
  fs.chmodSync(path.join(dir, 'sf'), 0o755);
  const stateFile = path.join(dir, 'state.json');
  const initial = { orgId: '00D000000000001AAA', sandbox: true, counter: 0, records: {} };
  fs.writeFileSync(stateFile, JSON.stringify(initial));
  const oldPath = process.env.PATH, oldState = process.env.FAKE_SF_STATE;
  process.env.NODE_OPTIONS = require('./posix').restStub;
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
test('limpeza remove descendentes criados pela UI sob pais sintéticos próprios', t => {
  const dir = temp(t);
  fs.cpSync(path.join(root, 'lib'), path.join(dir, 'lib'), { recursive: true });
  require('./posix')(t);
  fs.copyFileSync(path.join(root, 'test/fake-sf.js'), path.join(dir, 'sf'));
  fs.chmodSync(path.join(dir, 'sf'), 0o755);
  const stateFile = path.join(dir, 'state.json');
  fs.writeFileSync(stateFile, JSON.stringify({ orgId: '00D000000000001AAA', sandbox: true, counter: 0, records: {} }));
  const oldPath = process.env.PATH, oldState = process.env.FAKE_SF_STATE;
  process.env.NODE_OPTIONS = require('./posix').restStub;
  process.env.PATH = dir + path.delimiter + oldPath; process.env.FAKE_SF_STATE = stateFile;
  t.after(() => { process.env.PATH = oldPath; if (oldState === undefined) delete process.env.FAKE_SF_STATE; else process.env.FAKE_SF_STATE = oldState; });
  const factory = path.join(dir, 'factory.js');
  fs.writeFileSync(factory, "exports.create = c => { const accountId = c.create('Account', {Name:'synthetic'}); return { cleanupRelations: [{ object:'Opportunity', parentField:'AccountId', markerField:'Tag__c', parentIds:[accountId], children:[{ object:'OpportunityLineItem', parentField:'OpportunityId', markerField:'Tag__c' }] }] }; };");
  const fixtures = require(path.join(dir, 'lib/fixtures'));
  const cfg = { baseDir: dir, orgAlias: 'sandbox', allowDataWrites: true, fixtureFactory: './factory.js' };
  const run = fixtures.start(cfg, {});
  const state = JSON.parse(fs.readFileSync(stateFile));
  const parentId = JSON.parse(fs.readFileSync(run.dataFile)).cleanupRelations[0].parentIds[0];
  const opportunityId = '006000000000001AAA';
  const lineItemId = '00k000000000001AAA';
  const outsideAccountId = '001000000000999AAA';
  const outsideOpportunityId = '006000000009999AAA';
  state.records[opportunityId] = { attributes: { type: 'Opportunity' }, AccountId: parentId, Tag__c: run.run };
  state.records[lineItemId] = { attributes: { type: 'OpportunityLineItem' }, OpportunityId: opportunityId, Tag__c: run.run };
  state.records[outsideAccountId] = { attributes: { type: 'Account' }, Name: 'preexisting' };
  state.records[outsideOpportunityId] = { attributes: { type: 'Opportunity' }, AccountId: outsideAccountId };
  fs.writeFileSync(stateFile, JSON.stringify(state));
  state.records[outsideOpportunityId].AccountId = parentId;
  fs.writeFileSync(stateFile, JSON.stringify(state));
  assert.throws(() => fixtures.cleanup(cfg, run.run), /propriedade/);
  assert.deepEqual(JSON.parse(fs.readFileSync(stateFile)).records, state.records);
  state.records[outsideOpportunityId].AccountId = outsideAccountId;
  fs.writeFileSync(stateFile, JSON.stringify(state));
  fixtures.cleanup(cfg, run.run);
  const remaining = JSON.parse(fs.readFileSync(stateFile)).records;
  assert.deepEqual(Object.keys(remaining), [outsideAccountId, outsideOpportunityId]);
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
test('relatório mede cada app context planejado separadamente', t => {
  const dir = temp(t);
  fs.cpSync(path.join(root, 'lib'), path.join(dir, 'lib'), { recursive: true });
  const report = require(path.join(dir, 'lib/report'));
  fs.mkdirSync(report.dir, { recursive: true });
  const previous = process.env.UTAM_EXECUTION_ID;
  process.env.UTAM_EXECUTION_ID = 'c'.repeat(24);
  t.after(() => { if (previous === undefined) delete process.env.UTAM_EXECUTION_ID; else process.env.UTAM_EXECUTION_ID = previous; });
  report.event({ title: '[status][SalesApp] passou', observedApp: 'SalesApp' }, { passed: true, duration: 2 });
  report.event({ title: '[status][OpsApp] falhou' }, { passed: false, error: new Error('campo ausente') });
  report.finish({ scenario: 'status' }, 1, [
    { id: 'status', appContexts: ['SalesApp', 'OpsApp'] }
  ], 'completed');
  const result = JSON.parse(fs.readFileSync(path.join(report.dir, 'latest.json')));
  assert.deepEqual(result.counts, { passed: 1, failed: 1, pending: 0 });
  assert.deepEqual(result.coverage, { planned: 2, observed: 2, passed: 1, unobserved: [] });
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
test('help publica o limite do inspect e o acompanhamento do log ao vivo', t => {
  const help = spawnSync(process.execPath, [path.join(root, 'bin/utam-kit.js'), 'help'], { encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /inspect \[--component nome\] \[--limit 10\]/);
  const nested = spawnSync(process.execPath, [path.join(root, 'bin/utam-kit.js'), 'run', '--help'], { encoding: 'utf8' });
  assert.equal(nested.status, 0);
  assert.equal(nested.stdout, help.stdout);
  assert.match(help.stdout, /live \[--run id\] \[--follow\]/);
});
test('geração cria casos para cada app context e guarda rotas mapeadas', t => {
  const dir = temp(t);
  const { build } = require('../lib/build');
  build({ scope: 'Status', mode: 'generate', rules: [{
    id: 'status', kind: 'text', action: 'abrir o registro', expected: 'Ativo',
    authority: 'acceptance', source: 'AC-12', appContexts: ['SalesApp', 'OpsApp'],
    routes: { SalesApp: '/lightning/app/SalesAppId', OpsApp: '/lightning/app/OpsAppId' },
    selectors: { root: 'status-card', content: 'status-value' },
    steps: [{ action: 'text', element: 'getContent', expected: 'Ativo' }]
  }] }, {}, { destination: dir });
  const catalog = JSON.parse(fs.readFileSync(path.join(dir, 'scenarios.json')));
  const scenario = JSON.parse(fs.readFileSync(path.join(dir, 'cases/status.json')));
  const spec = fs.readFileSync(path.join(dir, 'specs/status.spec.js'), 'utf8');
  assert.deepEqual(catalog[0].appContexts, ['SalesApp', 'OpsApp']);
  assert.deepEqual(scenario.routes, { SalesApp: '/lightning/app/SalesAppId', OpsApp: '/lightning/app/OpsAppId' });
  assert.deepEqual(scenario.appContexts, ['SalesApp', 'OpsApp']);
  assert.match(spec, /for \(const appContext of contexts\)/);
});
test('Page Object gerado com plano compila no UTAM', t => {
  const dir = temp(t);
  for (const p of ['package.json', 'bin', 'lib', 'templates', 'utam.project.example.json', 'scenarios.json', 'utam.config.js'])
    fs.cpSync(path.join(root, p), path.join(dir, p), { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  const plan = path.join(root, 'examples/plans/transition.json');
  const generated = spawnSync(process.execPath, [path.join(dir, 'bin/utam-kit.js'), 'generate',
    '--name', 'advance', '--route', '/lightning/o/Account/list', '--root-selector', 'main',
    '--content-selector', 'h1', '--kind', 'transition', '--plan', plan], { encoding: 'utf8' });
  assert.equal(generated.status, 0, generated.stderr);
  const compiled = spawnSync(process.execPath, [path.join(root, 'node_modules/utam/bin/utam.js'), '-c', 'utam.config.js'], { cwd: dir, encoding: 'utf8' });
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'pageObjects/advance.js')));
});
