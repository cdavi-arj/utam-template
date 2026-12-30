const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('../lib/build');
const { evaluate } = require('../lib/evaluate');
const { inspectSelectors } = require('../lib/selectors');
const { render } = require('../lib/html');
const { classify } = require('../lib/diagnostics');
const upgrade = require('../lib/upgrade');
const root = path.resolve(__dirname, '..');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'utam-kit-'));
test('avaliações cobrem perguntas prioritárias e decisões representativas', () => {
  const result = evaluate(path.join(root, 'examples/evaluations'));
  assert.equal(result.failed, 0, JSON.stringify(result.results));
  assert.ok(result.total >= 8);
});
test('geração aceita um plano completo, suporta dry run e é idempotente', () => {
  const destination = temp();
  const input = { scope: 'Conta', mode: 'generate', rules: [{ id: 'accountStatus', kind: 'text', action: 'abrir conta', expected: 'Ativa', authority: 'acceptance', source: 'AC-1', route: '/lightning/o/Account/list', selectors: { root: 'account-panel', content: 'account-status' } }] };
  const preview = build(input, {}, { destination, dryRun: true });
  assert.equal(fs.existsSync(path.join(destination, 'specs/accountStatus.spec.js')), false);
  assert.ok(preview.changes.includes('cases/accountStatus.json'));
  const written = build(input, {}, { destination });
  assert.equal(written.changes.length, preview.changes.length);
  assert.deepEqual(build(input, {}, { destination }).changes, []);
  assert.throws(() => build({ ...input, rules: [{ ...input.rules[0], expected: 'Inativa' }] }, {}, { destination }), /Catálogo já contém/);
});
test('geração bloqueia plano incompleto e conflito de IDs no catálogo', () => {
  const destination = temp();
  assert.throws(() => build({ scope: 'Conta', mode: 'generate', rules: [] }, {}, { destination }), /Plano incompleto/);
  const input = { scope: 'Conta', mode: 'generate', rules: [{ id: 'a', kind: 'text', action: 'abrir', expected: 'Ativa', authority: 'acceptance', source: 'AC-1', route: '/lightning/o/Account/list', selectors: { root: 'x', content: 'y' } }] };
  fs.writeFileSync(path.join(destination, 'scenarios.json'), JSON.stringify([{ id: 'a', kind: 'different' }]));
  assert.throws(() => build(input, {}, { destination }), /Catálogo já contém/);
});
test('lint de seletores relata fragilidade e HTML escapa conteúdo', () => {
  const dir = temp(); fs.writeFileSync(path.join(dir, 'one.utam.json'), JSON.stringify({ selector: { css: 'div > section > article > button > span' } }));
  assert.equal(inspectSelectors(dir).length, 1);
  const html = render({ status: '<script>', scenarios: [{ title: '<img onerror=x>', outcome: 'failed', error: '"&' }] });
  assert.equal(html.includes('<script>'), false); assert.ok(html.includes('&lt;script&gt;')); assert.ok(html.includes('&quot;&amp;'));
});
test('diagnóstico classifica por indícios e assume baixa confiança quando desconhecido', () => {
  assert.equal(classify('selector stale element').category, 'test');
  assert.equal(classify('session not created').category, 'infrastructure');
  assert.equal(classify('mystery').confidence, 'low');
});
test('upgrade calcula alteração, preserva conflito e restaura backup', () => {
  const source = temp(), target = temp();
  fs.writeFileSync(path.join(source, 'lib.js'), 'new'); fs.writeFileSync(path.join(target, 'lib.js'), 'old');
  const sourceFiles = { 'lib/file.js': require('node:crypto').createHash('sha256').update('new').digest('hex') };
  fs.mkdirSync(path.join(source, 'lib')); fs.writeFileSync(path.join(source, 'lib/file.js'), 'new');
  fs.mkdirSync(path.join(target, 'lib')); fs.writeFileSync(path.join(target, 'lib/file.js'), 'old');
  const oldHash = require('node:crypto').createHash('sha256').update('old').digest('hex');
  fs.writeFileSync(path.join(source, 'kit-manifest.json'), JSON.stringify({ version: '1.1.0', files: sourceFiles }));
  fs.writeFileSync(path.join(target, 'kit-manifest.json'), JSON.stringify({ version: '1.0.0', files: { 'lib/file.js': oldHash } }));
  const preview = upgrade.upgrade(source, target);
  assert.deepEqual(preview.changes, ['lib/file.js']);
  const applied = upgrade.upgrade(source, target, true);
  assert.equal(fs.readFileSync(path.join(target, 'lib/file.js'), 'utf8'), 'new');
  assert.ok(upgrade.rollback(target, applied.id).restored.includes('lib/file.js'));
  assert.equal(fs.readFileSync(path.join(target, 'lib/file.js'), 'utf8'), 'old');
});
test('upgrade recusa caminhos simbólicos e conflitos locais', () => {
  const source = temp(), target = temp(); fs.mkdirSync(path.join(source, 'lib')); fs.mkdirSync(path.join(target, 'lib'));
  fs.writeFileSync(path.join(source, 'lib/file.js'), 'new'); fs.writeFileSync(path.join(target, 'lib/file.js'), 'local');
  const h = data => require('node:crypto').createHash('sha256').update(data).digest('hex');
  fs.writeFileSync(path.join(source, 'kit-manifest.json'), JSON.stringify({ version: '1.1.0', files: { 'lib/file.js': h('new') } }));
  fs.writeFileSync(path.join(target, 'kit-manifest.json'), JSON.stringify({ version: '1.0.0', files: { 'lib/file.js': h('old') } }));
  assert.deepEqual(upgrade.upgrade(source, target).conflicts, ['lib/file.js']);
  assert.equal(upgrade.allowed('docs/demandas/personal.md'), false);
  const linkTarget = temp(); fs.symlinkSync(linkTarget, path.join(target, 'linked'), 'dir');
  assert.throws(() => upgrade.safeFile(target, 'linked/file.js'), /Caminho fora do kit|Links simbólicos/);
});
test('modelos usam bindings explícitos e recusam placeholders ausentes', () => {
  const { expand } = require('../lib/patterns');
  const pattern = expand('text', { element: 'status', expected: 'Ativa' });
  assert.equal(pattern.steps[0].expected, 'Ativa');
  assert.throws(() => expand('text', { element: 'status' }), /Binding ausente/);
});
test('cache de inspect invalida após mudança nos arquivos do projeto', () => {
  const { cachedInspect } = require('../lib/cache');
  const project = temp(); fs.writeFileSync(path.join(project, 'account.spec.js'), '');
  const first = cachedInspect(project, null, 10); const second = cachedInspect(project, null, 10);
  assert.equal(first.cacheHit, false); assert.equal(second.cacheHit, true);
  fs.writeFileSync(path.join(project, 'another.spec.js'), 'new');
  assert.equal(cachedInspect(project, null, 10).cacheHit, false);
});
test('mudanças Salesforce selecionam cenários mapeados e expõem arquivos sem vínculo', () => {
  const { execFileSync } = require('node:child_process'); const { changed } = require('../lib/changed');
  const project = temp();
  const put = (rel, data) => { const file = path.join(project, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };
  put('scenarios.json', JSON.stringify([
    { id: 'accountPanel', component: 'accountPanel', spec: 'specs/account.spec.js', dependencies: [] },
    { id: 'accountStatus', component: 'accountPanel', spec: 'specs/status.spec.js', dependencies: ['**/objects/Account/**'] }
  ]));
  for (const f of ['force-app/main/default/lwc/accountPanel/accountPanel.js','force-app/main/default/objects/Account/fields/Status__c.field-meta.xml','force-app/main/default/classes/Unknown.cls']) put(f, 'old');
  execFileSync('git', ['init', '-q'], { cwd: project });
  execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: project });
  execFileSync('git', ['config', 'user.name', 'UTAM tests'], { cwd: project });
  execFileSync('git', ['add', '.'], { cwd: project }); execFileSync('git', ['commit', '-qm', 'base'], { cwd: project });
  put('force-app/main/default/lwc/accountPanel/accountPanel.js', 'updated');
  put('force-app/main/default/objects/Account/fields/Status__c.field-meta.xml', 'updated');
  put('force-app/main/default/classes/Unknown.cls', 'updated');
  const impact = changed({ projectRoot: project, baseDir: project, scenarioCatalog: 'scenarios.json' });
  assert.deepEqual(impact.scenarios, ['accountPanel', 'accountStatus']);
  assert.equal(impact.complete, false);
  assert.ok(impact.unmapped.some(file => file.endsWith('Unknown.cls')));
});

