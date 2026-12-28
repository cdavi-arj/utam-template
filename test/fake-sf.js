#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const file = process.env.FAKE_SF_STATE;
const state = JSON.parse(fs.readFileSync(file, 'utf8'));
let result;
if (args[0] === 'data' && args[1] === 'query') {
  result = { records: [{ Id: state.orgId, IsSandbox: state.sandbox }] };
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
        state.records[id] = row;
        return { id };
      });
    } else {
      out = [];
      for (const id of body.ids) {
        if (state.records[id]) { delete state.records[id]; out.push({ id }); }
      }
    }
    fs.writeFileSync(file, JSON.stringify(state));
    result = { compiled: true, success: true, logs: 'UTAM_RESULT=' + JSON.stringify(out) };
  }
} else process.exit(1);
process.stdout.write(JSON.stringify({ status: 0, result }));
