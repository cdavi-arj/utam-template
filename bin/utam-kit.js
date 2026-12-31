#!/usr/bin/env node
require('../lib/node-version').requireNode();
const fs = require('node:fs');
const path = require('node:path');
const { clean } = require('../lib/sanitize');
const { root, config } = require('../lib/config');
const { cleanup, describeCleanup } = require('../lib/fixtures');
const [command, ...args] = process.argv.slice(2);
function option(name, fallback) {
  const i = args.indexOf('--' + name);
  if (i < 0) return fallback;
  if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error('Valor ausente para --' + name);
  return args[i + 1];
}
// Repeatable option.
function options(name) {
  return args.flatMap((arg, i) => {
    if (arg !== '--' + name) return [];
    if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error('Valor ausente para --' + name);
    return [args[i + 1]];
  });
}
function writeNew(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value, { flag: 'wx' });
}
function json(value) { return JSON.stringify(value, null, 2) + '\n'; }
function showLive() {
  const liveDir = path.join(root, '.utam-state', 'live');
  const requestedRun = option('run');
  if (!requestedRun && args.includes('--follow'))
    return require('../lib/progress').follow({ write: line => console.log(line), writeError: line => console.error(line) });
  const pointerFile = path.join(liveDir, 'latest.json');
  if (!requestedRun && !fs.existsSync(pointerFile)) throw new Error('Nenhum log UTAM disponível.');
  const pointer = requestedRun ? { run: requestedRun, status: 'running' } : JSON.parse(fs.readFileSync(pointerFile, 'utf8'));
  if (!/^[a-f0-9]{24}$/.test(pointer.run || '')) throw new Error('Identificador de log inválido.');
  const file = path.join(liveDir, pointer.run + '.jsonl');
  const { formatEvent } = require('../lib/live-log');
  if (!fs.existsSync(file)) throw new Error('Log UTAM não encontrado para a execução solicitada.');
  let offset = 0;
  let lastProgress = Date.now();
  let finished = false;
  function poll() {
    if (fs.existsSync(file)) {
      const content = fs.readFileSync(file, 'utf8');
      const end = content.lastIndexOf('\n') + 1;
      const lines = content.slice(offset, end).split('\n');
      if (end > offset) lastProgress = Date.now();
      offset = end;
      for (const line of lines.filter(Boolean)) {
        try {
          const event = JSON.parse(line);
          console.log(formatEvent(event));
          if (event.type === 'run-finish') finished = true;
        } catch { console.error('Evento inválido no log UTAM.'); }
      }
    }
    if (!finished && Date.now() - lastProgress > 300000) {
      console.error('Acompanhamento encerrado após 5 minutos sem novos eventos. Consulte report.');
      process.exitCode = 1;
      finished = true;
    }
    if (finished && timer) clearInterval(timer);
    if (!args.includes('--follow') && timer) clearInterval(timer);
    return finished;
  }
  let timer;
  if (poll()) return;
  if (args.includes('--follow')) timer = setInterval(poll, 500);
}
function showProgress() {
  const progress = require('../lib/progress');
  const run = option('run');
  const write = text => console.log(text);
  const at = args.indexOf('--watch');
  if (at < 0) return write(progress.render({ run }));
  const value = args[at + 1];
  const seconds = value === undefined || value.startsWith('--') ? 30 : Number(value);
  if (!(seconds >= 1 && seconds <= 3600)) throw new Error('Informe --watch em segundos, de 1 a 3600.');
  return progress.watch({ run, seconds, write: text => {
    if (process.stdout.isTTY) process.stdout.write('\x1b[2J\x1b[H');
    write(text);
  } });
}
function showMonitor() {
  const value = option('interval', '1000');
  const interval = Number(value);
  if (!(interval >= 100 && interval <= 60000)) throw new Error('Informe --interval em milissegundos, de 100 a 60000.');
  const stall = Number(option('stall', 120));
  if (!(stall >= 1 && stall <= 86400)) throw new Error('Informe --stall em segundos, de 1 a 86400.');
  return require('../lib/monitor').monitor({ run: option('run'), interval, stall, since: option('since') }).done;
}
function generate() {
  if (process.env.UTAM_PROJECT_CONFIG && path.resolve(process.env.UTAM_PROJECT_CONFIG) !== path.join(root, 'utam.project.json'))
    throw new Error('Para gerar no projeto, copie o kit para ele e execute generate na cópia. Configuração externa atende somente descoberta e impacto.');
  const id = option('name');
  const file = option('plan'), pattern = option('pattern'), bindings = option('bindings');
  if (file && pattern) throw new Error('Use plan ou pattern.');
  const data = file ? JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')) : {};
  const modelKind = pattern && require('../lib/patterns').catalog()[pattern]?.plan.kind;
  const kind = option('kind', modelKind || pattern || data.kind || 'text');
  const expected = option('expected', data.expected ?? (['visible', 'hidden'].includes(kind) ? kind : undefined));
  if (kind === 'text' && !expected && !pattern && !data.steps?.length) throw new Error('Informe --expected para texto.');
  if (kind === 'visibility' && !pattern && !data.steps?.length && !['visible', 'hidden'].includes(expected))
    throw new Error('Informe --expected visible ou hidden.');
  const effective = { ...data, expected, initialState: true, route: option('route', data.route),
    suite: option('suite', 'regression'), component: option('component', id),
    selectors: { root: option('root-selector'), content: option('content-selector') },
    pattern: pattern || data.pattern, bindings: bindings ? JSON.parse(fs.readFileSync(path.resolve(bindings), 'utf8')) : data.bindings };
  const scenario = { id, kind, source: option('source', 'Definição do cenário'), effective };
  const result = require('../lib/build').writeScenarios([scenario], {
    cfg: projectConfig(), direct: true, dryRun: args.includes('--dry-run')
  });
  console.log(json(result));
}
function readPlan() {
  const file = option('input'), answers = option('answers');
  if (!file) throw new Error('Informe --input.');
  return [JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')),
    answers ? JSON.parse(fs.readFileSync(path.resolve(answers), 'utf8')) : {}];
}
function otherBases() { return { consumer: option('consumer-base'), kit: option('kit-base') }; }
function projectConfig() {
  try { return config(); } catch (error) {
    if (process.env.UTAM_PROJECT_CONFIG || fs.existsSync(path.join(root, 'utam.project.json'))) throw error;
    return { root, baseDir: root, projectRoot: root, scenarioCatalog: 'scenarios.json' };
  }
}
async function main() {
  if (args.some(arg => ['--help', '-h'].includes(arg))) showHelp();
  else if (command === 'init') {
    const example = JSON.parse(fs.readFileSync(path.join(root, 'utam.project.example.json'), 'utf8'));
    example.projectRoot = option('project-root', '.');
    const file = path.resolve(process.env.UTAM_PROJECT_CONFIG || path.join(root, 'utam.project.json'));
    try { writeNew(file, json(example)); } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      throw new Error('A configuração já existe e foi preservada: ' + file + '. Edite o arquivo ou remova-o antes de repetir init.');
    }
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
    console.log(json(require('../lib/build').build(...readPlan(), { cfg: projectConfig(), dryRun: args.includes('--dry-run'),
      replace: args.includes('--replace') })));
  } else if (command === 'catalog') {
    console.log(json(require('../lib/patterns').catalog()));
  } else if (command === 'evaluate') {
    const result = require('../lib/evaluate').evaluate(path.resolve(option('dir', path.join(root, 'examples/evaluations'))));
    console.log(json(result)); if (result.failed) process.exitCode = 1;
  } else if (command === 'changed') {
    console.log(json(require('../lib/changed').changed(projectConfig(), option('base', 'HEAD'), otherBases())));
  } else if (command === 'selectors') {
    const { inspectSelectors } = require('../lib/selectors');
    let directories = [option('dir')];
    if (!directories[0]) {
      // Page Objects live next to the configuration. The project may keep its own as well.
      const cfg = projectConfig();
      directories = [cfg.baseDir, cfg.projectRoot].map(dir => path.join(dir, 'src'));
    }
    directories = [...new Set(directories.map(dir => path.resolve(dir)))];
    const findings = directories.flatMap(directory => inspectSelectors(directory).map(finding => ({ directory, ...finding })));
    console.log(json({ directories, findings })); if (args.includes('--strict') && findings.length) process.exitCode = 1;
  } else if (command === 'metrics') {
    console.log(json(require('../lib/metrics').summary()));
  } else if (command === 'version') {
    const result = require('../lib/identity').identity(root);
    console.log(json(result)); if (result.files !== 'ok' || result.origin && (result.consumerFiles !== 'ok' || result.compiledPageObjects !== 'ok')) process.exitCode = 1;
  } else if (command === 'check') {
    const result = require('../lib/check').check(projectConfig());
    console.log(json(result)); if (!result.valid) process.exitCode = 1;
  } else if (command === 'assemble') {
    const include = option('include');
    const result = require('../lib/assemble').assemble({ consumer: option('consumer'), dest: option('dest'),
      include: include?.split(',').map(name => name.trim()).filter(Boolean), configs: options('config'),
      reuseDeps: args.includes('--reuse-deps') });
    console.log(json(result)); if (!result.check.valid) process.exitCode = 1;
  } else if (command === 'upgrade') {
    const target = option('target');
    if (!target) throw new Error('Informe --target com outra cópia do kit.');
    const upgrade = require('../lib/upgrade'), rollback = option('rollback');
    if (rollback) { console.log(json(upgrade.rollback(target, rollback))); return; }
    const apply = args.includes('--apply');
    const result = upgrade.upgrade(root, target, apply, args.includes('--allow-downgrade'));
    if (result.applied) {
      result.check = require('../lib/check').checkCopy(path.resolve(target));
      // Page Objects are compiled again after an upgrade, so their absence alone is not a failure.
      if (result.check.error || result.check.scenarios.some(item => item.problems.some(problem => problem.type !== 'pageObject')))
        process.exitCode = 1;
    } else if (apply) process.exitCode = 1;
    console.log(json(result));
  } else if (command === 'inspect') {
    const cfg = config(), limit = Number(option('limit', '20'));
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error('Limite inválido.');
    console.log(json(require('../lib/cache').cachedInspect(cfg.projectRoot, option('component'), limit, args.includes('--no-cache'))));
  } else if (command === 'generate') generate();
  else if (command === 'explore') {
    console.log(json(await require('../lib/explore').explore(config(), { route: option('route'), app: option('app'),
      match: option('match'), objects: options('object'), depth: option('depth'), timeoutMs: option('timeout') })));
  }
  else if (command === 'run') {
    const incremental = args.includes('--changed');
    const selection = { suite: option('suite'),
      spec: option('spec'), component: option('component'), scenario: option('scenario') };
    if (!selection.suite && !incremental) {
      // An unreadable configuration is reported by the launcher itself.
      try { selection.suite = require('../lib/selection').inferSuite(config(), selection); }
      catch { selection.suite = 'smoke'; }
    }
    if (args.includes('--stop-after-fixtures')) selection.stopAfterFixtures = true;
    process.exitCode = await require('../lib/run-flow').runFlow({ selection, args,
      impact: incremental ? { project: option('base', 'HEAD'), ...otherBases() } : undefined,
      allowUnmapped: args.includes('--allow-unmapped') });
  } else if (command === 'cleanup') {
    const { pendingManifests } = require('../lib/report');
    const id = String(option('run', '')).replace(/^utam-/, '');
    if (!pendingManifests().includes(id)) {
      const pending = pendingManifests();
      throw new Error((id ? 'Manifesto não encontrado para essa execução.' : 'Informe --run id.') +
        (pending.length ? ' Pendentes: ' + pending.join(', ') : ' Não há manifestos pendentes.'));
    }
    // The cleanup writes to the run's live log, so that the monitor and live show it.
    const log = require('../lib/live-log').create({ runId: id, writeLine: () => {} });
    log.emit('cleanup-start', { title: 'cleanup --run' });
    let last = 0;
    const progress = ({ total, remaining, object }) => {
      const now = Date.now();
      if (remaining && remaining !== total && now - last < 2000) return;
      last = now;
      const title = (total - remaining) + ' de ' + total + ' registros excluídos' + (remaining && object ? ' · agora ' + object : '');
      log.emit('cleanup-progress', { title, count: total - remaining, total });
      console.log('Limpeza: ' + title);
    };
    let summary;
    try { summary = cleanup(config(), 'utam-' + id, progress); }
    catch (error) {
      log.emit('cleanup-finish', { cleanupStatus: 'failed', title: describeCleanup(error.cleanupSummary) || error.message });
      throw error;
    }
    log.emit('cleanup-finish', { cleanupStatus: 'completed', title: describeCleanup(summary) });
    console.log(('Limpeza concluída. ' + describeCleanup(summary)).trim());
  } else if (command === 'prune') {
    process.exitCode = await require('../lib/prune').command(args);
  } else if (command === 'report') {
    const reports = require('../lib/report');
    const report = reports.read(option('run'));
    if (args.includes('--html')) {
      const output = option('output', path.join(root, '.utam-state/reports/latest.html'));
      fs.writeFileSync(output, require('../lib/html').render(report), { mode: 0o600 });
      console.log(path.resolve(output));
    } else if (args.includes('--failures')) console.log(json(reports.failures(report)));
    else console.log(json(report));
  } else if (command === 'live') {
    await showLive();
  } else if (command === 'progress') {
    await showProgress();
  } else if (command === 'monitor') {
    process.exitCode = await showMonitor();
  } else if ([undefined, 'menu', '--yes', '--no-input'].includes(command) &&
      require('../lib/prompts').interactive({ args: process.argv.slice(2) })) {
    process.exitCode = await require('../lib/menu').menu();
  } else if (command === 'menu') {
    showHelp();
  } else {
    showHelp();
    if (command && !['help','--help','-h'].includes(command)) process.exitCode = 1;
  }
}
function showHelp() {
  console.log('(sem comando) ou menu (menu numerado, só em terminal) | explore --route rota [--app nome] [--match texto] [--object ApiName]... [--depth n] [--timeout ms] | prune [--keep n] [--older-than 7d] [--no-keep-per-scenario] [--evidence] [--logs] [--reports] [--dry-run] [--yes] | init | plan --input arquivo [--answers arquivo] [--limit 3] [--questions-only] | generate-plan --input arquivo [--answers arquivo] [--dry-run] [--replace] | catalog | evaluate [--dir pasta] | inspect [--component nome] [--limit 10] [--no-cache] (limite padrão 20) | changed [--base ref] [--consumer-base ref] [--kit-base ref] | selectors [--dir pasta] [--strict] (padrão: src da configuração) | generate --name nome --route rota --root-selector css --content-selector css [--suite smoke|regression] [--component nome] [--source origem] [--kind tipo] [--expected texto] [--plan arquivo | --pattern tipo --bindings arquivo] [--dry-run] | assemble --consumer pasta --dest pasta-vazia [--include a,b] [--config arquivo]... [--reuse-deps] | check (offline) | run [--suite smoke|regression] [--component nome] [--scenario id] [--spec arquivo] [--stop-after-fixtures] [--monitor | --log | --monitor-window] [--open-report] [--ask (pergunta de novo)] [--yes | --no-input (nunca pergunta)] [--evidence | --no-evidence (prints e player em .utam-state/evidence; padrão: ligado fora da CI, ou "evidence" na configuração)] [--changed [--base ref] [--consumer-base ref] [--kit-base ref] [--allow-unmapped]] | live [--run id] [--follow] | progress [--run id] [--watch [segundos]] | monitor [--run id] [--interval ms] [--since HH:MM|2h|30m] [--stall segundos] (tela ao vivo; teclas q d e h f c) | report [--run id] [--failures] [--html --output arquivo] | metrics | version | upgrade --target cópia-que-recebe [--allow-downgrade] [--apply | --rollback id] (origem: o kit onde o comando roda) | cleanup --run id');
}
const started = performance.now();
main().catch(error => { console.error(clean(error.message)); process.exitCode = 1; }).finally(() => {
  if (command && command !== 'metrics' && process.env.UTAM_DISABLE_METRICS !== '1') {
    try { require('../lib/metrics').record(command, Math.round(performance.now() - started), process.exitCode || 0); }
    catch { /* Metrics must not change the command result. */ }
  }
});
