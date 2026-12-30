#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const file = process.env.FAKE_SF_STATE;
const state = JSON.parse(fs.readFileSync(file, 'utf8'));
let result;
if (args[0] === 'data' && args[1] === 'query') {
  const query = args[args.indexOf('--query') + 1] || '';
  if (state.failQuery && !/FROM\s+Organization/i.test(query)) process.exit(1);
  if (/FROM\s+Organization/i.test(query)) result = { records: [{ Id: state.orgId, IsSandbox: state.sandbox }] };
  else {
    const match = query.match(/FROM\s+(\w+)\s+WHERE\s+(\w+)\s+(?:IN\s*\(|=\s*)(.+)/i);
    const ids = match ? [...match[3].matchAll(/'([^']+)'/g)].map(item => item[1]) : [];
    const records = match ? Object.entries(state.records).filter(([id, row]) =>
      row.attributes?.type === match[1] && ids.includes(match[2] === 'Id' ? id : row[match[2]])).map(([Id, row]) => ({ ...row, Id })) : [];
    result = { records };
  }
} else if (args[0] === 'org' && args[1] === 'display') {
  result = { username: state.username, id: state.orgId };
} else if (args[0] === 'org' && args[1] === 'open') {
  result = { url: 'https://example.invalid/?sid=FAKE_NAVIGATION' };
} else if (args[0] === 'apex' && args[1] === 'run') {
  const code = fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8');
  const expected = code.match(/String.valueOf\(org.Id\) != '([^']+)'/)?.[1];
  if (!state.sandbox || expected !== state.orgId) result = { compiled: true, success: false };
  else {
    const body = JSON.parse(Buffer.from(code.match(/base64Decode\('([^']+)'\)/)[1], 'base64').toString());
    let out;
    if (code.includes('Database.insert')) {
      out = body.map(row => {
        if (row.Name === 'FAIL') return { error: 'FIELD_CUSTOM_VALIDATION_EXCEPTION' };
        const id = '001' + String(++state.counter).padStart(15, '0');
        state.records[id] = { CreatedDate: '2026-01-02T00:00:00.000+0000', ...row };
        return { id };
      });
    } else {
      if (body.object === state.failDelete) process.exit(1);
      out = [];
      for (const id of body.ids) {
        if (state.records[id]) { delete state.records[id]; (state.deleted ||= []).push(id); out.push({ id }); }
        else if (state.deleted?.includes(id)) out.push({ id });
      }
    }
    fs.writeFileSync(file, JSON.stringify(state));
    result = { compiled: true, success: true, logs: state.lostResponse ? '' : 'UTAM_RESULT=' + JSON.stringify(out) };
  }
} else process.exit(1);
process.stdout.write(JSON.stringify({ status: 0, result }));
