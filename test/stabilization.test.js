const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// Evidence is on by default outside CI; these tests count browser calls, so they turn it off.
process.env.UTAM_EVIDENCE = '0';
const { execFileSync } = require('node:child_process');
const { build } = require('../lib/build');
const { plan } = require('../lib/intake');
const { changed } = require('../lib/changed');
const { select } = require('../lib/selection');
const { clean } = require('../lib/sanitize');

function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-stabilize-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function environment(t, entries) {
  for (const [key, value] of Object.entries(entries)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
}

const rule = { id: 'panel', kind: 'text', authority: 'user', source: 'Decisão registrada', action: 'abrir', expected: 'Ativo',
  route: '/lightning/o/Account/list', selectors: { root: 'main', content: 'h1' } };
const text = { action: 'text', expected: 'Ativo', element: 'getContent' };
const click = { action: 'click', element: 'getSave' };
test('contrato rejeita resultados divergentes e verificações anteriores à ação', t => {
  const destination = project(t);
  function generate(fields) {
    return build({ scope: 'conta', mode: 'generate', rules: [{ ...rule, ...fields }] }, {}, { destination });
  }
  assert.throws(() => generate({ steps: [{ ...text, expected: 'Inativo' }] }), /passo 1/);
  assert.throws(() => generate({ pattern: 'text', bindings: { expected: 'Inativo', element: 'getContent' } }), /diverge/);
  assert.throws(() => generate({ kind: 'visibility', condition: 'sempre', expected: 'visible',
    steps: [{ action: 'hidden', element: 'getContent' }] }), /diverge/);
  assert.throws(() => generate({ kind: 'transition', from: 'Novo', to: 'Ativo', recordRequired: false,
    steps: [text, click] }), /verificação/);
  const transition = { kind: 'transition', from: 'Novo', to: 'Ativo', recordRequired: false };
  assert.throws(() => generate({ ...transition, steps: [click, text] }), /estado inicial/);
  assert.throws(() => generate({ ...transition, steps: [text, click, text] }), /estado inicial/);
  assert.throws(() => generate({ ...transition, from: undefined, steps: [click, text] }), /Plano incompleto/);
  assert.throws(() => generate({ kind: 'persistence', recordRequired: false,
    steps: [click, text, { action: 'reload' }] }), /verificação/);
  const set = { action: 'set', element: 'getInput', value: 'Ativo' }, reload = { action: 'reload' };
  const absent = { action: 'hidden', element: 'getToast' };
  const saved = { action: 'text', element: 'getToast', expected: 'Salvo.', confirmsSave: true };
  const persistence = { kind: 'persistence', recordRequired: false };
  for (const steps of [[set, click, reload, text], [saved, set, click, reload, text],
    [set, click, { action: 'visible', element: 'getInput' }, reload, text], [set, click, reload, saved, reload, text]])
    assert.throws(() => generate({ ...persistence, steps }), /confirmação de gravação/);
  assert.deepEqual(fs.readdirSync(destination), []);
  generate({ steps: [{ ...text, expected: 'Novo' }, click, text] });
  const catalog = require(path.join(destination, 'scenarios.json'));
  assert.equal(catalog[0].writes, true);
  assert.equal(catalog[0].expected, 'Ativo');
  generate({ id: 'saved', ...persistence, steps: [set, absent, click, saved, reload, text] });
  generate({ id: 'advance', ...transition, steps: [{ ...text, expected: 'Novo' }, click, text] });
  const { verifyCase } = require('../lib/scenario-contract');
  const entry = JSON.parse(fs.readFileSync(path.join(destination, 'scenarios.json'))).find(row => row.id === 'advance');
  assert.equal(entry.from, 'Novo');
  assert.throws(() => verifyCase(entry, { steps: [{ ...text, expected: 'Outro' }, click, text] }), /estado inicial/);
  assert.throws(() => verifyCase({ ...entry, from: undefined }, { steps: [text, click, text] }), /estado inicial/);
});

test('placeholder exclusivo do segundo app exige autorização e estratégia de massa', () => {
  const input = { scope: 'conta', mode: 'execute', orgAlias: 'simulado', rules: [{ ...rule,
    appContexts: ['A', 'B'], routes: { B: '/lightning/r/Account/{{accountId}}/view' } }] };
  const result = plan(input);
  assert.equal(result.ready, false);
  assert.equal(result.scenarios[0].effective.recordRequired, true);
  assert.deepEqual(result.questions.map(q => q.id), ['allowDataWrites']);
  assert.equal(result.tasks.length, 1);
  input.rules[0].routes.C = '/lightning/o/Contact/list';
  assert.throws(() => plan(input), /appContexts/);
});

test('impacto relativo ao projeto aninhado cobre casos, POs, código comum e seleção entre suítes', t => {
  const repo = project(t);
  const projectRoot = path.join(repo, 'consumer');
  const baseDir = path.join(projectRoot, '.utam-kit');
  const cfg = { ...require('../utam.project.example.json'), root: baseDir, baseDir, projectRoot };
  const git = (...args) => execFileSync('git', args, { cwd: repo });
  const put = (name, content = '') => {
    const file = path.resolve(baseDir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  const items = [{ id: 'a', spec: 'specs/a.smoke.spec.js', dependencies: ['**/shared.js'] },
    { id: 'b', spec: 'specs/b.spec.js', dependencies: ['**/shared.js'] }];
  put('scenarios.json', JSON.stringify(items));
  for (const row of items) put(row.spec);
  put('cases/b.json');
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Local', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'base');
  put('cases/b.json', 'updated');
  assert.deepEqual(changed(cfg).scenarios, ['b']);
  put('src/a.utam.json');
  const impact = changed(cfg);
  assert.deepEqual(impact.scenarios, ['a', 'b']);
  assert.equal(impact.complete, true);
  assert.deepEqual(select(cfg, { ids: ['b'] }).selected, ['b']);
  assert.deepEqual(select(cfg, { ids: impact.scenarios }).selected, ['a', 'b']);
  assert.deepEqual(select(cfg, { ids: impact.scenarios, suite: 'smoke' }).excluded, ['b']);
  assert.throws(() => select(cfg, { ids: ['b'], suite: 'smoke' }), /Excluídos/);
  put('../shared.js');
  put('lib/helper.js');
  put('../permissionsets/Unknown.permissionset-meta.xml');
  put('README.md');
  const next = changed(cfg);
  assert.equal(next.complete, false);
  assert.equal(next.unmapped.length, 1);
  assert.deepEqual(next.reasons.find(row => row.file.endsWith('helper.js')).ids, ['a', 'b']);
  assert.deepEqual(next.reasons.find(row => row.file === 'shared.js').ids, ['a', 'b']);
  assert.deepEqual(next.ignored, ['.utam-kit/README.md']);
  git('add', '.');
  git('-c', 'user.name=Local', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'next');
  fs.renameSync(path.join(baseDir, 'cases/b.json'), path.join(baseDir, 'cases/renamed.json'));
  const renamed = changed(cfg);
  assert.deepEqual(renamed.scenarios, ['b']);
  assert.deepEqual(renamed.unmapped, ['.utam-kit/cases/renamed.json']);
  fs.rmSync(path.join(baseDir, 'cases/renamed.json'));
  assert.deepEqual(changed(cfg).scenarios, ['b']);
  for (const name of ['fixtures/factory.js', 'wdio.conf.js', 'scenarios.json']) {
    put('cases/b.json', 'updated');
    put(name, name.endsWith('.json') ? JSON.stringify(items) + ' ' : '// alterado');
    assert.deepEqual(changed(cfg).scenarios, ['a', 'b'], name);
  }
  assert.equal(select(cfg, { suite: 'regression', spec: 'specs/b.spec.js' }).files.length, 1);
});

function isolated(t) {
  const dir = project(t);
  fs.cpSync(path.resolve(__dirname, '../lib'), path.join(dir, 'lib'), { recursive: true });
  const stateFile = path.join(dir, 'state.json');
  const save = state => fs.writeFileSync(stateFile, JSON.stringify(state));
  const state = () => JSON.parse(fs.readFileSync(stateFile));
  const orgId = '00D000000000001AAA';
  save({ orgId, sandbox: true, counter: 0, records: {} });
  require('./posix')(t);
  fs.copyFileSync(path.join(__dirname, 'fake-sf.js'), path.join(dir, 'sf'));
  fs.chmodSync(path.join(dir, 'sf'), 0o755);
  environment(t, { NODE_OPTIONS: require('./posix').restStub, PATH: dir + path.delimiter + path.dirname(process.execPath), FAKE_SF_STATE: stateFile,
    UTAM_ORG_ID: orgId, UTAM_EXECUTION_ID: 'a'.repeat(24) });
  const load = name => require(path.join(dir, 'lib', name));
  const cfg = { baseDir: dir, orgAlias: 'simulated', fixtureFactory: 'factory.js', allowDataWrites: true };
  return { dir, save, state, load, cfg };
}

test('resposta perdida mantém intenção e permite reconciliar somente lote identificado', t => {
  const { dir, save, state, load, cfg } = isolated(t);
  const fixtures = load('fixtures');
  fs.writeFileSync(path.join(dir, 'factory.js'), "exports.create = c => ({ id: c.create('Account', {Name:c.run}) });");
  save({ ...state(), lostResponse: true });
  let run;
  assert.throws(() => fixtures.start(cfg, {}), error => {
    run = error.fixtureRun;
    return error.recoveryRequired;
  });
  const manifest = fixtures.fileFor(run);
  assert.equal(JSON.parse(fs.readFileSync(manifest)).intent.markerField, 'Name');
  const data = state();
  data.lostResponse = false;
  const extra = '001000000000010AAA';
  data.records[extra] = { attributes: { type: 'Account' }, Name: run };
  save(data);
  assert.throws(() => fixtures.cleanup(cfg, run), /incerto/);
  assert.equal(Object.keys(state().records).length, 2);
  data.records[extra].Name = 'unrelated';
  save(data);
  fixtures.cleanup(cfg, run);
  assert.deepEqual(Object.keys(state().records), [extra]);
  assert.equal(fs.existsSync(manifest), false);
});

test('retomada aceita pai já limpo após falha do lote seguinte', t => {
  const { dir, save, state, load, cfg } = isolated(t);
  const fixtures = load('fixtures');
  fs.writeFileSync(path.join(dir, 'factory.js'), "exports.create = c => { c.create('Contact',{LastName:c.run});" +
    "const id=c.create('Account',{Name:c.run}); return {cleanupRelations:[{parentIds:[id],object:'Opportunity'," +
    "parentField:'AccountId',markerField:'Tag__c'}]}; };");
  const { run } = fixtures.start(cfg, {});
  save({ ...state(), failDelete: 'Contact' });
  assert.throws(() => fixtures.cleanup(cfg, run), /REST/);
  const partial = JSON.parse(fs.readFileSync(fixtures.fileFor(run)));
  assert.equal(partial.owned.length, 2);
  assert.equal(partial.records.length, 1);
  save({ ...state(), failDelete: null });
  fixtures.cleanup(cfg, run);
  assert.deepEqual(state().records, {});
});

test('retomada após resposta perdida na exclusão e manifesto antigo preserva terceiros', t => {
  const { dir, save, state, load, cfg } = isolated(t);
  const fixtures = load('fixtures');
  fs.writeFileSync(path.join(dir, 'factory.js'), "exports.create = c => { const id = c.create('Account',{Name:c.run});" +
    "return {cleanupRelations:[{parentIds:[id],object:'Opportunity',parentField:'AccountId',markerField:'Tag__c'}]}; };");
  const { run } = fixtures.start(cfg, {});
  const file = fixtures.fileFor(run);
  const { owned, cleanupRelations, ...legacy } = JSON.parse(fs.readFileSync(file));
  fs.writeFileSync(file, JSON.stringify(legacy));
  const outside = '006000000000999AAA';
  const records = state().records;
  records[outside] = { attributes: { type: 'Opportunity' }, AccountId: legacy.records[0].id };
  save({ ...state(), records });
  assert.throws(() => fixtures.cleanup(cfg, run), /propriedade/);
  records[outside].AccountId = '001000000009999AAA';
  save({ ...state(), records, lostResponse: true, failQueryAll: true });
  // A exclusão ocorreu, mas nem a resposta nem a conferência chegaram.
  assert.throws(() => fixtures.cleanup(cfg, run), /REST/);
  assert.equal(JSON.parse(fs.readFileSync(file)).records.length, 1);
  assert.deepEqual(Object.keys(state().records), [outside]);
  save({ ...state(), lostResponse: false, failQueryAll: false });
  fixtures.cleanup(cfg, run);
  assert.deepEqual(Object.keys(state().records), [outside]);
  assert.equal(fs.existsSync(file), false);
});

test('falha ao gravar o manifesto depois do DML mantém a intenção para reconciliar', t => {
  const { dir, state, load, cfg } = isolated(t);
  const fixtures = load('fixtures');
  fs.writeFileSync(path.join(dir, 'factory.js'), "exports.create = c => ({ id: c.create('Account', {Name:c.run}) });");
  const rename = fs.renameSync;
  t.after(() => { fs.renameSync = rename; });
  fs.renameSync = (from, to) => {
    if (Object.keys(state().records).length) throw new Error('disco indisponível');
    return rename(from, to);
  };
  let failure;
  assert.throws(() => fixtures.start(cfg, {}), error => { failure = error; return /disco/.test(error.message); });
  fs.renameSync = rename;
  assert.equal(failure.recoveryRequired, true);
  assert.equal(JSON.parse(fs.readFileSync(fixtures.fileFor(failure.fixtureRun))).intent.count, 1);
  fixtures.cleanup(cfg, failure.fixtureRun);
  assert.deepEqual(state().records, {});
});

test('limpeza recusa raiz externa e aceita relações repetidas', t => {
  const { dir, save, state, load, cfg } = isolated(t);
  const fixtures = load('fixtures');
  fs.writeFileSync(path.join(dir, 'factory.js'), "exports.create = c => { const id = c.create('Account',{Name:c.run});" +
    "const relation = {parentIds:[id],object:'Opportunity',parentField:'AccountId',markerField:'Tag__c'};" +
    "return {cleanupRelations:[relation, relation]}; };");
  const { run } = fixtures.start(cfg, {});
  const file = fixtures.fileFor(run), ledger = JSON.parse(fs.readFileSync(file));
  const records = state().records, parent = ledger.records[0].id;
  records['006000000000001AAA'] = { attributes: { type: 'Opportunity' }, AccountId: parent, Tag__c: run };
  save({ ...state(), records });
  const external = structuredClone(ledger);
  external.cleanupRelations[0].parentIds = ['001000000009999AAA'];
  fs.writeFileSync(file, JSON.stringify(external));
  assert.throws(() => fixtures.cleanup(cfg, run), /pais do manifesto/);
  assert.equal(Object.keys(state().records).length, 2);
  fs.writeFileSync(file, JSON.stringify(ledger));
  fixtures.cleanup(cfg, run);
  assert.deepEqual(state().records, {});
});

test('cenário gerado em kit aninhado com catálogo próprio entra no impacto do projeto', t => {
  const projectRoot = project(t), baseDir = path.join(projectRoot, '.utam-kit');
  fs.mkdirSync(baseDir);
  const cfg = { ...require('../utam.project.example.json'), root: baseDir, baseDir, projectRoot,
    scenarioCatalog: 'catalog/own.json' };
  const git = (...args) => execFileSync('git', args, { cwd: projectRoot });
  build({ scope: 'conta', mode: 'generate', rules: ['one', 'two'].map(id => ({ ...rule, id })) }, {},
    { cfg, destination: baseDir });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Local', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'base');
  fs.appendFileSync(path.join(baseDir, 'src/two.utam.json'), '\n');
  const impact = changed(cfg);
  assert.deepEqual(impact.scenarios, ['two']);
  assert.deepEqual(select(cfg, { ids: impact.scenarios }).selected, ['two']);
});

test('limpeza por pai sintético percorre filhos e preserva outras contas', t => {
  const { dir, save, state, load, cfg } = isolated(t);
  const fixtures = load('fixtures');
  fs.writeFileSync(path.join(dir, 'factory.js'), "exports.create=c=>{const id=c.create('Account',{Name:c.run});" +
    "return {cleanupRelations:[{object:'Opportunity',parentField:'AccountId',ownership:'parent',parentIds:[id]," +
    "children:[{object:'OpportunityLineItem',parentField:'OpportunityId',ownership:'parent'}]}]};};");
  const { run, dataFile } = fixtures.start(cfg, {});
  const parent = JSON.parse(fs.readFileSync(dataFile)).cleanupRelations[0].parentIds[0];
  const data = state(), opp = '006000000000001AAA', item = '00k000000000001AAA';
  const other = '006000000000999AAA';
  const CreatedDate = '2026-01-02T00:00:00.000+0000', older = '2025-12-31T00:00:00.000+0000';
  data.records[opp] = { attributes: { type: 'Opportunity' }, AccountId: parent, CreatedDate };
  data.records[item] = { attributes: { type: 'OpportunityLineItem' }, OpportunityId: opp, CreatedDate };
  data.records[other] = { attributes: { type: 'Opportunity' }, AccountId: '001000000009999AAA' };
  // Um registro anterior reassociado ao pai sintético, em qualquer nível, preserva a árvore inteira.
  for (const [id, row] of [['006000000000777AAA', { attributes: { type: 'Opportunity' }, AccountId: parent }],
    ['00k000000000777AAA', { attributes: { type: 'OpportunityLineItem' }, OpportunityId: opp }]]) {
    for (const date of [older, undefined]) {
      save({ ...data, records: { ...data.records, [id]: { ...row, CreatedDate: date } } });
      const before = state().records;
      assert.throws(() => fixtures.cleanup(cfg, run), /propriedade/);
      assert.deepEqual(state().records, before);
    }
  }
  save(data);
  fixtures.cleanup(cfg, run);
  assert.deepEqual(Object.keys(state().records), [other]);
});

test('persona com loginAs usa a sessão padrão, exige usuário ativo e abre a tela pelo Login As', t => {
  const { cfg, save, state, load } = isolated(t);
  const salesforce = load('salesforce'), { checkScenario } = load('access');
  cfg.fixtureFactory = null;
  const personas = { especialista: { username: 'teste.seguros@example.invalid', loginAs: true }, inativa: { username: 'saiu@example.invalid', loginAs: true } };
  save({ ...state(), sandbox: true, username: 'admin@example.invalid', records: {
    '005000000000001AAA': { attributes: { type: 'User' }, Username: 'teste.seguros@example.invalid', IsActive: true },
    '005000000000002AAA': { attributes: { type: 'User' }, Username: 'saiu@example.invalid', IsActive: false } } });
  const session = salesforce.sessionFor({ ...cfg, personas }, { persona: 'especialista' });
  assert.equal(session.orgAlias, cfg.orgAlias);
  assert.deepEqual(session.loginAs, { persona: 'especialista', username: 'teste.seguros@example.invalid' });
  // The default session is the admin: with Login As that is expected, not a mismatch.
  checkScenario({ ...cfg, personas }, { persona: 'especialista' });
  assert.throws(() => checkScenario({ ...cfg, personas }, { persona: 'inativa' }), /inexistente ou inativo/);
  assert.equal(salesforce.userIdOf(cfg.orgAlias, 'teste.seguros@example.invalid'), '005000000000001AAA');
  assert.match(salesforce.loginAsUrl(cfg.orgAlias, '00D000000000001AAA', '005000000000001AAA', '/lightning/o/Opportunity/home'), /^https:/);
  assert.throws(() => salesforce.loginAsUrl(cfg.orgAlias, '00D000000000001AAA', '005000000000001AAA', 'https://x'), /Rota/);
  assert.throws(() => salesforce.loginAsUrl(cfg.orgAlias, '00D000000000001AAA', "005' OR 1=1", '/lightning/o/Opportunity/home'), /usuário válido/);
  assert.throws(() => salesforce.userIdOf(cfg.orgAlias, "x' OR Username != '"), /username/);
});

test('controle bloqueia ambiente, persona e escrita da UI antes da execução', t => {
  const { cfg, save, state, load } = isolated(t);
  const { preflight, checkScenario } = load('access');
  cfg.fixtureFactory = null;
  save({ ...state(), sandbox: false });
  assert.throws(() => preflight(cfg, { files: [], expected: [] }), /sandbox/);
  save({ ...state(), sandbox: true, username: 'other' });
  assert.throws(() => checkScenario({ ...cfg, personas: { test: 'someone' } }, { persona: 'test' }), /persona/);
  assert.throws(() => checkScenario(cfg, { steps: [click] }), /allowUiWrites/);
  checkScenario(cfg, { steps: [text] });
  const { config } = load('config');
  const settings = path.join(cfg.baseDir, 'utam.project.json');
  environment(t, { UTAM_PROJECT_CONFIG: settings, SF_ORG_ALIAS: 'outro' });
  const stored = { suites: {}, orgAlias: 'simulated' };
  fs.writeFileSync(settings, JSON.stringify({ ...stored, allowUiWrites: true }));
  assert.throws(() => config(), /Alias de escrita/);
  fs.writeFileSync(settings, JSON.stringify(stored));
  assert.equal(config().orgAlias, 'outro');
  assert.throws(() => preflight({ ...cfg, expectedOrgId: '00D000000000009AAA' }, { files: [], expected: [] }), /identidade/);
  checkScenario({ ...cfg, allowUiWrites: true }, { steps: [click] });
});

test('relatórios isolam execuções, retentativas, pendências, falha de limpeza e interrupção', t => {
  const { load } = isolated(t);
  const reports = load('report');
  const run = process.env.UTAM_EXECUTION_ID, next = 'b'.repeat(24);
  const catalog = [{ id: 'status' }];
  reports.begin({}, run, catalog);
  reports.begin({}, next, catalog);
  reports.event({ title: '[status]' }, { passed: true });
  reports.event({ title: '[status]' }, { error: new Error('session not created') });
  const report = reports.finish({}, 1, catalog, 'completed');
  assert.equal(report.status, 'infrastructure-error');
  assert.equal(report.coverage.passed, 0);
  assert.equal(report.attempts.length, 2);
  assert.equal(reports.read().run, next);
  assert.equal(reports.reconcile(next, 1).status, 'infrastructure-error');
  process.env.UTAM_EXECUTION_ID = 'c'.repeat(24);
  reports.event({ title: '[status][A] aprovado' }, { passed: true });
  const incomplete = reports.finish({}, 0, [{ id: 'status', appContexts: ['A', 'B'] }], 'not-required');
  assert.equal(incomplete.status, 'incomplete');
  assert.equal(incomplete.exitCode, 1);
  assert.deepEqual(incomplete.coverage.unobserved, ['status@B']);
  assert.equal(incomplete.counts.pending, 1);
  assert.equal(reports.finish({}, 0, catalog, 'failed').status, 'cleanup-failed');
});

test('evidências removem URLs, cabeçalhos, cookies, IDs e e-mails em todas as saídas', t => {
  const { load } = isolated(t);
  const reports = load('report');
  reports.begin({}, process.env.UTAM_EXECUTION_ID);
  const output = [];
  const live = load('live-log').create({ writeLine: line => output.push(line) });
  const secret = /FAKE_SECRET|006000000000001AAA/;
  for (const input of ['https://example.invalid/?sid=FAKE_SECRET', 'Cookie: sid=FAKE_SECRET',
    'Authorization: Bearer FAKE_SECRET', 'Bearer FAKE_SECRET', 'FAKE_SECRET@example.invalid', '006000000000001AAA']) {
    assert.doesNotMatch(clean(input), secret);
    live.emit('scenario-start', { title: input });
    reports.event({ title: '[check] ' + input }, { error: new Error(input) });
  }
  const result = reports.finish({}, 1, [{ id: 'check' }], 'not-required');
  assert.doesNotMatch(JSON.stringify(result) + load('html').render(result) + output.join(''), secret);
  for (const dir of [reports.dir, load('live-log').defaultDir]) {
    assert.doesNotMatch(fs.readFileSync(path.join(dir, result.run + '.jsonl'), 'utf8'), secret);
  }
});

test('executor confere o app observado e preserva a origem das falhas de espera', async t => {
  const { dir, cfg, load } = isolated(t);
  const { execute, takeObservedApp } = load('scenario-runner');
  const scenario = { ...rule, scenarioId: 'panel', steps: [text], appContexts: ['A', 'B'], appContext: 'A' };
  cfg.appObserver = 'observe.js';
  fs.writeFileSync(path.join(dir, cfg.appObserver), 'module.exports = ({page}) => page.activeApp;');
  const page = { activeApp: 'A', getContent: () => ({ getText: () => 'Ativo' }) };
  global.utam = { load: () => page };
  global.browser = {
    url() {},
    async waitUntil(check, options) {
      try { if (await check()) return; } catch { /* simular WDIO encapsulando erro */ }
      throw new Error(options.timeoutMsg);
    }
  };
  t.after(() => { delete global.browser; delete global.utam; });
  await execute(cfg, {}, scenario);
  assert.equal(takeObservedApp(), 'A');
  await assert.rejects(execute(cfg, {}, { ...scenario, appContext: 'B' }), /App ativo/);
  assert.equal(takeObservedApp(), 'A');
  for (const [message, category] of [['invalid session id', 'infrastructure'], ['stale element', 'test'], ['invalid selector', 'test'], ["Can't find element with locator 'main'", 'test'],
    ['ECONNREFUSED', 'infrastructure'], ['desconhecido', 'unknown']]) {
    page.getContent = () => { throw new Error(message); };
    await assert.rejects(execute(cfg, {}, scenario), error =>
      error.category === category && error.message.includes(message) && error.message.includes('Passo 1'));
  }
  page.getContent = () => null;
  await assert.rejects(execute(cfg, {}, scenario), error => error.category === 'test' && /Elemento ausente/.test(error.message));
  page.getContent = () => ({ getText: () => 'VALOR_PRIVADO' });
  await assert.rejects(execute(cfg, {}, scenario), error =>
    error.category === 'application-candidate' && !error.message.includes('VALOR_PRIVADO'));
  page.getContent = () => null;
  await assert.rejects(execute(cfg, {}, { ...scenario, steps: [{ action: 'visible', element: 'getContent' }] }),
    error => error.category === 'element-not-found');
  page.getContent = () => ({ isVisible: () => false });
  await assert.rejects(execute(cfg, {}, { ...scenario, steps: [{ action: 'visible', element: 'getContent' }] }),
    error => error.category === 'application-candidate');
  global.browser.url = url => { throw new Error(url); };
  await assert.rejects(execute(cfg, {}, scenario), error =>
    error.category === 'infrastructure' && !error.message.includes('FAKE_NAVIGATION'));
});

test('oculto só é aprovado quando o mesmo método aparece visível na execução', async t => {
  const { dir, cfg, load } = isolated(t);
  const { execute } = load('scenario-runner');
  const reports = load('report');
  global.browser = { url() {}, async waitUntil(check) { if (!await check()) throw new Error('timeout'); } };
  t.after(() => { delete global.browser; delete global.utam; });
  const pageFile = name => {
    fs.writeFileSync(path.join(dir, name), 'module.exports = class Panel {};');
    return require(path.join(dir, name));
  };
  const Page = pageFile('panel.js'), Other = pageFile('other.js');
  const catalog = [{ id: 'absent' }, { id: 'control' }];
  const element = visible => ({ isVisible: () => visible, getText: () => 'Ativo' });
  let run = 0;
  async function check(rows) {
    process.env.UTAM_EXECUTION_ID = (++run).toString(16).padStart(24, '0');
    reports.begin({}, process.env.UTAM_EXECUTION_ID, catalog);
    for (const [id, page, steps, found] of rows) {
      global.utam = { load: () => ({ getContent: () => found }) };
      await execute(cfg, page, { ...rule, scenarioId: id, steps });
      reports.event({ title: '[' + id + ']' }, { passed: true });
    }
    return reports.finish({}, 0, catalog.slice(0, rows.length), 'not-required');
  }
  const hidden = [{ action: 'hidden', element: 'getContent' }], visible = [{ action: 'visible', element: 'getContent' }];
  const alone = await check([['absent', Page, hidden, null]]);
  assert.equal(alone.status, 'incomplete');
  assert.equal(alone.exitCode, 1);
  assert.equal(alone.coverage.passed, 0);
  assert.match(reports.failures(alone).pending[0].error, /panel\.js#getContent/);
  assert.match(load('html').render(alone), /controle positivo/);
  assert.equal((await check([['absent', Page, hidden, element(false)]])).status, 'incomplete');
  assert.equal((await check([['absent', Page, hidden, null], ['control', Other, visible, element(true)]])).status, 'incomplete');
  assert.equal((await check([['absent', Page, hidden, null], ['control', Page, visible, element(true)]])).status, 'passed');
  assert.equal((await check([['absent', Page, hidden, null], ['control', Page, [text], element(true)]])).status, 'passed');
});

test('oculto em outra tela exige elemento visível no mesmo nível do Page Object', async t => {
  const { dir, cfg, load } = isolated(t);
  const { execute } = load('scenario-runner');
  const reports = load('report');
  for (const folder of ['src', 'pageObjects']) fs.mkdirSync(path.join(dir, folder));
  fs.writeFileSync(path.join(dir, 'src/home.utam.json'), JSON.stringify({ root: true, elements: [
    { name: 'card' }, { name: 'title' }, { name: 'region', elements: [{ name: 'greeting' }] }],
    shadow: { elements: [{ name: 'inner' }] } }));
  fs.writeFileSync(path.join(dir, 'pageObjects/home.js'), 'module.exports = class Home {};');
  const Page = require(path.join(dir, 'pageObjects/home.js'));
  global.browser = { url() {}, async waitUntil(check) { if (!await check()) throw new Error('timeout'); } };
  t.after(() => { delete global.browser; delete global.utam; });
  const on = { isVisible: () => true };
  const catalog = [{ id: 'shown' }, { id: 'absent' }];
  const card = { action: 'visible', element: 'getCard' }, gone = { action: 'hidden', element: 'getCard' };
  let run = 0;
  async function check(steps, control = true, route = '/lightning/n/Other') {
    process.env.UTAM_EXECUTION_ID = (++run).toString(16).padStart(24, 'a');
    const rows = [['absent', route, steps, { getCard: () => null, getTitle: () => on, getGreeting: () => on, getInner: () => on }],
      ...(control ? [['shown', '/lightning/page/home', [card], { getCard: () => on }]] : [])];
    for (const [id, target, list, page] of rows) {
      global.utam = { load: () => page };
      reports.begin({}, process.env.UTAM_EXECUTION_ID, catalog);
      await execute(cfg, Page, { route: target, scenarioId: id, steps: list });
      reports.event({ title: '[' + id + ']' }, { passed: true });
    }
    return reports.finish({}, 0, catalog.slice(control ? 0 : 1), 'not-required');
  }
  for (const element of [null, 'getGreeting', 'getInner']) {
    const result = await check([...(element ? [{ action: 'visible', element }] : []), gone]);
    assert.equal(result.status, 'incomplete', String(element));
    assert.match(reports.failures(result).pending[0].error, /alcance/);
  }
  const title = { action: 'visible', element: 'getTitle' };
  assert.equal((await check([title, gone])).status, 'passed');
  assert.match(reports.failures(await check([title, gone], false)).pending[0].error, /controle positivo/);
  assert.equal((await check([gone], true, '/lightning/page/home')).status, 'passed');
});

test('ajuste de Shadow DOM antecede cada comando e ações esperam o elemento', async t => {
  const { dir, cfg, load } = isolated(t);
  const { execute, alignShadowRoot } = load('scenario-runner');
  const { runInNewContext } = require('node:vm');
  let tab, loads = 0;
  // A new page restores the constructor saved by ChromeDriver, as in a real load.
  const open = () => { loads++; tab = { cdc_abc_ShadowRoot: class {}, ShadowRoot: class {} }; tab.window = tab; };
  const usable = () => { if (tab.cdc_abc_ShadowRoot !== tab.ShadowRoot) throw new Error('stale element not found in the current frame'); };
  global.browser = { url: open, refresh: open, execute: async script => runInNewContext('(' + script + ')()', tab),
    async waitUntil(check, options) {
      for (let i = 0; i < 4; i++) { try { if (await check()) return; } catch { /* repetir */ } }
      throw new Error(options.timeoutMsg);
    } };
  t.after(() => { delete global.browser; delete global.utam; });
  let attempts = 0, typed;
  const element = { isVisible: () => true, getText: () => { usable(); return 'Ativo'; }, setText: value => { usable(); typed = value; } };
  global.utam = { load: () => ({ getContent: () => element, getInput: () => ++attempts < 3 ? null : element, getNever: () => null,
    getCovered: () => ({ isVisible: () => false }) }) };
  cfg.allowUiWrites = true;
  cfg.appObserver = 'observe.js';
  fs.writeFileSync(path.join(dir, 'observe.js'), "module.exports = async ({ page, browser, alignShadowRoot }) => " +
    "{ if (!await alignShadowRoot(browser)) throw new Error('sem ajuste'); return page.getContent().getText() === 'Ativo' && 'A'; };");
  const scenario = { route: rule.route, scenarioId: 'panel' };
  await execute(cfg, {}, { ...scenario, appContexts: ['A'], appContext: 'A',
    steps: [{ action: 'set', element: 'getInput', value: 'x' }, { action: 'reload' }, text] });
  assert.equal(typed, 'x');
  assert.equal(loads, 2);
  assert.equal(attempts, 3);
  await assert.rejects(execute(cfg, {}, { ...scenario, steps: [{ action: 'click', element: 'getNever' }, text] }), /Elemento ausente/);
  await assert.rejects(execute(cfg, {}, { ...scenario, steps: [{ action: 'click', element: 'getCovered' }, text] }),
    error => error.category === 'test' && /não visível/.test(error.message));
  global.browser.execute = async () => { throw new Error('sem suporte'); };
  assert.equal(await alignShadowRoot(global.browser), false);
  await assert.rejects(execute(cfg, {}, { ...scenario, steps: [text] }), /ajuste de Shadow DOM do ChromeDriver indisponível/);
});

test('oito modelos geram passos verificáveis e exigem bindings completos', () => {
  const { executable } = require('../lib/scenario-contract');
  const bindings = { element: 'getContent', expected: 'ok', visibility: 'visible', input: 'getInput',
    value: 'sintético', save: 'getSave', error: 'getError', output: 'getOutput', action: 'getAction',
    status: 'getStatus', from: 'novo', success: 'getSuccess', message: 'Salvo.', persona: 'reader',
    object: 'Account', record: 'accountId', field: 'Name',
    invalid: 'errado', saved: 'sintético', previous: 'antes', marker: 'getMarker', trigger: 'getTrigger' };
  for (const [name, { plan }] of Object.entries(require('../lib/patterns').catalog())) {
    const values = name === 'persistenceRecord' ? { ...bindings, value: bindings.expected } : bindings;
    const scenario = { id: 'model', kind: plan.kind || name, effective: { route: rule.route, pattern: name, bindings: values } };
    const { steps } = executable(scenario);
    assert.ok(steps.length);
    scenario.effective.bindings = {};
    assert.throws(() => executable(scenario), /Binding ausente/);
  }
});

test('generate e generate-plan produzem o mesmo caso e spec para entradas equivalentes', t => {
  const { writeScenarios } = require('../lib/build');
  const viaPlan = project(t), direct = project(t);
  const fields = { route: rule.route, selectors: rule.selectors, suite: 'smoke', component: 'panel',
    pattern: 'transition', bindings: { status: 'getContent', from: 'Novo', action: 'getSave', expected: 'Ativo' } };
  build({ scope: 'conta', mode: 'generate', rules: [{ ...rule, ...fields, kind: 'transition', from: 'Novo', to: 'Ativo',
    recordRequired: false }] }, {}, { destination: viaPlan });
  writeScenarios([{ id: 'panel', kind: 'transition', source: rule.source,
    effective: { ...fields, expected: 'Ativo', from: 'Novo' } }], { destination: direct, direct: true });
  for (const file of ['specs/panel.smoke.spec.js', 'src/panel.utam.json', 'cases/panel.json'])
    assert.deepEqual(...[viaPlan, direct].map(dir => {
      const text = fs.readFileSync(path.join(dir, file), 'utf8');
      return file.endsWith('.json') ? JSON.parse(text) : text;
    }), file);
});

test('sem marcador a resposta perdida exige reconciliação assistida', t => {
  const { dir, save, state, load, cfg } = isolated(t);
  const fixtures = load('fixtures');
  fs.writeFileSync(path.join(dir, 'factory.js'), "exports.create = c => ({id:c.create('Account',{Name:'sintético'})});");
  save({ ...state(), lostResponse: true });
  assert.throws(() => fixtures.start(cfg, {}), /sem confirmação persistida/);
  const run = 'utam-' + process.env.UTAM_EXECUTION_ID;
  assert.throws(() => fixtures.cleanup(cfg, run), /manual/);
  assert.ok(fs.existsSync(fixtures.fileFor(run)));
  assert.equal(Object.keys(state().records).length, 1);
});

test('autorização de interface é distinta da autorização de massa', () => {
  const input = { scope: 'conta', mode: 'execute', orgAlias: 'simulado', allowDataWrites: true,
    rules: [{ ...rule, steps: [click, text] }] };
  assert.deepEqual(plan(input).questions.map(q => q.id), ['allowUiWrites']);
  const declined = plan(input, { allowUiWrites: false });
  assert.equal(declined.ready, false);
  assert.deepEqual(declined.unresolved.map(q => q.id), ['allowUiWrites']);
  assert.equal(plan(input, { allowUiWrites: true }).ready, true);
});

// Gera pelos dois caminhos e confere o mesmo caso antes da execução.
function everyPath(t, fields, message) {
  const { writeScenarios } = require('../lib/build');
  const { verifyCase } = require('../lib/scenario-contract');
  const base = { ...rule, recordRequired: false, ...fields };
  const viaPlan = () => build({ scope: 'conta', mode: 'generate', fixtureStrategy: 'fixtures/own.js', rules: [base] }, {}, { destination: project(t) });
  const direct = () => writeScenarios([{ id: base.id, kind: base.kind, source: base.source,
    effective: { ...base, suite: 'regression', component: 'panel' } }], { destination: project(t), direct: true });
  const stored = () => verifyCase({ id: base.id, kind: base.kind, expected: base.expected, from: base.from },
    { kind: base.kind, steps: base.steps });
  for (const run of [viaPlan, direct, stored]) message ? assert.throws(run, message) : run();
}

test('transição exige a mesma leitura do mesmo elemento antes e depois do clique', t => {
  const transition = { kind: 'transition', from: 'Novo', to: 'Ativo' };
  const other = { action: 'text', element: 'getOther', expected: 'Novo' };
  const before = { ...text, expected: 'Novo' };
  // Falso positivo: outro elemento informa Novo e o status já está Ativo.
  everyPath(t, { ...transition, steps: [other, text, click, text] }, /estado inicial/);
  everyPath(t, { ...transition, steps: [other, click, text] }, /estado inicial/);
  // Vale a última leitura antes do clique, não uma leitura antiga.
  everyPath(t, { ...transition, steps: [before, text, click, text] }, /estado inicial/);
  everyPath(t, { ...transition, steps: [{ ...before, action: 'value' }, click, text] }, /estado inicial/);
  everyPath(t, { ...transition, steps: [{ ...before, expected: 'Outro' }, click, text] }, /estado inicial/);
  everyPath(t, { ...transition, steps: [other, before, click, text] });
  const stage = (attribute, expected) => ({ action: 'attribute', element: 'getCurrentStage', attribute, expected });
  const staged = { kind: 'transition', from: 'Primeira', to: 'Segunda', expected: 'Segunda' };
  everyPath(t, { ...staged, steps: [stage('title', 'Primeira'), click, stage('data-value', 'Segunda')] }, /estado inicial/);
  everyPath(t, { ...staged, steps: [{ action: 'visible', element: 'getDetail' }, stage('data-value', 'Primeira'),
    { action: 'visible', element: 'getNextStep' }, click, stage('data-value', 'Segunda'),
    { action: 'text', element: 'getToastMessage', expected: 'Salvo.' }, { action: 'reload' },
    stage('data-value', 'Segunda')] });
  const { verifyCase } = require('../lib/scenario-contract');
  const seen = action => ({ action, element: 'getPanel' });
  verifyCase({ id: 'panel', kind: 'transition' }, { steps: [seen('hidden'), click, seen('visible')] });
  verifyCase({ id: 'panel', kind: 'transition', from: 'visible' }, { steps: [seen('visible'), click, seen('hidden')] });
  assert.throws(() => verifyCase({ id: 'panel', kind: 'transition' },
    { steps: [seen('hidden'), seen('visible'), click, seen('visible')] }), /estado inicial/);
});

test('persistência exige sinal de gravação declarado entre salvar e a primeira recarga', t => {
  const set = { action: 'set', element: 'getInput', value: 'Ativo' }, reload = { action: 'reload' };
  const persistence = { kind: 'persistence' }, toast = { element: 'getToast' };
  const absent = { action: 'hidden', ...toast };
  const saved = { action: 'text', ...toast, expected: 'Registro salvo.', confirmsSave: true };
  const reject = steps => everyPath(t, { ...persistence, steps }, /confirmação de gravação/);
  reject([set, click, { action: 'visible', element: 'getSave' }, reload, text]);
  reject([set, absent, click, { ...saved, confirmsSave: undefined }, reload, text]);
  reject([set, click, { action: 'visible', element: 'getSave', confirmsSave: true }, reload, text]);
  reject([set, click, { action: 'visible', element: 'getInput', confirmsSave: true }, reload, text]);
  reject([set, click, { ...text, confirmsSave: true }, reload, text]);
  reject([set, click, { action: 'text', element: 'getMirror', expected: 'Ativo', confirmsSave: true }, reload, text]);
  // Um elemento genérico já estava na tela antes de salvar.
  reject([set, click, { action: 'visible', element: 'getHeader', confirmsSave: true }, reload, text]);
  reject([set, { action: 'visible', element: 'getHeader' }, click, { action: 'visible', element: 'getHeader', confirmsSave: true }, reload, text]);
  reject([absent, saved, set, click, reload, text]);
  reject([set, absent, saved, click, reload, text]);
  reject([set, absent, click, reload, saved, reload, text]);
  reject([set, absent, click, reload, saved, text]);
  everyPath(t, { ...persistence, steps: [set, absent, click, saved, reload, text] });
  everyPath(t, { ...persistence, steps: [set, absent, click, { action: 'visible', ...toast, confirmsSave: true }, reload, text] });
  everyPath(t, { ...persistence, steps: [set, absent, click, saved, text] }, /recarga/);
});

test('relações ambíguas bloqueiam a limpeza sem nenhuma exclusão', t => {
  const { dir, save, state, load, cfg } = isolated(t);
  const fixtures = load('fixtures');
  const calls = path.join(dir, 'deletes');
  save({ ...state(), calls });
  const deletes = () => fs.existsSync(calls) ? [...fs.readFileSync(calls, 'utf8').matchAll(/request DELETE (\w+)/g)].map(match => match[1]) : [];
  fs.writeFileSync(path.join(dir, 'factory.js'), "exports.create=c=>{const id=c.create('Account',{Name:c.run});" +
    "return {cleanupRelations:[{object:'Opportunity',parentField:'AccountId',ownership:'parent',parentIds:[id]}]};};");
  const { run } = fixtures.start(cfg, {});
  const file = fixtures.fileFor(run), ledger = JSON.parse(fs.readFileSync(file));
  const parent = ledger.records[0].id, valid = ledger.cleanupRelations[0];
  const CreatedDate = '2026-01-02T00:00:00.000+0000', opp = '006000000000001AAA', item = '00k000000000001AAA';
  save({ ...state(), records: { ...state().records,
    [opp]: { attributes: { type: 'Opportunity' }, AccountId: parent, CreatedDate, Tag__c: 'outro' },
    [item]: { attributes: { type: 'OpportunityLineItem' }, OpportunityId: opp, CreatedDate, Tag__c: 'outro' } } });
  const before = state().records;
  const child = { object: 'OpportunityLineItem', parentField: 'OpportunityId' };
  for (const relations of [
    [{ ...valid, markerField: 'Tag__c' }],
    [{ ...valid, children: [{ ...child, ownership: 'parent', markerField: 'Tag__c' }] }],
    [{ ...valid, ownership: 'outro' }],
    [valid, { ...valid, ownership: undefined, markerField: 'Tag__c' }],
    [{ ...valid, children: [{ ...child, markerField: 'Tag__c' }] }]
  ]) {
    fs.writeFileSync(file, JSON.stringify({ ...ledger, cleanupRelations: relations }));
    assert.throws(() => fixtures.cleanup(cfg, run), /Limpeza bloqueada|Relação de limpeza/, JSON.stringify(relations));
    assert.deepEqual(deletes(), []);
    assert.deepEqual(state().records, before);
    assert.equal(JSON.parse(fs.readFileSync(file)).records.length, 1);
  }
  // A retomada com o vínculo válido conclui a mesma execução.
  fs.writeFileSync(file, JSON.stringify({ ...ledger, cleanupRelations: [{ ...valid, children: [{ ...child, ownership: 'parent' }] }] }));
  fixtures.cleanup(cfg, run);
  assert.deepEqual(state().records, {});
  assert.deepEqual(deletes(), ['OpportunityLineItem', 'Opportunity', 'Account']);
  assert.equal(fs.existsSync(file), false);
});

test('impacto cobre kit e piloto fora do projeto ou registra a lacuna', t => {
  const area = project(t), at = name => path.join(area, name);
  const git = (name, ...args) => execFileSync('git', ['-c', 'user.name=Local', '-c', 'user.email=test@example.invalid', ...args], { cwd: at(name) });
  const put = (name, content = '') => { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), content); };
  const commit = name => { git(name, 'init', '-q'); git(name, 'add', '.'); git(name, 'commit', '-qm', 'base'); };
  put('projeto/classes/A.cls', 'base');
  commit('projeto');
  put('piloto/utam.project.json', '{}');
  put('piloto/scenarios.json', JSON.stringify([{ id: 'a', spec: 'specs/a.spec.js' }, { id: 'b', spec: 'specs/b.spec.js' }]));
  put('piloto/specs/a.spec.js', 'base');
  put('piloto/specs/b.spec.js', 'base');
  put('kit/lib/core.js', 'base');
  put('kit/wdio.conf.js', 'base');
  const cfg = { ...require('../utam.project.example.json'), root: at('kit'), baseDir: at('piloto'), projectRoot: at('projeto'),
    configFile: at('piloto/utam.project.json') };
  put('piloto/specs/a.spec.js', 'alterado');
  const blind = changed(cfg);
  assert.equal(blind.complete, false);
  assert.deepEqual(blind.gaps.map(gap => gap.path).sort(), ['../kit', '../piloto']);
  assert.deepEqual(blind.roots.map(root => root.path), ['.']);
  // Com Git próprio, cada pasta usa a sua referência.
  put('piloto/specs/a.spec.js', 'base');
  commit('piloto');
  commit('kit');
  assert.equal(changed(cfg).complete, true);
  assert.deepEqual(changed(cfg).scenarios, []);
  put('piloto/specs/a.spec.js', 'alterado');
  const seen = changed(cfg);
  assert.deepEqual(seen.scenarios, ['a']);
  assert.equal(seen.complete, true);
  assert.deepEqual(seen.files, ['../piloto/specs/a.spec.js']);
  assert.equal(new Set(seen.roots.map(root => root.base)).size, 3);
  put('kit/lib/core.js', 'alterado');
  assert.deepEqual(changed(cfg).scenarios, ['a', 'b']);
  git('kit', 'checkout', '-q', '.');
  // Uma revisão do projeto não identifica a base dos outros repositórios.
  const base = git('projeto', 'rev-parse', 'HEAD').toString().trim();
  assert.equal(changed(cfg, base).complete, false);
  const consumer = git('piloto', 'rev-parse', 'HEAD').toString().trim();
  assert.deepEqual(changed(cfg, base, { consumer, kit: 'HEAD' }).scenarios, ['a']);
  assert.equal(changed(cfg, base, { consumer, kit: 'HEAD' }).complete, true);
  assert.throws(() => changed(cfg, base, { consumer: 'inexistente', kit: 'HEAD' }));
  // Uma entrada ignorada pelo Git também não tem referência.
  git('piloto', 'checkout', '-q', '.');
  put('piloto/.gitignore', 'fixtures/\n');
  put('piloto/fixtures/massa.js');
  git('piloto', 'add', '.'); git('piloto', 'commit', '-qm', 'ignora');
  assert.deepEqual(changed({ ...cfg, fixtureFactory: 'fixtures/massa.js' }).gaps.map(gap => gap.path), ['../piloto/fixtures/massa.js']);
});

test('rotas são resolvidas por configuração e validadas antes da massa', t => {
  const { dir, cfg, load } = isolated(t);
  const { preflight } = load('access');
  for (const name of ['cases', 'specs']) fs.mkdirSync(path.join(dir, name));
  const appId = '06m000000000001AAA';
  const item = { id: 'panel', spec: 'specs/panel.spec.js', writes: false, appContexts: ['A'] };
  const selection = { files: [path.join(dir, item.spec)], expected: [item] };
  const check = (route, routeParams, extra = {}) => {
    fs.writeFileSync(path.join(dir, 'cases/panel.json'), JSON.stringify({ route: null, routes: { A: route }, appContexts: ['A'],
      steps: [{ action: 'visible', element: 'getContent' }] }));
    return preflight({ ...cfg, appObserver: 'observe.js', routeParams, ...extra }, selection);
  };
  const app = '/lightning/app/{{config.appId}}/n/Home';
  check(app, { appId }, { fixtureFactory: null });
  check('/lightning/app/{{config.appId}}/r/Account/{{accountId}}/view', { appId });
  assert.throws(() => check(app, undefined), /routeParams\.appId/);
  assert.throws(() => check(app, { appId: '' }), /routeParams\.appId/);
  assert.throws(() => check(app, { appId: '001000000000001AAA' }), /app/i);
  assert.throws(() => check(app, { appId: '<APP_ID>' }), /routeParams\.appId/);
  assert.throws(() => check('/lightning/app/<APP_ID>/n/Home', {}), /Rota/);
  assert.throws(() => check('/outra/pagina', {}), /Rota/);
  assert.throws(() => check('/lightning/r/Account/{{accountId}}/view', {}, { fixtureFactory: null }), /fixtureFactory/);
  const { route } = load('data');
  assert.equal(route(app, { routeParams: { appId } }), '/lightning/app/' + appId + '/n/Home');
  const { executable } = require('../lib/scenario-contract');
  assert.ok(executable({ id: 'panel', kind: 'text', effective: { ...rule, route: app, steps: [text] } }));
  const planned = plan({ scope: 'conta', mode: 'generate', rules: [{ ...rule, route: app }] });
  assert.equal(planned.scenarios[0].effective.recordRequired, false);
});

test('caso com pendência declarada não navega nem aprova', async t => {
  const { cfg, load } = isolated(t);
  const { execute } = load('scenario-runner');
  const { verifyCase } = load('scenario-contract');
  const steps = [{ action: 'set', element: 'getInput', value: 'x' }, click, { action: 'reload' }, { ...text, expected: 'x' }];
  const entry = { id: 'panel', kind: 'persistence' };
  assert.throws(() => verifyCase(entry, { steps }), /confirmação/);
  verifyCase(entry, { steps, pending: 'Falta observar o sinal de gravação.' });
  assert.throws(() => verifyCase(entry, { steps, pending: ' ' }), /pending/);
  global.browser = { url() { throw new Error('navegou'); } };
  global.pending = reason => { throw 'marked Pending: ' + reason; };
  t.after(() => { delete global.browser; delete global.pending; });
  await assert.rejects(execute({ ...cfg, allowUiWrites: true }, {}, { route: rule.route, steps, pending: 'Falta observar.' }),
    error => typeof error === 'string' && /Falta observar/.test(error));
});

test('ausência usa o mesmo seletor visto em outro app e um controle na região', async t => {
  const { dir, cfg, load } = isolated(t);
  const { execute } = load('scenario-runner');
  const reports = load('report');
  for (const folder of ['src', 'pageObjects']) fs.mkdirSync(path.join(dir, folder));
  const css = value => ({ selector: { css: value } });
  const region = (name, elements) => ({ name, ...css(name), shadow: { elements } });
  fs.writeFileSync(path.join(dir, 'src/home.utam.json'), JSON.stringify({ root: true, elements: [
    { name: 'card', ...css('c-card') }, { name: 'sibling', ...css('c-sibling') },
    region('top', [{ name: 'topCard', ...css('c-card') }, { name: 'greeting', ...css('c-greeting') }, { name: 'wrongCard', ...css('c-crad') }]),
    region('left', [{ name: 'leftCard', ...css('c-card') }])] }));
  fs.writeFileSync(path.join(dir, 'pageObjects/home.js'), 'module.exports = class Home {};');
  const Page = require(path.join(dir, 'pageObjects/home.js'));
  global.browser = { url() {}, async waitUntil(check) { if (!await check()) throw new Error('timeout'); } };
  t.after(() => { delete global.browser; delete global.utam; });
  const on = { isVisible: () => true }, visible = element => ({ action: 'visible', element }), hidden = element => ({ action: 'hidden', element });
  const catalog = [{ id: 'shown' }, { id: 'absent' }];
  let run = 0;
  async function check(steps, control = true) {
    process.env.UTAM_EXECUTION_ID = (++run).toString(16).padStart(24, 'd');
    reports.begin({}, process.env.UTAM_EXECUTION_ID, catalog);
    const absent = { getGreeting: () => on, getSibling: () => on, getCard: () => null, getTopCard: () => null, getLeftCard: () => null, getWrongCard: () => null };
    for (const [id, route, list, page] of [...(control ? [['shown', '/lightning/n/One', [visible('getCard')], { getCard: () => on }]] : []),
      ['absent', '/lightning/n/Two', steps, absent]]) {
      global.utam = { load: () => page };
      await execute(cfg, Page, { route, scenarioId: id, steps: list });
      reports.event({ title: '[' + id + ']' }, { passed: true });
    }
    return reports.finish({}, 0, catalog.slice(control ? 0 : 1), 'not-required');
  }
  assert.equal((await check([visible('getGreeting'), hidden('getTopCard')])).status, 'passed');
  const error = async (...args) => reports.failures(await check(...args)).pending[0]?.error;
  assert.match(await error([visible('getGreeting'), hidden('getTopCard')], false), /controle positivo/);
  assert.match(await error([visible('getGreeting'), hidden('getLeftCard')]), /alcance/);
  assert.match(await error([visible('getSibling'), hidden('getTopCard')]), /alcance/);
  assert.match(await error([visible('getGreeting'), hidden('getWrongCard')]), /controle positivo/);
});
test('revisão: controle com filtro, última leitura, sinal e tipo do caso', async t => {
  const { verifyCase } = require('../lib/scenario-contract');
  const step = (action, element, extra = {}) => ({ action, element, ...extra });
  const move = steps => verifyCase({ id: 'panel', kind: 'transition' }, { kind: 'transition', steps });
  const state = value => step('attribute', 'getStatus', { attribute: 'data-value', expected: value });
  move([state('Rascunho'), click, state('Aprovado')]);
  assert.throws(() => move([state('Rascunho'), step('text', 'getStatus', { expected: 'Aprovado' }), click, state('Aprovado')]), /estado inicial/);
  assert.throws(() => move([state('Rascunho'), step('hidden', 'getStatus'), click, state('Aprovado')]), /estado inicial/);
  const save = signal => verifyCase({ id: 'panel', kind: 'persistence' }, { kind: 'persistence', steps: [
    step('set', 'getInput', { value: 'x' }), step('hidden', 'getToast'), click, { ...signal, confirmsSave: true },
    { action: 'reload' }, step('text', 'getOutput', { expected: 'x' })] });
  save(step('text', 'getToast', { expected: 'Salvo.' }));
  save(step('visible', 'getToast'));
  assert.throws(() => save(step('attribute', 'getToast', { attribute: 'title', expected: 'ok' })), /confirmação de gravação/);
  assert.throws(() => save(step('text', 'getToast', { expected: ' ' })), /confirmação de gravação/);
  assert.throws(() => verifyCase({ id: 'panel', kind: 'text' }, { kind: 'persistence', steps: [text] }), /kind/);

  const { dir, cfg, load } = isolated(t);
  const { execute } = load('scenario-runner'), reports = load('report');
  for (const folder of ['src', 'pageObjects']) fs.mkdirSync(path.join(dir, folder));
  const button = (name, prefix) => ({ name, selector: { css: 'button' }, filter: [{ matcher: { type: 'stringContains', args: [prefix] } }] });
  fs.writeFileSync(path.join(dir, 'src/home.utam.json'), JSON.stringify({ root: true, elements: [button('cancel', 'Cancelar'), button('del', 'Excliur')] }));
  fs.writeFileSync(path.join(dir, 'pageObjects/home.js'), 'module.exports = class Home {};');
  global.browser = { url() {}, async waitUntil(check) { if (!await check()) throw new Error('timeout'); } };
  global.utam = { load: () => ({ getCancel: () => ({ isVisible: () => true }), getDel: () => null }) };
  t.after(() => { delete global.browser; delete global.utam; });
  process.env.UTAM_EXECUTION_ID = 'e'.repeat(24);
  reports.begin({}, process.env.UTAM_EXECUTION_ID, [{ id: 'absent' }]);
  await execute(cfg, require(path.join(dir, 'pageObjects/home.js')), { route: rule.route, scenarioId: 'absent',
    steps: [step('visible', 'getCancel'), step('hidden', 'getDel')] });
  reports.event({ title: '[absent]' }, { passed: true });
  assert.equal(reports.finish({}, 0, [{ id: 'absent' }], 'not-required').status, 'incomplete');
});
test('revisão: app sem rota é recusado antes da massa', t => {
  const { dir, cfg, load } = isolated(t);
  for (const name of ['cases', 'specs']) fs.mkdirSync(path.join(dir, name));
  const item = { id: 'panel', spec: 'specs/panel.spec.js', writes: false, appContexts: ['A', 'B'] };
  const check = data => {
    fs.writeFileSync(path.join(dir, 'cases/panel.json'), JSON.stringify({ route: null, appContexts: ['A', 'B'], steps: [step], ...data }));
    return load('access').preflight({ ...cfg, appObserver: 'observe.js' }, { files: [path.join(dir, item.spec)], expected: [item] });
  };
  const step = { action: 'visible', element: 'getContent' }, home = '/lightning/n/Home';
  check({ routes: { A: home, B: home } });
  check({ route: home });
  check({ routes: { A: home }, pending: 'Falta a rota de B.' });
  assert.throws(() => check({ routes: { A: home } }), /Rota/);
  assert.throws(() => check({}), /Rota/);
});
test('revisão: impacto cobre dependências, runner e kit ignorados', t => {
  const area = project(t), at = name => path.join(area, name);
  const git = (name, ...args) => execFileSync('git', ['-c', 'user.name=Local', '-c', 'user.email=test@example.invalid', ...args], { cwd: at(name) });
  const put = (name, content = '') => { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), content); };
  const catalog = (...dependencies) => put('p/scenarios.json', JSON.stringify([{ id: 'a', spec: 'specs/a.spec.js', dependencies }]));
  const commit = () => { git('p', 'add', '.'); git('p', 'commit', '-qm', 'base'); };
  put('p/.gitignore', 'vendor/\npageObjects/\nprivado/\nutam.project.json\n');
  put('p/specs/a.spec.js');
  put('p/src/base.utam.json', '{}');
  put('p/pageObjects/base.js');
  put('p/utam.project.json', '{}');
  put('p/kit/lib/core.js');
  put('p/kit/wdio.conf.js');
  catalog('src/base.utam.json', 'pageObjects/base.js');
  git('p', 'init', '-q'); commit();
  const cfg = { ...require('../utam.project.example.json'), root: at('p/kit'), baseDir: at('p'), projectRoot: at('p'), configFile: at('p/utam.project.json') };
  const gaps = extra => { const result = changed({ ...cfg, ...extra }); assert.equal(result.complete, !result.gaps.length); return result.gaps.map(gap => gap.path); };
  // O arquivo compilado é representado pelo fonte. A configuração privada só é informada.
  assert.deepEqual(gaps(), []);
  assert.deepEqual(changed(cfg).ignored, ['utam.project.json']);
  put('p/vendor/kit/lib/core.js'); put('p/vendor/kit/lib/other.js'); put('p/vendor/kit/wdio.conf.js');
  assert.deepEqual(gaps({ root: at('p/vendor/kit') }), ['vendor/kit']);
  put('p/privado/runner.js');
  assert.deepEqual(gaps({ runnerConfig: '../privado/runner.js' }), ['privado/runner.js']);
  put('fora/Shared.cls');
  catalog('privado/runner.js', '../fora/*.cls', 'classes/Inexistente.cls'); commit();
  assert.deepEqual(gaps().sort(), ['../fora', 'classes/Inexistente.cls', 'privado/runner.js']);
  // Excluir uma dependência é uma mudança conhecida, sem lacuna.
  put('p/classes/A.cls'); catalog('classes/A.cls'); commit();
  fs.rmSync(at('p/classes/A.cls'));
  assert.deepEqual(gaps(), []);
  assert.deepEqual(changed(cfg).scenarios, ['a']);
  // Dependência em Git aninhado usa a revisão desse repositório.
  put('p/classes/A.cls'); put('p/app/B.cls', 'base');
  git('p/app', 'init', '-q'); git('p/app', 'add', '.'); git('p/app', 'commit', '-qm', 'base');
  catalog('app/B.cls'); git('p', 'add', 'scenarios.json', 'classes'); git('p', 'commit', '-qm', 'app');
  put('p/app/B.cls', 'alterado');
  assert.deepEqual(changed(cfg).scenarios, ['a']);
  // Várias entradas do mesmo repositório sem base formam uma lacuna.
  put('fora/cat/x.cls'); put('fora/dog/y.cls'); git('fora', 'init', '-q'); git('fora', 'add', '.'); git('fora', 'commit', '-qm', 'base');
  catalog('../fora/cat/x.cls', '../fora/dog/y.cls'); git('p', 'add', 'scenarios.json'); git('p', 'commit', '-qm', 'fora');
  const base = git('p', 'rev-parse', 'HEAD').toString().trim();
  assert.equal(changed(cfg, base).gaps.filter(gap => gap.path.startsWith('../fora')).length, 1);
});
test('revisão: pendência informada no plano chega ao caso gerado', t => {
  const dir = project(t);
  build({ scope: 'conta', mode: 'generate', rules: [{ ...rule, recordRequired: false, steps: [text], pending: 'Falta o sinal.' }] }, {}, { destination: dir });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'cases', rule.id + '.json'))).pending, 'Falta o sinal.');
});
test('revisão: exclusões em Git aninhado e pastas declaradas entram no impacto', t => {
  const area = project(t), at = name => path.join(area, name);
  const git = (name, ...args) => execFileSync('git', ['-c', 'user.name=Local', '-c', 'user.email=test@example.invalid', ...args], { cwd: at(name) });
  const put = (name, content = '') => { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), content); };
  const cfg = { ...require('../utam.project.example.json'), root: area, baseDir: area, projectRoot: area };
  put('specs/a.spec.js'); put('wdio.conf.js'); put('.gitignore', 'app/\n');
  put('app/classes/A.cls'); put('app/triggers/A.trigger'); put('util/a.txt');
  git('app', 'init', '-q'); git('app', 'add', '.'); git('app', 'commit', '-qm', 'base');
  git('.', 'init', '-q');
  const impact = pattern => {
    put('scenarios.json', JSON.stringify([{ id: 'a', spec: 'specs/a.spec.js', dependencies: [pattern] }]));
    git('.', 'add', '.'); git('.', 'commit', '-qm', 'base', '--allow-empty');
    return () => changed(cfg);
  };
  let run = impact('app/**');
  assert.deepEqual([run().complete, run().scenarios], [true, []]);
  fs.rmSync(at('app/triggers'), { recursive: true });
  assert.deepEqual(run().scenarios, ['a']);
  git('app', 'checkout', '-q', '.');
  run = impact('app/classes/*.cls');
  fs.rmSync(at('app/classes'), { recursive: true });
  assert.deepEqual(run().scenarios, ['a']);
  git('app', 'checkout', '-q', '.');
  run = impact('**/*.trigger');
  fs.rmSync(at('app/triggers/A.trigger'));
  put('app/triggers/B.trigger');
  assert.deepEqual(run().scenarios, ['a']);
  // Um link para dentro do repositório aninhado não prende a busca pela raiz.
  put('app/classes/A.cls', 'alterado');
  fs.symlinkSync(at('app/classes'), at('atalho'), 'dir');
  assert.ok(Array.isArray(impact('atalho/A.cls')().gaps));
  for (const pattern of ['util', 'util/']) {
    run = impact(pattern);
    assert.deepEqual([run().complete, run().scenarios], [true, []]);
    put('util/a.txt', pattern);
    assert.deepEqual(run().scenarios, ['a']);
  }
});
test('limpeza com campo igual ao do pai aceita só o vínculo comprovado', t => {
  const { dir, save, state, load, cfg } = isolated(t);
  const fixtures = load('fixtures');
  const creator = '005000000000001AAA', other = '005000000000002AAA';
  fs.writeFileSync(path.join(dir, 'factory.js'), "exports.create=c=>{const id=c.create('Opportunity',{Name:c.run});" +
    "return {cleanupRelations:[{object:'OpportunityTeamMember',parentField:'OpportunityId',ownership:'parent'," +
    "sameAsParent:{UserId:'CreatedById'},parentIds:[id]}]};};");
  const attempt = (members, { parentFields = { CreatedById: creator }, relation } = {}) => {
    fs.rmSync(path.join(dir, '.utam-state/runs'), { recursive: true, force: true });
    save({ ...state(), records: {} });
    const { run } = fixtures.start(cfg, {});
    const file = fixtures.fileFor(run), ledger = JSON.parse(fs.readFileSync(file)), parent = ledger.records[0].id;
    const records = { [parent]: { ...state().records[parent], ...parentFields } };
    members.forEach((fields, index) => { records['00q00000000000' + (index + 1) + 'AAA'] = { attributes: { type: 'OpportunityTeamMember' },
      OpportunityId: parent, CreatedDate: '2026-01-02T00:00:00.000+0000', ...fields }; });
    save({ ...state(), records });
    if (relation) fs.writeFileSync(file, JSON.stringify({ ...ledger, cleanupRelations: [{ ...ledger.cleanupRelations[0], ...relation }] }));
    return { run, file, parent, records };
  };
  const blocked = (members, options) => {
    const made = attempt(members, options);
    assert.throws(() => fixtures.cleanup(cfg, made.run), /Limpeza bloqueada|Relação de limpeza/);
    assert.deepEqual(state().records, made.records);
    assert.ok(fs.existsSync(made.file));
    return made;
  };
  const mine = { UserId: creator };
  const { run, file } = attempt([mine]);
  fixtures.cleanup(cfg, run);
  assert.deepEqual(state().records, {});
  assert.equal(fs.existsSync(file), false);
  blocked([{ UserId: other }]);
  blocked([{}]);
  blocked([mine], { parentFields: {} });
  blocked([{}], { parentFields: {} });
  blocked([{ ...mine, CreatedDate: '2025-12-31T00:00:00.000+0000' }]);
  // Declarações sem sentido são recusadas antes de consultar.
  for (const relation of [{ sameAsParent: {} }, { sameAsParent: 'UserId' }, { sameAsParent: { 'UserId, Name': 'CreatedById' } },
    { sameAsParent: { UserId: '' } }, { ownership: 'unproven' }, { ownership: undefined, markerField: 'Tag__c' }])
    blocked([mine], { relation });
  // Um membro estranho bloqueia também o do criador. Sem ele, a mesma execução é retomada.
  const mixed = blocked([mine, { UserId: other }]);
  const left = state().records;
  delete left['00q000000000002AAA'];
  save({ ...state(), records: left });
  fixtures.cleanup(cfg, mixed.run);
  assert.deepEqual(state().records, {});
});
const recordSteps = (over = {}, extra = {}) => [
  { action: 'set', element: 'getInput', value: 'novo', field: 'Description', ...extra.set },
  { action: 'click', element: 'getSave' },
  { action: 'record', object: 'Opportunity', record: 'opportunityId', field: 'Description', expected: 'novo', confirmsSave: true, ...over },
  { action: 'reload' },
  { action: 'text', element: 'getOutput', expected: 'novo', field: 'Description', ...extra.result }];
