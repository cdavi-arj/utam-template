const { recordUrl, assertOrg, userIdOf, loginAsUrl } = require('./salesforce');
const { route } = require('./data');
const { create: createLiveLog } = require('./live-log');
const { checkScenario } = require('./access');
const { safeError } = require('./sanitize');
const { classify } = require('./diagnostics');
const path = require('node:path');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { root } = require('./config');
const { saveProof, prepareScenario } = require('./record');
const evidence = require('./evidence');
const { catalog } = require('./selection');

// Jasmine runs one spec at a time in a worker. Keep observed evidence local to that worker.
let observedApp, sightings, proof, recorder;
function takeObservedApp() {
  const app = observedApp;
  observedApp = undefined;
  return app;
}
// Tells whether the save was proven by a query to the record instead of the screen.
function takeSaveProof() {
  const taken = proof;
  proof = undefined;
  return taken;
}
// A hidden check proves nothing when its selector never matches. Report which
// Page Object methods were seen on each screen and which were only confirmed absent.
function takeSightings() {
  const taken = sightings;
  sightings = undefined;
  return taken && { seen: [...taken.seen.values()],
    hidden: [...taken.hidden].filter(([key]) => !taken.seen.has(key)).map(([, item]) => item) };
}
function describePage(Page) {
  const file = Object.values(require.cache).find(entry => entry?.exports === Page)?.filename;
  if (!file) return { id: Page?.name || 'Page', elements: new Map() };
  const source = path.join(path.dirname(file), '..', 'src', path.basename(file, '.js') + '.utam.json');
  return { id: path.relative(root, file).replaceAll(path.sep, '/'), elements: pageElements(source) };
}
// Elements declared side by side are searched from the same DOM node. One being
// visible shows that the search for the other reaches this screen. A plain selector lets
// the same component be declared once for each region where it could appear. Selectors with
// filters or parameters depend on more than the CSS, so they only prove their own element.
function pageElements(source) {
  const elements = new Map();
  function visit(node, scope) {
    for (const [children, where] of [[node.elements, scope], [node.shadow?.elements, scope + '/shadow']]) {
      for (const element of children || []) {
        if (typeof element?.name !== 'string') continue;
        elements.set('get' + element.name[0].toUpperCase() + element.name.slice(1), { scope: where,
          selector: element.filter || element.selector?.args || element.selector?.returnAll ? undefined : element.selector?.css });
        visit(element, where + '/' + element.name);
      }
    }
  }
  try { visit(JSON.parse(fs.readFileSync(source, 'utf8')), 'root'); } catch { /* Unknown scopes need the same element. */ }
  return elements;
}
// ChromeDriver only walks through roots that are instances of the ShadowRoot it saved.
// LWC synthetic shadow replaces that constructor, so text, attribute and typing commands
// report a stale element. The change lives in the test tab until the next page load.
async function alignShadowRoot(driver) {
  try {
    return await driver.execute(() => {
      const key = Object.getOwnPropertyNames(window).find(name => /^cdc_.*_ShadowRoot$/.test(name));
      if (key) window[key] = window.ShadowRoot;
      return Boolean(key);
    }) === true;
  } catch { return false; /* The command that needs it reports the real failure. */ }
}
// Actions that change the screen or the data behind it.
const uiActions = ['click', 'set', 'check', 'uncheck'];
// Login As is proven by the screen itself: Lightning tells who the current user is.
async function confirmUser(userId, timeout = 30000) {
  const deadline = Date.now() + timeout;
  let current;
  do {
    current = await browser.execute(() => window.$A?.get?.('$SObjectType.CurrentUser.Id') || null).catch(() => null);
    if (current) break;
    await new Promise(resolve => setTimeout(resolve, 500));
  } while (Date.now() < deadline);
  if (!current || current.slice(0, 15) !== userId.slice(0, 15))
    throw Object.assign(new Error('A tela não entrou como a persona (Login As). Confira se administradores podem entrar como qualquer usuário.'), { category: 'access' });
}
// Under Login As the screen must stay as the persona. When the org refuses the persona's requests
// (login IP ranges of its profile, session policies), Lightning shows "session has ended": that fails here.
async function asPersona(userId, live, context, wait = 8000) {
  await confirmUser(userId);
  const deadline = Date.now() + wait;
  while (Date.now() < deadline) {
    const ended = await browser.execute(() => [...document.querySelectorAll('h1, h2')]
      .some(item => /session has ended|sessão (foi )?(encerrada|terminou|expirou)/i.test(item.textContent))).catch(() => false);
    if (ended) throw Object.assign(new Error('A org recusou a sessão da persona (Login As): confira as faixas de IP de login e as políticas de sessão do perfil dela.'), { category: 'access' });
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}
async function verifyApp(cfg, scenario, page) {
  if (!scenario.appContext) return;
  const observe = require(path.resolve(cfg.baseDir, cfg.appObserver));
  await alignShadowRoot(browser);
  const actual = await observe({ page, browser, alignShadowRoot });
  observedApp = typeof actual === 'string' ? actual : undefined;
  if (observedApp !== scenario.appContext) throw new Error('App ativo diverge do contexto solicitado.');
}
async function waitForElement(get, timeout) {
  let element, lastError;
  const timeoutMsg = 'Elemento ausente.';
  try {
    await browser.waitUntil(async () => {
      lastError = undefined;
      try {
        element = await get();
        return Boolean(element && (!element.isVisible || await element.isVisible()));
      } catch (error) { lastError = error; throw error; }
    }, { timeout: timeout || 10000, timeoutMsg });
  } catch (error) { throw lastError || (element ? new Error('Elemento presente, mas não visível para a ação. Se for checkbox SLDS, use check/uncheck.') : error); }
  return element;
}
// Runs in the browser. The DOM API also scrolls inner containers. WebdriverIO's own
// scrollIntoView turns a mouse wheel over the target, which a fixed bar can capture.
// An ancestor at the point is not a cover: synthetic shadow retargets hits to hosts.
function reveal(target) {
  target.scrollIntoView({ block: 'center', inline: 'center' });
  const rect = target.getClientRects()[0];
  if (!rect || !rect.width || !rect.height) return 'no-box';
  // As WebDriver does, aim at the center of the part inside the viewport.
  const left = Math.max(rect.left, 0), right = Math.min(rect.left + rect.width, innerWidth);
  const top = Math.max(rect.top, 0), bottom = Math.min(rect.top + rect.height, innerHeight);
  if (right <= left || bottom <= top) return 'covered';
  const x = (left + right) / 2, y = (top + bottom) / 2;
  let hit = document.elementFromPoint(x, y);
  while (hit && hit.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === hit) break;
    hit = inner;
  }
  const within = (node, container) => {
    while (node && node !== container) node = node.assignedSlot || node.parentNode || node.host;
    return Boolean(node);
  };
  return hit && (within(hit, target) || within(target, hit)) ? 'free' : 'covered';
}
const actionFailures = [
  [/click intercepted/i, 'click-intercepted', 'Clique interceptado: outro elemento cobre o alvo.'],
  [/not interactable|did not become interactable|invalid element state/i, 'not-interactable',
    'Elemento não aceita a ação: sem área na tela, desabilitado ou oculto.'],
  [/stale element/i, 'test', 'Referência obsoleta do elemento (stale element).'],
  [/^Elemento ausente/, 'test', 'Elemento ausente.']
];
// Elements declared in a Page Object, as opposed to Page Objects with their own methods.
function isBasicElement(element) {
  for (let type = element.constructor; type?.name; type = Object.getPrototypeOf(type))
    if (type.name === 'BaseUtamElement') return true;
  return false;
}
// Retries while the user could not act either. A Page Object method runs only once: it
// may have saved something before failing. Driver messages can carry the element's
// HTML, so they never leave this function. A driver command already sent is not aborted.
async function act(get, first, timeout, value, { native = false, dialog } = {}) {
  const click = value === undefined;
  const deadline = Date.now() + timeout;
  for (let element = first, retry = false; ; retry = true) {
    let composed = false;
    try {
      if (retry) element = await get();
      if (!element) throw new Error('Elemento ausente.');
      await alignShadowRoot(browser);
      // element.element is UTAM's adapter; the WebdriverIO element is inside it.
      const node = element.element?.element;
      const state = node && await browser.execute(reveal, node);
      // Only basic UTAM elements surely act on this node. A Page Object may act on a child.
      const basic = native || isBasicElement(element);
      if (basic && state === 'no-box') throw new Error('element not interactable');
      if (basic && click && state === 'covered') throw new Error('element click intercepted');
      composed = !basic;
      // UTAM's click() turns any native failure into a JavaScript click, which goes
      // through covered elements. A Page Object's own click() keeps its behavior.
      if (click) await (basic && element.javascriptClick ? element.element.click() : element.click());
      else await (element.clearAndType ? element.clearAndType(value) : element.setText(value));
      return;
    } catch (error) {
      const message = String(error?.message || error);
      // The click that opened the expected dialog was delivered.
      if (dialog && /unexpected alert|alert open/i.test(message)) return;
      const known = actionFailures.find(([pattern]) => pattern.test(message));
      const left = deadline - Date.now();
      if (known && left > 0 && !composed) {
        await new Promise(resolve => setTimeout(resolve, Math.min(250, left)));
        continue;
      }
      if (known) throw Object.assign(new Error(known[2]), { category: known[1] });
      if (!message.includes('<')) throw error;
      throw Object.assign(new Error('Falha do driver na ação.'), { category: classify(message).category });
    }
  }
}
// The executor's click for Page Objects and specs of the project: scroll, refuse a covered
// target and click natively, without UTAM's JavaScript fallback. Accepts a UTAM element,
// a WebdriverIO element or the reference returned by browser.execute.
async function nativeClick(element, { timeoutMs = 10000 } = {}) {
  let node = element?.element?.element || element;
  if (node && typeof node.click !== 'function') node = await browser.$(node);
  if (!node) throw new Error('Elemento ausente.');
  const target = { javascriptClick: true, element: { element: node, click: () => node.click() } };
  await act(() => target, target, timeoutMs, undefined, { native: true });
}
// Runs in the browser. SLDS hides the input and draws the control on its label.
function findCheckbox(node) {
  const selector = 'input[type="checkbox"], input[type="radio"]';
  const found = new Set(), queue = [node];
  if (node.matches?.(selector)) found.add(node);
  else while (queue.length) {
    const item = queue.shift();
    for (const root of [item, item.shadowRoot]) {
      if (!root) continue;
      for (const match of root.querySelectorAll(selector)) found.add(match);
      for (const child of root.querySelectorAll('*')) if (child.shadowRoot) queue.push(child);
    }
  }
  if (!found.size) {
    const control = node.control || node.closest?.('label')?.control;
    if (control?.matches(selector)) found.add(control);
  }
  if (found.size !== 1) return { count: found.size };
  const [input] = found;
  const shown = item => {
    const rect = item?.getClientRects()[0];
    return Boolean(rect && rect.width > 1 && rect.height > 1 && getComputedStyle(item).visibility !== 'hidden' &&
      getComputedStyle(item).opacity !== '0');
  };
  const labels = [...(input.labels || [])];
  const scope = input.getRootNode();
  if (input.id) labels.push(...scope.querySelectorAll('label[for="' + CSS.escape(input.id) + '"]'));
  const target = labels.find(shown) || (shown(input) ? input : null) ||
    [...(input.parentElement?.querySelectorAll('[class*="faux"]') || [])].find(shown) || null;
  return { count: 1, radio: input.type === 'radio', checked: input.checked, disabled: input.disabled, target };
}
async function toggle(get, step, verify) {
  const wanted = step.action === 'check', timeout = step.timeoutMs || 10000, deadline = Date.now() + timeout;
  const left = () => Math.max(deadline - Date.now(), 1);
  let state, lastError;
  const read = async () => {
    lastError = undefined;
    try {
      await alignShadowRoot(browser);
      const element = await get();
      const node = element?.element?.element;
      state = node ? await browser.execute(findCheckbox, node) : undefined;
      return state;
    } catch (error) { lastError = error; throw error; }
  };
  const wait = async (done, timeoutMsg) => {
    try { await browser.waitUntil(async () => done(await read()), { timeout: left(), timeoutMsg }); }
    catch { throw lastError || new Error(timeoutMsg); }
  };
  await wait(current => current?.count === 1, 'Elemento ausente.').catch(error => {
    if (state?.count > 1) throw new Error('Page Object ambíguo: o elemento contém mais de um checkbox.');
    if (state?.count === 0) throw new Error('Seletor não alcança um checkbox ou radio.');
    throw error;
  });
  if (state.radio && !wanted) throw new Error('Seletor de radio não aceita uncheck.');
  if (state.checked === wanted) return;
  if (state.disabled || !state.target)
    throw Object.assign(new Error('Elemento não aceita a ação: sem área na tela, desabilitado ou oculto.'),
      { category: 'not-interactable' });
  await verify();
  await nativeClick(state.target, { timeoutMs: left() });
  await wait(current => current?.checked === wanted, 'O checkbox não mudou para o estado esperado.').catch(error => {
    throw Object.assign(error, { category: 'application-candidate' });
  });
}
// A listener stops WebdriverIO from dismissing the dialog on its own. The dialog is then
// answered by the classic commands, which fail while there is none.
function armDialog(step) {
  const listener = () => {};
  browser.on?.('dialog', listener);
  return {
    release: () => browser.off?.('dialog', listener),
    async answer() {
      const deadline = Date.now() + (step.timeoutMs || 10000);
      for (;;) {
        try {
          await (step.response === 'accept' ? browser.acceptAlert() : browser.dismissAlert());
          return;
        } catch (error) {
          if (!/no such alert|no alert|no dialog/i.test(String(error?.message || error))) throw error;
        }
        if (Date.now() >= deadline)
          throw Object.assign(new Error('Nenhum diálogo nativo abriu no prazo.'), { category: 'application-candidate' });
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    }
  };
}
// How a reading is compared with the step: equality, substring or regular expression.
function accepts(step, actual, expected) {
  if (step.contains !== undefined) return typeof actual === 'string' && actual.includes(step.contains);
  if (step.match !== undefined) return typeof actual === 'string' && new RegExp(step.match).test(actual);
  return actual === expected;
}
// Undefined unless evidence is on, so that a disabled run does nothing more.
function record(cfg, scenario) {
  if (!evidence.enabled(cfg)) return;
  const taken = evidence.scenario({ id: scenario.scenarioId, app: scenario.appContext, kind: scenario.kind, persona: scenario.persona });
  if (!taken) return;
  let entry;
  try { entry = catalog(cfg).find(item => item.id === scenario.scenarioId); } catch { /* The report goes without it. */ }
  taken.about(entry, scenario, scenario.steps);
  return taken;
}
async function execute(cfg, Page, scenario) {
  recorder = undefined;
  try { await runScenario(cfg, Page, scenario); }
  catch (error) {
    // Jasmine signals pending by throwing a string.
    if (typeof error === 'string' && error.includes('marked Pending')) throw error;
    const safe = safeError(error);
    // Failures outside the steps, such as the navigation, still get their print.
    if (recorder && !recorder.failed) {
      if (!recorder.open) recorder.begin({}, 'Execução do cenário');
      await recorder.end(safe);
    }
    throw safe;
  }
}
async function runScenario(cfg, Page, scenario) {
  observedApp = proof = undefined;
  sightings = { seen: new Map(), hidden: new Map() };
  const pageInfo = describePage(Page);
  const live = createLiveLog();
  if (scenario.pending) { record(cfg, scenario); pending(scenario.pending); return; }
  const raw = scenario;
  if (scenario.kind === 'permission' && !scenario.persona) { pending('Configure a persona em cases.'); return; }
  ({ cfg, scenario } = prepareScenario(cfg, scenario));
  assertOrg(cfg.orgAlias, process.env.UTAM_ORG_ID);
  const writes = Array.isArray(scenario.steps) && scenario.steps.some(step => uiActions.includes(step?.action));
  checkScenario(cfg, writes ? { ...scenario, writes: true } : scenario);
  if (!Array.isArray(scenario.steps) || !scenario.steps.length) { pending('Configure os passos em cases.'); return; }
  const target = Object.hasOwn(scenario.routes || {}, scenario.appContext)
    ? scenario.routes[scenario.appContext] : scenario.route;
  if (typeof target !== 'string' || !target) { pending('Configure uma rota para o app context selecionado.'); return; }
  const saving = saveProof(cfg, scenario.steps);
  const screen = createHash('sha256').update(JSON.stringify([scenario.appContext || null, target])).digest('hex').slice(0, 12);
  const context = { app: scenario.appContext, scenario: scenario.scenarioId };
  recorder = record(cfg, raw);
  // Resolved values of the data factory are redacted as well.
  recorder?.about(undefined, undefined, scenario.steps);
  if (recorder) recorder.screen = scenario.screen || 'Salesforce';
  recorder?.begin({ action: 'navigation' });
  live.emit('navigation-start', { ...context, screen: scenario.screen || 'tela Salesforce' });
  const userId = cfg.loginAs && userIdOf(cfg.orgAlias, cfg.loginAs.username);
  const url = userId ? loginAsUrl(cfg.orgAlias, process.env.UTAM_ORG_ID, userId, route(target, cfg)) : recordUrl(cfg.orgAlias, route(target, cfg));
  try { await browser.url(url); }
  catch { throw Object.assign(new Error('Falha de navegação no navegador.'), { category: 'infrastructure' }); }
  if (userId) await asPersona(userId, live, context);
  let page = await utam.load(Page);
  await verifyApp(cfg, scenario, page);
  live.emit('screen-ready', { ...context, screen: scenario.screen || 'tela Salesforce' });
  await recorder?.end();
  let visibleCount = 0, hiddenCount = 0, dialog;
  for (const [index, step] of scenario.steps.entries()) {
    let aligned = true;
    const label = 'Passo ' + (index + 1) + ' (' + step.action + ')';
    let answered;
    try {
      // The dialog step is told after the click that opens it.
      if (step.action !== 'dialog') recorder?.begin(step);
      live.emit('screen-step', { ...context, action: step.action + (step.element ? ' ' + step.element : step.object ? ' ' + step.object + (step.field ? '.' + step.field : '') : '') });
      if (step.action === 'record') {
        proof = await saving.confirm(index);
        continue;
      }
      if (step.action === 'dialog') {
        dialog?.release();
        dialog = Object.assign(armDialog(step), { step });
        continue;
      }
      if (step.action === 'reload') {
        await browser.refresh();
        if (userId) await asPersona(userId, live, context);
        page = await utam.load(Page);
        await verifyApp(cfg, scenario, page);
        continue;
      }
      if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(step.element || '') || typeof page[step.element] !== 'function')
        throw new Error('Método UTAM inválido.');
      const get = () => page[step.element]();
      const declared = pageInfo.elements.get(step.element);
      const sighting = { element: pageInfo.id + '#' + step.element, screen,
        scope: pageInfo.id + '#' + (declared?.scope || step.element),
        ...(declared?.selector ? { selector: pageInfo.id + '#' + declared.selector } : {}) };
      if (step.action === 'check' || step.action === 'uncheck') {
        assertOrg(cfg.orgAlias, process.env.UTAM_ORG_ID);
        await recorder?.before(get);
        await toggle(get, step, () => verifyApp(cfg, scenario, page));
        continue;
      }
      if (step.action === 'click' || step.action === 'set') {
        assertOrg(cfg.orgAlias, process.env.UTAM_ORG_ID);
        await verifyApp(cfg, scenario, page);
        // timeoutMs covers both the wait for visibility and the retries of the action.
        const timeout = step.timeoutMs || 10000, started = Date.now();
        const element = await waitForElement(get, timeout);
        const left = timeout - (Date.now() - started);
        await recorder?.before(() => element);
        if (step.action === 'click') saving?.before(index);
        const armed = step.action === 'click' ? dialog : undefined;
        await act(get, element, left, step.action === 'set' ? String(step.value) : undefined, { dialog: armed });
        if (armed) {
          await armed.answer();
          armed.release();
          answered = armed.step;
          dialog = undefined;
        }
        sightings.seen.set(sighting.element, sighting);
        continue;
      }
      let actual, lastError;
      let compared = false, absent = false, present = false;
      const expected = ['visible', 'hidden'].includes(step.action) ? true : step.expected;
      const matches = async () => {
        aligned = await alignShadowRoot(browser);
        const element = await get();
        absent = !element;
        switch (step.action) {
          case 'visible': actual = Boolean(element && await element.isVisible()); break;
          case 'hidden': actual = !(element && await element.isVisible()); break;
          case 'text': actual = element && await element.getText(); break;
          case 'value': actual = element && await element.getValue(); break;
          case 'attribute': actual = element && await element.getAttribute(step.attribute); break;
          default: throw new Error('Ação desconhecida.');
        }
        compared = true;
        present = Boolean(element);
        return accepts(step, actual, expected);
      };
      const timeoutMsg = 'Resultado esperado não apareceu.';
      try {
        await browser.waitUntil(async () => {
          lastError = undefined;
          try { return await matches(); }
          catch (error) { lastError = error; throw error; }
        }, { timeout: step.timeoutMs || 10000, timeoutMsg });
      } catch (error) {
        if (lastError) throw lastError;
        if (!compared || error.message !== timeoutMsg) throw error;
        if (absent && !['visible', 'hidden'].includes(step.action)) throw new Error('Elemento ausente.');
        if (absent && step.action === 'visible')
          throw Object.assign(new Error('Elemento não encontrado na tela.'), { category: 'element-not-found' });
        if (present && step.action === 'visible')
          throw Object.assign(new Error(timeoutMsg + ' Elemento presente, mas invisível. Se for checkbox SLDS, use check/uncheck.'),
            { category: 'application-candidate' });
        throw Object.assign(new Error(timeoutMsg), { category: 'application-candidate' });
      }
      if (step.action === 'visible') visibleCount++;
      if (step.action === 'hidden') { hiddenCount++; sightings.hidden.set(sighting.element, sighting); }
      else if (step.action === 'visible' || (step.action === 'text' && actual)) sightings.seen.set(sighting.element, sighting);
    } catch (error) {
      dialog?.release();
      const safe = safeError(error);
      // Page text must not pick the category. What was thrown only helps when cleaning
      // removed the words that explain it.
      if (!safe.category) {
        safe.category = classify(safe.message).category;
        if (safe.category === 'unknown') safe.category = classify(error?.message || error).category;
      }
      safe.message = label + ': ' + safe.message;
      if (!aligned && /stale element/i.test(safe.message)) safe.message += ' (ajuste de Shadow DOM do ChromeDriver indisponível)';
      await recorder?.end(safe);
      throw safe;
    } finally {
      // Closes the step that passed. After a failure it is already closed.
      await recorder?.end();
      if (answered) await recorder?.point(answered);
    }
  }
  await verifyApp(cfg, scenario, page);
  if (visibleCount || hiddenCount) live.emit('fields-checked', { ...context, visibleCount, hiddenCount });
}
module.exports = { nativeClick, execute, takeObservedApp, takeSightings, takeSaveProof, verifyApp, alignShadowRoot };
