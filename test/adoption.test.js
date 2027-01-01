const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// Evidence is on by default outside CI; these tests count browser calls, so they turn it off.
process.env.UTAM_EVIDENCE = '0';
const { spawnSync, execFileSync } = require('node:child_process');
const { manifest, hash } = require('../lib/upgrade');
const { supported } = require('../lib/node-version');
const { changed } = require('../lib/changed');
const { check } = require('../lib/check');
const root = path.resolve(__dirname, '..');
const APP = '06m000000000001AAA';

function temp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'utam-adoption-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function put(dir, rel, value) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
}
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
// A copy whose manifest always matches, even while the kit itself is being edited.
function seal(dir, version) {
  const files = Object.keys(read(path.join(root, 'kit-manifest.json')).files).filter(rel => fs.existsSync(path.join(dir, rel)));
  put(dir, 'kit-manifest.json', manifest(dir, files, version || read(path.join(dir, 'package.json')).version));
}
function kit(dir, version) {
  for (const rel of [...Object.keys(read(path.join(root, 'kit-manifest.json')).files)]) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.copyFileSync(path.join(root, rel), path.join(dir, rel));
  }
  fs.symlinkSync(fs.realpathSync(path.join(root, 'node_modules')), path.join(dir, 'node_modules'), 'dir');
  seal(dir, version);
  return dir;
}
function cli(dir, args, env = {}, node = []) {
  const clean = { ...process.env, UTAM_DISABLE_METRICS: '1' };
  for (const key of ['UTAM_PROJECT_CONFIG', 'SF_ORG_ALIAS', 'UTAM_ALLOW_UNSUPPORTED_NODE']) delete clean[key];
  const result = spawnSync(process.execPath, [...node, path.join(dir, 'bin/utam-kit.js'), ...args], { cwd: dir, env: { ...clean, ...env }, encoding: 'utf8' });
  return { ...result, json: () => JSON.parse(result.stdout) };
}
function scenario(dir, id, fields = {}) {
  put(dir, 'cases/' + id + '.json', { route: '/lightning/app/{{config.salesApp}}', kind: 'text', writes: false,
    steps: [{ action: 'text', element: 'getContent', expected: 'Contas' }], ...fields });
  put(dir, 'specs/' + id + '.spec.js', fs.readFileSync(path.join(root, 'templates/scenario.spec.js'), 'utf8')
    .replaceAll('__NAME__', JSON.stringify(id)).replaceAll('__PAGE__', '"../pageObjects/home"')
    .replaceAll('__CASE__', JSON.stringify('../cases/' + id + '.json')).replaceAll('__TITLE__', JSON.stringify(id)));
  return { id, component: 'home', kind: 'text', expected: 'Contas', spec: 'specs/' + id + '.spec.js', suite: 'regression',
    writes: false, dependencies: ['cases/' + id + '.json', 'src/home.utam.json'] };
}
function workspace(t) {
  const dir = temp(t), consumer = path.join(dir, 'consumer');
  put(consumer, 'src/home.utam.json', { root: true, selector: { css: 'main' }, elements: [
    { name: 'content', selector: { css: 'h1' }, type: ['actionable'], public: true }] });
  put(consumer, 'scenarios.json', [scenario(consumer, 'home'),
    scenario(consumer, 'later', { pending: 'Falta massa.' })]);
  put(consumer, 'support/observer.js', 'module.exports = {};\n');
  put(consumer, 'support/private.local.json', {});
  put(consumer, 'cases/.DS_Store', 'x');
  put(dir, 'base.json', { appObserver: './support/observer.js', orgAlias: 'base' });
  put(dir, 'local.json', { orgAlias: 'fake', routeParams: { salesApp: APP } });
  const source = kit(path.join(dir, 'kit'));
  const args = (...extra) => ['assemble', '--consumer', consumer, '--dest', path.join(dir, 'out'), '--reuse-deps',
    '--include', 'cases,specs,src,scenarios.json,support', '--config', path.join(dir, 'base.json'), '--config', path.join(dir, 'local.json'), ...extra];
  return { dir, consumer, source, out: path.join(dir, 'out'), args };
}

