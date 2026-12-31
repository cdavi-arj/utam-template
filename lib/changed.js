const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { catalog } = require('./selection');
const { ORIGIN, readManifest, modifiedFiles, listFiles } = require('./identity');
const normalize = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function git(cwd, args, input) {
  return execFileSync('git', args, { cwd, input, encoding: 'utf8', maxBuffer: 20e6, stdio: ['pipe', 'pipe', 'pipe'] });
}
function repository(dir) {
  try { return git(dir, ['rev-parse', '--show-toplevel']).trim(); } catch { return null; }
}
const inside = (parent, child) => {
  const rel = path.relative(fs.realpathSync(parent), fs.realpathSync(child));
  return !rel || rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
};

// Files of the kit that every scenario depends on.
const KIT = ['lib/**', 'bin/**', 'templates/**', 'utam.config.js', 'package.json', 'package-lock.json'];
// Examples shipped with the kit. They cover nothing unless a scenario declares them.
const EXAMPLES = ['examples/exampleHeader.spec.js', 'src/exampleHeader.utam.json'];
function find(pattern, cwd) {
  return fs.globSync(pattern, { cwd, withFileTypes: true, exclude: entry => ['node_modules', '.git'].includes(entry.name) })
    .filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name));
}
const isGlob = pattern => /[*?[\]{}()!]/.test(pattern);
// A plain path may name a file or a whole folder.
const depends = (file, pattern) => file === pattern || path.matchesGlob(file, pattern) ||
  !isGlob(pattern) && file.startsWith(pattern.replace(/\/$/, '') + '/');
// Deleted files leave no trace on disk, so the comparison starts at the closest folder that remains.
function startOf(pattern, cwd) {
  const parts = pattern.split('/'), glob = parts.findIndex(isGlob);
  let dir = path.resolve(cwd, parts.slice(0, glob < 0 ? -1 : glob).join('/') || '.');
  while (!fs.existsSync(dir)) dir = path.dirname(dir);
  return dir;
}
function ignoredBy(dir, files) {
  if (!files.length) return new Set();
  try {
    return new Set(git(dir, ['check-ignore', '-z', '--stdin'], files.map(file => path.relative(dir, file)).join('\0') + '\0')
      .split('\0').filter(Boolean).map(file => path.resolve(dir, file)));
  } catch (error) { if (error.status === 1) return new Set(); throw error; }
}

// A copy made by assemble has no Git of its own. Its origin says where to compare instead:
// the consumer repository since the assembled commit.
function mountedCopy(cfg, base, bases) {
  const kit = cfg.root || cfg.baseDir, file = path.join(kit, ORIGIN);
  if (!fs.existsSync(file)) return null;
  try { git(kit, ['ls-files', '--error-unmatch', 'kit-manifest.json']); return null; } catch { /* Not versioned. */ }
  const origin = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!fs.existsSync(origin.consumer || '')) return { missing: String(origin.consumer) };
  const consumer = fs.realpathSync(origin.consumer);
  const local = path.relative(fs.realpathSync(kit), fs.realpathSync(cfg.projectRoot));
  // assemble replaces a projectRoot that left the consumer with the copy itself.
  const projectRoot = local === '..' || local.startsWith('..' + path.sep) || path.isAbsolute(local) ? cfg.projectRoot
    : path.resolve(consumer, !local && origin.projectRoot ? origin.projectRoot.configured : local);
  const repo = repository(consumer);
  const shared = Boolean(repo) && fs.existsSync(projectRoot) && repository(projectRoot) === repo;
  const ref = bases.consumer || (shared && base !== 'HEAD' ? base : origin.consumerCommit);
  return { origin, kit, consumer, repo, shared, ref, explicit: Boolean(bases.consumer || shared && base !== 'HEAD'),
    cfg: { ...cfg, root: kit, baseDir: consumer, projectRoot } };
}
// What the copy runs and what the consumer holds now. A difference means the copy is stale.
// Both sides are listed as assemble would, so a file present in only one of them counts.
function outdated({ origin, kit, consumer }) {
  const list = root => listFiles(root, (origin.include || []).filter(name => fs.existsSync(path.join(root, name)))).files;
  // The kit ships files in some of the same folders, and the assembly compiled the Page Objects.
  const own = new Set([...Object.keys(readManifest(kit).files), ...Object.keys(origin.compiledFiles || {})]);
  const current = list(consumer);
  const added = list(kit).filter(file => !own.has(file));
  const same = (a, b) => fs.existsSync(a) && fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));
  return [...new Set([...current, ...added, ...Object.keys(origin.consumerFiles || {})])]
    .filter(file => !/(?:^|\/)\.(?:npmrc|yarnrc(?:\.yml)?|pypirc)$/i.test(file))
    .filter(file => !same(path.join(consumer, file), path.join(kit, file)));
}

