const { KINDS, resolveRoutes } = require('./intake');
const { expand } = require('./patterns');
const { checkRoute } = require('./data');
const { recordProblem, validName } = require('./record');

const visibility = ['visible', 'hidden'];
const assertions = [...visibility, 'text', 'value', 'attribute'];
const actions = [...assertions, 'set', 'click', 'reload', 'record'];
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
  if (step.field !== undefined && !validName(step.field)) fail('campo inválido em field.');
  if (step.action === 'record') {
    const problem = recordProblem(step);
    if (problem) fail(problem);
    return;
  }
  if (step.action !== 'reload' && !/^[a-zA-Z][a-zA-Z0-9]*$/.test(step.element || ''))
    fail('informe o método do Page Object.');
  if (step.action === 'set' && !['string', 'number', 'boolean'].includes(typeof step.value))
    fail('informe um valor para set.');
  if (step.action === 'attribute' && (typeof step.attribute !== 'string' || !step.attribute.trim()))
    fail('informe o atributo a verificar.');
  if (['text', 'value', 'attribute'].includes(step.action) && typeof step.expected !== 'string')
    fail('informe o texto esperado em expected.');
  if (step.confirmsSave !== undefined && step.confirmsSave !== true) fail('confirmsSave aceita somente true.');
}

const observed = step => visibility.includes(step.action) ? step.action : step.expected;
// Two steps are comparable only when they read the same thing from the same element.
const sameReading = (a, b) => a.element === b.element && normalizedKind(a.action) === normalizedKind(b.action) &&
  (a.action !== 'attribute' || a.attribute === b.attribute);

// The save signal must appear because of the save: a dedicated element, checked as
// absent (or different) before the click and confirmed before the first reload.
function checkSave(steps, set, click, result, fail) {
  const reload = steps.findIndex((s, i) => i > set && s.action === 'reload');
  const marked = steps.flatMap((s, i) => s.confirmsSave ? [i] : []);
  if (marked.length !== 1) fail('marque com confirmsSave um único passo como confirmação de gravação.');
  const [index] = marked, signal = steps[index];
  if (index <= click || index >= reload)
    fail('a confirmação de gravação deve ficar entre o clique de salvar e a primeira recarga.');
  if (signal.action === 'record') return checkRecord(steps, click, signal, result, fail);
  const inputs = steps.filter(s => ['set', 'click'].includes(s.action));
  if (!assertions.includes(signal.action) || signal.action === 'hidden' || signal.element === result.element ||
      inputs.some(s => s.element === signal.element || s.action === 'set' && String(s.value) === signal.expected))
    fail('a confirmação de gravação não pode ser o botão, o campo editado nem o valor digitado.');
  const before = steps.slice(set + 1, click).findLast(s => assertions.includes(s.action) && s.element === signal.element);
  if (!before || before.action !== 'hidden' && !(sameReading(before, signal) && observed(before) !== observed(signal)))
    fail('verifique, antes de salvar, que o sinal da confirmação de gravação ainda não aparece.');
  if (before.action === 'hidden' && signal.action !== 'visible' && !(signal.action === 'text' && signal.expected.trim()))
    fail('depois de hidden, a confirmação de gravação precisa ser visible ou um texto não vazio.');
}

// The query proves the save only for the value typed on screen and read again after the reload.
function checkRecord(steps, click, signal, result, fail) {
  const loaded = steps.slice(0, click).findLastIndex(s => s.action === 'reload') + 1;
  const edits = steps.slice(loaded, click).filter(s => s.action === 'set');
  const edited = edits.findLast(s => s.field === signal.field);
  if (!edited || edits.findLast(s => s.element === edited.element) !== edited || String(edited.value) !== signal.expected)
    fail('a confirmação de gravação por consulta precisa do mesmo field e do mesmo valor do set.');
  if (!['text', 'value'].includes(result.action) || result.field !== signal.field || result.expected !== signal.expected)
    fail('a confirmação de gravação por consulta precisa do mesmo field e do mesmo valor lidos após a recarga.');
}

