const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { unexpected, auditCommand } = require('../scripts/audit-high');

test('audit aceita apenas os dois avisos altos documentados', () => {
  const report = { metadata: { vulnerabilities: { high: 1, critical: 0 } }, vulnerabilities: {
    domutils: { via: [{ severity: 'high', url: 'https://github.com/advisories/GHSA-42h4-gpjh-8xhf' }] }
  } };
  assert.deepEqual(unexpected(report), []);
  report.vulnerabilities.other = { via: [{ severity: 'critical', url: 'https://example.invalid/new' }] };
  assert.equal(unexpected(report).length, 1);
  assert.throws(() => unexpected({}), /Resposta inválida/);
});

test('audit executa o npm pelo Node no Windows, sem depender de npm.cmd', () => {
  assert.deepEqual(auditCommand('linux', '/opt/node/bin/node'), ['npm', ['audit', '--json']]);
  const node = path.join('node24', 'node.exe');
  assert.deepEqual(auditCommand('win32', node),
    [node, [path.join('node24', 'node_modules/npm/bin/npm-cli.js'), 'audit', '--json']]);
});
