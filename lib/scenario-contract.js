const { KINDS, resolveRoutes } = require('./intake');
const { expand } = require('./patterns');
const { checkRoute, badValue } = require('./data');
const { recordProblem, validName } = require('./record');

const visibility = ['visible', 'hidden'];
const assertions = [...visibility, 'text', 'value', 'attribute'];
const uiActions = ['click', 'set', 'check', 'uncheck'];
const actions = [...assertions, ...uiActions, 'dialog', 'reload', 'record'];
const textual = ['text', 'value', 'attribute'];
const partial = step => step?.contains !== undefined || step?.match !== undefined;
const normalizedKind = kind => visibility.includes(kind) ? 'visibility' : kind;

function defaultSteps(kind, rule) {
  const element = rule.contentMethod || 'getContent';
  if (kind === 'text' && rule.expected != null)
    return [{ action: 'text', element, expected: rule.expected }];
  if (kind === 'visibility' && rule.initialState && visibility.includes(rule.expected))
    return [{ action: rule.expected, element }];
  if (kind === 'required')
    return [{ action: 'attribute', element, attribute: 'aria-required', expected: String(rule.verifiedValue ??
      (String(rule.expected) === 'false' ? 'false' : 'true')) }];
  return [];
}

function checkStep(id, step, index) {
  const fail = message => { throw new Error(id + ', passo ' + (index + 1) + ': ' + message); };
  if (!actions.includes(step?.action)) fail('ação inválida.');
  if (step.field !== undefined && !validName(step.field)) fail('campo inválido em field.');
  if (badValue(step)) fail('use {{run}}, {{fixture.chave}} ou {{fixture.chave.Campo}} em ' + badValue(step) + '.');
  if (step.action === 'record') {
    const problem = recordProblem(step);
    if (problem) fail(problem);
    return;
  }
  if (partial(step) && !textual.includes(step.action)) fail('contains e match valem somente para text, value e attribute.');
  if (step.action === 'dialog') {
    if (!['accept', 'dismiss'].includes(step.response)) fail('informe response accept ou dismiss.');
    return;
  }
  if (step.action !== 'reload' && !/^[a-zA-Z][a-zA-Z0-9]*$/.test(step.element || ''))
    fail('informe o método do Page Object.');
  if (step.action === 'set' && !['string', 'number', 'boolean'].includes(typeof step.value))
    fail('informe um valor para set.');
  if (step.action === 'attribute' && (typeof step.attribute !== 'string' || !step.attribute.trim()))
    fail('informe o atributo a verificar.');
  if (textual.includes(step.action)) {
    const given = ['expected', 'contains', 'match'].filter(key => step[key] !== undefined);
    if (given.length !== 1 || typeof step[given[0]] !== 'string' || given[0] !== 'expected' && !step[given[0]])
      fail('informe o texto esperado em expected, contains ou match.');
    if (given[0] === 'match') {
      let pattern;
      try { pattern = new RegExp(step.match); } catch { fail('expressão inválida em match.'); }
      if (pattern.test('')) fail('match aceita texto vazio. Informe uma expressão que exija conteúdo.');
    }
  }
  if (step.confirmsSave !== undefined && step.confirmsSave !== true) fail('confirmsSave aceita somente true.');
}

const observed = step => visibility.includes(step.action) ? step.action
  : step.expected ?? step.contains ?? (step.match === undefined ? undefined : '/' + step.match + '/');
