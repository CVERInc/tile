// tile#437: tugtile's whole-file Markdown editor saves a FILE, so it must not trim it. TileEditModal._save
// uses getValue() (trims trailing whitespace — right for a card) unless the opener passes `raw: true`.
// Pure: the class is lifted out of editor-core.js and given a stand-in Modal and editor controller.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const core = fs.readFileSync(path.join(root, 'packages', 'core', 'editor-core.js'), 'utf8');
const start = core.indexOf('class TileEditModal extends Modal {');
const end = core.indexOf('\n}\n', start);
if (start < 0 || end < 0) { console.log('  ✗ TileEditModal not found in editor-core.js'); process.exit(1); }
const TileEditModal = new Function('Modal', core.slice(start, end + 2) + '\nreturn TileEditModal;')(class { constructor() {} });

let fail = 0;
const eq = (got, want, msg) => { if (JSON.stringify(got) !== JSON.stringify(want)) { fail++; console.log('  ✗', msg, '\n     got ', JSON.stringify(got), '\n     want', JSON.stringify(want)); } };

const file = '## Todo\n\n- [ ] a\n';
const ctrl = { getValue: () => file.replace(/\s+$/, ''), rawValue: () => file };
function saved(opts) {
  let got;
  const m = new TileEditModal({}, {}, Object.assign({ onSave: (v) => { got = v; } }, opts));
  m._ctrl = ctrl;
  m._save();
  return got;
}
eq(saved({ raw: true }), file, 'raw: true saves the text as it is, final newline included');
eq(saved({}), '## Todo\n\n- [ ] a', 'without raw (a card) the trailing whitespace is still trimmed');

// The one opener that edits a whole file has to ask for it.
const plugin = fs.readFileSync(path.join(root, 'hosts', 'obsidian', 'tugtile', 'plugin.src.js'), 'utf8');
const opener = plugin.split('\n').find((l) => l.includes('applyMarkdownEdit(v)') && l.includes('new TileEditModal'));
eq(!!opener && /\braw:\s*true\b/.test(opener), true, 'the whole-file editor in plugin.src.js opens TileEditModal with raw: true');

console.log(fail ? (fail + ' failed') : 'all whole-file save assertions pass');
process.exit(fail ? 1 : 0);
