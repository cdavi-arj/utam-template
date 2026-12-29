const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { catalog } = require('./selection');
const normalize = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
function changed(cfg, base = 'HEAD') {
  const git = args => execFileSync('git', args, { cwd: cfg.projectRoot, encoding: 'utf8', maxBuffer: 20e6 });
  const revision = git(['rev-parse', '--verify', '--end-of-options', base + '^{commit}']).trim();
  const files = [...new Set((git(['diff', '--name-only', '-z', revision, '--']) +
    git(['ls-files', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean))];
  const items = catalog(cfg), matches = new Set(), unmapped = [], ignored = [];
  for (const file of files) {
    const component = file.match(/(?:^|\/)(?:lwc|aura)\/([^/]+)\//)?.[1];
    const found = items.filter(item =>
      path.resolve(cfg.baseDir, item.spec) === path.resolve(cfg.projectRoot, file) ||
      component && normalize(item.component) === normalize(component) ||
      (item.dependencies || []).some(pattern => path.matchesGlob(file, pattern)));
    if (found.length) found.forEach(item => matches.add(item.id));
    else if (/(^|\/)(lwc|aura|classes|triggers|flows|objects|permissionsets|flexipages)\//.test(file) || /\.cls$|\.trigger$/.test(file))
      unmapped.push(file);
    else ignored.push(file);
  }
  return { base: revision, files, scenarios: [...matches].sort(), unmapped, ignored,
    complete: unmapped.length === 0 };
}
module.exports = { changed };
