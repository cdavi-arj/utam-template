const fs = require('node:fs');
const path = require('node:path');
const { root } = require('./config');
const catalog = () => JSON.parse(fs.readFileSync(path.join(root, 'templates/catalog/scenarios.json'), 'utf8'));
function expand(name, bindings = {}) {
  const pattern = catalog()[name];
  if (!pattern) throw new Error('Modelo desconhecido: ' + name);
  function fill(value) {
    if (Array.isArray(value)) return value.map(fill);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [k,fill(v)]));
    if (typeof value !== 'string') return value;
    const exact = value.match(/^\{\{([A-Za-z][A-Za-z0-9]*)\}\}$/);
    if (exact) {
      if (!Object.hasOwn(bindings, exact[1])) throw new Error('Binding ausente: ' + exact[1]);
      return bindings[exact[1]];
    }
    return value.replace(/\{\{([A-Za-z][A-Za-z0-9]*)\}\}/g, (_, key) => {
      if (!Object.hasOwn(bindings, key)) throw new Error('Binding ausente: ' + key);
      return String(bindings[key]);
    });
  }
  return { kind: name, ...fill(pattern.plan) };
}
module.exports = { catalog, expand };