function checkResult(id, kind, rule, steps) {
  const index = rule.resultStep == null ? steps.length - 1 : rule.resultStep - 1;
  const step = steps[index];
  const fail = message => { throw new Error(id + ', passo ' + (index + 1) + ': ' + message); };
  if (rule.resultStep != null && !Number.isInteger(rule.resultStep)) fail('resultStep deve ser inteiro.');
  if (!assertions.includes(step?.action)) fail('o resultado precisa de uma verificação.');
  const actions = steps.map(s => s.action);
  if (index <= actions.findLastIndex(action => !assertions.includes(action)))
    fail('verifique o resultado após a última ação.');
  if (kind !== 'persistence' && actions.includes('record')) fail('a confirmação de gravação por consulta só vale em persistence.');
  const click = actions.lastIndexOf('click');
  const set = actions.lastIndexOf('set');
  if (kind === 'transition') {
    if (click < 0) fail('transição sem clique.');
    const initial = steps.slice(0, click).findLast(s => assertions.includes(s.action) && s.element === step.element);
    if (!initial || !sameReading(initial, step) || rule.from != null && observed(initial) !== String(rule.from))
      fail('verifique o estado inicial antes do último clique, no mesmo elemento e com a mesma leitura do resultado.');
    if (observed(initial) === observed(step)) fail('estado inicial igual ao final.');
  }
  if (kind === 'persistence' && (set < 0 || click <= set || actions.lastIndexOf('reload') <= click))
    fail('persistência exige set, clique, recarga e verificação, nessa ordem.');
  if (kind === 'persistence') checkSave(steps, set, click, step, fail);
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

// A declared gap keeps the scenario selected and pending. The runner never approves it.
function checkPending(id, pending) {
  if (pending == null) return null;
  if (typeof pending !== 'string' || !pending.trim()) throw new Error('Informe o motivo em pending: ' + id);
  return pending;
}

function executable(scenario, allowDraft) {
  const { id, effective: rule } = scenario;
  const kind = normalizedKind(scenario.kind);
  if (!KINDS.includes(kind)) throw new Error('Tipo de cenário desconhecido: ' + id);
  if (visibility.includes(scenario.kind) && rule.expected != null && scenario.kind !== rule.expected)
    throw new Error('Visibilidade diverge de kind: ' + id);
  const { routeReady, routePatterns } = resolveRoutes(rule.route, rule.routes ?? undefined, rule.appContexts);
  if (!routeReady) throw new Error('Rota Lightning inválida: ' + id);
  // The IDs in routeParams belong to the local configuration and are checked before each run.
  for (const route of routePatterns.filter(route => route != null)) checkRoute(route, id);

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
  const pending = checkPending(id, rule.pending);
  const result = steps.length && !pending ? checkResult(id, kind, rule, steps) : null;
  if (result !== null && visibility.includes(scenario.kind) && result !== scenario.kind)
    throw new Error('Visibilidade diverge de kind: ' + id);
  const writes = rule.writes === true || steps.some(step => ['click', 'set'].includes(step.action));
  return { steps, persona, writes, pending, expected: rule.expected ?? result };
}

function verifyCase(entry, data) {
  if (!data.steps?.length) return;
  data.steps.forEach((step, index) => checkStep(entry.id, step, index));
  if (entry.kind && data.kind && normalizedKind(entry.kind) !== normalizedKind(data.kind))
    throw new Error('O kind diverge entre catálogo e caso: ' + entry.id);
  if (checkPending(entry.id, data.pending)) return;
  checkResult(entry.id, normalizedKind(entry.kind || data.kind), {
    expected: entry.expected, from: entry.from, resultStep: entry.resultStep, visibilityCondition: entry.visibilityCondition
  }, data.steps);
}

module.exports = { executable, verifyCase };
