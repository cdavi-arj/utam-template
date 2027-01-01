const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { root: kitRoot } = require('./config');
const { checkRoute } = require('./data');
const { select } = require('./selection');
const { checkCopy, normalizeDependency, fromEmbeddedKit } = require('./check');
const { npmCommand } = require('./npm-command');
const { hash } = require('./upgrade');
const { ORIGIN, CONFIG, readManifest, modifiedFiles, revision, linkIn, listFiles, digests, listDigest } = require('./identity');
const DEFAULT = ['cases', 'fixtures', 'specs', 'src', 'scenarios.json'];
const parse = (file, content) => {
  try { return JSON.parse(content ?? fs.readFileSync(file, 'utf8')); }
  catch (error) { throw new Error('JSON não lido em ' + file + ': ' + error.message); }
};
const read = file => parse(file);
const inside = (parent, child) => {
  const rel = path.relative(parent, child);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
};
// The destination may not exist yet, so resolve links from the closest existing folder.
function real(target) {
  let base = target;
  while (!fs.existsSync(base)) {
    if (fs.lstatSync(base, { throwIfNoEntry: false })) throw new Error('Link simbólico pendente no caminho do destino: ' + base);
    base = path.dirname(base);
  }
  return path.join(fs.realpathSync(base), path.relative(base, target));
}

// Package manager settings may hold registry tokens. The .npmrc of the copy comes from the kit.
const registry = file => /(?:^|\/)\.(?:npmrc|yarnrc(?:\.yml)?|pypirc)$/i.test(file);
function consumerFiles(consumer, include) {
  const names = include || DEFAULT.filter(name => fs.lstatSync(path.join(consumer, name), { throwIfNoEntry: false }));
  const used = names.map(name => {
    const rel = path.normalize(name).replaceAll(path.sep, '/').replace(/\/$/, '');
    if (path.isAbsolute(name) || rel === '.' || rel.split('/').includes('..')) throw new Error('Caminho inválido em --include: ' + name);
    if (!linkIn(consumer, rel) && !fs.existsSync(path.join(consumer, rel)))
      throw new Error('Caminho de --include não encontrado no consumidor: ' + name);
    return rel;
  });
  const { files, links, excluded } = listFiles(consumer, used);
  if (links.length) throw new Error('Links simbólicos não são copiados: ' + links.join(', '));
  return { files: files.filter(file => !registry(file)), excluded: [...excluded, ...files.filter(registry)].sort(), include: used };
}

