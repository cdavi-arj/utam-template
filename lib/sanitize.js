// Sanitize before persistence and before returning errors to WDIO reporters.
function clean(value) {
  return String(value ?? '')
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[URL omitida]')
    .replace(/(authorization|(?:set-)?cookie|(?:access|refresh|id)[_-]?token|token|password|senha|client[_-]?secret|api[_-]?key|sid)["']?\s*[:=][^\r\n]*/gi, '$1=[omitido]')
    .replace(/\b(?:bearer|basic)\s+\S+/gi, '[credencial omitida]')
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[e-mail omitido]')
    .replace(/\b(?=[a-z0-9]*\d)[a-z0-9]{15}(?:[a-z0-9]{3})?\b/gi, '[ID omitido]')
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .slice(0, 800);
}

function safeError(error) {
  const safe = new Error(clean(error?.message || error || 'Falha sem mensagem'));
  if (error?.category) safe.category = clean(error.category);
  return safe;
}

module.exports = { clean, safeError };
