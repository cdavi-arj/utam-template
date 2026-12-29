const fs = require('node:fs');
const path = require('node:path');
const { manifest, allowed } = require('../lib/upgrade');
const { root } = require('../lib/config');
const files = ['package.json','package-lock.json','utam.config.js','wdio.conf.js','README.md','PROMPT.md','AGENTS.md','.gitignore','utam.project.example.json','scenarios.json'];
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
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== output) throw new Error('kit-manifest.json está desatualizado. Rode npm run release:manifest.');
} else fs.writeFileSync(file, output);