// Every match contains the text only when it is a run of required literal characters of a plain
// sequence. The source is read token by token: an escape such as \x20 is not the text "20".
function requiresText(source, text) {
  const token = /\\([^A-Za-z0-9])|\\([sSdDwWbBnt])|(\{\d+(?:,\d*)?\}|[*+?])|([\\|()[\]])|([.^$])|([\s\S])/g;
  const runs = [''];
  let literalBefore = false;
  for (const [, escaped, shorthand, quantifier, unsupported, anchor, plain] of source.matchAll(token)) {
    if (unsupported) return false;
    const literal = escaped ?? plain;
    if (literal !== undefined) runs[runs.length - 1] += literal;
    else {
      // Any quantifier other than + can leave out the character before it.
      if (quantifier && quantifier !== '+' && literalBefore) runs[runs.length - 1] = runs.at(-1).slice(0, -1);
      if (shorthand || quantifier || anchor) runs.push('');
    }
    literalBefore = literal !== undefined;
  }
  return Boolean(text) && runs.some(run => run.includes(text));
}
// A dialog is answered by the click that opens it, so it is declared right before that click.
function checkDialogs(id, steps) {
  steps.forEach((step, index) => {
    if (step.action === 'dialog' && steps[index + 1]?.action !== 'click')
      throw new Error(id + ', passo ' + (index + 1) + ': dialog deve vir imediatamente antes do click que abre o diálogo.');
  });
}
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
  if (partial(signal)) fail('a confirmação de gravação usa expected, sem contains ou match.');
  if (signal.action === 'record') return checkRecord(steps, click, signal, result, fail);
  const inputs = steps.filter(s => uiActions.includes(s.action));
  if (!assertions.includes(signal.action) || signal.action === 'hidden' || signal.element === result.element ||
      inputs.some(s => s.element === signal.element || s.action === 'set' && String(s.value) === signal.expected))
    fail('a confirmação de gravação não pode ser o botão, o campo editado nem o valor digitado.');
  const before = steps.slice(set + 1, click).findLast(s => assertions.includes(s.action) && s.element === signal.element);
  if (partial(before) || !before || before.action !== 'hidden' && !(sameReading(before, signal) && observed(before) !== observed(signal)))
    fail('verifique, antes de salvar, que o sinal da confirmação de gravação ainda não aparece.');
  if (before.action === 'hidden' && signal.action !== 'visible' && !(signal.action === 'text' && signal.expected.trim()))
    fail('depois de hidden, a confirmação de gravação precisa ser visible ou um texto não vazio.');
}

// The query proves the save only for the value typed on screen and read again after the reload.
function checkRecord(steps, click, signal, result, fail) {
  // A child that only exists after the click is the evidence by itself.
  if (signal.parent !== undefined) return;
  const loaded = steps.slice(0, click).findLastIndex(s => s.action === 'reload') + 1;
  const edits = steps.slice(loaded, click).filter(s => s.action === 'set');
  const edited = edits.findLast(s => s.field === signal.field);
  if (!edited || edits.findLast(s => s.element === edited.element) !== edited || String(edited.value) !== signal.expected)
    fail('a confirmação de gravação por consulta precisa do mesmo field e do mesmo valor do set.');
  if (!['text', 'value'].includes(result.action) || result.field !== signal.field || result.expected !== signal.expected)
    fail('a confirmação de gravação por consulta precisa do mesmo field e do mesmo valor lidos após a recarga.');
}

// Models with more than one outcome have their own order of proofs. The accepted message is
// the business expectation; the last read after the reload is the proof of what was stored.
const MODELS = { invalidRecovery: 'invalid', invalidRecoveryRecord: 'invalid', requiredOnSave: 'required',
  requiredOnSaveRecord: 'required' };

// The same declared field, or the same method when a step declares none.
const bound = (step, edited) => step.field && edited.field ? step.field === edited.field : step.element === edited.element;
// Only these changes mean that a field became required.
const becameRequired = (before, after) => before.action === 'hidden' && after.action === 'visible' ||
  before.action === 'attribute' && ['aria-required', 'required'].includes(before.attribute) &&
  before.expected === 'false' && after.expected === 'true';

// The message must be absent before the click that should raise it.
function checkMessage(rule, steps, from, to, fail) {
  const click = steps.slice(0, to).findIndex((s, i) => i >= from && s.action === 'click');
  const index = steps.findIndex((s, i) => i > click && i < to && ['text', 'visible'].includes(s.action) &&
    (rule.expected == null || observed(s) === String(rule.expected)));
  if (click < 0 || index < 0) fail('confira, depois de salvar, a mensagem esperada no aceite.');
  const message = steps[index];
  if (message.action === 'text' && !String(observed(message)).trim()) fail('a mensagem esperada não pode ser vazia.');
  if (!steps.slice(0, click).some(s => s.action === 'hidden' && s.element === message.element))
    fail('verifique com hidden, antes de salvar, que a mensagem ainda não aparece.');
  return observed(message);
}

