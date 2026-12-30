function classify(error, context = {}) {
  const text = String(context.category || error || '').toLowerCase();
  if (context.cleanup === 'failed' || /^data$|fixture|massa|manifesto|record type|validation_exception|insufficient_access|apex recusou|org mismatch/.test(text))
    return { category: 'data', confidence: 'heuristic', next: 'Revisar fábrica, permissões e manifesto.' };
  if (/click-intercepted|clique interceptado/.test(text))
    return { category: 'click-intercepted', confidence: 'heuristic',
      next: 'Conferir o que cobre o alvo (barra fixa, modal, spinner ou aviso) e se o usuário consegue clicar.' };
  if (/not-interactable|não aceita a ação/.test(text))
    return { category: 'not-interactable', confidence: 'heuristic',
      next: 'Conferir se o seletor aponta o controle e se ele está habilitado e com área na tela.' };
  if (/infrastructure|invalid session|session deleted|disconnected|webdriver|salesforce cli|session not created|chromedriver|timeout.*connect|econn|authentication|invalid_grant|browser.*crash|network/.test(text))
    return { category: 'infrastructure', confidence: 'heuristic', next: 'Verificar sessão, navegador e conectividade.' };
  if (/element-not-found|elemento não encontrado/.test(text))
    return { category: 'element-not-found', confidence: 'low',
      next: 'Conferir o seletor nessa tela. Se estiver correto, comparar com a regra de aceite.' };
  if (/^test$|selector|seletor|método utam|no such element|can't find element|stale element|page object|elemento ausente|não visível para a ação/.test(text))
    return { category: 'test', confidence: 'heuristic', next: 'Conferir Page Object e seletor.' };
  if (/application-candidate|esperado|expected|toequal|tobe|assert/.test(text))
    return { category: 'application-candidate', confidence: 'heuristic', next: 'Comparar evidência com a regra de aceite.' };
  return { category: 'unknown', confidence: 'low', next: 'Reproduzir o cenário e revisar o erro.' };
}
module.exports = { classify };
