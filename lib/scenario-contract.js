const { KINDS, resolveRoutes } = require('./intake');
const { expand } = require('./patterns');

const visibility = ['visible', 'hidden'];
const assertions = [...visibility, 'text', 'value', 'attribute'];
const actions = [...assertions, 'set', 'click', 'reload'];
const normalizedKind = kind => visibility.includes(kind) ? 'visibility' : kind;

function defaultSteps(kind, rule) {
  const element = rule.contentMethod || 'getContent';
  if (kind === 'text' && rule.expected != null)
    return [{ action: 'text', element, expected: rule.expected }];
  if (kind === 'visibility' && rule.initialState && visibility.includes(rule.expected))
    return [{ action: rule.expected, element }];
  if (kind === 'required')
    return [{ action: 'attribute', element, attribute: 'aria-required', expected: 'true' }];
  return [];
}

function checkStep(id, step, index) {
  const fail = message => { throw new Error(id + ', passo ' + (index + 1) + ': ' + message); };
  if (!actions.includes(step?.action)) fail('ação inválida.');
  if (step.action !== 'reload' && !/^[a-zA-Z][a-zA-Z0-9]*$/.test(step.element || ''))
    fail('informe o método do Page Object.');
  if (step.action === 'set' && !['string', 'number', 'boolean'].includes(typeof step.value))
    fail('informe um valor para set.');
  if (step.action === 'attribute' && (typeof step.attribute !== 'string' || !step.attribute.trim()))
    fail('informe o atributo a verificar.');
  if (['text', 'value', 'attribute'].includes(step.action) && typeof step.expected !== 'string')
    fail('informe o texto esperado em expected.');
}

const observed = step => visibility.includes(step.action) ? step.action : step.expected;

function checkResult(id, kind, rule, steps) {
  const index = rule.resultStep == null ? steps.length - 1 : rule.resultStep - 1;
  const step = steps[index];
  const fail = message => { throw new Error(id + ', passo ' + (index + 1) + ': ' + message); };
  if (rule.resultStep != null && !Number.isInteger(rule.resultStep)) fail('resultStep deve ser inteiro.');
  if (!assertions.includes(step?.action)) fail('o resultado precisa de uma verificação.');
  const actions = steps.map(s => s.action);
  if (index <= actions.findLastIndex(action => !assertions.includes(action)))
    fail('verifique o resultado após a última ação.');
  const click = actions.lastIndexOf('click');
  const set = actions.lastIndexOf('set');
  if (kind === 'transition') {
    if (click < 0) fail('transição sem clique.');
    const before = steps.slice(0, click).filter(s => assertions.includes(s.action));
    // Without a declared initial state, require the result element to start in a different state.
    const initial = rule.from != null ? before.some(s => observed(s) === String(rule.from))
      : before.some(s => s.element === step.element && observed(s) !== observed(step));
    if (!initial) fail('verifique o estado inicial antes do último clique.');
    if (rule.from != null && String(rule.from) === observed(step)) fail('estado inicial igual ao final.');
  }
  if (kind === 'persistence' && (set < 0 || click <= set || actions.lastIndexOf('reload') <= click))
    fail('persistência exige set, clique, recarga e verificação, nessa ordem.');
  if (kind === 'persistence') {
    const inputs = new Set(steps.filter(s => s.action === 'set').map(s => s.element));
    const saved = steps.slice(click + 1, actions.indexOf('reload', click))
      .some(s => ['visible', 'text'].includes(s.action) && !inputs.has(s.element));
    if (!saved) fail('verifique a confirmação de sucesso entre o clique e a recarga.');
  }
  if (kind === 'invalid' && (set < 0 || click <= set || (rule.input != null && String(rule.input) !== String(steps[set].value))))
    fail('confira a entrada inválida e a ação de envio.');

  const isVisibility = visibility.includes(step.action);
  if (kind === 'text' && step.action !== 'text') fail('o critério de texto exige uma verificação text.');
  if (kind === 'visibility' && !isVisibility) fail('verifique a visibilidade.');
  if (kind === 'required' && step.action !== 'attribute') fail('verifique o atributo de obrigatoriedade.');
  const actual = observed(step);
  if (kind === 'visibility' && rule.expected === 'conditional') {
    if (rule.resultStep == null || !rule.visibilityCondition) fail('mapeie a condição e o passo de visibilidade em resultStep.');
  } else if (rule.expected != null && String(rule.expected) !== actual) {
    fail('resultado da verificação diverge do aceite.');
  }
  if (kind === 'transition' && rule.to != null && String(rule.to) !== actual)
    fail('resultado da verificação diverge do estado final.');
  return actual;
}

function executable(scenario, allowDraft) {
  const { id, effective: rule } = scenario;
  const kind = normalizedKind(scenario.kind);
  if (!KINDS.includes(kind)) throw new Error('Tipo de cenário desconhecido: ' + id);
  if (visibility.includes(scenario.kind) && rule.expected != null && scenario.kind !== rule.expected)
    throw new Error('Visibilidade diverge de kind: ' + id);
  const { routeReady, routePatterns } = resolveRoutes(rule.route, rule.routes ?? undefined, rule.appContexts);
  const validRoute = route => typeof route === 'string' &&
    /^\/lightning\/[a-zA-Z0-9/_?=&.-]+$/.test(route.replace(/\{\{[a-zA-Z][a-zA-Z0-9]*\}\}/g, 'id'));
  if (!routeReady || !routePatterns.filter(route => route != null).every(validRoute))
    throw new Error('Rota Lightning inválida: ' + id);

  let { steps, persona } = rule;
  if (rule.pattern) {
    if (steps != null) throw new Error('Use steps ou pattern: ' + id);
    const pattern = expand(rule.pattern, rule.bindings || {});
    if (pattern.kind !== kind) throw new Error('Tipo do modelo diverge: ' + id);
    if (persona && pattern.persona && persona !== pattern.persona) throw new Error('Persona do modelo diverge: ' + id);
    steps = pattern.steps;
    persona ||= pattern.persona;
  }
  steps ??= defaultSteps(kind, rule);
  if (!Array.isArray(steps)) throw new Error('Passos inválidos: ' + id);
  if (!steps.length && !allowDraft) throw new Error('Informe passos explícitos ou um modelo válido para ' + id);
  if (steps.length && kind === 'permission' && !persona) throw new Error('Persona ausente: ' + id);
  steps.forEach((step, index) => checkStep(id, step, index));
  const result = steps.length ? checkResult(id, kind, rule, steps) : null;
  if (visibility.includes(scenario.kind) && result !== scenario.kind)
    throw new Error('Visibilidade diverge de kind: ' + id);
  const writes = rule.writes === true || steps.some(step => ['click', 'set'].includes(step.action));
  return { steps, persona, writes, expected: rule.expected ?? result };
}

function verifyCase(entry, data) {
  if (!data.steps?.length) return;
  data.steps.forEach((step, index) => checkStep(entry.id, step, index));
  checkResult(entry.id, normalizedKind(entry.kind || data.kind), {
    expected: entry.expected, from: entry.from, resultStep: entry.resultStep, visibilityCondition: entry.visibilityCondition
  }, data.steps);
}

module.exports = { executable, verifyCase };
