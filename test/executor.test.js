const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// Evidence is on by default outside CI; these tests count browser calls, so they turn it off.
process.env.UTAM_EVIDENCE = '0';

const orgId = '00D000000000001AAA';
function isolated(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-executor-'));
  fs.cpSync(path.resolve(__dirname, '../lib'), path.join(dir, 'lib'), { recursive: true });
  const stateFile = path.join(dir, 'state.json');
  fs.writeFileSync(stateFile, JSON.stringify({ orgId, sandbox: true, counter: 0, records: {} }));
  fs.copyFileSync(path.join(__dirname, 'fake-sf.js'), path.join(dir, 'sf'));
  fs.chmodSync(path.join(dir, 'sf'), 0o755);
  const before = { ...process.env };
  Object.assign(process.env, { NODE_OPTIONS: require('./posix').restStub, PATH: dir + path.delimiter + path.dirname(process.execPath),
    FAKE_SF_STATE: stateFile, UTAM_ORG_ID: orgId, UTAM_EXECUTION_ID: 'b'.repeat(24) });
  t.after(() => {
    for (const key of ['PATH', 'FAKE_SF_STATE', 'UTAM_ORG_ID', 'UTAM_EXECUTION_ID']) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
    delete global.browser;
    delete global.utam;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, load: name => require(path.join(dir, 'lib', name)),
    state: () => JSON.parse(fs.readFileSync(stateFile)), cfg: { baseDir: dir, orgAlias: 'simulated', allowUiWrites: true } };
}
const waitUntil = async (check, options) => {
  for (let i = 0; i < 3; i++) { try { if (await check()) return; } catch { /* repetir */ } }
  throw new Error(options.timeoutMsg);
};
const route = '/lightning/o/Account/list';

test('contains e match comparam parte do texto e respeitam o aceite', () => {
  const { executable } = require('../lib/scenario-contract');
  const make = (step, expected = 'Ajuda') => executable({ id: 'x', kind: 'text',
    effective: { route, expected, steps: [{ action: 'text', element: 'getHelp', ...step }] } });
  assert.equal(make({ contains: 'Ajuda' }).expected, 'Ajuda');
  assert.equal(make({ match: '^Ajuda\\s+mensagem' }).expected, 'Ajuda');
  assert.throws(() => make({ contains: 'Outro' }), /diverge do aceite/);
  assert.throws(() => make({ match: '^Outro' }), /diverge do aceite/);
  assert.throws(() => make({ match: '(' }), /expressão inválida/);
  // A pattern that also accepts another result proves nothing about the agreed one.
  assert.throws(() => make({ match: '.*' }, 'Aprovado'), /texto vazio/);
  for (const match of ['.+', 'Aprovado|Reprovado', '(Aprovado)?.', 'Aprovado?', 'Aprovad.', '[Aprovado]'])
    assert.throws(() => make({ match }, 'Aprovado'), /diverge do aceite/);
  assert.equal(make({ match: '^Status: Aprovado$' }, 'Aprovado').expected, 'Aprovado');
  assert.equal(make({ match: 'Total \\(1\\)' }, 'Total (1)').expected, 'Total (1)');
  // An escape is not the text written in it: \x20 is a space and accepts "30 unidades".
  for (const match of ['\\x20', '\\u0020', 'x{20}', '20*', '2\\d0'])
    assert.throws(() => make({ match }, '20'), /diverge do aceite/);
  assert.equal(make({ match: '^20+\\s?unidades$' }, '20').expected, '20');
  assert.throws(() => make({ contains: '' }), /expected, contains ou match/);
  assert.throws(() => make({ contains: 'Ajuda', expected: 'Ajuda' }), /expected, contains ou match/);
});

test('check e dialog são escritas; transição e gravação recusam comparação parcial', () => {
  const { executable } = require('../lib/scenario-contract');
  const scenario = steps => executable({ id: 'x', kind: 'visibility', effective: { route, steps } });
  const visible = { action: 'visible', element: 'getContent' };
  assert.equal(scenario([{ action: 'check', element: 'getBox' }, visible]).writes, true);
  const confirm = { action: 'dialog', response: 'dismiss' }, click = { action: 'click', element: 'getCancel' };
  assert.equal(scenario([confirm, click, visible]).writes, true);
  assert.throws(() => scenario([confirm, visible]), /imediatamente antes do click/);
  assert.throws(() => scenario([{ action: 'dialog' }, click, visible]), /accept ou dismiss/);
  const read = { action: 'text', element: 'getStatus', expected: 'Novo' };
  assert.throws(() => executable({ id: 'x', kind: 'transition', effective: { route,
    steps: [read, click, { action: 'text', element: 'getStatus', contains: 'Ativo' }] } }), /sem contains ou match/);
  assert.throws(() => executable({ id: 'x', kind: 'persistence', effective: { route, steps: [
    { action: 'set', element: 'getInput', value: 'v' }, { action: 'hidden', element: 'getToast' }, click,
    { action: 'text', element: 'getToast', contains: 'Salvo', confirmsSave: true }, { action: 'reload' },
    { action: 'text', element: 'getOutput', expected: 'v' }] } }), /sem contains ou match/);
});

test('executor compara trechos, diagnostica invisível, marca o checkbox e responde ao diálogo', async t => {
  require('./posix')(t);
  const { cfg, load } = isolated(t);
  const { execute } = load('scenario-runner');
  const events = [];
  let checked = false, open = false, opens = true;
  const label = { click: () => { checked = !checked; events.push('label'); } };
  global.browser = { url() {}, waitUntil,
    on: name => events.push('on ' + name), off: name => events.push('off ' + name),
    execute: async script => {
      if (script.name === 'findCheckbox') return { count: 1, checked, disabled: false, target: label };
      if (script.name === 'reveal') return 'free';
      return false;
    },
    acceptAlert: async () => {
      if (!open) throw new Error('no such alert');
      open = false; events.push('accept');
    },
    dismissAlert: async () => {
      if (!open) throw new Error('no such alert');
      open = false; events.push('dismiss');
    } };
  const element = { element: { element: {} }, isVisible: () => true, getText: () => 'Ajuda\nmensagem',
    click: () => { events.push('click'); open = opens; } };
  global.utam = { load: () => ({ getContent: () => element, getHidden: () => ({ isVisible: () => false }) }) };
  const run = steps => execute(cfg, {}, { scenarioId: 'x', route, steps });
  const text = { action: 'text', element: 'getContent', contains: 'mensagem' };
  await run([text, { action: 'text', element: 'getContent', match: 'Ajuda\\s+mensagem' }]);
  await assert.rejects(run([{ ...text, contains: 'ausente' }]), /Resultado esperado não apareceu/);
  await assert.rejects(run([{ action: 'visible', element: 'getHidden' }]), error =>
    error.category === 'application-candidate' && /presente, mas invisível/.test(error.message));

  await run([{ action: 'check', element: 'getContent' }, { action: 'check', element: 'getContent' }]);
  assert.equal(checked, true);
  assert.equal(events.filter(event => event === 'label').length, 1);
  await run([{ action: 'uncheck', element: 'getContent' }]);
  assert.equal(checked, false);

  events.length = 0;
  const click = { action: 'click', element: 'getContent' };
  await run([{ action: 'dialog', response: 'accept' }, click, text]);
  await run([{ action: 'dialog', response: 'dismiss' }, click, text]);
  assert.deepEqual(events.filter(event => event !== 'click'),
    ['on dialog', 'accept', 'off dialog', 'on dialog', 'dismiss', 'off dialog']);
  opens = false;
  events.length = 0;
  await assert.rejects(run([{ action: 'dialog', response: 'accept', timeoutMs: 1 }, click, text]), /Nenhum diálogo/);
  assert.equal(events.at(-1), 'off dialog');
  cfg.allowUiWrites = false;
  await assert.rejects(run([{ action: 'check', element: 'getContent' }]), /allowUiWrites/);
});

test('nativeClick recusa alvo coberto sem clique por JavaScript', async t => {
  const { dir, load } = isolated(t);
  fs.symlinkSync(path.resolve(__dirname, '../node_modules'), path.join(dir, 'node_modules'), 'dir');
  const { nativeClick } = load('utam-component');
  let clicks = 0, state = 'covered';
  global.browser = { execute: async script => script.name === 'reveal' ? state : false, $: async () => node };
  const node = { click: () => { clicks++; } };
  await assert.rejects(nativeClick(node, { timeoutMs: 1 }), error => error.category === 'click-intercepted');
  assert.equal(clicks, 0);
  state = 'free';
  await nativeClick(node);
  await nativeClick({ element: { element: node } });
  await nativeClick({ 'element-6066-11e4-a52e-4f735466cecf': 'id' });
  assert.equal(clicks, 3);
});

test('explore cria a massa, grava a árvore, fecha a sessão e limpa mesmo com falha', async t => {
  require('./posix')(t);
  const { dir, cfg, load, state } = isolated(t);
  const { explore } = load('explore');
  fs.writeFileSync(path.join(dir, 'factory.js'), "exports.create = c => ({ accountId: c.create('Account', {Name:c.run}) });");
  Object.assign(cfg, { fixtureFactory: 'factory.js', allowDataWrites: true });
  const records = () => Object.keys(state().records);
  const calls = [];
  let fail = false;
  const session = { url: async () => { calls.push('url'); }, deleteSession: async () => { calls.push('close'); },
    execute: async () => {
      if (fail) throw new Error('falha da tela');
      const item = { tag: 'c-host', attrs: [['data-record-id', null]], label: '', level: 0, shadow: false };
      return { lines: [item], matches: [[item]], count: 3, hosts: 1, truncated: false, busy: false };
    } };
  const options = { route: '/lightning/r/Account/{{accountId}}/view', match: 'alvo' };
  const deps = { open: async () => session, interval: 1, stateDir: path.join(dir, 'out') };
  const result = await explore(cfg, options, deps);
  assert.deepEqual(result.matches, ['c-host[data-record-id]']);
  assert.match(fs.readFileSync(result.file, 'utf8'), /Árvore/);
  assert.deepEqual(calls, ['url', 'close']);
  const manifests = () => fs.readdirSync(path.join(dir, '.utam-state', 'runs')).filter(name => name.endsWith('.json'));
  assert.deepEqual(manifests(), []);
  fail = true;
  await assert.rejects(explore(cfg, options, deps), /falha da tela/);
  assert.deepEqual(manifests(), []);
  assert.equal(calls.at(-1), 'close');
  assert.equal(process.env.UTAM_FIXTURE_FILE, undefined);
  await assert.rejects(explore({ ...cfg, allowDataWrites: false }, options, deps), /allowDataWrites/);
  await assert.rejects(explore(cfg, { route: 'https://exemplo' }, deps), /Rota Lightning/);
  assert.equal(records().length, 0);
});

test('explore tolera página sem body, nós nulos, slot e shadow sintético', () => {
  const { runInNewContext } = require('node:vm');
  const { snapshot } = require('../lib/explore');
  const names = ['Opportunity', 'Quantidade_de_Vidas__c', 'sfdc:RecordField.Opportunity.Quantidade_de_Vidas__c'];
  const read = (document, pathname = '/lightning/r/x') => runInNewContext('(' + snapshot + ')("alvo", 40, 100, names)',
    { document, location: { pathname }, names });
  const loading = read({ body: null, readyState: 'loading', querySelector: () => null }, '/secur/frontdoor.jsp');
  assert.equal(loading.ready, false);
  assert.equal(loading.count, 0);

  // Detached nodes: no parent and no host.
  const element = (localName, attributes = {}, children = [], text = '') => ({ localName, children,
    attributes: Object.entries(attributes).map(([name, value]) => ({ name, value })),
    childNodes: [null, ...(text ? [{ nodeType: 3, nodeValue: text }] : []), ...children], textContent: text,
    getAttribute: name => attributes[name] ?? null, hasAttribute: name => name in attributes });
  const label = element('label', {}, [], 'Quantidade de Vidas');
  const slot = element('slot', {}, [null]);
  const field = element('lightning-output-field', { 'data-id': 'Quantidade_de_Vidas__c', 'data-value': 'SEGREDO',
    'field-api-name': 'ignorado', 'data-field-api-name': 'Quantidade_de_Vidas__c',
    'data-target-selection-name': 'sfdc:RecordField.Opportunity.Quantidade_de_Vidas__c',
    class: 'slds-AnaPaula lightning-output-field' }, [label]);
  const host = element('c-host', { 'data-name': 'Cliente Sigiloso' }, [null, slot]);
  host.shadowRoot = { children: [null, field] };
  // Dynamic content of a custom component: record names in headings, tabs, buttons and attributes.
  const dynamic = [
    element('h2', { title: 'Cliente Sigiloso' }, [], 'Cliente Sigiloso alvo'),
    element('a', { role: 'tab', 'data-id': 'Acme', 'data-tab-value': 'Acme' }, [], 'Cliente Sigiloso'),
    element('button', { 'aria-label': 'Editar Cliente Sigiloso', name: 'Acme', 'data-label': 'Etapa: Sigilosa' }, [], 'Sigiloso'),
    element('lightning-input', {}, [element('label', {}, [], 'Sigiloso da linha')]),
    element('th', { scope: 'col', placeholder: 'Sigiloso' }, [], 'Sigiloso'),
    // A shape that looks like code proves nothing about where the value came from.
    element('button', { 'data-testid': 'customer-AnaPaulaTeste', 'data-id': 'clienteConfidencial',
      name: 'Pessoa__c', class: 'anaPaula', type: 'button', role: 'AnaPaula' }, [], 'alvo'),
    element('button', { 'data-id': 'records-lwc-detail' })
  ];
  const result = read({ body: element('body', {}, [null, host, { nodeType: 8 }, ...dynamic]), readyState: 'complete', querySelector: () => null });
  assert.equal(result.ready, true);
  assert.deepEqual(Array.from(result.matches[0], item => item.tag), ['h2']);
  const text = require('../lib/explore').render(result, []);
  assert.match(text, /lightning-output-field\[data-id="Quantidade_de_Vidas__c"\]\[data-value\]\[data-field-api-name="Quantidade_de_Vidas__c"\]/);
  assert.match(text, /\[data-target-selection-name="sfdc:RecordField\.Opportunity\.Quantidade_de_Vidas__c"\]\[class="lightning-output-field"\]/);
  assert.match(text, /# lightning-output-field[^\n]*\n\s+label "Quantidade de Vidas"/);
  assert.match(text, /button\[data-testid\]\[data-id\]\[name\]\[class\]\[type="button"\]\[role\]/);
  assert.match(text, /button\[data-id="records-lwc-detail"\]/);
  assert.equal(result.matches.length, 2);
  assert.match(text, /c-host\[data-name\]/);
  assert.doesNotMatch(text, /SEGREDO|Sigilos|Acme|alvo|AnaPaula|anaPaula|Confidencial|Pessoa__c/);
});

test('explore repete a leitura durante o carregamento e informa a fase da falha', async t => {
  require('./posix')(t);
  const { dir, cfg, load } = isolated(t);
  const { explore } = load('explore');
  const ready = { ready: true, lines: [], matches: [], count: 2, hosts: 0, truncated: false, busy: false };
  let reads = 0, broken = false;
  const session = { url: async () => {}, deleteSession: async () => {}, execute: async () => {
    if (broken || ++reads === 1) throw new TypeError('documento substituído');
    return reads === 2 ? { ...ready, ready: false, count: 0 } : ready;
  } };
  const deps = { open: async () => session, interval: 1, stateDir: path.join(dir, 'out') };
  assert.equal((await explore(cfg, { route }, deps)).settled, true);
  broken = true;
  await assert.rejects(explore(cfg, { route, timeoutMs: 5 }, deps), /fase leitura da tela: documento substituído/);
});

test('explore lê os API names dos objetos da rota uma vez, antes do navegador', async t => {
  require('./posix')(t);
  const { dir, cfg, load } = isolated(t);
  const { explore } = load('explore');
  const order = [], passed = [];
  const session = { url: async () => {}, deleteSession: async () => {}, execute: async (script, match, depth, limit, names) => {
    passed.push(names);
    return { ready: true, lines: [], matches: [], count: 1, hosts: 0, truncated: false, busy: false };
  } };
  const deps = { interval: 1, stateDir: path.join(dir, 'out'), open: async () => { order.push('browser'); return session; },
    describe: object => { order.push(object); return { name: object, fields: [{ name: 'Amount' }] }; } };
  await explore(cfg, { route: '/lightning/o/Opportunity/list' }, deps);
  assert.deepEqual(order, ['Opportunity', 'browser']);
  assert.ok(passed[0].includes('Amount') && passed[0].includes('Opportunity.Amount'));
  await explore(cfg, { route }, { ...deps, describe: () => { throw new Error('indisponível'); } });
  assert.deepEqual(passed.at(-1), []);
});

test('explore soma os objetos de --object e avisa quando o seletor ficou omitido', async t => {
  require('./posix')(t);
  const { dir, cfg, load } = isolated(t);
  const { explore } = load('explore');
  const described = [];
  const item = names => ({ tag: 'lightning-output-field', level: 0, shadow: false, label: '',
    attrs: [['data-id', names.includes('Quantidade__c') ? 'Quantidade__c' : null], ['data-value', null]] });
  const session = { url: async () => {}, deleteSession: async () => {}, execute: async (script, match, depth, limit, names) =>
    ({ ready: true, lines: [], matches: [[item(names)]], count: 1, hosts: 0, truncated: false, busy: false }) };
  const deps = { open: async () => session, interval: 1, stateDir: path.join(dir, 'out'), describe: object => {
    if (object === 'Errado') throw new Error('não existe');
    described.push(object);
    return { name: object, fields: object === 'OpportunityLineItem' ? [{ name: 'Quantidade__c' }] : [] };
  } };
  const options = { route: '/lightning/o/Opportunity/list', match: 'x' };
  const without = await explore(cfg, options, deps);
  assert.equal(without.hint, 'valores omitidos: [data-id] em lightning-output-field; informe --object <Objeto> se for campo de outro objeto');
  assert.ok(fs.readFileSync(without.file, 'utf8').includes(without.hint));
  const full = await explore(cfg, { ...options, objects: ['OpportunityLineItem', 'Opportunity'] }, deps);
  assert.equal(full.hint, undefined);
  assert.deepEqual(full.matches, ['lightning-output-field[data-id="Quantidade__c"][data-value]']);
  assert.deepEqual(described, ['Opportunity', 'Opportunity', 'OpportunityLineItem']);
  await assert.rejects(explore(cfg, { ...options, objects: ['Errado'] }, deps), /--object: Errado/);
  await assert.rejects(explore(cfg, { ...options, objects: ['a b'] }, deps), /API name/);
});
