#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const file = process.env.FAKE_SF_STATE;
const state = JSON.parse(fs.readFileSync(file, 'utf8'));
let result;
// Each alias may have its own user or org.
const { orgId, username } = state;
Object.assign(state, state.aliases?.[args[args.indexOf('--target-org') + 1]]);
if (state.calls) fs.appendFileSync(state.calls, args[args.indexOf('--target-org') + 1] + ' ' + args.slice(0, 2).join(' ') + '\n');
if (args[0] === 'data' && args[1] === 'query') {
  const query = args[args.indexOf('--query') + 1] || '';
  if (state.failQuery && !/FROM\s+Organization/i.test(query)) process.exit(1);
  if (/FROM\s+Organization/i.test(query)) result = { records: [{ Id: state.orgId, IsSandbox: state.sandbox }] };
  else if (/FROM PermissionSetAssignment/.test(query)) result = { records: state.assignments || [] };
  else {
    const match = query.match(/FROM\s+(\w+)\s+WHERE\s+(\w+)\s+(?:IN\s*\(|=\s*)(.+)/i);
    const ids = match ? [...match[3].matchAll(/'([^']+)'/g)].map(item => item[1]) : [];
    const records = match ? Object.entries(state.records).filter(([id, row]) =>
      row.attributes?.type === match[1] && ids.includes(match[2] === 'Id' ? id : row[match[2]])).map(([Id, row]) => ({ ...row, Id })) : [];
    result = { records };
  }
} else if (args.slice(0, 3).join(' ') === 'org auth show-access-token') {
  // state.cli: absent, as in 2.111.7, without this command; "new" as in 2.156.8; "hidden" gives no token at all.
  if (state.cli !== 'new') process.exit(1);
  if (args.includes('--help')) process.exit(0);
  // As in the real command, the answer has only the token and does not say whose it is.
  if (state.failToken) process.exit(1);
  result = { accessToken: ['SEGREDO', args[args.indexOf('--target-org') + 1], state.orgId].join('!') };
} else if (args[0] === 'org' && args[1] === 'display') {
  // The simulated session belongs to the org the alias has at this moment, whatever comes next.
  result = { username: state.username || 'simulado@example.invalid', id: state.orgId, instanceUrl: 'https://org.fake.invalid',
    accessToken: state.cli ? "[REDACTED] Use 'sf org auth show-access-token' to view" : ['SEGREDO', args[args.indexOf('--target-org') + 1], state.orgId].join('!'),
    ...state.session };
  // The alias, or the login itself, starts to point elsewhere right after this answer.
  if (state.swap?.after === 'display') {
    const { target, orgId: other } = state.swap;
    fs.writeFileSync(file, JSON.stringify({ ...state, orgId, username, swap: undefined, aliases: { [target]: { orgId: other } } }));
  }
} else if (args[0] === 'org' && args[1] === 'open') {
  result = { url: 'https://example.invalid/?sid=FAKE_NAVIGATION' };
} else process.exit(1);
process.stdout.write(JSON.stringify({ status: 0, result }));
