// Builds index.html from the JSONL files of each scenario. No external resources.
const fs = require('node:fs');
const path = require('node:path');
const { clean } = require('./sanitize');
const { validRun } = require('./run-state');
const { theme, variables } = require('./evidence-theme');
const { kitVersion } = require('./evidence-identity');

const WARNING = 'Prints podem conter dados da org; revise antes de compartilhar fora do time.';
const RESULT = { passed: 'passou', failed: 'falhou', pending: 'pendente', unknown: 'sem resultado' };
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const image = file => /^[a-f0-9]{16}-\d{3,}\.(png|jpg)$/.test(file || '');
const seconds = ms => (Number(ms || 0) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' s';
const hour = at => { const time = new Date(at); return Number.isNaN(time.valueOf()) ? '' : time.toLocaleTimeString('pt-BR', { hour12: false }); };

function load(dir) {
  return fs.readdirSync(dir).filter(name => /^[a-f0-9]{16}\.jsonl$/.test(name)).map(name => {
    const item = { steps: [] };
    for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n')) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; /* A killed worker may leave half a line. */ }
      if (entry.type === 'step') item.steps.push(entry);
      else if (entry.type === 'scenario' || entry.type === 'about') Object.assign(item, entry);
    }
    return item;
  }).sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
}
// The run report has the final outcome, and also the scenarios that recorded nothing.
function merge(recorded, rows = []) {
  const left = [...recorded];
  const merged = rows.map(row => {
    const at = left.findIndex(item => item.id === row.id && (item.app || null) === (row.app || null));
    const item = at < 0 ? { id: row.id || row.title, app: row.app, steps: [] } : left.splice(at, 1)[0];
    return { ...item, persona: item.persona || row.persona, outcome: row.outcome, error: row.error };
  });
  return merged.concat(left.map(item => ({ ...item, outcome: item.steps.some(step => !step.ok) ? 'failed' : 'unknown' })));
}

const DEFAULT = 'sessão padrão';
const MISSING = 'indisponível';
const pairs = list => list.filter(([, value]) => value)
  .map(([name, value]) => '<div><dt>' + esc(name) + '</dt><dd>' + esc(value) + '</dd></div>').join('');
const alertBadge = who => who?.reasons?.length ? '<span class="priv" title="' + esc(who.reasons.join(', ')) +
  '">privilegiado: ' + esc(who.reasons.join(', ')) + '</span>' : '';
const userName = who => [who?.name, who?.username && '(' + who.username + ')'].filter(Boolean).join(' ') || MISSING;

