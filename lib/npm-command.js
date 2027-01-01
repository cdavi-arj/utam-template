const path = require('node:path');

// On Windows npm is a .cmd file, which spawn refuses without a shell. Node runs its script.
function npmCommand(platform = process.platform, execPath = process.execPath) {
  return platform !== 'win32' ? ['npm', []]
    : [execPath, [path.join(path.dirname(execPath), 'node_modules/npm/bin/npm-cli.js')]];
}
module.exports = { npmCommand };
