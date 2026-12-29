const fs = require('node:fs');
const path = require('node:path');
function catalog(cfg) {
  const file = path.resolve(cfg.baseDir, cfg.scenarioCatalog || 'scenarios.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
}
function select(cfg, options) {
  const { suite, spec, component, scenario, ids } = options;
  if (!Array.isArray(cfg.suites[suite])) throw new Error('Suíte desconhecida.');
  let files = [...new Set(cfg.suites[suite].flatMap(pattern =>
    fs.globSync(pattern, { cwd: cfg.baseDir }).map(file => path.resolve(cfg.baseDir, file))))];
  const all = catalog(cfg);
  if (spec) files = files.filter(file => file === path.resolve(cfg.baseDir, spec));
  if (component) {
    const matching = new Set(all.filter(item => item.component === component).map(item => path.resolve(cfg.baseDir, item.spec)));
    files = files.filter(file => matching.has(file));
  }
  if (ids) {
    const wanted = new Set(ids);
    const matching = new Set(all.filter(item => wanted.has(item.id)).map(item => path.resolve(cfg.baseDir, item.spec)));
    files = files.filter(file => matching.has(file));
  }
  if (scenario) {
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(scenario)) throw new Error('ID de cenário inválido.');
    const match = all.find(item => item.id === scenario);
    if (!match) throw new Error('Cenário desconhecido.');
    files = files.filter(file => file === path.resolve(cfg.baseDir, match.spec));
  }
  if (!files.length) throw new Error('Nenhum spec encontrado para a seleção.');
  const expected = all.filter(item => files.includes(path.resolve(cfg.baseDir, item.spec))
    && (!component || item.component === component) && (!scenario || item.id === scenario) && (!ids || ids.includes(item.id)));
  return { files, expected, scenario, component, suite };
}
module.exports = { catalog, select };
