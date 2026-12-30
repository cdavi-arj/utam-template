const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function validRun(run) {
  return typeof run === 'string' && /^[a-f0-9]{24}$/.test(run);
}

// Only a new run replaces the pointer. A late finish updates its own file
// atomically, even when another launcher has already claimed latest.json.
function publish(dir, state, start = false) {
  if (!validRun(state.run)) throw new Error('Identificador de execução UTAM inválido.');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = state.run + '.json';
  const latest = path.join(dir, 'latest.json');
  const temp = path.join(dir, randomUUID() + '.tmp');
  try {
    fs.writeFileSync(temp, JSON.stringify(state, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, path.join(dir, file));
    if (start) {
      fs.symlinkSync(file, temp, 'file');
      fs.renameSync(temp, latest);
    } else {
      // Legacy runners may call finish without begin.
      try { fs.symlinkSync(file, latest, 'file'); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

module.exports = { publish, validRun };