// Who ran the scenario. Nothing when identity is off.
function executor(item, identity) {
  if (!identity || identity.level === 'none') return '';
  const who = identity.personas[item.persona || ''];
  const full = identity.level === 'full';
  const list = (label, names) => names?.length ? '<p>' + label + ': ' + esc(names.join(', ')) + '</p>' : '';
  const sets = full && (who?.permissionSets?.length || who?.permissionGroups?.length)
    ? '<details class="sets"><summary>Permission sets e grupos (' + (who.permissionSets.length + who.permissionGroups.length) + ')</summary>' +
      list('Permission sets', who.permissionSets) + list('Grupos', who.permissionGroups) + '</details>' : '';
  return '<div class="who"><dl class="meta">' + pairs([['Persona', item.persona || DEFAULT],
    ...(full ? [['Usuário', userName(who)]] : []), ['Perfil', who?.profile || MISSING],
    ...(full ? [['Papel', who?.role || MISSING], ['Idioma', who?.language || MISSING], ['Locale', who?.locale || MISSING],
      ['Fuso', who?.timeZone || MISSING]] : [])]) + '</dl>' +
    (who?.reasons ? alertBadge(who) : '<small>Alerta de privilégio: ' + MISSING + '</small>') + sets + '</div>';
}
function personaTable(items, identity) {
  if (!identity || identity.level === 'none' || !items.length) return '';
  const full = identity.level === 'full';
  const names = [...new Set(items.map(item => item.persona || ''))];
  const rows = names.map(name => {
    const mine = items.filter(item => (item.persona || '') === name), who = identity.personas[name];
    const count = outcome => mine.filter(item => item.outcome === outcome).length;
    return '<tr><th scope="row">' + esc(name || DEFAULT) + '</th>' + (full ? '<td>' + esc(userName(who)) + '</td>' : '') +
      '<td>' + esc(who?.profile || MISSING) + ' ' + alertBadge(who) + '</td><td>' + mine.length + '</td><td>' + count('passed') +
      ' / ' + count('failed') + '</td></tr>';
  }).join('');
  const filter = names.length > 1 ? '<label class="filter">Filtrar por persona <select><option value="*">todas</option>' +
    names.map(name => '<option value="' + esc(name) + '">' + esc(name || DEFAULT) + '</option>').join('') + '</select></label>' : '';
  return '<section class="personas"><h2>Personas nesta execução</h2><div class="scroll"><table><thead><tr><th>Persona</th>' +
    (full ? '<th>Usuário</th>' : '') + '<th>Perfil</th><th>Cenários</th><th>Passou / falhou</th></tr></thead><tbody>' + rows +
    '</tbody></table></div>' + filter + '</section>';
}
function duration(ms) {
  const total = Math.round(ms / 1000);
  return total < 60 ? total + ' s' : Math.floor(total / 60) + ' min ' + (total % 60) + ' s';
}
function environment({ items, identity, run, suite, selection = {}, startedAt, date, local }) {
  const org = identity?.level === 'none' ? undefined : identity?.org;
  const start = new Date(startedAt || items.map(item => item.startedAt).filter(Boolean).sort()[0] || NaN);
  const known = !Number.isNaN(start.valueOf());
  const filter = [['componente', selection.component], ['cenário', selection.scenario], ['spec', selection.spec]]
    .filter(([, value]) => value).map(([name, value]) => name + ' ' + value).join(', ');
  const browsers = [...new Set(items.map(item => item.browser).filter(Boolean))].join(', ');
  return '<section class="env"><h2>Onde e como rodou</h2><dl class="meta">' + pairs([
    ...(org ? [['Org', org.name || MISSING], ['Tipo', org.type || MISSING], ['Instância', org.instance || MISSING],
      ['Pod', org.pod], ['Org ID', org.id], ['Alias', org.alias]] : []),
    ['Versão do kit', kitVersion()], ['Navegador', browsers || MISSING], ['Node', process.version],
    ['Suíte', clean(suite || 'não informada')], ['Filtro', filter && clean(filter)],
    ['Início', known ? start.toLocaleString('pt-BR') : MISSING], ['Fim', date.toLocaleString('pt-BR')],
    ['Duração', known && date >= start ? duration(date - start) : MISSING], ['Ambiente', local ? 'local' : 'CI'],
    ['Execução', run]]) + '</dl></section>';
}

function section(item, dir, index, first, identity) {
  const frames = item.steps.flatMap(step => {
    const kept = (step.frames || []).filter(frame => image(frame.file) && fs.existsSync(path.join(dir, frame.file)));
    return kept.map((frame, at) => ({ file: frame.file,
      // The last print of a failed step carries its message, even when the print of the failure was lost.
      error: !step.ok && at === kept.length - 1 ? step.message || 'O passo falhou.' : '',
      caption: 'Passo ' + step.number + ' · ' + step.text + ' · ' + (frame.moment === 'antes' ? 'antes' : step.ok ? 'ok' : 'falha') }));
  });
  const data = Object.entries(item.data || {}).map(([object, count]) => count + ' × ' + object).join(', ');
  const result = RESULT[item.outcome] ? item.outcome : 'unknown';
  const goal = pairs([['Objetivo', item.objective], ['Descrição', item.description], ['Aceite', item.acceptance], ['Motivo', item.error && clean(item.error)]]);
  const source = item.source ? '<p class="source">Fonte: ' + esc(item.source) + '</p>' : '';
  const meta = pairs([['Tipo', item.kind], ['Componente', item.component], ['App', item.app], ['Massa criada na execução', data]]);
  const steps = item.steps.map(step => '<li class="' + (step.ok ? 'ok' : 'fail') + '"><span class="n">' + esc(step.number) +
    '</span><span class="what">' + esc(step.text) + '</span><small>' + esc(hour(step.at)) + ' · ' + esc(seconds(step.durationMs)) +
    '</small><span class="status">' + (step.ok ? 'ok' : 'falha') + '</span>' +
    (step.message ? '<p>' + esc(step.message) + '</p>' : '') + '</li>').join('');
  const button = (action, label, text) => '<button type="button" data-do="' + action + '" aria-label="' + label + '" title="' + label + '">' + text + '</button>';
  const player = !frames.length ? '<p class="empty">Sem prints neste cenário.</p>' :
    '<div class="player" tabindex="0" aria-label="Prints do cenário"><div class="stage"><a class="open" target="_blank" rel="noopener"><img alt=""></a></div>' +
    '<p class="alert" role="status" hidden></p><progress></progress><div class="controls">' + button('prev', 'Anterior', ICONS.prev) + button('play', 'Tocar', ICONS.play + ICONS.pause) +
    button('next', 'Próximo', ICONS.next) + button('speed', 'Velocidade', '1x') + '<span class="count"></span></div><p class="caption"></p><ul hidden>' +
    frames.map(frame => '<li data-src="' + frame.file + '"' + (frame.error ? ' data-error="' + esc(frame.error) + '"' : '') + '>' +
      esc(frame.caption) + '</li>').join('') + '</ul></div>';
  return '<details class="scenario ' + result + '" data-persona="' + esc(item.persona || '') + '" id="s-' + index + '"' + (first ? ' open' : '') + '><summary><h2>' +
    esc(item.id || 'cenário') + (item.app ? ' <span class="app">' + esc(item.app) + '</span>' : '') + '</h2><span class="badge">' +
    RESULT[result] + '</span></summary><div class="body">' + (goal ? '<dl class="goal">' + goal + '</dl>' : '') + source +
    (meta ? '<dl class="meta">' + meta + '</dl>' : '') + executor(item, identity) + player + (steps ? '<ol class="steps">' + steps + '</ol>' : '') + '</div></details>';
}

