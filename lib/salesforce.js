const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
function sf(alias, args, options = {}) {
  if (!alias || !/^[a-zA-Z0-9_.@-]+$/.test(alias)) throw new Error('Informe um alias Salesforce válido.');
  const result = spawnSync('sf', [...args, '--target-org', alias, '--json'], {
    encoding: 'utf8', maxBuffer: 30 * 1024 * 1024, ...options
  });
  if (result.error || result.status !== 0) throw new Error('Falha no Salesforce CLI. Confira autenticação e permissões.');
  let body;
  try { body = JSON.parse(result.stdout); } catch { throw new Error('Resposta inválida do Salesforce CLI.'); }
  if (body.status !== 0) throw new Error('Operação Salesforce falhou.');
  return body.result;
}
function sandbox(alias) {
  const org = sf(alias, ['data', 'query', '--query', 'SELECT Id, IsSandbox FROM Organization']).records?.[0];
  if (org?.IsSandbox !== true || !/^00D[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/.test(org.Id)) throw new Error('Execução permitida somente em sandbox identificada.');
  return org.Id;
}
function assertOrg(alias, expected) {
  if (sandbox(alias) !== expected) throw new Error('A identidade da org mudou durante a execução.');
}
function recordUrl(alias, route) {
  if (!/^\/lightning\/[a-zA-Z0-9/_?=&.-]+$/.test(route)) throw new Error('Rota Lightning inválida.');
  const url = sf(alias, ['org', 'open', '--url-only', '--path', route]).url;
  if (!url || !url.startsWith('https://')) throw new Error('URL Salesforce indisponível.');
  return url;
}
// The org guard is evaluated inside the same transaction as the DML.
function apex(alias, orgId, operation, payload) {
  if (!/^[a-zA-Z0-9]{15,18}$/.test(orgId)) throw new Error('Org inválida.');
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64');
  const guard = "Organization org = [SELECT Id, IsSandbox FROM Organization LIMIT 1];\n" +
    "if (!org.IsSandbox || String.valueOf(org.Id) != '" + orgId + "') throw new IllegalArgumentException('Org mismatch');\n";
  const common = "String body = EncodingUtil.base64Decode('" + encoded + "').toString();\n";
  let code;
  if (operation === 'create') {
    code = common + "List<Object> input = (List<Object>)JSON.deserializeUntyped(body);\n" +
      "List<SObject> rows = new List<SObject>();\n" +
      "for (Object item : input) rows.add((SObject)JSON.deserialize(JSON.serialize(item), SObject.class));\n" +
      "Database.SaveResult[] results = Database.insert(rows, false, AccessLevel.USER_MODE);\n" +
      "List<Object> out = new List<Object>();\n" +
      "for (Database.SaveResult r : results) out.add(r.isSuccess() ? new Map<String,Object>{'id'=>r.getId()} : new Map<String,Object>{'error'=>String.valueOf(r.getErrors()[0].getStatusCode())});\n";
  } else if (operation === 'delete') {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(payload.object || '') ||
        !Array.isArray(payload.ids) || payload.ids.some(id => !/^[A-Za-z0-9]{15,18}$/.test(id)))
      throw new Error('Lote de exclusão inválido.');
    code = common + "Map<String,Object> input = (Map<String,Object>)JSON.deserializeUntyped(body);\n" +
      "String objectName = (String)input.get('object');\n" +
      "Set<Id> ids = new Set<Id>(); for (Object v : (List<Object>)input.get('ids')) ids.add((Id)String.valueOf(v));\n" +
      "Boolean soft = Schema.getGlobalDescribe().get(objectName).getDescribe().fields.getMap().containsKey('IsDeleted');\n" +
      "List<SObject> found = Database.query('SELECT Id' + (soft ? ', IsDeleted' : '') + ' FROM ' + objectName + ' WHERE Id IN :ids' + (soft ? ' ALL ROWS' : ''));\n" +
      "Map<Id,SObject> byId = new Map<Id,SObject>(found); List<SObject> active = new List<SObject>();\n" +
      "List<Object> out = new List<Object>();\n" +
      "for (Id id : ids) { if (!byId.containsKey(id)) out.add(new Map<String,Object>{'id'=>id,'error'=>'UNCONFIRMED'}); " +
      "else if (soft && (Boolean)byId.get(id).get('IsDeleted')) out.add(new Map<String,Object>{'id'=>id}); else active.add(byId.get(id)); }\n" +
      "Database.DeleteResult[] results = Database.delete(active, false, AccessLevel.USER_MODE);\n" +
      "for (Integer i=0;i<results.size();i++) out.add(results[i].isSuccess() ? new Map<String,Object>{'id'=>active[i].Id} : new Map<String,Object>{'id'=>active[i].Id,'error'=>String.valueOf(results[i].getErrors()[0].getStatusCode())});\n";
  } else throw new Error('Operação inválida.');
  code = guard + code + "System.debug(LoggingLevel.ERROR, 'UTAM_RESULT=' + JSON.serialize(out));\n";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utam-apex-'));
  try {
    const file = path.join(dir, 'operation.apex');
    fs.writeFileSync(file, code, { mode: 0o600 });
    const result = sf(alias, ['apex', 'run', '--file', file]);
    if (!result.compiled || !result.success) throw new Error('Apex recusou a operação de massa.');
    const match = String(result.logs || '').match(/UTAM_RESULT=(\[[^\r\n]*\])/);
    if (!match) throw new Error('Resultado Apex indisponível. Verifique registros pelo identificador da execução.');
    return JSON.parse(match[1]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
module.exports = { sf, sandbox, assertOrg, recordUrl, apex };
