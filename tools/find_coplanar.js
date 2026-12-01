// node tools/find_coplanar.js [ROOT] [--tol 0.15] [--minArea 0.2]  ->  pairs of meshes whose faces lie in (nearly) the same
// plane and overlap, in the P2S model's default state. Such faces z-fight: they flicker as the camera moves.
// Fix by moving one face clear (0.3 mm or more), trimming the hidden part, or a polygonOffset material.
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(__dirname, '..'));
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? +process.argv[i + 1] : d; };
const TOL = arg('--tol', 0.15), MINA = arg('--minArea', 0.2);
const PDIR = path.join(ROOT, 'printers/bambu-p2s');
const rd = p => fs.readFileSync(p, 'utf8');
const cfg = JSON.parse(rd(path.join(PDIR, 'printer.json')));
global.window = global;
const THREE = require(path.join(ROOT, 'engine/vendor/three/three.min.js'));
global.THREE = Object.assign({}, THREE);
const run = f => vm.runInThisContext(rd(f), { filename: f });
run(path.join(ROOT, 'engine/vendor/three/RoundedBoxGeometry.js'));
const cw = console.warn; console.warn = () => {};
global.PrinterModel = {};
for (const s of cfg.model.scripts) run(path.resolve(PDIR, s));
const REG = global.PrinterModel;
const W = REG.assemble(global.THREE);
console.warn = cw;
W.root.updateMatrixWorld(true);
function label(o) { const n = []; for (let x = o; x && x !== W.root; x = x.parent) if (x.name) n.push(x.name); return n.reverse().join('/') || ('#' + o.id); }
function visible(o) { for (let x = o; x; x = x.parent) if (!x.visible) return false; return true; }
const tris = []; const meshes = [];
const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
W.root.traverse(o => {
  if (!o.isMesh || !visible(o) || o.userData.isGhost || o.userData.isEdge) return;
  const mats = Array.isArray(o.material) ? o.material : [o.material];
  if (mats.every(m => m && (m.visible === false || (m.transparent && m.opacity < 0.05) || m.colorWrite === false))) return;
  if (mats.some(m => m && m.polygonOffset)) return;   // already offset
  const g = o.geometry, pos = g.attributes.position; if (!pos) return;
  const idx = g.index ? g.index.array : null, n = idx ? idx.length : pos.count;
  const mi = meshes.length; meshes.push({ o, label: label(o), double: mats.some(m => m && m.side === THREE.DoubleSide) });
  for (let i = 0; i < n; i += 3) {
    for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, idx ? idx[i + k] : i + k).applyMatrix4(o.matrixWorld);
    const e1 = v[1].clone().sub(v[0]), e2 = v[2].clone().sub(v[0]), nn = e1.clone().cross(e2), a2 = nn.length();
    if (a2 < 1e-6) continue;
    nn.divideScalar(a2);
    tris.push({ m: mi, n: nn, d: nn.dot(v[0]), p: v.map(x => x.clone()), area: a2 / 2 });
  }
});
// bucket by quantised normal (sign-canonical) and plane offset
const Q = 0.02, buckets = new Map();
function canon(t) { const n = t.n; let s = 1; const ax = Math.abs(n.x) >= Math.abs(n.y) && Math.abs(n.x) >= Math.abs(n.z) ? n.x : Math.abs(n.y) >= Math.abs(n.z) ? n.y : n.z; if (ax < 0) s = -1; return s; }
for (const t of tris) {
  const s = canon(t); t.s = s;
  const nx = Math.round(t.n.x * s / Q), ny = Math.round(t.n.y * s / Q), nz = Math.round(t.n.z * s / Q), dd = Math.round(t.d * s / TOL);
  const key = nx + ',' + ny + ',' + nz + ',' + dd; t.key = [nx, ny, nz, dd];
  (buckets.get(key) || buckets.set(key, []).get(key)).push(t);
}
// 2D overlap area of two triangles in the plane of a
function basis(n) { const a = Math.abs(n.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0); const u = a.cross(n).normalize(), w = n.clone().cross(u); return [u, w]; }
function clip(subj, clipP) {
  let out = subj;
  for (let i = 0; i < clipP.length; i++) {
    const A = clipP[i], B = clipP[(i + 1) % clipP.length], inp = out; out = [];
    const side = P => (B[0] - A[0]) * (P[1] - A[1]) - (B[1] - A[1]) * (P[0] - A[0]);
    for (let j = 0; j < inp.length; j++) {
      const P = inp[j], Qp = inp[(j + 1) % inp.length], sp = side(P), sq = side(Qp);
      if (sp >= 0) out.push(P);
      if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push([P[0] + t * (Qp[0] - P[0]), P[1] + t * (Qp[1] - P[1])]); }
    }
    if (!out.length) return 0;
  }
  let a = 0; for (let i = 0; i < out.length; i++) { const P = out[i], R = out[(i + 1) % out.length]; a += P[0] * R[1] - R[0] * P[1]; } return Math.abs(a) / 2;
}
function ccw(t) { const a = (t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[1][1] - t[0][1]) * (t[2][0] - t[0][0]); return a < 0 ? [t[0], t[2], t[1]] : t; }
const pairs = new Map(), seen = new Set();
for (const [key, list] of buckets) {
  const [nx, ny, nz, dd] = key.split(',').map(Number);
  // this bucket and the next plane-offset bucket (to catch pairs straddling a boundary)
  const nb = buckets.get(nx + ',' + ny + ',' + nz + ',' + (dd + 1)) || [];
  const all = list.concat(nb);
  if (new Set(all.map(t => t.m)).size < 2) continue;
  const [u, w] = basis(new THREE.Vector3(nx, ny, nz).normalize());
  for (const t of all) if (!t.q) { t.q = t.p.map(P => [P.dot(u), P.dot(w)]); t.bb = [Math.min(...t.q.map(q => q[0])), Math.max(...t.q.map(q => q[0])), Math.min(...t.q.map(q => q[1])), Math.max(...t.q.map(q => q[1]))]; }
  all.sort((a, b) => a.bb[0] - b.bb[0]);
  for (let i = 0; i < all.length; i++) {
    const a = all[i];
    for (let j = i + 1; j < all.length && all[j].bb[0] <= a.bb[1]; j++) {
      const b = all[j];
      if (a.m === b.m || b.bb[2] > a.bb[3] || b.bb[3] < a.bb[2]) continue;
      if (Math.abs(a.d * a.s - b.d * b.s) > TOL) continue;
      const same = a.s * b.s > 0 ? a.n.dot(b.n) > 0 : a.n.dot(b.n) > 0;
      const facing = a.n.dot(b.n) > 0;
      if (!facing && !meshes[a.m].double && !meshes[b.m].double) continue;   // back-to-back: one is culled
      const pk = a.m < b.m ? a.m + ':' + b.m : b.m + ':' + a.m;
      const area = clip(ccw(a.q), ccw(b.q));
      if (area <= 1e-3) continue;
      const P = pairs.get(pk) || pairs.set(pk, { a: Math.min(a.m, b.m), b: Math.max(a.m, b.m), area: 0, gap: 0, n: a.n.clone(), at: a.p[0].clone() }).get(pk);
      P.area += area; P.gap = Math.max(P.gap, Math.abs(a.d * a.s - b.d * b.s));
    }
  }
}
const res = [...pairs.values()].filter(p => p.area >= MINA).sort((x, y) => y.area - x.area);
for (const p of res) console.log(p.area.toFixed(1).padStart(8) + ' mm2  gap ' + p.gap.toFixed(3) + '  n(' + [p.n.x, p.n.y, p.n.z].map(x => x.toFixed(2)).join(',') + ') at (' + [p.at.x, p.at.y, p.at.z].map(x => x.toFixed(0)).join(',') + ')  ' + meshes[p.a].label + '  <>  ' + meshes[p.b].label);
console.error(tris.length + ' triangles, ' + meshes.length + ' meshes, ' + res.length + ' coplanar overlapping pairs');
