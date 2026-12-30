const test = require('node:test');
const assert = require('node:assert/strict');
const { plan } = require('../lib/intake');
const rule = (overrides = {}) => ({ id: 'field', kind: 'visibility', priority: 'P1',
  source: 'Aceite 1', authority: 'acceptance', action: 'abrir registro',
  expected: 'visible', condition: 'Opção ativa', ...overrides });
const input = (overrides = {}) => ({ scope: 'Componente', mode: 'plan', rules: [rule()], ...overrides });
const ids = result => result.questions.map(q => q.id);
test('critério completo não gera perguntas', () => {
  const result = plan(input());
  assert.equal(result.ready, true); assert.deepEqual(ids(result), []);
});
test('resultado observado no código exige confirmação de negócio', () => {
  const result = plan(input({ rules: [rule({ authority: 'code' })] }));
  assert.deepEqual(ids(result), ['rules.field.expected']);
  assert.match(result.questions[0].question, /abrir registro/);
});
test('regra atribuída ao usuário sem fonte volta como pergunta', () => {
  for (const source of [undefined, ' ', 'unknown']) {
    const context = input({ rules: [rule({ authority: 'user', source })] });
    const result = plan(context);
    assert.equal(result.ready, false);
    assert.deepEqual(ids(result), ['rules.field.expected']);
    assert.match(result.questions[0].reason, /sem a frase/);
    assert.equal(plan(context, { 'rules.field.expected': 'visible' }).ready, true);
    context.rules[0].decisionKey = 'shared';
    assert.deepEqual(ids(plan(context)), ['decisions.shared.expected']);
  }
  assert.equal(plan(input({ rules: [rule({ authority: 'user', source: 'Mensagem de 30/12: "deve aparecer"' })] })).ready, true);
});
test('fontes conflitantes exigem decisão mesmo com aceite', () => {
  const result = plan(input({ rules: [rule({ conflict: true })] }));
  assert.match(result.questions[0].reason, /conflitantes/);
  assert.equal(plan(input({ rules: [rule({ conflict: true })] }), { 'rules.field.expected': 'Oculto' }).ready, true);
});
test('planejamento não pede org nem autorização de massa', () => {
  const result = plan(input({ rules: [rule({ recordRequired: true })] }));
  assert.deepEqual(ids(result), []); assert.deepEqual(result.tasks, []);
});
test('execução somente leitura sem registro não pede massa', () => {
  const result = plan(input({ mode: 'execute', orgAlias: 'sandbox', rules: [rule({ recordRequired: false,
    route: '/lightning/o/Account/list', pageObject: 'listPage' })] }));
  assert.equal(result.ready, true); assert.deepEqual(ids(result), []);
});
test('execução com registro pede somente alias e autorização ausentes', () => {
  const context = input({ mode: 'execute', fixtureStrategy: 'factory.js',
    rules: [rule({ recordRequired: true, route: '/lightning/r/Account/{{id}}/view', pageObject: 'page' })] });
  assert.deepEqual(ids(plan(context)), ['orgAlias']);
  assert.deepEqual(ids(plan(context, { orgAlias: 'sandbox' })), ['allowDataWrites']);
  assert.equal(plan(context, { orgAlias: 'sandbox', allowDataWrites: true }).ready, true);
  const denied = plan(context, { orgAlias: 'sandbox', allowDataWrites: false });
  assert.equal(denied.ready, false); assert.deepEqual(ids(denied), []);
  assert.equal(denied.unresolved[0].id, 'allowDataWrites');
});
test('ausência de seletor ou fábrica vira trabalho técnico', () => {
  const result = plan(input({ mode: 'generate', rules: [rule({ recordRequired: true })] }));
  assert.deepEqual(ids(result), []); assert.equal(result.tasks.length, 2); assert.equal(result.ready, false);
});
test('transição pergunta apenas estados ausentes', () => {
  const result = plan(input({ rules: [rule({ kind: 'transition', from: 'Novo' })] }));
  assert.deepEqual(ids(result), ['rules.field.to']);
});
test('permissão pede perfil e não inventa persona', () => {
  const result = plan(input({ rules: [rule({ kind: 'permission' })] }));
  assert.deepEqual(ids(result), ['rules.field.persona']);
});
test('resposta negativa ou desconhecida não vira resultado aprovado', () => {
  const context = input({ rules: [rule({ authority: 'code' })] });
  const result = plan(context, { 'rules.field.expected': 'unknown' });
  assert.equal(result.ready, false); assert.deepEqual(ids(result), []);
  assert.equal(result.unresolved[0].id, 'rules.field.expected');
  const invalid = plan(context, { 'rules.field.expected': false });
  assert.equal(invalid.ready, false);
  assert.deepEqual(ids(invalid), ['rules.field.expected']);
  assert.equal(plan(context, { 'rules.field.expected': 'Oculto' }).ready, true);
});
test('pergunta compartilhada é feita uma vez e resolve os casos relacionados', () => {
  const context = input({ rules: ['one', 'two'].map(id => rule({ id, authority: 'code',
    decisionKey: 'shared', decisionLabel: 'regra compartilhada' })) });
  assert.deepEqual(ids(plan(context)), ['decisions.shared.expected']);
  assert.equal(plan(context, { 'decisions.shared.expected': 'Visível' }).ready, true);
});
test('prioriza decisões críticas e limita o lote de perguntas', () => {
  const result = plan(input({ rules: ['P3', 'P1', 'P0', 'P2'].map((priority, i) =>
    rule({ id: 'r' + i, priority, authority: 'code' })) }), {}, 2);
  assert.deepEqual(ids(result), ['rules.r2.expected', 'rules.r1.expected']);
  assert.equal(result.remainingQuestions, 2);
});
test('sem regra pede comportamento e não inventa critérios', () => {
  assert.deepEqual(ids(plan(input({ rules: [] }))), ['behavior']);
  const result = plan(input({ rules: [] }), { behavior: 'Confirmar antes de salvar' });
  assert.deepEqual(ids(result), []); assert.equal(result.ready, false); assert.equal(result.tasks.length, 1);
});
test('entradas inválidas e IDs repetidos são rejeitados', () => {
  assert.throws(() => plan(input(), {}, 0));
  assert.throws(() => plan(input({ rules: [rule(), rule()] })));
  assert.throws(() => plan(input({ rules: [rule({ decisionKey: '../bad' })] })));
});