// Everything that can be refused is refused here, before the first write.
function prepare({ kit, consumer, dest, include, configs, reuseDeps }) {
  if (!fs.statSync(consumer, { throwIfNoEntry: false })?.isDirectory()) throw new Error('Consumidor não encontrado: ' + consumer);
  if (fs.lstatSync(dest, { throwIfNoEntry: false })?.isSymbolicLink())
    throw new Error('O destino não pode ser um link simbólico: ' + dest);
  for (const [source, name] of [[kit, 'kit'], [consumer, 'consumidor']])
    if (inside(fs.realpathSync(source), real(dest))) throw new Error('O destino deve ficar fora do ' + name + '.');
  if (fs.existsSync(dest) && (!fs.statSync(dest).isDirectory() || fs.readdirSync(dest).length))
    throw new Error('O destino precisa ser uma pasta vazia: ' + dest);
  if (reuseDeps && !fs.existsSync(path.join(kit, 'node_modules')))
    throw new Error('--reuse-deps exige npm ci no kit de origem.');

  const manifest = readManifest(kit), modified = modifiedFiles(kit, manifest.files);
  if (modified.length) throw new Error('Arquivos do kit divergem do manifesto: ' + modified.join(', '));
  const distributed = [...Object.keys(manifest.files), 'kit-manifest.json'];
  const own = consumerFiles(consumer, include);
  // Some file systems ignore case.
  const reserved = new Set([...distributed, ORIGIN, CONFIG].map(file => file.toLowerCase()));
  const conflicts = own.files.filter(file => reserved.has(file.toLowerCase()));
  if (conflicts.length) throw new Error('O consumidor substituiria arquivos do kit: ' + conflicts.join(', '));

  // The compiler would replace these files, and the copy would no longer match its origin.
  const generated = own.files.filter(file => {
    const page = file.match(/^pageObjects\/(.+?)\.(?:d\.ts|d\.mts|mjs|js)$/)?.[1];
    return page && own.files.includes('src/' + page + '.utam.json');
  });
  if (generated.length) throw new Error('Arquivos gerados pela compilação não são copiados. Retire de --include: ' + generated.join(', '));

  const absent = configs.filter(file => !fs.statSync(file, { throwIfNoEntry: false })?.isFile());
  if (absent.length) throw new Error('Configuração não encontrada: ' + absent.join(', ') +
    '. Crie o arquivo, por exemplo a partir do modelo do consumidor, ou corrija --config.');
  const sources = configs.map(file => ({ path: file, content: fs.readFileSync(file) }));
  const settings = Object.assign({}, read(path.join(kit, 'utam.project.example.json')),
    ...sources.map(({ path: file, content }) => parse(file, content.toString('utf8'))));
  // In the copy, a parent folder is unrelated to the project.
  const configured = settings.projectRoot;
  const escapes = typeof configured === 'string' && !path.isAbsolute(configured) && path.normalize(configured).split(path.sep)[0] === '..';
  if (escapes) settings.projectRoot = '.';
  if (!Array.isArray(settings.suites?.regression)) throw new Error('Configure a suíte regression.');
  const catalogName = settings.scenarioCatalog || 'scenarios.json';
  // The hashes of the generated files travel with the catalog, so generate-plan --replace works in the copy.
  const catalogRel = path.normalize(catalogName).replaceAll(path.sep, '/');
  const record = catalogRel.replace(/\.json$/, '.generated.json');
  if (own.files.includes(catalogRel) && !own.files.includes(record) &&
      fs.lstatSync(path.join(consumer, record), { throwIfNoEntry: false })) {
    if (linkIn(consumer, record)) throw new Error('Links simbólicos não são copiados: ' + record);
    own.files.push(record);
    own.include.push(record);
  }
  const copied = new Set([...distributed, ...own.files]);
  for (const [key, file] of Object.entries({ scenarioCatalog: catalogName, fixtureFactory: settings.fixtureFactory,
    appObserver: settings.appObserver, runnerConfig: settings.runnerConfig })) {
    if (!file || key !== 'scenarioCatalog' && path.isAbsolute(file)) continue;
    const rel = path.normalize(file).replaceAll(path.sep, '/');
    if (!copied.has(rel) && !copied.has(rel + '.js')) throw new Error(key + ' não está entre os arquivos copiados: ' + file + '. Revise --include.');
  }
  const items = read(path.join(consumer, catalogName));
  if (!Array.isArray(items)) throw new Error('O catálogo deve ser uma lista: ' + catalogName);
  for (const item of items) for (const dependency of item.dependencies || [])
    if (typeof dependency === 'string' && !own.files.includes(normalizeDependency(dependency)) &&
        fromEmbeddedKit(dependency, kit, rest => own.files.includes(rest)))
      throw new Error('Dependência do layout embutido em ' + item.id + ': ' + dependency +
        '. Reescreva dependencies em relação ao projectRoot da cópia antes de assemble.');
  for (const { id } of items) {
    if (!own.files.includes('cases/' + id + '.json')) continue;
    const { route, routes } = read(path.join(consumer, 'cases', id + '.json'));
    for (const value of [route, ...Object.values(routes || {})]) if (value != null) checkRoute(value, id, settings.routeParams || {});
  }
  return { manifest, distributed, own, settings, configs: sources.map(({ path: file, content }) => ({ path: file, sha256: hash(content) })),
    ...(escapes ? { projectRoot: { configured, used: '.' } } : {}) };
}

function execute(command, args, cwd, label = path.basename(command) + ' ' + args[0]) {
  const env = { ...process.env, PATH: path.dirname(process.execPath) + path.delimiter + process.env.PATH };
  // stdout belongs to the JSON result, so the output of the tools appears only on failure.
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', maxBuffer: 50e6, stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error || result.status !== 0)
    throw new Error('Falha em ' + label + ': ' +
      (result.error?.message || (result.stdout + result.stderr).trim().slice(-4000)));
}

function utamScript(work) {
  const dir = path.join(work, 'node_modules/utam');
  const { bin } = read(path.join(dir, 'package.json'));
  return path.join(dir, typeof bin === 'string' ? bin : bin.utam);
}

