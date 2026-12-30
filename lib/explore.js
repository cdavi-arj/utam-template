// Opens one screen with the same guards as run and prints its component tree, so that
// selectors can be written without temporary specs. Field values are never collected.
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { root } = require('./config');
const { preflight } = require('./access');
const { checkRoute, needsRecord, route: resolveRoute } = require('./data');
const { assertOrg, recordUrl, sf } = require('./salesforce');
const { alignShadowRoot } = require('./scenario-runner');
const { clean } = require('./sanitize');
const fixtures = require('./fixtures');

// Runs in the browser. Keep it self-contained. The result is an allow list. An attribute
// value is returned only when its static origin can be shown: an API name of the objects in
// the route, a component name, or a fixed HTML keyword. The shape of a value proves nothing.
function snapshot(match, depth, limit, names = []) {
  const known = new Set(names);
  const component = /^(?:lightning|c|force|records)-[a-z0-9]+(?:[-_]+[a-z0-9]+)*$/;
  const keywords = { type: ['button', 'checkbox', 'date', 'email', 'file', 'hidden', 'number', 'password', 'radio', 'reset',
    'search', 'submit', 'tel', 'text', 'time', 'url'], role: ['alert', 'alertdialog', 'application', 'banner', 'button',
    'cell', 'checkbox', 'columnheader', 'combobox', 'complementary', 'contentinfo', 'dialog', 'document', 'form', 'grid',
    'gridcell', 'group', 'heading', 'img', 'link', 'list', 'listbox', 'listitem', 'main', 'menu', 'menuitem', 'navigation',
    'none', 'option', 'presentation', 'progressbar', 'radio', 'radiogroup', 'region', 'row', 'rowgroup', 'rowheader',
    'search', 'separator', 'status', 'switch', 'tab', 'table', 'tablist', 'tabpanel', 'textbox', 'toolbar', 'tooltip', 'tree',
    'treeitem'] };
  const fields = ['lightning-input-field', 'lightning-output-field', 'records-record-layout-item'];
  const listed = ['button', 'input', 'select', 'textarea', 'label', 'legend', 'th', 'table', 'form', 'dialog', 'iframe'];
  const skipped = ['script', 'style', 'head', 'svg', 'noscript', 'template'];
  const needle = match ? match.toLowerCase() : '';
  const lines = [], matches = [], seen = new Set();
  let count = 0, hosts = 0, truncated = false;
  // The first reads can find the login redirect, still without a body.
  const ready = Boolean(document.body) && document.readyState === 'complete' && location.pathname.startsWith('/lightning');
  const classes = node => (node.getAttribute('class') || '').split(/\s+/).filter(Boolean);
  const proven = value => known.has(value) || component.test(value);
  function describe(node, inField) {
    const tag = node.localName;
    const attrs = [];
    for (const { name, value } of Array.from(node.attributes)) {
      if (name === 'class') {
        const shown = classes(node).filter(item => component.test(item)).slice(0, 3).join(' ');
        attrs.push([name, shown || null]);
      } else if (name.startsWith('data-') || ['name', 'type', 'role'].includes(name))
        attrs.push([name, proven(value) || Object.hasOwn(keywords, name) && keywords[name].includes(value) ? value : null]);
    }
    // The only texts kept are field labels, which come from the field definition.
    const own = classes(node);
    const trusted = own.includes('test-id__field-label') ||
      inField && (tag === 'label' || own.includes('slds-form-element__label'));
    const label = trusted ? node.textContent.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    return { tag, attrs, label };
  }
  // The search may read any text, but only the path to the element is returned.
  function contains(node) {
    if (!needle) return false;
    if (node.localName.includes(needle)) return true;
    if (Array.from(node.attributes).some(a => a.name !== 'value' && (a.name + '=' + a.value).toLowerCase().includes(needle)))
      return true;
    return Array.from(node.childNodes).some(child => child?.nodeType === 3 && child.nodeValue.toLowerCase().includes(needle));
  }
  function visit(node, level, chain, shadow, inField) {
    // Synthetic shadow and pages being replaced can hand out empty or non-element nodes.
    if (!node?.localName || !node.attributes || seen.has(node) || skipped.includes(node.localName)) return;
    seen.add(node);
    if (++count > limit) { truncated = true; return; }
    const tag = node.localName;
    inField = inField || fields.includes(tag);
    const item = { ...describe(node, inField), level, shadow };
    const interesting = tag.includes('-') || listed.includes(tag) || node.hasAttribute('role') || Boolean(item.label) ||
      Array.from(node.attributes).some(a => a.name.startsWith('data-'));
    const found = contains(node);
    let nextLevel = level, nextChain = chain;
    if (interesting || found) {
      if (level < depth) lines.push(item);
      nextLevel++;
      nextChain = chain.concat(item);
      if (found && matches.length < 20) matches.push(nextChain);
      shadow = false;
    }
    if (node.shadowRoot) {
      hosts++;
      for (const child of Array.from(node.shadowRoot.children || [])) visit(child, nextLevel, nextChain, true, inField);
    }
    for (const child of Array.from(node.children || [])) visit(child, nextLevel, nextChain, shadow, inField);
  }
  visit(document.body, 0, [], false, false);
  return { ready, lines, matches, count, hosts, truncated, busy: Boolean(document.querySelector('.slds-spinner')) };
}