test('consulta ao registro comprova a gravação só na posição, no campo e no valor certos', t => {
  const paths = (steps, message) => everyPath(t, { kind: 'persistence', expected: 'novo', steps }, message);
  const steps = recordSteps(), [set, save, record, reload, result] = steps;
  const saving = /confirmação de gravação/;
  paths(steps);
  paths([set, { action: 'set', element: 'getOther', value: 'x' }, save, record, reload, result]);
  paths([set, record, save, reload, result], saving);
  paths([set, save, reload, record, result], saving);
  paths([set, save, record, record, reload, result], saving);
  // A edição precisa pertencer ao mesmo clique, sem recarga no meio.
  paths([set, save, reload, { action: 'set', element: 'getOther', value: 'x' }, save, record, reload, result], saving);
  paths(recordSteps({ field: 'Name' }), saving);
  paths(recordSteps({ expected: 'outro' }), saving);
  paths(recordSteps({}, { set: { field: undefined } }), saving);
  paths(recordSteps({}, { set: { field: 'Name' } }), saving);
  paths(recordSteps({}, { result: { field: undefined } }), saving);
  paths([set, save, record, reload, { action: 'visible', element: 'getOutput', field: 'Description' }], saving);
  for (const over of [{ confirmsSave: undefined }, { object: "Opportunity WHERE Id != ''" }, { object: undefined }, { field: 'Description, Name' },
    { field: 'Account.Name' }, { record: "x' OR Id != '" }, { record: undefined }, { expected: '' }, { expected: 1 }, { element: 'getSave' }])
    paths(recordSteps(over), /passo 3/);
  everyPath(t, { kind: 'text', expected: 'novo', steps: [set, save, record, result] }, saving);
  // A consulta depende da massa, mesmo com uma rota sem registro.
  const planned = plan({ scope: 'conta', mode: 'generate', rules: [{ ...rule, kind: 'persistence', expected: 'novo', recordRequired: false, steps }] }, {});
  assert.equal(planned.scenarios[0].effective.recordRequired, true);
  const { expand } = require('../lib/patterns');
  const { executable } = require('../lib/scenario-contract');
  const bindings = { input: 'getInput', value: 'novo', save: 'getSave', object: 'Opportunity', record: 'opportunityId', field: 'Description', output: 'getOutput', expected: 'novo' };
  assert.equal(expand('persistenceRecord', bindings).kind, 'persistence');
  assert.equal(executable({ id: 'panel', kind: 'persistence', effective: { ...rule, expected: 'novo', pattern: 'persistenceRecord', bindings } }).steps.length, 5);
});
test('consulta ao registro usa só a massa da execução e falha sem prova', async t => {
  const { dir, cfg: base, save, state, load } = isolated(t);
  const fixtures = load('fixtures'), reports = load('report');
  const { execute } = load('scenario-runner');
  const cfg = { ...base, allowUiWrites: true };
  fs.writeFileSync(path.join(dir, 'factory.js'), "exports.create=c=>({opportunityId:c.create('Opportunity',{Name:c.run}),outsideId:'006000000000099AAA'});");
  global.browser = { url() {}, refresh() {}, execute: async () => true, async waitUntil(check) { if (!await check()) throw new Error('timeout'); } };
  t.after(() => { delete global.browser; delete global.utam; });
  let run = 0, clicks = 0, reloads = 0;
  async function attempt({ steps = recordSteps({ timeoutMs: 1 }), initial, onSave = row => { row.Description = 'novo'; }, prepare = () => {} } = {}) {
    process.env.UTAM_EXECUTION_ID = (++run).toString(16).padStart(24, 'c');
    save({ ...state(), sandbox: true, records: {} });
    const made = fixtures.start(cfg, {}), id = JSON.parse(fs.readFileSync(made.dataFile)).opportunityId;
    environment(t, { UTAM_FIXTURE_FILE: made.dataFile });
    const change = fn => { const current = state(); fn(current.records[id], current); save(current); };
    change(row => { row.Description = initial ?? null; });
    prepare({ made, change });
    clicks = reloads = 0;
    global.browser.refresh = () => { reloads++; };
    const visible = { isVisible: () => true };
    global.utam = { load: () => ({ getInput: () => ({ ...visible, setText() {} }), getOutput: () => ({ ...visible, getText: () => 'novo' }),
      getSave: () => ({ ...visible, click() { clicks++; change(onSave); } }) }) };
    reports.begin({}, process.env.UTAM_EXECUTION_ID, [{ id: 'panel' }]);
    let error;
    try { await execute(cfg, {}, { route: rule.route, kind: 'persistence', writes: true, scenarioId: 'panel', steps }); } catch (failure) { error = failure; }
    const row = reports.event({ title: '[panel]' }, { passed: !error, error });
    return { error, row };
  }
  const ok = await attempt();
  assert.equal(ok.error, undefined);
  assert.equal(ok.row.outcome, 'passed');
  // O relatório informa que a prova veio da consulta, não da tela.
  assert.deepEqual(ok.row.saveProof, { source: 'record-query', object: 'Opportunity', field: 'Description' });
  assert.match(load('html').render({ scenarios: [ok.row] }), /consulta ao registro/);
  const fails = async (options, message, expected = {}) => {
    const { error, row } = await attempt(options);
    assert.match(error?.message || '', message);
    assert.equal(row.outcome, 'failed');
    assert.equal(row.saveProof, undefined);
    assert.deepEqual({ clicks, reloads }, { clicks: 1, reloads: 0, ...expected });
  };
  // Já estava igual, ou o registro não é da execução: nada é salvo.
  await fails({ initial: 'novo' }, /antes de salvar/, { clicks: 0 });
  await fails({ steps: recordSteps({ record: 'outsideId' }) }, /manifesto/, { clicks: 0 });
  await fails({ steps: recordSteps({ record: 'inexistente' }) }, /manifesto/, { clicks: 0 });
  await fails({ steps: recordSteps({ object: 'Account' }) }, /manifesto/, { clicks: 0 });
  await fails({ steps: recordSteps({ object: "Opportunity WHERE Id != ''" }) }, /inválid/, { clicks: 0 });
  await fails({ prepare: ({ change }) => change((row, current) => { current.sandbox = false; }) }, /sandbox/, { clicks: 0 });
  await fails({ onSave() {} }, /Registro sem o valor esperado/);
  await fails({ onSave: row => { row.Description = 'outro'; } }, /Registro sem o valor esperado/);
  await fails({ onSave: (row, current) => { current.records = {}; } }, /consulta/i);
  await fails({ onSave: (row, current) => { current.failQuery = true; } }, /API REST/);
  // Uma gravação que demora é aceita dentro do prazo.
  let reads = 0;
  const slow = load('record');
  assert.equal(await slow.waitForValue(() => ++reads < 3 ? 'velho' : 'novo', 'novo', 1000, 1), true);
  assert.equal(await slow.waitForValue(() => 'velho', 'novo', 20, 1), false);
});
test('consulta ao registro exige fábrica antes de abrir o navegador', t => {
  const { dir, cfg, load } = isolated(t);
  for (const name of ['cases', 'specs']) fs.mkdirSync(path.join(dir, name));
  const item = { id: 'panel', spec: 'specs/panel.spec.js', kind: 'persistence', writes: true };
  fs.writeFileSync(path.join(dir, 'cases/panel.json'), JSON.stringify({ route: rule.route, kind: 'persistence', writes: true, steps: recordSteps() }));
  const check = extra => load('access').preflight({ ...cfg, allowUiWrites: true, ...extra }, { files: [path.join(dir, item.spec)], expected: [item] });
  check({});
  assert.throws(() => check({ fixtureFactory: null }), /fixtureFactory/);
});

