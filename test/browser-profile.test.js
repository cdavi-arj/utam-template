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
