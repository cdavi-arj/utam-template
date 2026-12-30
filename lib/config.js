const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
function config() {
  const file = path.resolve(process.env.UTAM_PROJECT_CONFIG || path.join(root, 'utam.project.json'));
  if (!fs.existsSync(file)) throw new Error('Execute init ou informe UTAM_PROJECT_CONFIG.');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!data.suites || typeof data.suites !== 'object' || Array.isArray(data.suites)) throw new Error('Configure suites.');
  const baseDir = path.dirname(file);
  if ((data.allowUiWrites === true || data.allowDataWrites === true) && data.orgAlias &&
      process.env.SF_ORG_ALIAS && data.orgAlias !== process.env.SF_ORG_ALIAS)
    throw new Error('Alias de escrita diverge da configuração autorizada.');
  return { ...data, root, baseDir, configFile: file, projectRoot: path.resolve(baseDir, data.projectRoot || '.'),
    orgAlias: process.env.SF_ORG_ALIAS || data.orgAlias };
}
module.exports = { root, config };
