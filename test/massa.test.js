const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// Evidence is on by default outside CI; these tests count browser calls, so they turn it off.
process.env.UTAM_EVIDENCE = '0';
const http = require('node:http');
const { promisify } = require('node:util');
const exec = promisify(require('node:child_process').execFile);
const { verifyCase } = require('../lib/scenario-contract');
const root = path.resolve(__dirname, '..');
const ORG = '00D000000000001AAA', RUN = 'a'.repeat(24);

function isolated(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-massa-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  require('./posix')(t);
  fs.cpSync(path.join(root, 'lib'), path.join(dir, 'lib'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'fake-sf.js'), path.join(dir, 'sf'));
  fs.chmodSync(path.join(dir, 'sf'), 0o755);
  const file = path.join(dir, 'state.json');
  const save = data => fs.writeFileSync(file, JSON.stringify(data));
  const state = () => JSON.parse(fs.readFileSync(file));
  save({ orgId: ORG, sandbox: true, counter: 0, records: {}, username: 'sessao', calls: path.join(dir, 'calls') });
  const previous = { ...process.env };
  t.after(() => {
    for (const key of ['PATH', 'FAKE_SF_STATE', 'UTAM_ORG_ID', 'UTAM_EXECUTION_ID', 'UTAM_FIXTURE_FILE', 'NODE_OPTIONS'])
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
  });
  Object.assign(process.env, { NODE_OPTIONS: require('./posix').restStub, PATH: dir + path.delimiter + path.dirname(process.execPath), FAKE_SF_STATE: file, UTAM_ORG_ID: ORG, UTAM_EXECUTION_ID: RUN });
  const put = (name, data) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), typeof data === 'string' ? data : JSON.stringify(data));
  };
  return { dir, put, save, state, load: name => require(path.join(dir, 'lib', name)),
    calls: () => fs.existsSync(path.join(dir, 'calls')) ? fs.readFileSync(path.join(dir, 'calls'), 'utf8') : '',
    cfg: { baseDir: dir, orgAlias: 'sessao', fixtureFactory: 'factory.js', allowDataWrites: true, allowUiWrites: true } };
}
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const RELATED = "exports.create = c => { const id = c.create('Opportunity', { Name: c.run, StageName: 'Novo' });" +
  "return { opportunityId: id, cleanupRelations: [{ object: 'Quote', parentField: 'OpportunityId', markerField: 'Tag__c', parentIds: [id] }] }; };";

test('limpeza devolve contagem por objeto sem IDs, com filhos e bloqueios', t => {
  const { put, save, state, load, cfg } = isolated(t);
  const fixtures = load('fixtures');
  put('factory.js', RELATED);
  const { run, dataFile } = fixtures.start(cfg, {});
  const parent = read(dataFile).opportunityId;
  const quote = tag => ({ attributes: { type: 'Quote' }, OpportunityId: parent, Tag__c: tag });
  save({ ...state(), records: { ...state().records, '0Q0000000000001AAA': quote(run), '0Q0000000000002AAA': quote('alheio') } });
  const owned = read(fixtures.fileFor(run)).owned;
  let failure;
  assert.throws(() => fixtures.cleanup(cfg, run), error => { failure = error; return /propriedade/.test(error.message); });
  assert.deepEqual(failure.cleanupSummary, [{ object: 'Opportunity', found: 1, deleted: 0, preserved: 1 }, { object: 'Quote', found: 2, deleted: 0, preserved: 2 }]);
  // Contar não promove: nada foi excluído nem entrou no manifesto.
  assert.deepEqual(read(fixtures.fileFor(run)).owned, owned);
  assert.equal(Object.keys(state().records).length, 3);
  const records = state().records;
  delete records['0Q0000000000002AAA'];
  save({ ...state(), records });
  const summary = fixtures.cleanup(cfg, run);
  assert.deepEqual(summary, [{ object: 'Opportunity', found: 1, deleted: 1, preserved: 0 }, { object: 'Quote', found: 1, deleted: 1, preserved: 0 }]);
  assert.deepEqual(state().records, {});
  const html = load('html').render({ cleanupSummary: summary, warnings: [{ message: '<b>x' }], cleanupStatus: 'completed' });
  assert.match(html, /Quote: 1 encontrados, 1 excluídos, 0 preservados/);
  assert.match(html, /Aviso: &lt;b&gt;x/);
  assert.doesNotMatch(html, /<p><p>/);
});

