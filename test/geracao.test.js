const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { plan } = require('../lib/intake');
const { build, writeScenarios } = require('../lib/build');
const { expand } = require('../lib/patterns');
const { executable, verifyCase } = require('../lib/scenario-contract');
const { assemble } = require('../lib/assemble');
const { manifest } = require('../lib/upgrade');

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'utam-geracao-'));
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const rule = (overrides = {}) => ({ id: 'accountStatus', kind: 'text', action: 'abrir conta', expected: 'Ativa',
  authority: 'acceptance', source: 'AC-1', route: '/lightning/o/Account/list',
  selectors: { root: 'account-panel', content: 'account-status' }, ...overrides });
const input = (rules, scope = 'Conta') => ({ scope, mode: 'generate', fixtureStrategy: 'factory.js', rules });
const bindings = { input: 'getName', invalid: 'x', value: 'Nome válido', save: 'getSave', error: 'getError',
  expected: 'Nome inválido', success: 'getToast', message: 'Gravado', output: 'getOutput', saved: 'Nome válido',
  field: 'Name' };
const required = { output: 'getOutput', previous: 'Antigo', marker: 'getMarker', trigger: 'getToggle',
  input: 'getName', save: 'getSave', error: 'getError', expected: 'Preencha o nome', field: 'Name' };
const scenario = (kind, pattern, expected, values) => ({ id: 'model', kind,
  effective: { route: '/lightning/o/Account/list', pattern, expected, bindings: values } });
const without = (steps, index) => steps.filter((_, i) => i !== index);

test('invalidRecovery gera o caso completo e o contrato exige cada prova', () => {
  const made = executable(scenario('invalid', 'invalidRecovery', 'Nome inválido', bindings));
  assert.equal(made.model, 'invalidRecovery');
  assert.equal(made.expected, 'Nome inválido');
  assert.equal(made.writes, true);
  const entry = { id: 'model', kind: 'invalid', expected: made.expected };
  verifyCase(entry, { model: made.model, kind: 'invalid', steps: made.steps });
  // Sem mensagem, sem ausência prévia, sem confirmação, sem recarga ou sem leitura final.
  for (const index of [0, 3, 5, 7, 8, 9])
    assert.throws(() => verifyCase(entry, { model: made.model, steps: without(made.steps, index) }), /model/);
  assert.throws(() => executable(scenario('invalid', 'invalidRecovery', 'Nome inválido',
    { ...bindings, value: 'x' })), /corrija/);
  assert.throws(() => executable(scenario('invalid', 'invalidRecovery', 'Outra mensagem',
    { ...bindings, expected: 'Nome inválido' })), /mensagem/);
  const record = executable(scenario('invalid', 'invalidRecoveryRecord', 'Nome inválido',
    { ...bindings, object: 'Account', record: 'accountId', field: 'Name' }));
  verifyCase(entry, { model: record.model, steps: record.steps });
  assert.throws(() => verifyCase(entry, { model: 'inventado', steps: made.steps }), /modelo desconhecido/);
});

test('requiredOnSave exige estado inicial, mensagem e prova de que nada foi gravado', () => {
  const made = executable(scenario('required', 'requiredOnSave', 'Preencha o nome', required));
  const entry = { id: 'model', kind: 'required', expected: made.expected };
  verifyCase(entry, { model: made.model, steps: made.steps });
  for (const index of [0, 1, 3, 4, 5, 7, 8, 9])
    assert.throws(() => verifyCase(entry, { model: made.model, steps: without(made.steps, index) }), /modelo requiredOnSave/);
  const record = executable(scenario('required', 'requiredOnSaveRecord', 'Preencha o nome',
    { ...required, object: 'Account', record: 'accountId', field: 'Name' }));
  verifyCase(entry, { model: record.model, steps: record.steps });
  assert.throws(() => verifyCase(entry, { model: record.model, steps: made.steps }), /expectUnchanged/);
  const changed = made.steps.map((step, i) => i === 9 ? { ...step, expected: '' } : step);
  assert.throws(() => verifyCase(entry, { model: made.model, steps: changed }), /mesmo valor/);
});

test('required separa o texto do aceite do valor verificado', () => {
  const run = (expected, extra = {}) => executable({ id: 'r', kind: 'required',
    effective: { route: '/lightning/o/Account/list', expected, ...extra } });
  const made = run('O nome é obrigatório');
  assert.equal(made.steps[0].expected, 'true');
  assert.equal(made.expected, 'O nome é obrigatório');
  assert.equal(run('false').steps[0].expected, 'false');
  assert.equal(run('Campo livre', { verifiedValue: 'false' }).steps[0].expected, 'false');
  const attribute = expected => [{ action: 'attribute', element: 'getContent', attribute: 'aria-required', expected }];
  assert.throws(() => run('false', { steps: attribute('true') }), /diverge/);
  assert.throws(() => run('Livre', { verifiedValue: 'false', steps: attribute('true') }), /verifiedValue/);
});

