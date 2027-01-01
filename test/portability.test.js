const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('arquivos distribuídos não contêm identificadores pessoais ou internos', () => {
  const root = path.resolve(__dirname, '..');
  const files = Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'kit-manifest.json'))).files);
  const forbidden = /cdavi|carlosdavi|\/Users\/|pocseguros|worklab|maestri/i;
  const found = files.filter(file => file !== 'test/portability.test.js' &&
    forbidden.test(fs.readFileSync(path.join(root, file), 'utf8')));
  assert.deepEqual(found, []);
});
