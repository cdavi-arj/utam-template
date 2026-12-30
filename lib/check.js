const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { catalog } = require('./selection');
const { checkCase } = require('./access');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// Compiled files the scenario needs: the ones its spec loads and the ones it declares.
function pageObjects(cfg, item, spec) {
  const files = new Set();
  if (fs.existsSync(spec)) for (const [, name] of fs.readFileSync(spec, 'utf8').matchAll(/['"`](\.[^'"`\n]*pageObjects\/[^'"`\n]+)['"`]/g))
    files.add(path.resolve(path.dirname(spec), name.replace(/\.js$/, '') + '.js'));
  for (const dependency of item.dependencies || []) {
    const rel = path.relative(cfg.baseDir, path.resolve(cfg.projectRoot, dependency)).replaceAll(path.sep, '/');
    if (/[*?[\]{}()!]/.test(rel)) continue;
    const source = rel.match(/^src\/(.+)\.utam\.json$/)?.[1];
    if (source) files.add(path.join(cfg.baseDir, 'pageObjects', source + '.js'));
    else if (/^pageObjects\/.+\.js$/.test(rel)) files.add(path.join(cfg.baseDir, rel));
  }
  return [...files];
}

function checkEntry(cfg, item, repeated) {
  const problems = [];
  const attempt = (type, action) => { try { action(); } catch (error) { problems.push({ type, message: error.message }); } };
  const add = (type, message) => problems.push({ type, message });
  let pending = null;
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(item.id || '')) add('catalog', 'ID inválido no catálogo.');
  else {
    if (repeated) add('catalog', 'ID repetido no catálogo.');
    const file = path.join(cfg.baseDir, 'cases', item.id + '.json');
    if (fs.existsSync(file)) attempt('case', () => {
      const data = read(file);
      pending = data.pending ?? (data.steps?.length ? null : 'Caso sem passos.');
      // Without a configuration only the shape of the routes can be checked.
      checkCase(item, data, cfg.configFile ? cfg.routeParams || {} : undefined);
    });
    else if (typeof item.writes !== 'boolean')
      add('case', 'Case ausente. Em spec personalizado, classifique writes no catálogo.');
  }
  const spec = typeof item.spec === 'string' ? path.resolve(cfg.baseDir, item.spec) : null;
  if (!spec || !fs.existsSync(spec)) add('spec', 'Spec não encontrado: ' + item.spec);
  else for (const page of pageObjects(cfg, item, spec)) if (!fs.existsSync(page))
    add('pageObject', 'Page Object não compilado: ' + path.relative(cfg.baseDir, page).replaceAll(path.sep, '/'));
  return { id: item.id, valid: !problems.length, pending, problems };
}

// Offline: reads local files only and never calls the org.
function check(cfg) {
  const name = cfg.scenarioCatalog || 'scenarios.json';
  if (!fs.existsSync(path.resolve(cfg.baseDir, name))) throw new Error('Catálogo não encontrado: ' + name);
  const items = catalog(cfg);
  if (!Array.isArray(items)) throw new Error('O catálogo deve ser uma lista: ' + name);
  const scenarios = items.map(item => checkEntry(cfg, item || {}, items.filter(other => other?.id === item?.id).length > 1));
  return { valid: scenarios.every(item => item.valid), total: scenarios.length,
    invalid: scenarios.filter(item => !item.valid).map(item => item.id), scenarios };
}

// Runs the check with the code installed in another copy of the kit.
function checkCopy(dir) {
  const env = { ...process.env, UTAM_DISABLE_METRICS: '1' };
  delete env.UTAM_PROJECT_CONFIG;
  const result = spawnSync(process.execPath, [path.join(dir, 'bin/utam-kit.js'), 'check'],
    { cwd: dir, env, encoding: 'utf8', maxBuffer: 20e6 });
  try {
    const output = JSON.parse(result.stdout);
    if (Array.isArray(output.scenarios)) return output;
  } catch { /* Older copies have no check command. */ }
  return { valid: false, error: (result.stderr || '').trim() || 'A cópia não oferece o comando check.' };
}
module.exports = { check, checkCopy };
