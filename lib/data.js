const fs = require('node:fs');
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/.test(value);
// {{config.name}} comes from routeParams and is known before the run. {{name}} is a record
// that only exists after the factory runs.
const CONFIG = /\{\{config\.([a-zA-Z][a-zA-Z0-9]*)\}\}/g;
const RECORD = /\{\{([a-zA-Z][a-zA-Z0-9]*)\}\}/g;
const needsRecord = pattern => new RegExp(RECORD.source).test(String(pattern ?? ''));
// {{run}} and {{fixture.key[.Field]}} are only for step values. Any other text stays as written.
const VALUE = /\{\{(?:run|fixture\.([a-zA-Z][a-zA-Z0-9_]*)(?:\.([a-zA-Z][a-zA-Z0-9_]*))?)\}\}/g;
const VALUE_KEYS = ['expected', 'contains', 'match', 'equals', 'value'];
const needsValue = step => VALUE_KEYS.some(key => typeof step?.[key] === 'string' && step[key].search(VALUE) >= 0);
const badValue = step => VALUE_KEYS.find(key => typeof step?.[key] === 'string' && /\{\{\s*(?:run|fixture)\b/.test(step[key].replace(VALUE, '')));
// Inside match the value is literal text, not part of the expression.
function fillStep(step, lookup) {
  const filled = { ...step };
  for (const key of VALUE_KEYS) if (typeof step[key] === 'string') filled[key] = step[key].replace(VALUE, (_, name, field) => {
    const value = lookup(name, field);
    return key === 'match' ? value.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&') : value;
  });
  return filled;
}
function data() {
  if (!process.env.UTAM_FIXTURE_FILE) throw new Error('Esta execução não possui massa gerenciada.');
  return JSON.parse(fs.readFileSync(process.env.UTAM_FIXTURE_FILE, 'utf8'));
}
function configured(pattern, params) {
  return pattern.replace(CONFIG, (_, key) => {
    const value = Object.hasOwn(params || {}, key) ? params[key] : undefined;
    if (!validId(value)) throw new Error('Configure routeParams.' + key + ' com um ID Salesforce válido.');
    return value;
  });
}
function checkRoute(pattern, id, params) {
  const fail = () => { throw new Error('Rota Lightning inválida: ' + id); };
  if (typeof pattern !== 'string') fail();
  // Without params only the shape is checked, as in the generators.
  const resolved = params ? configured(pattern, params) : pattern.replace(CONFIG, 'id');
  if (!/^\/lightning\/[a-zA-Z0-9/_?=&.-]+$/.test(resolved.replace(RECORD, 'id'))) fail();
  const app = resolved.match(/^\/lightning\/app\/([^/?]+)/)?.[1];
  if (validId(app) && !app.startsWith('06m')) throw new Error('ID de app inválido na rota de ' + id);
}
function route(pattern, cfg = {}) {
  return configured(pattern, cfg.routeParams).replace(RECORD, (_, key) => {
    const value = data()[key];
    if (typeof value !== 'string' || !/^[a-zA-Z0-9]{15,18}$/.test(value))
      throw new Error('ID de fixture inválido: ' + key);
    return value;
  });
}
module.exports = { data, route, checkRoute, needsRecord, needsValue, badValue, fillStep };
