const { spawnSync } = require('node:child_process');
const { npmCommand } = require('../lib/npm-command');

const accepted = new Set([
  'https://github.com/advisories/GHSA-42h4-gpjh-8xhf',
  'https://github.com/advisories/GHSA-67qx-9g9r-35qr'
]);

function unexpected(report) {
  if (!report.metadata?.vulnerabilities || !report.vulnerabilities) throw new Error('Resposta inválida do npm audit.');
  return Object.values(report.vulnerabilities).flatMap(item => item.via)
    .filter(via => typeof via === 'object' && ['high', 'critical'].includes(via.severity) && !accepted.has(via.url));
}

function auditCommand(...host) {
  const [npm, prefix] = npmCommand(...host);
  return [npm, [...prefix, 'audit', '--json']];
}

if (require.main === module) {
  const result = spawnSync(...auditCommand(), { encoding: 'utf8', maxBuffer: 20e6 });
  if (result.error || ![0, 1].includes(result.status)) throw new Error(result.error?.message || result.stderr || 'npm audit falhou.');
  const report = JSON.parse(result.stdout);
  const newIssues = unexpected(report);
  console.log(`npm audit: ${report.metadata.vulnerabilities.high} altas, ${report.metadata.vulnerabilities.critical} críticas; ${newIssues.length} fora das exceções documentadas em SECURITY.md.`);
  if (newIssues.length) {
    for (const issue of newIssues) console.error(issue.url || issue.name);
    process.exitCode = 1;
  }
}

module.exports = { unexpected, auditCommand };
