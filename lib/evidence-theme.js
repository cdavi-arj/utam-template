// Colors of the evidence report. Every pair used for text is adjusted here to reach WCAG AA.
const PRESETS = {
  neutral: { name: 'Evidências UTAM', primary: '#24303f', accent: '#2f5fd0' },
  itau: { name: 'Itaú BBA · Evidências UTAM', primary: '#003a70', accent: '#ec7000' }
};
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const rgb = hex => { const h = hex.slice(1); return (h.length === 3 ? [...h].map(c => c + c) : h.match(/../g)).map(c => parseInt(c, 16)); };
const toHex = values => '#' + values.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
const mix = (a, b, amount) => toHex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * amount));
const luminance = hex => rgb(hex).map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
function contrast(a, b) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}
// Moves a color toward black or white until it reads on the background.
function readable(color, background, ratio = 4.5) {
  const end = contrast('#000000', background) > contrast('#ffffff', background) ? '#000000' : '#ffffff';
  for (let amount = 0; amount < 1; amount += 0.05) {
    const next = mix(color, end, amount);
    if (contrast(next, background) >= ratio) return next;
  }
  return end;
}
// White or near black; pure black for the few mid tones where neither reaches AA.
const on = color => ['#ffffff', '#111111'].find(ink => contrast(ink, color) >= 4.5) || '#000000';

function tokens({ primary, accent }, dark) {
  const bg = dark ? mix('#111418', primary, 0.08) : '#ffffff';
  const soft = dark ? mix(bg, '#ffffff', 0.06) : mix('#f5f6f8', primary, 0.02);
  const head = dark ? mix(primary, '#000000', 0.4) : primary;
  const ok = dark ? '#6fd39a' : '#1d6b3c';
  const fail = dark ? '#ff9b94' : '#b3261e';
  const okBg = mix(bg, ok, 0.1), failBg = mix(bg, fail, 0.1);
  return { bg, soft, ink: dark ? '#e6e9ee' : '#1c2128', muted: dark ? '#a4adba' : '#59616d',
    line: dark ? mix(bg, '#ffffff', 0.12) : '#e6e8ec', strong: readable(primary, soft, 7),
    head, 'on-head': on(head), accent, 'on-accent': on(accent), mark: readable(accent, soft, 3),
    ok: readable(ok, okBg), 'ok-bg': okBg, fail: readable(fail, failBg), 'fail-bg': failBg };
}
// evidenceTheme picks the preset; evidenceBrand replaces its name or colors. Bad values are ignored.
function theme(preset, brand) {
  const id = Object.hasOwn(PRESETS, preset) ? preset : 'neutral';
  const colors = { ...PRESETS[id] };
  if (typeof brand?.name === 'string' && brand.name.trim()) colors.name = brand.name.trim();
  for (const key of ['primary', 'accent']) if (HEX.test(brand?.[key] || '')) colors[key] = brand[key].toLowerCase();
  return { id, name: colors.name, light: tokens(colors, false), dark: tokens(colors, true) };
}
function variables({ light, dark }) {
  const block = (set, scheme) => 'color-scheme:' + scheme + ';' + Object.entries(set).map(([k, v]) => '--' + k + ':' + v + ';').join('');
  return ':root{' + block(light, 'light') + '}@media(prefers-color-scheme:dark){:root:not([data-theme="light"]){' +
    block(dark, 'dark') + '}}:root[data-theme="dark"]{' + block(dark, 'dark') + '}';
}
module.exports = { theme, variables, contrast };
