// Runs in a child process: loads one spec the way the worker would and reports only a
// module that a project file asks for and Node cannot find. Nothing else is judged here.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const childProcess = require('node:child_process');
const { fileURLToPath, pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '..');

// Loading must not reach the org or the network. esbuild is what compiles TypeScript.
function isolate() {
  const refuse = () => { throw new Error('Indisponível na conferência de carga.'); };
  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    const original = childProcess[name];
    childProcess[name] = (command, ...rest) => /[\\/]esbuild(\.exe)?$/.test(String(command))
      ? original(command, ...rest) : refuse();
  }
  net.Socket.prototype.connect = refuse;
  globalThis.fetch = async () => refuse();
  for (const name of ['describe', 'xdescribe', 'fdescribe', 'it', 'xit', 'fit', 'beforeAll', 'afterAll', 'beforeEach', 'afterEach'])
    globalThis[name] = () => {};
}
function projectFile(file) {
  if (!file || !path.isAbsolute(file) || file.split(path.sep).includes('node_modules')) return false;
  return !distributed().has(file);
}
// Only the files the kit ships. A project may keep its own files in the same folders.
function distributed() {
  const kit = fs.realpathSync(root);
  const { files } = JSON.parse(fs.readFileSync(path.join(kit, 'kit-manifest.json'), 'utf8'));
  return new Set(Object.keys(files).map(file => path.join(kit, file)));
}
function missingModule(error) {
  if (!['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND'].includes(error?.code)) return null;
  const message = String(error.message).split('\n')[0];
  let by = error.requireStack?.[0] || / imported from (.+)$/.exec(message)?.[1];
  if (by?.startsWith('file:')) by = fileURLToPath(by);
  if (!projectFile(by)) return null;
  return { name: /Cannot find (?:module|package) '([^']+)'/.exec(message)?.[1] || 'um módulo', by };
}

async function main() {
  isolate();
  let missing = null;
  try { await import(pathToFileURL(process.argv[2])); }
  catch (error) { missing = missingModule(error); }
  if (missing) fs.writeSync(3, JSON.stringify(missing));
  process.exit(0);
}
main();