test('visibilidade condicional pede a condição na rodada seguinte', () => {
  const context = input({ rules: [rule({ authority: 'code' })] });
  const first = plan(context);
  assert.equal(first.questions[0].options.length, 3);
  const second = plan(context, { 'rules.field.expected': 'conditional' });
  assert.deepEqual(ids(second), ['rules.field.visibilityCondition']);
  assert.equal(plan(context, { 'rules.field.expected': 'conditional',
    'rules.field.visibilityCondition': 'Opção especial ativa' }).ready, true);
});

test('pergunta perfil antes do resultado que depende dele', () => {
  const context = input({ rules: [rule({ kind: 'permission', authority: 'code', expected: null })] });
  assert.deepEqual(ids(plan(context)), ['rules.field.persona']);
  assert.deepEqual(ids(plan(context, { 'rules.field.persona': 'Leitor' })), ['rules.field.expected']);
});

test('rota com ID de fixture exige massa mesmo sem recordRequired', () => {
  const context = input({ mode: 'execute', orgAlias: 'sandbox', rules: [rule({
    route: '/lightning/r/Account/{{id}}/view', pageObject: 'recordPage' })] });
  const result = plan(context);
  assert.equal(result.ready, false);
  assert.deepEqual(ids(result), ['allowDataWrites']);
  assert.equal(result.tasks.length, 1);
});
test('apps e rotas específicas ficam ligados ao cenário', () => {
  const context = input({ mode: 'generate', rules: [rule({ route: null,
    appContexts: ['SalesApp', 'OpsApp'], routes: {
      SalesApp: '/lightning/app/SalesAppId', OpsApp: '/lightning/app/OpsAppId'
    }, pageObject: 'page', steps: [{ action: 'visible', element: 'getStatus' }] })] });
  const result = plan(context);
  assert.equal(result.ready, true);
  assert.deepEqual(result.scenarios[0].effective.appContexts, ['SalesApp', 'OpsApp']);
  assert.deepEqual(result.scenarios[0].effective.routes, {
    SalesApp: '/lightning/app/SalesAppId', OpsApp: '/lightning/app/OpsAppId'
  });
});
test('app contexts inválidos ou repetidos são rejeitados', () => {
  assert.throws(() => plan(input({ appContexts: ['SalesApp', 'SalesApp'] })), /appContexts/);
  assert.throws(() => plan(input({ rules: [rule({ appContexts: ['SalesApp', ' '] })] })), /appContexts/);
});
test('decisão compartilhada bloqueia todos os cenários e preserva contrato efetivo', () => {
  const context = input({ rules: ['one', 'two'].map(id => rule({ id, authority: 'code', decisionKey: 'shared' })) });
  const pending = plan(context);
  assert.deepEqual(pending.scenarios.map(s => s.status), ['needs-decision', 'needs-decision']);
  const resolved = plan(context, { 'decisions.shared.expected': 'Oculto' });
  assert.deepEqual(resolved.scenarios.map(s => s.status), ['ready', 'ready']);
  assert.equal(resolved.scenarios[0].effective.expected, 'hidden');
  assert.equal(resolved.scenarios[0].expectedSource, 'user');
  assert.equal(resolved.scenarios[0].effective.action, 'abrir registro');
});