const svg = (name, shape) => '<svg class="i-' + name + '" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="' + shape + '"/></svg>';
const ICONS = { prev: svg('prev', 'M3 3h2v10H3zM13 3v10L6 8z'), next: svg('next', 'M11 3h2v10h-2zM3 3l7 5-7 5z'),
  play: svg('play', 'M4 2.5 13.5 8 4 13.5z'), pause: svg('pause', 'M4 3h3v10H4zM9 3h3v10H9z') };

const STYLE = `*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
header{background:var(--head);color:var(--on-head);border-bottom:4px solid var(--accent)}
.wrap{max-width:960px;margin:0 auto;padding:0 24px}
header .wrap{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-top:20px;padding-bottom:20px}
h1{margin:0;font-size:22px;line-height:1.3;text-wrap:balance}
header button{background:transparent;color:inherit;border:1px solid currentColor;white-space:nowrap}
header :focus-visible{outline-color:var(--on-head)}
.env,.personas{margin:0 0 24px}.env h2,.personas h2{margin-bottom:8px;font-size:15px}
.env .meta,.who .meta{margin-top:0}
.who{margin-top:20px;font-size:13px}.who .priv{display:inline-block;margin-top:8px}.sets summary{padding:8px 0;gap:8px}.sets p{margin:4px 0;overflow-wrap:anywhere}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;vertical-align:top;padding:6px 12px 6px 0;border-bottom:1px solid var(--line);font-weight:400}thead th{color:var(--muted)}
.priv{border-radius:6px;padding:1px 8px;font-size:12px;font-weight:600;background:var(--fail-bg);color:var(--fail)}
.filter{display:block;margin-top:12px;font-size:13px;color:var(--muted)}.filter select{font:inherit;margin-left:8px;padding:4px 8px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--ink)}
.totals{margin:32px 0 4px;font-size:18px;color:var(--strong)}
.warn{margin:0;color:var(--muted);font-size:13px}
.warn{margin:12px 0 24px;padding:10px 14px;border-radius:8px;background:var(--soft);color:var(--ink)}
.scenario{border-top:1px solid var(--line)}
summary{display:flex;align-items:center;gap:12px;padding:20px 0;cursor:pointer;list-style:none}
summary::-webkit-details-marker{display:none}
summary::before{content:"";flex:none;width:7px;height:7px;border:solid var(--muted);border-width:2px 2px 0 0;transform:rotate(45deg)}
[open]>summary::before{transform:rotate(135deg)}
h2{flex:1;margin:0;min-width:0;font-size:17px;color:var(--strong);overflow-wrap:anywhere}
.app{margin-left:8px;font-size:13px;font-weight:400;color:var(--muted)}
.badge,.status{border-radius:99px;font-size:12px;font-weight:600;padding:2px 10px;white-space:nowrap;background:var(--soft);color:var(--muted)}
.passed .badge{background:var(--ok-bg);color:var(--ok)}
.failed .badge,li.fail .status{background:var(--fail-bg);color:var(--fail)}
.body{padding:0 0 40px 19px}
dl{margin:0}dd{margin:0;overflow-wrap:anywhere}dt{color:var(--muted);font-size:13px}
.goal{display:grid;gap:12px;max-width:72ch}
.source{margin:8px 0 0;font-size:12px;color:var(--muted);overflow-wrap:anywhere}
.alert{margin:12px auto 0;max-width:72ch;padding:8px 14px;border-left:4px solid var(--fail);border-radius:6px;background:var(--fail-bg);color:var(--fail);overflow-wrap:anywhere}
.failures{margin:4px 0;font-size:14px}.failures a{color:var(--fail);margin-right:12px}
.scenario{scroll-margin-top:12px}
.meta{display:flex;flex-wrap:wrap;gap:8px 32px;margin-top:20px;font-size:13px}
.player{margin:32px 0;border-radius:12px}
.stage{display:flex;justify-content:center;padding:12px;border-radius:12px;background:var(--soft)}
.stage img{display:block;max-width:100%;max-height:68vh;border-radius:8px}
.failed .stage img{max-height:44vh}
progress{display:block;width:100%;height:4px;margin:12px 0;border:0;border-radius:2px;overflow:hidden;appearance:none;background:var(--line)}
progress::-webkit-progress-bar{background:var(--line)}progress::-webkit-progress-value{background:var(--mark)}progress::-moz-progress-bar{background:var(--mark)}
.controls{display:flex;justify-content:center;align-items:center;flex-wrap:wrap;gap:8px}
button{display:inline-flex;align-items:center;justify-content:center;min-width:40px;height:40px;padding:0 12px;border:0;border-radius:8px;background:var(--soft);color:var(--strong);font:600 13px system-ui,sans-serif;cursor:pointer}
button:hover{filter:brightness(.94)}
[data-do="play"]{width:52px;background:var(--accent);color:var(--on-accent)}
.i-pause,.playing .i-play{display:none}.playing .i-pause{display:block}
.count{min-width:72px;text-align:center;font-size:13px;color:var(--muted);font-variant-numeric:tabular-nums}
.caption{margin:8px auto 0;max-width:72ch;text-align:center;font-size:14px;overflow-wrap:anywhere}
.steps{list-style:none;margin:24px 0 0;padding:0}
.steps li{display:grid;grid-template-columns:2.5em 1fr auto 4.5em;gap:0 12px;align-items:baseline;padding:8px 0;border-bottom:1px solid var(--line)}
.n,small{color:var(--muted);font-size:13px;font-variant-numeric:tabular-nums}
.what{min-width:0;overflow-wrap:anywhere}.status{justify-self:end}
.steps p{grid-column:2/-1;margin:4px 0 0;color:var(--fail);overflow-wrap:anywhere}
.empty{color:var(--muted)}
:focus-visible{outline:3px solid var(--mark);outline-offset:2px}
@media(max-width:600px){.wrap{padding:0 16px}.body{padding-left:0}
.steps li{grid-template-columns:2em 1fr auto}.steps small{grid-column:2;grid-row:2}.status{grid-column:3;grid-row:1}.steps p{grid-row:3}}`;

