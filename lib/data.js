const fs = require('node:fs');
function data() {
  if (!process.env.UTAM_FIXTURE_FILE) throw new Error('Esta execução não possui massa gerenciada.');
  return JSON.parse(fs.readFileSync(process.env.UTAM_FIXTURE_FILE, 'utf8'));
}
function route(pattern) {
  return pattern.replace(/\{\{([a-zA-Z][a-zA-Z0-9]*)\}\}/g, (_, key) => {
    const value = data()[key];
    if (typeof value !== 'string' || !/^[a-zA-Z0-9]{15,18}$/.test(value))
      throw new Error('ID de fixture inválido: ' + key);
    return value;
  });
}
module.exports = { data, route };