// WebDriver simulado: o alvo está num contêiner com rolagem interna, sob uma barra fixa.
// A rolagem do WebdriverIO usa a roda no ponto do alvo, capturada pela barra, e não o move.
// Só o scrollIntoView do DOM, chamado por script, rola o contêiner.
function page(t, { overlay = false, box = true, fail, left = 10 } = {}) {
  const { createUtamMixinCtor, ClickableUtamElement, EditableUtamElement } = require('@utam/core');
  const { ElementWdioAdapter } = require('wdio-utam-service/adapters/element-adapter');
  const seen = { native: 0, script: 0, wheel: 0, typed: [], scrolls: [] };
  let top = 617;
  const covered = () => overlay === true || top + 20 > 540 || (overlay && overlay-- > 0);
  const bar = { parentNode: null };
  const node = { parentNode: null,
    scrollIntoView: options => { seen.scrolls.push(options); top = 300; },
    getClientRects: () => box ? [{ left, top, width: 120, height: 40 }] : [] };
  const target = {
    node, isDisplayed: async () => true, isExisting: async () => true,
    scrollIntoView: async () => { seen.wheel++; },
    click: async () => {
      if (fail) throw new Error(fail);
      if (covered()) throw new Error('element click intercepted: Other element would receive the click: <ul>');
      seen.native++;
    },
    setValue: async value => { if (fail) throw new Error(fail); seen.typed.push(value); }
  };
  global.browser = { url() {},
    execute: async (script, element) => {
      if (!element) return true;
      Object.assign(global, { innerWidth: 900, innerHeight: 600,
        document: { elementFromPoint: x => x >= 900 ? null : covered() ? bar : node } });
      try { return script(element.node); }
      finally { for (const name of ['innerWidth', 'innerHeight', 'document']) delete global[name]; }
    },
    async waitUntil(check) { while (!await check()) await new Promise(done => setTimeout(done, 20)); } };
  t.after(() => { delete global.browser; delete global.utam; });
  const driver = { executeScript: async () => { seen.script++; } };
  const Control = createUtamMixinCtor(ClickableUtamElement, EditableUtamElement);
  const control = new Control(driver, new ElementWdioAdapter(target, driver));
  control.isVisible = async () => true;
  global.utam = { load: () => ({ getControl: () => control, getContent: () => ({ getText: () => 'Ativo' }) }) };
  return { seen, control };
}
async function actOn(cfg, load, action, timeoutMs) {
  try {
    await load('scenario-runner').execute({ ...cfg, allowUiWrites: true }, {}, { route: rule.route, scenarioId: 'panel',
      steps: [{ action, element: 'getControl', value: 'x', timeoutMs }, text] });
  } catch (error) { return error; }
}

