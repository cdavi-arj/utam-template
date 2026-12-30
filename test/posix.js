const path = require('node:path');
// The simulated Salesforce CLI is a script started by its shebang. Windows only starts an
// executable named sf there, so the tests that need it are skipped on that platform.
module.exports = t => {
  if (process.platform !== 'win32') return;
  const reason = 'O sf simulado é um script POSIX';
  t.skip(reason);
  // node:test reports a skipped test as skipped even though its body ends here.
  throw new Error(reason);
};
// Every Node process of the test answers the simulated org through fake-fetch.js.
module.exports.restStub = '--require=' + JSON.stringify(path.join(__dirname, 'fake-fetch.js'));
