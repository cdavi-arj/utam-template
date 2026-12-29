function classify(error, context = {}) {
  const text = String(error || '').toLowerCase();
  if (context.cleanup === 'failed' || /fixture|massa|manifesto|record type|validation_exception|insufficient_access|apex recusou|org mismatch/.test(text))
    return { category: 'data', confidence: 'heuristic', next: 'Revisar fábrica, permissões e manifesto.' };
  if (/session not created|chromedriver|timeout.*connect|econn|authentication|invalid_grant|browser.*crash|network/.test(text))
    return { category: 'infrastructure', confidence: 'heuristic', next: 'Verificar sessão, navegador e conectividade.' };
  if (/selector|seletor|método utam|no such element|stale element|page object|elemento ausente/.test(text))
    return { category: 'test', confidence: 'heuristic', next: 'Conferir Page Object e seletor.' };
  if (/esperado|expected|toequal|tobe|assert/.test(text))
    return { category: 'application-candidate', confidence: 'heuristic', next: 'Comparar evidência com a regra de aceite.' };
  return { category: 'unknown', confidence: 'low', next: 'Reproduzir o cenário e revisar o erro.' };
}
module.exports = { classify };