test('upgrade bloqueia downgrade de versão', () => {
  const source = temp(), target = temp();
  fs.writeFileSync(path.join(source, 'kit-manifest.json'), JSON.stringify({ version: '1.0.0', files: {} }));
  fs.writeFileSync(path.join(target, 'kit-manifest.json'), JSON.stringify({ version: '2.0.0', files: {} }));
  assert.throws(() => upgrade.upgrade(source, target), /mais antiga/);
});
test('falha de gravação reverte arquivos já instalados e permite repetir a geração', () => {
  const destination = temp();
  const input = { scope: 'Conta', mode: 'generate', rules: [{ id: 'accountStatus', kind: 'text', action: 'abrir conta', expected: 'Ativa', authority: 'acceptance', source: 'AC-1', route: '/lightning/o/Account/list', selectors: { root: 'x', content: 'y' } }] };
  fs.writeFileSync(path.join(destination, 'scenarios.json'), '[]');
  const originalRename = fs.renameSync;
  fs.renameSync = function (from, to) {
    if (String(to) === path.join(destination, 'scenarios.json') && String(from).includes(path.join('new', 'scenarios.json'))) throw new Error('simulated disk error');
    return originalRename.call(fs, from, to);
  };
  try { assert.throws(() => build(input, {}, { destination }), /Geração revertida/); }
  finally { fs.renameSync = originalRename; }
  assert.equal(fs.existsSync(path.join(destination, 'src/accountStatus.utam.json')), false);
  assert.equal(fs.existsSync(path.join(destination, 'specs/accountStatus.spec.js')), false);
  assert.equal(fs.readFileSync(path.join(destination, 'scenarios.json'), 'utf8'), '[]');
  assert.deepEqual(build(input, {}, { destination }).changes.length, 4);
});
test('falha durante upgrade reverte todos os arquivos e preserva backup', () => {
  const source = temp(), target = temp(); const crypto = require('node:crypto');
  const hash = data => crypto.createHash('sha256').update(data).digest('hex');
  fs.mkdirSync(path.join(source, 'lib')); fs.mkdirSync(path.join(target, 'lib'));
  for (const [name, data] of [['a.js', 'new-a'], ['b.js', 'new-b']]) fs.writeFileSync(path.join(source, 'lib', name), data);
  for (const [name, data] of [['a.js', 'old-a'], ['b.js', 'old-b']]) fs.writeFileSync(path.join(target, 'lib', name), data);
  const incoming = { 'lib/a.js': hash('new-a'), 'lib/b.js': hash('new-b') };
  const baseline = { 'lib/a.js': hash('old-a'), 'lib/b.js': hash('old-b') };
  fs.writeFileSync(path.join(source, 'kit-manifest.json'), JSON.stringify({ version: '1.1.0', files: incoming }));
  fs.writeFileSync(path.join(target, 'kit-manifest.json'), JSON.stringify({ version: '1.0.0', files: baseline }));
  const originalRename = fs.renameSync;
  fs.renameSync = function (from, to) {
    if (String(to) === path.join(target, 'lib/b.js')) throw new Error('simulated update error');
    return originalRename.call(fs, from, to);
  };
  let thrown;
  try { upgrade.upgrade(source, target, true); } catch (error) { thrown = error; }
  finally { fs.renameSync = originalRename; }
  assert.match(thrown?.message || '', /Atualização revertida/);
  assert.equal(fs.readFileSync(path.join(target, 'lib/a.js'), 'utf8'), 'old-a');
  assert.equal(fs.readFileSync(path.join(target, 'lib/b.js'), 'utf8'), 'old-b');
  assert.equal(JSON.parse(fs.readFileSync(path.join(target, 'kit-manifest.json'), 'utf8')).version, '1.0.0');
  const match = thrown?.message.match(/Backup ([a-f0-9]{24})/);
  assert.ok(match);
  assert.ok(upgrade.rollback(target, match[1]).restored.includes('lib/a.js'));
});

