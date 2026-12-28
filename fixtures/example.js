// Exemplo opcional. Adapte campos obrigatórios e regras do seu projeto.
exports.create = function (ctx) {
  const accountId = ctx.create('Account', { Name: ctx.run });
  return { accountId };
};
