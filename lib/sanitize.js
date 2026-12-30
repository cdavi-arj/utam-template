// Driver errors quote page elements. Keep the tag name, drop attributes and content.
// The text is scanned once: backtracking expressions stall on large console lines.
const VOID = new Set('area base br col embed hr img input link meta source track wbr'.split(' '));
const HTML = new Set(('a abbr article aside audio b blockquote body button canvas caption center code dd details dialog div dl dt ' +
  'em fieldset figure font footer form h1 h2 h3 h4 h5 h6 head header html i iframe label legend li main nav ol option p pre ' +
  'script section select slot small span strong style sub summary sup svg table tbody td template textarea tfoot th thead ' +
  'title tr u ul video').split(' '));
// After a named tag comes punctuation or ordinary text, never another tag.
const MENTION = /(?:$|[.,:;)\]'"]| +(?![ <]))/y;
const sticky = (pattern, text, at) => { pattern.lastIndex = at; return pattern.exec(text)?.[0] ?? ''; };
// Reads the tag at a '<'. "cut" means the text stops being a tag before its '>'.
function readTag(text, start) {
  const closing = text[start + 1] === '/';
  let at = start + (closing ? 2 : 1);
  const name = sticky(/[a-z][\w:-]*/iy, text, at);
  at += name.length;
  if (!name || (at < text.length && !/[\s/>]/.test(text[at]))) return null;
  const tag = { name: name.toLowerCase(), label: name, closing, attributes: false, assigned: false };
  for (;;) {
    at += sticky(/[\s/]*/y, text, at).length;
    if (text[at] === '>') return { ...tag, end: at + 1, selfClosing: text[at - 1] === '/' };
    const attribute = sticky(/[^<>"'=\s/]+/y, text, at);
    if (!attribute) return { ...tag, cut: true };
    tag.attributes = true;
    at += attribute.length;
    at += sticky(/\s*/y, text, at).length;
    if (text[at] !== '=') continue;
    tag.assigned = true;
    at += 1 + sticky(/\s*/y, text, at + 1).length;
    if (text[at] === '"' || text[at] === "'") {
      const close = text.indexOf(text[at], at + 1);
      if (close < 0) return { ...tag, cut: true };
      at = close + 1;
    } else {
      const value = sticky(/[^\s"'<>\\]+/y, text, at);
      if (!value) return { ...tag, cut: true };
      at += value.length;
    }
  }
}
function withoutHtml(text) {
  const closers = new Set();
  for (const match of text.matchAll(/<\/([a-z][\w:-]*)(?=\s*>)/gi)) closers.add(match[1].toLowerCase());
  const open = [], count = new Map();
  // Text after a tag waits for the next one: before a stray closing tag it was content.
  let output = '', loose = '', from = 0, tagged = false;
  for (let at = text.indexOf('<'); at >= 0; at = text.indexOf('<', at + 1)) {
    if (at < from) continue;
    const tag = readTag(text, at);
    // "a < b", "Array<string>" and "<anonymous>" are not markup.
    if (!tag || !(HTML.has(tag.name) || VOID.has(tag.name) || tag.name.includes('-') || tag.attributes ||
      closers.has(tag.name)) || (tag.cut && !tag.assigned)) continue;
    const before = text.slice(from, at);
    if (!open.length) loose += before;
    if (tag.cut) return output + loose + (open.length ? '' : '[html omitido]');
    from = tag.end;
    if (tag.closing) {
      if (count.get(tag.name)) {
        let name;
        do { name = open.pop(); count.set(name, count.get(name) - 1); } while (name !== tag.name);
      } else if (!open.length && tagged) loose = '';
      if (!open.length) { output += loose; loose = ''; }
      continue;
    }
    if (!open.length) {
      output += loose + '[html ' + tag.label + ']';
      loose = '';
    }
    tagged = true;
    // A bare tag that never closes, with no text or tag glued to it, is only being named, as in
    // "<c-card> inside <c-list>: no such element". The rest of the message stays.
    MENTION.lastIndex = from;
    const named = !tag.attributes && !closers.has(tag.name) && MENTION.test(text);
    if (!named && !tag.selfClosing && !VOID.has(tag.name)) {
      open.push(tag.name);
      count.set(tag.name, (count.get(tag.name) || 0) + 1);
    }
  }
  // What follows an element left open is its content.
  return open.length ? output : output + loose + text.slice(from);
}
// Tells whether a line stops inside a tag with attributes, so that the next one belongs to it.
function opensTag(text) {
  for (let at = text.indexOf('<'); at >= 0; at = text.indexOf('<', at + 1)) {
    const tag = readTag(text, at);
    if (tag?.cut && tag.assigned) return true;
    if (tag && !tag.cut) at = tag.end - 1;
  }
  return false;
}
// Sanitize before persistence and before returning errors to WDIO reporters.
function clean(value) {
  return withoutHtml(String(value ?? '').replace(/\x1b\[[0-9;]*m/g, ''))
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[URL omitida]')
    .replace(/(authorization|(?:set-)?cookie|(?:access|refresh|id)[_-]?token|token|password|senha|client[_-]?secret|api[_-]?key|sid)["']?\s*[:=][^\r\n]*/gi, '$1=[omitido]')
    .replace(/\b(?:bearer|basic)\s+\S+/gi, '[credencial omitida]')
    // One run at a time: searching for the address from every position is quadratic.
    .replace(/[\w.+@-]+/g, run => !/[\w.+-]@[\w.-]+\.[a-z]{2}/i.test(run) ? run
      : '[e-mail omitido]' + (run.endsWith('.') ? '.' : ''))
    .replace(/\b(?=[a-z0-9]*\d)[a-z0-9]{15}(?:[a-z0-9]{3})?\b/gi, '[ID omitido]')
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .slice(0, 800);
}

function safeError(error) {
  const safe = new Error(clean(error?.message || error || 'Falha sem mensagem'));
  if (error?.category) safe.category = clean(error.category);
  return safe;
}

module.exports = { clean, safeError, opensTag };
