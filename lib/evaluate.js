const fs = require('node:fs');
const path = require('node:path');
const { plan } = require('./intake');
function evaluate(directory) {
  const cases = fs.readdirSync(directory).filter(f => f.endsWith('.json')).sort();
  if (!cases.length) throw new Error('Nenhum caso de avaliação.');
  const results = cases.map(file => {
    const item = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
    const result = plan(item.input, item.answers || {}, 10);
    const actual = result.questions.map(q => q.id).sort();
    const expected = [...item.expect.questions].sort();
    const checks = { questions: JSON.stringify(actual) === JSON.stringify(expected),
      ready: result.ready === item.expect.ready,
      unique: new Set(actual).size === actual.length };
    return { file, passed: Object.values(checks).every(Boolean), checks, actual };
  });
  return { total: results.length, passed: results.filter(r => r.passed).length,
    failed: results.filter(r => !r.passed).length, results };
}
module.exports = { evaluate };
