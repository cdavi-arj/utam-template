const fs = require('node:fs');
const path = require('node:path');
const { needsRecord: recordRoute } = require('./data');
const { root } = require('./config');
const { catalog, expand } = require('./patterns');
const MODEL_PATTERNS = ['invalidRecovery', 'invalidRecoveryRecord', 'requiredOnSave', 'requiredOnSaveRecord'];
const KINDS = ['text', 'visibility', 'required', 'invalid', 'persistence', 'transition', 'permission'];
const LEVEL = { P0: 0, P1: 1, P2: 2, P3: 3 };
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj || {}, key);
const absent = value => value === undefined || value === null ||
  typeof value === 'string' && !value.trim() || Array.isArray(value) && !value.length;
const unknown = value => value === 'unknown' || value === 'não sei' ||
  Boolean(value && typeof value === 'object' && value.unknown === true);
const present = value => !absent(value) && !unknown(value);
const scalar = value => present(value) && (typeof value === 'string' || typeof value === 'boolean' ||
  typeof value === 'number' && Number.isFinite(value));
function visibility(value) {
  if (typeof value !== 'string') return null;
  const key = value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const values = new Map([['visible','visible'], ['visivel','visible'], ['hidden','hidden'], ['oculto','hidden'],
    ['conditional','conditional'], ['condicional','conditional'], ['depende de uma condicao','conditional'],
    ['depende','conditional']]);
  return values.get(key) || null;
}
function resolveRoutes(route, routes, appContextsValue) {
  if (appContextsValue !== undefined && (!Array.isArray(appContextsValue) ||
      appContextsValue.some(app => typeof app !== 'string' || !app.trim() || /[\[\]\r\n]/.test(app)) ||
      new Set(appContextsValue.map(app => app.trim())).size !== appContextsValue.length))
    throw new Error('appContexts deve conter nomes não vazios e únicos.');
  const appContexts = (appContextsValue || []).map(app => app.trim());
  if (routes !== undefined && (!routes || typeof routes !== 'object' || Array.isArray(routes) ||
      Object.entries(routes).some(([app, value]) => !app.trim() || typeof value !== 'string' || !value.trim())))
    throw new Error('routes deve mapear app contexts para rotas não vazias.');
  if (routes && Object.keys(routes).some(app => !appContexts.includes(app)))
    throw new Error('routes só pode listar valores presentes em appContexts.');
  const appRoutesReady = appContexts.length > 0 && routes && appContexts.every(app => Object.hasOwn(routes, app) && present(routes[app]));
  const routeReady = typeof route === 'string' && present(route) || appRoutesReady;
  const routePatterns = [route, ...Object.values(routes || {})];
  return { appContexts, routeReady, routePatterns };
}
const getter = name => 'get' + name[0].toUpperCase() + name.slice(1);
// Public methods of a Page Object in the kit, or null when there is nothing to read.
function pageMethods(destination, pageObject) {
  if (!destination || typeof pageObject !== 'string') return null;
  const target = path.resolve(destination, pageObject.replace(/\.js$/, ''));
  const relative = path.relative(path.join(destination, 'pageObjects'), target);
  const source = relative.startsWith('..') ? null : path.join(destination, 'src', relative + '.utam.json');
  const methods = new Set();
  let found = false;
  if (source && fs.existsSync(source)) {
    const visit = node => {
      for (const element of [...node.elements || [], ...node.shadow?.elements || []]) {
        if (typeof element?.name !== 'string' || !element.name) continue;
        if (element.public) methods.add(getter(element.name));
        visit(element);
      }
    };
    try {
      const doc = JSON.parse(fs.readFileSync(source, 'utf8'));
      visit(doc);
      for (const method of doc.methods || []) methods.add(method.name);
      found = true;
    } catch { /* An unreadable source says nothing about the methods. */ }
  }
  let code = '';
  if (fs.existsSync(target + '.js')) code = fs.readFileSync(target + '.js', 'utf8');
  if (!found && !code) return null;
  return { has: name => methods.has(name) || new RegExp('\\b' + name + '\\s*\\(').test(code) };
}
// Technical work a rule needs before it can be generated: steps and Page Object methods.
function stepTasks(effective, kind, mode, destination) {
  let { steps } = effective;
  if (effective.pattern) {
    const model = catalog()[effective.pattern];
    if (!model) return ['Escolher um modelo existente em catalog: ' + effective.pattern + ' não existe.'];
    const bindings = effective.bindings || {};
    const missing = [...new Set([...JSON.stringify(model.plan).matchAll(/\{\{([A-Za-z][A-Za-z0-9]*)\}\}/g)]
      .map(match => match[1]))].filter(name => !Object.hasOwn(bindings, name));
    if (missing.length) return ['Informar os bindings do modelo ' + effective.pattern + ': ' + missing.join(', ') + '.'];
    steps = expand(effective.pattern, bindings).steps;
  }
  if (!Array.isArray(steps) || !steps.length) {
    if (mode === 'generate' && ['invalid', 'persistence', 'transition', 'permission'].includes(kind))
      return ['Definir steps ou pattern com os passos que a regra exige.'];
    steps = ['text', 'required'].includes(kind) || kind === 'visibility' && effective.initialState
      ? [{ element: effective.contentMethod }] : [];
  }
  const page = pageMethods(destination, effective.pageObject);
  const lacking = page ? [...new Set(steps.map(step => step?.element))]
    .filter(name => /^[A-Za-z][A-Za-z0-9]*$/.test(name || '') && !page.has(name)) : [];
  return lacking.length ? ['Declarar no Page Object ' + effective.pageObject + ' os métodos que a regra exige: ' +
    lacking.join(', ') + '.'] : [];
}
function proposal(rules) {
  const seen = new Map();
  for (const rule of rules) {
    if (!scalar(rule.expected)) continue;
    const text = String(rule.expected) + ' (fonte: ' + (present(rule.source) ? rule.source : 'não informada') +
      ', ' + (present(rule.authority) ? rule.authority : 'sem autoridade') + ')';
    seen.set(text, text);
  }
  return seen.size ? ' Proposta: ' + [...seen.values()].join(' | ') + '.' : '';
}
function plan(input, answers = {}, limit = 3, { destination = root } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Entrada inválida.');
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new Error('Limite deve estar entre 1 e 10.');
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) throw new Error('Respostas inválidas.');
  const questions = [], unresolved = [], tasks = [], scenarios = [];
  const value = (key, fallback) => has(answers, key) ? answers[key] : fallback;
  const ask = (id, question, reason, priority, options) => {
    if (questions.some(q => q.id === id) || unresolved.some(q => q.id === id)) return;
    if (has(answers, id) && !present(answers[id])) {
      unresolved.push({ id, reason: 'Decisão ainda não informada.' }); return;
    }
    if (has(answers, id)) unresolved.push({ id, reason: 'Resposta inválida para esta decisão.' });
    questions.push({ id, question, reason, priority, ...(options ? { options } : {}) });
  };
  const scope = value('scope', input.scope), mode = value('mode', input.mode || 'plan');
  if (typeof scope !== 'string' || !present(scope)) ask('scope', 'Qual componente ou jornada deve ser coberto?', 'Define o limite dos cenários.', 'P0');
  if (!['plan', 'generate', 'execute'].includes(mode))
    ask('mode', 'Você quer planejar, gerar ou executar os testes?', 'Define quais informações são necessárias.', 'P0',
      [{ value: 'plan', label: 'Planejar' }, { value: 'generate', label: 'Gerar' }, { value: 'execute', label: 'Executar' }]);
  const rules = input.rules || [];
  if (!Array.isArray(rules) || rules.some(r => !r || typeof r !== 'object' || Array.isArray(r)))
    throw new Error('rules deve ser uma lista de objetos.');
  if (!rules.length) {
    if (present(value('behavior'))) tasks.push({ action: 'Transformar a resposta behavior em regras com origem e resultado esperado.' });
    else ask('behavior', 'Qual comportamento deve ser validado? Informe a ação e o resultado esperado.',
      'Ainda não há uma regra identificada para o escopo.', 'P0');
  }
  const shared = new Map();
  for (const rule of rules) {
    if (!rule.decisionKey) continue;
    const entry = shared.get(rule.decisionKey) || { evidence: [], conflict: false };
    entry.conflict ||= Boolean(rule.conflict);
    if (['user', 'acceptance'].includes(rule.authority) && present(rule.expected) && present(rule.source)) {
      if (!scalar(rule.expected) || rule.kind === 'visibility' && !visibility(rule.expected)) entry.conflict = true;
      else entry.evidence.push(rule);
    }
    shared.set(rule.decisionKey, entry);
  }
  for (const entry of shared.values()) {
    const values = entry.evidence.map(r => JSON.stringify(r.kind === 'visibility' ? visibility(r.expected) || r.expected : r.expected));
    entry.conflict ||= new Set(values).size > 1;
    entry.resolved = !entry.conflict && entry.evidence.length ? entry.evidence[0] : null;
  }
  const seen = new Set();
  let needsRecord = false;
  for (const rule of [...rules].sort((a, b) => (LEVEL[a.priority] ?? 2) - (LEVEL[b.priority] ?? 2))) {
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(rule.id || '') || seen.has(rule.id))
      throw new Error('Cada regra precisa de um ID válido e único.');
    seen.add(rule.id);
    const prefix = 'rules.' + rule.id + '.', get = key => value(prefix + key, rule[key]);
    const priority = has(LEVEL, rule.priority) ? rule.priority : 'P2', name = rule.label || rule.id;
    const needed = new Set();
    const need = (id, ...args) => { needed.add(id); ask(id, ...args); };
    const kind = get('kind'), action = get('action');
    if (!KINDS.includes(kind)) need(prefix + 'kind', 'Qual tipo de comportamento se aplica a ' + name + '?',
      'Ajuda a selecionar as verificações adequadas.', priority, KINDS.map(k => ({ value: k, label: k })));
    if (KINDS.includes(kind) && !present(action)) need(prefix + 'action', 'Qual ação inicia o cenário ' + name + '?',
      'A execução precisa de uma ação observável.', priority);
    if (rule.decisionKey && !/^[A-Za-z][A-Za-z0-9_-]*$/.test(rule.decisionKey)) throw new Error('decisionKey inválido.');
    const expectedKey = rule.decisionKey ? 'decisions.' + rule.decisionKey + '.expected' : prefix + 'expected';
    const decision = rule.decisionKey ? shared.get(rule.decisionKey) : null;
    const sharedEvidence = decision?.resolved;
    const rawExpected = value(expectedKey, sharedEvidence ? sharedEvidence.expected : rule.expected);
    const confirmed = has(answers, expectedKey);
    const answerValid = kind === 'visibility' ? Boolean(visibility(rawExpected)) : scalar(rawExpected);
    const authoritative = confirmed && answerValid && present(rawExpected) ||
      !confirmed && (Boolean(sharedEvidence) || !decision?.conflict &&
        (rule.authority === 'acceptance' || rule.authority === 'user' && present(rule.source)) && !rule.conflict);
    const canAskExpected = KINDS.includes(kind) && present(action) &&
      (kind !== 'permission' || present(get('persona'))) &&
      (kind !== 'transition' || present(get('from')) && present(get('to')));
    if ((!present(rawExpected) || !authoritative || !answerValid) && canAskExpected) {
      const subject = rule.decisionLabel || name;
      const observed = typeof rule.observed === 'string' && rule.observed.length <= 120 ? rule.observed : null;
      const context = !rule.conflict && observed ? ' Foi observado ' + observed + '.' : '';
      const question = rule.question || (kind === 'visibility' ? 'Qual é a visibilidade esperada para ' + subject
        : 'Qual resultado deve ocorrer em ' + subject) +
        (!rule.decisionKey && present(action) ? ' após ' + action : '') + '?';
      const options = kind === 'visibility' ? [
        { value: 'visible', label: 'Visível' }, { value: 'hidden', label: 'Oculto' },
        { value: 'conditional', label: 'Depende de uma condição' }
      ] : undefined;
      const proposed = proposal(rule.decisionKey ? rules.filter(r => r.decisionKey === rule.decisionKey) : [rule]);
      need(expectedKey, question + context + proposed, rule.conflict || decision?.conflict ? 'Há fontes conflitantes; confirme a regra de negócio.' :
        rule.authority === 'user' && !present(rule.source) ? 'A regra foi atribuída ao usuário sem a frase ou mensagem que a confirma.' :
        'O comportamento esperado precisa de confirmação de negócio.', priority, options);
    }
    if (rule.authority === 'acceptance' && !present(sharedEvidence?.source || rule.source) && !confirmed)
      tasks.push({ rule: rule.id, action: 'Localizar a referência do critério de aceite.' });
    const required = kind === 'visibility' ? ['condition'] : kind === 'invalid' ? ['input']
      : kind === 'transition' ? ['from', 'to'] : kind === 'permission' ? ['persona'] : [];
    const prompts = {
      condition: 'Em qual condição ' + name + ' deve aparecer ou ficar oculto?',
      input: 'Qual valor inválido deve ser usado em ' + name + '?',
      from: 'Qual é o estado inicial de ' + name + '?', to: 'Qual é o estado final de ' + name + '?',
      persona: 'Qual perfil deve executar ' + name + '?'
    };
    for (const key of required) if (!present(get(key)))
      need(prefix + key, prompts[key], 'Completa a regra de ' + name + '.', priority);
    const conditional = kind === 'visibility' && authoritative && answerValid && visibility(rawExpected) === 'conditional';
    if (conditional && !present(get('visibilityCondition')))
      need(prefix + 'visibilityCondition', 'Qual condição define a visibilidade de ' + name + '?',
        'A resposta indica visibilidade condicional.', priority);
    const route = get('route'), routes = get('routes'), page = get('pageObject'), selectors = get('selectors');
    const appContextsValue = value(prefix + 'appContexts', rule.appContexts ?? input.appContexts);
    const { appContexts, routeReady, routePatterns } = resolveRoutes(route, routes, appContextsValue);
    const plannedSteps = get('steps');
    const recordRequired = get('recordRequired') === true || routePatterns.some(recordRoute) ||
      ['persistenceRecord', ...MODEL_PATTERNS].includes(get('pattern')) || Array.isArray(plannedSteps) && plannedSteps.some(step => step?.action === 'record') ||
      get('recordRequired') === undefined && (['persistence', 'transition'].includes(kind) ||
        get('fixtureGroup') != null || get('fixtureParams') != null || get('fixtureFactory') != null);
    if (recordRequired) needsRecord = true;
    if (['generate', 'execute'].includes(mode)) {
      const hasPage = typeof page === 'string' && page.trim() ||
        selectors && typeof selectors === 'object' && selectors.root && selectors.content;
      if (!routeReady || !hasPage)
        tasks.push({ rule: rule.id, action: 'Inspecionar rota e Page Object ou seletores antes de gerar.' });
    }
    const usable = present(rawExpected) && authoritative && answerValid;
    const expected = usable ? kind === 'visibility' ? visibility(rawExpected) : rawExpected : null;
    const effective = { action: action ?? null, expected, condition: get('condition') ?? null,
      input: get('input') ?? null, from: get('from') ?? null, to: get('to') ?? null,
      persona: get('persona') ?? null, visibilityCondition: get('visibilityCondition') ?? null,
      route: route ?? null, routes: routes ?? null, appContexts, pageObject: page ?? null,
      selectors: selectors ?? null, recordRequired, writes: get('writes') === true,
      resultStep: get('resultStep') ?? null, pending: get('pending') ?? null,
      steps: plannedSteps ?? null, elements: get('elements') ?? null, contentMethod: get('contentMethod') || 'getContent',
      initialState: get('initialState') === true, component: get('component') || input.component || rule.id,
      suite: get('suite') || 'regression', dependencies: get('dependencies') || [],
      pattern: get('pattern') || null, bindings: get('bindings') || null,
      model: get('model') || null, verifiedValue: get('verifiedValue') ?? null, saved: get('saved') ?? null,
      fixtureGroup: get('fixtureGroup') ?? null, fixtureParams: get('fixtureParams') ?? null,
      fixtureFactory: get('fixtureFactory') ?? null };
    effective.writes ||= (Array.isArray(effective.steps) && effective.steps.some(step => ['click', 'set', 'check', 'uncheck'].includes(step?.action)))
      || ['invalid', 'persistence', 'persistenceRecord', 'transition', ...MODEL_PATTERNS].includes(effective.pattern);
    if (KINDS.includes(kind) && (effective.pageObject || mode === 'generate'))
      for (const action of stepTasks(effective, kind, mode, destination)) tasks.push({ rule: rule.id, action });
    scenarios.push({ id: rule.id, kind: KINDS.includes(kind) ? kind : null, priority,
      // Human texts of the rule, shown in the evidence report.
      ...Object.fromEntries(['title', 'description'].filter(key => typeof rule[key] === 'string' && rule[key].trim())
        .map(key => [key, rule[key]])),
      source: rule.source || (confirmed ? 'Informado pelo usuário' : null),
      expectedSource: usable ? confirmed ? 'user' : sharedEvidence?.authority || rule.authority : null,
      expectedReference: usable ? confirmed ? 'Resposta do usuário' : sharedEvidence?.source || rule.source || null : null,
      status: needed.size ? 'needs-decision' : tasks.some(t => t.rule === rule.id) ? 'needs-discovery' : 'ready',
      pendingDecisions: [...needed], effective });
  }
  const fixtureStrategy = value('fixtureStrategy', input.fixtureStrategy);
  if (['generate', 'execute'].includes(mode) && needsRecord && (typeof fixtureStrategy !== 'string' || !present(fixtureStrategy) || fixtureStrategy === 'createFactory'))
    tasks.push({ action: 'Procurar fábrica existente ou criar massa sintética para os registros.' });
  if (mode === 'execute') {
    const alias = value('orgAlias', input.orgAlias);
    const validAlias = typeof alias === 'string' && /^[a-zA-Z0-9_.@-]+$/.test(alias) && present(alias);
    if (!validAlias)
      ask('orgAlias', 'Qual alias da sandbox autorizada deve ser usado?', 'A execução precisa de uma org explícita.', 'P0');
    const uiWrite = value('allowUiWrites', input.allowUiWrites);
    if (validAlias && scenarios.some(item => item.effective.writes) && uiWrite !== true) {
      if (uiWrite === false) unresolved.push({ id: 'allowUiWrites', reason: 'Ações mutáveis na interface recusadas.' });
      else ask('allowUiWrites', 'As ações de escrita na interface estão autorizadas nesta sandbox?',
        'O plano inclui ações que podem alterar registros.', 'P0', [{ value: true, label: 'Sim' }, { value: false, label: 'Não' }]);
    }
    if (needsRecord && validAlias && value('allowDataWrites', input.allowDataWrites) !== true) {
      if (value('allowDataWrites', input.allowDataWrites) === false)
        unresolved.push({ id: 'allowDataWrites', reason: 'Escrita desabilitada; execução com massa bloqueada.' });
      else ask('allowDataWrites', 'A criação e limpeza de massa sintética está autorizada nesta sandbox?',
        'O cenário precisa de registros próprios.', 'P0', [{ value: true, label: 'Sim' }, { value: false, label: 'Não' }]);
    }
  }
  questions.sort((a, b) => LEVEL[a.priority] - LEVEL[b.priority]);
  return { mode, scope: present(scope) ? scope : null, scenarios,
    questions: questions.slice(0, limit), remainingQuestions: Math.max(0, questions.length - limit),
    unresolved, tasks: [...new Map(tasks.map(task => [JSON.stringify(task), task])).values()],
    ready: !questions.length && !unresolved.length && !tasks.length };
}
module.exports = { plan, KINDS, resolveRoutes };