test('component informado na regra chega ao catálogo', () => {
  const destination = temp();
  build(input([rule({ component: 'accountCard' })]), {}, { destination });
  assert.equal(JSON.parse(read(destination, 'scenarios.json'))[0].component, 'accountCard');
});

test('--replace regenera só o que o mesmo plano gerou e ninguém editou', () => {
  const destination = temp();
  const next = input([rule({ expected: 'Inativa' })]);
  build(input([rule()]), {}, { destination });
  assert.deepEqual(build(input([rule()]), {}, { destination }).changes, []);
  assert.throws(() => build(next, {}, { destination }), /Catálogo já contém/);
  assert.throws(() => build(input([rule({ expected: 'Inativa' })], 'Outro plano'), {}, { destination, replace: true }),
    /não foi gerado por este plano/);
  const spec = read(destination, 'specs/accountStatus.spec.js');
  fs.appendFileSync(path.join(destination, 'specs/accountStatus.spec.js'), '// ajuste local\n');
  assert.throws(() => build(next, {}, { destination, replace: true }), /editado à mão: specs/);
  assert.equal(JSON.parse(read(destination, 'scenarios.json'))[0].expected, 'Ativa');
  fs.writeFileSync(path.join(destination, 'specs/accountStatus.spec.js'), spec);
  const preview = build(next, {}, { destination, replace: true, dryRun: true });
  assert.ok(preview.changes.includes('cases/accountStatus.json'));
  assert.equal(JSON.parse(read(destination, 'cases/accountStatus.json')).steps[0].expected, 'Ativa');
  build(next, {}, { destination, replace: true });
  assert.equal(JSON.parse(read(destination, 'cases/accountStatus.json')).steps[0].expected, 'Inativa');
  assert.equal(JSON.parse(read(destination, 'scenarios.json'))[0].expected, 'Inativa');
  // Mudança de suíte troca o nome do spec; o antigo não pode continuar rodando.
  const moved = build(input([rule({ expected: 'Inativa', suite: 'smoke' })]), {}, { destination, replace: true });
  assert.deepEqual(moved.removed, ['specs/accountStatus.spec.js']);
  assert.equal(fs.existsSync(path.join(destination, 'specs/accountStatus.spec.js')), false);
  const catalog = JSON.parse(read(destination, 'scenarios.json'));
  catalog[0].component = 'manual';
  fs.writeFileSync(path.join(destination, 'scenarios.json'), JSON.stringify(catalog));
  assert.throws(() => build(next, {}, { destination, replace: true }), /entrada do catálogo foi editada/);
});

test('--replace não adota arquivos gerados sem registro', () => {
  const destination = temp();
  build(input([rule()]), {}, { destination });
  fs.rmSync(path.join(destination, 'scenarios.generated.json'));
  assert.deepEqual(build(input([rule()]), {}, { destination }).changes, []);
  assert.throws(() => build(input([rule({ expected: 'Inativa' })]), {}, { destination, replace: true }),
    /não foi gerado/);
  assert.throws(() => writeScenarios([], { destination, replace: true }), /generate-plan/);
});

test('pergunta mostra a proposta e a fonte', () => {
  const question = overrides => plan({ scope: 'Conta', rules: [rule({ authority: 'code', ...overrides })] })
    .questions[0].question;
  assert.match(question({ source: 'accountCard.js' }), /Proposta: Ativa \(fonte: accountCard\.js, code\)\.$/);
  assert.doesNotMatch(question({ expected: null }), /Proposta/);
});

test('plan lista métodos e bindings que faltam para a regra', () => {
  const destination = temp();
  fs.mkdirSync(path.join(destination, 'src'));
  fs.writeFileSync(path.join(destination, 'src/card.utam.json'), JSON.stringify({ selector: { css: 'x' },
    shadow: { elements: [{ name: 'name', selector: { css: 'y' }, public: true },
      { name: 'save', selector: { css: 'z' } }] } }));
  const steps = [{ action: 'click', element: 'getSave' }, { action: 'text', element: 'getName', expected: 'Ativa' }];
  const tasks = overrides => plan(input([rule({ pageObject: 'pageObjects/card', selectors: null, ...overrides })]),
    {}, 10, { destination }).tasks.map(task => task.action);
  assert.match(tasks({ steps })[0], /getSave\.$/);
  assert.deepEqual(tasks({ steps: [steps[1]] }), []);
  assert.match(tasks({})[0], /getContent/);
  assert.match(tasks({ kind: 'invalid', input: 'x', pattern: 'invalidRecovery' })[0], /bindings.*invalid, field, save/);
  assert.match(tasks({ kind: 'invalid', input: 'x' })[0], /steps ou pattern/);
  assert.equal(expand('requiredOnSave', required).kind, 'required');
});

