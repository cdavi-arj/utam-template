// Evidence report: key screenshots and a plain-language step list, without AI or record data.
// Everything here is best effort: nothing in this file may fail a scenario.
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { root } = require('./config');
const { clean } = require('./sanitize');
const { validRun } = require('./run-state');

const baseDir = path.join(root, '.utam-state', 'evidence');
const CI_VARS = ['CI', 'GITHUB_ACTIONS', 'GITLAB_CI', 'TF_BUILD', 'JENKINS_URL', 'BUILDKITE', 'CIRCLECI', 'TEAMCITY_VERSION'];
const inCI = env => CI_VARS.some(name => !['', '0', 'false'].includes(String(env[name] ?? '').trim().toLowerCase()));
// UTAM_EVIDENCE carries the flags of the run; then the configuration; then on, except in CI.
function enabled(cfg, env = process.env) {
  if (env.UTAM_EVIDENCE === '1' || env.UTAM_EVIDENCE === '0') return env.UTAM_EVIDENCE === '1';
  return typeof cfg?.evidence === 'boolean' ? cfg.evidence : !inCI(env);
}
function status(cfg, env = process.env) {
  if (enabled(cfg, env)) return 'ligadas (desligue com --no-evidence ou "evidence": false)';
  return 'desligadas' + (inCI(env) && typeof cfg?.evidence !== 'boolean' && env.UTAM_EVIDENCE !== '0' ? ' na CI' : '') +
    ' (ligue com --evidence ou "evidence": true)';
}

const WORDS = { navigation: 'Abriu a tela', click: 'Clicou em', set: 'Preencheu', check: 'Marcou', uncheck: 'Desmarcou',
  text: 'Conferiu o texto de', contains: 'Conferiu o texto de', match: 'Conferiu o texto de', value: 'Conferiu o valor de',
  attribute: 'Conferiu um atributo de', visible: 'Conferiu que aparece', hidden: 'Conferiu que não aparece',
  record: 'Conferiu no banco', reload: 'Recarregou a tela' };
const ONGOING = { click: 'Clicando', set: 'Preenchendo', check: 'Marcando', uncheck: 'Desmarcando' };

// getDescriptionSave -> "Description Save"; Custom_Field__c -> "Custom Field".
function friendly(name) {
  return String(name || '').replace(/__(c|r)\b/gi, '').replace(/^(get|waitFor)(?=[A-Z])/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/_+/g, ' ')
    .trim().replace(/^./, letter => letter.toUpperCase());
}
// The typed value and the data of records are never part of the sentence.
function describe(step, screen) {
  const { action } = step;
  if (action === 'navigation') return WORDS.navigation + ' ' + clean(screen || 'Salesforce');
  if (action === 'reload') return WORDS.reload;
  if (action === 'dialog') return (step.response === 'accept' ? 'Aceitou' : 'Recusou') + ' o diálogo';
  if (action === 'record') return WORDS.record + ' ' + friendly(step.object) + (step.field ? ' · ' + friendly(step.field) : '');
  const word = action === 'text' && step.contains !== undefined ? WORDS.contains : WORDS[action] || 'Executou um passo em';
  return word + ' ' + friendly(step.element);
}

// Typed values and record expectations, to keep them out of any text of the report.
function typed(steps = []) {
  return steps.flatMap(step => step?.action === 'set' ? [step.value]
    : step?.action === 'record' ? [step.expected, step.equals] : [])
    .filter(value => ['string', 'number'].includes(typeof value) && String(value).length > 2).map(String);
}
const redact = (text, values) => values.reduce((out, value) => out.split(value).join('[valor omitido]'), String(text));

// Plain sentences for the header of a scenario. Only names of elements and fields, never values.
const GOALS = { visibility: 'Conferir a exibição', text: 'Conferir um texto', persistence: 'Salvar e confirmar a persistência',
  transition: 'Conferir a mudança de estado', required: 'Conferir a obrigatoriedade', invalid: 'Conferir a recusa de entrada inválida',
  permission: 'Conferir o acesso' };
