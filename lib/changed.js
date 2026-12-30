const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { catalog } = require('./selection');
const normalize = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function changed(cfg, base = 'HEAD') {
  const git = args => execFileSync('git', args, { cwd: cfg.projectRoot, encoding: 'utf8', maxBuffer: 20e6 });
  const revision = git(['rev-parse', '--verify', '--end-of-options', base + '^{commit}']).trim();
  // Include both sides of a rename and keep tracked/untracked paths relative to projectRoot.
  const files = [...new Set((git(['diff', '--relative', '--no-renames', '--name-only', '-z', revision, '--', '.']) +
    git(['ls-files', '--others', '--exclude-standard', '-z', '--', '.'])).split('\0').filter(Boolean))];
  const items = catalog(cfg);
  const matches = new Set(), unmapped = [], ignored = [], reasons = [];
  const shared = new Set([
    path.resolve(cfg.baseDir, cfg.scenarioCatalog || 'scenarios.json'),
    path.resolve(cfg.root || cfg.baseDir, cfg.runnerConfig || 'wdio.conf.js'),
    ...[cfg.fixtureFactory, cfg.appObserver, cfg.configFile].filter(Boolean).map(f => path.resolve(cfg.baseDir, f))
  ]);
  for (const file of files) {
    const absolute = path.resolve(cfg.projectRoot, file);
    const rel = path.relative(cfg.baseDir, absolute).replaceAll(path.sep, '/');
    const kit = path.relative(cfg.root || cfg.baseDir, absolute).replaceAll(path.sep, '/');
    const component = file.match(/(?:^|\/)(?:lwc|aura)\/([^/]+)\//)?.[1];
    const broad = shared.has(absolute) || /^(?:lib\/|bin\/|templates\/|utam\.config\.js$|package(?:-lock)?\.json$)/.test(kit)
      || /^fixtures\//.test(rel);
    const found = items.filter(item => broad || path.resolve(cfg.baseDir, item.spec) === absolute ||
      rel === 'cases/' + item.id + '.json' || rel === 'src/' + item.id + '.utam.json' ||
      (component && normalize(item.component) === normalize(component)) ||
      (item.dependencies || []).some(pattern => file === pattern || path.matchesGlob(file, pattern)));
    if (found.length) {
      const ids = found.map(item => item.id);
      ids.forEach(id => matches.add(id));
      reasons.push({ file, ids, reason: broad ? 'shared' : 'dependency' });
    } else if (broad || /(^|\/)(lwc|aura|classes|triggers|flows|objects|permissionsets|flexipages|cases|specs|fixtures)\//.test(file) ||
      /(?:-meta\.xml|\.(?:cls|trigger|utam\.json|spec\.[cm]?js))$/.test(file)) {
      unmapped.push(file);
    } else ignored.push(file);
  }
  return { base: revision, files, scenarios: [...matches].sort(), reasons, unmapped, ignored, complete: !unmapped.length };
}
module.exports = { changed };
