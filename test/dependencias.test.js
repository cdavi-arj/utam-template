const test = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');

// package.json overrides replace transitive libraries past the range their users declare.
// The other tests do not reach these code paths.
const from = name => createRequire(require.resolve(name));

test('cheerio do webdriverio seleciona com as versões substituídas', async () => {
  const { load } = await import(pathToFileURL(from('webdriverio').resolve('cheerio')).href);
  const $ = load('<main><ul><li class="a">x</li><li data-k="v">yy</li></ul><p>t</p></main>');
  assert.equal($('li:contains("yy")').attr('data-k'), 'v');
  assert.equal($('ul > li:nth-child(2)').text(), 'yy');
  assert.equal($('main:has(p) li:not(.a)').length, 1);
});

test('comparação de Page Objects do utam funciona com o jsondiffpatch substituído', () => {
  assert.deepEqual(from('utam')('jsondiffpatch').diff({ a: 1 }, { a: 2 }), { a: [1, 2] });
});
