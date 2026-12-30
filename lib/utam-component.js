const { REIFY_SHADOW_ELEMENT_CONSTANT } = require('@utam/core');
const { alignShadowRoot, nativeClick } = require('./scenario-runner');

// Resolve a generated component inside Flexipage shadow roots before using its UTAM Page Object.
async function loadComponent(driver, Page, tag) {
  if (typeof tag !== 'string' || !/^[a-z][a-z0-9_-]*-[a-z0-9_-]+$/.test(tag))
    throw new Error('Tag de componente Lightning inválida.');
  const host = await driver.executeScript(name => {
    const matches = [], roots = [document];
    while (roots.length) {
      const root = roots.pop();
      matches.push(...root.querySelectorAll(name));
      for (const node of root.querySelectorAll('*')) if (node.shadowRoot) roots.push(node.shadowRoot);
    }
    if (matches.length === 1) return matches[0];
    const visible = matches.filter(node => node.getClientRects().length > 0);
    return visible.length === 1 ? visible[0] : null;
  }, tag, REIFY_SHADOW_ELEMENT_CONSTANT);
  if (!host) throw new Error('Componente Lightning ausente ou ambíguo.');
  const page = new Page(driver, host);
  await page.__beforeLoad__();
  return page;
}

// Return an array explicitly so WebDriver can reify every shadow element.
async function shadowElements(driver, host, selector) {
  if (typeof selector !== 'string' || !selector.trim()) throw new Error('Seletor Shadow DOM inválido.');
  const elements = await driver.executeScript((element, css) =>
    Array.from(element.shadowRoot?.querySelectorAll(css) || []), host, selector, REIFY_SHADOW_ELEMENT_CONSTANT);
  if (!Array.isArray(elements)) throw new Error('Coleção Shadow DOM inválida.');
  return elements;
}

// CSS search over the whole page, through synthetic and native shadow roots.
// document.querySelector does not cross them. Takes the WebdriverIO browser or the UTAM driver.
async function queryShadow(driver, selector) {
  if (typeof selector !== 'string' || !selector.trim()) throw new Error('Seletor Shadow DOM inválido.');
  const search = css => {
    const matches = new Set(), roots = [document];
    while (roots.length) {
      const root = roots.shift();
      for (const match of root.querySelectorAll(css)) matches.add(match);
      for (const node of root.querySelectorAll('*')) if (node.shadowRoot) roots.push(node.shadowRoot);
    }
    return [...matches];
  };
  if (typeof driver.execute !== 'function') return driver.executeScript(search, selector, REIFY_SHADOW_ELEMENT_CONSTANT);
  await alignShadowRoot(driver);
  const references = await driver.execute(search, selector);
  return Promise.all(references.map(reference => driver.$(reference)));
}

module.exports = { loadComponent, shadowElements, queryShadow, alignShadowRoot, nativeClick };
