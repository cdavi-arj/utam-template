const { config } = require('../lib/config');
const { execute } = require('../lib/scenario-runner');
const Page = require(__PAGE__);
const scenario = require(__CASE__);
describe(__NAME__, () => {
  it(__TITLE__, async () => execute(config(), Page, scenario));
});
