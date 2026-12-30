const fs = require('node:fs');
const path = require('node:path');
const { manifest, allowed } = require('../lib/upgrade');
const { root } = require('../lib/config');
const files = ['package.json','package-lock.json','utam.config.js','wdio.conf.js','README.md','PROMPT.md','AGENTS.md','.gitignore','utam.project.example.json'];
function visit(dir) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir + '/' + entry.name;
    if (rel === 'docs/demandas' || rel.startsWith('docs/demandas/')) continue;
    if (entry.isDirectory()) visit(rel); else if (entry.isFile() && allowed(rel)) files.push(rel);
  }
}
['bin','lib','templates','docs','examples','scripts','fixtures','test','.agents','.codex','.github'].forEach(visit);
const version = require('../package.json').version;
const file = path.join(root, 'kit-manifest.json');
const output = JSON.stringify(manifest(root, files, version), null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (!fs.existsSync(file)) throw new Error('kit-manifest.json ausente.');
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!stored.files || Object.values(stored.files).some(hash => !/^[a-f0-9]{64}$/.test(hash)))
    throw new Error('Manifesto do kit inválido.');
  const expected = manifest(root, Object.keys(stored.files || {}), version);
  const actual = { version: stored.version, files: Object.fromEntries(Object.entries(stored.files || {}).sort(([a], [b]) => a.localeCompare(b, 'en'))) };
  const sortedExpected = { version: expected.version, files: Object.fromEntries(Object.entries(expected.files).sort(([a], [b]) => a.localeCompare(b, 'en'))) };
  if (!Object.keys(actual.files).length || JSON.stringify(actual) !== JSON.stringify(sortedExpected) ||
      (process.argv.includes('--strict') && fs.readFileSync(file, 'utf8') !== output))
    throw new Error('kit-manifest.json está desatualizado. Revise os arquivos do kit.');
} else fs.writeFileSync(file, output);