test('assemble monta consumidor separado, compila, confere e registra a origem', t => {
  const { dir, consumer, source, out, args } = workspace(t);
  for (const command of [['init', '-q'], ['add', '.'], ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'base']])
    execFileSync('git', command, { cwd: consumer });
  const run = cli(source, args());
  assert.equal(run.status, 0, run.stderr + run.stdout);
  const result = run.json();
  assert.deepEqual(result.pageObjects, ['pageObjects/home.js']);
  assert.deepEqual(result.selected, ['home', 'later']);
  assert.deepEqual(result.pendentes, { later: 'Falta massa.' });
  assert.equal(result.check.valid, true);
  const config = path.join(out, 'utam.project.json');
  // Windows has no POSIX permission bits.
  if (process.platform !== 'win32') assert.equal(fs.statSync(config).mode & 0o777, 0o600);
  assert.equal(read(config).orgAlias, 'fake');
  assert.equal(read(config).appObserver, './support/observer.js');
  assert.equal(read(config).allowUiWrites, false);
  for (const rel of ['cases/.DS_Store', 'support/private.local.json']) assert.equal(fs.existsSync(path.join(out, rel)), false, rel);
  const origin = read(path.join(out, '.utam-kit-origin.json'));
  assert.deepEqual(origin, result.origin);
  assert.equal(origin.manifestSha256, hash(fs.readFileSync(path.join(source, 'kit-manifest.json'))));
  assert.equal(origin.commit, null);
  assert.match(origin.consumerCommit, /^[a-f0-9]{40}$/);
  assert.equal(origin.consumerClean, true);
  assert.equal(origin.consumer, consumer);
  const identity = cli(out, ['version']);
  assert.equal(identity.status, 0, identity.stderr);
  const { consumerFiles, compiledFiles, ...summary } = origin;
  assert.deepEqual(identity.json().origin, summary);
  assert.equal(identity.json().consumerFiles, 'ok');
  assert.equal(identity.json().originMatches, true);
  // The assembled spec loads the kit, the case and the compiled Page Object.
  const load = 'global.describe=(n,f)=>f();global.it=()=>{};require(' + JSON.stringify(path.join(out, 'specs/home.spec.js')) + ')';
  assert.equal(spawnSync(process.execPath, ['-e', load], { cwd: dir, encoding: 'utf8' }).stderr, '');
  assert.match(cli(source, args()).stderr, /pasta vazia/);
});

test('check só reprova dependência do kit ou do consumidor que não resolve', t => {
  const { consumer } = workspace(t);
  const items = read(path.join(consumer, 'scenarios.json'));
  const problems = dependency => {
    put(consumer, 'scenarios.json', [{ ...items[0], dependencies: [dependency] }]);
    return check({ baseDir: consumer, projectRoot: consumer, scenarioCatalog: 'scenarios.json' })
      .scenarios[0].problems.filter(problem => problem.type === 'dependency');
  };
  for (const dependency of ['**/objects/Account/**', 'force-app/main/default/lwc/home/home.js',
    'src/main/default/classes/Home.cls', './cases//home.json']) assert.deepEqual(problems(dependency), [], dependency);
  for (const dependency of ['cases/gone.json', 'src/gone.utam.json', '.utam-kit/cases/home.json',
    './.utam-kit/cases/home.json', 'support/../.utam-kit//src/home.utam.json', '.utam-kit\\cases\\home.json',
    'tools/kit-renomeado/cases/home.json', path.basename(consumer) + '/specs/gone.spec.js'])
    assert.match(problems(dependency)[0]?.message || '', /Dependência sem arquivo correspondente/, dependency);
});

test('assemble recusa o prefixo do kit embutido antes de publicar, mesmo escrito de outra forma', t => {
  const { consumer, source, out, args } = workspace(t);
  const items = read(path.join(consumer, 'scenarios.json'));
  // "kit" é a pasta do kit de origem neste teste.
  for (const dependency of ['.utam-kit/cases/home.json', './.utam-kit/cases/home.json',
    'kit/specs/gone.spec.js', 'tools/kit-renomeado/src/home.utam.json']) {
    put(consumer, 'scenarios.json', [{ ...items[0], dependencies: [dependency] }, items[1]]);
    const run = cli(source, args());
    assert.equal(run.status, 1, dependency);
    assert.match(run.stderr, /Dependência do layout embutido.*Reescreva dependencies/, dependency);
    assert.equal(fs.existsSync(out), false);
  }
});

