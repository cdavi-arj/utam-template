const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { hash, digest, safeFile } = require('./upgrade');
const ORIGIN = '.utam-kit-origin.json';
const CONFIG = 'utam.project.json';
const SKIP = new Set(['.DS_Store', '.git', 'node_modules', '.utam-state', 'utam-lint.sarif']);
// Local configuration, environment files, private keys and certificates stay in the consumer.
const sensitive = name => /\.local\.json$|^\.env(?!\.example$)|^\.netrc$|^id_(?:rsa|dsa|ecdsa|ed25519)$|\.(?:pem|key|p8|p12|pfx|jks|keystore|ppk|crt|cer|der)$/i.test(name);

// First link found in any component of the path, or null.
function linkIn(root, rel) {
  let current = '';
  for (const part of rel.split('/')) {
    current = current ? current + '/' + part : part;
    if (fs.lstatSync(path.join(root, current), { throwIfNoEntry: false })?.isSymbolicLink()) return current;
  }
  return null;
}
// Files under the included paths. Links are listed and never followed.
function listFiles(root, include) {
  const files = new Set(), links = new Set(), excluded = new Set();
  function visit(rel) {
    const name = path.posix.basename(rel);
    if (SKIP.has(name)) return;
    if (sensitive(name)) { excluded.add(rel); return; }
    const stat = fs.lstatSync(path.join(root, rel), { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) links.add(rel);
    else if (stat?.isDirectory()) fs.readdirSync(path.join(root, rel)).forEach(name => visit(rel + '/' + name));
    else if (stat?.isFile()) files.add(rel);
  }
  for (const rel of include) {
    const link = linkIn(root, rel);
    if (link) links.add(link); else visit(rel);
  }
  return { files: [...files].sort(), links: [...links].sort(), excluded: [...excluded].sort() };
}
const digests = (root, files) => Object.fromEntries([...files].sort().map(rel => [rel, digest(path.join(root, rel))]));
// Digest of the ordered list, one "hash  path" line per file.
const listDigest = files => hash(Object.keys(files).sort().map(rel => files[rel] + '  ' + rel + '\n').join(''));

// Consumer files of an assembled copy that were changed, removed, added or replaced by a link.
function modifiedConsumer(root, origin, distributed) {
  const expected = origin.consumerFiles, { files, links } = listFiles(root, origin.include);
  const found = new Set(files), modified = new Set(links);
  for (const rel of Object.keys(expected))
    if (!found.has(rel) || digest(path.join(root, rel)) !== expected[rel]) modified.add(rel);
  for (const rel of files) if (!Object.hasOwn(expected, rel) && !Object.hasOwn(distributed, rel)) modified.add(rel);
  if (linkIn(root, CONFIG) || digest(path.join(root, CONFIG)) !== origin.projectConfigSha256) modified.add(CONFIG);
  if (listDigest(expected) !== origin.consumerSha256) modified.add(ORIGIN);
  return [...modified].sort();
}

function readManifest(root) {
  const file = path.join(root, 'kit-manifest.json');
  if (!fs.existsSync(file)) throw new Error('kit-manifest.json ausente em ' + root);
  const content = fs.readFileSync(file), manifest = JSON.parse(content);
  if (typeof manifest.version !== 'string' || !manifest.files || typeof manifest.files !== 'object' ||
      !Object.keys(manifest.files).length) throw new Error('Manifesto do kit inválido.');
  return { ...manifest, sha256: hash(content) };
}
// Distributed files that are missing, replaced by a link or different from the manifest.
function modifiedFiles(root, files) {
  return Object.entries(files).filter(([rel, expected]) => {
    try { return digest(safeFile(root, rel)) !== expected; } catch { return true; }
  }).map(([rel]) => rel);
}
// The compiled files are what a spec loads. Null when the origin has no record of them.
function modifiedCompiled(root, origin) {
  const expected = origin.compiledFiles;
  if (!expected) return null;
  const { files, links } = listFiles(root, ['pageObjects']), found = new Set(files), modified = new Set(links);
  for (const rel of Object.keys(expected))
    if (!found.has(rel) || digest(path.join(root, rel)) !== expected[rel]) modified.add(rel);
  for (const rel of files) if (!Object.hasOwn(expected, rel) && !Object.hasOwn(origin.consumerFiles || {}, rel)) modified.add(rel);
  if (listDigest(expected) !== origin.compiledSha256) modified.add(ORIGIN);
  return [...modified].sort();
}
function identity(root) {
  const manifest = readManifest(root), modified = modifiedFiles(root, manifest.files);
  const file = path.join(root, ORIGIN);
  let origin = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  let consumer = {};
  if (origin) {
    const { consumerFiles, compiledFiles, ...summary } = origin;
    const changed = consumerFiles && Array.isArray(origin.include) ? modifiedConsumer(root, origin, manifest.files) : null;
    consumer = { consumerFiles: !changed ? 'unknown' : changed.length ? 'modified' : 'ok',
      ...(changed?.length ? { modifiedConsumer: changed } : {}) };
    const compiled = modifiedCompiled(root, origin);
    consumer.compiledPageObjects = !compiled ? 'unknown' : compiled.length ? 'modified' : 'ok';
    if (compiled?.length) Object.assign(consumer, { modifiedPageObjects: compiled,
      hint: 'Os Page Objects compilados divergem da montagem. Se recompilou de propósito, monte de novo com assemble em outra pasta vazia.' });
    // The full list stays in the origin file.
    origin = summary;
  }
  return { version: manifest.version, manifestSha256: manifest.sha256, files: modified.length ? 'modified' : 'ok',
    ...(modified.length ? { modified } : {}), ...consumer, origin,
    // False after an upgrade of an assembled copy: the origin describes the first assembly.
    ...(origin ? { originMatches: origin.manifestSha256 === manifest.sha256 } : {}) };
}
const git = (cwd, args) => {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 20e6, stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, GIT_LITERAL_PATHSPECS: '1' } }).trim(); }
  catch { return null; }
};
// Commit of the folder and whether the given paths match it. Null values mean unknown.
// Status omits ignored files, so every used file must also be tracked.
function revision(dir, paths, { files, ownRepository = false }) {
  const top = git(dir, ['rev-parse', '--show-toplevel']);
  const commit = top && (!ownRepository || fs.realpathSync(top) === fs.realpathSync(dir))
    ? git(dir, ['rev-parse', '--verify', 'HEAD']) : null;
  const status = commit && git(dir, ['status', '--porcelain', '--untracked-files=all', '--', ...paths]);
  const listed = commit && git(dir, ['ls-files', '-z', '--', ...paths]);
  const tracked = new Set((listed || '').split('\0'));
  return { commit: commit || null,
    clean: commit && status !== null && listed !== null ? status === '' && files.every(file => tracked.has(file)) : null };
}
module.exports = { ORIGIN, CONFIG, linkIn, listFiles, digests, listDigest, readManifest, modifiedFiles, identity, revision };