test('click e set rolam pela API do DOM, inclusive em contêiner interno sob barra fixa', async t => {
  const { cfg, load } = isolated(t);
  for (const action of ['click', 'set']) {
    const { seen } = page(t);
    assert.equal(await actOn(cfg, load, action), undefined);
    assert.deepEqual(seen.scrolls, [{ block: 'center', inline: 'center' }]);
    assert.deepEqual([seen.wheel, seen.script], [0, 0]);
    assert.deepEqual([seen.native, seen.typed], action === 'click' ? [1, []] : [0, ['x']]);
  }
});

test('clique do executor é nativo e não atravessa o que cobre o alvo', async t => {
  const { cfg, load } = isolated(t);
  const covered = page(t, { overlay: true });
  const error = await actOn(cfg, load, 'click', 300);
  assert.equal(error.category, 'click-intercepted');
  assert.match(error.message, /Passo 1 \(click\): Clique interceptado/);
  assert.deepEqual([covered.seen.native, covered.seen.script], [0, 0]);
  const uncovered = page(t, { overlay: 2 });
  assert.equal(await actOn(cfg, load, 'click'), undefined);
  assert.deepEqual([uncovered.seen.native, uncovered.seen.script], [1, 0]);
});

test('recusa do driver em click e set tem mensagem fixa e não leva HTML ao relatório', async t => {
  const { cfg, load } = isolated(t);
  const reports = load('report');
  const messages = ['element not interactable: <div>CLIENTE PRIVADO</div>',
    'Element <div id="t"><button>CLIENTE PRIVADO</button></div> did not become interactable',
    'invalid element state: <input value="CLIENTE PRIVADO">',
    'WebDriverError: unexpected <input value="CLIENTE PRIVADO">'];
  let run = 0;
  for (const action of ['click', 'set']) {
    for (const [index, fail] of [...messages, null].entries()) {
      page(t, fail ? { fail } : { box: false });
      const error = await actOn(cfg, load, action, 100);
      assert.equal(error.category, index === 3 ? 'infrastructure' : 'not-interactable');
      process.env.UTAM_EXECUTION_ID = (++run).toString(16).padStart(24, 'd');
      reports.begin({}, process.env.UTAM_EXECUTION_ID, [{ id: 'panel' }]);
      const row = reports.event({ title: '[panel]' }, { passed: false, error });
      assert.equal(row.diagnostic.category, error.category);
      assert.doesNotMatch(error.message + JSON.stringify(row), /PRIVADO|<div|<button|<input/);
    }
  }
});

