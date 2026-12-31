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
// What a launcher killed before its own cleanup left: its profile and its runner's processes.
function sweep(stateDir, isAlive = alive, groups = {}) {
  let removed = 0, names = [];
  try { names = fs.readdirSync(folder(stateDir)); } catch { return 0; }
  for (const name of names) {
    const match = NAME.exec(name), group = GROUP.exec(name);
    if (match && Number(match[1]) !== process.pid && !isAlive(Number(match[1])) && remove(path.join(folder(stateDir), name))) removed++;
    if (group && Number(group[1]) !== process.pid && !isAlive(Number(group[1]))) {
      removed += endGroup(Number(group[2]), groups);
      unmark(path.join(folder(stateDir), name));
    }
  }
  return removed;
}
// The process group of a runner, so that a launcher killed by force does not leave ChromeDriver
// and workers running for hours. Only POSIX has process groups here.
const GROUP = /^group-(\d+)-(\d+)$/;
function mark(stateDir, groupId) {
  if (process.platform === 'win32' || !Number.isInteger(groupId)) return undefined;
  const file = path.join(folder(stateDir), 'group-' + process.pid + '-' + groupId);
  try { fs.mkdirSync(folder(stateDir), { recursive: true }); fs.writeFileSync(file, ''); return file; } catch { return undefined; }
}
function unmark(file) {
  if (file && GROUP.test(path.basename(file))) fs.rmSync(file, { force: true });
}
function members(groupId) {
  const result = require('node:child_process').spawnSync('ps', ['-axo', 'pid=,pgid=,command='], { encoding: 'utf8' });
  return String(result.stdout || '').split('\n').map(line => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(match => match && Number(match[2]) === groupId).map(match => ({ pid: Number(match[1]), command: match[3] }));
}
// Ends what is left of a dead launcher's runner: only ChromeDriver, the browser it opened and WDIO.
// A group id reused by an unrelated program is left alone.
function endGroup(groupId, { list = members, kill = process.kill } = {}) {
  const ours = list(groupId).filter(item => /chromedriver|chrome for testing|user-data-dir=\S*\.utam-state|@wdio|wdio\.js|wdio\.conf/i.test(item.command));
  for (const item of ours) { try { kill(item.pid, 'SIGTERM'); } catch { /* Already gone. */ } }
  return ours.length;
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

module.exports = { create, remove, sweep, args, mark, unmark, endGroup, NAME };
