const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const evidence = require('../lib/evidence');

const run = 'c'.repeat(24);
// Each test says what it needs; the machine that runs the suite does not count.
delete process.env.UTAM_EVIDENCE;
const png = Buffer.from('falso').toString('base64');
function setup(t, takeScreenshot = async () => png) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-evidence-'));
  const executed = [];
  global.browser = { takeScreenshot, execute: async (script, ...args) => { executed.push([script.name, ...args.slice(1)]); } };
  evidence.testStart('[salvar] text');
  t.after(() => { delete global.browser; fs.rmSync(dir, { recursive: true, force: true }); });
  const warnings = [];
  return { dir, executed, warnings, options: { dir, run, warn: title => warnings.push(title) },
    html: (rows, look) => fs.readFileSync(evidence.assemble(run, { dir, suite: 'smoke', report: rows && { scenarios: rows }, ...look }), 'utf8') };
}

test('dicionário de passos usa o nome do método e nunca o valor', () => {
  const say = step => evidence.describe(step, 'conta');
  assert.equal(say({ action: 'click', element: 'getDescriptionSave' }), 'Clicou em Description Save');
  assert.equal(say({ action: 'set', element: 'getName', value: 'Segredo' }), 'Preencheu Name');
  for (const action of ['text', 'contains', 'match'])
    assert.equal(say({ action, element: 'getHelp', expected: 'Segredo' }), 'Conferiu o texto de Help');
  assert.equal(say({ action: 'record', object: 'Account', field: 'My_Field__c', expected: 'Segredo' }), 'Conferiu no banco Account · My Field');
  assert.equal(say({ action: 'reload' }), 'Recarregou a tela');
  assert.equal(say({ action: 'navigation' }), 'Abriu a tela conta');
  assert.equal(say({ action: 'dialog', response: 'accept' }), 'Aceitou o diálogo');
  assert.match(say({ action: 'hidden', element: 'getX' }), /não aparece/);
});