test('escopo, grupo e parâmetros separam a massa num único manifesto', t => {
  const { dir, put, state, load, cfg } = isolated(t);
  const fixtures = load('fixtures');
  const keys = (extra, items) => fixtures.groups({ ...cfg, ...extra }, items).map(set => set.scenarios);
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c', fixtureGroup: 'g' }, { id: 'd', fixtureGroup: 'g' }];
  assert.deepEqual(keys({}, items), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(keys({ fixtureScope: 'scenario' }, items), [['a'], ['b'], ['c', 'd']]);
  // A ordem das chaves não cria outra massa.
  assert.deepEqual(keys({}, [{ id: 'a', fixtureParams: { x: 1, y: 2 } }, { id: 'b', fixtureParams: { y: 2, x: 1 } }, { id: 'c', fixtureParams: { x: 2 } }]), [['a', 'b'], ['c']]);
  assert.throws(() => keys({ fixtureScope: 'x' }, items), /fixtureScope/);
  assert.throws(() => keys({}, [{ id: 'a', fixtureParams: [] }]), /fixtureParams/);
  assert.throws(() => keys({}, [{ id: 'a', fixtureGroup: '../x' }]), /fixtureGroup/);
  put('cases/a.json', { fixtureParams: { industry: 'Banking' } });
  assert.throws(() => keys({}, [{ id: 'a', fixtureParams: { industry: 'Retail' } }]), /divergente/);

  fs.copyFileSync(path.join(root, 'fixtures/example.js'), path.join(dir, 'factory.js'));
  const creating = [];
  const made = fixtures.start(cfg, {}, fixtures.groups(cfg, [{ id: 'a' }, { id: 'b' }]), step => creating.push(step));
  assert.deepEqual(creating, [{ done: 0, total: 2, records: 0 }, { done: 0, total: 2, records: 1 },
    { done: 1, total: 2, records: 1 }, { done: 1, total: 2, records: 2 }, { done: 2, total: 2, records: 2 }]);
  assert.equal(Object.keys(made.files).length, 2);
  const industries = Object.values(made.files).map(file => state().records[read(file).accountId].Industry);
  assert.deepEqual(industries, ['Banking', undefined]);
  assert.equal(fs.readdirSync(path.dirname(made.dataFile)).filter(name => /^utam-[a-f0-9]{24}\.json$/.test(name)).length, 1);
  const steps = [];
  assert.deepEqual(fixtures.cleanup(cfg, made.run, step => steps.push(step)), [{ object: 'Account', found: 2, deleted: 2, preserved: 0 }]);
  assert.deepEqual(steps.at(0), { total: 2, remaining: 2, object: 'Account' });
  assert.deepEqual(steps.at(-1), { total: 2, remaining: 0, object: undefined });
  assert.deepEqual(state().records, {});
  assert.deepEqual(fs.readdirSync(path.dirname(made.dataFile)), []);
});

test('falha no segundo grupo compensa a massa do primeiro', t => {
  const { put, state, load, cfg } = isolated(t);
  const fixtures = load('fixtures');
  put('factory.js', "let kept; exports.create = c => { if (kept) { try { kept.create('Account', { Name: c.run }); } catch (e) { throw new Error('bloqueado: ' + e.message); } }" +
    "kept = c; return { id: c.create('Account', { Name: c.run }) }; };");
  const sets = fixtures.groups({ ...cfg, fixtureScope: 'scenario' }, [{ id: 'a' }, { id: 'b' }]);
  const told = [];
  const compensation = { start: () => told.push('start'), progress: step => told.push(step.remaining), finish: (...result) => told.push(...result) };
  assert.throws(() => fixtures.start(cfg, {}, sets, undefined, compensation), error => /já terminou/.test(error.message) && error.compensated && error.cleanupSummary[0].deleted === 1);
  assert.deepEqual(told, ['start', 1, 0, 'completed', 'Account: 1 encontrados, 1 excluídos, 0 preservados']);
  assert.deepEqual(state().records, {});
});

test('fixtureOrgAlias cria e limpa a massa, na mesma org da sessão', t => {
  const { put, save, state, load, cfg: base, calls } = isolated(t);
  const fixtures = load('fixtures'), { preflight } = load('access');
  const cfg = { ...base, fixtureOrgAlias: 'admin', personas: { restrita: { username: 'restrito', alias: 'limitado' }, antiga: 'sessao' } };
  put('factory.js', "exports.create = c => ({ id: c.create('Account', { Name: c.run }) });");
  save({ ...state(), aliases: { limitado: { username: 'restrito' } } });
  const { run } = fixtures.start(cfg, {});
  assert.match(calls(), /admin api request POST/);
  assert.throws(() => fixtures.cleanup(base, run), /diverge/);
  fixtures.cleanup(cfg, run);
  assert.doesNotMatch(calls(), /sessao api request (POST|DELETE)/);
  const check = persona => preflight(cfg, { files: [], expected: [{ id: 'a', spec: 'a.js', writes: false, persona }] });
  assert.equal(check('restrita'), ORG);
  assert.equal(check('antiga'), ORG);
  assert.throws(() => check('desconhecida'), /persona/);
  assert.throws(() => check('constructor'), /persona/);
  const { sessionFor } = load('salesforce');
  const session = sessionFor(cfg, { persona: 'restrita' });
  assert.deepEqual([session.orgAlias, session.fixtureOrgAlias], ['limitado', 'admin']);
  assert.equal(sessionFor(base, { persona: 'antiga' }), base);
  save({ ...state(), aliases: { limitado: { username: 'restrito', orgId: '00D000000000002AAA' } } });
  assert.throws(() => check('restrita'), /outra org/);
  save({ ...state(), aliases: { admin: { orgId: '00D000000000002AAA' } } });
  assert.throws(() => check('antiga'), /orgs diferentes/);
  delete process.env.UTAM_ORG_ID;
  assert.throws(() => fixtures.start(cfg, {}), /orgs diferentes/);
});

test('limpeza com qualquer alias em outra org não exclui nada', t => {
  const { put, save, state, load, cfg: base, calls } = isolated(t);
  const fixtures = load('fixtures'), cfg = { ...base, fixtureOrgAlias: 'admin' };
  put('factory.js', "exports.create = c => ({ id: c.create('Account', { Name: c.run }) });");
  const { run } = fixtures.start(cfg, {});
  const applied = calls().match(/api request (POST|DELETE)/g).length;
  for (const alias of ['sessao', 'admin']) {
    save({ ...state(), aliases: { [alias]: { orgId: '00D000000000002AAA' } } });
    assert.throws(() => fixtures.cleanup(cfg, run), /diverge/, alias);
    assert.equal(calls().match(/api request (POST|DELETE)/g).length, applied);
    assert.equal(Object.keys(state().records).length, 1);
    assert.ok(fs.existsSync(fixtures.fileFor(run)));
  }
  save({ ...state(), aliases: {} });
  assert.throws(() => fixtures.cleanup({ ...cfg, orgAlias: undefined }, run), /alias/);
  fixtures.cleanup(cfg, run);
  assert.deepEqual(state().records, {});
});

const accounts = names => "exports.create = c => ({ ids: c.createMany('Account', " + names + ".map(Name => ({ Name: Name || c.run }))) });";
test('criação e exclusão por REST tratam cada item, sem depender de log do Apex', t => {
  const { put, save, state, load, cfg, calls } = isolated(t);
  const fixtures = load('fixtures');
  put('factory.js', accounts("['um', 'FAIL', 'dois']"));
  assert.throws(() => fixtures.start(cfg, {}), error => {
    assert.match(error.message, /Criação parcial: FIELD_CUSTOM_VALIDATION_EXCEPTION/);
    assert.doesNotMatch(error.message, /sensível/);
    assert.deepEqual(error.cleanupSummary, [{ object: 'Account', found: 2, deleted: 2, preserved: 0 }]);
    return error.compensated;
  });
  assert.deepEqual(state().records, {});
  put('ok.js', accounts("['', '', '']"));
  const three = () => {
    const { run, dataFile } = fixtures.start({ ...cfg, fixtureFactory: 'ok.js' }, {});
    return { run, ids: read(dataFile).ids };
  };
  const refused = (run, message, deleted) => {
    let error;
    assert.throws(() => fixtures.cleanup(cfg, run), failure => { error = failure; return message.test(failure.message); });
    assert.deepEqual(error.cleanupSummary, [{ object: 'Account', found: 3, deleted, preserved: 3 - deleted }]);
    assert.ok(fs.existsSync(fixtures.fileFor(run)));
  };
  // Um item recusado não esconde os outros. A retomada reconhece os já excluídos.
  let made = three();
  save({ ...state(), refuseDelete: made.ids[1] });
  refused(made.run, /DELETE_FAILED/, 2);
  save({ ...state(), refuseDelete: null });
  assert.equal(fixtures.cleanup(cfg, made.run)[0].deleted, 3);
  // Registro que sumiu sem passar pela lixeira não conta como excluído.
  made = three();
  const kept = state().records[made.ids[0]], records = state().records;
  delete records[made.ids[0]];
  save({ ...state(), records });
  refused(made.run, /sem confirmação/, 2);
  save({ ...state(), records: { [made.ids[0]]: kept } });
  fixtures.cleanup(cfg, made.run);
  // Exclusão em cascata e resposta perdida são confirmadas na lixeira.
  made = three();
  save({ ...state(), cascade: made.ids[2] });
  assert.equal(fixtures.cleanup(cfg, made.run)[0].deleted, 3);
  made = three();
  save({ ...state(), lostResponse: true });
  assert.equal(fixtures.cleanup(cfg, made.run)[0].deleted, 3);
  // Objetos sem lixeira.
  save({ ...state(), lostResponse: false, noRecycleBin: true });
  assert.equal(fixtures.cleanup(cfg, three().run)[0].deleted, 3);
  assert.doesNotMatch(calls(), /apex/);
});

test('sessão fixa a org da guarda à exclusão, mesmo se o alias trocar no meio', t => {
  const { put, save, state, load, calls, cfg } = isolated(t);
  const fixtures = load('fixtures'), other = '00D000000000002AAA';
  put('factory.js', RELATED);
  const dml = () => [...calls().matchAll(/request (POST|DELETE) (\w+) (\w+)/g)].map(match => match.slice(1));
  // A troca ocorre logo depois da guarda, da consulta de propriedade ou do queryAll do DELETE.
  for (const swap of [{ after: 'guard' }, { after: 'guard', skip: 1 }, { after: 'query' }, { after: 'queryAll' }]) {
    save({ ...state(), aliases: {}, swap: { ...swap, orgId: other } });
    if (swap.after === 'guard') {
      const { run } = fixtures.start(cfg, {});
      assert.equal(state().aliases.sessao.orgId, other);
      // Uma nova operação lê o alias trocado e é recusada antes de excluir.
      assert.throws(() => fixtures.cleanup(cfg, run), /diverge/);
      save({ ...state(), aliases: {}, swap: { ...swap, orgId: other } });
      fixtures.cleanup(cfg, run);
    } else fixtures.cleanup(cfg, fixtures.start(cfg, {}).run);
    assert.equal(state().aliases.sessao.orgId, other, JSON.stringify(swap));
    assert.deepEqual(state().records, {});
  }
  assert.equal(dml().filter(([method]) => method === 'DELETE').length, 4);
  assert.deepEqual([...new Set(calls().match(/api request .*/g).map(line => line.split(' ').at(-1)))], [ORG]);
});

test('sessão ausente, expirada ou de outra org falha fechada e o token não aparece', t => {
  const { dir, put, save, state, load, calls, cfg } = isolated(t);
  const { connect, createRecords, deleteRecords } = load('salesforce'), { preflight } = load('access'), fixtures = load('fixtures');
  const other = '00D000000000002AAA', rows = [{ attributes: { type: 'Account' }, Name: 'x' }];
  const connection = connect('sessao'), [{ id }] = createRecords(connection, ORG, rows);
  const count = () => calls().match(/request (POST|DELETE)/g).length, before = count(), errors = [];
  const refuses = (action, pattern) => assert.throws(action, error => { errors.push(error.stack + JSON.stringify(error)); return pattern.test(error.message); });
  refuses(() => createRecords(connection, other, rows), /identidade da org/);
  refuses(() => deleteRecords(connection, other, 'Account', [id]), /identidade da org/);
  refuses(() => deleteRecords(connection, ORG, 'Account', ["x' OR"]), /inválido/);
  save({ ...state(), sandbox: false });
  refuses(() => deleteRecords(connection, ORG, 'Account', [id]), /sandbox/);
  save({ ...state(), sandbox: true, expired: true });
  refuses(() => deleteRecords(connection, ORG, 'Account', [id]), /expirou/);
  refuses(() => connect('sessao'), /expirou/);
  for (const [session, message] of [[{ accessToken: null }, /não forneceu o token/], [{ accessToken: '[REDACTED] x' }, /não forneceu o token/], [{ instanceUrl: null }, /sessão utilizável/],
    [{ instanceUrl: 'http://org.fake.invalid' }, /sessão utilizável/], [{ username: null }, /sessão utilizável/], [{ id: null }, /sessão utilizável/]]) {
    save({ ...state(), expired: false, session });
    refuses(() => preflight(cfg, { files: [], expected: [] }), message);
  }
  assert.equal(count(), before);
  assert.deepEqual(Object.keys(state().records), [id]);
  save({ ...state(), session: {}, lostResponse: true, records: {} });
  put('factory.js', RELATED);
  refuses(() => fixtures.start(cfg, {}), /indisponível|REST/);
  // Nem em arquivos, nem em erros, nem ao serializar a conexão.
  assert.doesNotMatch(JSON.stringify(connection) + require('node:util').inspect(connection, { showHidden: true, depth: 5 }), /SEGREDO/);
  assert.doesNotMatch(errors.join('\n'), /SEGREDO/);
  const files = fs.readdirSync(dir, { recursive: true }).map(name => path.join(dir, name))
    .filter(file => path.basename(file) !== 'sf' && fs.statSync(file).isFile());
  assert.ok(files.some(file => file.includes('.utam-state')));
  for (const file of files) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /SEGREDO/, file);
});