function node(item) {
  return item.tag + item.attrs.map(([name, value]) => value === null ? '[' + name + ']'
    : '[' + name + '="' + clean(value) + '"]').join('') + (item.label ? ' "' + clean(item.label) + '"' : '');
}
const chain = items => items.map((item, i) => (i ? item.shadow ? ' >>> ' : ' > ' : '') + node(item)).join('');

function render(result, header) {
  const hint = omitted(result.matches);
  return [...header,
    ...(hint ? ['', hint] : []),
    ...(result.matches.length ? ['', 'Cadeias até --match (>>> entra em um shadow root):', ...result.matches.map(chain)] : []),
    '', 'Árvore (# marca conteúdo de shadow root):',
    ...result.lines.map(item => '  '.repeat(item.level) + (item.shadow ? '# ' : '') + node(item))].join('\n') + '\n';
}

async function openBrowser() {
  return require('webdriverio').remote({ logLevel: 'silent',
    capabilities: { browserName: 'chrome', 'goog:chromeOptions': { args: ['--no-first-run'] } } });
}

async function observeApp(cfg, app, browser) {
  if (!cfg.appObserver) throw new Error('Configure appObserver para verificar o app ativo.');
  let observed;
  try {
    await alignShadowRoot(browser);
    observed = await require(path.resolve(cfg.baseDir, cfg.appObserver))({ page: undefined, browser, alignShadowRoot });
  } catch { /* An observer that needs a Page Object cannot run here. */ }
  if (typeof observed !== 'string') return 'não conferido (o appObserver depende de um Page Object)';
  if (observed !== app) throw new Error('App ativo diverge do contexto solicitado.');
  return 'conferido';
}

// Tells which omitted values on the way to --match could be fields of an object not described.
function omitted(matches) {
  const anchors = ['data-id', 'data-field', 'data-field-name', 'data-field-api-name', 'data-target-selection-name', 'name'];
  const found = new Set();
  for (const item of matches.flat()) for (const [name, value] of item.attrs)
    if (value === null && anchors.includes(name)) found.add('[' + name + '] em ' + item.tag);
  return found.size ? 'valores omitidos: ' + [...found].join(', ') + '; informe --object <Objeto> se for campo de outro objeto' : undefined;
}

// API names of the objects in the route and of --object, read once before the browser opens.
function apiNames(pattern, describe, extra = []) {
  const names = new Set();
  const routed = [...pattern.matchAll(/\/(?:r|o)\/([A-Za-z]\w*)(?=[/?]|$)/g)].map(match => match[1])
    .filter(object => !(/\d/.test(object) && [15, 18].includes(object.length)));
  for (const object of new Set([...routed, ...extra])) {
    let result;
    // Without the describe every value of this object stays omitted. A requested object must exist.
    try { result = describe(object); } catch {
      if (extra.includes(object)) throw new Error('Não foi possível descrever o objeto de --object: ' + object);
      continue;
    }
    const own = result?.name;
    if (typeof own !== 'string') continue;
    names.add(own);
    for (const field of result.fields || []) for (const name of [field?.name, field?.relationshipName])
      if (typeof name === 'string')
        for (const value of [name, own + '.' + name, 'sfdc:RecordField.' + own + '.' + name]) names.add(value);
  }
  return [...names];
}

// The screen is ready when it has loaded, stops changing and, with --match, shows the text.
// Reads that fail while the page is being replaced are repeated until the deadline.
async function read(browser, { match, depth, timeoutMs, interval, names }) {
  const deadline = Date.now() + timeoutMs;
  let latest, previous, lastError, stable = 0;
  for (;;) {
    try {
      const result = await browser.execute(snapshot, match || '', depth, 20000, names);
      stable = result.ready !== false && previous === result.count && !result.busy && (!match || result.matches.length) ? stable + 1 : 0;
      previous = result.count;
      latest = result;
      if (stable >= 2) return { ...result, settled: true };
    } catch (error) { lastError = error; stable = 0; }
    if (Date.now() >= deadline) break;
    await new Promise(resolve => setTimeout(resolve, interval));
  }
  if (latest?.count) return { ...latest, settled: false };
  throw lastError || new Error('A tela não carregou no prazo.');
}

