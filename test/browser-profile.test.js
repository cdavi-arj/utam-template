const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const profiles = require('../lib/browser-profile');

function state(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-profile-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, '.utam-state');
}

test('cria um perfil por execução em .utam-state/tmp e o remove', t => {
  const dir = profiles.create(state(t), 'abcdef0123456789abcdef01');
  assert.equal(path.basename(path.dirname(dir)), 'tmp');
  assert.ok(fs.statSync(dir).isDirectory());
  fs.writeFileSync(path.join(dir, 'Local State'), '{}');
  assert.deepEqual(profiles.args({ UTAM_CHROME_PROFILE: dir }), ['--user-data-dir=' + dir]);
  assert.equal(profiles.remove(dir), true);
  assert.equal(fs.existsSync(dir), false);
});
test('sem o launcher, o Chrome segue com o perfil padrão', () => {
  assert.deepEqual(profiles.args({}), []);
  assert.deepEqual(profiles.args({ UTAM_CHROME_PROFILE: '/home/someone' }), []);
});
test('remove só perfis do kit, sem seguir links', t => {
  const root = state(t), tmp = path.join(root, 'tmp'), outside = path.join(path.dirname(root), 'keep');
  fs.mkdirSync(tmp, { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'file'), 'x');
  const link = path.join(tmp, 'chrome-1-abcdef01');
  fs.symlinkSync(outside, link);
  assert.equal(profiles.remove(link), false);
  assert.equal(profiles.remove(outside), false);
  assert.ok(fs.existsSync(path.join(outside, 'file')));
});
test('a varredura remove perfis de launchers encerrados e mantém os vivos', t => {
  const root = state(t), tmp = path.join(root, 'tmp');
  for (const name of ['chrome-111-aaaaaaaa', 'chrome-222-bbbbbbbb', 'outra-coisa'])
    fs.mkdirSync(path.join(tmp, name), { recursive: true });
  assert.equal(profiles.sweep(root, pid => pid === 222), 1);
  assert.deepEqual(fs.readdirSync(tmp).sort(), ['chrome-222-bbbbbbbb', 'outra-coisa']);
});
test('marca o grupo do runner e o remove ao fim', t => {
  const root = state(t);
  const file = profiles.mark(root, 4242);
  if (process.platform === 'win32') return assert.equal(file, undefined);
  assert.ok(fs.existsSync(file));
  profiles.unmark(file);
  assert.equal(fs.existsSync(file), false);
});
test('a varredura encerra só ChromeDriver, Chrome do kit e WDIO de um launcher morto', t => {
  const root = state(t), tmp = path.join(root, 'tmp');
  fs.mkdirSync(tmp, { recursive: true });
  fs.writeFileSync(path.join(tmp, 'group-111-500'), '');
  fs.writeFileSync(path.join(tmp, 'group-222-600'), '');
  const killed = [];
  const list = group => group === 500 ? [
    { pid: 501, command: '/tmp/chromedriver/mac_arm/chromedriver --port=1' },
    { pid: 502, command: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --user-data-dir=/p/.utam-state/tmp/chrome-111-abcdef01' },
    { pid: 503, command: 'node /kit/node_modules/@wdio/local-runner/build/run.js' },
    { pid: 504, command: '/usr/bin/vim notas.txt' }] : [{ pid: 601, command: 'chromedriver' }];
  const removed = profiles.sweep(root, pid => pid === 222, { list, kill: pid => killed.push(pid) });
  assert.deepEqual(killed, [501, 502, 503]);
  assert.equal(removed, 3);
  assert.deepEqual(fs.readdirSync(tmp), ['group-222-600']);
});
test('um grupo reaproveitado por outro programa fica intacto', () => {
  const killed = [];
  assert.equal(profiles.endGroup(700, { list: () => [{ pid: 701, command: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' }], kill: pid => killed.push(pid) }), 0);
  assert.deepEqual(killed, []);
});
