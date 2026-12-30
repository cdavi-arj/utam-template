const { recordUrl, assertOrg } = require('./salesforce');
const { route } = require('./data');
const { create: createLiveLog } = require('./live-log');
const { checkScenario } = require('./access');
const { safeError } = require('./sanitize');
const { classify } = require('./diagnostics');
const path = require('node:path');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { root } = require('./config');
const { saveProof } = require('./record');

// Jasmine runs one spec at a time in a worker. Keep observed evidence local to that worker.
let observedApp, sightings, proof;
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
  } catch (error) { throw lastError || (element ? new Error('Elemento presente, mas não visível para a ação.') : error); }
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
async function act(get, first, timeout, value) {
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
      const basic = isBasicElement(element);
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
async function execute(cfg, Page, scenario) {
  try { await runScenario(cfg, Page, scenario); }
  catch (error) {
    // Jasmine signals pending by throwing a string.
    if (typeof error === 'string' && error.includes('marked Pending')) throw error;
    throw safeError(error);
  }
}
async function runScenario(cfg, Page, scenario) {
  observedApp = proof = undefined;
  sightings = { seen: new Map(), hidden: new Map() };
  const pageInfo = describePage(Page);
  const live = createLiveLog();
  if (scenario.pending) { pending(scenario.pending); return; }
  if (scenario.kind === 'permission' && !scenario.persona) { pending('Configure a persona em cases.'); return; }
  assertOrg(cfg.orgAlias, process.env.UTAM_ORG_ID);
  checkScenario(cfg, scenario);
  if (!Array.isArray(scenario.steps) || !scenario.steps.length) { pending('Configure os passos em cases.'); return; }
  const target = Object.hasOwn(scenario.routes || {}, scenario.appContext)
    ? scenario.routes[scenario.appContext] : scenario.route;
  if (typeof target !== 'string' || !target) { pending('Configure uma rota para o app context selecionado.'); return; }
  const saving = saveProof(cfg, scenario.steps);
  const screen = createHash('sha256').update(JSON.stringify([scenario.appContext || null, target])).digest('hex').slice(0, 12);
  const context = { app: scenario.appContext, scenario: scenario.scenarioId };
  live.emit('navigation-start', { ...context, screen: scenario.screen || 'tela Salesforce' });
  const url = recordUrl(cfg.orgAlias, route(target, cfg));
  try { await browser.url(url); }
  catch { throw Object.assign(new Error('Falha de navegação no navegador.'), { category: 'infrastructure' }); }
  let page = await utam.load(Page);
  await verifyApp(cfg, scenario, page);
  live.emit('screen-ready', { ...context, screen: scenario.screen || 'tela Salesforce' });
  let visibleCount = 0, hiddenCount = 0;
  for (const [index, step] of scenario.steps.entries()) {
    let aligned = true;
    const label = 'Passo ' + (index + 1) + ' (' + step.action + ')';
    try {
      live.emit('screen-step', { ...context, action: step.action + (step.element ? ' ' + step.element : step.object ? ' ' + step.object + '.' + step.field : '') });
      if (step.action === 'record') {
        if (index !== saving.index) throw new Error('Use uma única consulta ao registro.');
        proof = await saving.confirm();
        continue;
      }
      if (step.action === 'reload') {
        await browser.refresh();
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
      if (step.action === 'click' || step.action === 'set') {
        assertOrg(cfg.orgAlias, process.env.UTAM_ORG_ID);
        await verifyApp(cfg, scenario, page);
        // timeoutMs covers both the wait for visibility and the retries of the action.
        const timeout = step.timeoutMs || 10000, started = Date.now();
        const element = await waitForElement(get, timeout);
        const left = timeout - (Date.now() - started);
        if (saving?.click === index) saving.before();
        await act(get, element, left, step.action === 'set' ? String(step.value) : undefined);
        sightings.seen.set(sighting.element, sighting);
        continue;
      }
      let actual, lastError;
      let compared = false, absent = false;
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
        return actual === expected;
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
        throw Object.assign(new Error(timeoutMsg), { category: 'application-candidate' });
      }
      if (step.action === 'visible') visibleCount++;
      if (step.action === 'hidden') { hiddenCount++; sightings.hidden.set(sighting.element, sighting); }
      else if (step.action === 'visible' || (step.action === 'text' && expected)) sightings.seen.set(sighting.element, sighting);
    } catch (error) {
      const safe = safeError(error);
      // Page text must not pick the category. What was thrown only helps when cleaning
      // removed the words that explain it.
      if (!safe.category) {
        safe.category = classify(safe.message).category;
        if (safe.category === 'unknown') safe.category = classify(error?.message || error).category;
      }
      safe.message = label + ': ' + safe.message;
      if (!aligned && /stale element/i.test(safe.message)) safe.message += ' (ajuste de Shadow DOM do ChromeDriver indisponível)';
      throw safe;
    }
  }
  await verifyApp(cfg, scenario, page);
  if (visibleCount || hiddenCount) live.emit('fields-checked', { ...context, visibleCount, hiddenCount });
}
module.exports = { execute, takeObservedApp, takeSightings, takeSaveProof, verifyApp, alignShadowRoot };
