const test = require('node:test');
const assert = require('node:assert/strict');
const { REIFY_SHADOW_ELEMENT_CONSTANT } = require('@utam/core');
const { loadComponent, shadowElements } = require('../lib/utam-component');

test('componente gerado usa o host retornado pelo adaptador UTAM', async () => {
  const host = {};
  const driver = { executeScript: async (script, tag, marker) => {
    assert.equal(typeof script, 'function');
    assert.equal(tag, 'c-example');
    assert.equal(marker, REIFY_SHADOW_ELEMENT_CONSTANT);
    return host;
  } };
  class Page {
    constructor(actualDriver, actualHost) { assert.equal(actualDriver, driver); assert.equal(actualHost, host); }
    async __beforeLoad__() { this.ready = true; }
  }
  assert.equal((await loadComponent(driver, Page, 'c-example')).ready, true);
  await assert.rejects(loadComponent(driver, Page, '*'), /Tag/);
  await assert.rejects(loadComponent({ executeScript: async () => null }, Page, 'c-example'), /ausente ou ambíguo/);
});

test('coleções Shadow DOM são retornadas como arrays reificáveis', async () => {
  const host = {}, elements = [{}, {}];
  const driver = { executeScript: async (script, actualHost, selector, marker) => {
    assert.equal(actualHost, host);
    assert.equal(selector, 'c-example');
    assert.equal(marker, REIFY_SHADOW_ELEMENT_CONSTANT);
    return elements;
  } };
  assert.deepEqual(await shadowElements(driver, host, 'c-example'), elements);
  await assert.rejects(shadowElements(driver, host, ''), /Seletor/);
  await assert.rejects(shadowElements({ executeScript: async () => ({}) }, host, 'c-example'), /Coleção/);
});
