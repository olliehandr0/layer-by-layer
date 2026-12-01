/*
 * viewer.js - the shared interactive 3D view (three.js r128, global THREE + OrbitControls). Printer-agnostic:
 * the model, its state vocabulary, camera presets and any special framing come from the printer folder.
 * No page UI here: the app owns the steps, this file owns the canvas, the labels over it and the camera.
 *
 *   var v = PrinterViewer.create(canvasEl, { registry, camera, ringParts, modelName, reducedMotion, container,
 *                                            resetButton, preserveDrawingBuffer });
 *        registry   the printer's model registry (window.PrinterModel after its model scripts ran): it must have
 *                   assemble(THREE) -> world, and may have DEFAULT_STATE and camera(W, env, THREE, presets) hooks
 *        camera     printer.json model.camera: { presets: {name: {t, d, r, fov, off}}, default: 'overview' }
 *        ringParts  printer.json model.camera.ring_parts: parts that keep their colour and get a ring marker
 *        modelName  for the canvas label ("3D model of a <modelName>")
 *   v.show(view, { steps, index, state, instant, keepCamera })
 *        view = { cam, touch[], hot[], info[], hide[], show[], labels[], state{}, note, where, anim }  (docs/CONTRACT.md)
 *        steps + index: the effective state is defaults + steps[0].view.state + ... + steps[index].view.state
 *        state: a full state to use instead; otherwise defaults + view.state
 *        keepCamera: leave the camera where it is (off-printer steps)
 *   v.setState(delta | full, { replace })   merge into the current state (replace: start from defaults)
 *   v.resetView()     back to the current step's framing
 *   v.setControls({ enabled, zoom, pan })   what the mouse and fingers may do (all on by default)
 *   v.dispose()
 *   v.world           the assembled model
 *   v.ok              false when WebGL is not available: a notice replaces the canvas and every call is a no-op
 *
 *   PrinterViewer.effectiveState(steps, i, defaults), PrinterViewer.rig(W, opts)
 *
 * cam: a preset name, a "module.key" part spec (framed from the front, or by the printer's camera hooks), or
 *      { t: anchor spec | [x, y, z], d: [dx, dy, dz], r: distance, fov, off }. All in the printer's rest frame.
 * Colours: the scene background and the highlight colours come from the CSS tokens --scene, --touch,
 *      --hot, --info and --edge, re-read when the theme changes.
 */
