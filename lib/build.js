const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { root } = require('./config');
const { plan } = require('./intake');
const { executable } = require('./scenario-contract');
const { variant } = require('./fixtures');
const json = value => JSON.stringify(value, null, 2) + '\n';
const digest = text => crypto.createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');
function build(input, answers = {}, options = {}) {
  const result = plan(input, answers, 10, { destination: options.destination });
  if (!result.ready || !['generate', 'execute'].includes(result.mode))
    throw new Error('Plano incompleto. Resolva perguntas e tarefas antes de gerar.');
  return writeScenarios(result.scenarios, { ...options, owner: result.scope });
}
function writeScenarios(scenarios, { dryRun = false, destination = root, cfg = {}, direct = false,
  replace = false, owner = null } = {}) {
  destination = path.resolve(destination);
  const files = new Map();
  const catalogFile = path.resolve(destination, cfg.scenarioCatalog || 'scenarios.json');
  const catalogPath = path.relative(destination, catalogFile);
  if (catalogPath.startsWith('..') || path.isAbsolute(catalogPath) || !catalogPath.endsWith('.json'))
    throw new Error('Catálogo de geração deve estar dentro do kit.');
  const relative = file => path.relative(cfg.projectRoot || destination, path.resolve(destination, file)).replaceAll(path.sep, '/');
  const catalog = fs.existsSync(catalogFile) ? JSON.parse(fs.readFileSync(catalogFile, 'utf8')) : [];
  // Hashes of what each plan generated. Only those files can be replaced or removed later.
  const recordPath = catalogPath.replace(/\.json$/, '.generated.json');
  const recordFile = path.resolve(destination, recordPath);
  const records = fs.existsSync(recordFile) ? JSON.parse(fs.readFileSync(recordFile, 'utf8')) : {};
  if (replace && !owner) throw new Error('--replace só vale em generate-plan.');
  const owned = new Map(), replaceable = new Set(), removals = [];
  const template = fs.readFileSync(path.join(root, 'templates/scenario.spec.js'), 'utf8');
  for (const scenario of scenarios) {
    const { id, kind, effective: e } = scenario;
    if (!/^[a-z][A-Za-z0-9]*$/.test(id)) throw new Error('ID de geração inválido: ' + id);
    const suite = e.suite;
    if (!['smoke','regression'].includes(suite)) throw new Error('Suíte inválida: ' + id);
    const { steps, persona, writes, pending, model, expected, verifiedValue, saved } = executable(scenario, direct);
    if (direct && catalog.some(item => item.id === id)) throw new Error('Cenário já existe: ' + id);
    const spec = 'specs/' + id + (suite === 'smoke' ? '.smoke' : '') + '.spec.js';
    const casePath = 'cases/' + id + '.json';
    if (cfg.suites && !cfg.suites[suite]?.some(pattern => path.matchesGlob(spec, pattern)))
      throw new Error('Spec fora dos caminhos configurados para a suíte: ' + spec);
    if (!Array.isArray(e.dependencies || []) || e.dependencies?.some(dep => typeof dep !== 'string' || !dep))
      throw new Error('Dependências inválidas: ' + id);
    const produced = [spec, casePath];
    const { group, params, factory } = variant({ id, fixtureGroup: e.fixtureGroup, fixtureParams: e.fixtureParams, fixtureFactory: e.fixtureFactory });
    const data = { ...(group ? { fixtureGroup: group } : {}), ...(params ? { fixtureParams: params } : {}), ...(factory ? { fixtureFactory: factory } : {}) };
    const record = Object.hasOwn(records, id) ? records[id] : null;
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
      produced.push('src/' + id + '.utam.json');
      page = '../pageObjects/' + id;
    }
    const values = { __NAME__: id, __PAGE__: page, __CASE__: '../' + casePath, __TITLE__: '[' + id + '] ' + kind };
    const specText = template.replace(/__NAME__|__PAGE__|__CASE__|__TITLE__/g, key => JSON.stringify(values[key]));
    files.set(spec, specText);
    files.set(casePath, json({ route: e.route, ...(e.routes ? { routes: e.routes } : {}),
      ...(e.appContexts?.length ? { appContexts: e.appContexts } : {}), kind,
      ...(persona ? { persona } : {}), ...(model ? { model } : {}), writes, ...(pending ? { pending } : {}), ...data, steps }));
    const entry = { id, component: e.component, kind,
      ...(scenario.title ? { title: scenario.title } : {}), ...(scenario.description ? { description: scenario.description } : {}), source: scenario.expectedReference || scenario.source,
      expected, ...(verifiedValue != null ? { verifiedValue } : {}), ...(saved != null ? { saved } : {}), spec, suite, writes, dependencies: [...dependencies],
      ...(kind === 'transition' && e.from != null ? { from: e.from } : {}),
      ...(e.resultStep ? { resultStep: e.resultStep } : {}),
      ...(e.visibilityCondition ? { visibilityCondition: e.visibilityCondition } : {}),
      ...(persona ? { persona } : {}), ...(scenario.priority ? { priority: scenario.priority } : {}),
      ...(e.appContexts?.length ? { appContexts: e.appContexts } : {}), ...data };
    const old = catalog.find(item => item.id === id);
    const exists = rel => fs.existsSync(path.join(destination, rel));
    // Another plan may not write anything for an ID that is still in use, not even a missing file.
    if (record && record.plan !== owner &&
        (old ? !produced.every(exists) : Object.keys(record.files).some(exists)))
      throw new Error('O ID pertence a outro plano (' + record.plan + '): ' + id);
    const mine = replace && record?.plan === owner;
    if (old && JSON.stringify(old) !== JSON.stringify(entry)) {
      if (!replace) throw new Error('Catálogo já contém ID diferente: ' + id);
      if (!mine) throw new Error('--replace recusado: o ID não foi gerado por este plano: ' + id);
      if (digest(JSON.stringify(old)) !== record.entry)
        throw new Error('--replace recusado: a entrada do catálogo foi editada à mão: ' + id);
      catalog[catalog.indexOf(old)] = entry;
    }
    if (!old) catalog.push(entry);
    if (mine) for (const [rel, hash] of Object.entries(record.files)) {
      const file = path.join(destination, rel);
      if (!fs.existsSync(file)) continue;
      const current = fs.readFileSync(file, 'utf8');
      if (digest(current) !== hash) {
        if (produced.includes(rel) && current === files.get(rel)) continue;
        throw new Error('--replace recusado: arquivo editado à mão: ' + rel);
      }
      if (produced.includes(rel)) replaceable.add(rel);
      // A spec left behind by a suite change would still run. The Page Object source may be shared.
      else if (rel === 'specs/' + id + '.spec.js' || rel === 'specs/' + id + '.smoke.spec.js') removals.push(rel);
    }
    // An entry that was already there without this owner is never claimed.
    if (owner && (record?.plan === owner || !old)) owned.set(id, { entry, produced, record: record?.plan === owner ? record : null });
  }
  for (const [id, { entry, produced, record }] of owned) {
    const hashes = { ...record?.files };
    for (const rel of removals) delete hashes[rel];
    for (const rel of produced)
      if (record && Object.hasOwn(hashes, rel) || !fs.existsSync(path.join(destination, rel)))
        hashes[rel] = digest(files.get(rel));
    // Without a file of its own, nothing proves that this plan generated the ID.
    if (record || Object.keys(hashes).length)
      records[id] = { plan: owner, entry: digest(JSON.stringify(entry)), files: hashes };
  }
  if (Object.keys(records).length && owned.size) files.set(recordPath, json(records));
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
      if (rel !== catalogPath && rel !== recordPath && !replaceable.has(rel))
        throw new Error('Arquivo existente diferente: ' + rel);
    }
    changes.push(rel);
  }
  if (!dryRun && (changes.length || removals.length)) {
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
      for (const rel of removals) {
        const file = path.join(destination, rel), backup = path.join(stage, 'old', rel);
        fs.mkdirSync(path.dirname(backup), { recursive: true });
        fs.renameSync(file, backup);
        operations.push({ file, backup, hadExisting: true, installed: false });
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
  // The record is bookkeeping of the generator, so it is listed apart from the scenario files.
  return { dryRun, changes: changes.filter(rel => rel !== recordPath),
    ...(changes.includes(recordPath) ? { record: recordPath } : {}), ...(removals.length ? { removed: removals } : {}) };
}
module.exports = { build, writeScenarios };