test('token vem do comando próprio do CLI ou, nas versões antigas, do org display', t => {
  const { put, save, state, load, calls, cfg } = isolated(t);
  const fixtures = load('fixtures'), other = '00D000000000002AAA';
  // O módulo guarda se o comando existe, então cada versão do CLI precisa de um módulo novo.
  const fresh = () => { delete require.cache[require.resolve(path.join(cfg.baseDir, 'lib/salesforce'))]; return load('salesforce'); };
  put('factory.js', RELATED);
  save({ ...state(), cli: 'new' });
  fixtures.cleanup(cfg, fixtures.start(cfg, {}).run);
  assert.deepEqual(state().records, {});
  assert.match(calls(), /sessao org auth/);
  const users = () => calls().match(/^.* api request (POST|DELETE) .*$/gm).map(line => line.split(' ')[0]);
  assert.deepEqual([...new Set(users())], ['sessao']);

  // O token é pedido pelo usuário, não pelo alias: a troca do alias não muda o dono.
  save({ ...state(), aliases: {}, username: 'criador@example.invalid', swap: { after: 'display', target: 'sessao', orgId: other } });
  assert.equal(fresh().connect('sessao').orgId, ORG);
  assert.equal(state().aliases.sessao.orgId, other);
  assert.match(calls(), /criador@example\.invalid org auth/);
  // Se o próprio login mudou de org entre as leituras, a identidade não confere.
  save({ ...state(), aliases: {}, swap: { after: 'display', target: 'criador@example.invalid', orgId: other } });
  assert.throws(() => fresh().connect('sessao'), /não pertence à org/);

  const before = calls().match(/request (POST|DELETE)/g).length;
  for (const broken of [{ cli: 'hidden' }, { cli: 'new', failToken: true }]) {
    save({ ...state(), aliases: {}, failToken: false, ...broken });
    assert.throws(() => fresh().connect('sessao'), error => /show-access-token nem por org display/.test(error.message) && !/SEGREDO/.test(error.stack));
  }
  save({ ...state(), cli: undefined, failToken: false });
  assert.equal(fresh().connect('sessao').orgId, ORG);
  assert.equal(calls().match(/request (POST|DELETE)/g).length, before);
});