// In the head, so that a remembered theme is applied before the first paint. Storage may be blocked.
const BOOT = `try { var t = localStorage.getItem('utam-evidence-theme'); if (t === 'dark' || t === 'light') document.documentElement.setAttribute('data-theme', t); } catch (e) {}`;
const TOGGLE = `
var root = document.documentElement, toggle = document.querySelector('.theme'), media = matchMedia('(prefers-color-scheme: dark)');
function isDark() { var t = root.getAttribute('data-theme'); return t ? t === 'dark' : media.matches; }
function label() { toggle.textContent = isDark() ? 'Tema claro' : 'Tema escuro'; }
toggle.addEventListener('click', function () {
  var next = isDark() ? 'light' : 'dark';
  root.setAttribute('data-theme', next);
  try { localStorage.setItem('utam-evidence-theme', next); } catch (e) {}
  label();
});
media.addEventListener('change', label);
label();`;
const SCRIPT = `
var players = [], active;
document.querySelectorAll('.player').forEach(function (box) {
  var frames = [].slice.call(box.querySelectorAll('li')), at = 0, speed = 1, timer;
  var count = box.querySelector('.count'), img = box.querySelector('img'), link = box.querySelector('.open'), bar = box.querySelector('progress');
  var play = box.querySelector('[data-do="play"]'), rate = box.querySelector('[data-do="speed"]');
  function show(n) {
    at = Math.max(0, Math.min(frames.length - 1, n));
    var frame = frames[at];
    img.src = link.href = frame.dataset.src;
    img.alt = box.querySelector('.caption').textContent = frame.textContent;
    var alert = box.querySelector('.alert');
    alert.textContent = frame.dataset.error || '';
    alert.hidden = !frame.dataset.error;
    bar.max = frames.length; bar.value = at + 1;
    count.textContent = (at + 1) + ' / ' + frames.length;
  }
  function stop() { clearInterval(timer); timer = null; playing(false); }
  function playing(on) {
    play.classList.toggle('playing', on);
    play.title = on ? 'Pausar' : 'Tocar';
    play.setAttribute('aria-label', play.title);
  }
  function start() {
    if (at === frames.length - 1) show(0);
    clearInterval(timer);
    timer = setInterval(function () { if (at >= frames.length - 1) stop(); else show(at + 1); }, 2000 / speed);
    playing(true);
  }
  var player = {
    play: function () { timer ? stop() : start(); },
    prev: function () { stop(); show(at - 1); },
    next: function () { stop(); show(at + 1); },
    speed: function () { speed = speed === 1 ? 2 : 1; rate.textContent = speed + 'x'; if (timer) start(); }
  };
  box.addEventListener('click', function (event) {
    active = player;
    var button = event.target.closest('[data-do]'), action = button && button.dataset.do;
    if (action) player[action]();
  });
  box.addEventListener('focusin', function () { active = player; });
  players.push(player);
  var failed = frames.findIndex(function (frame) { return frame.dataset.error; });
  box.player = player;
  show(failed < 0 ? 0 : failed);
});
function reveal(section) {
  if (!section) return;
  section.open = true;
  var box = section.querySelector('.player');
  if (box) active = box.player;
  section.scrollIntoView({ block: 'start' });
}
document.querySelectorAll('.failures a').forEach(function (link) {
  link.addEventListener('click', function (event) {
    event.preventDefault();
    var select = document.querySelector('.filter select');
    if (select) { select.value = '*'; select.dispatchEvent(new Event('change')); }
    reveal(document.getElementById(link.getAttribute('href').slice(1)));
  });
});
var filter = document.querySelector('.filter select');
if (filter) filter.addEventListener('change', function () {
  document.querySelectorAll('.scenario').forEach(function (section) {
    section.hidden = filter.value !== '*' && section.dataset.persona !== filter.value;
  });
  active = null;
});
reveal(document.querySelector('.scenario.failed'));
document.addEventListener('keydown', function (event) {
  if (event.target.tagName === 'SELECT') return;
  var player = active || players[0];
  var action = { ' ': 'play', ArrowLeft: 'prev', ArrowRight: 'next' }[event.key];
  if (!player || !action || event.target.tagName === 'SUMMARY' || (event.key === ' ' && event.target.tagName === 'BUTTON')) return;
  event.preventDefault();
  player[action]();
});`;