test('assemble aceita glob sem correspondência e dependência da aplicação fora da cópia', t => {
  const { dir, consumer, source, out, args } = workspace(t);
  const items = read(path.join(consumer, 'scenarios.json'));
  items[0].dependencies.push('**/objects/Account/**', 'force-app/main/default/lwc/home/home.js');
  put(consumer, 'scenarios.json', items);
  put(consumer, 'force-app/main/default/lwc/home/home.js', '');
  put(dir, 'root.json', { projectRoot: '..' });
  const run = cli(source, args('--config', path.join(dir, 'root.json')));
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal(run.json().check.valid, true);
  assert.equal(fs.existsSync(path.join(out, 'force-app')), false);
});

test('assemble recusa destino, sobrescrita, origem divergente e rota inválida sem deixar cópia', t => {
  const { dir, consumer, source, out, args } = workspace(t);
  const refuse = (pattern, extra = []) => {
    const run = cli(source, args(...extra));
    assert.equal(run.status, 1, run.stdout);
    assert.match(run.stderr, pattern);
    assert.equal(fs.existsSync(out), false);
  };
  const to = dest => { const list = args(); list[list.indexOf('--dest') + 1] = dest; return cli(source, list); };
  assert.match(to(path.join(consumer, 'out')).stderr, /fora do consumidor/);
  assert.match(to(path.join(source, 'out')).stderr, /fora do kit/);
  fs.symlinkSync(consumer, path.join(dir, 'link'));
  assert.match(to(path.join(dir, 'link/out')).stderr, /fora do consumidor/);

  put(dir, 'bad.json', { routeParams: { salesApp: '001000000000001AAA' } });
  refuse(/ID de app inválido na rota de home/, ['--config', path.join(dir, 'bad.json')]);
  put(dir, 'bad.json', { appObserver: './outro/observer.js' });
  refuse(/appObserver não está entre os arquivos copiados/, ['--config', path.join(dir, 'bad.json')]);

  refuse(/Configuração não encontrada: .*falta\.local\.json\. Crie o arquivo/, ['--config', path.join(dir, 'falta.local.json')]);
  refuse(/Configuração não encontrada/, ['--config', dir]);

  put(consumer, 'support/link.js', ''); fs.rmSync(path.join(consumer, 'support/link.js'));
  fs.symlinkSync(path.join(dir, 'local.json'), path.join(consumer, 'support/link.js'));
  refuse(/Links simbólicos/);
  fs.rmSync(path.join(consumer, 'support/link.js'));

  const include = names => { const list = args(); list[list.indexOf('--include') + 1] = names; return cli(source, list); };
  put(consumer, 'lib/data.js', 'module.exports = {};');
  assert.match(include('cases,specs,src,scenarios.json,support,lib').stderr, /substituiria arquivos do kit: lib\/data\.js/);
  assert.match(include('../kit').stderr, /inválido em --include/);
  assert.match(include('ausente').stderr, /não encontrado no consumidor/);
  assert.equal(fs.existsSync(out), false);

  fs.appendFileSync(path.join(source, 'lib/data.js'), '\n// local\n');
  refuse(/divergem do manifesto: lib\/data\.js/);
});

test('assemble desfaz a cópia quando a compilação falha e acusa case inválido com rc 1', t => {
  const { consumer, source, out, args } = workspace(t);
  const page = fs.readFileSync(path.join(consumer, 'src/home.utam.json'), 'utf8');
  put(consumer, 'src/home.utam.json', { root: true, elements: 'inválido' });
  fs.mkdirSync(out);
  const failed = cli(source, args());
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Montagem desfeita/);
  assert.deepEqual(fs.readdirSync(out), []);
  put(consumer, 'src/home.utam.json', page);
  scenario(consumer, 'home', { steps: [{ action: 'text', element: 'getContent', expected: 'Outro' }] });
  const invalid = cli(source, args());
  assert.equal(invalid.status, 1);
  assert.deepEqual(invalid.json().check.invalid, ['home']);
});

