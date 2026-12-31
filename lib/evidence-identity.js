// Where the run happened and who executed each scenario, for the evidence report only.
// Best effort: a query that fails shows as unavailable and never changes the result of a test.
// Email, phone and photo are never asked for.
const fs = require('node:fs');
const path = require('node:path');
const salesforce = require('./salesforce');
const { permissionQuery, privilege } = require('./access');
const { root } = require('./config');

// An unknown value hides data instead of showing it.
const level = cfg => cfg?.evidenceIdentity === undefined ? 'full'
  : ['full', 'basic', 'none'].includes(cfg.evidenceIdentity) ? cfg.evidenceIdentity : 'basic';
function kitVersion() {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'kit-manifest.json'), 'utf8')).version; }
  catch { return undefined; }
}
const attempt = read => { try { return read(); } catch { return undefined; } };
const unique = values => [...new Set(values.filter(Boolean))].sort();

function user(cfg, connection, username, full) {
  if (!/^[^'\\\s]+$/.test(username || '')) return undefined;
  const info = attempt(() => connection.query('SELECT Name, Username, LanguageLocaleKey, LocaleSidKey, TimeZoneSidKey, ' +
    "Profile.Name, UserRole.Name FROM User WHERE Username = '" + username + "'").records[0]);
  const rows = attempt(() => connection.query(permissionQuery(username)).records);
  // Every user has the permission set of its own profile, so no rows means no answer.
  const access = rows?.length ? privilege(cfg, rows) : undefined;
  const reasons = access && [...access.reasons,
    ...(rows.some(row => row.PermissionSet?.PermissionsViewAllData === true) ? ['permissão View All Data'] : [])];
  const base = { profile: info?.Profile?.Name || access?.profile, ...(reasons ? { reasons } : {}) };
  if (!full) return base;
  return { ...base, name: info?.Name, username, role: info ? info.UserRole?.Name || 'sem papel' : undefined,
    language: info?.LanguageLocaleKey, locale: info?.LocaleSidKey, timeZone: info?.TimeZoneSidKey,
    ...(rows?.length ? {
      permissionSets: unique(rows.filter(row => !row.PermissionSet?.IsOwnedByProfile && !row.PermissionSetGroup?.DeveloperName)
        .map(row => row.PermissionSet?.Name)),
      permissionGroups: unique(rows.map(row => row.PermissionSetGroup?.DeveloperName)) } : {}) };
}

// names: personas of the report, '' being the default session. One consultation for each.
function collect(cfg, names, { orgId = process.env.UTAM_ORG_ID, connect = salesforce.connect } = {}) {
  const identity = level(cfg);
  if (identity === 'none') return { level: identity, personas: {} };
  const full = identity === 'full';
  const sessions = new Map();
  // A session of another org is not used.
  const open = alias => {
    if (!sessions.has(alias)) sessions.set(alias, attempt(() => {
      const connection = connect(alias);
      return orgId && connection.orgId !== orgId ? undefined : connection;
    }));
    return sessions.get(alias);
  };
  const reader = open(salesforce.fixtureAlias(cfg));
  const record = reader && attempt(() => reader.query('SELECT Id, Name, IsSandbox, InstanceName FROM Organization').records[0]);
  const personas = {};
  for (const name of new Set(names)) {
    const chosen = salesforce.sessionFor(cfg, { persona: name || undefined });
    const session = chosen.loginAs ? undefined : attempt(() => open(chosen.orgAlias));
    // A persona without a login of its own runs on the default one, which must be its user.
    const expected = name && salesforce.personaOf(cfg, name).username;
    // With Login As the screen enters as the persona, and the runner confirms it before each step.
    const username = chosen.loginAs ? expected : session && (!expected || expected === session.username) ? session.username : undefined;
    personas[name] = reader && username ? attempt(() => user(cfg, reader, username, full)) : undefined;
  }
  const alias = cfg.orgAlias;
  const domain = attempt(() => new URL(open(cfg.orgAlias).origin).hostname);
  return { level: identity, personas, org: {
    name: record?.Name, type: record ? record.IsSandbox ? 'sandbox' : 'produção' : undefined,
    instance: domain, pod: record?.InstanceName,
    // An alias may be the username itself.
    alias: full || !String(alias).includes('@') ? alias : undefined,
    ...(full ? { id: reader?.orgId } : {}) } };
}
module.exports = { level, collect, kitVersion };