// The rename succeeds only over an absent or empty folder, and replaces nothing else.
function publish(work, dest) {
  const current = fs.lstatSync(dest, { throwIfNoEntry: false });
  if (current?.isDirectory()) fs.chmodSync(work, current.mode & 0o777);
  try {
    // Windows does not rename over a folder. rmdir removes it only while it is empty.
    if (process.platform === 'win32' && current?.isDirectory()) fs.rmdirSync(dest);
    fs.renameSync(work, dest);
  } catch (error) {
    throw new Error('O destino deixou de estar livre durante a montagem: ' + dest + ' (' + error.code + ').');
  }
}

function assemble({ consumer, dest, include, configs = [], reuseDeps = false, kit = kitRoot }) {
  if (!consumer || !dest) throw new Error('Informe --consumer e --dest.');
  consumer = path.resolve(consumer); dest = path.resolve(dest);
  configs = configs.map(file => path.resolve(file));
  const { manifest, distributed, own, settings, configs: used, projectRoot } = prepare({ kit, consumer, dest, include, configs, reuseDeps });
  const kitRevision = revision(kit, distributed, { files: distributed, ownRepository: true }), consumerRevision = revision(consumer, own.include, { files: own.files });
  const origin = { version: manifest.version, manifestSha256: manifest.sha256,
    commit: kitRevision.commit, clean: kitRevision.clean, consumer,
    consumerCommit: consumerRevision.commit, consumerClean: consumerRevision.clean,
    include: own.include, configs: used, ...(projectRoot ? { projectRoot } : {}), assembledAt: new Date().toISOString() };
  // Build in a folder only this command knows, beside the destination so that publishing is
  // a rename. Whatever another process puts in the destination is never removed.
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const staging = fs.mkdtempSync(path.join(path.dirname(dest), '.' + path.basename(dest) + '.utam-'));
  const work = path.join(staging, 'copy');
  let pages, selection;
  try {
    fs.mkdirSync(work);
    for (const [source, files] of [[kit, distributed], [consumer, own.files]]) for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
      fs.copyFileSync(path.join(source, file), path.join(work, file), fs.constants.COPYFILE_EXCL);
    }
    const save = (name, value) => {
      const content = JSON.stringify(value, null, 2) + '\n';
      fs.writeFileSync(path.join(work, name), content, { flag: 'wx', mode: 0o600 });
      return hash(content);
    };
    origin.projectConfigSha256 = save(CONFIG, settings);
    // Hashes come from the copy, so they describe what will run.
    origin.consumerFiles = digests(work, own.files);
    origin.consumerSha256 = listDigest(origin.consumerFiles);
    // A junction needs no special permission on Windows.
    if (reuseDeps) fs.symlinkSync(fs.realpathSync(path.join(kit, 'node_modules')), path.join(work, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir');
    else {
      const [npm, prefix] = npmCommand();
      execute(npm, [...prefix, 'ci', '--no-audit', '--no-fund'], work, 'npm ci');
    }
    pages = own.files.filter(file => /^src\/.+\.utam\.json$/.test(file))
      .map(file => 'pageObjects/' + file.slice(4).replace(/\.utam\.json$/, '.js'));
    if (pages.length) execute(process.execPath, [utamScript(work), '-c', 'utam.config.js'], work, 'utam -c');
    const missing = pages.filter(file => !fs.existsSync(path.join(work, file)));
    if (missing.length) throw new Error('Page Object não compilado: ' + missing.join(', '));
    // Recorded after the compilation, so version can tell whether the loaded files changed.
    origin.compiledFiles = digests(work, listFiles(work, ['pageObjects']).files.filter(file => !own.files.includes(file)));
    origin.compiledSha256 = listDigest(origin.compiledFiles);
    save(ORIGIN, origin);
    selection = select({ ...settings, baseDir: work }, { suite: 'regression' });
    publish(work, dest);
  } catch (error) {
    throw new Error('Montagem desfeita. ' + error.message);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  const check = checkCopy(dest);
  const pendentes = Object.fromEntries((check.scenarios || []).filter(item => item.pending).map(item => [item.id, item.pending]));
  return { dest, pageObjects: pages, selected: selection.selected, pendentes, excluded: own.excluded, origin, check };
}
module.exports = { assemble };