test('origem prova arquivos e configurações do consumidor sem Git e version confere a cópia', t => {
  const { dir, consumer, source, out, args } = workspace(t);
  const run = cli(source, args());
  assert.equal(run.status, 0, run.stderr);
  const origin = read(path.join(out, '.utam-kit-origin.json'));
  assert.equal(origin.consumerCommit, null);
  assert.equal(origin.consumerClean, null);
  const files = ['cases/home.json', 'cases/later.json', 'scenarios.json', 'specs/home.spec.js', 'specs/later.spec.js', 'src/home.utam.json', 'support/observer.js'];
  const lines = files.map(rel => hash(fs.readFileSync(path.join(consumer, rel))) + '  ' + rel + '\n').join('');
  assert.deepEqual(Object.keys(origin.consumerFiles), files);
  assert.equal(origin.consumerSha256, hash(lines));
  assert.deepEqual(origin.configs, ['base.json', 'local.json'].map(name => ({ path: path.join(dir, name), sha256: hash(fs.readFileSync(path.join(dir, name))) })));
  assert.equal(JSON.stringify(origin).includes(APP), false);
  assert.equal(cli(out, ['version']).json().origin.consumerSha256, origin.consumerSha256);

  const expect = modified => {
    const version = cli(out, ['version']);
    assert.equal(version.status, 1);
    assert.equal(version.json().files, 'ok');
    assert.deepEqual(version.json().modifiedConsumer, modified);
  };
  put(out, 'cases/home.json', '{}'); expect(['cases/home.json']);
  fs.copyFileSync(path.join(consumer, 'cases/home.json'), path.join(out, 'cases/home.json'));
  assert.equal(cli(out, ['version']).status, 0);
  put(out, 'specs/extra.spec.js', ''); expect(['specs/extra.spec.js']);
  fs.rmSync(path.join(out, 'specs/extra.spec.js'));
  fs.rmSync(path.join(out, 'support/observer.js')); expect(['support/observer.js']);
  fs.copyFileSync(path.join(consumer, 'support/observer.js'), path.join(out, 'support/observer.js'));
  put(out, 'utam.project.json', {}); expect(['utam.project.json']);
});

test('version acusa Page Object compilado alterado, removido ou acrescentado', t => {
  const { source, out, args } = workspace(t);
  const run = cli(source, args());
  assert.equal(run.status, 0, run.stderr);
  const page = path.join(out, 'pageObjects/home.js'), original = fs.readFileSync(page);
  assert.equal(run.json().origin.compiledFiles['pageObjects/home.js'], hash(original));
  assert.equal(cli(out, ['version']).json().compiledPageObjects, 'ok');
  const expect = modified => {
    const version = cli(out, ['version']);
    assert.equal(version.status, 1);
    assert.equal(version.json().files, 'ok');
    assert.equal(version.json().consumerFiles, 'ok');
    assert.equal(version.json().compiledPageObjects, 'modified');
    assert.deepEqual(version.json().modifiedPageObjects, modified);
    assert.match(version.json().hint, /monte de novo com assemble/);
  };
  fs.appendFileSync(page, '\n// alterado\n'); expect(['pageObjects/home.js']);
  fs.rmSync(page); expect(['pageObjects/home.js']);
  fs.writeFileSync(page, original);
  put(out, 'pageObjects/extra.js', ''); expect(['pageObjects/extra.js']);
  fs.rmSync(path.join(out, 'pageObjects/extra.js'));
  assert.equal(cli(out, ['version']).status, 0);
});

test('assemble não copia ambiente, chaves nem estado local e lista o que excluiu', t => {
  const { dir, consumer, source, out, args } = workspace(t);
  const secrets = ['cases/.env', 'src/.env.local', 'support/.ENV.production', 'support/certs/server.pem', 'support/certs/server.KEY',
    'support/certs/client.p12', 'support/id_rsa', 'support/.netrc',
    'cases/.npmrc', 'support/.yarnrc', 'support/sub/.yarnrc.yml', 'support/.pypirc'];
  const silent = ['support/node_modules/x/index.js', 'support/.utam-state/run.json'];
  for (const file of [...secrets, ...silent]) put(consumer, file, 'SEGREDO');
  put(consumer, 'support/.env.example', 'NOME=\n');
  put(consumer, 'support/keyboard.js', '');
  // A configuration given by --config is merged even when its name is excluded from the copy.
  put(consumer, 'support/.env.json', { orgAlias: 'explicito' });
  const run = cli(source, args('--config', path.join(consumer, 'support/.env.json')));
  assert.equal(run.status, 0, run.stderr);
  const excluded = [...secrets, 'support/.env.json', 'support/private.local.json'];
  assert.deepEqual(run.json().excluded, excluded.sort());
  for (const file of [...excluded, ...silent]) {
    assert.equal(fs.existsSync(path.join(out, file)), false, file);
    assert.equal(Object.hasOwn(run.json().origin.consumerFiles, file), false, file);
  }
  for (const file of ['support/.env.example', 'support/keyboard.js']) assert.ok(fs.existsSync(path.join(out, file)), file);
  assert.equal(read(path.join(out, 'utam.project.json')).orgAlias, 'explicito');
  assert.equal(fs.readFileSync(path.join(out, '.npmrc'), 'utf8'), fs.readFileSync(path.join(source, '.npmrc'), 'utf8'));
});