test('avisos apontam massa compartilhada e usuário que ignora validações', t => {
  const { put, save, state, load, cfg } = isolated(t);
  const { warnings } = load('access');
  const run = (expected, extra = {}) => warnings({ ...cfg, ...extra }, { expected });
  const route = '/lightning/r/Account/{{accountId}}/view';
  const items = [{ id: 'muda', kind: 'transition' }, { id: 'le', kind: 'text' }, { id: 'outro', kind: 'text' }];
  put('cases/muda.json', { route }); put('cases/le.json', { route }); put('cases/outro.json', { route: '/lightning/o/Account/list' });
  const shared = run(items);
  assert.deepEqual(shared.map(note => [note.code, note.scenarios]), [['shared-fixture', ['muda', 'le']]]);
  assert.deepEqual(run(items, { fixtureScope: 'scenario' }), []);
  assert.deepEqual(run(items, { fixtureFactory: null }), []);
  const invalid = [{ id: 'erro', kind: 'invalid' }];
  assert.equal(run(invalid)[0].code, 'session-user-unknown');
  const profile = (Name, PermissionsModifyAllData) => ({ PermissionSet: { Name: 'X00e', IsOwnedByProfile: true, Profile: { Name }, PermissionsModifyAllData } });
  const as = (...assignments) => { save({ ...state(), assignments }); return run(invalid, { validationBypass: ['PowerUser'] }); };
  assert.match(as(profile('System Administrator', true))[0].message, /System Administrator, permissão Modify All Data/);
  assert.match(as(profile('Administrador do sistema', true))[0].message, /Modify All Data/);
  assert.match(as(profile('Vendas', false), { PermissionSet: { Name: 'PowerUser' } })[0].message, /bypass PowerUser/);
  assert.deepEqual(as(profile('Vendas', false)), []);
  assert.deepEqual(run([{ id: 'livre', kind: 'text' }]), []);
});