test('timeoutMs limita a soma da espera por visibilidade e das repetições', async t => {
  const { cfg, load } = isolated(t);
  const { control, seen } = page(t, { overlay: true });
  const visibleAt = Date.now() + 1500;
  control.isVisible = async () => Date.now() >= visibleAt;
  const started = Date.now();
  assert.equal((await actOn(cfg, load, 'click', 2000)).category, 'click-intercepted');
  // Prazos separados levariam ao menos 3500 ms.
  assert.ok(Date.now() - started < 3200, String(Date.now() - started));
  assert.equal(seen.native, 0);
});

test('método próprio de Page Object roda uma única vez, mesmo com erro que se repetiria', async t => {
  const { cfg, load } = isolated(t);
  const { control } = page(t);
  for (const fail of ['stale element reference', 'element not interactable', 'element click intercepted']) {
    for (const [action, method] of [['click', 'click'], ['set', 'setText'], ['set', 'clearAndType']]) {
      let saves = 0;
      // O método grava e só depois falha num passo interno.
      const composed = { element: control.element, isVisible: async () => true,
        [method]: async () => { saves++; throw new Error(fail); } };
      global.utam = { load: () => ({ getControl: () => composed }) };
      const error = await actOn(cfg, load, action, 600);
      assert.equal(saves, 1, action + ' ' + fail);
      assert.match(error.message, /Passo 1/);
    }
  }
});