test('rollback repetido informa que nada mudou e volta a restaurar após nova aplicação', t => {
  const dir = temp(t), source = kit(path.join(dir, 'new'), '9.0.0'), target = kit(path.join(dir, 'old'), '1.0.0');
  put(target, 'scenarios.json', []);
  put(target, 'docs/intake.md', 'versão antiga\n'); seal(target, '1.0.0');
  const apply = () => cli(source, ['upgrade', '--target', target, '--apply']).json().id;
  const id = apply(), rollback = () => cli(source, ['upgrade', '--target', target, '--rollback', id]);
  assert.deepEqual(rollback().json().restored, ['docs/intake.md', 'kit-manifest.json']);
  const again = rollback();
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(again.json().restored, []);
  assert.equal(again.json().alreadyRestored, true);
  assert.match(again.json().message, /Nada foi alterado/);
  apply();
  assert.deepEqual(rollback().json().restored, ['docs/intake.md', 'kit-manifest.json']);
});

test('origem não declara limpo o consumidor com arquivo copiado ignorado pelo Git', t => {
  const { consumer, source, out, args } = workspace(t);
  const git = (...command) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...command], { cwd: consumer });
  put(consumer, '.gitignore', 'cases/\n.DS_Store\n*.local.json\n');
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'base');
  const clean = () => {
    fs.rmSync(out, { recursive: true, force: true });
    const run = cli(source, args());
    assert.equal(run.status, 0, run.stderr);
    return run.json().origin.consumerClean;
  };
  assert.equal(clean(), false);
  put(consumer, '.gitignore', '.DS_Store\n*.local.json\n');
  assert.equal(clean(), false);
  git('add', '.'); git('commit', '-qm', 'cases');
  assert.equal(clean(), true);
});

test('assemble recusa link em qualquer parte do include e destino que é link', t => {
  const { dir, consumer, source, out, args } = workspace(t);
  put(dir, 'fora/deep/x.js', 'segredo');
  fs.symlinkSync(path.join(dir, 'fora'), path.join(consumer, 'lnk'));
  for (const name of ['lnk', 'lnk/deep', 'lnk/deep/x.js', './lnk//deep/']) {
    const list = args(); list[list.indexOf('--include') + 1] += ',' + name;
    const run = cli(source, list);
    assert.equal(run.status, 1, name);
    assert.match(run.stderr, /Links simbólicos não são copiados: lnk/);
    assert.equal(fs.existsSync(out), false);
  }
  const vazio = path.join(dir, 'vazio'); fs.mkdirSync(vazio);
  for (const target of [path.join(dir, 'ausente'), vazio]) {
    fs.symlinkSync(target, out);
    const run = cli(source, args());
    assert.equal(run.status, 1);
    assert.match(run.stderr, /destino não pode ser um link/);
    assert.equal(fs.readlinkSync(out), target);
    fs.rmSync(out);
  }
  assert.deepEqual(fs.readdirSync(vazio), []);
  fs.symlinkSync(path.join(dir, 'ausente'), out);
  const list = args(); list[list.indexOf('--dest') + 1] = path.join(out, 'sub');
  assert.match(cli(source, list).stderr, /Link simbólico pendente/);
  assert.equal(fs.readlinkSync(out), path.join(dir, 'ausente'));
});

