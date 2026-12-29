const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { root: kitRoot } = require('./config');
const { inspect } = require('./inspect');
function fingerprint(root) {
  const hash = crypto.createHash('sha256');
  const ignored = new Set(['.git','node_modules','.sf','.sfdx','.utam-state','pageObjects','.venv','dist','coverage']);
  function visit(dir, depth) {
    if (depth > 12) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
      if (ignored.has(entry.name) || entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      hash.update(path.relative(root, full));
      if (entry.isDirectory()) visit(full, depth + 1);
      else { const stat = fs.statSync(full, { bigint: true }); hash.update(String(stat.size) + ':' + stat.mtimeNs); }
    }
  }
  visit(root, 0); return hash.digest('hex');
}
function cachedInspect(root, component, limit, bypass = false) {
  if (bypass) return { ...inspect(root, component, limit), cacheHit: false };
  const key = crypto.createHash('sha256').update(JSON.stringify([root, component, limit, fingerprint(root), 1])).digest('hex');
  const dir = path.join(kitRoot, '.utam-state', 'cache'), file = path.join(dir, key + '.json');
  try { const data = JSON.parse(fs.readFileSync(file, 'utf8')); return { ...data, cacheHit: true }; } catch {}
  const data = inspect(root, component, limit);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(data), { mode: 0o600 });
  return { ...data, cacheHit: false };
}
module.exports = { cachedInspect, fingerprint };