test('alvo parcialmente fora da tela é medido pela parte visível', async t => {
  const { cfg, load } = isolated(t);
  const { seen } = page(t, { left: 860 });
  assert.equal(await actOn(cfg, load, 'click', 300), undefined);
  assert.equal(seen.native, 1);
});

test('limpeza remove HTML das linhas do driver e mantém a mensagem', () => {
  const { clean } = require('../lib/sanitize');
  const line = 'ERROR webdriver: WebDriverError: element click intercepted: Element <button title="Dado Cliente" ' +
    'data-sid="x>y">...</button> is not clickable at point (1, 2). Other element would receive the click: ' +
    "<div class='Maria'><span aria-label=Joao>Ana</span></div> when running element/click";
  const result = clean(line);
  assert.doesNotMatch(result, /Dado|Cliente|x>y|Maria|Joao|Ana/);
  assert.match(result, /click intercepted: Element \[html button\] is not clickable.*receive the click: \[html div\] when running/);
  for (const cut of ['Element <button title="Dado Cliente', 'Element <a href=\\"Dado Cliente\\">', '<input value="Dado Cliente">'])
    assert.doesNotMatch(clean(cut), /Dado|Cliente/);
  assert.equal(clean('esperado 1 < 2 em <anonymous>'), 'esperado 1 < 2 em <anonymous>');
});