test('assemble normaliza projectRoot que sairia da cópia e preserva o que fica dentro', t => {
  const { dir, source, out, args } = workspace(t);
  for (const [configured, used] of [['..', '.'], ['./support/../../app', '.'], ['./support', './support']]) {
    put(dir, 'root.json', { projectRoot: configured });
    const run = cli(source, args('--config', path.join(dir, 'root.json')));
    assert.equal(run.status, 0, run.stderr);
    assert.equal(read(path.join(out, 'utam.project.json')).projectRoot, used);
    assert.deepEqual(run.json().origin.projectRoot, used === '.' ? { configured, used } : undefined);
    fs.rmSync(out, { recursive: true });
  }
});

test('upgrade com .npmrc próprio acusa conflito sem alterar e segue depois de movê-lo', t => {
  const dir = temp(t), source = kit(path.join(dir, 'new'), '9.0.0'), target = kit(path.join(dir, 'old'), '1.0.0');
  put(target, 'scenarios.json', []);
  const older = read(path.join(target, 'kit-manifest.json'));
  delete older.files['.npmrc'];
  put(target, 'kit-manifest.json', older);
  put(target, '.npmrc', 'registry=https://registry.example.invalid/\n');
  const conflict = cli(source, ['upgrade', '--target', target, '--apply']);
  assert.equal(conflict.status, 1);
  assert.deepEqual(conflict.json().conflicts, ['.npmrc']);
  assert.match(fs.readFileSync(path.join(target, '.npmrc'), 'utf8'), /registry\.example/);
  fs.rmSync(path.join(target, '.npmrc'));
  const applied = cli(source, ['upgrade', '--target', target, '--apply']);
  assert.equal(applied.status, 0, applied.stderr + applied.stdout);
  assert.equal(fs.readFileSync(path.join(target, '.npmrc'), 'utf8'), 'engine-strict=true\n');
});

test('check aponta case, rota, spec e Page Object sem acessar a org', t => {
  const dir = kit(temp(t));
  const items = ['good', 'route', 'spec', 'page'].map(id => scenario(dir, id));
  put(dir, 'src/home.utam.json', {});
  put(dir, 'pageObjects/home.js', '');
  put(dir, 'cases/route.json', { ...read(path.join(dir, 'cases/route.json')), route: '/lightning/app/{{config.missing}}' });
  fs.rmSync(path.join(dir, 'specs/spec.spec.js'));
  items[3].dependencies.push('src/other.utam.json');
  put(dir, 'scenarios.json', items);
  put(dir, 'utam.project.json', { suites: { regression: ['specs/*.spec.js'] }, routeParams: { salesApp: APP } });
  const run = cli(dir, ['check'], { PATH: '' });
  assert.equal(run.status, 1, run.stderr);
  const result = run.json();
  assert.deepEqual(result.invalid, ['route', 'spec', 'page']);
  assert.deepEqual(result.scenarios.map(item => item.problems.map(problem => problem.type)), [[], ['case'], ['spec'], ['pageObject', 'dependency']]);
  put(dir, 'scenarios.json', [items[0]]);
  assert.equal(cli(dir, ['check']).status, 0);
  put(dir, 'scenarios.json', [items[0], items[0]]);
  assert.equal(cli(dir, ['check']).status, 1);
  fs.rmSync(path.join(dir, 'scenarios.json'));
  assert.match(cli(dir, ['check']).stderr, /Catálogo não encontrado/);
});

test('version identifica o manifesto e acusa arquivo modificado ou ausente', t => {
  const dir = kit(temp(t));
  const clean = cli(dir, ['version']);
  assert.equal(clean.status, 0, clean.stderr);
  assert.deepEqual(clean.json(), { version: require('../package.json').version,
    manifestSha256: hash(fs.readFileSync(path.join(dir, 'kit-manifest.json'))), files: 'ok', origin: null });
  fs.appendFileSync(path.join(dir, 'lib/data.js'), '\n');
  fs.rmSync(path.join(dir, 'PROMPT.md'));
  const modified = cli(dir, ['version']);
  assert.equal(modified.status, 1);
  assert.equal(modified.json().files, 'modified');
  assert.deepEqual(modified.json().modified.sort(), ['PROMPT.md', 'lib/data.js']);
});

