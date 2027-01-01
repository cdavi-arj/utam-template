const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const rootFiles = ['package.json','package-lock.json','utam.config.js','wdio.conf.js','README.md','CHANGELOG.md','SECURITY.md','CONTRIBUTING.md','PROMPT.md','AGENTS.md','.gitignore','.npmrc','.nvmrc','.node-version','utam.project.example.json'];
const allowed = rel => {
  if (rel.startsWith('fixtures/')) return rel === 'fixtures/example.js';
  const kitPath = /^(?:bin|lib|templates|docs|examples|scripts|test|\.agents|\.codex|\.github)\/[a-zA-Z0-9_./-]+$/.test(rel) &&
    !rel.split('/').some(part => !part || part === '.' || part === '..') && !rel.startsWith('docs/demandas/');
  return kitPath || rootFiles.includes(rel);
};
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
function safeFile(root, rel) {
  if (!allowed(rel) && rel !== 'kit-manifest.json') throw new Error('Caminho fora do kit: ' + rel);
  let current = path.resolve(root);
  const base = current;
  for (const part of rel.split('/')) {
    current = path.join(current, part);
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink())
      throw new Error('Links simbólicos não são aceitos: ' + rel);
  }
  if (!current.startsWith(base + path.sep)) throw new Error('Caminho fora do kit: ' + rel);
  return current;
}
const digest = file => fs.existsSync(file) ? hash(fs.readFileSync(file)) : null;
function manifest(root, paths, version) {
  return { version, files: Object.fromEntries(paths.sort().map(rel => {
    if (!allowed(rel)) throw new Error('Caminho fora do kit: ' + rel);
    return [rel, digest(path.join(root, rel))];
  })) };
}
// The source is the kit that runs the command. The target is the copy that receives the files.
function upgrade(source, target, apply = false, allowDowngrade = false) {
  source = path.resolve(source); target = path.resolve(target);
  if (source === target) throw new Error('Destino deve ser outra cópia do kit.');
  if (fs.lstatSync(source).isSymbolicLink() || fs.lstatSync(target).isSymbolicLink()) throw new Error('Diretórios do kit não podem ser links simbólicos.');
  const incoming = read(safeFile(source, 'kit-manifest.json'));
  const baseline = read(safeFile(target, 'kit-manifest.json'));
  if (!incoming || typeof incoming.version !== 'string' || !incoming.files || typeof incoming.files !== 'object' ||
      !baseline || typeof baseline.version !== 'string' || !baseline.files || typeof baseline.files !== 'object')
    throw new Error('Manifesto inválido.');
  const version = value => { const match = String(value).match(/^(\d+)\.(\d+)\.(\d+)$/); if (!match) throw new Error('Versão inválida no manifesto.'); return match.slice(1).map(Number); };
  const newer = version(incoming.version), older = version(baseline.version);
  const order = newer.map((part, i) => part - older[i]).find(Boolean) || 0;
  const sorted = files => JSON.stringify(Object.entries(files).sort(([a], [b]) => a < b ? -1 : 1));
  const direction = ' Origem ' + source + ' (' + incoming.version + '), alvo ' + target + ' (' + baseline.version + ').';
  if (!allowDowngrade && order < 0)
    throw new Error('A versão de origem é mais antiga que a cópia instalada.' + direction + ' Execute o comando no kit novo ou confirme com --allow-downgrade.');
  if (!allowDowngrade && !order && sorted(incoming.files) !== sorted(baseline.files))
    throw new Error('Origem e alvo têm a mesma versão com manifestos diferentes, e a mais nova não pode ser determinada.' + direction + ' Confirme a direção com --allow-downgrade.');
  const sides = { source: { path: source, version: incoming.version }, target: { path: target, version: baseline.version } };
  const changes = [], conflicts = [];
  for (const [rel, expected] of Object.entries(incoming.files)) {
    if (!allowed(rel) || !/^[a-f0-9]{64}$/.test(expected) || digest(safeFile(source, rel)) !== expected)
      throw new Error('Manifesto de origem inválido: ' + rel);
    const actual = digest(safeFile(target, rel));
    if (actual === expected) continue;
    if (actual !== (baseline.files[rel] || null)) conflicts.push(rel);
    else changes.push(rel);
  }
  const removed = Object.keys(baseline.files).filter(rel => !Object.hasOwn(incoming.files, rel));
  if (!apply || conflicts.length) return { ...sides, applied: false, changes, conflicts, removed };
  const id = crypto.randomBytes(12).toString('hex');
  const backup = path.join(target, '.utam-state', 'upgrades', id);
  fs.mkdirSync(backup, { recursive: true, mode: 0o700 });
  const entries = [];
  for (const rel of [...changes, 'kit-manifest.json']) {
    const dest = safeFile(target, rel), src = safeFile(source, rel);
    const before = digest(dest), after = digest(src);
    if (before) {
      const copy = path.join(backup, 'files', rel);
      fs.mkdirSync(path.dirname(copy), { recursive: true }); fs.copyFileSync(dest, copy);
    }
    entries.push({ rel, before, after });
  }
  fs.writeFileSync(path.join(backup, 'journal.json'), JSON.stringify(entries, null, 2), { mode: 0o600 });
  const stagedRoot = path.join(backup, 'staged');
  for (const { rel } of entries) {
    const staged = path.join(stagedRoot, rel);
    fs.mkdirSync(path.dirname(staged), { recursive: true });
    fs.copyFileSync(safeFile(source, rel), staged);
  }
  try {
    for (const { rel, before } of entries) {
      const dest = safeFile(target, rel), staged = path.join(stagedRoot, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (before) {
        const transition = path.join(backup, 'transition', rel);
        fs.mkdirSync(path.dirname(transition), { recursive: true });
        fs.renameSync(dest, transition);
      }
      fs.renameSync(staged, dest);
    }
  } catch (error) {
    for (const { rel, before } of [...entries].reverse()) {
      const dest = safeFile(target, rel);
      if (before) fs.copyFileSync(path.join(backup, 'files', rel), dest);
      else fs.rmSync(dest, { force: true });
    }
    throw new Error('Atualização revertida após falha. Backup ' + id + ': ' + error.message);
  }
  fs.rmSync(stagedRoot, { recursive: true, force: true });
  fs.rmSync(path.join(backup, 'transition'), { recursive: true, force: true });
  return { ...sides, applied: true, id, changes, conflicts, removed };
}
function rollback(target, id) {
  if (!/^[a-f0-9]{24}$/.test(id || '')) throw new Error('ID de backup inválido.');
  const targetRoot = path.resolve(target);
  if (fs.lstatSync(targetRoot).isSymbolicLink()) throw new Error('Diretório do kit não pode ser link simbólico.');
  const backup = path.join(targetRoot, '.utam-state', 'upgrades', id);
  const entries = read(path.join(backup, 'journal.json'));
  for (const { rel, before, after } of entries) {
    const actual = digest(safeFile(targetRoot, rel));
    if (!(allowed(rel) || rel === 'kit-manifest.json') || actual !== after && actual !== before)
      throw new Error('Arquivo mudou após atualização: ' + rel);
    if (before && digest(path.join(backup, 'files', rel)) !== before) throw new Error('Backup inválido.');
  }
  const changed = [];
  for (const { rel, before, after } of entries) {
    const dest = safeFile(targetRoot, rel);
    if (digest(dest) !== after) continue;
    changed.push(rel);
    if (before) fs.copyFileSync(path.join(backup, 'files', rel), dest);
    else fs.rmSync(dest, { force: true });
  }
  const marker = path.join(backup, 'rolled-back');
  if (!fs.existsSync(marker)) {
    fs.writeFileSync(marker, new Date().toISOString() + '\n', { mode: 0o600 });
    return { restored: entries.map(e => e.rel) };
  }
  // The same upgrade may have been applied again, so only real changes are reported.
  return { restored: changed, ...(changed.length ? {} : { alreadyRestored: true,
    message: 'O rollback ' + id + ' já havia sido concluído. Nada foi alterado.' }) };
}
module.exports = { manifest, upgrade, rollback, allowed, safeFile, rootFiles, hash, digest };