function checkModel(model, rule, steps, fail) {
  const last = steps.length - 1, result = steps[last];
  const acted = steps.findLastIndex(s => !assertions.includes(s.action));
  const click = steps.findLastIndex(s => s.action === 'click');
  const reload = steps.findIndex((s, i) => i > click && s.action === 'reload');
  if (click < 0 || reload < 0 || acted >= last || !['text', 'value'].includes(result.action) || partial(result))
    fail('o modelo termina salvando, recarregando e lendo o valor.');
  if (MODELS[model] === 'required') {
    const first = steps.findIndex(s => uiActions.includes(s.action));
    if (!result.expected?.trim() ||
        !steps.slice(0, first).some(s => sameReading(s, result) && s.expected === result.expected && s.field === result.field))
      fail('leia, antes de agir, um valor preenchido e compare o mesmo valor após a recarga.');
    const empty = steps.findLastIndex((s, i) => i < click && s.action === 'set' && s.value === '');
    const edited = steps[empty];
    if (empty < 0 || steps.slice(empty + 1, click).some(s => s.action === 'set' && bound(s, edited)))
      fail('salve o campo vazio.');
    if (!bound(result, edited)) fail('leia o mesmo campo que foi esvaziado: use o mesmo field ou o mesmo método.');
    const queries = steps.filter(s => s.action === 'record');
    if (queries.some(s => !s.expectUnchanged || !edited.field || s.field !== edited.field))
      fail('a consulta usa expectUnchanged no mesmo field do campo esvaziado.');
    if (model === 'requiredOnSaveRecord' &&
        !steps.some((s, i) => i > click && i < reload && s.action === 'record'))
      fail('consulte com expectUnchanged, depois de salvar, que o registro não mudou.');
    const becomes = steps.slice(0, first).some(before => bound(before, edited) &&
      steps.slice(first + 1, empty).some(after => sameReading(before, after) && becameRequired(before, after)));
    if (!becomes) fail('confira o campo não obrigatório, aja e confira o mesmo campo obrigatório antes de salvar.');
    return checkMessage(rule, steps, empty, reload, fail);
  }
  const corrected = steps.findLastIndex((s, i) => i < click && s.action === 'set');
  const value = steps[corrected];
  const wrong = steps.findIndex((s, i) => i < corrected && s.action === 'set' && s.element === value?.element &&
    (rule.input == null || String(s.value) === String(rule.input)));
  if (wrong < 0 || String(steps[wrong].value) === String(value.value))
    fail('envie a entrada inválida e depois corrija o mesmo campo com outro valor.');
  if (steps.slice(wrong, corrected).some(s => s.action === 'reload')) fail('corrija a entrada na mesma tela.');
  if (!bound(result, value) || steps.some(s => s.action === 'record' && s.confirmsSave && s.field !== value.field))
    fail('releia e consulte o mesmo campo corrigido: use o mesmo field ou o mesmo método.');
  const message = checkMessage(rule, steps, wrong, corrected, fail);
  if (typeof result.expected !== 'string' || !result.expected.trim() || result.expected === String(steps[wrong].value))
    fail('leia após a recarga o valor corrigido.');
  // The screen may format what was stored, but only as approved when the case was generated.
  if (result.expected !== String(rule.saved ?? value.value))
    fail('a releitura diverge do valor gravado aprovado. Declare em saved o formato exibido.');
  checkSave(steps, corrected, click, result, fail);
  return message;
}

