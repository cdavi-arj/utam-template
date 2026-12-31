const fs = require('node:fs');
const path = require('node:path');
const { root } = require('./config');

const defaultDir = path.join(root, '.utam-state', 'live');
const { clean } = require('./sanitize');
const { publish, validRun } = require('./run-state');

function formatEvent(event) {
  const app = event.app ? ' [' + clean(event.app) + ']' : '';
  const scenario = event.scenario ? ' [' + clean(event.scenario) + ']' : '';
  const counts = event.visibleCount == null && event.hiddenCount == null ? ''
    : ' (' + Number(event.visibleCount || 0) + ' visíveis; ' + Number(event.hiddenCount || 0) + ' ocultos)';
  const messages = {
    'run-start': 'execução iniciada; suíte ' + clean(event.suite || 'não informada'),
    'load-check-timeout': 'conferência de carga excedeu o tempo, segue para o runner: ' + clean(event.title || ''),
    'selection': 'cenários selecionados: ' + Number(event.count || 0),
    'fixture-setup-start': 'preparando massa sintética',
    'fixtures-ready': 'massa sintética pronta',
    'fixture-progress': 'criando massa: ' + clean(event.title || ''),
    'scenario-start': 'cenário iniciado: ' + clean(event.title || 'sem título'),
    'navigation-start': 'abrindo ' + clean(event.screen || 'tela') + app + scenario,
    'screen-ready': 'tela carregada: ' + clean(event.screen || 'tela Salesforce') + app + scenario,
    'screen-step': clean(event.action || 'etapa da tela') + app + scenario,
    'fields-checked': 'campos verificados' + app + scenario + counts,
    'scenario-finish': 'cenário ' + (event.outcome === 'awaiting-control' ? 'aguardando controle do oculto' : clean(event.outcome || 'finalizado')) + ': ' + clean(event.title || ''),
    'scenario-result': 'resultado final ' + clean(event.outcome) + ': ' + clean(event.title || ''),
    'cleanup-start': 'verificando propriedade e limpando massa da execução',
    'cleanup-progress': 'limpando massa: ' + clean(event.title || ''),
    'cleanup-finish': 'limpeza ' + clean(event.cleanupStatus || 'finalizada') + (event.title ? ' · ' + clean(event.title) : ''),
    'state-pruned': clean(event.title || ''),
    'warning': 'aviso: ' + clean(event.title || ''),
    'evidence-state': 'evidências ' + clean(event.title || ''),
    'evidence-ready': 'evidências: ' + clean(event.title || ''),
    'run-finish': 'execução encerrada ' + clean(event.status) + ' · código ' + Number(event.exitCode ?? 1) + '; limpeza ' + clean(event.cleanupStatus || 'desconhecida') +
      (event.cleanupStatus === 'pending' && validRun(event.run) ? ' · recupere com npm run utam -- cleanup --run ' + event.run : '')
  };
  const time = new Date(event.at);
  const timestamp = Number.isNaN(time.valueOf()) ? '--:--:--' : time.toLocaleTimeString('pt-BR', { hour12: false });
  return '[UTAM ' + timestamp + '] ' + (messages[event.type] || clean(event.type || 'evento'));
}

// The progress of the synthetic data for the log: the first and last step always, the rest at most every 2 s.
function fixtureProgress(log, now = Date.now) {
  let last = 0;
  return ({ done, total, records }) => {
    const at = now();
    if (done && done !== total && at - last < 2000) return;
    last = at;
    log.emit('fixture-progress', { title: done + ' de ' + total + (total === 1 ? ' conjunto' : ' conjuntos') + ' · ' + records + ' registros criados', count: done, total });
  };
}

function create(options = {}) {
  const dir = options.dir || defaultDir;
  const runId = options.runId || process.env.UTAM_EXECUTION_ID;
  const writeLine = options.writeLine || (line => process.stdout.write(line + '\n'));

  function assertRun() {
    if (!validRun(runId)) throw new Error('Identificador de execução UTAM inválido para log ao vivo.');
  }

  function emit(type, details = {}) {
    assertRun();
    const at = new Date().toISOString();
    const event = { at, run: runId, type: clean(type) };
    for (const key of ['suite', 'scenario', 'app', 'screen', 'action', 'title', 'outcome', 'count', 'visibleCount', 'hiddenCount', 'exitCode', 'cleanupStatus', 'status', 'phase', 'total', 'filter', 'pid']) {
      if (details[key] !== undefined) event[key] = key === 'count' || key === 'visibleCount' || key === 'hiddenCount' || key === 'exitCode' || key === 'total' || key === 'pid'
        ? Number(details[key]) : clean(details[key]);
    }
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.appendFileSync(path.join(dir, runId + '.jsonl'), JSON.stringify(event) + '\n', { mode: 0o600 });
      writeLine(formatEvent(event));
    } catch { /* O log não pode impedir a limpeza da massa. */ }
    return event;
  }

  function start(selection = {}) {
    assertRun();
    try { publish(dir, { run: runId, status: 'running', startedAt: new Date().toISOString() }, true); }
    catch { /* O relatório principal continua disponível. */ }
    const filter = [selection.component && 'componente ' + selection.component,
      selection.scenario && 'cenário ' + selection.scenario,
      selection.spec && 'spec ' + path.basename(selection.spec)].filter(Boolean).join(', ');
    return emit('run-start', { suite: selection.suite || 'todas', total: selection.total, filter: filter || undefined, pid: process.pid });
  }

  function finish(result = {}) {
    const event = emit('run-finish', { status: result.status, phase: result.failure?.phase, exitCode: result.exitCode, cleanupStatus: result.cleanupStatus });
    try {
      publish(dir, { run: runId, status: result.status || (result.exitCode === 0 ? 'completed' : 'failed'),
        exitCode: Number(result.exitCode ?? 1), cleanupStatus: clean(result.cleanupStatus || 'desconhecida'),
        finishedAt: event.at });
    } catch { /* O relatório principal continua disponível. */ }
    return event;
  }

  return { start, emit, finish };
}

module.exports = { fixtureProgress, create, formatEvent, defaultDir };
