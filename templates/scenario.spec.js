const { config } = require('../lib/config');
const { execute } = require('../lib/scenario-runner');
const Page = require(__PAGE__);
const scenario = require(__CASE__);
describe(__NAME__, () => {
  const contexts = scenario.appContexts?.length ? scenario.appContexts : [null];
  for (const appContext of contexts) {
    const title = appContext ? '[' + __NAME__ + '][' + appContext + '] ' + scenario.kind : __TITLE__;
    it(title, async () => execute(config(), Page, { ...scenario, scenarioId: __NAME__, appContext }));
  }
});
