const fs = require('node:fs');
const path = require('node:path');
function normalize(s) { return s.toLowerCase().replace(/[^a-z0-9]/g, ''); }
function inspect(root, component, limit = 30) {
  const ignored = new Set(['.git', 'node_modules', '.sf', '.sfdx', '.utam-state', 'pageObjects', '.venv', 'dist', 'coverage']);
  const groups = { components: [], pageObjects: [], specs: [], harness: [] };
  const terms = component ? [...new Set([normalize(component), normalize(component.replace(/^[a-z0-9]+_/i, ''))])].filter(Boolean) : [];
  let scanned = 0, truncated = false;
  function matches(full, rel, group) {
    if (!terms.length) return true;
    if (terms.some(term => normalize(rel).includes(term))) return true;
    if (group !== 'specs' || fs.statSync(full).size > 256 * 1024) return false;
    const source = normalize(fs.readFileSync(full, 'utf8'));
    return terms.some(term => source.includes(term));
  }
  function visit(dir, depth) {
    if (depth > 12 || scanned >= 100000) { truncated = true; return; }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ignored.has(entry.name) || entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name), rel = path.relative(root, full);
      if (entry.isDirectory()) { visit(full, depth + 1); continue; }
      scanned++;
      const group = entry.name.endsWith('.utam.json') ? 'pageObjects'
        : entry.name.endsWith('.js-meta.xml') ? 'components'
        : /\.spec\.[cm]?js$/.test(entry.name) ? 'specs'
        : ['sfdx-project.json', 'wdio.conf.js', 'utam.config.js'].includes(entry.name) ? 'harness' : null;
      if (group && matches(full, rel, group)) groups[group].push(rel);
    }
  }
  visit(root, 0);
  return { projectRoot: root, component: component || null, truncated, scanned,
    counts: Object.fromEntries(Object.entries(groups).map(([key, list]) => [key, list.length])),
    files: Object.fromEntries(Object.entries(groups).map(([key, list]) => [key, list.sort().slice(0, limit)])) };
}
module.exports = { inspect };
