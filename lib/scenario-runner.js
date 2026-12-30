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
        const element = await waitForElement(get, step.timeoutMs);
        if (saving?.click === index) saving.before();
        await alignShadowRoot(browser);
        if (step.action === 'click') await element.click();
        else await (element.clearAndType ? element.clearAndType(String(step.value)) : element.setText(String(step.value)));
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
      safe.category ||= classify(safe.message).category;
      safe.message = label + ': ' + safe.message;
      if (!aligned && /stale element/i.test(safe.message)) safe.message += ' (ajuste de Shadow DOM do ChromeDriver indisponível)';
      throw safe;
    }
  }
  await verifyApp(cfg, scenario, page);
  if (visibleCount || hiddenCount) live.emit('fields-checked', { ...context, visibleCount, hiddenCount });
}
module.exports = { execute, takeObservedApp, takeSightings, takeSaveProof, verifyApp, alignShadowRoot };