test('limpeza cobre texto entre tags sem fechamento sem destruir mensagens comuns', () => {
  const { clean } = require('../lib/sanitize');
  for (const markup of ['<div>Maria<br>Silva</div>', '<div>Maria<input>Silva</div>', '<ul><li>Maria<li>Silva</ul>',
    '<div class="a">Maria Silva', '<div>Maria<br>Silva', '<lightning-input>Maria<br>Silva</lightning-input>',
    '<br>Maria Silva</div>', '<nome>Maria Silva</nome>'])
    assert.doesNotMatch(clean('Falha em ' + markup), /Maria|Silva/, markup);
  assert.equal(clean('antes <div>Ana<br>Silva</div> depois <input value="x"> fim'), 'antes [html div] depois [html input] fim');
  for (const message of ['esperado a < b e c > d', 'valor <b && c', 'Array<string> e Promise<void>', 'at <anonymous>:1:2',
    'use <alias> aqui'])
    assert.equal(clean(message), message);
  assert.equal(clean('a tag <div> não foi achada'), 'a tag [html div] não foi achada');
  assert.equal(clean('falha de maria.silva@example.com.'), 'falha de [e-mail omitido].');
});

test('limpeza é linear em linhas grandes sem espaço', () => {
  const { clean, opensTag } = require('../lib/sanitize');
  const size = 80000, fill = unit => unit.repeat(Math.ceil(size / unit.length));
  for (const text of [fill('a'), fill('a.'), fill('a@'), fill('a') + '@', 'a@' + fill('a.'), fill('<div>'), fill('<a'),
    fill('<a '), fill('<a x="'), fill('</a'), fill('<') , '<a' + ' '.repeat(size), '<div>'.repeat(30000) + '</div>'.repeat(30000),
    fill('sid'), fill('1-')]) {
    const started = performance.now();
    clean(text);
    opensTag(text);
    assert.ok(performance.now() - started < 1000, text.slice(0, 12) + ' ' + Math.round(performance.now() - started) + ' ms');
  }
});

