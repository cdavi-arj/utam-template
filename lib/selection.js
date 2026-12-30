const fs = require('node:fs');
const path = require('node:path');
function catalog(cfg) {
  const file = path.resolve(cfg.baseDir, cfg.scenarioCatalog || 'scenarios.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
}
// Without --suite, a chosen scenario or spec says which suite holds it. Smoke keeps priority,
// then regression. When none holds it, smoke stays and select explains what is available.
function inferSuite(cfg, { scenario, spec } = {}) {
  if (!scenario && !spec) return 'smoke';
  const wanted = spec ? [spec] : catalog(cfg).filter(item => item.id === scenario).map(item => item.spec);
  const targets = new Set(wanted.filter(Boolean).map(file => path.resolve(cfg.baseDir, file)));
  const names = [...new Set(['smoke', 'regression', ...Object.keys(cfg.suites || {})])];
  return names.find(name => Array.isArray(cfg.suites?.[name]) && cfg.suites[name].some(pattern =>
    fs.globSync(pattern, { cwd: cfg.baseDir }).some(file => targets.has(path.resolve(cfg.baseDir, file))))) || 'smoke';
}
function select(cfg, options) {
  const { suite, spec, component, scenario, ids } = options;
  const suites = ids && !suite ? Object.values(cfg.suites) : [cfg.suites[suite]];
  const available = ' Suítes disponíveis: ' + Object.keys(cfg.suites).join(', ') + '.';
  if (suites.some(patterns => !Array.isArray(patterns))) throw new Error('Suíte desconhecida: ' + suite + '.' + available);
  const files = new Set(suites.flat(1).flatMap(pattern =>
    fs.globSync(pattern, { cwd: cfg.baseDir }).map(file => path.resolve(cfg.baseDir, file))));
  const all = catalog(cfg);
  if (new Set(all.map(row => row.id)).size !== all.length)
    throw new Error('IDs repetidos no catálogo. Use appContexts para vários apps.');
  if (scenario && !/^[A-Za-z][A-Za-z0-9_-]*$/.test(scenario)) throw new Error('ID de cenário inválido.');
  if (scenario && !all.some(item => item.id === scenario)) throw new Error('Cenário desconhecido.');
  if (spec) for (const file of files) {
    if (file !== path.resolve(cfg.baseDir, spec)) files.delete(file);
  }
  const expected = all.filter(item => files.has(path.resolve(cfg.baseDir, item.spec))
    && (!component || item.component === component) && (!scenario || item.id === scenario) && (!ids || ids.includes(item.id)));
  const selected = expected.map(item => item.id);
  const excluded = (ids || []).filter(id => !selected.includes(id));
  if (excluded.length && !suite && !component && !spec && !scenario)
    throw new Error('Impactados sem spec nas suítes configuradas: ' + excluded.join(', '));
  const filtered = component || scenario || ids;
  const resolved = filtered ? new Set(expected.map(item => path.resolve(cfg.baseDir, item.spec))) : files;
  if (!resolved.size) throw new Error('Nenhum spec encontrado para a seleção.' +
    (suite ? ' Suíte usada: ' + suite + '.' + available : '') +
    (excluded.length ? ' Excluídos: ' + excluded.join(', ') : ''));
  return { files: [...resolved], expected, scenario, component, suite, selected, excluded };
}
module.exports = { catalog, select, inferSuite };
