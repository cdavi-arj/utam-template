// A browser profile of its own for each run, inside .utam-state/tmp. ChromeDriver leaves its
// temporary profile behind whenever a session is ended by force, and those add up to gigabytes.
const fs = require('node:fs');
const path = require('node:path');

const NAME = /^chrome-(\d+)-([a-f0-9]{8,})$/;

function folder(stateDir) {
  return path.join(stateDir, 'tmp');
}
function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}
// Removes only a profile of this kit: a directory named by NAME, right inside tmp, not a link.
function remove(dir) {
  const parent = path.dirname(dir);
  if (path.basename(parent) !== 'tmp' || !NAME.test(path.basename(dir))) return false;
  let stat;
  try { stat = fs.lstatSync(dir); } catch { return false; }
  if (!stat.isDirectory()) return false;
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); return true; } catch { return false; }
}
// Profiles whose launcher has ended: a run killed before it could remove its own.
function sweep(stateDir, isAlive = alive) {
  let removed = 0, names = [];
  try { names = fs.readdirSync(folder(stateDir)); } catch { return 0; }
  for (const name of names) {
    const match = NAME.exec(name);
    if (match && Number(match[1]) !== process.pid && !isAlive(Number(match[1])) && remove(path.join(folder(stateDir), name))) removed++;
  }
  return removed;
}
function create(stateDir, run) {
  sweep(stateDir);
  const dir = path.join(folder(stateDir), 'chrome-' + process.pid + '-' + run);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
// The Chrome arguments for a profile given by the launcher; none when wdio runs on its own.
function args(env = process.env) {
  const dir = env.UTAM_CHROME_PROFILE;
  return dir && NAME.test(path.basename(dir)) ? ['--user-data-dir=' + dir] : [];
}

module.exports = { create, remove, sweep, args, NAME };
