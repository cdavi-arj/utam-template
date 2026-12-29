const fs = require('node:fs');
const path = require('node:path');
const { root } = require('./config');
const file = path.join(root, '.utam-state', 'metrics.jsonl');
function record(command, durationMs, exitCode) {
  const tokens = key => {
    const n = Number(process.env[key]);
    return process.env[key] !== undefined && Number.isFinite(n) && n >= 0 ? n : null;
  };
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), command, durationMs, exitCode,
    inputTokens: tokens('UTAM_AGENT_INPUT_TOKENS'), outputTokens: tokens('UTAM_AGENT_OUTPUT_TOKENS') }) + '\n', { mode: 0o600 });
}
function summary() {
  const rows = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : [];
  const groups = Object.create(null);
  for (const row of rows) {
    const g = groups[row.command] ||= { count: 0, failed: 0, durationMs: 0, tokenSamples: 0, inputTokens: 0, outputTokens: 0 };
    g.count++; g.failed += Number(row.exitCode !== 0); g.durationMs += row.durationMs;
    if (row.inputTokens !== null && row.outputTokens !== null) {
      g.tokenSamples++; g.inputTokens += row.inputTokens; g.outputTokens += row.outputTokens;
    }
  }
  return { commands: groups, note: 'Tokens são informados pelo agente quando disponíveis.' };
}
module.exports = { record, summary };
