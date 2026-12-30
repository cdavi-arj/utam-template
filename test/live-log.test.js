const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { create } = require('../lib/live-log');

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
