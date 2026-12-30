// Exemplo opcional. Adapte campos obrigatórios e regras do seu projeto.
// ctx.params vem de fixtureParams no catálogo ou no case, por exemplo { "industry": "Banking" }.
// Cada variante recebe massa própria, criada por uma chamada desta função.
exports.create = function (ctx) {
  const { industry } = ctx.params;
  const accountId = ctx.create('Account', { Name: ctx.run, ...(industry ? { Industry: industry } : {}) });
  return { accountId };
};