const click = { action: 'click', element: 'getSave' }, shown = { action: 'text', element: 'getOutput', expected: 'Erro' };
const unchanged = { action: 'record', object: 'Opportunity', record: 'opportunityId', field: 'StageName', expectUnchanged: true, timeoutMs: 1 };
const child = { action: 'record', object: 'Quote', parent: 'opportunityId', expectCount: 1, field: 'Name', equals: '{{fixture.opportunityId.Name}}', timeoutMs: 1 };
test('contrato aceita record negativo e de filhos e recusa combinações sem prova', () => {
  const verify = (kind, steps) => verifyCase({ id: 'panel', kind }, { kind, steps });
  const set = { action: 'set', element: 'getInput', value: 'x' };
  verify('invalid', [set, click, shown, unchanged]);
  verify('invalid', [set, click, unchanged, shown]);
  verify('text', [click, child, shown]);
  verify('persistence', [set, click, { ...child, confirmsSave: true }, { action: 'reload' }, shown]);
  verify('text', [{ ...shown, expected: '{{run}} {{fixture.accountId}}' }]);
  assert.throws(() => verify('text', [unchanged, shown]), /depois de um clique/);
  for (const over of [{ expected: 'x' }, { confirmsSave: true }, { expectUnchanged: 'sim' }, { field: undefined }, { expectCount: 1 }])
    assert.throws(() => verify('text', [click, { ...unchanged, ...over }, shown]), /passo 2/, JSON.stringify(over));
  for (const over of [{ expectCount: undefined }, { expectCount: -1 }, { expectCount: 51 }, { equals: undefined }, { field: undefined }, { expectCount: 0 },
    { record: 'x' }, { parent: "x' OR" }, { expected: 'x' }, { equals: '{{fixture.}}' }])
    assert.throws(() => verify('text', [click, { ...child, ...over }, shown]), /passo 2/, JSON.stringify(over));
  assert.throws(() => verify('text', [{ ...shown, expected: '{{run.x}}' }]), /passo 1/);
});

