const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { root } = require('./config');
const { plan } = require('./intake');
const { executable } = require('./scenario-contract');
const json = value => JSON.stringify(value, null, 2) + '\n';
function build(input, answers = {}, options = {}) {
  const result = plan(input, answers, 10);
  if (!result.ready || !['generate', 'execute'].includes(result.mode))
    throw new Error('Plano incompleto. Resolva perguntas e tarefas antes de gerar.');
  return writeScenarios(result.scenarios, options);
}
function writeScenarios(scenarios, { dryRun = false, destination = root, cfg = {}, direct = false } = {}) {
  destination = path.resolve(destination);
  const files = new Map();
  const catalogFile = path.resolve(destination, cfg.scenarioCatalog || 'scenarios.json');
  const catalogPath = path.relative(destination, catalogFile);
  if (catalogPath.startsWith('..') || path.isAbsolute(catalogPath) || !catalogPath.endsWith('.json'))
    throw new Error('Catálogo de geração deve estar dentro do kit.');
  const relative = file => path.relative(cfg.projectRoot || destination, path.resolve(destination, file)).replaceAll(path.sep, '/');
  const catalog = fs.existsSync(catalogFile) ? JSON.parse(fs.readFileSync(catalogFile, 'utf8')) : [];
  const template = fs.readFileSync(path.join(root, 'templates/scenario.spec.js'), 'utf8');
  for (const scenario of scenarios) {
    const { id, kind, effective: e } = scenario;
    if (!/^[a-z][A-Za-z0-9]*$/.test(id)) throw new Error('ID de geração inválido: ' + id);
    const suite = e.suite;
    if (!['smoke','regression'].includes(suite)) throw new Error('Suíte inválida: ' + id);
    const { steps, persona, writes, pending, expected } = executable(scenario, direct);
    if (direct && catalog.some(item => item.id === id)) throw new Error('Cenário já existe: ' + id);
    const spec = 'specs/' + id + (suite === 'smoke' ? '.smoke' : '') + '.spec.js';
    const casePath = 'cases/' + id + '.json';
    if (cfg.suites && !cfg.suites[suite]?.some(pattern => path.matchesGlob(spec, pattern)))
      throw new Error('Spec fora dos caminhos configurados para a suíte: ' + spec);
    if (!Array.isArray(e.dependencies || []) || e.dependencies?.some(dep => typeof dep !== 'string' || !dep))
      throw new Error('Dependências inválidas: ' + id);
    const dependencies = new Set([...(e.dependencies || []), relative(casePath)]);
    let page;
    if (e.pageObject) {
      const target = path.resolve(destination, e.pageObject);
      if (!target.startsWith(path.resolve(destination) + path.sep) ||
        ![target, target + '.js'].some(fs.existsSync)) throw new Error('Page Object não encontrado no kit: ' + id);
      const source = path.relative(destination, target).replaceAll(path.sep, '/').replace(/\.js$/, '');
      dependencies.add(relative(source + '.js'));
      if (source.startsWith('pageObjects/')) dependencies.add(relative('src/' + source.slice(12) + '.utam.json'));
      page = path.relative(path.join(destination, 'specs'), target).replaceAll(path.sep, '/');
      if (!page.startsWith('.')) page = './' + page;
    } else {
      if (!e.selectors?.root || !e.selectors?.content) throw new Error('Seletores ausentes: ' + id);
      files.set('src/' + id + '.utam.json', json({ description: { text: [id] }, root: true,
        selector: { css: e.selectors.root }, elements: [{ name: 'content', selector: { css: e.selectors.content },
          nullable: true, type: ['actionable','clickable','editable'], public: true }, ...(e.elements || [])] }));
      dependencies.add(relative('src/' + id + '.utam.json'));
      page = '../pageObjects/' + id;
    }
    const values = { __NAME__: id, __PAGE__: page, __CASE__: '../' + casePath, __TITLE__: '[' + id + '] ' + kind };
    const specText = template.replace(/__NAME__|__PAGE__|__CASE__|__TITLE__/g, key => JSON.stringify(values[key]));
    files.set(spec, specText);
    files.set(casePath, json({ route: e.route, ...(e.routes ? { routes: e.routes } : {}),
      ...(e.appContexts?.length ? { appContexts: e.appContexts } : {}), kind,
      ...(persona ? { persona } : {}), writes, ...(pending ? { pending } : {}), steps }));
    const entry = { id, component: e.component, kind, source: scenario.expectedReference || scenario.source,
      expected, spec, suite, writes, dependencies: [...dependencies],
      ...(kind === 'transition' && e.from != null ? { from: e.from } : {}),
      ...(e.resultStep ? { resultStep: e.resultStep } : {}),
      ...(e.visibilityCondition ? { visibilityCondition: e.visibilityCondition } : {}),
      ...(persona ? { persona } : {}), ...(scenario.priority ? { priority: scenario.priority } : {}),
      ...(e.appContexts?.length ? { appContexts: e.appContexts } : {}) };
    const old = catalog.find(item => item.id === id);
    if (old && JSON.stringify(old) !== JSON.stringify(entry)) throw new Error('Catálogo já contém ID diferente: ' + id);
    if (!old) catalog.push(entry);
  }
  if (files.has(catalogPath)) throw new Error('O caminho do catálogo coincide com um artefato.');
  files.set(catalogPath, json(catalog));
  const changes = [];
  for (const [rel, content] of files) {
    const file = path.join(destination, rel);
    let parent = file;
    while (parent !== path.resolve(destination)) {
      if (fs.lstatSync(parent, { throwIfNoEntry: false })?.isSymbolicLink())
        throw new Error('Link simbólico no caminho de geração: ' + rel);
      parent = path.dirname(parent);
    }
    if (fs.existsSync(file)) {
      const current = fs.readFileSync(file, 'utf8');
      if (current === content) continue;
      if (rel !== catalogPath) throw new Error('Arquivo existente diferente: ' + rel);
    }
    changes.push(rel);
  }
  if (!dryRun && changes.length) {
    const stage = path.join(destination, '.utam-state', 'staging', crypto.randomBytes(12).toString('hex'));
    const operations = [];
    try {
      for (const rel of changes) {
        const staged = path.join(stage, 'new', rel);
        fs.mkdirSync(path.dirname(staged), { recursive: true });
        fs.writeFileSync(staged, files.get(rel), { flag: 'wx' });
      }
      for (const rel of changes) {
        const file = path.join(destination, rel), staged = path.join(stage, 'new', rel);
        const backup = path.join(stage, 'old', rel);
        const hadExisting = fs.existsSync(file);
        const operation = { file, backup, hadExisting, installed: false };
        operations.push(operation);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        if (hadExisting) { fs.mkdirSync(path.dirname(backup), { recursive: true }); fs.renameSync(file, backup); }
        fs.renameSync(staged, file);
        operation.installed = true;
      }
    } catch (error) {
      for (const operation of operations.reverse()) {
        if (operation.installed) fs.rmSync(operation.file, { force: true });
        if (operation.hadExisting && fs.existsSync(operation.backup)) {
          fs.mkdirSync(path.dirname(operation.file), { recursive: true });
          fs.renameSync(operation.backup, operation.file);
        }
      }
      throw new Error('Geração revertida após falha: ' + error.message);
    } finally { fs.rmSync(stage, { recursive: true, force: true }); }
  }
  return { dryRun, changes };
}
module.exports = { build, writeScenarios };
