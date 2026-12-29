#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { root, config } = require('../lib/config');
const { cleanup } = require('../lib/fixtures');
const { inspect } = require('../lib/inspect');
const { select } = require('../lib/selection');
const [command, ...args] = process.argv.slice(2);
function option(name, fallback) {
  const i = args.indexOf('--' + name);
  if (i < 0) return fallback;
  if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error('Valor ausente para --' + name);
  return args[i + 1];
}
function writeNew(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value, { flag: 'wx' });
}
function json(value) { return JSON.stringify(value, null, 2) + '\n'; }
function generate() {
  if (process.env.UTAM_PROJECT_CONFIG && path.resolve(process.env.UTAM_PROJECT_CONFIG) !== path.join(root, 'utam.project.json'))
    throw new Error('Para gerar no projeto, copie o kit para ele e execute generate na cópia. Configuração externa é usada para execução e descoberta.');
  const name = option('name'), route = option('route'), rootSelector = option('root-selector');
  const contentSelector = option('content-selector'), expected = option('expected');
  const kind = option('kind', 'text'), suite = option('suite', 'regression');
  if (!/^[a-z][a-zA-Z0-9]*$/.test(name || '') || !route || !rootSelector || !contentSelector)
    throw new Error('Informe name, route, root-selector e content-selector.');
  if (!/^\/lightning\/[a-zA-Z0-9/_?=&.{}-]+$/.test(route)) throw new Error('Rota inválida.');
  if (!['text', 'visible', 'hidden', 'required', 'invalid', 'persistence', 'transition', 'permission'].includes(kind))
    throw new Error('Tipo de cenário desconhecido.');
  if (kind === 'text' && !expected) throw new Error('Informe --expected para texto.');
  if (!['smoke', 'regression'].includes(suite)) throw new Error('Suíte de geração inválida.');
  const page = path.join(root, 'src', name + '.utam.json');
  const specRel = 'specs/' + name + (suite === 'smoke' ? '.smoke' : '') + '.spec.js';
  const caseRel = 'cases/' + name + '.json';
  const spec = path.join(root, specRel), caseFile = path.join(root, caseRel);
  const catalogFile = path.join(root, 'scenarios.json');
  const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
  if ([page, spec, caseFile].some(file => fs.existsSync(file)) || catalog.some(item => item.id === name))
    throw new Error('Cenário ou arquivo já existe.');
  const planFile = option('plan');
  const pattern = option('pattern');
  if (planFile && pattern) throw new Error('Use plan ou pattern.');
  const bindingsFile = option('bindings');
  const bindings = bindingsFile ? JSON.parse(fs.readFileSync(path.resolve(bindingsFile), 'utf8')) : {};
  const plan = pattern ? require('../lib/patterns').expand(pattern, bindings)
    : planFile ? JSON.parse(fs.readFileSync(path.resolve(planFile), 'utf8')) : {};
  if (pattern && plan.kind !== kind) throw new Error('Tipo do modelo diverge de kind.');
  if (plan.steps && (!Array.isArray(plan.steps) || plan.steps.some(step =>
    !['visible','hidden','text','value','attribute','click','set','reload'].includes(step.action))))
    throw new Error('Passos inválidos no plano.');
  if (kind === 'permission' && plan.steps?.length && !plan.persona) throw new Error('Informe persona no plano.');
  const steps = plan.steps || (kind === 'text' ? [{ action: 'text', element: 'getContent', expected }]
    : kind === 'visible' || kind === 'hidden' ? [{ action: kind, element: 'getContent' }]
    : kind === 'required' ? [{ action: 'attribute', element: 'getContent', attribute: 'aria-required', expected: 'true' }] : []);
  const scenario = { route, kind, ...(plan.persona ? { persona: plan.persona } : {}), steps };
  const pageObject = { description: { text: [name] }, root: true, selector: { css: rootSelector },
    elements: [{ name: 'content', selector: { css: contentSelector }, nullable: true,
      type: ['actionable', 'clickable', 'editable'], public: true }, ...(plan.elements || [])] };
  let template = fs.readFileSync(path.join(root, 'templates/scenario.spec.js'), 'utf8');
  const values = { __NAME__: name, __PAGE__: '../pageObjects/' + name, __CASE__: '../' + caseRel, __TITLE__: '[' + name + '] ' + kind };
  template = template.replace(/__NAME__|__PAGE__|__CASE__|__TITLE__/g, key => JSON.stringify(values[key]));
  writeNew(page, json(pageObject)); writeNew(caseFile, json(scenario)); writeNew(spec, template);
  catalog.push({ id: name, component: option('component', name), kind, source: option('source', 'Definição do cenário'),
    expected: expected || null, spec: specRel, suite });
  fs.writeFileSync(catalogFile, json(catalog));
  console.log('Cenário criado. Compile e revise cases/' + name + '.json.');
}
function readPlan() {
  const file = option('input'), answers = option('answers');
  if (!file) throw new Error('Informe --input.');
  return [JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')),
    answers ? JSON.parse(fs.readFileSync(path.resolve(answers), 'utf8')) : {}];
}
function projectConfig() {
  try { return config(); } catch (error) {
    if (process.env.UTAM_PROJECT_CONFIG || fs.existsSync(path.join(root, 'utam.project.json'))) throw error;
    return { root, baseDir: root, projectRoot: root, scenarioCatalog: 'scenarios.json' };
  }
}
function main() {
  if (command === 'init') {
    const example = JSON.parse(fs.readFileSync(path.join(root, 'utam.project.example.json'), 'utf8'));
    example.projectRoot = option('project-root', '.');
    writeNew(path.join(root, 'utam.project.json'), json(example));
  } else if (command === 'plan') {
    const inputFile = option('input');
    if (!inputFile) throw new Error('Informe --input com o contexto estruturado.');
    const input = JSON.parse(fs.readFileSync(path.resolve(inputFile), 'utf8'));
    const answersFile = option('answers');
    const answers = answersFile ? JSON.parse(fs.readFileSync(path.resolve(answersFile), 'utf8')) : {};
    const result = require('../lib/intake').plan(input, answers, Number(option('limit', '3')));
    if (args.includes('--questions-only')) console.log(json({ ready: result.ready,
      questions: result.questions, remainingQuestions: result.remainingQuestions,
      unresolved: result.unresolved, tasks: result.tasks }));
    else console.log(json(result));
  } else if (command === 'generate-plan') {
    if (process.env.UTAM_PROJECT_CONFIG && path.resolve(process.env.UTAM_PROJECT_CONFIG) !== path.join(root, 'utam.project.json'))
      throw new Error('Copie o kit para o projeto antes de gerar.');
    console.log(json(require('../lib/build').build(...readPlan(), { dryRun: args.includes('--dry-run') })));
  } else if (command === 'catalog') {
    console.log(json(require('../lib/patterns').catalog()));
  } else if (command === 'evaluate') {
    const result = require('../lib/evaluate').evaluate(path.resolve(option('dir', path.join(root, 'examples/evaluations'))));
    console.log(json(result)); if (result.failed) process.exitCode = 1;
  } else if (command === 'changed') {
    console.log(json(require('../lib/changed').changed(projectConfig(), option('base', 'HEAD'))));
  } else if (command === 'selectors') {
    const findings = require('../lib/selectors').inspectSelectors(path.resolve(option('dir', path.join(root, 'src'))));
    console.log(json({ findings })); if (args.includes('--strict') && findings.length) process.exitCode = 1;
  } else if (command === 'metrics') {
    console.log(json(require('../lib/metrics').summary()));
  } else if (command === 'version') {
    console.log(json({ version: require('../package.json').version }));
  } else if (command === 'upgrade') {
    const target = option('target');
    if (!target) throw new Error('Informe --target com outra cópia do kit.');
    const upgrade = require('../lib/upgrade'), rollback = option('rollback');
    console.log(json(rollback ? upgrade.rollback(target, rollback) : upgrade.upgrade(root, target, args.includes('--apply'))));
  } else if (command === 'inspect') {
    const cfg = config(), limit = Number(option('limit', '20'));
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error('Limite inválido.');
    console.log(json(require('../lib/cache').cachedInspect(cfg.projectRoot, option('component'), limit, args.includes('--no-cache'))));
  } else if (command === 'generate') generate();
  else if (command === 'run') {
    const cfg = config(), suite = option('suite', 'smoke');
    if (!cfg.orgAlias) throw new Error('Configure SF_ORG_ALIAS.');
    const selection = { suite, spec: option('spec'), component: option('component'), scenario: option('scenario') };
    if (args.includes('--changed')) {
      const impact = require('../lib/changed').changed(cfg, option('base', 'HEAD'));
      if (!impact.complete && !args.includes('--allow-unmapped'))
        throw new Error('Há alterações sem mapeamento. Consulte changed ou use --allow-unmapped.');
      if (!impact.scenarios.length) throw new Error('Nenhum cenário impactado mapeado.');
      selection.ids = impact.scenarios;
    }
    select(cfg, selection);
    const cli = path.join(root, 'node_modules/@wdio/cli/bin/wdio.js');
    if (!fs.existsSync(cli)) throw new Error('Execute npm ci.');
    const dir = path.join(root, '.utam-state/reports');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, 'latest.json'), json({ status: 'incomplete', selection }), { mode: 0o600 });
    const result = spawnSync(process.execPath, [cli, 'run', path.resolve(root, cfg.runnerConfig || 'wdio.conf.js')], {
      cwd: root, stdio: 'inherit', env: { ...process.env, UTAM_SELECTION: JSON.stringify(selection), UTAM_SUITE: suite, UTAM_KIT_ROOT: root }
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } else if (command === 'cleanup') {
    cleanup(config(), option('run')); console.log('Limpeza concluída.');
  } else if (command === 'report') {
    const file = path.join(root, '.utam-state/reports/latest.json');
    if (!fs.existsSync(file)) throw new Error('Nenhum relatório disponível.');
    const report = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (args.includes('--html')) {
      const output = option('output', path.join(root, '.utam-state/reports/latest.html'));
      fs.writeFileSync(output, require('../lib/html').render(report), { mode: 0o600 });
      console.log(path.resolve(output));
    } else if (args.includes('--failures')) console.log(json({ status: report.status, exitCode: report.exitCode,
      failures: (report.scenarios || []).filter(row => row.outcome === 'failed') }));
    else console.log(json(report));
  } else {
    console.log('init | plan --input arquivo [--answers arquivo] [--limit 3] [--questions-only] | generate-plan --input arquivo [--answers arquivo] [--dry-run] | catalog | evaluate [--dir pasta] | inspect [--component nome] [--no-cache] | changed [--base ref] | selectors [--dir pasta] [--strict] | generate --name nome --route rota --root-selector css --content-selector css [--pattern tipo --bindings arquivo] | run --suite smoke|regression [--component nome] [--scenario id] [--spec arquivo] [--changed --base ref --allow-unmapped] | report [--failures] [--html --output arquivo] | metrics | version | upgrade --target caminho [--apply | --rollback id] | cleanup --run id');
    if (command && command !== 'help') process.exitCode = 1;
  }
}
const started = performance.now();
try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
finally {
  if (command && command !== 'metrics' && process.env.UTAM_DISABLE_METRICS !== '1') {
    try { require('../lib/metrics').record(command, Math.round(performance.now() - started), process.exitCode || 0); }
    catch { /* Metrics must not change the command result. */ }
  }
}
