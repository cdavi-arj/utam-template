// Preloaded through NODE_OPTIONS. Simulates the REST API of the org named in the token and
// leaves any other address to the real fetch. Shares the state file with fake-sf.js.
const fs = require('node:fs');
const real = globalThis.fetch;
globalThis.fetch = async (address, options = {}) => {
  const url = new URL(typeof address === 'string' ? address : address.url || address);
  if (url.hostname !== 'org.fake.invalid') return real(address, options);
  const file = process.env.FAKE_SF_STATE, state = JSON.parse(fs.readFileSync(file, 'utf8'));
  const [secret, alias, orgId] = (options.headers.Authorization || '').replace('Bearer ', '').split('!');
  const { method } = options, save = () => fs.writeFileSync(file, JSON.stringify(state));
  const respond = (body, status = 200) => ({ status, text: async () => JSON.stringify(body) });
  const reject = (errorCode, status = 400) => respond([{ errorCode, message: 'Detalhe com dado sensível' }], status);
  const failure = code => ({ success: false, errors: [{ statusCode: code, message: 'Detalhe com dado sensível', fields: [] }] });
  // The alias starts to point to another org right after this moment.
  const moment = name => { if (state.swap?.after === name) { state.aliases = { [alias]: { orgId: state.swap.orgId } }; delete state.swap; save(); } };
  const log = detail => { if (state.calls) fs.appendFileSync(state.calls, [alias, 'api request', method, detail, orgId].join(' ') + '\n'); };
  if (secret !== 'SEGREDO' || state.expired) return reject('INVALID_SESSION_ID', 401);
  const resource = url.pathname.split('/').slice(4).join('/'), soql = url.searchParams.get('q') || '';
  if (method === 'GET' && resource === 'query') {
    if (/FROM Organization/.test(soql)) {
      const answer = respond({ done: true, totalSize: 1, records: [{ Id: orgId, IsSandbox: state.sandbox }] });
      if (!state.swap?.skip) moment('guard'); else { state.swap.skip--; save(); }
      return answer;
    }
    if (state.failQuery) return reject('SERVER_UNAVAILABLE', 503);
    const match = soql.match(/FROM\s+(\w+)\s+WHERE\s+(\w+)\s+(?:IN\s*\(|=\s*)(.+)/i);
    const ids = match ? [...match[3].matchAll(/'([^']+)'/g)].map(item => item[1]) : [];
    const records = match ? Object.entries(state.records).filter(([id, row]) =>
      row.attributes?.type === match[1] && ids.includes(match[2] === 'Id' ? id : row[match[2]])).map(([Id, row]) => ({ ...row, Id })) : [];
    log('QUERY');
    moment('query');
    return respond({ done: true, totalSize: records.length, records });
  }
  if (method === 'GET' && resource === 'queryAll') {
    if (state.failQueryAll && state.deleted?.length) return reject('SERVER_UNAVAILABLE', 503);
    if (state.noRecycleBin && soql.includes('IsDeleted')) return reject('INVALID_FIELD');
    const records = [...soql.matchAll(/'([^']+)'/g)].map(match => match[1])
      .filter(id => state.records[id] || !state.noRecycleBin && state.deleted?.includes(id))
      .map(Id => ({ Id, ...(soql.includes('IsDeleted') ? { IsDeleted: !state.records[Id] } : {}) }));
    moment('queryAll');
    return respond({ done: true, totalSize: records.length, records });
  }
  if (resource !== 'composite/sobjects') return reject('NOT_FOUND', 404);
  let out;
  if (method === 'POST') {
    const { allOrNone, records } = JSON.parse(options.body);
    if (allOrNone !== false || options.headers['Sforce-Auto-Assign'] !== 'FALSE') return reject('BAD_REQUEST');
    log(records[0].attributes.type);
    out = records.map(row => {
      if (row.Name === 'FAIL') return failure('FIELD_CUSTOM_VALIDATION_EXCEPTION');
      const id = '001' + String(++state.counter).padStart(15, '0');
      state.records[id] = { CreatedDate: '2026-01-02T00:00:00.000+0000', ...row };
      return { id, success: true, errors: [] };
    });
  } else if (method === 'DELETE' && url.searchParams.get('allOrNone') === 'false' && options.body === undefined) {
    const ids = url.searchParams.get('ids').split(','), type = state.records[ids[0]]?.attributes.type;
    log(type);
    if (type === state.failDelete) return reject('SERVER_UNAVAILABLE', 503);
    out = ids.map(id => {
      if (state.refuseDelete === id) return failure('DELETE_FAILED');
      if (!state.records[id]) return failure('ENTITY_IS_DELETED');
      delete state.records[id];
      (state.deleted ||= []).push(id);
      // A cascade: the other records of the batch go with this one.
      if (state.cascade === id) for (const other of ids) if (state.records[other]) { delete state.records[other]; state.deleted.push(other); }
      return { id, success: true, errors: [] };
    });
  } else return reject('METHOD_NOT_ALLOWED', 405);
  save();
  if (state.lostResponse) throw new Error('Conexão perdida com SEGREDO');
  return respond(out);
};
