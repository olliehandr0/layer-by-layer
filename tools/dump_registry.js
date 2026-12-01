// node tools/dump_registry.js ROOT PRINTER_DIR [--views]  ->  JSON on stdout
// Builds one printer's assembled 3D world in node (vendored three.js r128, no DOM) and prints the registry
// that tools/validate.py checks content against: part keys, anchor keys, state keys/values per module,
// camera presets, animation names and the model's visible text strings (canvas fillText arguments).
// The model scripts, modules and camera come from PRINTER_DIR/printer.json (model.scripts, model.modules,
// model.camera). A printer without model scripts (text-only) has nothing to dump.
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const args = process.argv.slice(2);
const VIEWS = args.includes('--views');
const pos = args.filter(a => !a.startsWith('--'));
const ROOT = path.resolve(pos[0] || path.join(__dirname, '..'));
const PDIR = path.resolve(ROOT, pos[1] || 'printers/bambu-p2s');
const rd = p => fs.readFileSync(p, 'utf8');
const cfg = JSON.parse(rd(path.join(PDIR, 'printer.json')));
const model = cfg.model || {};
const scripts = (model.scripts || []).map(s => path.resolve(PDIR, s));
if (!scripts.length) { process.stdout.write(JSON.stringify({ textOnly: true })); process.exit(0); }

global.window = global;
const THREE = require(path.join(ROOT, 'engine/vendor/three/three.min.js'));
global.THREE = Object.assign({}, THREE);
const run = f => vm.runInThisContext(rd(f), { filename: path.relative(ROOT, f) });
run(path.join(ROOT, 'engine/vendor/three/RoundedBoxGeometry.js'));
const warnings = [];
const cw = console.warn; console.warn = function () { warnings.push([].map.call(arguments, String).join(' ')); };
global.PrinterModel = {};
for (const f of scripts) run(f);
const REG = global.PrinterModel;
run(path.join(ROOT, 'engine/viewer.js'));   // DOM-free at load; only PrinterViewer.rig (camera poses, label points) is used here
const W = REG.assemble(global.THREE);
console.warn = cw;
const DEF = REG.DEFAULT_STATE || {};
const camCfg = model.camera || {};

