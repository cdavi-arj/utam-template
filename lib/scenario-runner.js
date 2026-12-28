const { recordUrl, sf } = require('./salesforce');
const { route } = require('./data');
async function execute(cfg, Page, scenario) {
  if (scenario.kind === 'permission' && !scenario.persona) { pending('Configure a persona em cases.'); return; }
  if (scenario.persona) {
    const expected = cfg.personas?.[scenario.persona];
    if (!expected) throw new Error('Configure o usuário esperado para a persona ' + scenario.persona);
    const current = sf(cfg.orgAlias, ['org', 'display']).username;
    if (current !== expected) throw new Error('A sessão Salesforce não corresponde à persona solicitada.');
  }
  if (!Array.isArray(scenario.steps) || !scenario.steps.length) { pending('Configure os passos em cases.'); return; }
  await browser.url(recordUrl(cfg.orgAlias, route(scenario.route)));
  let page = await utam.load(Page);
  for (const [index, step] of scenario.steps.entries()) {
    const label = 'Passo ' + (index + 1) + ' (' + step.action + ')';
    try {
      if (step.action === 'reload') { await browser.refresh(); page = await utam.load(Page); continue; }
      if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(step.element || '') || typeof page[step.element] !== 'function')
        throw new Error('Método UTAM inválido.');
      const get = () => page[step.element]();
      if (step.action === 'click' || step.action === 'set') {
        const element = await get();
        if (!element) throw new Error('Elemento ausente.');
        if (step.action === 'click') await element.click();
        else await (element.clearAndType ? element.clearAndType(String(step.value)) : element.setText(String(step.value)));
        continue;
      }
      let actual;
      const expected = ['visible', 'hidden'].includes(step.action) ? true : step.expected;
      const matches = async () => {
        const element = await get();
        switch (step.action) {
          case 'visible': actual = Boolean(element && await element.isVisible()); break;
          case 'hidden': actual = !(element && await element.isVisible()); break;
          case 'text': actual = element && await element.getText(); break;
          case 'value': actual = element && await element.getValue(); break;
          case 'attribute': actual = element && await element.getAttribute(step.attribute); break;
          default: throw new Error('Ação desconhecida.');
        }
        return actual === expected;
      };
      await browser.waitUntil(matches, { timeout: step.timeoutMs || 10000, timeoutMsg: 'Resultado esperado não apareceu.' })
        .catch(() => { throw new Error('Esperado ' + JSON.stringify(expected) + ', observado ' + JSON.stringify(actual)); });
    } catch (error) { throw new Error(label + ': ' + error.message); }
  }
}
module.exports = { execute };