async function explore(cfg, options, { open = openBrowser, interval = 1000, stateDir = path.join(root, '.utam-state', 'explore'),
  describe = object => sf(cfg.orgAlias, ['sobject', 'describe', '--sobject', object]) } = {}) {
  const { route: pattern, app, match, objects = [] } = options;
  const depth = Number(options.depth ?? 40), timeoutMs = Number(options.timeoutMs ?? 60000);
  if (!pattern) throw new Error('Informe --route com a rota Lightning.');
  if (!Number.isInteger(depth) || depth < 1 || depth > 200) throw new Error('Informe --depth entre 1 e 200.');
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) throw new Error('Informe --timeout em milissegundos.');
  if (objects.some(object => !/^[A-Za-z]\w*$/.test(object))) throw new Error('Informe o API name do objeto em --object.');
  // Route and configuration problems stop before any record or browser exists.
  checkRoute(pattern, 'explore', cfg.routeParams || {});
  const records = needsRecord(pattern);
  if (records && !cfg.fixtureFactory) throw new Error('Configure fixtureFactory para preencher a rota.');
  if (records && cfg.allowDataWrites !== true) throw new Error('Habilite allowDataWrites para criar massa.');
  if (app && !cfg.appObserver) throw new Error('Configure appObserver para verificar o app ativo.');
  const orgId = preflight(cfg, { expected: [], files: [] });
  const previous = [process.env.UTAM_ORG_ID, process.env.UTAM_FIXTURE_FILE];
  process.env.UTAM_ORG_ID = orgId;
  // Ctrl+C must still close the session and remove the records.
  let interrupt;
  const interrupted = new Promise((_, reject) => { interrupt = () => reject(new Error('Exploração interrompida.')); });
  interrupted.catch(() => {});
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const signal of signals) process.on(signal, interrupt);
  let run, browser, failure, output, phase = 'massa';
  try {
    if (records) {
      run = fixtures.start(cfg, { suite: 'explore' }, fixtures.groups?.(cfg, []));
      process.env.UTAM_FIXTURE_FILE = run.dataFile;
    }
    const target = resolveRoute(pattern, cfg);
    const names = apiNames(pattern, describe, objects);
    phase = 'navegador';
    const opening = open();
    // A session that finishes opening after an interruption is closed as well.
    opening.then(session => { browser = session; }, () => {});
    await Promise.race([interrupted, (async () => {
      const session = await opening;
      phase = 'navegação';
      assertOrg(cfg.orgAlias, orgId);
      try { await session.url(recordUrl(cfg.orgAlias, target)); }
      catch { throw new Error('Falha de navegação no navegador.'); }
      phase = 'leitura da tela';
      const result = await read(session, { match, depth, timeoutMs, interval, names });
      phase = 'conferência do app e gravação';
      const observed = app ? await observeApp(cfg, app, session) : undefined;
      fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      const file = path.join(stateDir, new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomBytes(3).toString('hex') + '.txt');
      fs.writeFileSync(file, render(result, ['Rota: ' + pattern, ...(app ? ['App: ' + app + ', ' + observed] : [])]), { mode: 0o600 });
      output = { file, app: observed, elements: result.count, shadowHosts: result.hosts, settled: result.settled,
        truncated: result.truncated, matches: match ? result.matches.map(chain) : undefined, hint: omitted(result.matches) };
    })()]);
  } catch (error) {
    failure = new Error('Exploração falhou na fase ' + phase + ': ' + (error?.message || error), { cause: error });
  }
  try { await browser?.deleteSession(); } catch { /* The records are removed even without the browser. */ }
  try {
    if (run) fixtures.cleanup(cfg, run.run);
  } catch (error) {
    failure = new Error((failure ? failure.message + '. ' : '') + 'Falha na limpeza: ' + error.message +
      '. Recupere com cleanup --run ' + run.run);
  } finally {
    for (const signal of signals) process.removeListener(signal, interrupt);
    for (const [i, key] of ['UTAM_ORG_ID', 'UTAM_FIXTURE_FILE'].entries()) {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    }
  }
  if (failure) throw failure;
  return output;
}

module.exports = { explore, snapshot, render };
