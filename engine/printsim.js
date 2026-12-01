/* engine/printsim.js: the printer model prints a print from engine/prints/*.js, layer by layer.
 *
 *   var sim = PrintSim.create(viewer, { duration: 90, onDone: fn(sim), onPhase: fn(phase, sim) })
 *   sim.load(def?, { color, seed })   put a print on the plate, unprinted (a random one from PrintLibrary
 *                                     when def is missing); returns the print's definition or null
 *   sim.play()                        bed up, head to the first point, then print every layer
 *   sim.attach() / sim.detach()       run / stop running on the viewer's frames (viewer.addTicker)
 *   sim.update(now, dt)               one step, for a caller that runs its own frames instead of attach()
 *   sim.pause() / sim.resume()        hold still (a figure is showing another part of the printer); resume
 *                                     eases the head and bed back to where the print was, then goes on (call
 *                                     it after anything else moved them, paused or not)
 *   sim.showAt(f)                     the print f (0..1) done and held there (reduced motion, still frames)
 *   sim.finish()                      the whole print at once, no head movement
 *   sim.clear()                       take the print off the plate
 *   sim.phase                         'idle' | 'approach' | 'print' | 'rejoin' | 'lift' | 'done'
 *   sim.progress()                    0..1;   sim.def, sim.colorName, sim.layer, sim.layers, sim.height()
 *
 * Needs the model's W.printer hooks (assemble.js: plate group, nozzle height, setZ, setHead; nozzle, an object on the
 * nozzle, lets the exploded view keep the print under it) and
 * window.PrintKit; create() returns null for a model without them.
 * The toolpath is close enough to a slicer's to watch: per layer, each solid's outline and holes, then
 * infill lines clipped to the outline (denser near a solid's top and bottom, turning 90 degrees a layer).
 * Layers are 1 to 2 mm, so a print takes a minute or two instead of hours.
 */
