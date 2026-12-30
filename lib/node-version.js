// Loaded before anything else, so it must not use other modules of the kit.
function supported(version, range) {
  const parts = text => text.split('.').map(Number).concat(0, 0).slice(0, 3);
  const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const current = parts(version.replace(/^v/, '').split('-')[0]);
  return range.trim().split(/\s+/).every(rule => {
    const match = rule.match(/^(>=|<)(\d+(?:\.\d+){0,2})$/);
    if (!match) throw new Error('Faixa de Node não reconhecida em engines: ' + range);
    const order = compare(current, parts(match[2]));
    return match[1] === '<' ? order < 0 : order >= 0;
  });
}
function requireNode(version = process.version, env = process.env) {
  const range = require('../package.json').engines.node;
  if (env.UTAM_ALLOW_UNSUPPORTED_NODE === '1' || supported(version, range)) return;
  console.error('Node ' + version + ' fora da faixa suportada (' + range + '). Troque a versão do Node ou, ' +
    'ciente do risco, use UTAM_ALLOW_UNSUPPORTED_NODE=1.');
  process.exit(1);
}
module.exports = { supported, requireNode };
