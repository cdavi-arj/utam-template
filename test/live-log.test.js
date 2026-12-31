const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { create, formatEvent, cleanupLog } = require('../lib/live-log');

test('live log streams and persists sanitized run events', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-live-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const runId = 'a'.repeat(24);
  const output = [];
  const live = create({ dir, runId, writeLine: line => output.push(line) });

  live.start({ suite: 'regression' });
  live.emit('screen-ready', { app: 'SalesApp', scenario: 'status', screen: 'Opportunity' });
  live.finish({ exitCode: 0, cleanupStatus: 'completed' });

  const events = fs.readFileSync(path.join(dir, runId + '.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const latest = JSON.parse(fs.readFileSync(path.join(dir, 'latest.json'), 'utf8'));
  assert.deepEqual(events.map(event => event.type), ['run-start', 'screen-ready', 'run-finish']);
  assert.equal(events[1].app, 'SalesApp');
  assert.equal(latest.status, 'completed');
  assert.match(output[1], /Opportunity/);
});

test('live log masks record IDs from terminal lines and stored events', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-live-safe-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const output = [];
  const live = create({ dir, runId: 'b'.repeat(24), writeLine: line => output.push(line) });
  live.start({ suite: 'regression' });
  live.emit('scenario-start', { title: 'Opportunity 006000000000001AAA opened' });
  const stored = fs.readFileSync(path.join(dir, 'b'.repeat(24) + '.jsonl'), 'utf8');
  assert.equal(stored.includes('006000000000001AAA'), false);
  assert.equal(output.join('\n').includes('006000000000001AAA'), false);
});

test('todo evento emitido pelo kit tem texto próprio, sem código em inglês', () => {
  const root = path.join(__dirname, '..');
  const files = ['bin/utam-kit.js', 'wdio.conf.js', ...fs.readdirSync(path.join(root, 'lib')).map(name => 'lib/' + name)];
  const types = new Set(files.flatMap(file => [...fs.readFileSync(path.join(root, file), 'utf8').matchAll(/\bemit\('([a-z-]+)'/g)].map(match => match[1])));
  assert.ok(types.size >= 20);
  for (const type of types) assert.doesNotMatch(formatEvent({ at: 0, type }), new RegExp('\\] ' + type), type);
  assert.match(formatEvent({ type: 'proprio', title: 'detalhe' }), /proprio: detalhe/);
  assert.match(formatEvent({ type: 'scenario-finish', title: 'x', outcome: 'passed' }), /cenário passou: x/);
  assert.match(formatEvent({ type: 'cleanup-finish', cleanupStatus: 'failed' }), /limpeza falhou$/);
});

test('a limpeza grava contagem, no máximo a cada 2 s, e a causa da falha antes do resumo', () => {
  const events = [];
  let clock = 0;
  const log = cleanupLog({ emit: (type, details) => events.push([type, details.title]) }, { title: 'cleanup --run', now: () => clock });
  log.start();
  log.progress({ total: 150, remaining: 150, object: 'Contact' });
  clock = 1000; log.progress({ total: 150, remaining: 100, object: 'Contact' });
  clock = 2500; log.progress({ total: 150, remaining: 50, object: 'Account' });
  clock = 2600; log.progress({ total: 150, remaining: 0 });
  log.finish('failed', 'Account: 1 encontrados', new Error('Sem permissão'));
  assert.deepEqual(events, [['cleanup-start', 'cleanup --run'], ['cleanup-progress', '0 de 150 registros excluídos · agora Contact'],
    ['cleanup-progress', '100 de 150 registros excluídos · agora Account'], ['cleanup-progress', '150 de 150 registros excluídos'],
    ['cleanup-finish', 'Sem permissão · Account: 1 encontrados']]);
});