(function () {
  'use strict';
  var G = typeof window !== 'undefined' ? window : globalThis;
  var COLORS = [0xE2312B, 0xF2F2F2, 0x1A1A1A, 0x2F6FC0];   // AMS slots A1..A4, as in parts/ams.js
  var COLOR_NAMES = ['red', 'white', 'black', 'blue'];
  // the print's geometry is lifted LIFT mm inside its group (which sits 0.02 mm up; engine/vibe.js lifts it off from
  // there), so the first layer's bottom face is 0.2 mm over the plate top instead of in its plane, where the two
  // flicker against each other (z-fighting)
  var LIFT = 0.18;
  // the clip that shows the print up to the height reached never sits within CLEAR mm of a solid's top or bottom
  // face: a face exactly in the cut plane is cut by rounding, pixel by pixel, and speckles as the camera moves
  var CLEAR = 0.04;

  function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
  function ease(x) { return x * x * (3 - 2 * x); }
  function rnd(seed) {   // small seeded random, so a print can be repeated
    var s = (seed >>> 0) || 1;
    return function () { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
  }

  /* ---------------------------------------------------------------- toolpath */
  // even-odd scanline fill of rings, lines at angle a (radians), sp mm apart: [[x, y], [x, y]] segments, zigzag order
  function infill(rings, a, sp) {
    var c = Math.cos(a), s = Math.sin(a), out = [];
    var R = rings.map(function (r) { return r.map(function (q) { return [q[0] * c + q[1] * s, -q[0] * s + q[1] * c]; }); });
    var v0 = Infinity, v1 = -Infinity;
    R.forEach(function (r) { r.forEach(function (q) { v0 = Math.min(v0, q[1]); v1 = Math.max(v1, q[1]); }); });
    var flip = false;
    for (var v = Math.floor(v0 / sp) * sp + sp * 0.5; v < v1; v += sp) {
      var xs = [];
      R.forEach(function (r) {
        for (var i = 0, n = r.length; i < n; i++) {
          var p = r[i], q = r[(i + 1) % n];
          if ((p[1] > v) !== (q[1] > v)) xs.push(p[0] + (v - p[1]) / (q[1] - p[1]) * (q[0] - p[0]));
        }
      });
      xs.sort(function (x, y) { return x - y; });
      var segs = [];
      for (var k = 0; k + 1 < xs.length; k += 2) if (xs[k + 1] - xs[k] > 1.2) segs.push([xs[k] + 0.6, xs[k + 1] - 0.6]);
      if (flip) segs.reverse();
      for (var j = 0; j < segs.length; j++) {
        var u0 = flip ? segs[j][1] : segs[j][0], u1 = flip ? segs[j][0] : segs[j][1];
        out.push([[u0 * c - v * s, u0 * s + v * c], [u1 * c - v * s, u1 * s + v * c]]);
      }
      flip = !flip;
    }
    return out;
  }
  // the nozzle's path for one layer at height z (print frame, mm): a list of [x, y] points
  function layerPath(solids, z, index, lh) {
    var pts = [];
    solids.forEach(function (sd) {
      var sec = sd.section(z);
      if (!sec || !sec.length || sec[0].length < 3) return;
      sec.forEach(function (ring) { for (var i = 0; i < ring.length; i++) pts.push(ring[i]); pts.push(ring[0]); });
      var skin = (z - sd.z0) < lh * 2.2 || (sd.z1 - z) < lh * 2.2;
      infill(sec, (index % 2 ? -1 : 1) * Math.PI / 4, skin ? 3.2 : 9).forEach(function (sg) { pts.push(sg[0], sg[1]); });
    });
    return pts;
  }
  function cumulative(p) {
    var cum = [0];
    for (var i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
    return cum;
  }

  /* ---------------------------------------------------------------- simulator */
  function create(viewer, opts) {
    opts = opts || {};
    var W = viewer && viewer.world, P = W && W.printer, THREE = G.THREE;
    if (!P || !P.parent || !THREE || !G.PrintKit) return null;
    var K = G.PrintKit.K;
    var sim = {
      phase: 'idle', def: null, colorName: '', layer: 0, layers: 0, paused: false,
      duration: opts.duration || 90, onDone: opts.onDone || null, onPhase: opts.onPhase || null
    };
    var group = null, plane = new THREE.Plane(), up = new THREE.Vector3(), pt = new THREE.Vector3();
    var solids = [], H = 0, lh = 1.5, zs = [], layerLen = [], total = 1, speed = 100, cur = null;
    var off = [0, 0], reveal = 0, phaseT = 0, move = null, after = null, untick = null, unlink = null;
    var xy = [0, 0], levels = [];

    function setPhase(p) { sim.phase = p; phaseT = 0; if (sim.onPhase) sim.onPhase(p, sim); }
    // print frame (mm, plate centre) -> G-code XY
    function gx(x) { return clamp(x + 128 + off[0], 0, 256); }
    function gy(y) { return clamp(y + 128 + off[1], 0, 280); }

    function load(def, o) {
      clear();
      o = o || {};
      var lib = (G.PrintLibrary && G.PrintLibrary.items) || [];
      var r = rnd(o.seed != null ? o.seed : (Date.now() ^ Math.floor(Math.random() * 1e9)));
      if (!def) def = lib[Math.floor(r() * lib.length)];
      if (!def) return null;
      try { solids = def.build(K) || []; } catch (e) { if (G.console) console.warn('print ' + def.id + ' failed to build', e); solids = []; }
      if (!solids.length) return null;
      sim.def = def;
      var base = o.color != null ? o.color : [0, 1, 3, 0, 3, 1][Math.floor(r() * 6)];   // black is hard to see on the plate
      sim.colorName = COLOR_NAMES[base];
      H = 0;
      var bb = [Infinity, Infinity, -Infinity, -Infinity];
      solids.forEach(function (sd) {
        H = Math.max(H, sd.z1);
        for (var k = 0; k <= 4; k++) {
          var sec = sd.section(sd.z0 + (sd.z1 - sd.z0) * k / 4);
          if (sec) sec[0].forEach(function (q) { bb[0] = Math.min(bb[0], q[0]); bb[1] = Math.min(bb[1], q[1]); bb[2] = Math.max(bb[2], q[0]); bb[3] = Math.max(bb[3], q[1]); });
        }
      });
      // somewhere near the middle of the plate, never near its edge
      var room = [Math.max(0, 105 - Math.max(-bb[0], bb[2])), Math.max(0, 105 - Math.max(-bb[1], bb[3]))];
      off = o.centre ? [0, 0] : [(r() * 2 - 1) * Math.min(25, room[0]), (r() * 2 - 1) * Math.min(18, room[1])];
      // and inside the model's reach, if it has one (a print too big for it sits in the middle of it)
      var R = P.reach;
      if (R) [0, 1].forEach(function (k) {
        var lo = R[2 * k] - 128 - bb[k], hi = R[2 * k + 1] - 128 - bb[k + 2];
        off[k] = lo <= hi ? clamp(off[k], lo, hi) : (lo + hi) / 2;
      });
      // meshes: print frame (z up) -> plate frame (y up, z to the front)
      group = new THREE.Group();
      group.name = 'print';
      group.rotation.x = -Math.PI / 2;
      group.position.set(off[0], 0.02, -off[1]);
      group.userData.noExplode = true;
      var mats = {};
      solids.forEach(function (sd) {
        var ci = sd.color != null ? sd.color : base;
        // no polygonOffset: the 0.2 mm lift (LIFT) keeps the first layer clear of the plate, and an offset would pull
        // internal caps through the walls at stacked joints
        if (!mats[ci]) mats[ci] = new THREE.MeshStandardMaterial({ color: COLORS[ci], roughness: 0.55, metalness: 0, side: THREE.DoubleSide, clippingPlanes: [plane] });
        var geo = sd.geometry(THREE);
        geo.translate(0, 0, LIFT);
        levels.push(sd.z0, sd.z1);
        var m = new THREE.Mesh(geo, mats[ci]);
        m.name = 'print_' + def.id;
        m.userData.noEdges = true;
        m.userData.noGhost = true;
        m.onBeforeRender = setPlane;
        group.add(m);
      });
      P.parent.add(group);
      // exploded view: the plate (and so the print) moves out with the nozzle, so the nozzle stays on the print
      if (P.nozzle && viewer.linkExplode) unlink = viewer.linkExplode(P.parent, P.nozzle);
      lh = clamp(H / 70, 1.0, 2.2);
      zs = [];
      for (var z = lh; z < H + lh * 0.5; z += lh) zs.push(Math.min(z, H));
      zs = zs.filter(function (zz, i) { return layerPath(solids, zz - lh * 0.5, i, lh).length > 0; });
      if (!zs.length) { clear(); return null; }
      sim.layers = zs.length;
      layerLen = zs.map(function (zz, i) { var c = cumulative(layerPath(solids, zz - lh * 0.5, i, lh)); return c[c.length - 1]; });
      total = layerLen.reduce(function (a, b) { return a + b; }, 0) || 1;
      speed = total / Math.max(10, sim.duration);
      reveal = 0;
      sim.layer = 0;
      cur = null;
      setPhase('idle');
      return def;
    }
    // the clipping plane: the print shows below the layer being printed. Set just before each draw, so it
    // follows the plate wherever it is (exploded view included)
    function setPlane() {
      if (!group || !group.parent) return;
      // in the print's own frame (z up), so the cut moves and scales with the print when it is lifted off
      up.set(0, 0, 1).transformDirection(group.matrixWorld);
      pt.set(0, 0, LIFT + cut(reveal));
      group.localToWorld(pt);
      plane.setFromNormalAndCoplanarPoint(up.negate(), pt);
    }
    // reveal, moved just above any solid's top or bottom face it is within CLEAR of (that face then shows whole)
    function cut(z) {
      for (var i = 0; i < levels.length; i++) if (Math.abs(z - levels[i]) < CLEAR) return levels[i] + CLEAR;
      return z;
    }
    function clear() {
      if (group) {
        if (group.parent) group.parent.remove(group);
        var seen = [];
        group.traverse(function (o) {
          if (o.geometry) o.geometry.dispose();
          if (o.material && seen.indexOf(o.material) < 0) { seen.push(o.material); o.material.dispose(); }
        });
      }
      if (unlink) { unlink(); unlink = null; }
      group = null; solids = []; levels = []; sim.def = null; reveal = 0; sim.layer = 0; sim.layers = 0; cur = null; move = null;
      setPhase('idle');
    }
    function startLayer(i) {
      sim.layer = i;
      var path = layerPath(solids, zs[i] - lh * 0.5, i, lh), cum = cumulative(path);
      cur = { i: i, path: path, cum: cum, len: cum[cum.length - 1] || 1, d: 0 };
      P.setZ(zs[i]);
    }
    function pointAt(c, d, out) {
      if (!c.path.length) { out[0] = 0; out[1] = 0; return out; }
      var lo = 0, hi = c.cum.length - 1;
      if (hi <= 0) { out[0] = c.path[0][0]; out[1] = c.path[0][1]; return out; }
      while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (c.cum[mid] < d) lo = mid; else hi = mid; }
      var f = clamp((d - c.cum[lo]) / ((c.cum[hi] - c.cum[lo]) || 1), 0, 1);
      out[0] = c.path[lo][0] + (c.path[hi][0] - c.path[lo][0]) * f;
      out[1] = c.path[lo][1] + (c.path[hi][1] - c.path[lo][1]) * f;
      return out;
    }
    // ease the bed and head from where they are to (bedTop, X, Y) over secs, then go to phase next
    function moveTo(bedTop, X, Y, secs, next) {
      var h = P.head();
      move = { b0: P.bedTop(), b1: bedTop, x0: h[0], y0: h[1], x1: X, y1: Y, secs: secs };
      after = next;
    }
    function stepMove() {
      var e = ease(clamp(phaseT / move.secs, 0, 1));
      P.setBedTop(move.b0 + (move.b1 - move.b0) * e);
      P.setHead(move.x0 + (move.x1 - move.x0) * e, move.y0 + (move.y1 - move.y0) * e);
      return e >= 1;
    }
    // returns false when nothing moved (paused, idle or done), so the viewer can stop drawing
    function update(now, dt) {
      if (sim.paused || !group) return false;
      var ph = sim.phase;
      if (ph === 'idle' || ph === 'done') return false;
      phaseT += dt;
      if (ph === 'approach' || ph === 'rejoin' || ph === 'lift') {
        if (!move || !stepMove()) return;
        move = null;
        var next = after;
        after = null;
        if (next === 'print' && !cur) startLayer(0);
        setPhase(next);
        if (next === 'done' && sim.onDone) sim.onDone(sim);
        return;
      }
      // print: the nozzle runs along the layer's path; the print shows up to the height it has reached
      var step = speed * dt * (cur.i === 0 ? 0.6 : 1);
      while (step > 0) {
        var left = cur.len - cur.d;
        if (step < left) { cur.d += step; break; }
        step -= left;
        if (cur.i + 1 >= zs.length) { cur.d = cur.len; break; }
        startLayer(cur.i + 1);
      }
      pointAt(cur, cur.d, xy);
      P.setHead(gx(xy[0]), gy(xy[1]));
      var zPrev = cur.i ? zs[cur.i - 1] : 0;
      reveal = zPrev + (zs[cur.i] - zPrev) * clamp(cur.d / cur.len, 0, 1);
      if (cur.i + 1 >= zs.length && cur.d >= cur.len) {
        reveal = H + 0.5;
        // done: the bed drops a little and the head goes to its parking spot
        setPhase('lift');
        moveTo(P.bedTop() - 25, P.park[0], P.park[1], 1.6, 'done');
      }
    }

    sim.load = load;
    sim.play = function () {
      if (!group) return;
      sim.paused = false;
      cur = null;
      reveal = 0;
      var p0 = layerPath(solids, zs[0] - lh * 0.5, 0, lh)[0] || [0, 0];
      setPhase('approach');
      moveTo(P.nozzleY - zs[0], gx(p0[0]), gy(p0[1]), 1.4, 'print');
    };
    sim.update = function (now, dt) { return update(now, dt); };
    sim.attach = function () { if (!untick && viewer.addTicker) untick = viewer.addTicker(update); return sim; };
    sim.detach = function () { if (untick) untick(); untick = null; };
    sim.pause = function () { sim.paused = true; };
    sim.resume = function () {
      sim.paused = false;
      // something else may have moved the head and bed (a figure showing another part): go back first
      if ((sim.phase === 'print' || sim.phase === 'rejoin') && cur) {
        pointAt(cur, cur.d, xy);
        setPhase('rejoin');
        moveTo(P.nozzleY - zs[cur.i], gx(xy[0]), gy(xy[1]), 0.9, 'print');
      } else if (move) {
        var h = P.head();
        move.b0 = P.bedTop(); move.x0 = h[0]; move.y0 = h[1]; phaseT = 0;
      }
    };
    sim.finish = function () { if (!group) return; move = null; reveal = H + 0.5; sim.layer = Math.max(0, zs.length - 1); setPhase('done'); };
    sim.showAt = function (f) {
      if (!group || !zs.length) return;
      f = clamp(+f || 0, 0, 1);
      var target = total * f, d = 0, i = 0;
      while (i < zs.length - 1 && d + layerLen[i] < target) { d += layerLen[i]; i++; }
      startLayer(i);
      cur.d = clamp(target - d, 0, cur.len);
      pointAt(cur, cur.d, xy);
      P.setHead(gx(xy[0]), gy(xy[1]));
      var zPrev = i ? zs[i - 1] : 0;
      reveal = zPrev + (zs[i] - zPrev) * clamp(cur.d / cur.len, 0, 1);
      move = null;
      setPhase('print');
      sim.paused = true;
    };
    sim.clear = clear;
    sim.group = function () { return group; };
    sim.height = function () { return H; };
    sim.revealed = function () { return reveal; };   // how high (mm) the print shows now
    sim.offset = function () { return off.slice(); };
    sim.progress = function () {
      if (sim.phase === 'done' || sim.phase === 'lift') return 1;
      if (!cur) return 0;
      var d = 0;
      for (var i = 0; i < cur.i; i++) d += layerLen[i];
      return clamp((d + cur.d) / total, 0, 1);
    };
    return sim;
  }

  G.PrintSim = { create: create, COLORS: COLORS, COLOR_NAMES: COLOR_NAMES, layerPath: layerPath, infill: infill };
})();
