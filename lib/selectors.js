const fs = require('node:fs');
const path = require('node:path');
function inspectSelectors(root) {
  const findings = [];
  function visit(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== 'node_modules') visit(file); }
      else if (entry.isFile() && entry.name.endsWith('.utam.json')) {
        const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
        function walk(node) {
          if (!node || typeof node !== 'object') return;
          if (node.selector) {
            const css = node.selector.css;
            if (typeof css === 'string') {
              let reason;
              if (!css.trim()) reason = 'Seletor CSS vazio.';
              else if (/:nth-(child|of-type)|:first-child|:last-child/.test(css)) reason = 'Depende da posição no DOM.';
              else if (/\[id[=~^$*|]|#[a-zA-Z]/.test(css)) reason = 'Confira estabilidade do ID.';
              else if ((css.match(/>/g) || []).length > 3) reason = 'Cadeia longa de elementos.';
              if (reason) findings.push({ file: path.relative(root, file), element: node.name || 'root', css, reason });
            }
          }
          for (const key of ['elements','shadow','light','root']) {
            const child = node[key]; if (Array.isArray(child)) child.forEach(walk); else if (child) walk(child);
          }
        }
        walk(doc);
      }
    }
  }
  visit(root); return findings;
}
module.exports = { inspectSelectors };