function acceptance({ kind, expected }, steps = []) {
  const last = (...actions) => steps.findLast(step => actions.includes(step?.action));
  const name = step => friendly(step?.field || step?.element).replace(/ (Input|Output)$/, '');
  const of = (label, step) => name(step) ? label + ' ' + name(step) : label;
  const read = last('text', 'contains', 'match', 'value');
  if (kind === 'visibility') {
    const step = last('visible', 'hidden');
    const hidden = step ? step.action === 'hidden' : expected === 'hidden';
    return of('O elemento', step) + (hidden ? ' não aparece na tela' : ' aparece na tela');
  }
  if (kind === 'persistence') return of('O valor salvo em', last('set')).replace(/ em$/, '') + ' permanece após recarregar';
  if (kind === 'required') return of('O campo', last('attribute') || last('set') || read) + ' é obrigatório';
  if (kind === 'invalid') return of('A entrada inválida', last('set')) + ' é recusada com a mensagem esperada' +
    (last('reload') && last('set') ? '; o valor válido permanece após recarregar' : '');
  if (kind === 'transition') return of('Após a ação, o estado', read) + ' muda para o esperado';
  if (kind === 'text') return of('O texto de', read).replace(/ de$/, '') + ' é o esperado';
  if (kind === 'permission') return 'O acesso segue a permissão do perfil';
  return 'O resultado esperado é conferido na tela';
}

// Runs in the browser. The node is already resolved, so shadow roots are behind us.
function mark(node, label) {
  node.scrollIntoView({ block: 'center', inline: 'center' });
  const rect = node.getBoundingClientRect();
  const box = document.createElement('div');
  box.setAttribute('data-utam-evidence', '');
  box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;border:3px solid #d9001b;' +
    'left:' + (rect.left - 3) + 'px;top:' + (rect.top - 3) + 'px;width:' + (rect.width + 6) + 'px;height:' + (rect.height + 6) + 'px';
  const tag = document.createElement('span');
  tag.textContent = label;
  tag.style.cssText = 'position:absolute;left:0;white-space:nowrap;background:#d9001b;color:#fff;font:bold 13px sans-serif;padding:2px 6px;' +
    (rect.top > 30 ? 'bottom:100%' : 'top:100%');
  box.appendChild(tag);
  document.body.appendChild(box);
}
function unmark() {
  for (const node of document.querySelectorAll('[data-utam-evidence]')) node.remove();
}

// A driver that hangs must not hold the scenario.
function limit(promise, ms = 10000) {
  let timer;
  return Promise.race([promise, new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); })])
    .finally(() => clearTimeout(timer));
}

// JPEG needs WebDriver BiDi. False leaves the PNG of the classic protocol.
async function jpeg(file) {
  if (!browser.isBidi) return false;
  try {
    await limit(Promise.resolve(browser.saveScreenshot(file, { format: 'jpeg', quality: 80 })));
    fs.chmodSync(file, 0o600);
    return true;
  } catch { return false; }
}

// Object types and counts from the run manifest. Never names or IDs.
function dataSummary(run) {
  try {
    const { owned } = JSON.parse(fs.readFileSync(path.join(root, '.utam-state', 'runs', 'utam-' + run + '.json'), 'utf8'));
    const counts = {};
    for (const { object } of owned) counts[object] = (counts[object] || 0) + 1;
    return counts;
  } catch { return {}; }
}

function browserName() {
  try {
    const { browserName: name, browserVersion } = browser.capabilities || {};
    return name ? clean(name + ' ' + (browserVersion || '')).trim() : undefined;
  } catch { return undefined; }
}