(function () {
  'use strict';
  var G = typeof window !== 'undefined' ? window : globalThis;
  var PRIORITY = { hot: 0, touch: 1, focus: 2, info: 3 };

  function clone(o) { var r = {}; for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) r[k] = o[k]; return r; }
  function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function merge(base, delta) {
    var r = clone(base);
    if (isObj(delta)) for (var k in delta) if (Object.prototype.hasOwnProperty.call(delta, k) && delta[k] != null) r[k] = delta[k];
    return r;
  }
  // step N's effective state = defaults + step 1 state + ... + step N state (string states are notes, skipped)
  function effectiveState(steps, i, defs) {
    var s = clone(defs || {});
    if (!Array.isArray(steps)) return s;
    var n = Math.min(i == null ? steps.length - 1 : i, steps.length - 1);
    for (var k = 0; k <= n; k++) {
      var v = steps[k] && (steps[k].view || steps[k]);
      if (v && isObj(v.state)) s = merge(s, v.state);
    }
    return s;
  }
  function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
  function ease(x) { return x * x * (3 - 2 * x); }

  /* ================================================================== fallback (no WebGL) */
  function createFallback(canvas, stage, opts, err) {
    var note = document.createElement('div');
    note.className = 'v-fallback';
    note.setAttribute('role', 'note');
    note.innerHTML = '<strong>The 3D view can\'t start in this browser.</strong>' +
      '<span>It needs WebGL, which is turned off or not supported here. Every step, checklist and link below still works.</span>';
    if (canvas) canvas.hidden = true;
    if (stage) { stage.classList.add('v-nogl'); stage.appendChild(note); }
    if (G.console) console.warn('3D view unavailable:', err && (err.message || err));
    var noop = function () {};
    return {
      ok: false, error: String(err && err.message || err || 'no WebGL'), world: null,
      show: noop, setState: function () { return null; }, resetView: noop, renderNow: noop, resize: noop, settle: noop, setControls: noop,
      setTheme: noop, part: function () { return null; }, info: function () { return { ok: false }; },
      dispose: function () { if (note.parentNode) note.parentNode.removeChild(note); if (canvas) canvas.hidden = false; if (stage) stage.classList.remove('v-nogl'); }
    };
  }

  function create(canvas, opts) {
    opts = opts || {};
    var stage = opts.container || (canvas && canvas.parentNode);
    try {
      if (!canvas || !G.THREE || !THREE.WebGLRenderer) throw new Error('3D library did not load');
      var R = opts.registry || G.PrinterModel;
      if (!R || typeof R.assemble !== 'function') throw new Error('3D model scripts did not load');
      return createGL(canvas, stage, opts, R);
    } catch (e) {
      return createFallback(canvas, stage, opts, e);
    }
  }

  /* ================================================================== camera rig (DOM-free)
   * Where the camera goes for a view's cam spec, and where a label's dot is in world space. No renderer here,
   * so tools/dump_registry.js can run it in node and check that every label lands inside the step's frame.
   * env = { aspect(), narrow(), state() }; R = the printer's model registry; cam = printer.json model.camera.
   * A printer's registry may add camera(W, env, THREE, presets) -> { pose(cam), labelPoint(label),
   * skipHighlight(spec, kind, state), anims }: what it returns replaces the generic framing below. */
  function makeRig(W, env, R, camCfg) {
    camCfg = camCfg || {};
    var PRESETS = camCfg.presets || {};
    var DEF = camCfg['default'] || Object.keys(PRESETS)[0] || '';
    var hooks = (R && typeof R.camera === 'function') ? (R.camera(W, env, THREE, PRESETS) || {}) : {};
    var q = new THREE.Quaternion(), sphr = new THREE.Sphere(), fbox = new THREE.Box3();
    function vec(a) { return new THREE.Vector3(+a[0] || 0, +a[1] || 0, +a[2] || 0); }
    function rotToWorld(v) {
      if (!W.pose) return v;
      W.pose.updateWorldMatrix(true, false); W.pose.getWorldQuaternion(q); return v.applyQuaternion(q);
    }
    function toWorld(v) { return W.toWorld ? W.toWorld(v) : v; }
    function fitFactor() { var a = env.aspect() || 1.2; return a < 1.18 ? 1.18 / a : 1; }
    function modelCentre() {
      var b = new THREE.Box3().setFromObject(W.root), c = new THREE.Vector3();
      return b.isEmpty() ? c : b.getCenter(c);
    }
    // generic: a preset or {t, d, r, fov, off}; t is an anchor/part spec or [x, y, z] in the rest frame
    function presetPose(v) {
      var t = null;
      if (typeof v.t === 'string') { t = W.locate(v.t); if (t && v.off) t.add(rotToWorld(vec(v.off))); }
      else if (Array.isArray(v.t)) t = toWorld(vec(v.t));
      if (!t) t = modelCentre();
      var d = rotToWorld(vec(v.d || [0.3, 0.25, 1])).normalize();
      var r = (+v.r || 600) * fitFactor();
      return { pos: t.clone().addScaledVector(d, r), target: t, fov: +v.fov || 35 };
    }
    // generic: frame a part from the front-right, far enough back that its visible bounds fit
    function framePart(spec) {
      var c = W.locate(spec);
      if (!c) return null;
      var obj = W.part(spec), rad = 30;
      if (obj) {
        if (W.visibleBox) W.visibleBox(obj, fbox); else fbox.setFromObject(obj);
        if (!fbox.isEmpty()) { fbox.getBoundingSphere(sphr); rad = sphr.radius + sphr.center.distanceTo(c) * 0.6; }
      }
      rad = clamp(rad, 14, 700);
      var fov = rad < 70 ? 50 : (rad < 160 ? 42 : 35);
      var dist = Math.max(85, rad / Math.sin(fov * Math.PI / 360) * 1.15) * fitFactor();
      var d = rotToWorld(vec([0.3, 0.25, 1])).normalize();
      return { pos: c.clone().addScaledVector(d, dist), target: c, fov: fov };
    }
    function viewPose(cam) {
      if (hooks.pose) { var hp = hooks.pose(cam); if (hp) return hp; }
      if (typeof cam === 'string') {
        if (PRESETS[cam]) return presetPose(PRESETS[cam]);
        if (cam.indexOf('.') > 0) { var fp = framePart(cam); if (fp) return fp; }
      } else if (isObj(cam) && cam.t != null) return presetPose(cam);
      return PRESETS[DEF] ? presetPose(PRESETS[DEF]) : presetPose({ t: null, d: [0.6, 0.35, 1], r: 1400 });
    }
    function labelWorld(l) {
      if (hooks.labelPoint) return hooks.labelPoint(l);
      var p = (l.follow && W.follow) ? W.follow(l.at, l.follow) : W.locate(l.at);
      if (p && l.up) p.y += l.up;
      return p;
    }
    // Make sure every label dot of the step lands inside the frame (with room for its tag): widen the
    // field of view first (up to 72 degrees), then back the camera off along its line of sight.
    var fF = new THREE.Vector3(), fR = new THREE.Vector3(), fU = new THREE.Vector3(), fV = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
    function fitLabels(p, labels, aspect, width) {
      var pts = [];
      (labels || []).forEach(function (l) {
        if (!l || !l.at || !l.text || (l.minW && width < l.minW)) return;
        var pt = labelWorld(l);
        if (pt) pts.push(pt);
      });
      if (!pts.length) return p;
      var pos = p.pos.clone(), fov = p.fov, MAXF = 72, MARGIN = 0.8;
      fF.copy(p.target).sub(pos).normalize();
      fR.crossVectors(fF, UP);
      if (fR.lengthSq() < 1e-6) fR.set(1, 0, 0);
      fR.normalize();
      fU.crossVectors(fR, fF).normalize();
      for (var it = 0; it < 24; it++) {
        var need = 0, behind = 0;
        for (var i = 0; i < pts.length; i++) {
          fV.copy(pts[i]).sub(pos);
          var z = fV.dot(fF);
          if (z < 12) { behind = Math.max(behind, 12 - z); continue; }
          need = Math.max(need, Math.abs(fV.dot(fR)) / z / (aspect || 1.2), Math.abs(fV.dot(fU)) / z);
        }
        need /= MARGIN;
        if (behind) { pos.addScaledVector(fF, -(behind + 10)); continue; }
        if (need <= Math.tan(fov * Math.PI / 360)) break;
        var want = 2 * Math.atan(need) * 180 / Math.PI;
        if (want <= MAXF) { fov = want; break; }
        fov = MAXF;
        pos.addScaledVector(fF, -Math.max(10, pos.distanceTo(p.target) * 0.15));
      }
      return { pos: pos, target: p.target, fov: fov };
    }
    return {
      pose: viewPose, labelPoint: labelWorld, fit: fitLabels, defaultCam: DEF,
      anims: hooks.anims || {},
      skipHighlight: hooks.skipHighlight || function () { return false; }
    };
  }

  /* ================================================================== WebGL viewer */
  function createGL(canvas, stage, opts, R) {
    var KEEP = opts.ringParts || {};
    function defaults() { return clone(R.DEFAULT_STATE || {}); }
    var reducedMQ = G.matchMedia ? G.matchMedia('(prefers-reduced-motion: reduce)') : null;
    function isReduced() { return opts.reducedMotion != null ? !!opts.reducedMotion : !!(reducedMQ && reducedMQ.matches); }

    var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, preserveDrawingBuffer: !!opts.preserveDrawingBuffer });
    renderer.setPixelRatio(Math.min(G.devicePixelRatio || 1, 2));
    renderer.localClippingEnabled = true;     // a print on the plate is revealed layer by layer (engine/printsim.js)
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', '3D model of ' + (opts.modelName ? 'a ' + opts.modelName : 'the printer') + '. Drag to rotate, scroll or pinch to zoom.');

    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(35, 1.2, 2, 9000);
    var controls = THREE.OrbitControls ? new THREE.OrbitControls(camera, canvas) : null;
    if (controls) {
      controls.enableDamping = true;
      controls.dampingFactor = 0.09;
      controls.minDistance = 30;
      controls.maxDistance = 3600;
      controls.rotateSpeed = 0.8;
    }
    var target = controls ? controls.target : new THREE.Vector3();

    /* ---- touch: a swipe up or down always scrolls the page, even when the model fills the screen. One finger turns
     * the model only once it moves sideways; two fingers pinch to zoom and turn it any way (OrbitControls). The
     * one-finger touch is kept from OrbitControls (it would block the page's scrolling) by listening first, on the
     * canvas's parent in the capture phase. */
    if (controls && canvas) {
      canvas.style.touchAction = 'pan-y';
      if (THREE.TOUCH) controls.touches.TWO = THREE.TOUCH.DOLLY_ROTATE;
      var tq = null, tHost = canvas.parentNode || canvas, tSph = new THREE.Spherical(), tOff = new THREE.Vector3();
      tHost.addEventListener('touchstart', function (e) {
        tq = null;
        if (!controls.enabled || e.target !== canvas || e.touches.length !== 1) return;   // two fingers: OrbitControls
        tq = { x: e.touches[0].clientX, y: e.touches[0].clientY, turn: false, scroll: false };
        tq.lx = tq.x; tq.ly = tq.y;
        e.stopPropagation();
      }, { capture: true, passive: true });
      tHost.addEventListener('touchmove', function (e) {
        if (!tq) return;
        if (e.touches.length !== 1) { tq = null; return; }
        e.stopPropagation();
        if (tq.scroll) return;
        var t = e.touches[0];
        if (!tq.turn) {
          var dx = t.clientX - tq.x, dy = t.clientY - tq.y;
          if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
          if (Math.abs(dy) >= Math.abs(dx)) { tq.scroll = true; return; }   // up or down: the page scrolls
          tq.turn = true;
          controls.dispatchEvent({ type: 'start' });
        }
        if (e.cancelable) e.preventDefault();
        var h = canvas.clientHeight || 400, k = 2 * Math.PI * controls.rotateSpeed / h;
        tOff.copy(camera.position).sub(target);
        tSph.setFromVector3(tOff);
        tSph.theta -= (t.clientX - tq.lx) * k;
        tSph.phi = clamp(tSph.phi - (t.clientY - tq.ly) * k, Math.max(0.01, controls.minPolarAngle), Math.min(Math.PI - 0.01, controls.maxPolarAngle));
        tq.lx = t.clientX; tq.ly = t.clientY;
        camera.position.copy(target).add(tOff.setFromSpherical(tSph));
        camera.lookAt(target);
        controls.update();
        controls.dispatchEvent({ type: 'change' });
      }, { capture: true, passive: false });
      var tEnd = function (e) {
        if (!tq) return;
        e.stopPropagation();
        if (tq.turn) controls.dispatchEvent({ type: 'end' });
        tq = null;
      };
      tHost.addEventListener('touchend', tEnd, { capture: true, passive: true });
      tHost.addEventListener('touchcancel', tEnd, { capture: true, passive: true });
    }

    var W = R.assemble(THREE);
    scene.add(W.root);

    /* ---- lights: hemisphere + key + rim (+ soft fill and the chamber light) ---- */
    var hemi = new THREE.HemisphereLight(0xf2f6fb, 0x3a4048, 0.7);
    scene.add(hemi);
    var key = new THREE.DirectionalLight(0xffffff, 0.78); key.position.set(700, 1400, 1000); scene.add(key);
    var rim = new THREE.DirectionalLight(0xcfe0ff, 0.5); rim.position.set(-900, 700, -1100); scene.add(rim);
    var fill = new THREE.DirectionalLight(0xffffff, 0.22); fill.position.set(-900, 250, 700); scene.add(fill);
    var lamp = new THREE.PointLight(0xfff3df, 0.45, 900); lamp.position.set(0, 455, 40); scene.add(lamp);
    var camLamp = new THREE.PointLight(0xfff4e6, 0.5, 600); camLamp.position.set(-165, 370, 100); scene.add(camLamp);

    /* ---- subtle edge lines on dark parts, so black parts read ---- */
    var edgeMat = new THREE.LineBasicMaterial({ color: 0xaab4bd, transparent: true, opacity: 0.22, depthWrite: false });
    (function () {
      var cache = new Map(), todo = [];
      W.root.traverse(function (o) {
        if (!o.isMesh || o.userData.noEdges || o.userData.isGhost) return;
        var m = o.material, g = o.geometry;
        if (!m || Array.isArray(m) || m.transparent || !m.color || !g || !g.attributes || !g.attributes.position) return;
        if (g.type === 'TubeGeometry') return;
        var c = m.color;
        if (0.3 * c.r + 0.59 * c.g + 0.11 * c.b > 0.2) return;
        var tris = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
        if (tris > 6000) return;
        todo.push(o);
      });
      todo.forEach(function (o) {
        var eg = cache.get(o.geometry.uuid);
        if (!eg) { eg = new THREE.EdgesGeometry(o.geometry, 32); cache.set(o.geometry.uuid, eg); }
        var ls = new THREE.LineSegments(eg, edgeMat);
        ls.name = o.name + '_edges';
        ls.userData.isEdge = true;
        ls.raycast = function () {};
        o.add(ls);
      });
    })();

    /* ---- theme (CSS tokens) ---- */
    var COLORS = { touch: new THREE.Color(0xf2a900), hot: new THREE.Color(0xd23a2c), info: new THREE.Color(0x0f9fbf) };
    function cssColor(name, fb) {
      var c = new THREE.Color(fb);
      try {
        var v = getComputedStyle(stage || document.documentElement).getPropertyValue(name).trim();
        if (v) c.setStyle(v);
      } catch (e) { /* keep the fallback */ }
      return c;
    }
    function mkGhost() {
      return new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false, depthFunc: THREE.GreaterDepth,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4
      });
    }
    var ghostMats = { touch: mkGhost(), info: mkGhost() };
    var routeMat = new THREE.MeshBasicMaterial({ color: 0x19b6d4, transparent: true, opacity: 0.8, depthTest: false, depthWrite: false });
    function themeScene() {
      scene.background = cssColor('--scene', '#dde3e9');
      COLORS.touch.copy(cssColor('--touch', '#f2a900'));
      COLORS.hot.copy(cssColor('--hot', '#d23a2c'));
      COLORS.info.copy(cssColor('--info', '#0f9fbf'));
      edgeMat.color.copy(cssColor('--edge', '#aab4bd'));
      ghostMats.touch.color.copy(COLORS.touch);
      ghostMats.info.color.copy(COLORS.info);
      routeMat.color.copy(COLORS.info);
      dirty = true;
    }

    /* ---- highlights: emissive glow per part + x-ray ghost where the part is hidden behind others ---- */
    function mkRingTex(lw) {
      var c = document.createElement('canvas');
      c.width = c.height = 256;
      var g = c.getContext('2d');
      g.strokeStyle = '#ffffff'; g.lineWidth = lw * 4;
      g.beginPath(); g.arc(128, 128, 128 - lw * 2 - 4, 0, Math.PI * 2); g.stroke();
      return new THREE.CanvasTexture(c);
    }
    var ringTex = mkRingTex(6), ringTexThin = mkRingTex(2.2);
    var hl = [], ghosts = [], rings = [];
    var bb = new THREE.Box3(), bs = new THREE.Sphere(), pc = new THREE.Vector3();
    function ringScale(D) {
      var cap = Math.max(10, Math.min(D * 1.6, D + 20));
      camera.updateMatrixWorld();
      var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (var i = 0; i < 8; i++) {
        pc.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(camera.matrixWorldInverse);
        if (pc.z > -camera.near) return [cap, cap];
        pc.applyMatrix4(camera.projectionMatrix);
        x0 = Math.min(x0, pc.x); x1 = Math.max(x1, pc.x); y0 = Math.min(y0, pc.y); y1 = Math.max(y1, pc.y);
      }
      var th = Math.tan(camera.fov * Math.PI / 360) * bs.center.distanceTo(camera.position);
      var sx = (x1 - x0) / 2 * th * camera.aspect, sy = (y1 - y0) / 2 * th;
      return [Math.max(10, Math.min(cap, sx * 1.25 + 8)), Math.max(10, Math.min(cap, sy * 1.25 + 8))];
    }
    function clearHighlights() {
      hl.forEach(function (h) {
        h.mats.forEach(function (m, i) { var s = h.snap[i]; m.emissive.copy(s.c); m.emissiveIntensity = s.i; });
      });
      hl = [];
      ghosts.forEach(function (g) { if (g.parent) g.parent.remove(g); });
      ghosts = [];
      rings = [];
    }
    function addRing(kind, obj, spec) {
      var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTex, color: COLORS[kind], depthTest: false, depthWrite: false, transparent: true }));
      sp.renderOrder = 998;
      sp.userData.isGhost = true;
      sp.raycast = function () {};
      scene.add(sp);
      ghosts.push(sp);
      rings.push({ sp: sp, obj: obj, kind: kind, spec: spec, at: KEEP[spec].at, d: KEEP[spec].d });
    }
    function placeRings() {
      rings.forEach(function (r) {
        if (!r.obj.visible) { r.sp.visible = false; return; }
        if (r.at) {
          var p = W.follow(r.at, r.spec);
          r.sp.visible = !!p;
          if (p) { r.sp.position.copy(p); r.sp.scale.set(r.d, r.d, 1); }
          return;
        }
        W.visibleBox(r.obj, bb);
        if (bb.isEmpty()) { r.sp.visible = false; return; }
        bb.getBoundingSphere(bs);
        var sc = ringScale(bs.radius * 2);
        var tx = Math.max(sc[0], sc[1]) > 80 ? ringTexThin : ringTex;
        if (r.sp.material.map !== tx) { r.sp.material.map = tx; r.sp.material.needsUpdate = true; }
        r.sp.visible = true;
        r.sp.position.copy(bs.center);
        r.sp.scale.set(sc[0], sc[1], 1);
      });
    }
    var missing = [];
    function setHighlights(v) {
      clearHighlights();
      var all = [].concat(v.info || [], v.touch || [], v.hot || []);
      ['info', 'touch', 'hot'].forEach(function (kind) {
        (v[kind] || []).forEach(function (spec) {
          // the printer's camera hooks can skip a highlight (for example a touchscreen that already draws the button)
          if (rig.skipHighlight(spec, kind, curState)) return;
          var obj = W.part(spec);
          if (!obj) { if (missing.indexOf(spec) < 0) { missing.push(spec); if (G.console) console.warn('3D view: no part', spec); } return; }
          var mats = [], meshes = [], keep = !!KEEP[spec];
          obj.traverse(function (o) {
            if (!o.isMesh || o.userData.isGhost || o.userData.noGhost) return;
            meshes.push(o);
            [].concat(o.material).forEach(function (m) {
              if (m && m.emissive && !m.emissiveMap && mats.indexOf(m) < 0) mats.push(m);
            });
          });
          hl.push({ kind: kind, mats: mats, soft: keep, snap: mats.map(function (m) { return { c: m.emissive.clone(), i: m.emissiveIntensity }; }) });
          if (kind === 'hot') return;
          if (keep) { if (!(KEEP[spec].skipWith && all.indexOf(KEEP[spec].skipWith) >= 0)) addRing(kind, obj, spec); return; }
          meshes.forEach(function (ms) {
            var g = new THREE.Mesh(ms.geometry, ghostMats[kind]);
            g.userData.isGhost = true;
            g.renderOrder = 900;
            g.raycast = function () {};
            ms.add(g);
            ghosts.push(g);
          });
        });
      });
    }
    function updateHighlights(t) {
      var a = isReduced() ? 0.6 : 0.38 + 0.42 * (0.5 + 0.5 * Math.sin(t * 4.2));
      hl.forEach(function (h) {
        var inten = h.kind === 'info' ? 0.45 : (h.kind === 'hot' ? 0.12 + 0.8 * a : a);
        if (h.soft) inten = Math.min(inten, 0.12);
        h.mats.forEach(function (m) { m.emissive.copy(COLORS[h.kind]); m.emissiveIntensity = inten; });
      });
      for (var i = 0; i < ghosts.length; i++) {
        var g = ghosts[i];
        if (g.isMesh && g.parent && g.geometry !== g.parent.geometry) g.geometry = g.parent.geometry;
      }
      if (rings.length) {
        placeRings();
        rings.forEach(function (r) { r.sp.material.color.copy(COLORS[r.kind]); r.sp.material.opacity = 0.35 + 0.65 * a; });
      }
    }

    /* ---- per-step hidden parts ---- */
    var hidden = [];
    function restoreHidden() {
      hidden.forEach(function (h) { h.o.visible = h.v; });
      hidden = [];
    }
    function applyHide(list) {
      (list || []).forEach(function (k) {
        var o = W.part(k);
        if (o) { hidden.push({ o: o, v: o.visible }); o.visible = false; }
      });
    }
    // view.show: parts that are hidden by default (toolhead.inletPlug, the hand tools, the paper sheet...)
    function applyShow(list) {
      (list || []).forEach(function (k) {
        var o = W.part(k);
        if (o && !o.visible) { hidden.push({ o: o, v: o.visible }); o.visible = true; }
      });
    }

    /* ---- filament route: x-ray line + travelling dot (anim 'path') ---- */
    var route = null, routeMesh = null, routeOn = false;
    var dot = new THREE.Group();
    var haloTex;
    (function () {
      var core = new THREE.Mesh(new THREE.SphereGeometry(4.2, 16, 12),
        new THREE.MeshBasicMaterial({ color: 0xfff7d6, depthTest: false, depthWrite: false, transparent: true }));
      core.renderOrder = 999;
      dot.add(core);
      var c = document.createElement('canvas');
      c.width = c.height = 64;
      var g = c.getContext('2d');
      var gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, 'rgba(255,240,170,1)'); gr.addColorStop(0.35, 'rgba(255,200,60,0.55)'); gr.addColorStop(1, 'rgba(255,190,40,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
      haloTex = new THREE.CanvasTexture(c);
      var halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, depthTest: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending }));
      halo.scale.set(44, 44, 1);
      halo.renderOrder = 998;
      dot.add(halo);
    })();
    dot.visible = false;
    scene.add(dot);
    function buildRouteLine() {
      route = W.buildRoute();
      var curve = new THREE.Curve();
      curve.getPoint = function (t, tgt) { return route.at(t, tgt || new THREE.Vector3()); };
      var geo = new THREE.TubeGeometry(curve, 1400, 1.5, 6, false);
      if (!routeMesh) {
        routeMesh = new THREE.Mesh(geo, routeMat);
        routeMesh.name = 'routeLine';
        routeMesh.renderOrder = 996;
        routeMesh.userData.noEdges = true;
        scene.add(routeMesh);
      } else { routeMesh.geometry.dispose(); routeMesh.geometry = geo; }
    }
    function showRoute(on) {
      routeOn = on;
      if (on && W.buildRoute) buildRouteLine();
      if (routeMesh) routeMesh.visible = on;
      if (!on) dot.visible = false;
    }
    var ANIMS = {
      path: {
        enter: function () { showRoute(true); dot.visible = !isReduced(); },
        update: function (t) { if (route) route.at((t % 11) / 11, dot.position); },
        final: function () { dot.visible = false; },
        exit: function () { showRoute(false); }
      }
    };
    if (typeof W.buildRoute !== 'function') delete ANIMS.path;   // 'path' needs a filament route from the model

    /* ---- labels: HTML tags with leader lines, placed so they don't cover each other ---- */
    var labelsEl = document.createElement('div');
    labelsEl.className = 'v-labels';
    labelsEl.setAttribute('aria-hidden', 'true');
    if (stage) stage.appendChild(labelsEl);
    var tags = [];
    function narrow() { return (stage ? stage.clientWidth : 800) < 560; }
    function labelText(l) { return (l.short && narrow()) ? l.short : l.text; }
    function setLabels(list) {
      labelsEl.innerHTML = '';
      tags = (list || []).filter(function (l) { return l && l.at && l.text; }).map(function (l, i) {
        var el = document.createElement('div');
        var cls = l.cls && /^[a-z-]+$/.test(l.cls) ? ' ' + l.cls : '';
        el.className = 'v-tag' + cls + (l.side ? ' ' + l.side : (l.below ? ' below' : ''));
        el.setAttribute('data-side', l.side || '');
        el.textContent = labelText(l);
        labelsEl.appendChild(el);
        return { el: el, l: l, w: 0, h: 0, i: i, pr: PRIORITY[l.cls] != null ? PRIORITY[l.cls] : 4 };
      });
      tags.forEach(function (tg) { tg.w = tg.el.offsetWidth; tg.h = tg.el.offsetHeight; });
    }
    function labelWorld(l) { return rig.labelPoint(l); }
    var pv = new THREE.Vector3();
    function project(p, w, h) {
      pv.copy(p).applyMatrix4(camera.matrixWorldInverse);
      if (pv.z > -camera.near) return null;
      pv.copy(p).project(camera);
      return { x: (pv.x + 1) / 2 * w, y: (1 - pv.y) / 2 * h };
    }
    function hits(r, placed) {
      for (var q = 0; q < placed.length; q++) {
        var o = placed[q];
        if (r.x0 < o.x1 && r.x1 > o.x0 && r.y0 < o.y1 && r.y1 > o.y0) return o;
      }
      return null;
    }
    function hideTag(tg) { tg.el.style.visibility = 'hidden'; }
    function updateLabels() {
      if (!stage) return;
      var w = stage.clientWidth, h = stage.clientHeight, placed = [];
      var small = w < 520, maxN = small ? 3 : 6, shown = 0;
      camera.updateMatrixWorld();
      // first pass: where every dot lands; dots are obstacles, so no label covers another label's dot
      tags.forEach(function (tg) {
        tg.s = null;
        if (tg.l.minW && w < tg.l.minW) return;
        if (tg.l.ifVisible) { var vp = W.part(tg.l.ifVisible); if (vp && !vp.visible) return; }
        var p = labelWorld(tg.l), s = p && project(p, w, h);
        if (!s || s.x < 2 || s.x > w - 2 || s.y < 2 || s.y > h - 2) return;
        tg.s = s;
        placed.push({ x0: s.x - 6, x1: s.x + 6, y0: s.y - 6, y1: s.y + 6, own: tg });
      });
      var order = tags.slice().sort(function (a, b) { return a.pr - b.pr || a.i - b.i; });
      order.forEach(function (tg) {
        if (!tg.s || shown >= maxN) { hideTag(tg); return; }
        if (!tg.w) { tg.w = tg.el.offsetWidth; tg.h = tg.el.offsetHeight; }
        var others = placed.filter(function (o) { return o.own !== tg; });
        var s = tg.s;
        var side = tg.l.side || '', sl = 14 + (tg.l.lead || 0);
        if (side) {
          var fitR = s.x + sl + tg.w <= w - 4, fitL = s.x - sl - tg.w >= 4;
          if (side === 'right' && !fitR) side = fitL ? 'left' : '';
          else if (side === 'left' && !fitL) side = fitR ? 'right' : '';
        }
        if ((tg.el.getAttribute('data-side') || '') !== side) {
          tg.el.classList.remove('left', 'right');
          if (side) tg.el.classList.add(side);
          tg.el.setAttribute('data-side', side);
        }
        if (side) {
          var sx = side === 'right' ? s.x + sl : s.x - sl - tg.w;
          var sy = s.y - tg.h / 2;
          var rr = { x0: sx - 3, x1: sx + tg.w + 3, y0: sy - 2, y1: sy + tg.h + 2 };
          if (hits(rr, others) || sy < 0 || sy + tg.h > h) { hideTag(tg); return; }
          placed.push(rr);
          placed.push({ x0: Math.min(s.x, side === 'right' ? sx : sx + tg.w) - 4, x1: Math.max(s.x, side === 'right' ? sx : sx + tg.w) + 4, y0: s.y - 4, y1: s.y + 4 });
          tg.el.classList.remove('below');
          tg.el.style.visibility = 'visible';
          tg.el.style.transform = 'translate(' + Math.round(sx) + 'px,' + Math.round(sy) + 'px)';
          tg.el.style.setProperty('--lead', sl + 'px');
          tg.el.style.setProperty('--dx', '0px');
          shown++;
          return;
        }
        var dx = 0, x0 = s.x - tg.w / 2;
        if (x0 < 4) dx = 4 - x0; else if (x0 + tg.w > w - 4) dx = (w - 4) - (x0 + tg.w);
        function fit(bl) {
          var ld = 12 + (tg.l.lead || 0), r = null, hit = null;
          for (var k = 0; k < 8; k++) {
            var y0 = bl ? s.y + ld : s.y - ld - tg.h;
            r = { x0: x0 + dx - 3, x1: x0 + dx + tg.w + 3, y0: y0 - 2, y1: y0 + tg.h + 2 };
            hit = hits(r, others);
            if (!hit) break;
            ld += bl ? (hit.y1 - r.y0 + 1) : (r.y1 - hit.y0 + 1);
          }
          return { lead: ld, rect: r, out: r.y0 < 0 || r.y1 > h, clash: !!hit, long: ld > Math.max(90, h * 0.4) };
        }
        var below = !!tg.l.below, res = fit(below);
        if (res.out || res.clash || res.long) {
          var alt = fit(!below);
          if (!alt.out && !alt.clash && !alt.long) { below = !below; res = alt; }
        }
        // still covering something, off the stage, or a leader too long to read: drop it
        if (res.out || res.clash || (res.long && small)) { hideTag(tg); return; }
        var lead = res.lead, rect = res.rect;
        tg.el.classList.toggle('below', below);
        placed.push(rect);
        var ty = below ? s.y + lead : s.y - lead - tg.h;
        placed.push({ x0: s.x - 4, x1: s.x + 4, y0: Math.min(s.y, ty + (below ? 0 : tg.h)) - 4, y1: Math.max(s.y, ty + (below ? 0 : tg.h)) + 4 });
        tg.el.style.visibility = 'visible';
        tg.el.style.transform = 'translate(' + Math.round(x0 + dx) + 'px,' + Math.round(ty) + 'px)';
        tg.el.style.setProperty('--lead', Math.round(lead) + 'px');
        tg.el.style.setProperty('--dx', Math.round(dx) + 'px');
        shown++;
      });
    }

    /* ---- exploded view: each module, then its parts, pushed out from their centres ----
     * Works on any model: the printer's modules (W.modules) when it has them, else the children of the scene root.
     * The offsets go on just before a frame is drawn and come off right after it, so the model's own state code
     * (head, bed, doors), its anchors and the camera framing never see them. Labels and the route hide meanwhile. */
    var EX = { amt: 0, from: 0, to: 0, t0: 0, anim: false, units: null };
    var K_EX = [0.8, 1.1, 0.6], EX_DEPTH = 2, exV = new THREE.Vector3();
    function meshCount(o) { var n = 0; o.traverse(function (x) { if (x.isMesh && !x.userData.isGhost && !x.userData.isEdge) n++; }); return n; }
    function boxOf(o, b) { return W.visibleBox ? W.visibleBox(o, b) : b.setFromObject(o); }
    function explodeUnits() {
      W.root.updateMatrixWorld(true);
      var units = [], whole = boxOf(W.root, new THREE.Box3());
      if (whole.isEmpty()) return units;
      var c0 = whole.getCenter(new THREE.Vector3()), s0 = whole.getSize(new THREE.Vector3()).length();
      function add(o, centre, off) {
        var p = o.parent;
        if (!p || off.lengthSq() < 0.25) return;
        var a = p.worldToLocal(centre.clone()), b = p.worldToLocal(centre.clone().add(off));
        units.push({ o: o, off: b.sub(a), save: new THREE.Vector3() });
      }
      // Parts that wrap around their parent's centre (shells, liners, frames) can't move away from it; their
      // own pieces spread instead, and the bigger the wrapper the further they go, so nested layers come apart.
      function kids(node, centre, depth, mult) {
        var items = [];
        node.children.forEach(function (c) {
          if (!c.visible || c.isLight || c.isCamera || c.userData.isGhost || c.userData.isEdge || c.userData.noExplode) return;
          var b = boxOf(c, new THREE.Box3());
          if (!b.isEmpty()) items.push({ c: c, b: b, vol: b.getSize(exV).x * exV.y * exV.z, wrap: false });
        });
        if (items.length < 2) return;
        var wraps = items.filter(function (it) { return it.b.containsPoint(centre); });
        wraps.sort(function (a, b) { return a.vol - b.vol; });
        wraps.forEach(function (it, i) { it.wrap = true; it.rank = i; });
        items.forEach(function (it) {
          var cc = it.b.getCenter(new THREE.Vector3());
          add(it.c, cc, cc.clone().sub(centre).multiplyScalar(K_EX[depth] * mult));
          if (depth < EX_DEPTH && it.b.getSize(exV).length() > s0 * 0.16 && meshCount(it.c) >= 6) {
            kids(it.c, cc, depth + 1, it.wrap ? 1 + 0.45 * it.rank : 1);
          }
        });
      }
      var mods = [];
      if (W.modules) Object.keys(W.modules).forEach(function (k) { var g = W.modules[k] && W.modules[k].group; if (g) mods.push(g); });
      if (W.tubes && W.tubes.group) mods.push(W.tubes.group);
      if (!mods.length) { kids(W.root.children.length === 1 ? W.root.children[0] : W.root, c0, 0, 1); return units; }
      mods.forEach(function (g) {
        if (!g.visible) return;
        var b = boxOf(g, new THREE.Box3());
        if (b.isEmpty()) return;
        var cg = b.getCenter(new THREE.Vector3());
        add(g, cg, cg.clone().sub(c0).multiplyScalar(K_EX[0]));
        kids(g, cg, 1, 1);
      });
      return units;
    }
    // links: an object that moves out exactly as far as another (a print on the plate stays under the nozzle that is
    // printing it). Worked out each frame from where both are, so they hold together however the model moves.
    var exLinks = [], exA = new THREE.Vector3(), exB = new THREE.Vector3(), exC = new THREE.Vector3();
    function inModel(o) { for (; o; o = o.parent) if (o === W.root) return true; return false; }
    function exApply() {
      if (!EX.units || EX.amt <= 0.0005) return false;
      var i, lk = [];
      if (exLinks.length) {
        W.root.updateMatrixWorld(true);
        exLinks.forEach(function (l) {
          if (!inModel(l.obj) || !inModel(l.follow) || !l.obj.visible) return;
          lk.push({ l: l, f0: l.follow.getWorldPosition(new THREE.Vector3()), o0: l.obj.getWorldPosition(new THREE.Vector3()) });
        });
      }
      for (i = 0; i < EX.units.length; i++) { var u = EX.units[i]; u.save.copy(u.o.position); u.o.position.addScaledVector(u.off, EX.amt); }
      W.root.updateMatrixWorld(true);
      EX.linked = lk;
      lk.forEach(function (k) {
        var o = k.l.obj;
        k.save = o.position.clone();
        o.getWorldPosition(exA);
        k.l.follow.getWorldPosition(exB);
        // the follower's shift less the object's own: add it in the parent's frame
        exC.copy(exB).sub(k.f0).sub(exA).add(k.o0);
        exB.copy(exA).add(exC);
        o.parent.worldToLocal(exB);
        o.parent.worldToLocal(exA);
        o.position.add(exB.sub(exA));
        o.updateMatrixWorld(true);
      });
      return true;
    }
    function exRestore() {
      var lk = EX.linked || [];
      for (var j = lk.length - 1; j >= 0; j--) lk[j].l.obj.position.copy(lk[j].save);
      EX.linked = null;
      for (var i = EX.units.length - 1; i >= 0; i--) EX.units[i].o.position.copy(EX.units[i].save);
      W.root.updateMatrixWorld(true);
    }
    function stepExplode(now) {
      if (!EX.anim) return false;
      var e = ease(clamp((now - EX.t0) / 1100, 0, 1));
      EX.amt = EX.from + (EX.to - EX.from) * e;
      if (e >= 1) { EX.amt = EX.to; EX.anim = false; if (!EX.to) EX.units = null; }
      return true;
    }
    // the camera for the exploded model: all of it in frame, seen from where the camera is now (a little higher)
    function explodedPose() {
      var keep = EX.amt;
      EX.amt = 1;
      var on = exApply(), b = boxOf(W.root, new THREE.Box3());
      if (on) exRestore();
      EX.amt = keep;
      var sp = b.getBoundingSphere(new THREE.Sphere());
      var dir = camera.position.clone().sub(target);
      if (dir.lengthSq() < 1) dir.set(0.6, 0.35, 1);
      dir.normalize();
      if (dir.y < 0.25) { dir.y = 0.25; dir.normalize(); }
      var fov = 35, a = camera.aspect || 1.2;
      var dist = sp.radius / Math.sin(fov * Math.PI / 360) * (a < 1 ? 1 / a : 1) * 0.86;
      return { pos: sp.center.clone().addScaledVector(dir, dist), target: sp.center.clone(), fov: fov };
    }
    function setExplode(on, o) {
      o = o || {};
      on = !!on;
      if (on) EX.units = explodeUnits();
      else if (!EX.units) return false;
      EX.from = EX.amt; EX.to = on ? 1 : 0; EX.t0 = performance.now(); EX.anim = true;
      if (o.instant || isReduced()) { EX.amt = EX.to; EX.anim = false; if (!on) EX.units = null; }
      if (exBtn) { exBtn.textContent = on ? 'Assemble' : 'Explode'; exBtn.classList.toggle('is-on', on); }
      if (stage) stage.classList.toggle('v-exploded', on);
      labelsEl.style.visibility = on ? 'hidden' : '';
      if (on) tags.forEach(hideTag);
      if (routeMesh) routeMesh.visible = routeOn && !on;
      dot.visible = !on && !!anim && anim === ANIMS.path && !isReduced();
      if (!o.keepCamera) { if (on) tweenTo(explodedPose(), o.instant); else moveCamera(lastCam, o.instant); }
      dirty = true;
      start();
      return on;
    }

    /* ---- camera ---- */
    var tween = null, userMoved = false, lastCam = '', lastTouch = 0, touching = false;
    var rig = makeRig(W, { aspect: function () { return camera.aspect; }, narrow: narrow, state: function () { return curState; } }, R, opts.camera);
    Object.keys(rig.anims).forEach(function (k) { if (!ANIMS[k]) ANIMS[k] = rig.anims[k]; });
    lastCam = rig.defaultCam;
    var viewPose = rig.pose;
    function moveCamera(cam, instant) {
      tweenTo(rig.fit(viewPose(cam), curView && curView.labels, camera.aspect, stage ? stage.clientWidth : 800), instant);
    }
    // p = { pos, target, fov }
    function tweenTo(p, instant, dur) {
      dirty = true;
      if (instant || isReduced()) {
        tween = null;
        camera.position.copy(p.pos); target.copy(p.target);
        camera.fov = p.fov; camera.updateProjectionMatrix();
        camera.lookAt(target);
        return;
      }
      var s0 = new THREE.Spherical().setFromVector3(camera.position.clone().sub(target));
      var s1 = new THREE.Spherical().setFromVector3(p.pos.clone().sub(p.target));
      var dth = s1.theta - s0.theta;
      while (dth > Math.PI) dth -= 2 * Math.PI;
      while (dth < -Math.PI) dth += 2 * Math.PI;
      tween = { s0: s0, s1: s1, dth: dth, t0: target.clone(), t1: p.target.clone(), f0: camera.fov, f1: p.fov, start: performance.now(), dur: dur || 1100 };
    }
    var sph = new THREE.Spherical();
    function stepTween(now) {
      if (!tween) return false;
      var e = ease(clamp((now - tween.start) / tween.dur, 0, 1));
      target.lerpVectors(tween.t0, tween.t1, e);
      sph.set(tween.s0.radius + (tween.s1.radius - tween.s0.radius) * e,
        tween.s0.phi + (tween.s1.phi - tween.s0.phi) * e,
        tween.s0.theta + tween.dth * e);
      camera.position.setFromSpherical(sph).add(target);
      camera.fov = tween.f0 + (tween.f1 - tween.f0) * e;
      camera.updateProjectionMatrix();
      camera.lookAt(target);
      if (e >= 1) tween = null;
      return true;
    }
    if (controls) {
      controls.addEventListener('start', function () { userMoved = true; touching = true; lastTouch = performance.now(); tween = null; if (resetBtn) resetBtn.classList.add('is-moved'); });
      controls.addEventListener('end', function () { touching = false; lastTouch = performance.now(); });
      controls.addEventListener('change', function () { dirty = true; pulseT0 = performance.now(); });
    }

    /* ---- buttons: Explode and Reset view, in the corner of the stage ---- */
    var resetBtn = null, exBtn = null, toolsEl = null;
    if (stage && (opts.resetButton !== false || opts.explodeButton !== false)) {
      toolsEl = document.createElement('div');
      toolsEl.className = 'v-tools';
      stage.appendChild(toolsEl);
    }
    if (toolsEl && opts.explodeButton !== false) {
      exBtn = document.createElement('button');
      exBtn.type = 'button';
      exBtn.className = 'v-explode';
      exBtn.textContent = 'Explode';
      exBtn.addEventListener('click', function () { setExplode(EX.to < 1); });
      toolsEl.appendChild(exBtn);
    }
    if (toolsEl && opts.resetButton !== false) {
      resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.id = opts.resetId || 'v-reset';
      resetBtn.className = 'v-reset';
      resetBtn.textContent = 'Reset view';
      resetBtn.addEventListener('click', function () { resetView(); });
      toolsEl.appendChild(resetBtn);
    }
    function resetView() {
      userMoved = false;
      if (resetBtn) resetBtn.classList.remove('is-moved');
      if (EX.to > 0) tweenTo(explodedPose()); else moveCamera(lastCam);
    }

    /* ---- show a step ---- */
    var curView = {}, curState = defaults(), anim = null, animT0 = performance.now(), animFinal = false, frozenT = null;
    function stopAnim() {
      if (anim && anim.exit) anim.exit();
      anim = null;
      showRoute(false);
    }
    function applyAll(state, view) {
      clearHighlights();
      restoreHidden();
      curState = W.applyState(state);
      applyShow(view.show);
      applyHide(view.hide);
      setHighlights(view);
      if (routeOn) buildRouteLine();
      if (EX.to > 0) {
        var prevEx = EX.units || [];
        EX.units = explodeUnits();
        EX.units.forEach(function (u) {
          for (var i = 0; i < prevEx.length; i++) if (prevEx[i].o === u.o) { u.off.copy(prevEx[i].off); return; }
        });
      }
      dirty = true;
    }
    function show(view, o) {
      o = o || {};
      view = view || {};
      var state;
      if (isObj(o.state)) state = merge(defaults(), o.state);
      else if (o.steps) state = effectiveState(o.steps, o.index);
      else state = merge(defaults(), isObj(view.state) ? view.state : null);
      stopAnim();
      curView = view;
      applyAll(state, view);
      setLabels(view.labels);
      animT0 = performance.now();
      pulseT0 = animT0;
      animFinal = false;
      anim = ANIMS[view.anim] || null;
      if (anim && anim.enter) anim.enter();
      if (EX.to > 0) dot.visible = false;
      if (!o.keepCamera) {
        lastCam = view.cam || rig.defaultCam;
        userMoved = false;
        if (resetBtn) resetBtn.classList.remove('is-moved');
        if (EX.to > 0) tweenTo(explodedPose(), o.instant); else moveCamera(lastCam, o.instant);
      }
      if (EX.to > 0 && routeMesh) routeMesh.visible = false;
      start();
    }
    function setState(s, o) {
      if (!isObj(s)) return clone(curState);
      var full = (o && o.replace) ? merge(defaults(), s) : merge(curState, s);
      applyAll(full, curView);
      return clone(curState);
    }

    /* ---- render loop (pauses when the stage is off screen or the tab is hidden) ---- */
    var dirty = true, running = false, raf = 0, onScreen = true, lastRender = 0, pulseT0 = performance.now(), PULSE_MS = 6000;
    // tickers: fn(now, dt) every frame while any is registered (engine/printsim.js, the Vibe page); they keep
    // the loop drawing, at most fpsCap frames a second
    var tickers = [], lastTick = 0, fpsCap = 60;
    function tick(now, force) {
      var moved = stepTween(now);
      if (stepExplode(now)) moved = true;
      var t = frozenT != null ? frozenT : (now - animT0) / 1000;
      var animating = false;
      // tickers run at the frame cap; one that returns false changed nothing, so an idle scene stops drawing
      if (tickers.length) {
        if (!lastTick || now - lastTick >= 1000 / fpsCap - 2) {
          var dt = lastTick ? Math.min(0.1, Math.max(0, (now - lastTick) / 1000)) : 0;
          tickers.slice().forEach(function (f) { try { if (f(now, dt) !== false) animating = true; } catch (e) { if (G.console) console.error('3D view ticker', e); } });
          lastTick = now;
        }
      } else lastTick = now;
      if (anim) {
        if (isReduced()) {
          if (!animFinal) { animFinal = true; if (anim.final) anim.final(); dirty = true; }
        } else if (anim.update) { anim.update(t); animating = true; }
      }
      // highlights pulse for a few seconds after a step change or a touch of the model, at about 30 fps,
      // then hold still so an idle page doesn't keep the GPU busy
      var pulsing = (hl.length > 0 || rings.length > 0) && !isReduced() && now - pulseT0 < PULSE_MS;
      if (controls && controls.enabled && controls.update()) moved = true;
      if (!(force || dirty || moved || animating || pulsing)) return;
      if (!(force || dirty || moved || animating) && now - lastRender < 33) return;
      if (!(force || dirty || moved) && tickers.length && now - lastRender < 1000 / fpsCap - 2) return;
      lastRender = now;
      var ex = exApply();
      updateHighlights(t);
      fitDepth();
      renderer.render(scene, camera);
      // labels stay hidden from the first frame of an explode (when nothing has moved yet) until the collapse ends
      if (ex) exRestore(); else if (!(EX.to > 0)) updateLabels();
      dirty = false;
    }
    // the near plane follows the orbit distance: depth precision depends on it, and a fixed 2 mm near plane
    // seen from a metre away leaves faces a fraction of a millimetre apart to flicker against each other
    function fitDepth() {
      var d = camera.position.distanceTo(target), near = Math.min(40, Math.max(2, d * 0.04));
      if (Math.abs(near - camera.near) > camera.near * 0.1) { camera.near = near; camera.updateProjectionMatrix(); }
    }
    function frame(now) {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      tick(now);
    }
    function start() {
      if (running || !onScreen || document.hidden) return;
      running = true;
      raf = requestAnimationFrame(frame);
    }
    function stop() { running = false; lastTick = 0; if (raf) cancelAnimationFrame(raf); raf = 0; }
    function resize() {
      if (!stage) return;
      var w = stage.clientWidth, h = stage.clientHeight;
      if (!w || !h) return;
      var sz = renderer.getSize(new THREE.Vector2());
      if (sz.x !== w || sz.y !== h) {
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        tags.forEach(function (tg) { var tx = labelText(tg.l); if (tg.el.textContent !== tx) tg.el.textContent = tx; tg.w = 0; });
      }
      dirty = true;
    }
    var ro = null, io = null, mo = null;
    if (G.ResizeObserver && stage) { ro = new ResizeObserver(function () { resize(); }); ro.observe(stage); }
    else G.addEventListener('resize', resize);
    if (G.IntersectionObserver && stage) {
      io = new IntersectionObserver(function (es) {
        onScreen = es[es.length - 1].isIntersecting;
        if (onScreen) { dirty = true; start(); } else stop();
      });
      io.observe(stage);
    }
    function onVis() { if (document.hidden) stop(); else { dirty = true; start(); } }
    document.addEventListener('visibilitychange', onVis);
    var darkMQ = G.matchMedia ? G.matchMedia('(prefers-color-scheme: dark)') : null;
    function onReduced() { show(curView, { state: curState, instant: true }); }
    if (darkMQ && darkMQ.addEventListener) darkMQ.addEventListener('change', themeScene);
    if (reducedMQ && reducedMQ.addEventListener) reducedMQ.addEventListener('change', onReduced);
    if (G.MutationObserver) { mo = new MutationObserver(themeScene); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] }); }

    themeScene();
    resize();
    moveCamera(rig.defaultCam, true);
    start();

    function dispose() {
      stop();
      if (ro) ro.disconnect();
      if (io) io.disconnect();
      if (mo) mo.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      if (darkMQ && darkMQ.removeEventListener) darkMQ.removeEventListener('change', themeScene);
      if (reducedMQ && reducedMQ.removeEventListener) reducedMQ.removeEventListener('change', onReduced);
      if (controls) controls.dispose();
      tickers = [];
      if (labelsEl.parentNode) labelsEl.parentNode.removeChild(labelsEl);
      if (toolsEl && toolsEl.parentNode) toolsEl.parentNode.removeChild(toolsEl);
      W.root.traverse(function (o) {
        if (o.geometry) o.geometry.dispose();
        if (o.material) [].concat(o.material).forEach(function (m) { if (m.map) m.map.dispose(); m.dispose(); });
      });
      renderer.dispose();
    }

    return {
      ok: true, world: W, camera: camera, renderer: renderer,
      show: show, setState: setState, resetView: resetView, dispose: dispose, resize: resize,
      state: function () { return clone(curState); },
      setTheme: themeScene,
      part: function (spec) { return W.part(spec); },
      settle: function () { if (tween) tween.start = -1e9; },
      // o = { enabled, zoom, pan }: a figure on an ordinary page turns zoom off so the mouse wheel scrolls the
      // page, and keeps the controls off on touch screens until the reader asks for them, so a swipe scrolls
      setControls: function (o) {
        o = o || {};
        if (!controls) return;
        controls.enabled = o.enabled !== false;
        controls.enableZoom = o.zoom !== false;
        controls.enablePan = o.pan !== false;
        // locked: the browser's own touch handling (pinch zooms the page); on: vertical swipes still scroll
        if (canvas) canvas.style.touchAction = controls.enabled ? 'pan-y' : '';
        if (stage) stage.classList.toggle('v-locked', !controls.enabled);
      },
      // freeze the view's own animation (the filament dot, the highlight pulse) at t seconds; null runs it again
      // from where it stopped
      setAnimTime: function (t) {
        if (t == null && frozenT != null) animT0 = performance.now() - frozenT * 1000;
        frozenT = t == null ? null : +t;
        dirty = true;
      },
      animTime: function () { return frozenT != null ? frozenT : (performance.now() - animT0) / 1000; },
      // exploded view (any model): explode(true | false, { instant, keepCamera }); exploded() -> 0..1 target
      explode: setExplode,
      exploded: function () { return EX.to; },
      // in the exploded view obj moves out as far as follow does; returns a function that undoes the link
      linkExplode: function (obj, follow) {
        if (!obj || !follow || !obj.isObject3D || !follow.isObject3D) return function () {};
        var l = { obj: obj, follow: follow };
        exLinks.push(l);
        dirty = true;
        return function () { var i = exLinks.indexOf(l); if (i >= 0) exLinks.splice(i, 1); dirty = true; };
      },
      // fn(now, dt) every frame until the returned function is called
      addTicker: function (fn) {
        if (typeof fn !== 'function') return function () {};
        tickers.push(fn);
        start();
        return function () { var i = tickers.indexOf(fn); if (i >= 0) tickers.splice(i, 1); dirty = true; };
      },
      setFrameCap: function (n) { fpsCap = Math.max(10, Math.min(60, +n || 60)); },
      // camera poses { pos, target, fov }: poseFor(cam) for a view's cam spec; flyTo eases there; cameraPose() is now
      poseFor: function (cam) {
        var p = rig.fit(viewPose(cam), null, camera.aspect, stage ? stage.clientWidth : 800);
        return { pos: p.pos.clone(), target: p.target.clone(), fov: p.fov };
      },
      flyTo: function (p, o) { o = o || {}; if (p && p.pos && p.target) tweenTo({ pos: p.pos.clone(), target: p.target.clone(), fov: p.fov || camera.fov }, o.instant, o.dur); },
      cameraPose: function () { return { pos: camera.position.clone(), target: target.clone(), fov: camera.fov }; },
      setCameraPose: function (p) {
        if (!p) return;
        tween = null;
        camera.position.copy(p.pos); target.copy(p.target);
        if (p.fov) { camera.fov = p.fov; camera.updateProjectionMatrix(); }
        camera.lookAt(target);
        dirty = true;
      },
      flying: function () { return !!tween; },
      // when the reader last turned the model (performance.now() ms), and whether they are turning it now
      lastTouch: function () { return touching ? performance.now() : lastTouch; },
      reduced: isReduced,
      scene: scene,
      lights: { hemi: hemi, key: key, rim: rim, fill: fill, lamp: lamp, camLamp: camLamp },
      renderNow: function () { resize(); tick(performance.now(), true); },
      userMoved: function () { return userMoved; },
      info: function () {
        var tri = 0;
        W.root.traverse(function (o) {
          if (o.isMesh && o.visible && !o.userData.isGhost) {
            var g = o.geometry;
            tri += g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0);
          }
        });
        return { ok: true, triangles: Math.round(tri), tubes: W.tubes ? W.tubes.info : null, missingParts: missing.slice(), modules: Object.keys(W.modules || {}), state: clone(curState) };
      }
    };
  }

  G.PrinterViewer = {
    create: create,
    effectiveState: effectiveState,
    // node/tests: camera pose for a cam spec in the world's current state ({pos, target, fov}) and label points.
    // o = { registry, camera (printer.json model.camera), aspect, narrow, state }
    rig: function (W, o) {
      o = o || {};
      return makeRig(W, { aspect: function () { return o.aspect || 1.2; }, narrow: function () { return !!o.narrow; }, state: function () { return o.state || {}; } },
        o.registry || G.PrinterModel, o.camera);
    }
  };
})();
