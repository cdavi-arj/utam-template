const fs = require('node:fs');
const path = require('node:path');
function catalog(cfg) {
  const file = path.resolve(cfg.baseDir, cfg.scenarioCatalog || 'scenarios.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
}
function select(cfg, options) {
  const { suite, spec, component, scenario, ids } = options;
  const suites = ids && !suite ? Object.values(cfg.suites) : [cfg.suites[suite]];
  if (suites.some(patterns => !Array.isArray(patterns))) throw new Error('Suíte desconhecida.');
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
    (excluded.length ? ' Excluídos: ' + excluded.join(', ') : ''));
  return { files: [...resolved], expected, scenario, component, suite, selected, excluded };
}
module.exports = { catalog, select };