test('upgrade adiciona arquivo novo e rollback o remove', () => {
  const source = temp(), target = temp();
  fs.mkdirSync(path.join(source, 'lib')); fs.writeFileSync(path.join(source, 'lib/new.js'), 'new');
  fs.writeFileSync(path.join(source, 'kit-manifest.json'), JSON.stringify({ version: '1.1.0', files: { 'lib/new.js': require('node:crypto').createHash('sha256').update('new').digest('hex') } }));
  fs.writeFileSync(path.join(target, 'kit-manifest.json'), JSON.stringify({ version: '1.0.0', files: {} }));
  const applied = upgrade.upgrade(source, target, true);
  assert.equal(fs.readFileSync(path.join(target, 'lib/new.js'), 'utf8'), 'new');
  upgrade.rollback(target, applied.id);
  assert.equal(fs.existsSync(path.join(target, 'lib/new.js')), false);
});

test('upgrade preserva o catálogo de cenários que pertence ao projeto', () => {
  const source = temp(), target = temp();
  fs.mkdirSync(path.join(source, 'lib'));
  fs.mkdirSync(path.join(target, 'lib'));
  fs.writeFileSync(path.join(source, 'lib/kit.js'), 'novo');
  fs.writeFileSync(path.join(target, 'lib/kit.js'), 'antigo');
  const hash = data => require('node:crypto').createHash('sha256').update(data).digest('hex');
  const catalog = '[{"id":"projectScenario"}]\n';
  fs.writeFileSync(path.join(target, 'scenarios.json'), catalog);
  fs.writeFileSync(path.join(source, 'kit-manifest.json'), JSON.stringify({
    version: '1.2.0', files: { 'lib/kit.js': hash('novo') }
  }));
  fs.writeFileSync(path.join(target, 'kit-manifest.json'), JSON.stringify({
    version: '1.1.0', files: { 'lib/kit.js': hash('antigo'), 'scenarios.json': hash(catalog) }
  }));
  assert.equal(upgrade.allowed('scenarios.json'), false);
  assert.equal(upgrade.allowed('fixtures/custom.js'), false);
  const preview = upgrade.upgrade(source, target);
  assert.deepEqual(preview.changes, ['lib/kit.js']);
  assert.ok(preview.removed.includes('scenarios.json'));
  const applied = upgrade.upgrade(source, target, true);
  assert.equal(fs.readFileSync(path.join(target, 'scenarios.json'), 'utf8'), catalog);
  assert.equal(fs.readFileSync(path.join(target, 'lib/kit.js'), 'utf8'), 'novo');
  upgrade.rollback(target, applied.id);
  assert.equal(fs.readFileSync(path.join(target, 'scenarios.json'), 'utf8'), catalog);
});
