const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { root } = require('./config');
const { plan } = require('./intake');
const { expand } = require('./patterns');
const json = value => JSON.stringify(value, null, 2) + '\n';
function build(input, answers = {}, { dryRun = false, destination = root } = {}) {
  const result = plan(input, answers, 10);
  if (!result.ready || !['generate', 'execute'].includes(result.mode))
    throw new Error('Plano incompleto. Resolva perguntas e tarefas antes de gerar.');
  const files = new Map(), catalogFile = path.join(destination, 'scenarios.json');
  const catalog = fs.existsSync(catalogFile) ? JSON.parse(fs.readFileSync(catalogFile, 'utf8')) : [];
  const template = fs.readFileSync(path.join(root, 'templates/scenario.spec.js'), 'utf8');
  for (const scenario of result.scenarios) {
    const { id, kind, effective: e } = scenario;
    if (!/^[a-z][A-Za-z0-9]*$/.test(id)) throw new Error('ID de geração inválido: ' + id);
    const suite = e.suite;
    if (!['smoke','regression'].includes(suite)) throw new Error('Suíte inválida: ' + id);
    let steps = e.steps, persona = e.persona;
    if (e.pattern) {
      const pattern = expand(e.pattern, e.bindings || {});
      if (pattern.kind !== kind) throw new Error('Tipo do modelo diverge: ' + id);
      steps ||= pattern.steps; persona ||= pattern.persona;
    }
    if (!steps && kind === 'text') steps = [{ action: 'text', element: e.contentMethod, expected: e.expected }];
    if (!steps && kind === 'visibility' && e.initialState && ['visible','hidden'].includes(e.expected))
      steps = [{ action: e.expected, element: e.contentMethod }];
    if (!Array.isArray(steps) || !steps.length || steps.some(s => !s ||
      !['visible','hidden','text','value','attribute','click','set','reload'].includes(s.action)))
      throw new Error('Informe passos explícitos ou um modelo válido para ' + id);
    if (kind === 'permission' && !persona) throw new Error('Persona ausente: ' + id);
    if (kind === 'transition' && !steps.some(s => s.action === 'click')) throw new Error('Transição sem ação: ' + id);
    if (kind === 'persistence' && !steps.some(s => s.action === 'reload')) throw new Error('Persistência sem recarga: ' + id);
    if (!steps.some(s => ['visible','hidden','text','value','attribute'].includes(s.action)))
      throw new Error('Cenário sem verificação: ' + id);
    const spec = 'specs/' + id + (suite === 'smoke' ? '.smoke' : '') + '.spec.js';
    const casePath = 'cases/' + id + '.json';
    let page;
    if (e.pageObject) {
      const target = path.resolve(destination, e.pageObject);
      if (!target.startsWith(path.resolve(destination) + path.sep) ||
        ![target, target + '.js'].some(fs.existsSync)) throw new Error('Page Object não encontrado no kit: ' + id);
      page = path.relative(path.join(destination, 'specs'), target).replaceAll(path.sep, '/');
      if (!page.startsWith('.')) page = './' + page;
    } else {
      if (!e.selectors?.root || !e.selectors?.content) throw new Error('Seletores ausentes: ' + id);
      files.set('src/' + id + '.utam.json', json({ description: { text: [id] }, root: true,
        selector: { css: e.selectors.root }, elements: [{ name: 'content', selector: { css: e.selectors.content },
          nullable: true, type: ['actionable','clickable','editable'], public: true }, ...(e.elements || [])] }));
      page = '../pageObjects/' + id;
    }
    const values = { __NAME__: id, __PAGE__: page, __CASE__: '../' + casePath, __TITLE__: '[' + id + '] ' + kind };
    const specText = template.replace(/__NAME__|__PAGE__|__CASE__|__TITLE__/g, key => JSON.stringify(values[key]));
    files.set(spec, specText);
    files.set(casePath, json({ route: e.route, kind, ...(persona ? { persona } : {}), steps }));
    const entry = { id, component: e.component, kind, source: scenario.expectedReference || scenario.source,
      expected: e.expected, spec, suite, dependencies: e.dependencies };
    const old = catalog.find(item => item.id === id);
    if (old && JSON.stringify(old) !== JSON.stringify(entry)) throw new Error('Catálogo já contém ID diferente: ' + id);
    if (!old) catalog.push(entry);
  }
  files.set('scenarios.json', json(catalog));
  const changes = [];
  for (const [rel, content] of files) {
    const file = path.join(destination, rel);
    if (fs.existsSync(file)) {
      const current = fs.readFileSync(file, 'utf8');
      if (current === content) continue;
      if (rel !== 'scenarios.json') throw new Error('Arquivo existente diferente: ' + rel);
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
module.exports = { build };