test('executor prova ausência de gravação, filhos criados pela tela e valores da massa', async t => {
  const { put, save, state, load, cfg } = isolated(t);
  const fixtures = load('fixtures'), { execute, takeSaveProof } = load('scenario-runner');
  put('factory.js', RELATED);
  global.browser = { url() {}, refresh() {}, execute: async () => true, async waitUntil(check) { if (!await check()) throw new Error('timeout'); } };
  t.after(() => { delete global.browser; delete global.utam; });
  let count = 0;
  async function attempt(steps, onClick = () => {}, prepare = () => {}) {
    process.env.UTAM_EXECUTION_ID = (++count).toString(16).padStart(24, 'b');
    save({ ...state(), records: {} });
    const { run, dataFile } = fixtures.start(cfg, {}), id = read(dataFile).opportunityId;
    process.env.UTAM_FIXTURE_FILE = dataFile;
    const change = fn => { const current = state(); fn(current.records, id, run); save(current); };
    change(prepare);
    const base = { isVisible: () => true };
    global.utam = { load: () => ({ getSave: () => ({ ...base, click() { change(onClick); } }), getOutput: () => ({ ...base, getText: () => run }) }) };
    let error;
    try { await execute(cfg, {}, { route: '/lightning/r/Opportunity/{{opportunityId}}/view', scenarioId: 'panel', steps }); } catch (failure) { error = failure; }
    return { error: error?.message, proof: takeSaveProof() };
  }
  const quote = (over = {}, key = '0Q0000000000001AAA') => (records, id, run) => {
    records[key] = { attributes: { type: 'Quote' }, OpportunityId: id, Tag__c: run, Name: run, ...over };
  };
  const ok = await attempt([click, { ...shown, expected: '{{run}}' }, unchanged]);
  assert.deepEqual(ok, { error: undefined, proof: { source: 'record-query', object: 'Opportunity', field: 'StageName', unchanged: true } });
  assert.match((await attempt([click, unchanged], (records, id) => { records[id].StageName = 'Outro'; })).error, /nada deveria ser gravado/);
  const created = await attempt([click, child, unchanged, { ...shown, expected: undefined, match: '^{{fixture.opportunityId.Name}}$' }], quote());
  assert.equal(created.error, undefined);
  assert.equal(created.proof.count, 1);
  assert.equal(created.proof.checks.length, 2);
  assert.match((await attempt([click, child])).error, /Registro sem o valor esperado/);
  assert.match((await attempt([click, child], quote({ Name: 'outro' }))).error, /Registro sem o valor esperado/);
  assert.match((await attempt([click, child], quote({ Tag__c: 'alheio' }))).error, /propriedade comprovada/);
  assert.match((await attempt([click, child], undefined, quote())).error, /antes de salvar/);
  const none = { action: 'record', object: 'Quote', parent: 'opportunityId', expectCount: 0, timeoutMs: 1 };
  assert.equal((await attempt([click, none])).error, undefined);
  assert.match((await attempt([click, none], quote())).error, /nada deveria ser gravado/);
  assert.match((await attempt([click, { ...none, object: 'Case' }])).error, /cleanupRelations/);
  assert.match((await attempt([{ ...shown, expected: '{{fixture.ausente}}' }])).error, /Valor ausente/);
  assert.match((await attempt([{ ...shown, expected: '{{fixture.opportunityId.Vazio}}' }])).error, /Valor ausente/);
});

