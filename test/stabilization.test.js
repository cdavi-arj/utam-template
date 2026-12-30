const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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
  const saved = { action: 'visible', element: 'getToast' };
  const persistence = { kind: 'persistence', recordRequired: false };
  for (const steps of [[set, click, reload, text], [saved, set, click, reload, text],
    [set, click, { action: 'visible', element: 'getInput' }, reload, text], [set, click, reload, saved, reload, text]])
    assert.throws(() => generate({ ...persistence, steps }), /confirmação de sucesso/);
  assert.deepEqual(fs.readdirSync(destination), []);
  generate({ steps: [{ ...text, expected: 'Novo' }, click, text] });
  const catalog = require(path.join(destination, 'scenarios.json'));
  assert.equal(catalog[0].writes, true);
  assert.equal(catalog[0].expected, 'Ativo');
  generate({ id: 'saved', ...persistence, steps: [set, click, saved, reload, text] });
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
  fs.copyFileSync(path.join(__dirname, 'fake-sf.js'), path.join(dir, 'sf'));
  fs.chmodSync(path.join(dir, 'sf'), 0o755);
  environment(t, { PATH: dir + path.delimiter + path.dirname(process.execPath), FAKE_SF_STATE: stateFile,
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
  assert.throws(() => fixtures.cleanup(cfg, run), /CLI/);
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
  save({ ...state(), records, lostResponse: true });
  assert.throws(() => fixtures.cleanup(cfg, run), /Resultado Apex/);
  assert.equal(JSON.parse(fs.readFileSync(file)).records.length, 1);
  assert.deepEqual(Object.keys(state().records), [outside]);
  save({ ...state(), lostResponse: false });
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

test('sete modelos geram passos verificáveis e exigem bindings completos', () => {
  const { executable } = require('../lib/scenario-contract');
  const bindings = { element: 'getContent', expected: 'ok', visibility: 'visible', input: 'getInput',
    value: 'sintético', save: 'getSave', error: 'getError', output: 'getOutput', action: 'getAction',
    status: 'getStatus', from: 'novo', success: 'getSuccess', persona: 'reader' };
  for (const kind of Object.keys(require('../lib/patterns').catalog())) {
    const scenario = { id: 'model', kind, effective: { route: rule.route, pattern: kind, bindings } };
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
