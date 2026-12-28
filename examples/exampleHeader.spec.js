const { config } = require('../lib/config');
const { recordUrl } = require('../lib/salesforce');
const Page = require("../pageObjects/exampleHeader");
const { route } = require('../lib/data');
const cfg = config();
describe("exampleHeader", () => {
  it('[exampleHeader] verifica o conteúdo esperado', async () => {
    await browser.url(recordUrl(cfg.orgAlias, route("/lightning/o/Account/list")));
    const page = await utam.load(Page);
    const content = await page.getContent();
    expect(await content.getText()).toContain("Accounts");
  });
});
