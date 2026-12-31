const fs = require('node:fs');
const path = require('node:path');
const { root } = require('./config');

const defaultDir = path.join(root, '.utam-state', 'live');
const { clean } = require('./sanitize');
const { publish, validRun } = require('./run-state');

// The words for the codes of the events. The status of a run stays as the code that report documents.
const OUTCOMES = { passed: 'passou', failed: 'falhou', pending: 'pendente', 'awaiting-control': 'aguardando controle do oculto' };
const CLEANUPS = { completed: 'concluída', failed: 'falhou', pending: 'pendente', 'not-required': 'não necessária',
  'not-started': 'não iniciada', unknown: 'desconhecida' };
const PHASES = { preflight: 'preparação', setup: 'massa', launcher: 'runner', cleanup: 'limpeza' };
const named = (words, code, fallback) => Object.hasOwn(words, code) ? words[code] : clean(code || fallback);
const outcomeName = code => named(OUTCOMES, code, 'finalizado');
const cleanupName = code => named(CLEANUPS, code, 'desconhecida');
// Why the run ended before or besides its scenarios.
const reasonOf = event => event?.title ? (event.phase ? named(PHASES, event.phase) + ': ' : '') + clean(event.title) : '';

function formatEvent(event) {
  const app = event.app ? ' [' + clean(event.app) + ']' : '';
  const scenario = event.scenario ? ' [' + clean(event.scenario) + ']' : '';
  const counts = event.visibleCount == null && event.hiddenCount == null ? ''
    : ' (' + Number(event.visibleCount || 0) + ' visíveis; ' + Number(event.hiddenCount || 0) + ' ocultos)';
  const messages = {
    'run-start': 'execução iniciada; suíte ' + clean(event.suite || 'não informada') +
      (Number(event.total) > 0 ? ' · ' + Number(event.total) + (Number(event.total) === 1 ? ' cenário previsto' : ' cenários previstos') : '') +
      (event.filter ? ' · ' + clean(event.filter) : ''),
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
    'scenario-finish': 'cenário ' + outcomeName(event.outcome) + ': ' + clean(event.title || ''),
    'scenario-result': 'resultado final ' + outcomeName(event.outcome) + ': ' + clean(event.title || ''),
    'cleanup-start': 'verificando propriedade e limpando massa da execução' + (event.title ? ' (' + clean(event.title) + ')' : ''),
    'cleanup-progress': 'limpando massa: ' + clean(event.title || ''),
    'cleanup-finish': 'limpeza ' + cleanupName(event.cleanupStatus) + (event.title ? ' · ' + clean(event.title) : ''),
    'state-pruned': clean(event.title || 'estado antigo removido'),
    'warning': 'aviso: ' + clean(event.title || ''),
    'evidence-state': 'evidências ' + clean(event.title || ''),
    'evidence-start': 'montando o relatório de evidências',
    'evidence-ready': 'evidências: ' + clean(event.title || ''),
    'run-finish': 'execução encerrada ' + clean(event.status) + ' · código ' + Number(event.exitCode ?? 1) + '; limpeza ' + cleanupName(event.cleanupStatus) +
      (event.title ? ' · motivo: ' + reasonOf(event) : '') +
      (event.cleanupStatus === 'pending' && validRun(event.run) ? ' · recupere com npm run utam -- cleanup --run ' + event.run : '')
  };
  const time = new Date(event.at);
  const timestamp = Number.isNaN(time.valueOf()) ? '--:--:--' : time.toLocaleTimeString('pt-BR', { hour12: false });
  return '[UTAM ' + timestamp + '] ' + (messages[event.type] || clean(event.type || 'evento') + (event.title ? ': ' + clean(event.title) : ''));
}

// The progress of the synthetic data for the log: the first and last step always, the rest at most every 2 s.
function fixtureProgress(log, now = Date.now) {
  let last;
  return ({ done, total, records }) => {
    const at = now();
    if (last !== undefined && done !== total && at - last < 2000) return;
    last = at;
    log.emit('fixture-progress', { title: done + ' de ' + total + (total === 1 ? ' conjunto' : ' conjuntos') + ' · ' + records + (records === 1 ? ' registro criado' : ' registros criados'), count: done, total });
  };
}

// The cleanup of the synthetic data for the log, whoever runs it: the runner, the compensation of a
// failed preparation or cleanup --run. The progress follows the same 2 s rule.
function cleanupLog(log, { title, print, now = Date.now } = {}) {
  let last;
  return {
    start() { log.emit('cleanup-start', { title }); },
    progress({ total, remaining, object }) {
      const at = now();
      if (last !== undefined && remaining && at - last < 2000) return;
      last = at;
      const text = !total ? 'nenhum registro a excluir' : (total - remaining) + ' de ' + total +
        (total === 1 ? ' registro excluído' : ' registros excluídos') + (remaining && object ? ' · agora ' + object : '');
      log.emit('cleanup-progress', { title: text, count: total - remaining, total });
      print?.(text);
    },
    // The cause comes first: the counts alone do not tell why a cleanup failed.
    finish(cleanupStatus, summary, error) {
      log.emit('cleanup-finish', { cleanupStatus, title: [error && clean(error.message), summary].filter(Boolean).join(' · ') || undefined });
    }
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
    // The pid tells later whether whoever wrote the last event is still there.
    const event = { at, run: runId, type: clean(type), pid: process.pid };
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
    const event = emit('run-finish', { status: result.status, phase: result.failure?.phase, title: result.failure?.message, exitCode: result.exitCode, cleanupStatus: result.cleanupStatus });
    try {
      publish(dir, { run: runId, status: result.status || (result.exitCode === 0 ? 'completed' : 'failed'),
        exitCode: Number(result.exitCode ?? 1), cleanupStatus: clean(result.cleanupStatus || 'desconhecida'),
        finishedAt: event.at });
    } catch { /* O relatório principal continua disponível. */ }
    return event;
  }

  return { start, emit, finish };
}

module.exports = { fixtureProgress, cleanupLog, create, formatEvent, outcomeName, cleanupName, reasonOf, defaultDir };