function checkResult(id, kind, rule, steps) {
  // Queries to the record only read, so they may come after the result on screen.
  const index = rule.resultStep == null ? Math.max(steps.findLastIndex(s => s.action !== 'record'), 0) : rule.resultStep - 1;
  const step = steps[index];
  const fail = message => { throw new Error(id + ', passo ' + (index + 1) + ': ' + message); };
  if (rule.resultStep != null && !Number.isInteger(rule.resultStep)) fail('resultStep deve ser inteiro.');
  steps.forEach((s, i) => {
    if (s.action === 'record' && !s.confirmsSave && !steps.slice(0, i).some(before => before.action === 'click'))
      throw new Error(id + ', passo ' + (i + 1) + ': a consulta ao registro deve ficar depois de um clique.');
  });
  if (rule.model != null) {
    if (MODELS[rule.model] !== kind) fail('modelo desconhecido ou de outro tipo: ' + rule.model + '.');
    return checkModel(rule.model, rule, steps, message => { throw new Error(id + ', modelo ' + rule.model + ': ' + message); });
  }
  if (!assertions.includes(step?.action)) fail('o resultado precisa de uma verificação.');
  const actions = steps.map(s => s.action);
  if (index <= actions.findLastIndex(action => action !== 'record' && !assertions.includes(action)))
    fail('verifique o resultado após a última ação.');
  if (kind !== 'persistence' && steps.some(s => s.action === 'record' && s.confirmsSave)) fail('a confirmação de gravação por consulta só vale em persistence.');
  const click = actions.lastIndexOf('click');
  const set = actions.lastIndexOf('set');
  if (kind === 'transition') {
    if (click < 0) fail('transição sem clique.');
    const initial = steps.slice(0, click).findLast(s => assertions.includes(s.action) && s.element === step.element);
    if (!initial || !sameReading(initial, step) || rule.from != null && observed(initial) !== String(rule.from))
      fail('verifique o estado inicial antes do último clique, no mesmo elemento e com a mesma leitura do resultado.');
    if (partial(initial) || partial(step)) fail('transição compara estados com expected, sem contains ou match.');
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
  // A regular expression must demand the agreed text, not merely accept it.
  let actual = observed(step);
  if (kind !== 'required' && step.match !== undefined && rule.expected != null && String(rule.expected) !== actual) {
    if (!requiresText(step.match, String(rule.expected)))
      fail('resultado da verificação diverge do aceite: match precisa conter o texto do aceite como trecho obrigatório.');
    actual = String(rule.expected);
  }
  if (kind === 'visibility' && rule.expected === 'conditional') {
    if (rule.resultStep == null || !rule.visibilityCondition) fail('mapeie a condição e o passo de visibilidade em resultStep.');
  } else if (rule.expected != null && String(rule.expected) !== actual &&
      // In required, expected may be the acceptance text; only a literal flag is compared.
      !(kind === 'required' && !['true', 'false'].includes(String(rule.expected)))) {
    fail('resultado da verificação diverge do aceite.');
  }
  // With an acceptance text, the attribute is verifiedValue. Catalogs without it used 'true'.
  if (kind === 'required' && (rule.verifiedValue != null || rule.expected != null &&
      !['true', 'false'].includes(String(rule.expected))) && String(rule.verifiedValue ?? 'true') !== actual)
    fail('resultado da verificação diverge de verifiedValue.');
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
  checkDialogs(id, steps);
  const pending = checkPending(id, rule.pending);
  const model = rule.model || (Object.hasOwn(MODELS, rule.pattern || '') ? rule.pattern : null);
  const approved = rule.saved ?? (rule.pattern ? rule.bindings?.saved : null);
  const result = steps.length && !pending ? checkResult(id, kind, { ...rule, model, saved: approved }, steps) : null;
  if (result !== null && visibility.includes(scenario.kind) && result !== scenario.kind)
    throw new Error('Visibilidade diverge de kind: ' + id);
  const writes = rule.writes === true || steps.some(step => uiActions.includes(step.action));
  // A literal expected already fixes the attribute. Anything else has to be kept with the catalog.
  const literal = ['true', 'false'].includes(String(rule.expected ?? result));
  const verifiedValue = kind === 'required' && !model && (rule.verifiedValue != null || !literal)
    ? rule.verifiedValue ?? result : null;
  const saved = result !== null && MODELS[model] === 'invalid' ? steps.at(-1).expected : null;
  return { steps, persona, writes, pending, model, expected: rule.expected ?? result,
    ...(saved != null ? { saved } : {}),
    ...(verifiedValue != null ? { verifiedValue: String(verifiedValue) } : {}) };
}

function verifyCase(entry, data) {
  if (!data.steps?.length) return;
  data.steps.forEach((step, index) => checkStep(entry.id, step, index));
  checkDialogs(entry.id, data.steps);
  if (entry.kind && data.kind && normalizedKind(entry.kind) !== normalizedKind(data.kind))
    throw new Error('O kind diverge entre catálogo e caso: ' + entry.id);
  if (checkPending(entry.id, data.pending)) return;
  checkResult(entry.id, normalizedKind(entry.kind || data.kind), {
    expected: entry.expected, from: entry.from, resultStep: entry.resultStep, visibilityCondition: entry.visibilityCondition,
    model: data.model, verifiedValue: entry.verifiedValue, saved: entry.saved
  }, data.steps);
}

module.exports = { executable, verifyCase };