test('tags apenas citadas mantêm o motivo e a categoria é lida antes da limpeza', async t => {
  const { cfg, load } = isolated(t);
  const { clean } = require('../lib/sanitize');
  assert.equal(clean('element <c-card> inside <c-list>: no such element'),
    'element [html c-card] inside [html c-list]: no such element');
  assert.doesNotMatch(clean('element <c-card> inside <div>Maria</div>: <ul><li>Silva'), /Maria|Silva/);
  const { execute } = load('scenario-runner');
  global.browser = { url() {}, async waitUntil(check) { if (!await check()) throw new Error('timeout'); } };
  t.after(() => { delete global.browser; delete global.utam; });
  for (const markup of ['<div><br>Maria Silva', '<ul> <li> Maria <li> Silva', '<div><span>Maria</span>Silva'])
    assert.doesNotMatch(clean('Falha em ' + markup), /Maria|Silva/, markup);
  // O texto da tela não escolhe a categoria quando a mensagem limpa já a indica.
  global.utam = { load: () => ({ getContent: () => { throw new Error('Element <div>Conta massa network</div> no such element'); } }) };
  global.browser = { url() {}, async waitUntil(check) { if (!await check()) throw new Error('timeout'); } };
  await assert.rejects(execute(cfg, {}, { route: rule.route, scenarioId: 'panel', steps: [text] }),
    error => error.category === 'test');
  // A limpeza descarta o que vem depois de um elemento aberto, mas a categoria se mantém.
  for (const message of ['element <c-card> inside <c-list>: no such element', '<div class="a">Maria: no such element']) {
    global.utam = { load: () => ({ getContent: () => { throw new Error(message); } }) };
    await assert.rejects(execute(cfg, {}, { route: rule.route, scenarioId: 'panel', steps: [text] }),
      error => error.category === 'test' && !error.message.includes('Maria'));
  }
});