test('sf no Windows usa a entrada JavaScript, sem shell', () => {
  const { sfCommand } = require('../lib/salesforce');
  const resolve = (files, env = { Path: '"C:\\npm";C:\\sf\\bin' }) => sfCommand({ platform: 'win32', env, exists: file => files.includes(file) });
  assert.deepEqual(sfCommand({ platform: 'linux' }), { file: 'sf', prefix: [] });
  const script = 'C:\\npm\\node_modules\\@salesforce\\cli\\bin\\run.js';
  assert.deepEqual(resolve(['C:\\npm\\sf.cmd', script]), { file: process.execPath, prefix: [script] });
  assert.deepEqual(resolve(['C:\\sf\\bin\\sf.cmd', 'C:\\sf\\client\\bin\\run.js', 'C:\\sf\\client\\bin\\node.exe']),
    { file: 'C:\\sf\\client\\bin\\node.exe', prefix: ['C:\\sf\\client\\bin\\run.js'] });
  assert.deepEqual(resolve(['C:\\sf\\bin\\sf.exe']), { file: 'C:\\sf\\bin\\sf.exe', prefix: [] });
  assert.throws(() => resolve(['C:\\npm\\sf.cmd']), /não reconhecida/);
  assert.throws(() => resolve([]), /não encontrado/);
});