// The project, the consumer files and the kit may live in different repositories. Each one is
// compared with its own revision. What has no revision is reported as a gap, never as unchanged.
// Factories named by cases. A change to one is shared: it may reach any scenario that uses it.
function ownFactories(cfg) {
  try { return require('./fixtures').factories(cfg, catalog(cfg)); } catch { return []; }
}
function compare(cfg, base, bases, mounted) {
  const known = new Map();
  const repositoryOf = dir => known.has(dir) ? known.get(dir) : known.set(dir, repository(dir)).get(dir);
  const name = target => path.relative(cfg.projectRoot, target).replaceAll(path.sep, '/') || '.';
  const kitRoot = cfg.root || cfg.baseDir;
  const own = ownFactories(cfg);
  const inputs = new Set([cfg.fixtureFactory, ...own, cfg.appObserver, cfg.scenarioCatalog || 'scenarios.json',
    ...catalog(cfg).flatMap(item => [item.spec, 'cases/' + item.id + '.json', 'src/' + item.id + '.utam.json'])]
    .filter(Boolean).map(file => path.resolve(cfg.baseDir, file)).filter(file => fs.existsSync(file)));
  // In a mounted copy the kit is checked against its manifest, and the runner of the project is the consumer's.
  for (const file of mounted ? [cfg.runnerConfig || 'wdio.conf.js'] : [cfg.runnerConfig || 'wdio.conf.js', ...find(KIT, kitRoot)]) {
    const target = path.resolve(mounted ? cfg.baseDir : kitRoot, file);
    if (fs.existsSync(target)) inputs.add(target);
  }
  // Compiled Page Objects are generated, so their source stands for them.
  const sourceOf = file => {
    const compiled = path.relative(path.join(cfg.baseDir, 'pageObjects'), file);
    const source = path.join(cfg.baseDir, 'src', compiled.replace(/\.js$/, '.utam.json'));
    return !compiled.startsWith('..') && compiled.endsWith('.js') && fs.existsSync(source) ? source : file;
  };
  const missing = new Set(), starts = new Set();
  for (const pattern of new Set(catalog(cfg).flatMap(item => item.dependencies || []))) {
    const patterns = isGlob(pattern) ? [pattern] : [pattern, pattern.replace(/\/$/, '') + '/**'];
    const found = patterns.flatMap(item => find(item, cfg.projectRoot)).map(file => path.resolve(cfg.projectRoot, file));
    const literal = sourceOf(path.resolve(cfg.projectRoot, pattern));
    // A glob may describe files yet to be created. A plain path should exist.
    if (!found.length && !fs.existsSync(literal) && !isGlob(pattern)) missing.add(pattern);
    const files = (found.length ? found : fs.existsSync(literal) ? [literal] : []).map(sourceOf);
    for (const file of files) inputs.add(file);
    // Inside the project, compare the whole nested repository.
    for (const dir of [startOf(pattern, cfg.projectRoot), ...new Set(files.map(file => path.dirname(file)))]) {
      const repo = repositoryOf(dir);
      // Git answers with the real path. Walk up to keep the path used by the project.
      let top = repo && inside(cfg.projectRoot, repo) ? dir : null;
      while (top && fs.realpathSync(top) !== fs.realpathSync(repo)) top = top === path.dirname(top) ? null : path.dirname(top);
      starts.add(top || dir);
    }
  }
  const verify = (dir, ref) => git(dir, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']).trim();
  let revision = null;
  const projectBase = mounted?.shared ? mounted.ref : base;
  if (!mounted || repositoryOf(cfg.projectRoot) && projectBase) try { revision = verify(cfg.projectRoot, projectBase); } catch {
    if (!repositoryOf(cfg.projectRoot)) throw new Error('O projeto não está em um repositório Git: ' + cfg.projectRoot);
    try { verify(cfg.projectRoot, 'HEAD'); }
    catch { throw new Error('O repositório do projeto ainda não tem commit. Faça o primeiro commit e repita changed.'); }
    throw new Error('Revisão não encontrada no Git do projeto: ' + base + '. Busque o histórico ou informe outra em --base.');
  }
  const scopes = [], gaps = [], files = new Set();
  const covered = (dir, repo) => scopes.some(scope => scope.repo === repo && inside(scope.dir, dir));
  for (const [dir, ref] of [[cfg.projectRoot, base], [cfg.baseDir, bases.consumer], ...(mounted ? [] : [[kitRoot, bases.kit]]),
    ...[...starts].map(dir => [dir]), ...[...new Set([...inputs].map(file => path.dirname(file)))].map(dir => [dir])]) {
    const repo = repositoryOf(dir);
    if (covered(dir, repo) || gaps.some(gap => gap.repo === repo && (repo || inside(gap.dir, dir)))) continue;
    // HEAD means "since the last commit" in any repository. Another revision belongs to one of them.
    const consumer = mounted && repo && repo === mounted.repo;
    const chosen = consumer ? mounted.ref : ref || (base === 'HEAD' ? 'HEAD' : null);
    let own = scopes.find(scope => scope.repo === repo)?.base;
    if (repo && !own && chosen) {
      try { own = verify(dir, chosen); } catch (error) { if (consumer ? mounted.explicit : ref) throw error; }
    }
    if (own) scopes.push({ dir, repo, base: own });
    else gaps.push({ dir, repo, path: name(dir), reason: !repo ? 'sem Git' : consumer
      ? 'commit da montagem indisponível no consumidor; informe --consumer-base'
      : chosen ? 'repositório sem commit' : 'informe a revisão de comparação deste repositório' });
  }
  for (const { dir, repo, base: own } of scopes) {
    // Include both sides of a rename and untracked files.
    for (const file of (git(dir, ['diff', '--relative', '--no-renames', '--name-only', '-z', own, '--', '.']) +
      git(dir, ['ls-files', '--others', '--exclude-standard', '-z', '--', '.'])).split('\0').filter(Boolean))
      files.add(name(path.resolve(dir, file)));
    const local = [...inputs].filter(file => repositoryOf(path.dirname(file)) === repo && inside(dir, file));
    const skipped = ignoredBy(dir, local);
    // A whole folder outside Git is one gap.
    for (const folder of mounted ? [cfg.baseDir] : [kitRoot, cfg.baseDir]) {
      const own = local.filter(file => inside(folder, file));
      if (folder === dir || !own.length || !own.every(file => skipped.has(file))) continue;
      own.forEach(file => skipped.delete(file));
      skipped.add(folder);
    }
    for (const target of skipped) if (!gaps.some(gap => gap.dir === target)) gaps.push({ dir: target, path: name(target), reason: 'ignorado pelo Git' });
  }
  for (const pattern of missing) if (![...files].some(file => depends(file, pattern)))
    gaps.push({ path: pattern, reason: 'dependência sem arquivo correspondente' });
  if (mounted) {
    for (const file of outdated(mounted)) {
      const target = name(path.join(cfg.baseDir, file));
      files.add(target);
      gaps.push({ path: target, reason: 'cópia desatualizada em relação ao consumidor; monte novamente com assemble' });
    }
    const manifest = readManifest(kitRoot);
    if (manifest.sha256 !== mounted.origin.manifestSha256 || modifiedFiles(kitRoot, manifest.files).length)
      gaps.push({ path: name(kitRoot), reason: 'arquivos do kit na cópia divergem da montagem' });
  }
  // The private configuration is expected to stay out of Git, so it is only reported.
  const hidden = cfg.configFile && fs.existsSync(cfg.configFile) && repositoryOf(path.dirname(cfg.configFile)) &&
    ignoredBy(path.dirname(cfg.configFile), [cfg.configFile]).size ? [name(cfg.configFile)] : [];
  return { revision, hidden, files: [...files], roots: scopes.map(scope => ({ path: name(scope.dir), base: scope.base })),
    gaps: gaps.map(({ path, reason }) => ({ path, reason })) };
}

function changed(cfg, base = 'HEAD', bases = {}) {
  const mounted = mountedCopy(cfg, base, bases);
  if (mounted?.missing) return { base: null, roots: [], files: [], scenarios: [], reasons: [], unmapped: [], ignored: [], complete: false,
    gaps: [{ path: mounted.missing, reason: 'consumidor da montagem não encontrado' }] };
  if (mounted) cfg = mounted.cfg;
  const { revision, hidden, files, roots, gaps } = compare(cfg, base, bases, mounted);
  const items = catalog(cfg);
  const matches = new Set(), unmapped = [], ignored = [...hidden], reasons = [];
  const shared = new Set([
    path.resolve(cfg.baseDir, cfg.scenarioCatalog || 'scenarios.json'),
    path.resolve(cfg.root || cfg.baseDir, cfg.runnerConfig || 'wdio.conf.js'),
    ...[cfg.fixtureFactory, ...ownFactories(cfg), cfg.appObserver, cfg.configFile, mounted && (cfg.runnerConfig || 'wdio.conf.js')]
      .filter(Boolean).map(f => path.resolve(cfg.baseDir, f))
  ]);
  for (const file of files) {
    const absolute = path.resolve(cfg.projectRoot, file);
    const rel = path.relative(cfg.baseDir, absolute).replaceAll(path.sep, '/');
    const kit = path.relative(cfg.root || cfg.baseDir, absolute).replaceAll(path.sep, '/');
    if (path.basename(file) === '.gitkeep') { ignored.push(file); continue; }
    const component = file.match(/(?:^|\/)(?:lwc|aura)\/([^/]+)\//)?.[1];
    const broad = shared.has(absolute) || /^(?:lib\/|bin\/|templates\/|utam\.config\.js$|package(?:-lock)?\.json$)/.test(kit)
      || /^fixtures\//.test(rel);
    const found = items.filter(item => broad || path.resolve(cfg.baseDir, item.spec) === absolute ||
      rel === 'cases/' + item.id + '.json' || rel === 'src/' + item.id + '.utam.json' ||
      (component && normalize(item.component) === normalize(component)) ||
      (item.dependencies || []).some(pattern => depends(file, pattern)));
    if (found.length) {
      const ids = found.map(item => item.id);
      ids.forEach(id => matches.add(id));
      reasons.push({ file, ids, reason: broad ? 'shared' : 'dependency' });
    } else if (EXAMPLES.includes(kit)) ignored.push(file);
    else if (broad || /(^|\/)(lwc|aura|classes|triggers|flows|objects|permissionsets|flexipages|cases|specs|fixtures)\//.test(file) ||
      /(?:-meta\.xml|\.(?:cls|trigger|utam\.json|spec\.[cm]?js))$/.test(file)) {
      unmapped.push(file);
    } else ignored.push(file);
  }
  return { base: revision, roots, gaps, files, scenarios: [...matches].sort(), reasons, unmapped, ignored, complete: !unmapped.length && !gaps.length };
}
module.exports = { changed };