test('HTML é montado com prints, player, escape e sem valores sensíveis', async t => {
  const { dir, executed, options, html } = setup(t);
  const steps = [{ action: 'set', element: 'getName', value: 'Valor Sigiloso' }];
  const rec = evidence.scenario({ id: 'salvar', kind: 'text' }, options);
  rec.about({ objective: '<script>alert(1)</script> https://x.my.salesforce.com/001', expected: 'Valor Sigiloso' }, {}, steps);
  rec.begin(steps[0]);
  await rec.before(() => ({ element: { element: {} } }));
  await rec.end();
  rec.begin({ action: 'text', element: 'getHelp' });
  await rec.end(new Error('Passo 2 (text): Valor Sigiloso em 001000000000001AAA <img src=x>'));
  assert.deepEqual(executed.map(([name]) => name), ['mark', 'unmark']);
  assert.equal(executed[0][1], 'Preenchendo: Name');
  assert.equal((executed.length), 2);
  const page = html([{ id: 'salvar', app: null, outcome: 'failed' }, { id: 'outro', app: null, outcome: 'pending' }]);
  for (const hidden of ['Valor Sigiloso', 'my.salesforce.com', '001000000000001AAA', '<script>alert', '<img src=x>'])
    assert.ok(!page.includes(hidden), hidden);
  assert.match(page, /0 passaram · 1 falharam<\/strong> · 1 sem aprovação nem falha/);
  assert.match(page, /Prints podem conter dados da org/);
  assert.match(page, /class="player"/);
  assert.match(page, /ArrowLeft/);
  assert.match(page, /Passo 1 · Preencheu Name · antes/);
  assert.match(page, /Passo 2 · Conferiu o texto de Help · falha/);
  assert.equal((page.match(/data-src="[a-f0-9]{16}-\d{3}\.png"/g) || []).length, 3);
  assert.match(page, /Com falha: <a href="#s-0">salvar<\/a>/);
  assert.match(page, /id="s-0" open>/);
  assert.equal((page.match(/<li data-src="[^"]+" data-error="/g) || []).length, 1);
  assert.match(page, /<p class="alert" role="status" hidden>/);
  assert.equal(fs.readdirSync(path.join(dir, run)).filter(name => name.endsWith('.png')).length, 3);
  assert.ok(!/(src|href)="https?:/.test(page));
  for (const part of page.split('<script>').slice(1)) new Function(part.split('</script>')[0]);
  assert.match(page, /<button type="button" class="theme">/);
  assert.match(page, /prefers-color-scheme:dark/);
  assert.match(page, /localStorage\.setItem\('utam-evidence-theme'/);
  assert.match(page, /\.controls\{display:flex;justify-content:center/);
  assert.match(page, /<div class="controls">.*data-do="prev".*data-do="play".*data-do="next".*data-do="speed".*class="count"/);
});

test('temas: neutral por padrão, itau, marca própria e contraste AA', t => {
  const { dir, html } = setup(t);
  fs.mkdirSync(path.join(dir, run));
  assert.match(html(), /data-preset="neutral".*<title>Evidências UTAM<\/title>.*--accent:#2f5fd0;/s);
  const itau = html(undefined, { theme: 'itau' });
  assert.match(itau, /data-preset="itau".*Itaú BBA · Evidências UTAM.*--head:#003a70;.*--accent:#ec7000;/s);
  const own = html(undefined, { theme: 'x"><script>', brand: { name: '<b>Cliente</b>', primary: '#fe0', accent: 'red;}</style>' } });
  assert.match(own, /data-preset="neutral".*&lt;b&gt;Cliente&lt;\/b&gt;.*--head:#fe0;.*--accent:#2f5fd0;/s);
  assert.ok(!own.includes('<b>Cliente') && !own.includes('red;'));
  const { theme, contrast } = require('../lib/evidence-theme');
  for (const look of [theme(), theme('itau'), theme('neutral', { primary: '#fe0', accent: '#777777' })])
    for (const c of [look.light, look.dark]) {
      for (const [ink, back] of [['ink', 'bg'], ['ink', 'soft'], ['muted', 'bg'], ['muted', 'soft'], ['strong', 'bg'], ['strong', 'soft'],
        ['on-head', 'head'], ['on-accent', 'accent'], ['ok', 'ok-bg'], ['fail', 'fail-bg'], ['fail', 'bg']])
        assert.ok(contrast(c[ink], c[back]) >= 4.5, ink + ' em ' + back + ': ' + c[ink] + ' ' + c[back]);
      assert.ok(contrast(c.mark, c.bg) >= 3, 'foco');
    }
});

test('helper de specs: desligado não captura; captura com falha não muda o resultado', async t => {
  let calls = 0;
  const { dir, warnings, options, html } = setup(t, async () => { calls++; throw new Error('sem sessão'); });
  assert.equal(await evidence.step('Abriu', () => 7, { ...options, cfg: { evidence: false } }), 7);
  assert.equal(calls, 0);
  assert.equal(fs.readdirSync(dir).length, 0);
  assert.equal(await evidence.step('Abriu', () => 8, { ...options, cfg: { evidence: true } }), 8);
  await assert.rejects(evidence.step('Falhou', () => { throw new Error('original'); }, { ...options, cfg: { evidence: true } }), /original/);
  assert.equal(calls, 2);
  assert.equal(warnings.length, 1);
  assert.match(html(), /Sem prints neste cenário/);
});

test('cabeçalho: objetivo humano, aceite por tipo sem valores e fonte discreta', async t => {
  const { options, html } = setup(t);
  const rec = evidence.scenario({ id: 'salvar' }, options);
  const steps = [{ action: 'set', element: 'getDescriptionInput', field: 'Description', value: 'Valor Sigiloso' }, { action: 'reload' }];
  rec.about({ kind: 'persistence', expected: 'Valor Sigiloso', component: 'opportunitySeguros', source: 'docs/refinamento.md, critério 2' },
    { title: 'Descrição continua salva' }, steps);
  const page = html([{ id: 'salvar', outcome: 'passed' }]);
  assert.match(page, /<dt>Objetivo<\/dt><dd>Descrição continua salva<\/dd>/);
  assert.match(page, /<dt>Aceite<\/dt><dd>O valor salvo em Description permanece após recarregar<\/dd>/);
  assert.match(page, /<p class="source">Fonte: docs\/refinamento\.md, critério 2<\/p>/);
  assert.ok(!page.includes('Valor Sigiloso') && !page.includes('class="failures"'));
  const say = (kind, list, expected) => evidence.acceptance({ kind, expected }, list);
  assert.equal(say('visibility', [{ action: 'visible', element: 'getCard' }]), 'O elemento Card aparece na tela');
  assert.equal(say('visibility', [{ action: 'hidden', element: 'getCard' }]), 'O elemento Card não aparece na tela');
  assert.equal(say('required', [{ action: 'attribute', element: 'getName' }]), 'O campo Name é obrigatório');
  assert.equal(say('transition', [], 'Cotação'), 'Após a ação, o estado muda para o esperado');
  assert.equal(say(undefined), 'O resultado esperado é conferido na tela');
});

test('ligada por padrão fora da CI; flags e configuração explícita vencem', () => {
  const on = (cfg, env = {}) => evidence.enabled(cfg, env);
  assert.equal(on({}), true);
  for (const env of [{ CI: 'true' }, { CI: '1' }, { GITHUB_ACTIONS: 'true' }, { TF_BUILD: 'True' }]) {
    assert.equal(on({}, env), false);
    assert.equal(on({ evidence: true }, env), true);
    assert.equal(on({ evidence: false }, { ...env, UTAM_EVIDENCE: '1' }), true);
  }
  assert.equal(on({}, { CI: 'false' }), true);
  assert.equal(on({ evidence: false }), false);
  assert.equal(on({ evidence: true }, { UTAM_EVIDENCE: '0' }), false);
  assert.match(evidence.status({}, {}), /^ligadas .*--no-evidence/);
  assert.match(evidence.status({}, { CI: '1' }), /^desligadas na CI .*--evidence/);
});

test('captura em JPEG com BiDi e volta ao PNG quando o navegador recusa', async t => {
  const { dir, options } = setup(t);
  const asked = [];
  Object.assign(global.browser, { isBidi: true, saveScreenshot: async (file, opts) => {
    asked.push(opts);
    if (asked.length > 1) throw new Error('sem suporte');
    fs.writeFileSync(file, 'jpeg');
  } });
  const rec = evidence.scenario({ id: 'salvar' }, options);
  await rec.point({ action: 'reload' });
  await rec.point({ action: 'reload' });
  assert.deepEqual(asked[0], { format: 'jpeg', quality: 80 });
  assert.deepEqual(fs.readdirSync(path.join(dir, run)).filter(name => /\.(jpg|png)$/.test(name)).map(name => name.slice(-7)).sort(),
    ['001.jpg', '002.png']);
});

const identity = require('../lib/evidence-identity');
const ORG = '00D000000000001AAA';
const people = {
  padrao: { username: 'admin@example.invalid', Name: 'Ana <Admin>', Profile: { Name: 'System Administrator' }, rows: [
    { PermissionSet: { Name: 'X00', IsOwnedByProfile: true, Profile: { Name: 'System Administrator' }, PermissionsViewAllData: true } }] },
  vendas: { username: 'vendas@example.invalid', Name: 'Bruno', Profile: { Name: 'Vendedor' }, UserRole: { Name: 'Regional' }, rows: [
    { PermissionSet: { Name: 'X01', IsOwnedByProfile: true, Profile: { Name: 'Vendedor' } } },
    { PermissionSet: { Name: 'Cotar', IsOwnedByProfile: false } },
    { PermissionSet: { Name: 'AgregadoDoGrupo', IsOwnedByProfile: false }, PermissionSetGroup: { DeveloperName: 'Grupo_Vendas' } }] }
};
function fakeConnect(log, { fail } = {}) {
  return alias => {
    log.push('connect ' + alias);
    const session = people[alias === 'org-vendas' ? 'vendas' : 'padrao'];
    return { orgId: ORG, username: session.username, origin: 'https://empresa--qa.sandbox.my.salesforce.com', query: soql => {
      log.push(soql);
      if (fail?.test(soql)) throw new Error('Falha com detalhe');
      if (soql.includes('FROM Organization')) return { records: [{ Id: ORG, Name: 'Empresa QA', IsSandbox: true, InstanceName: 'BRA1S' }] };
      const person = Object.values(people).find(item => soql.includes("'" + item.username + "'"));
      return { records: soql.includes('FROM User') ? [person] : person.rows };
    } };
  };
}
const personaCfg = { orgAlias: 'org-padrao', personas: { vendas: { username: 'vendas@example.invalid', alias: 'org-vendas' } } };
const rows = [{ id: 'salvar', outcome: 'passed' }, { id: 'cotar', outcome: 'failed', persona: 'vendas' },
  { id: 'ler', outcome: 'passed', persona: 'vendas' }];
function report(html, cfg, options = {}) {
  const log = [];
  const page = html(rows, { identify: names => identity.collect({ ...personaCfg, ...cfg }, names,
    { orgId: ORG, connect: fakeConnect(log, options) }) });
  return { log, page };
}

test('identidade completa: org, personas, permissões, alerta e uma consulta por persona', t => {
  const { dir, html } = setup(t);
  fs.mkdirSync(path.join(dir, run));
  const { log, page } = report(html, {});
  for (const text of ['Onde e como rodou', 'Empresa QA', 'empresa--qa.sandbox.my.salesforce.com', ORG, 'org-padrao', 'BRA1S', 'sandbox',
    'Personas nesta execução', 'Ana &lt;Admin&gt; (admin@example.invalid)', 'Bruno (vendas@example.invalid)', 'Regional', 'Vendedor',
    'Permission sets: Cotar', 'Grupos: Grupo_Vendas', 'privilegiado: perfil System Administrator, permissão View All Data',
    '<td>2</td><td>1 / 1</td>', '<option value="vendas">vendas</option>', 'data-persona="vendas"']) assert.ok(page.includes(text), text);
  for (const text of ['Ana <Admin>', 'AgregadoDoGrupo', 'https://empresa', 'sid=']) assert.ok(!page.includes(text), text);
  assert.equal(log.filter(entry => entry.includes('FROM User')).length, 2);
  assert.deepEqual(log.filter(entry => entry.startsWith('connect')), ['connect org-padrao', 'connect org-vendas']);
  assert.ok(!log.some(entry => /Email|Phone|Photo/i.test(entry)));
  for (const part of page.split('<script>').slice(1)) new Function(part.split('</script>')[0]);
});

test('identidade basic omite usuário e orgId; none não consulta nada', t => {
  const { dir, html } = setup(t);
  fs.mkdirSync(path.join(dir, run));
  const basic = report(html, { evidenceIdentity: 'basic', orgAlias: 'org@example.invalid' }).page;
  for (const text of ['Ana', 'Bruno', '@example.invalid', ORG, 'Regional', 'Cotar']) assert.ok(!basic.includes(text), text);
  for (const text of ['Vendedor', 'privilegiado:', 'Personas nesta execução', 'Empresa QA']) assert.ok(basic.includes(text), text);
  const none = report(html, { evidenceIdentity: 'none' });
  assert.deepEqual(none.log, []);
  for (const text of ['Personas nesta execução', 'Empresa QA', 'org-padrao']) assert.ok(!none.page.includes(text), text);
  assert.match(none.page, /Onde e como rodou.*Versão do kit/);
  assert.equal(identity.level({ evidenceIdentity: 'Full' }), 'basic');
});

test('consulta que falha mostra indisponível e não interrompe o relatório', t => {
  const { dir, html } = setup(t);
  fs.mkdirSync(path.join(dir, run));
  const { page } = report(html, {}, { fail: /FROM (User|Organization|PermissionSetAssignment)/ });
  assert.match(page, /indisponível/);
  assert.match(page, /Alerta de privilégio: indisponível/);
  assert.ok(!page.includes('Falha com detalhe'));
  assert.doesNotThrow(() => html(rows, { identify: () => { throw new Error('sem sessão'); } }));
  const other = identity.collect(personaCfg, [''], { orgId: '00D000000000009AAA', connect: fakeConnect([]) });
  assert.equal(other.personas[''], undefined);
});

test('identidade pela sessão REST simulada, sem token no resultado', t => {
  require('./posix')(t);
  const { dir } = setup(t);
  const state = path.join(dir, 'state.json');
  fs.writeFileSync(state, JSON.stringify({ orgId: ORG, sandbox: true, records: {}, username: 'simulado@example.invalid' }));
  fs.copyFileSync(path.join(__dirname, 'fake-sf.js'), path.join(dir, 'sf'));
  fs.chmodSync(path.join(dir, 'sf'), 0o755);
  const before = { ...process.env };
  t.after(() => { for (const key of ['PATH', 'FAKE_SF_STATE', 'NODE_OPTIONS']) before[key] === undefined ? delete process.env[key] : process.env[key] = before[key]; });
  Object.assign(process.env, { PATH: dir + path.delimiter + before.PATH, FAKE_SF_STATE: state, NODE_OPTIONS: require('./posix').restStub });
  const found = identity.collect({ orgAlias: 'simulada' }, [''], { orgId: ORG });
  assert.equal(found.org.id, ORG);
  assert.equal(found.org.instance, 'org.fake.invalid');
  assert.ok(!JSON.stringify(found).includes('SEGREDO'));
});

test('title e description da regra chegam ao catálogo', t => {
  const { writeScenarios } = require('../lib/build');
  const { plan } = require('../lib/intake');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-titles-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = JSON.parse(fs.readFileSync(path.join(__dirname, '../examples/intake.json'), 'utf8'));
  const answers = JSON.parse(fs.readFileSync(path.join(__dirname, '../examples/intake-answers.json'), 'utf8'));
  Object.assign(input.rules[0], { title: 'Título da regra', description: 'Descrição da regra' });
  const result = plan(input, answers, 10, { destination: dir });
  writeScenarios(result.scenarios, { destination: dir, owner: result.scope });
  const [first, second] = JSON.parse(fs.readFileSync(path.join(dir, 'scenarios.json'), 'utf8'));
  assert.deepEqual([first.title, first.description], ['Título da regra', 'Descrição da regra']);
  assert.ok(!('title' in second));
});

// The executor itself, with a simulated browser.
for (const on of [false, true]) test('executor com evidência ' + (on ? 'ligada e captura quebrada segue aprovado' : 'desligada não captura'), async t => {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-evidence-run-'));
  fs.cpSync(path.resolve(__dirname, '../lib'), path.join(copy, 'lib'), { recursive: true });
  const salesforce = require(path.join(copy, 'lib/salesforce.js'));
  Object.assign(salesforce, { recordUrl: () => 'simulada', assertOrg: () => {} });
  const access = require(path.join(copy, 'lib/access.js'));
  access.checkScenario = () => {};
  const before = process.env.UTAM_EXECUTION_ID;
  process.env.UTAM_EXECUTION_ID = run;
  let shots = 0;
  const element = { getText: async () => 'Ajuda' };
  global.browser = { url: async () => {}, execute: async () => false, waitUntil: async check => assert.ok(await check()),
    takeScreenshot: async () => { shots++; throw new Error('falha'); } };
  global.utam = { load: async () => ({ getHelp: async () => element }) };
  const write = process.stdout.write;
  t.after(() => {
    process.stdout.write = write;
    if (before === undefined) delete process.env.UTAM_EXECUTION_ID; else process.env.UTAM_EXECUTION_ID = before;
    delete global.browser; delete global.utam;
    fs.rmSync(copy, { recursive: true, force: true });
  });
  const { execute } = require(path.join(copy, 'lib/scenario-runner.js'));
  await execute({ baseDir: copy, orgAlias: 'simulada', evidence: on }, function Page() {},
    { scenarioId: 'ajuda', route: '/lightning/o/Account/list', steps: [{ action: 'text', element: 'getHelp', expected: 'Ajuda' }] });
  assert.equal(shots, on ? 2 : 0);
  assert.equal(fs.existsSync(path.join(copy, '.utam-state/evidence')), on);
});