// Cópia executável do kit, com um servidor WebDriver local.
async function runnable(t, { dir, put, cfg }) {
  for (const item of ['package.json', 'bin', 'wdio.conf.js', 'kit-manifest.json']) fs.cpSync(path.join(root, item), path.join(dir, item), { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  const server = http.createServer((req, res) => {
    req.resume();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ value: req.url === '/session' ? { sessionId: 's', capabilities: { browserName: 'chrome', browserVersion: '120', platformName: 'mac' } } : null }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  fs.appendFileSync(path.join(dir, 'wdio.conf.js'), "\nObject.assign(exports.config, { hostname: '127.0.0.1', port: " + server.address().port +
    ", path: '/', connectionRetryCount: 0, capabilities: [{ browserName: 'chrome', 'wdio:enforceWebDriverClassic': true }] });");
  const { baseDir, ...stored } = cfg;
  put('utam.project.json', { ...stored, suites: { smoke: ['specs/*.js'] } });
  const env = { NODE_OPTIONS: process.env.NODE_OPTIONS, PATH: process.env.PATH + ':/usr/bin:/bin', HOME: dir, FAKE_SF_STATE: process.env.FAKE_SF_STATE, UTAM_DISABLE_METRICS: '1' };
  return { cli: (...args) => exec(process.execPath, ['bin/utam-kit.js', ...args], { cwd: dir, env, timeout: 40000 }),
    report: () => read(path.join(dir, '.utam-state/reports/latest.json')) };
}
test('WDIO real entrega a cada cenário a massa do seu grupo e registra resumo e avisos', async t => {
  const kit = isolated(t), { dir, put, save, state } = kit;
  const { cli, report: latest } = await runnable(t, kit);
  put('factory.js', "exports.create = c => ({ accountId: c.create('Account', { Name: c.run }), tipo: c.params.tipo || 'base' });");
  put('scenarios.json', [{ id: 'base', kind: 'persistence', spec: 'specs/a.js', writes: true }, { id: 'par', kind: 'text', spec: 'specs/a.js', writes: false },
    { id: 'pme', kind: 'text', spec: 'specs/a.js', writes: false, fixtureParams: { tipo: 'pme' } }]);
  put('specs/a.js', "const { data } = require('../lib/data'); describe('massa', () => { for (const [id, tipo] of [['base','base'],['pme','pme'],['par','base']])" +
    "it('[' + id + '] tipo', () => expect(data().tipo).toBe(tipo)); });");
  save({ ...state(), counter: 0 });
  try { await cli('run'); }
  catch (error) { assert.fail(error.stdout + error.stderr); }
  const report = latest();
  assert.equal(report.status, 'passed');
  assert.deepEqual(report.cleanupSummary, [{ object: 'Account', found: 2, deleted: 2, preserved: 0 }]);
  assert.deepEqual(report.warnings.map(note => note.scenarios), [['base', 'par']]);
  const live = fs.readFileSync(path.join(dir, '.utam-state/live', report.run + '.jsonl'), 'utf8');
  assert.match(live, /"warning"/);
  assert.match(live, /Account: 2 encontrados, 2 excluídos/);
  assert.deepEqual(state().records, {});
});

test('criação sem confirmação fica pendente e compensação recusada fica como falha', async t => {
  const kit = isolated(t), { put, save, state } = kit;
  const { cli, report } = await runnable(t, kit);
  put('scenarios.json', [{ id: 'base', kind: 'text', spec: 'specs/a.js', writes: false }]);
  put('specs/a.js', "it('[base] x', () => {});");
  const attempt = async (...args) => {
    await assert.rejects(cli('run', ...args), error => error.code === 1);
    return report();
  };
  // O WDIO e o ensaio passam por caminhos diferentes até o mesmo estado.
  for (const args of [[], ['--stop-after-fixtures']]) {
    put('factory.js', "exports.create = c => ({ id: c.create('Account', { Name: c.run }) });");
    save({ ...state(), lostResponse: true });
    const pending = await attempt(...args);
    assert.deepEqual([pending.status, pending.cleanupStatus, pending.failure.cleanupFailure], ['cleanup-pending', 'pending', undefined]);
    assert.match(pending.recovery.command, new RegExp(pending.run));
    assert.equal(Object.keys(state().records).length, 1);
    save({ ...state(), lostResponse: false });
    await cli('cleanup', '--run', pending.run);
    assert.deepEqual(state().records, {});

    put('factory.js', "exports.create = c => { c.create('Account', { Name: c.run }); throw new Error('parou'); };");
    save({ ...state(), failDelete: 'Account' });
    const failed = await attempt(...args);
    assert.deepEqual([failed.status, failed.cleanupStatus, failed.recovery], ['cleanup-failed', 'failed', undefined]);
    assert.match(failed.failure.cleanupFailure, /compensação/);
    assert.deepEqual(failed.cleanupSummary, [{ object: 'Account', found: 1, deleted: 0, preserved: 1 }]);
    save({ ...state(), failDelete: null });
    await cli('cleanup', '--run', failed.run);
    assert.deepEqual(state().records, {});
  }
});

test('fixtureFactory no caso usa outra fábrica, num grupo próprio, com o mesmo manifesto', t => {
  const { put, state, load, cfg } = isolated(t);
  const fixtures = load('fixtures');
  put('factory.js', "exports.create = c => ({ accountId: c.create('Account', { Name: c.run, Industry: 'Padrao' }) });");
  put('fixtures/vg.js', "exports.create = c => ({ accountId: c.create('Account', { Name: c.run, Industry: 'VG' }) });");
  put('cases/a.json', {});
  put('cases/b.json', { fixtureFactory: 'fixtures/vg.js' });
  put('cases/c.json', { fixtureFactory: './factory.js' });
  const sets = fixtures.groups(cfg, [{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  // The default factory, named in a case, is the same data as no factory at all.
  assert.deepEqual(sets.map(set => [set.factory, set.scenarios]), [[null, ['a', 'c']], ['./fixtures/vg.js', ['b']]]);
  assert.deepEqual(fixtures.factories(cfg, [{ id: 'a' }, { id: 'b' }]), ['./fixtures/vg.js']);
  const made = fixtures.start(cfg, {}, sets);
  const industry = key => state().records[read(made.files[key]).accountId].Industry;
  assert.deepEqual(sets.map(set => industry(set.key)), ['Padrao', 'VG']);
  assert.deepEqual(fixtures.cleanup(cfg, made.run), [{ object: 'Account', found: 2, deleted: 2, preserved: 0 }]);
});
test('fixtureFactory fora do projeto, absoluta ou sem extensão de código é recusada', t => {
  const { put, load, cfg } = isolated(t);
  const fixtures = load('fixtures');
  for (const value of ['../fora.js', '/etc/x.js', 'C:/x.js', 'fixtures/vg.json', 'a/../../b.js', 42]) {
    put('cases/x.json', { fixtureFactory: value });
    assert.throws(() => fixtures.groups(cfg, [{ id: 'x' }]), /fixtureFactory inválida/, String(value));
  }
  put('cases/x.json', { fixtureFactory: 'fixtures/vg.js' });
  assert.throws(() => fixtures.groups(cfg, [{ id: 'x', fixtureFactory: 'fixtures/outra.js' }]), /divergente/);
});