class Recorder {
  constructor(info, { dir = baseDir, run = process.env.UTAM_EXECUTION_ID, warn } = {}) {
    if (!validRun(run)) throw new Error('Execução inválida.');
    Object.assign(this, { id: info.id, app: info.app || null, dir: path.join(dir, run), key: randomBytes(8).toString('hex'),
      shots: 0, number: 0, open: null, values: [], screen: undefined, failed: false, warned: false, warn });
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    this.write({ type: 'scenario', id: clean(info.id || ''), app: this.app && clean(this.app), title: clean(info.title || ''),
      kind: clean(info.kind || ''), ...(info.persona ? { persona: clean(info.persona) } : {}), browser: browserName(),
      data: dataSummary(run), startedAt: new Date().toISOString() });
  }
  write(entry) {
    try { fs.appendFileSync(path.join(this.dir, this.key + '.jsonl'), JSON.stringify(entry) + '\n', { mode: 0o600 }); }
    catch { this.warning(); }
  }
  warning() {
    if (this.warned) return;
    this.warned = true;
    try {
      (this.warn || (title => require('./live-log').create().emit('warning', { title })))('Evidência incompleta: uma captura falhou.');
    } catch { /* The warning is optional. */ }
  }
  // The objective is the human text of the catalog or case; the acceptance is built from the kind.
  about(entry, scenario, steps = []) {
    this.values.push(...typed(steps));
    if (!entry && !scenario) return;
    const sources = [entry || {}, scenario || {}];
    const first = keys => sources.flatMap(source => keys.map(key => source[key]))
      .find(value => typeof value === 'string' && value.trim());
    const safe = value => value && clean(redact(value, this.values));
    const component = first(['component']), kind = first(['kind']), expected = first(['expected']);
    const fallback = (GOALS[kind] || 'Conferir o comportamento') + (component ? ' em ' + friendly(component) : '');
    this.write({ type: 'about', component: safe(component),
      objective: safe(first(['objective', 'title', 'description', 'acceptance', 'criterion', 'criterionText']) || fallback),
      description: first(['objective', 'title']) ? safe(first(['description'])) : undefined,
      acceptance: safe(acceptance({ kind, expected }, steps)), source: safe(first(['source'])) });
  }
  begin(step, sentence) {
    this.open = { step, text: clean(sentence || describe(step, this.screen)), at: new Date().toISOString(),
      started: Date.now(), frames: [] };
  }
  async shot(moment) {
    try {
      const base = this.key + '-' + String(++this.shots).padStart(3, '0');
      let file = base + '.jpg';
      if (!await jpeg(path.join(this.dir, file))) {
        const data = await limit(Promise.resolve(browser.takeScreenshot()));
        if (!data) throw new Error('vazio');
        file = base + '.png';
        fs.writeFileSync(path.join(this.dir, file), Buffer.from(data, 'base64'), { mode: 0o600 });
      }
      this.open?.frames.push({ file, moment });
    } catch { this.warning(); }
  }
  // Screenshot before an action, with the target outlined. Without the outline if it cannot be drawn.
  async before(getNode) {
    if (!this.open) return;
    const { step } = this.open;
    let marked = false;
    try {
      const node = await limit(Promise.resolve(getNode()));
      const target = node?.element?.element || node;
      if (target) {
        marked = true;
        await limit(browser.execute(mark, target, (ONGOING[step.action] || 'Ação') + ': ' + friendly(step.element)));
      }
    } catch { /* The print goes without the outline. */ }
    await this.shot('antes');
    if (marked) try { await limit(browser.execute(unmark)); } catch { this.warning(); }
  }
  async end(error) {
    const open = this.open;
    if (!open) return;
    if (error) this.failed = true;
    await this.shot(error ? 'falha' : 'depois');
    this.open = null;
    const message = error && clean(redact(String(error.message || error).replace(/^Passo \d+ \([a-z]+\): /, ''), this.values));
    this.write({ type: 'step', number: ++this.number, text: open.text, at: open.at, durationMs: Date.now() - open.started,
      ok: !error, ...(message ? { message } : {}), frames: open.frames });
  }
  async point(step, sentence) {
    this.begin(step, sentence);
    await this.end();
  }
}

let current, testTitle;
function testStart(title) { current = undefined; testTitle = title; }
// Scenario of the current test. Undefined when it cannot be recorded.
function scenario(info, options) {
  try {
    if (!current || current.id !== info.id || current.app !== (info.app || null)) current = new Recorder(info, options);
    return current;
  } catch { return undefined; }
}
// For the project's own specs: await evidence.step('Abriu o painel', () => page.open()).
// The label is shown as written, so it must not carry record data.
async function step(label, fn, options = {}) {
  let recorder;
  try {
    const cfg = options.cfg || require('./config').config();
    if (enabled(cfg)) {
      const match = String(testTitle || '').match(/\[([A-Za-z][A-Za-z0-9_-]*)\](?:\[([^\]]+)\])?/);
      recorder = current || scenario({ id: match?.[1] || 'spec', app: match?.[2], title: testTitle }, options);
      recorder?.begin({ action: 'custom' }, label);
    }
  } catch { recorder = undefined; }
  if (!recorder) return fn();
  let result;
  try { result = await fn(); }
  catch (error) {
    await recorder.end(error);
    throw error;
  }
  await recorder.end();
  return result;
}

module.exports = { enabled, inCI, status, acceptance, scenario, step, testStart, friendly, describe, baseDir, assemble: (...args) => require('./evidence-html').assemble(...args) };