test('upgrade recusa downgrade e mesma versão divergente, e conflito termina com rc 1', t => {
  const dir = temp(t), older = kit(path.join(dir, 'older'), '1.0.0'), newer = kit(path.join(dir, 'newer'), '9.0.0');
  const before = fs.readFileSync(path.join(newer, 'kit-manifest.json'), 'utf8');
  const down = cli(older, ['upgrade', '--target', newer, '--apply']);
  assert.equal(down.status, 1);
  assert.match(down.stderr, /mais antiga.*Origem .*older \(1\.0\.0\), alvo .*newer \(9\.0\.0\)/);
  assert.equal(fs.readFileSync(path.join(newer, 'kit-manifest.json'), 'utf8'), before);
  const allowed = cli(older, ['upgrade', '--target', newer, '--allow-downgrade']);
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.deepEqual(allowed.json().source, { path: older, version: '1.0.0' });
  assert.deepEqual(allowed.json().target, { path: newer, version: '9.0.0' });

  put(older, 'docs/intake.md', 'versão antiga\n'); seal(older, '9.0.0');
  assert.match(cli(newer, ['upgrade', '--target', older]).stderr, /mesma versão com manifestos diferentes/);

  seal(older, '1.0.0'); put(older, 'docs/intake.md', 'edição local\n');
  const preview = cli(newer, ['upgrade', '--target', older]);
  assert.equal(preview.status, 0, preview.stderr);
  const conflict = cli(newer, ['upgrade', '--target', older, '--apply']);
  assert.equal(conflict.status, 1);
  assert.equal(conflict.json().applied, false);
  assert.deepEqual(conflict.json().conflicts, ['docs/intake.md']);
});

test('upgrade aplicado confere o alvo e mantém o rollback quando há case antigo inválido', t => {
  const dir = temp(t), source = kit(path.join(dir, 'new'), '9.0.0'), target = kit(path.join(dir, 'old'), '1.0.0');
  put(target, 'utam.project.json', { suites: { regression: ['specs/*.spec.js'] }, routeParams: { salesApp: APP } });
  // Without compiled Page Objects, which the consumer rebuilds after the upgrade.
  put(target, 'scenarios.json', [scenario(target, 'home')]);
  put(target, 'src/home.utam.json', {});
  const good = cli(source, ['upgrade', '--target', target, '--apply']);
  assert.equal(good.status, 0, good.stderr);
  assert.deepEqual(good.json().check.scenarios[0].problems.map(problem => problem.type), ['pageObject']);
  cli(source, ['upgrade', '--target', target, '--rollback', good.json().id]);
  // A persistence case written before confirmsSave was required.
  const entry = scenario(target, 'save', { kind: 'persistence', writes: true, steps: [
    { action: 'set', element: 'getContent', value: 'A' }, { action: 'click', element: 'getSave' },
    { action: 'reload' }, { action: 'value', element: 'getContent', expected: 'A' }] });
  put(target, 'scenarios.json', [{ ...entry, kind: 'persistence', expected: 'A', writes: true }]);
  const applied = cli(source, ['upgrade', '--target', target, '--apply']);
  assert.equal(applied.status, 1);
  const result = applied.json();
  assert.equal(result.applied, true);
  assert.match(result.id, /^[a-f0-9]{24}$/);
  assert.match(result.check.scenarios[0].problems[0].message, /confirmsSave/);
  assert.equal(read(path.join(target, 'kit-manifest.json')).version, '9.0.0');
  assert.equal(cli(source, ['upgrade', '--target', target, '--rollback', result.id]).status, 0);
  assert.equal(read(path.join(target, 'kit-manifest.json')).version, '1.0.0');
});

test('init e selectors seguem a configuração externa', t => {
  const dir = temp(t), source = kit(path.join(dir, 'kit')), consumer = path.join(dir, 'consumer');
  const env = { UTAM_PROJECT_CONFIG: path.join(consumer, 'utam.project.json') };
  assert.equal(cli(source, ['init'], env).status, 0);
  assert.equal(fs.existsSync(path.join(source, 'utam.project.json')), false);
  const before = fs.readFileSync(env.UTAM_PROJECT_CONFIG, 'utf8');
  const again = cli(source, ['init'], env);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /já existe e foi preservada/);
  assert.equal(fs.readFileSync(env.UTAM_PROJECT_CONFIG, 'utf8'), before);

  const fragile = { root: true, selector: { css: 'div:nth-child(2)' } };
  put(consumer, 'src/home.utam.json', fragile);
  assert.equal(cli(source, ['selectors', '--strict']).status, 0);
  const found = cli(source, ['selectors', '--strict'], env);
  assert.equal(found.status, 1);
  assert.equal(found.json().findings[0].file, 'home.utam.json');
  assert.equal(found.json().findings[0].directory, path.join(consumer, 'src'));
  // The Page Objects of a kit copied into the project remain covered.
  put(source, 'utam.project.json', { ...read(env.UTAM_PROJECT_CONFIG), projectRoot: '..' });
  put(source, 'src/own.utam.json', fragile);
  assert.deepEqual(cli(source, ['selectors']).json().findings.map(item => item.file), ['own.utam.json']);
});