function render({ run, dir, rows, suite, date, preset, brand, identify, selection, startedAt, local }) {
  const items = merge(load(dir), rows);
  const look = theme(preset, brand);
  let identity;
  try { identity = identify?.(items.map(item => item.persona || '')); } catch { /* The report goes without it. */ }
  const count = outcome => items.filter(item => item.outcome === outcome).length;
  const rest = items.length - count('passed') - count('failed');
  const first = items.findIndex(item => item.outcome === 'failed');
  const links = items.map((item, index) => item.outcome === 'failed' ? '<a href="#s-' + index + '">' +
    esc((item.id || 'cenário') + (item.app ? ' · ' + item.app : '')) + '</a>' : '').join('');
  return '<!doctype html><html lang="pt-BR" data-preset="' + look.id + '"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(look.name) + '</title><style>' +
    variables(look) + STYLE + '</style><script>' + BOOT + '</script></head><body><header><div class="wrap"><h1>' + esc(look.name) +
    '</h1><button type="button" class="theme">Tema</button></div></header><main class="wrap">' +
    '<p class="totals"><strong>' + count('passed') + ' passaram · ' + count('failed') + ' falharam</strong>' +
    (rest ? ' · ' + rest + ' sem aprovação nem falha' : '') + '</p>' +
    (links ? '<p class="failures">Com falha: ' + links + '</p>' : '') +
    '<p class="warn">' + WARNING + '</p>' + environment({ items, identity, run, suite, selection, startedAt, date, local }) +
    personaTable(items, identity) + items.map((item, index) => section(item, dir, index, index === first, identity)).join('') +
    '</main><script>' + SCRIPT + TOGGLE + '</script></body></html>';
}
// Returns the path of index.html.
function assemble(run, { report, suite, theme: preset, brand, identify, startedAt, dir = require('./evidence').baseDir, date = new Date(),
  local = !require('./evidence').inCI(process.env) } = {}) {
  if (!validRun(run)) throw new Error('Identificador de execução UTAM inválido.');
  const target = path.join(dir, run);
  fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  const file = path.join(target, 'index.html');
  fs.writeFileSync(file, render({ run, dir: target, rows: report?.scenarios, suite, date, preset, brand, identify,
    selection: report?.selection, startedAt, local }), { mode: 0o600 });
  return file;
}
module.exports = { assemble, WARNING };