test('alias inválido não autoriza execução', () => {
  const result = plan(input({ mode: 'execute', orgAlias: false }));
  assert.equal(result.ready, false);
  assert.deepEqual(ids(result), ['orgAlias']);
});

test('decisão compartilhada reutiliza aceite e exige decisão em conflito', () => {
  const rules = [rule({ id: 'one', decisionKey: 'shared' }),
    rule({ id: 'two', authority: 'code', expected: 'Oculto', decisionKey: 'shared' })];
  const result = plan(input({ rules }));
  assert.equal(result.ready, true);
  assert.equal(result.scenarios[1].effective.expected, 'visible');
  rules[1].authority = 'acceptance';
  const conflict = plan(input({ rules }));
  assert.equal(conflict.ready, false);
  assert.deepEqual(ids(conflict), ['decisions.shared.expected']);
});

test('visibilidade exige valor válido também na fonte e rejeita propriedades herdadas', () => {
  for (const expected of ['talvez', 'constructor', '__proto__']) {
    const result = plan(input({ rules: [rule({ expected })] }));
    assert.equal(result.ready, false);
    assert.deepEqual(ids(result), ['rules.field.expected']);
    assert.equal(plan(input(), { 'rules.field.expected': expected }).ready, false);
  }
  assert.equal(plan(input({ rules: [rule({ expected: 'Visível' })] })).scenarios[0].effective.expected, 'visible');
});

test('fonte compartilhada evita busca redundante de aceite', () => {
  const rules = [rule({ id: 'one', decisionKey: 'shared' }),
    rule({ id: 'two', decisionKey: 'shared', source: null })];
  const result = plan(input({ rules }));
  assert.equal(result.ready, true);
  assert.deepEqual(result.tasks, []);
  assert.equal(result.scenarios[1].expectedReference, 'Aceite 1');
});

test('aceite rejeita resultados não escalares inclusive quando compartilhados', () => {
  const rules = [rule({ kind: 'text', expected: { x: 1 }, decisionKey: 'shared' })];
  const result = plan(input({ rules }));
  assert.equal(result.ready, false);
  assert.deepEqual(ids(result), ['decisions.shared.expected']);
  assert.equal(plan(input({ rules }), { 'decisions.shared.expected': ['texto'] }).ready, false);
});