test('guarda de Node recusa versão fora de engines e aceita a exceção explícita', t => {
  const range = '>=24.22.1 <25';
  for (const [version, expected] of [['v24.22.0', false], ['v24.22.1', true], ['v24.99.0', true], ['v25.0.0', false], ['v22.30.0', false]])
    assert.equal(supported(version, range), expected, version);
  assert.throws(() => supported('v24.22.1', '^24'), /não reconhecida/);
  const dir = temp(t);
  put(dir, 'node25.js', "Object.defineProperty(process, 'version', { value: 'v25.6.1' });");
  const preload = ['--require', path.join(dir, 'node25.js')];
  const refused = cli(root, ['help'], {}, preload);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /v25\.6\.1 fora da faixa/);
  assert.equal(cli(root, ['help'], { UTAM_ALLOW_UNSUPPORTED_NODE: '1' }, preload).status, 0);
});

test('changed ignora exemplos distribuídos e orienta repositório sem commit', t => {
  const dir = temp(t), cfg = { root: dir, baseDir: dir, projectRoot: dir };
  put(dir, 'scenarios.json', []); put(dir, 'wdio.conf.js', '');
  assert.throws(() => changed(cfg), /não está em um repositório Git/);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  assert.throws(() => changed(cfg), /ainda não tem commit/);
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'base'], { cwd: dir });
  assert.throws(() => changed(cfg, 'ausente'), /Revisão não encontrada.*ausente/);
  const examples = ['cases/.gitkeep', 'fixtures/.gitkeep', 'specs/.gitkeep', 'src/.gitkeep', 'examples/exampleHeader.spec.js', 'src/exampleHeader.utam.json'];
  examples.forEach(file => put(dir, file, ''));
  const result = changed(cfg);
  assert.deepEqual(result.unmapped, []);
  assert.deepEqual(result.ignored.sort(), [...examples].sort());
  assert.equal(result.complete, true);
  put(dir, 'specs/own.spec.js', '');
  assert.deepEqual(changed(cfg).unmapped, ['specs/own.spec.js']);
});

test('assemble nunca apaga o que outro processo pôs no destino durante a montagem', t => {
  const { dir, consumer, source, out, args } = workspace(t);
  const sentinel = path.join(out, 'alheio.txt');
  // Grava no destino quando a montagem está no meio, como faria um segundo processo.
  put(dir, 'intruder.js', "const fs = require('node:fs'), path = require('node:path'), write = fs.writeFileSync;\n" +
    "fs.writeFileSync = (file, ...rest) => {\n" +
    "  if (String(file).endsWith('utam.project.json')) { fs.mkdirSync(path.dirname(process.env.SENTINEL), { recursive: true });\n" +
    "    write(process.env.SENTINEL, 'alheio'); }\n  return write(file, ...rest); };");
  function refused(message) {
    const run = cli(source, args(), { SENTINEL: sentinel }, ['--require', path.join(dir, 'intruder.js')]);
    assert.equal(run.status, 1, run.stdout);
    assert.match(run.stderr, message);
    assert.deepEqual(fs.readdirSync(out), ['alheio.txt']);
    assert.equal(fs.readFileSync(sentinel, 'utf8'), 'alheio');
    assert.deepEqual(fs.readdirSync(dir).filter(name => name.includes('.utam-')), []);
    fs.rmSync(out, { recursive: true });
  }
  refused(/destino deixou de estar livre/);
  put(consumer, 'src/home.utam.json', '{ inválido');
  refused(/Montagem desfeita/);
});

