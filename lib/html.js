const { describeCleanup } = require('./fixtures');
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch =>
  ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[ch]);
const proofText = proof => (proof?.checks || (proof ? [proof] : [])).map(item => 'consulta ao registro: ' + item.object +
  (item.field ? '.' + item.field : '') + (item.count == null ? '' : ' (' + item.count + ')') + (item.unchanged ? ' sem gravação' : '')).join('; ');
function render(report) {
  const summary = [report.failure?.phase, report.failure?.message, report.fixtureRun, report.failure?.cleanupFailure, report.recovery?.message,
    ...(report.coverage?.unobserved || []), ...(report.selection?.excluded || []), ...(report.selection?.unmapped || [])].filter(Boolean).map(escape);
  const rows = (report.scenarios || []).map(row => '<tr><td>' + escape(row.title) + '</td><td>' +
    escape(row.observedApp) + '</td><td>' + escape(row.persona) + '</td><td>' +
    escape(row.outcome) + '</td><td>' + escape(proofText(row.saveProof)) + '</td><td>' + escape(row.diagnostic?.category) + '</td><td>' +
    escape(row.error) + '</td></tr>').join('');
  return '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Relatório UTAM</title>' +
    '<style>body{font:16px system-ui;margin:2rem;color:#17243a}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccd4df;padding:.6rem;text-align:left}th{background:#eef3f9}</style>' +
    '<h1>Relatório UTAM</h1><p>Status: ' + escape(report.status) + ' · Execução: ' + escape(report.run) +
    ' · Código: ' + escape(report.exitCode) + '</p><p>Falhas e lacunas: ' + summary.join(' · ') +
    ' · Limpeza: ' + escape(report.cleanupStatus) + (report.cleanupSummary ? ' · ' + escape(describeCleanup(report.cleanupSummary)) : '') +
    '</p>' + (report.warnings || []).map(note => '<p>Aviso: ' + escape(note.message) + '</p>').join('') + '<p>Aprovados: ' + escape(report.counts?.passed) +
    ' · Falhos: ' + escape(report.counts?.failed) + ' · Pendentes: ' + escape(report.counts?.pending) +
    '</p><p>Cobertura aprovada: ' + escape(report.coverage?.passed) + '/' + escape(report.coverage?.planned) +
    '</p><table><thead><tr><th>Cenário</th><th>App observado</th><th>Persona</th><th>Resultado</th><th>Prova da gravação</th><th>Diagnóstico provável</th><th>Erro</th></tr></thead><tbody>' +
    rows + '</tbody></table></html>';
}
module.exports = { render, escape };