test('assemble leva o registro de geração junto com o catálogo', t => {
  const root = path.resolve(__dirname, '..'), dir = fs.realpathSync(temp());
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const kit = path.join(dir, 'kit'), consumer = path.join(dir, 'consumer');
  const files = Object.keys(JSON.parse(read(root, 'kit-manifest.json')).files);
  for (const rel of files) {
    fs.mkdirSync(path.dirname(path.join(kit, rel)), { recursive: true });
    fs.copyFileSync(path.join(root, rel), path.join(kit, rel));
  }
  fs.symlinkSync(fs.realpathSync(path.join(root, 'node_modules')), path.join(kit, 'node_modules'), 'junction');
  fs.writeFileSync(path.join(kit, 'kit-manifest.json'),
    JSON.stringify(manifest(kit, files, JSON.parse(read(root, 'package.json')).version)));
  fs.mkdirSync(consumer);
  build(input([rule()]), {}, { destination: consumer });
  for (const [name, include] of [['all'], ['listed', ['cases', 'specs', 'src', 'scenarios.json']]]) {
    const dest = path.join(dir, name);
    const result = assemble({ consumer, dest, include, kit, reuseDeps: true });
    assert.equal(read(dest, 'scenarios.generated.json'), read(consumer, 'scenarios.generated.json'));
    assert.ok(result.origin.include.includes('scenarios.generated.json'));
  }
});

test('check e uncheck contam como escrita na interface e pedem autorização', () => {
  for (const action of ['check', 'uncheck']) {
    const result = plan({ ...input([rule({ steps: [{ action, element: 'getContent' }] })]), mode: 'execute',
      orgAlias: 'sandbox' });
    assert.equal(result.scenarios[0].effective.writes, true);
    assert.deepEqual(result.questions.map(question => question.id), ['allowUiWrites']);
  }
});

test('fixtureGroup e fixtureParams da regra chegam ao catálogo e ao case', () => {
  const destination = temp(), data = { fixtureGroup: 'fechamento', fixtureParams: { industry: 'Banking' } };
  build(input([rule(data)]), {}, { destination });
  for (const made of [JSON.parse(read(destination, 'scenarios.json'))[0], JSON.parse(read(destination, 'cases/accountStatus.json'))]) {
    assert.equal(made.fixtureGroup, data.fixtureGroup);
    assert.deepEqual(made.fixtureParams, data.fixtureParams);
  }
  assert.throws(() => build(input([rule({ fixtureGroup: 'com espaço' })]), {}, { destination: temp() }), /fixtureGroup/);
  assert.throws(() => build(input([rule({ fixtureParams: ['x'] })]), {}, { destination: temp() }), /fixtureParams/);
});

const tamper = (steps, match, change) => steps.map((step, i) => match(step, i) ? { ...step, ...change } : step);

test('modelos recusam releitura ou consulta de outro campo e direção invertida', () => {
  const entry = (kind, expected) => ({ id: 'model', kind, expected });
  const check = (kind, made, steps) => () => verifyCase(entry(kind, made.expected), { model: made.model, steps });
  const record = { object: 'Account', record: 'accountId' };
  const recovery = executable(scenario('invalid', 'invalidRecovery', 'Nome inválido', bindings));
  const last = steps => (_, i) => i === steps.length - 1;
  assert.throws(check('invalid', recovery,
    tamper(recovery.steps, last(recovery.steps), { expected: 'Antigo', field: 'Site' })), /mesmo campo/);
  const queried = executable(scenario('invalid', 'invalidRecoveryRecord', 'Nome inválido', { ...bindings, ...record }));
  assert.throws(check('invalid', queried,
    tamper(queried.steps, step => step.action === 'record' || step.action === 'text' && step.field, { field: 'Site' })), /mesmo campo/);
  const made = executable(scenario('required', 'requiredOnSaveRecord', 'Preencha o nome', { ...required, ...record }));
  assert.throws(check('required', made, tamper(made.steps, step => step.action === 'record', { field: 'Site' })), /mesmo field/);
  assert.throws(check('required', made, tamper(made.steps, step => step.element === 'getOutput', { field: 'Site' })), /mesmo campo/);
  assert.throws(check('required', made, tamper(made.steps, step => step.element === 'getMarker', { field: 'Site' })), /obrigatório/);
  assert.throws(check('required', made, tamper(made.steps, step => step.element === 'getOutput', { expected: '' })), /preenchido/);
  const attribute = (from, to) => made.steps.map(step => step.element !== 'getMarker' ? step
    : { action: 'attribute', element: 'getName', attribute: 'aria-required', expected: step.action === 'hidden' ? from : to });
  check('required', made, attribute('false', 'true'))();
  assert.throws(check('required', made, attribute('true', 'false')), /obrigatório/);
  const inverted = made.steps.map(step => step.element !== 'getMarker' ? step
    : { ...step, action: step.action === 'hidden' ? 'visible' : 'hidden' });
  assert.throws(check('required', made, inverted), /obrigatório/);
});

