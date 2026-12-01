// node tools/check_prints.js [ROOT] [--list]  ->  checks every print in engine/prints/*.js
// A print must stand on the plate, fit the printer (190 x 190 x 150 mm), have nothing floating, stay under the
// triangle budget, and have a unique id, a title, a category and a one-line blurb. Exit code 1 on any problem.
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const args = process.argv.slice(2);
const ROOT = path.resolve(args.filter(a => !a.startsWith('--'))[0] || path.join(__dirname, '..'));
const LIST = args.includes('--list');
global.window = global;
global.THREE = Object.assign({}, require(path.join(ROOT, 'engine/vendor/three/three.min.js')));
const run = f => vm.runInThisContext(fs.readFileSync(f, 'utf8'), { filename: path.relative(ROOT, f) });
run(path.join(ROOT, 'engine/printkit.js'));
const dir = path.join(ROOT, 'engine/prints');
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^[a-z0-9-]+\.js$/.test(f)).sort() : [];
// every add() call is checked as it happens: PrintLibrary.add replaces a print with the same id, so a duplicate
// would otherwise vanish without a word, and it drops a print with no build function
const seen = {};
let bad = 0, cur = null;
const LIB = global.PrintLibrary, realAdd = LIB.add;
LIB.add = function (def) {
  const id = def && def.id;
  if (!def || !id || typeof def.build !== 'function') { console.log(`ERROR engine/prints/${cur}: ${id || '(no id)'}: needs an id and a build function`); bad++; }
  else if (seen[id]) { console.log(`ERROR engine/prints/${cur}: ${id}: id is also used in engine/prints/${seen[id]}`); bad++; }
  else seen[id] = cur;
  if (def && typeof def === 'object') def._file = cur;
  return realAdd.apply(this, arguments);
};
// the site loads the files that engine/prints/index.json lists, so every file must be in it
let listed = [];
try { listed = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')).files || []; } catch (e) { if (files.length) { console.log('ERROR engine/prints/index.json: ' + e.message); bad++; } }
files.filter(f => !listed.includes(f)).forEach(f => { console.log(`ERROR engine/prints/${f}: not listed in engine/prints/index.json, so the site never loads it`); bad++; });
listed.filter(f => !files.includes(f)).forEach(f => { console.log(`ERROR engine/prints/index.json lists ${f}, which is not there`); bad++; });
for (const f of files) {
  cur = f;
  try { run(path.join(dir, f)); } catch (e) { console.log(`ERROR engine/prints/${f}: ${e.message}`); bad++; }
}
for (const d of global.PrintLibrary.items) {
  const r = global.PrintKit.check(d);
  const where = `engine/prints/${d._file}: ${d.id}`;
  if (!d.blurb || d.blurb.length > 140) r.problems.push('blurb must be one short sentence (up to 140 characters)');
  if (/[–—]/.test((d.title || '') + (d.blurb || ''))) r.problems.push('no en or em dashes in the title or blurb');
  r.problems.forEach(p => console.log(`ERROR ${where}: ${p}`));
  if (r.problems.length) bad++;
  if (LIST) console.log(`${r.problems.length ? 'BAD ' : 'ok  '} ${String(d.category || '-').padEnd(11)} ${String(d.id).padEnd(26)} ${r.size ? r.size.map(v => Math.round(v)).join(' x ') + ' mm' : ''}  ${r.solids || 0} solids  ${r.triangles || 0} tris`);
}
console.log(`check_prints: ${global.PrintLibrary.items.length} prints in ${files.length} files, ${bad} with problems`);
process.exit(bad ? 1 : 0);