const out = {
  modules: {}, presets: Object.keys(camCfg.presets || {}), anims: [], defaults: DEF,
  headPositions: REG.HEAD_POSITIONS || {}, warnings, scripts: scripts.map(f => path.relative(ROOT, f))
};
const names = model.modules || Object.keys(W.modules || {});
const mods = {};
for (const name of names) {
  const m = (W.modules && W.modules[name]) || W[name] || null;
  if (name === 'tubes' && m) {
    out.modules.tubes = { parts: Object.keys(m.parts || {}), anchors: Object.fromEntries(Object.keys(m.anchors || {}).map(k => [k, 1])), stateKeys: [] };
    continue;
  }
  mods[name] = m;
  if (!m) { out.modules[name] = null; continue; }
  const anchors = {};
  for (const [k, a] of Object.entries(m.anchors || {})) anchors[k] = Array.isArray(a) ? a.length : 1;
  out.modules[name] = {
    parts: Object.keys(m.parts || {}),
    anchors,
    stateKeys: m.stateKeys || [],
    stateValues: m.stateValues || null,
    optionalParts: m.optionalParts || [],
    tools: m.tools ? Object.fromEntries(Object.entries(m.tools).map(([k, v]) => [k, typeof v === 'string' ? v : (v && v.name) || ''])) : {}
  };
}
// animation names: the engine's 'path' (needs W.buildRoute) plus the printer's camera hooks
{
  const rig = global.PrinterViewer.rig(W, { registry: REG, camera: camCfg, state: DEF });
  out.anims = (typeof W.buildRoute === 'function' ? ['path'] : []).concat(Object.keys(rig.anims || {}));
}
// text drawn on the model (canvas textures)
out.modelText = [];
for (const f of scripts) {
  const src = rd(f), m = path.basename(f, '.js');
  for (const x of src.matchAll(/fillText\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g)) out.modelText.push(m + ': ' + x[2]);
}
// triangles in the default state
{
  let tri = 0;
  W.root.traverse(o => {
    if (o.isMesh && o.visible && !o.userData.isGhost) {
      const g = o.geometry;
      tri += g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0);
    }
  });
  out.triangles = Math.round(tri);
}
// smoke: every state value applies without throwing
out.stateErrors = [];
try { W.applyState(DEF); } catch (e) { out.stateErrors.push('defaults: ' + e.message); }
// parts with no visible geometry in the default state (props a step must list in view.show)
{
  const shown = o => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
  const hasMesh = o => { let n = 0; o.traverseVisible(m => { if (m.isMesh && !m.userData.isGhost) n++; }); return n > 0; };
  out.hiddenAtRest = [];
  for (const [name, m] of Object.entries(mods)) if (m) for (const [k, o] of Object.entries(m.parts)) if (!(shown(o) && hasMesh(o))) out.hiddenAtRest.push(name + '.' + k);
}
// --views: apply every step's effective state (defaults + step 1..N state, as the viewer does) plus its
// show/hide lists, then check that every touch/hot/info part has visible geometry and every part cam frames
// something visible. This is what "the 3D view matches the step" means for tools/validate.py. The same
// checks run on printer.json model.places, which also need every highlighted part inside the frame.
if (VIEWS) {
  out.views = [];
  // content.procedures may be one file or a list of files; merge them into one list
  const pl = (cfg.content && cfg.content.procedures) || 'content/procedures.json';
  const procs = [].concat(...(Array.isArray(pl) ? pl : [pl]).map(f => { const j = JSON.parse(rd(path.join(PDIR, f))); return Array.isArray(j) ? j : (j.procedures || []); }));
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
  const shown = o => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
  const hasMesh = o => { let n = 0; o.traverseVisible(m => { if (m.isMesh && !m.userData.isGhost) n++; }); return n > 0; };
  // stage shapes of the 3D panel: desktop (about 700 x 650) and phone (about 368 x 300)
  const FRAMES = [{ name: 'desktop', aspect: 1.08, narrow: false, w: 700 }, { name: 'phone', aspect: 1.23, narrow: true, w: 368 }];
  const cam = new global.THREE.PerspectiveCamera(35, 1.2, 2, 9000);
  const defCam = camCfg.default || out.presets[0];
  const box = new global.THREE.Box3(), ctr = new global.THREE.Vector3();
  // one view in state st: highlighted parts visible, labels (and with parts: true, highlighted part centres)
  // inside the camera frame for each stage shape, and a part cam frames something visible
  function checkView(v, st, frames, push, parts) {
    const changed = [];
    (v.show || []).forEach(k => { const o = W.part(k); if (o) { changed.push([o, o.visible]); o.visible = true; } });
    (v.hide || []).forEach(k => { const o = W.part(k); if (o) { changed.push([o, o.visible]); o.visible = false; } });
    if ((v.where || 'printer') === 'printer') {
      const lit = [];
      for (const kind of ['touch', 'hot', 'info']) for (const k of (v[kind] || [])) {
        const o = W.part(k);
        if (o && !(shown(o) && hasMesh(o))) push(kind + ' ' + k + ' is not visible in this ' + (parts ? 'view\'s' : 'step\'s') + ' state');
        else if (o) lit.push([k, o]);
      }
      if ((v.labels || []).length || (parts && lit.length)) {
        for (const sh of frames) {
          const rig = global.PrinterViewer.rig(W, { registry: REG, camera: camCfg, aspect: sh.aspect, narrow: sh.narrow, state: st });
          const ps = rig.fit(rig.pose(v.cam || defCam), v.labels, sh.aspect, sh.w);
          cam.fov = ps.fov; cam.aspect = sh.aspect; cam.position.copy(ps.pos); cam.lookAt(ps.target);
          cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
          const outside = pt => {
            const c = pt.clone().applyMatrix4(cam.matrixWorldInverse), n = pt.clone().project(cam);
            return c.z > -cam.near || Math.abs(n.x) > 0.97 || Math.abs(n.y) > 0.97;
          };
          for (const l of v.labels || []) {
            if (!l || !l.at || (l.minW && sh.w < l.minW)) continue;
            const pt = rig.labelPoint(l);
            if (pt && outside(pt)) { push('label "' + l.text + '" at ' + l.at + ' is outside the camera frame (' + sh.name + ')'); break; }
          }
          if (parts) for (const [k, o] of lit) {
            if (W.visibleBox) W.visibleBox(o, box); else box.setFromObject(o);
            if (!box.isEmpty() && outside(box.getCenter(ctr))) push(k + ' is outside the camera frame (' + sh.name + ')');
          }
        }
      }
      if (typeof v.cam === 'string' && v.cam.indexOf('.') > 0) {
        const o = W.part(v.cam);
        if (o && !(shown(o) && hasMesh(o)) && !W.anchor(v.cam)) push('cam ' + v.cam + ' frames a part that is not visible');
      }
    }
    changed.reverse().forEach(([o, vis]) => { o.visible = vis; });
  }
  for (const p of procs) {
    let st = Object.assign({}, DEF);
    p.steps.forEach((s, i) => {
      const v = s.view || {};
      if (isObj(v.state)) for (const k in v.state) if (v.state[k] != null) st[k] = v.state[k];
      try { W.applyState(st); } catch (e) { out.views.push([p.id, i + 1, 'applyState threw: ' + e.message]); return; }
      checkView(v, st, FRAMES, msg => out.views.push([p.id, i + 1, msg]), false);
    });
  }
  // model.places: the figures outside the step player show one view each from the default state (viewer.js
  // show without steps). Their stages are wider: a desktop figure (about 630 x 360) and a phone (343 x 258).
  out.places = [];
  const PFRAMES = [{ name: 'figure', aspect: 1.75, narrow: false, w: 630 }, { name: 'phone', aspect: 1.33, narrow: true, w: 343 }];
  for (const [id, pl] of Object.entries((cfg.model && cfg.model.places) || {})) {
    const v = (pl && isObj(pl.view)) ? pl.view : {};
    const st = Object.assign({}, DEF);
    if (isObj(v.state)) for (const k in v.state) if (v.state[k] != null) st[k] = v.state[k];
    try { W.applyState(st); } catch (e) { out.places.push([id, 'applyState threw: ' + e.message]); continue; }
    checkView(v, st, PFRAMES, msg => out.places.push([id, msg]), true);
  }
  W.applyState(DEF);
}
process.stdout.write(JSON.stringify(out));