test('verifiedValue fica no catálogo e a revalidação não aceita trocar o atributo', () => {
  const destination = temp();
  build(input([rule({ kind: 'required', expected: 'Não é obrigatório', verifiedValue: 'false' })]), {}, { destination });
  const entry = JSON.parse(read(destination, 'scenarios.json'))[0];
  const data = JSON.parse(read(destination, 'cases/accountStatus.json'));
  assert.equal(entry.verifiedValue, 'false');
  verifyCase(entry, data);
  const changed = value => ({ ...data, steps: [{ ...data.steps[0], expected: value }] });
  assert.throws(() => verifyCase(entry, changed('true')), /verifiedValue/);
  // Sem o campo, o texto do aceite vale o padrão 'true'; o literal continua valendo por si.
  const { verifiedValue, ...old } = entry;
  assert.throws(() => verifyCase(old, data), /verifiedValue/);
  verifyCase(old, changed('true'));
  assert.throws(() => verifyCase({ ...old, expected: 'true' }, data), /diverge do aceite/);
});

test('outro plano não toma o ID ao restaurar um arquivo apagado', () => {
  const destination = temp(), file = path.join(destination, 'cases/accountStatus.json');
  const other = input([rule()], 'Plano B');
  build(input([rule()]), {}, { destination });
  const record = read(destination, 'scenarios.generated.json');
  fs.rmSync(file);
  for (const replace of [false, true])
    assert.throws(() => build(other, {}, { destination, replace }), /pertence a outro plano/);
  assert.equal(fs.existsSync(file), false);
  assert.equal(read(destination, 'scenarios.generated.json'), record);
  assert.deepEqual(build(input([rule()]), {}, { destination }).changes, ['cases/accountStatus.json']);
  assert.deepEqual(build(other, {}, { destination }).changes, []);
  assert.equal(read(destination, 'scenarios.generated.json'), record);
});

test('entrada sem registro não ganha dono ao restaurar um arquivo', () => {
  const destination = temp();
  build(input([rule()]), {}, { destination });
  fs.rmSync(path.join(destination, 'scenarios.generated.json'));
  fs.rmSync(path.join(destination, 'cases/accountStatus.json'));
  build(input([rule()], 'Plano B'), {}, { destination });
  assert.equal(fs.existsSync(path.join(destination, 'scenarios.generated.json')), false);
  assert.throws(() => build(input([rule({ expected: 'Inativa' })], 'Plano B'), {}, { destination, replace: true }),
    /não foi gerado/);
});

test('invalidRecovery revalida a releitura contra o valor gravado aprovado', () => {
  const destination = temp();
  const formatted = { ...bindings, value: '1500', saved: 'R$ 1.500,00' };
  build(input([rule({ kind: 'invalid', input: 'x', expected: 'Nome inválido', pattern: 'invalidRecovery', bindings: formatted,
    selectors: { root: 'account-panel', content: 'account-status' } })]), {}, { destination });
  const entry = JSON.parse(read(destination, 'scenarios.json'))[0];
  const data = JSON.parse(read(destination, 'cases/accountStatus.json'));
  assert.equal(entry.saved, 'R$ 1.500,00');
  verifyCase(entry, data);
  const reread = expected => ({ ...data, steps: tamper(data.steps, (_, i) => i === data.steps.length - 1, { expected }) });
  for (const value of ['Antigo', '1500', 'x']) assert.throws(() => verifyCase(entry, reread(value)), /model|modelo/);
  // Sem saved aprovado, a releitura precisa ser o valor digitado.
  const { saved, ...bare } = entry;
  assert.throws(() => verifyCase(bare, data), /aprovado/);
  verifyCase(bare, reread('1500'));
  // Passos próprios, sem saved, não aprovam uma releitura diferente do que foi digitado.
  const made = executable(scenario('invalid', 'invalidRecovery', 'Nome inválido', bindings));
  const steps = tamper(made.steps, (_, i) => i === made.steps.length - 1, { expected: 'Antigo' });
  const own = saved => ({ id: 'model', kind: 'invalid', effective: { route: '/lightning/o/Account/list',
    model: 'invalidRecovery', expected: 'Nome inválido', steps, saved } });
  assert.throws(() => executable(own()), /aprovado/);
  assert.equal(executable(own('Antigo')).saved, 'Antigo');
});
