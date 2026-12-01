/*
 * Shared part (parts/): AMS 2 Pro module (three.js r128, global THREE, plain script). Any printer folder can list it
 * in printer.json model.scripts; it registers buildAMS in window.PrinterModel and the printer's assemble.js places it.
 * The coordinates below are where it sits on a P2S (the first printer that used it); move ams.group for another printer.
 * Unofficial community model. No manufacturer logos, wordmarks or label replicas.
 *
 * Units are millimetres. World axes: +X = right when facing the printer front,
 * +Y = up, +Z = toward the viewer (front). Floor at y = 0.
 * The AMS 2 Pro sits on the printer top: x [-186,186], y [478,704], z [-140,140]
 * (official 372 W x 280 D x 226 H).
 *
 *   var ams = window.PrinterModel.buildAMS(THREE [, opts]);  scene.add(ams.group);
 *   ams.applyState({ amsLid: 'open' })    lid swung open about the rear hinge ('closed' = shut)
 *   ams.stateKeys                         ['amsLid']
 *   ams.openLid(t) / pushTab(n, t) / liftStrand(n, mm) / setLed(n, hex, k)   (also under ams.api)
 *   ams.setMainFrame('lifted' | 'in')     main frame stood upright on the bottom cover (spools hidden)
 *   ams.setPowerAdapter(true | false)     optional 24 V adapter + lead in the rear DC jack (hidden by default)
 *   ams.routeCable6pin(endVector3)        re-route the 6-pin cable to another buffer plug position
 *   opts (all optional): { bufferPlugTop: Vector3 }  top of the buffer's 6-pin plug stub (chassis.js)
 *
 * Anchors are in this module's frame and describe the rest pose (lid closed, frame in).
 * For a moved part use assemble's follow(anchor, part).
 *
 * Sources (official pages, read for placement; no images used):
 *   wiki.bambulab.com/en/ams-2-pro/maintenance/disassembly-and-assembly   (main frame, mainboard 18 cables,
 *       drying units L/R, hub 3 screws, power board + air intake (bottom) / air vent (side wall), screw list)
 *   wiki.bambulab.com/en/ams-2-pro/maintenance/replace-heating-unit       (heater 1 left = slots 1-2, heater 2 right = slots 3-4)
 *   wiki.bambulab.com/en/ams-2-pro/maintenance/replace-power-board        (power board at the rear, 6-pin socket through the back)
 *   wiki.bambulab.com/en/ams-2-pro/maintenance/replace-internal-hub-unit  (3520 motor, extrusion wheel, quick couplers)
 *   wiki.bambulab.com/en/ams-2-pro/maintenance/replace-air-inlet-unit     (intake in the bottom, vent in the side wall)
 * Where a page gives no position the part is marked "approximate".
 */
(function (G) {
  'use strict';
  G.PrinterModel = G.PrinterModel || {};

  G.PrinterModel.buildAMS = function (THREE, opts) {
    THREE = THREE || G.THREE;
    opts = opts || {};
    var HAS_DOM = typeof document !== 'undefined' && typeof document.createElement === 'function';
    var PI = Math.PI, HALF = Math.PI / 2;

    function V(x, y, z) { return new THREE.Vector3(x, y, z); }
    function V2(x, y) { return new THREE.Vector2(x, y); }

    /* ------------------------------------------------------------------ layout */
    var L = {
      hw: 186, hd: 140, cornerR: 22, wall: 3.5,          // outer shell half-sizes
      feetY: 478, shellY: 481, panTop: 486, floorY: 487.5,
      panFloor: 483,                                       // inside floor of the bottom cover (under the main frame)
      bandY0: 490, bandY1: 584, rimY: 593,
      slotX: [-125, -42, 42, 125],                         // A1..A4, left to right from the front
      rollerY: 536, frontRollerZ: 78, rearRollerZ: -104, sleeveR: 8,
      spoolZ: 0, spoolY: 0, spoolR: 100, filR: 78, boreR: 27, spoolW: 66,   // spool centre computed below
      feederZ0: 92, feederZ1: 134, feederHW: 19, feederY0: 487.5, feederTop: 558,
      pivotY: 549, pivotZ: 89,                             // funnel-arm pivot pin
      mouthY: 566, mouthZ: 97,                             // centre of each funnel mouth
      hubZ: -88,                                           // internal hub centre (rear, on the floor)
      hinge: V(0, 595.5, -140.5),                          // lid hinge axis (runs along X)
      lidFrameY0: 593, lidFrameY1: 599, domeStraight: 610, domeTop: 704,
      domeZc: -3, domeA: 129, domeHalfX: 176,
      outletY: 532, buttonY: 543.5, ovalY: 534, rearZ: -140,
      portY: 496, busPortX: [-17, 17]                      // rear 6-pin bus ports + DC jack (x = 0)
    };
    // the spool rests on the front (active) and rear (driven) rollers
    (function () {
      var dz = (L.frontRollerZ - L.rearRollerZ) / 2, rr = L.spoolR + L.sleeveR;
      L.spoolZ = (L.frontRollerZ + L.rearRollerZ) / 2;
      L.spoolY = L.rollerY + Math.sqrt(rr * rr - dz * dz);
    })();

    var COL = {
      // example filament colours for slots A1..A4 (red, white, black, blue)
      filament: [0xE2312B, 0xF2F2F2, 0x1A1A1A, 0x2F6FC0],
      flange: [0x9b7b55, 0x8e949a, 0x8e949a, 0x9b7b55],
      cardboard: [true, false, false, true],
      tube: 0x9ec9e8
    };

    /* ------------------------------------------------------------ materials */
    // Material *parameters*; every mesh gets a fresh MeshStandardMaterial so that no
    // two parts (or meshes) ever share a material instance.
    var C = {
      shell:     { color: 0x2b2e32, rough: 0.55, metal: 0.05 },
      frame:     { color: 0x3b3f44, rough: 0.78 },
      frameDark: { color: 0x1e2023, rough: 0.6 },
      band:      { color: 0x343a41, rough: 0.08, metal: 0.05, opacity: 0.58 },   // smoked front window (feeders still visible)
      dome:      { color: 0x3a4046, rough: 0.05, metal: 0.1, opacity: 0.42, side: THREE.DoubleSide },   // smoked grey lid
      domeEdge:  { color: 0x3a4046, rough: 0.05, metal: 0.1, opacity: 0.6, side: THREE.DoubleSide },
      lidFrame:  { color: 0x2c3136, rough: 0.3, opacity: 0.85 },
      steel:     { color: 0xd3d8dd, rough: 0.28, metal: 0.35 },   // low metalness: the guide has no env map
      steelDark: { color: 0x8c9196, rough: 0.35, metal: 0.35 },
      rubber:    { color: 0x16171a, rough: 0.92 },
      black:     { color: 0x18191b, rough: 0.55 },
      feederGrey:{ color: 0xc8ccd1, rough: 0.5 },
      smoked:    { color: 0x343a41, rough: 0.08, metal: 0.05, opacity: 0.72 },
      orange:    { color: 0xff8a1c, rough: 0.45, emissive: 0xff7a10, ei: 0.35 },
      gear:      { color: 0xb8652a, rough: 0.5 },                  // orange-brown feeder gears behind the smoked housing
      white:     { color: 0xf3f4f5, rough: 0.35 },
      tabWhite:  { color: 0xf7f7f8, rough: 0.32 },
      led:       { color: 0xf4f4f4, rough: 0.3, emissive: 0xffffff, ei: 0.7 },
      tube:      { color: COL.tube, rough: 0.35 },
      label:     { color: 0xeeeeee, rough: 0.6 },
      grille:    { color: 0x2f3337, rough: 0.8 },
      tabGrey:   { color: 0x6c7279, rough: 0.7 },
      silicone:  { color: 0x111214, rough: 0.65 },
      hole:      { color: 0x050505, rough: 0.9 },
      ptfe:      { color: 0xf1f3f4, rough: 0.4 },
      pcb:       { color: 0x1d4a34, rough: 0.6 },
      plug:      { color: 0xe9e4d6, rough: 0.5 },                  // white JST-style plugs
      cable:     { color: 0x141516, rough: 0.6 },
      copper:    { color: 0xb87333, rough: 0.4, metal: 0.4 },
      brick:     { color: 0x1b1c1e, rough: 0.7 }
    };
    function mat(p) {
      var m = new THREE.MeshStandardMaterial({
        color: p.color !== undefined ? p.color : 0x888888,
        roughness: p.rough !== undefined ? p.rough : 0.6,
        metalness: p.metal !== undefined ? p.metal : 0
      });
      if (p.opacity !== undefined && p.opacity < 1) {
        m.transparent = true; m.opacity = p.opacity; m.depthWrite = !!p.depthWrite;
      }
      if (p.side !== undefined) m.side = p.side;
      if (p.emissive !== undefined) { m.emissive = new THREE.Color(p.emissive); m.emissiveIntensity = p.ei !== undefined ? p.ei : 1; }
      // resting glow, so a highlighter can restore it after setting its own emissive
      m.userData.baseEmissive = m.emissive.getHex(); m.userData.baseEmissiveIntensity = m.emissiveIntensity;
      if (p.map) m.map = p.map;
      if (p.transparentMap) { m.transparent = true; m.depthWrite = false; }
      return m;
    }
    function P(base, extra) { var o = {}, k; for (k in base) o[k] = base[k]; for (k in extra) o[k] = extra[k]; return o; }

    /* ----------------------------------------------------- canvas textures */
    var TEX = {};
    function canvasTex(w, h, draw, repeat) {
      if (!HAS_DOM) return null;
      try {
        var c = document.createElement('canvas'); c.width = w; c.height = h;
        var ctx = c.getContext('2d'); if (!ctx) return null;
        draw(ctx, w, h);
        var t = new THREE.CanvasTexture(c);
        if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
        t.anisotropy = 4;
        return t;
      } catch (e) { return null; }
    }
    function rnd(seed) { var s = seed; return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }
    TEX.filament = canvasTex(8, 32, function (ctx, w, h) {       // wound-filament grooves
      for (var y = 0; y < h; y += 2) { ctx.fillStyle = 'rgb(255,255,255)'; ctx.fillRect(0, y, w, 1); ctx.fillStyle = 'rgb(196,196,196)'; ctx.fillRect(0, y + 1, w, 1); }
    }, [1, 13]);
    TEX.plasticFlange = canvasTex(4, 64, function (ctx, w, h) {  // moulded rings
      for (var y = 0; y < h; y++) { var v = 225 + 30 * Math.sin(y * 0.9); ctx.fillStyle = 'rgb(' + (v | 0) + ',' + (v | 0) + ',' + (v | 0) + ')'; ctx.fillRect(0, y, w, 1); }
    });
    TEX.cardboard = canvasTex(64, 64, function (ctx, w, h) {     // cardboard fibre noise
      var r = rnd(7); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
      for (var i = 0; i < 900; i++) { var v = 200 + (r() * 55) | 0; ctx.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')'; ctx.fillRect(r() * w, r() * h, 1 + r() * 2, 1); }
    });
    TEX.grille = canvasTex(64, 64, function (ctx, w, h) {        // drying-vent perforations
      ctx.fillStyle = '#c8c8c8'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#101010';
      for (var y = 4; y < h; y += 8) for (var x = 4 + ((y / 8) % 2) * 4; x < w; x += 8) { ctx.beginPath(); ctx.arc(x, y, 2.2, 0, 2 * PI); ctx.fill(); }
    }, [3, 4]);
    TEX.desiccant = canvasTex(64, 64, function (ctx, w, h) {     // white bag, orange beads
      var r = rnd(11); ctx.fillStyle = '#f2efe6'; ctx.fillRect(0, 0, w, h);
      for (var i = 0; i < 160; i++) { ctx.fillStyle = r() < 0.6 ? '#e2a24a' : '#d9c9a8'; ctx.beginPath(); ctx.arc(r() * w, r() * h, 0.8 + r() * 1.6, 0, 2 * PI); ctx.fill(); }
    });
    TEX.desiccantFaint = canvasTex(128, 128, function (ctx, w, h) {  // desiccant seen through smoky plastic
      var r = rnd(13); ctx.fillStyle = '#c9c4b8'; ctx.fillRect(0, 0, w, h);
      for (var i = 0; i < 700; i++) { ctx.fillStyle = r() < 0.5 ? '#d6a666' : '#e6e1d4'; ctx.beginPath(); ctx.arc(r() * w, r() * h, 0.6 + r() * 1.1, 0, 2 * PI); ctx.fill(); }
      var g = ctx.createLinearGradient(0, 0, w, 0); g.addColorStop(0, 'rgba(40,40,40,0.55)'); g.addColorStop(0.42, 'rgba(40,40,40,0)'); g.addColorStop(0.58, 'rgba(40,40,40,0)'); g.addColorStop(1, 'rgba(40,40,40,0.55)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    });
    TEX.label = canvasTex(256, 80, function (ctx, w, h) {        // functional rear label: "PTFE Tube Release Button"
      ctx.clearRect(0, 0, w, h); ctx.fillStyle = '#eef0f2'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = 'bold 22px Arial, Helvetica, sans-serif'; ctx.fillText('PTFE Tube', w / 2, 18); ctx.fillText('Release Button', w / 2, 44);
      ctx.fillStyle = '#f0861f'; ctx.beginPath(); ctx.moveTo(w / 2 - 9, 62); ctx.lineTo(w / 2 + 9, 62); ctx.lineTo(w / 2, 76); ctx.closePath(); ctx.fill();
    });
    TEX.qr = canvasTex(32, 32, function (ctx, w, h) {            // generic sticker (random pattern, no real data)
      var r = rnd(5); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#111';
      for (var y = 2; y < 30; y += 2) for (var x = 2; x < 30; x += 2) if (r() < 0.45) ctx.fillRect(x, y, 2, 2);
      ctx.fillRect(2, 2, 8, 8); ctx.fillRect(22, 2, 8, 8); ctx.fillRect(2, 22, 8, 8);
    });
    TEX.grip = canvasTex(32, 16, function (ctx, w, h) {          // locking-tab knurl
      ctx.fillStyle = '#d0d0d0'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#7a7a7a';
      for (var x = 1; x < w; x += 3) ctx.fillRect(x, 0, 1, h);
    });
    TEX.knurl = canvasTex(32, 8, function (ctx, w, h) {          // knurled drive wheel
      ctx.fillStyle = '#d8dadc'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#6d7175';
      for (var x = 0; x < w; x += 2) ctx.fillRect(x, 0, 1, h);
    }, [6, 1]);
    // mainboard silkscreen: connector numbers 1..18 in one row along the front edge (our own drawing)
    TEX.mainboard = canvasTex(512, 256, function (ctx, w, h) {
      ctx.fillStyle = '#1d4a34'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(190,220,200,0.35)'; ctx.lineWidth = 2;
      for (var k = 0; k < 14; k++) { ctx.beginPath(); ctx.moveTo(40 + k * 32, 70); ctx.lineTo(60 + k * 30, 190); ctx.stroke(); }
      ctx.fillStyle = '#111'; ctx.fillRect(210, 110, 80, 60);                     // MCU
      ctx.fillStyle = '#f2f2f2'; ctx.font = 'bold 22px Arial, Helvetica, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (var n = 1; n <= 18; n++) ctx.fillText(String(n), w * (0.5 + (n - 9.5) * 9 / 170), 22);
    });

    /* ------------------------------------------------------ geometry helpers */
    function arcPts(pts, cx, cy, r, a0, a1, n) {
      for (var i = 0; i <= n; i++) { var a = a0 + (a1 - a0) * i / n; pts.push(V2(cx + r * Math.cos(a), cy + r * Math.sin(a))); }
      return pts;
    }
    // Rounded-rectangle outline; starts at the right end of the +y straight edge.
    function rrPts(hw, hd, r, ox, oy, n) {
      n = n || 6; ox = ox || 0; oy = oy || 0;
      var cx = hw - r, cy = hd - r, p = [];
      arcPts(p, ox + cx, oy + cy, r, HALF, 0, n);
      arcPts(p, ox + cx, oy - cy, r, 0, -HALF, n);
      arcPts(p, ox - cx, oy - cy, r, -HALF, -PI, n);
      arcPts(p, ox - cx, oy + cy, r, -PI, -1.5 * PI, n);
      return p;
    }
    function stadiumPts(w, h, n) {                       // horizontal pill, w > h
      var r = h / 2, c = Math.max(w / 2 - r, 0.01), p = [];
      arcPts(p, c, 0, r, -HALF, HALF, n || 8);
      arcPts(p, -c, 0, r, HALF, 1.5 * PI, n || 8);
      return p;
    }
    function swapXY(pts) { return pts.map(function (q) { return V2(q.y, q.x); }); }
    function shapeOf(pts) { return new THREE.Shape(pts); }
    function pathOf(pts) { return new THREE.Path(pts); }
    function withHoles(shape, holes) { holes.forEach(function (h) { shape.holes.push(pathOf(h)); }); return shape; }
    function circlePts(cx, cy, r, n) { return arcPts([], cx, cy, r, 0, 2 * PI * (1 - 1 / n), n - 1); }

    // Polygon with rounded corners (radius per vertex or one radius for all).
    function roundedPoly(pts, rad) {
      var s = new THREE.Shape(), n = pts.length;
      for (var i = 0; i < n; i++) {
        var p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n];
        var r = Array.isArray(rad) ? rad[i] : rad;
        var d1 = p1.clone().sub(p0), d2 = p2.clone().sub(p1);
        var k = Math.min(r, d1.length() / 2, d2.length() / 2);
        var a = p1.clone().sub(d1.normalize().multiplyScalar(k));
        var b = p1.clone().add(d2.normalize().multiplyScalar(k));
        if (i === 0) s.moveTo(a.x, a.y); else s.lineTo(a.x, a.y);
        if (k > 0.01) s.quadraticCurveTo(p1.x, p1.y, b.x, b.y);
      }
      s.closePath();
      return s;
    }
    function gearShape(cx, cy, r, teeth, depth, holeR) {
      var p = [], step = 2 * PI / teeth, rr = r - depth;
      for (var k = 0; k < teeth; k++) {
        var a = k * step;
        p.push(V2(cx + rr * Math.cos(a), cy + rr * Math.sin(a)));
        p.push(V2(cx + r * Math.cos(a + step * 0.28), cy + r * Math.sin(a + step * 0.28)));
        p.push(V2(cx + r * Math.cos(a + step * 0.5), cy + r * Math.sin(a + step * 0.5)));
        p.push(V2(cx + rr * Math.cos(a + step * 0.78), cy + rr * Math.sin(a + step * 0.78)));
      }
      var s = shapeOf(p);
      if (holeR) s.holes.push(pathOf(circlePts(cx, cy, holeR, 12)));
      return s;
    }

    // Extrusions that land exactly in [a0, a1] along an axis even with a bevel.
    function extrude(shape, depth, bevel, cs) {
      var b = bevel || 0;
      return new THREE.ExtrudeGeometry(shape, {
        depth: Math.max(0.01, depth - 2 * b), bevelEnabled: b > 0, bevelThickness: b, bevelSize: b,
        bevelOffset: -b, bevelSegments: b > 0 ? 2 : 0, curveSegments: cs || 10, steps: 1
      });
    }
    function extrudeY(shape, y0, y1, bevel, cs) {        // shape in (x, z)
      var b = bevel || 0, g = extrude(shape, y1 - y0, b, cs);
      g.rotateX(HALF); g.translate(0, y1 - b, 0); return g;
    }
    function extrudeX(shape, x0, x1, bevel, cs) {        // shape in (z, y)
      var b = bevel || 0, g = extrude(shape, x1 - x0, b, cs);
      g.rotateY(-HALF); g.translate(x1 - b, 0, 0); return g;
    }
    function extrudeZ(shape, z0, z1, bevel, cs) {        // shape in (x, y)
      var b = bevel || 0, g = extrude(shape, z1 - z0, b, cs);
      g.translate(0, 0, z0 + b); return g;
    }
    function rbox(w, h, d, r) {
      var m = Math.min(w, h, d) / 2 - 0.01;
      if (THREE.RoundedBoxGeometry && r > 0 && m > 0.05) return new THREE.RoundedBoxGeometry(w, h, d, 2, Math.min(r, m));
      return new THREE.BoxGeometry(w, h, d);
    }
    function cylX(r, len, seg, rTop) { var g = new THREE.CylinderGeometry(rTop !== undefined ? rTop : r, r, len, seg || 20); g.rotateZ(-HALF); return g; }
    function cylY(r, len, seg, rTop) { return new THREE.CylinderGeometry(rTop !== undefined ? rTop : r, r, len, seg || 20); }
    function cylZ(r, len, seg) { var g = new THREE.CylinderGeometry(r, r, len, seg || 20); g.rotateX(HALF); return g; }
    function latheX(profile, seg) {                     // profile [[r, x], ...] revolved about the X axis
      var g = new THREE.LatheGeometry(profile.map(function (q) { return V2(q[0], q[1]); }), seg || 48);
      g.rotateZ(-HALF); return g;
    }
    function latheY(profile, seg) {
      return new THREE.LatheGeometry(profile.map(function (q) { return V2(q[0], q[1]); }), seg || 32);
    }
    function curveOf(pts) { return new THREE.CatmullRomCurve3(pts, false, 'centripetal'); }
    function tubeGeo(curve, r, segs, radial) { return new THREE.TubeGeometry(curve, segs || 64, r, radial || 8, false); }

    /* ---------------------------------------------------------- scene graph */
    var group = new THREE.Group(); group.name = 'ams';
    var parts = {}, anchors = {};

    function part(key, parent, pos) {
      var g = new THREE.Group(); g.name = key;
      if (pos) g.position.copy(pos);
      (parent || group).add(g); parts[key] = g; return g;
    }
    function add(parent, name, geo, p, pos, rot) {
      var m = new THREE.Mesh(geo, mat(p));
      m.name = name;
      if (pos) m.position.copy(pos);
      if (rot) m.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
      parent.add(m);
      return m;
    }
    function beam(parent, name, a, b, w, t, p) {         // box from point a to point b
      var d = b.clone().sub(a), len = d.length();
      var m = add(parent, name, rbox(w, len, t, Math.min(w, t) * 0.3), p);
      m.position.copy(a).add(b).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize());
      return m;
    }
    function screwHead(parent, name, pos, axis, r) {     // socket-head screw (axis: 'x'|'-x'|'z'|'-z'|'y')
      r = r || 2.1;
      var g = new THREE.Group(); g.name = name; g.position.copy(pos); parent.add(g);
      add(g, name, cylY(r, 1.4, 16), C.black, V(0, 0.7, 0));
      add(g, name + 'Socket', cylY(r * 0.45, 0.4, 6), C.hole, V(0, 1.45, 0));
      var q = { x: [0, 0, -HALF], '-x': [0, 0, HALF], z: [HALF, 0, 0], '-z': [-HALF, 0, 0], y: [0, 0, 0] }[axis || 'y'];
      g.rotation.set(q[0], q[1], q[2]);
      return g;
    }
    function cable(parent, name, pts, r, p) {            // thin cable along a smooth curve
      return add(parent, name, tubeGeo(curveOf(pts), r || 0.8, Math.max(12, pts.length * 8), 6), p || C.cable);
    }

    /* ------------------------------------------------- base (bottom cover) */
    // ams.base = the bottom cover unit: pan, walls, rim, rear face, feet. The main frame sits inside it.
    function buildBase() {
      var g = part('base');
      var hw = L.hw, hd = L.hd, r = L.cornerR, t = L.wall, n = 8;
      var outer = rrPts(hw, hd, r, 0, 0, n), inner = rrPts(hw - t, hd - t, r - t, 0, 0, n);

      // shell: bevelled bottom pan (hollow, so the cover's inside shows when the frame is lifted),
      // lower ring, C-shaped walls (open where the front window is), top rim
      add(g, 'base_pan', extrudeY(shapeOf(outer), L.shellY, L.panFloor, 0.8, 12), C.shell);
      add(g, 'base_lowerRing', extrudeY(withHoles(shapeOf(outer), [inner]), L.panFloor - 0.5, L.bandY0), C.shell);
      var cPts = outer.concat(inner.slice().reverse());
      add(g, 'base_walls', extrudeY(shapeOf(cPts), L.bandY0, L.bandY1), C.smoked);   // smoked translucent all round
      add(g, 'base_rim', extrudeY(withHoles(shapeOf(outer), [rrPts(178, 132, 14, 0, 0, n)]), L.bandY1, L.rimY, 1.0), C.shell);

      // rear face: desiccant window, seams, outlet label, air vent, hinge rod (port panel: buildPortPanel)
      var rz = L.rearZ;
      add(g, 'base_rearWindow', new THREE.PlaneGeometry(104, 88), P({ color: 0x4d4b47, rough: 0.25 }, { map: TEX.desiccantFaint }), V(0, 531, rz - 0.25), [0, PI, 0]);
      [-152, -101, 101, 152].forEach(function (x, i) {
        add(g, 'base_rearSeam' + (i + 1), new THREE.BoxGeometry(0.8, 90, 0.5), C.frameDark, V(x, 537, rz - 0.2));
      });
      if (TEX.label) add(g, 'base_releaseLabel', new THREE.PlaneGeometry(34, 10.6), { color: 0xffffff, rough: 0.6, map: TEX.label, transparentMap: true }, V(0, 561, rz - 0.4), [0, PI, 0]);
      add(g, 'base_airVent', new THREE.TorusGeometry(5.6, 1.1, 8, 28), C.frameDark, V(-124, 494, rz - 0.6));
      add(g, 'base_airVentMesh', new THREE.CircleGeometry(4.8, 24), P(C.grille, { map: TEX.grille }), V(-124, 494, rz - 0.3), [0, PI, 0]);
      add(g, 'base_hingeRod', cylX(2.4, 344, 16), C.steel, L.hinge.clone());
      // bottom intake opening under the intake valve (seen from below)
      add(g, 'base_intakeGrille', new THREE.CircleGeometry(11, 24), P(C.grille, { map: TEX.grille }), V(60, L.shellY - 0.35, -62), [HALF, 0, 0]);   // 0.35 below the pan (no z-fighting)

      // rubber feet
      [[-160, -118], [160, -118], [-160, 118], [160, 118]].forEach(function (q, i) {
        add(g, 'base_foot' + (i + 1), cylY(9, 3, 20), C.rubber, V(q[0], L.feetY + 1.5, q[1]));
      });
      return g;
    }

    /* Rear connector panel (child of base): two 6-pin bus ports and the round DC jack, lower rear centre,
     * below the filament outlet. Same meshes and spots as v2 (the AMS 2 Pro rear photo); now its own part. */
    function buildPortPanel(base) {
      var g = part('portPanel', base);
      var rz = L.rearZ, y = L.portY;
      add(g, 'base_portPanel', rbox(60, 18, 1.4, 0.6), C.frameDark, V(0, y, rz - 0.6));
      L.busPortX.forEach(function (x, i) {
        var pg = part('busPort' + (i + 1), g);
        add(pg, 'base_busPort' + (i + 1), new THREE.BoxGeometry(11, 7, 1.0), C.hole, V(x, y, rz - 1.4));
        add(pg, 'base_busPins' + (i + 1), new THREE.BoxGeometry(8, 2.2, 0.4), C.label, V(x, y + 0.6, rz - 1.95));
        anchors['busPort' + (i + 1)] = V(x, y, rz - 2.2);
      });
      var dj = part('dcJack', g);
      add(dj, 'base_dcJack', cylZ(3.2, 1.2, 20), C.steelDark, V(0, y, rz - 1.6));
      add(dj, 'base_dcJackHole', cylZ(1.5, 0.4, 12), C.hole, V(0, y, rz - 2.3));
      anchors.dcJack = V(0, y, rz - 2.3);
      anchors.portPanel = V(0, y, rz - 1.4);
      anchors.portDir = V(0, 0, -1);
      return g;
    }

    /* Power board (child of base): inside the rear wall right behind the port panel; its 6-pin sockets
     * come through the back (replace-power-board page). Signal + power plugs on its top edge, two vent-valve
     * plugs at its left end. Size approximate. */
    function buildPowerBoard(base) {
      var g = part('powerBoard', base);
      var z = L.rearZ + L.wall + 1.2;                     // -135.3, inside face of the rear wall
      add(g, 'powerBoard', rbox(58, 15, 1.6, 0.4), C.pcb, V(0, 496.5, z));
      [[-12, 'Signal'], [12, 'Power']].forEach(function (q) {
        add(g, 'powerBoard_plug' + q[1], new THREE.BoxGeometry(9, 4, 4), C.plug, V(q[0], 506, z + 0.6));
        cable(g, 'powerBoard_cable' + q[1], [V(q[0], 508, z + 0.6), V(q[0], 512, z + 3), V(q[0] * 1.6, 513, z + 10)], 1.4);
        anchors['powerBoard' + q[1]] = V(q[0], 506, z + 3);
      });
      [-24.5, -20].forEach(function (x, i) {
        add(g, 'powerBoard_valvePort' + (i + 1), new THREE.BoxGeometry(4, 3, 3), C.plug, V(x, 500, z + 2.2));
        anchors['powerBoardValvePort' + (i + 1)] = V(x, 500, z + 3.7);
      });
      anchors.powerBoard = V(0, 496.5, z + 1);
      return g;
    }

    /* Air intake valve (valve 1, bottom) and air vent valve (valve 2, side wall), each a round solenoid flap
     * with a short cable to the power board. Intake in the floor of the bottom cover, vent behind the rear
     * wall vent opening (base_airVent). The pages say "bottom" and "side wall"; exact spots approximate. */
    function buildValves(base) {
      var iv = part('intakeValve', base);
      var ic = V(60, L.panFloor, -62);
      add(iv, 'intakeValve', cylY(10, 2.4, 24), C.black, V(ic.x, ic.y + 1.2, ic.z));
      add(iv, 'intakeValve_flap', cylY(7, 0.6, 20), C.frameDark, V(ic.x, ic.y + 2.6, ic.z));
      add(iv, 'intakeValve_solenoid', rbox(9, 2.6, 6, 0.5), C.frameDark, V(ic.x + 13, ic.y + 1.7, ic.z));   // 0.4 up: bottom clear of the valve's
      cable(iv, 'intakeValve_cable', [V(ic.x + 17, ic.y + 1.5, ic.z), V(30, L.panFloor + 1.2, -100), V(-18, L.panFloor + 1.2, -126), V(-20, 500, L.rearZ + L.wall + 4.5)]);
      anchors.intakeValve = V(ic.x, ic.y + 2.6, ic.z);

      var vv = part('ventValve', base);
      var vz = L.rearZ + L.wall + 2;                      // just inside the rear wall
      add(vv, 'ventValve', cylZ(9, 4, 24), C.black, V(-124, 494, vz + 0.8));   // back face 0.8 clear of the wall / solenoid planes
      add(vv, 'ventValve_solenoid', rbox(7, 7, 6, 0.6), C.frameDark, V(-124, 505, vz + 1));
      cable(vv, 'ventValve_cable', [V(-124, 509, vz + 1), V(-80, 506, vz + 1.5), V(-24.5, 500, vz + 3.2)]);
      anchors.ventValve = V(-124, 494, vz + 2.2);
      return { intake: iv, vent: vv };
    }

    /* ---------------------------------------------------- smoky front band */
    function buildFrontBand() {
      var g = part('frontBand');
      var x0 = L.hw - L.cornerR;
      add(g, 'frontBand', new THREE.BoxGeometry(2 * x0, L.bandY1 - L.bandY0, 3), C.band,
        V(0, (L.bandY0 + L.bandY1) / 2, L.hd - 1.5));
      return g;
    }

    /* ------------------------------------------------------ main frame */
    // ams.mainFrame = the inner frame that lifts out of the bottom cover (disassembly-and-assembly page):
    // floor + drying grilles, and as children the rollers/shafts, dividers, feeders, funnels, tabs, LEDs,
    // internal tubes, hub, humidity sensor, heating units, mainboard, RFID coils.
    function buildMainFrameFloor(mf) {
      var hw = L.hw, hd = L.hd, r = L.cornerR, t = L.wall, n = 8;
      // 0.4 mm clearance all round inside the bottom cover's lower ring (coincident faces z-fought)
      add(mf, 'mainFrame_floor', extrudeY(shapeOf(rrPts(hw - t - 0.4, hd - t - 0.4, r - t - 0.4, 0, 0, n)), L.panTop, L.floorY), C.frame);
      [[-150, 48, 30, 56], [150, 48, 30, 56], [-150, -66, 30, 48], [150, -66, 30, 48]].forEach(function (q, i) {
        var pg = new THREE.PlaneGeometry(q[2], q[3]); pg.rotateX(-HALF);
        add(mf, 'mainFrame_grille' + (i + 1), pg, P(C.grille, { map: TEX.grille }), V(q[0], L.floorY + 0.4, q[1]));   // 0.4 proud of the floor
      });
    }

    /* ------------------------------------------- rollers, holders, dividers */
    function postProfile(z, yTop) {                     // holder with a U seat for the bearing
      return roundedPoly([V2(z - 6, L.floorY), V2(z + 6, L.floorY), V2(z + 6, yTop), V2(z + 3.2, yTop),
        V2(z + 3.2, L.rollerY - 2), V2(z - 3.2, L.rollerY - 2), V2(z - 3.2, yTop), V2(z - 6, yTop)],
        [0, 0, 1.2, 0.6, 1.5, 1.5, 0.6, 1.2]);
    }
    // ams.rollers holds every support shaft; each slot has its own active (front, black drive gear)
    // and driven (rear) shaft part: activeShaftN / drivenShaftN (disassembly page: "support sleeve assemblies").
    function buildRollers(parent) {
      var g = part('rollers', parent);
      var sleeve = [[2.6, -6.75], [7.0, -6.75], [8.0, -5.75], [8.0, 5.75], [7.0, 6.75], [2.6, 6.75], [2.6, -6.75]];
      var bearing = [[2.6, -1.6], [5.4, -1.6], [5.8, -1.2], [5.8, 1.2], [5.4, 1.6], [2.6, 1.6], [2.6, -1.6]];
      L.slotX.forEach(function (s, i) {
        var n = i + 1;
        [['activeShaft', 'front', L.frontRollerZ], ['drivenShaft', 'rear', L.rearRollerZ]].forEach(function (rz) {
          var sg = part(rz[0] + n, g);
          var key = 'rollers_' + rz[1], z = rz[2];
          add(sg, key + 'Shaft' + n, cylX(2.6, 80, 6), C.steel, V(s, L.rollerY, z));
          add(sg, key + 'SleeveL' + n, latheX(sleeve, 28), C.rubber, V(s - 27.75, L.rollerY, z));
          add(sg, key + 'SleeveR' + n, latheX(sleeve, 28), C.rubber, V(s + 27.75, L.rollerY, z));
          add(sg, key + 'BearingL' + n, latheX(bearing, 20), C.steel, V(s - 36.9, L.rollerY, z));   // seated 0.5 into the holder
          add(sg, key + 'BearingR' + n, latheX(bearing, 20), C.steel, V(s + 36.9, L.rollerY, z));
          anchors[rz[0] + n] = V(s, L.rollerY + L.sleeveR, z);
        });
        // black drive gear on the active (front) shaft, meshing with the feeder
        add(parts['activeShaft' + n], 'rollers_driveGear' + n, extrudeX(gearShape(L.frontRollerZ, L.rollerY, 7.6, 18, 1.1, 2.6), s - 19.5, s - 16.5, 0, 4), C.black);
        anchors['activeShaftGear' + n] = V(s - 18, L.rollerY, L.frontRollerZ);
      });
      // holders: front & rear, at slot boundaries (front centre holder is the humidity sensor)
      [-166.5, -83.5, 83.5, 166.5].forEach(function (x, i) {
        add(g, 'rollers_frontHolder' + (i + 1), extrudeX(postProfile(L.frontRollerZ, 545), x - 3.5, x + 3.5, 0.6, 4), C.frameDark);
        add(g, 'rollers_rearHolder' + (i + 1), extrudeX(postProfile(L.rearRollerZ, 545), x - 3.5, x + 3.5, 0.6, 4), C.frameDark);
      });
      // rear centre holder stands on the internal hub (the hub sits under the rear roller line)
      var rzc = L.rearRollerZ;
      add(g, 'rollers_rearCentreHolder', extrudeX(roundedPoly([V2(rzc - 6, L.floorY + 9), V2(rzc + 6, L.floorY + 9), V2(rzc + 6, 545), V2(rzc + 3.2, 545),
        V2(rzc + 3.2, L.rollerY - 2), V2(rzc - 3.2, L.rollerY - 2), V2(rzc - 3.2, 545), V2(rzc - 6, 545)], [0.8, 0.8, 1.2, 0.6, 1.5, 1.5, 0.6, 1.2]), -4, 4, 0.5, 4), C.frameDark);   // 8 wide: the slot 2/3 bearings seat 0.5 into it
      // front & rear support rails along the floor
      // (sunk 0.4 into the floor and 0.6 thinner than the holders: their faces were coplanar)
      add(g, 'rollers_frontRail', rbox(362, 6.4, 11.4, 1.5), C.frameDark, V(0, L.floorY + 2.8, L.frontRollerZ));
      add(g, 'rollers_rearRailL', rbox(150, 6.4, 11.4, 1.5), C.frameDark, V(-106, L.floorY + 2.8, L.rearRollerZ));
      add(g, 'rollers_rearRailR', rbox(150, 6.4, 11.4, 1.5), C.frameDark, V(106, L.floorY + 2.8, L.rearRollerZ));
      return g;
    }

    function buildDividers(parent, notchZ) {
      var g = part('dividers', parent);
      [-83.5, 83.5].forEach(function (x, i) {
        var nz = notchZ[i];
        var fy = L.floorY - 0.4;                          // foot sunk 0.4 into the floor (clear of the holders' bottoms)
        var pts = [V2(72, fy), V2(72, 541), V2(56, 566), V2(22, 598), V2(-24, 605), V2(-62, 586), V2(-97, 541), V2(-99, fy),
          V2(nz - 9, fy), V2(nz - 9, L.floorY + 8), V2(nz + 9, L.floorY + 8), V2(nz + 9, fy)];
        var rad = [0, 6, 10, 14, 18, 12, 6, 0, 0, 2, 2, 0];
        var shape = roundedPoly(pts, rad);
        var slot = swapXY(stadiumPts(30, 5.5, 6)).map(function (q) { // tilted window slot
          var c = Math.cos(-0.25), s = Math.sin(-0.25); return V2(-6 + q.x * c - q.y * s, 572 + q.x * s + q.y * c);
        });
        shape.holes.push(pathOf(slot));
        add(g, 'dividers_' + (i === 0 ? 'left' : 'right'), extrudeX(shape, x - 3, x + 3, 1.0, 10), C.frameDark);
      });
      return g;
    }

    /* RFID coils: coil 1 in the left divider (between slots 1-2), coil 2 in the right divider (slots 3-4),
     * level with the spool hubs so they read the tag on the flange. Position approximate. */
    function buildRfidCoils(parent) {
      [-83.5, 83.5].forEach(function (x, i) {
        var n = i + 1, g = part('rfidCoil' + n, parent);
        var c = V(x, L.spoolY - 22, L.spoolZ);
        add(g, 'rfidCoil' + n, cylX(15, 6.8, 28), { color: 0x2a2620, rough: 0.6 }, c);
        add(g, 'rfidCoil' + n + '_winding', new THREE.TorusGeometry(11, 1.1, 6, 28), C.copper, V(x - 3.5, c.y, c.z), [0, HALF, 0]);
        add(g, 'rfidCoil' + n + '_windingR', new THREE.TorusGeometry(11, 1.1, 6, 28), C.copper, V(x + 3.5, c.y, c.z), [0, HALF, 0]);
        anchors['rfidCoil' + n] = c.clone();
      });
    }

    /* ----------------------------------------------------------- feeders */
    function buildFeeder(parent, i, s) {
      var n = i + 1, key = 'feeder' + n, g = part(key, parent);
      var z0 = L.feederZ0, z1 = L.feederZ1, hw = L.feederHW;

      // light-grey motor body: D-shaped in plan, round side facing the front window
      var d = new THREE.Shape();
      d.moveTo(s - hw, z0); d.lineTo(s - hw, z1 - hw); d.absarc(s, z1 - hw, hw, PI, 0, true); d.lineTo(s + hw, z0); d.lineTo(s - hw, z0);
      add(g, key + '_motorBody', extrudeY(d, L.feederY0, 515, 1.4, 16), C.feederGrey);

      // smoked gear housing with the rounded top-front (side profile)
      var hs = new THREE.Shape();
      hs.moveTo(z0, 514); hs.lineTo(z1, 514); hs.lineTo(z1, 540); hs.quadraticCurveTo(z1, L.feederTop, z1 - 17, L.feederTop); hs.lineTo(z0, L.feederTop); hs.lineTo(z0, 514);
      add(g, key + '_housing', extrudeX(hs, s - hw, s + hw, 2.2, 12), C.smoked);

      // internals seen through the housing: small grey bracket, orange gear train + worm
      add(g, key + '_frame', rbox(1.6, 22, 18, 0.6), { color: 0x7d838a, rough: 0.6 }, V(s + 8, 531, 108));
      add(g, key + '_gearBig', extrudeX(gearShape(117, 530, 9.5, 24, 1.3, 1.5), s - 6, s - 3, 0, 4), C.gear);
      add(g, key + '_gearSmall', extrudeX(gearShape(104, 545, 5.8, 14, 1.0, 1.0), s - 3, s - 0.5, 0, 4), C.gear);
      add(g, key + '_gearIdler', extrudeX(gearShape(124, 546, 4.6, 12, 0.9, 1.0), s + 1, s + 4, 0, 4), C.gear);
      var worm = new THREE.Group(); worm.name = key + '_worm'; worm.position.set(s - 1, 521, 121); g.add(worm);
      add(worm, key + '_wormCore', cylY(2.4, 15, 12), C.gear);
      for (var k = 0; k < 5; k++) add(worm, key + '_wormThread' + k, new THREE.TorusGeometry(3.0, 0.75, 6, 16), C.gear, V(0, -6 + k * 3, 0), [HALF + 0.18, 0, 0]);
      add(g, key + '_axle', cylX(1.2, 30, 8), C.steelDark, V(s, 530, 117));

      // screws on the motor body, rear quick-release clip that holds the internal tube, pivot pin
      screwHead(g, key + '_screwL', V(s - hw - 0.1, 503, 108), '-x', 2.0);
      screwHead(g, key + '_screwR', V(s + hw + 0.1, 503, 108), 'x', 2.0);
      add(g, key + '_clipBody', rbox(10, 10, 7, 1.2), C.white, V(s, 506, 86.5));
      add(g, key + '_clipBar', rbox(16, 3, 7, 1.0), C.white, V(s, 512.5, 86.5));
      add(g, key + '_clipCollar', cylZ(3.4, 2, 16), C.white, V(s, 505, 82.6));
      add(g, key + '_pivotPin', cylX(1.4, 16, 10), C.steel, V(s, L.pivotY, L.pivotZ));
      add(g, key + '_pinBoss', rbox(16, 7, 6, 1.2), C.feederGrey, V(s, L.pivotY - 1, L.pivotZ + 3.5));
      return g;
    }

    /* -------------------------------------------- funnels + tabs (pivoting arm) */
    function funnelFrame() {                              // shared math for one slot (z, y plane)
      var M = V2(L.mouthZ, L.mouthY), Cc = V2(L.spoolZ, L.spoolY);
      var d = M.clone().sub(Cc), len = d.length();
      var ang = Math.atan2(d.y, d.x) + Math.acos(L.filR / len);   // upper tangent on the wound filament
      var T = V2(Cc.x + L.filR * Math.cos(ang), Cc.y + L.filR * Math.sin(ang));
      var a = T.clone().sub(M).normalize();                         // funnel axis: points at the spool
      var p = V2(-a.y, a.x); if (p.x < 0) p.multiplyScalar(-1);   // in-plane perpendicular, pointing forward
      return { M: M, T: T, a: a, p: p, tangentAngle: ang };
    }
    var FF = funnelFrame();
    function zy(v2, x) { return V(x, v2.y, v2.x); }

    function buildFunnelAndTab(parent, i, s) {
      var n = i + 1, pivot = V(s, L.pivotY, L.pivotZ);
      var tab = part('tab' + n, parent, pivot);
      var fun = part('funnel' + n, parent, pivot);
      // the funnel arm pivots with the tab (one moulded arm in the real feeder)
      fun.updateMatrix = function () {
        if (this.rotation.x !== tab.rotation.x) this.rotation.x = tab.rotation.x;
        THREE.Object3D.prototype.updateMatrix.call(this);
      };
      var a3 = zy(FF.a, 0), p3 = zy(FF.p, 0), mouth = zy(FF.M, s);

      // funnel cup (white, ceramic-lined inlet) - lathe profile, top rim at local y = 0
      var cupProfile = [[1.1, -13], [3.0, -13], [3.0, -7.2], [4.2, -6.6], [9.6, -0.9], [9.6, 0], [8.4, 0], [1.1, -6.2], [1.1, -13]];
      var cup = add(fun, 'funnel' + n, latheY(cupProfile, 36), C.white);
      cup.position.copy(mouth).sub(pivot);
      cup.quaternion.setFromUnitVectors(V(0, 1, 0), a3);
      var bush = add(fun, 'funnel' + n + '_bushing', new THREE.TorusGeometry(1.7, 0.5, 6, 16), C.steelDark,
        mouth.clone().sub(pivot).addScaledVector(a3, -6.0));
      bush.quaternion.setFromUnitVectors(V(0, 0, 1), a3);   // ceramic anti-wear bushing in the throat
      // arm: from the cup stem down past the pivot pin to the idler/coupler end
      var stem = mouth.clone().addScaledVector(a3, -13);
      var lower = V(s, 514, L.pivotZ - 0.5);
      beam(fun, 'funnel' + n + '_armUpper', stem.clone().sub(pivot), V(0, 0, 0), 7, 3.6, C.white);
      beam(fun, 'funnel' + n + '_armLower', V(0, 0, 0), lower.clone().sub(pivot), 7, 3.6, C.white);
      add(fun, 'funnel' + n + '_idler', cylX(3.2, 4, 16), C.steel, lower.clone().sub(pivot).add(V(0, 6, 0)));

      // flat white oval tab on the front edge of the funnel
      var tabC = mouth.clone().addScaledVector(p3, 11.8).addScaledVector(a3, -3.2);
      var plate = add(tab, 'tab' + n, extrudeZ(shapeOf(stadiumPts(20, 8.6, 10)), -1.25, 1.25, 0.6, 10), C.tabWhite);
      plate.position.copy(tabC).sub(pivot);
      plate.rotation.x = -0.2;                              // leans slightly back toward the spool
      beam(tab, 'tab' + n + '_stem', tabC.clone().addScaledVector(p3, -1).add(V(0, -3.5, 0)).sub(pivot),
        mouth.clone().addScaledVector(p3, 6).addScaledVector(a3, -4).sub(pivot), 6, 2.4, C.tabWhite);

      anchors['funnel' + n] = mouth.clone().addScaledVector(a3, -3);
      anchors['tab' + n] = tabC.clone();
      anchors['tabPivot' + n] = pivot.clone();
      return { tab: tab, funnel: fun, mouth: mouth };
    }

    function buildLED(parent, i, s) {
      var n = i + 1, g = part('led' + n, parent);
      var pos = V(s, L.feederTop + 0.45, 116);
      add(g, 'led' + n, rbox(13, 1.3, 3.2, 0.6), C.led, pos);
      anchors['led' + n] = pos.clone().add(V(0, 0.7, 0));
      return g;
    }

    /* ------------------------------------------------------------ spools */
    function buildSpool(i, s) {
      var n = i + 1, key = 'spool' + n, cardboard = COL.cardboard[i];
      var g = part(key, group, V(s, L.spoolY, L.spoolZ));
      var t = cardboard ? 3.6 : 3.0, half = L.spoolW / 2, inner = half - t, R = L.spoolR, fr = L.filR;
      var flangeP = cardboard ? { color: COL.flange[i], rough: 0.92, map: TEX.cardboard } : { color: COL.flange[i], rough: 0.45, metal: 0.02, map: TEX.plasticFlange };
      var flange = [[L.boreR, -t / 2], [R - 1, -t / 2], [R, -t / 2 + 0.8], [R, t / 2 - 0.8], [R - 1, t / 2], [L.boreR, t / 2], [L.boreR, -t / 2]];
      add(g, key + '_flangeL', latheX(flange, 72), flangeP, V(-half + t / 2, 0, 0));
      add(g, key + '_flangeR', latheX(flange, 72), flangeP, V(half - t / 2, 0, 0));
      add(g, key + '_core', latheX([[L.boreR, -inner], [L.boreR + 2.6, -inner], [L.boreR + 2.6, inner], [L.boreR, inner], [L.boreR, -inner]], 48), flangeP);   // 0.4 inside the filament bore
      add(g, key + '_filament', latheX([[L.boreR + 3, -inner], [fr - 1.2, -inner], [fr, -inner + 1.2], [fr, inner - 1.2], [fr - 1.2, inner], [L.boreR + 3, inner], [L.boreR + 3, -inner]], 72),
        { color: COL.filament[i], rough: i === 2 ? 0.5 : 0.42, metal: 0, map: TEX.filament });
      if (cardboard) {          // printed hub disc on cardboard flanges
        var ring = [[L.boreR, -0.2], [46, -0.2], [46, 0.2], [L.boreR, 0.2], [L.boreR, -0.2]];
        add(g, key + '_hubRingL', latheX(ring, 48), { color: 0x6e5236, rough: 0.9 }, V(-half - 0.25, 0, 0));
        add(g, key + '_hubRingR', latheX(ring, 48), { color: 0x6e5236, rough: 0.9 }, V(half + 0.25, 0, 0));
      } else {                  // moulded ribs on plastic flanges
        for (var k = 0; k < 6; k++) {
          var a = k * PI / 3;
          [-1, 1].forEach(function (side) {
            var rib = add(g, key + '_rib' + (side < 0 ? 'L' : 'R') + k, new THREE.BoxGeometry(0.8, 50, 3), { color: COL.flange[i], rough: 0.45 },
              V(side * (half + 0.3), Math.cos(a) * 62, Math.sin(a) * 62));
            rib.rotation.x = a;
          });
        }
      }
      anchors['slot' + n] = V(s, L.spoolY, L.spoolZ);
      anchors['slotTop' + n] = V(s, L.spoolY + R + 2, L.spoolZ);
      anchors['spoolFront' + n] = V(s, L.spoolY, L.spoolZ + R);
      return g;
    }

    /* --------------------------------------------------- filament strands */
    function buildStrand(i, s) {
      var n = i + 1, g = part('strand' + n);
      var Cc = V2(L.spoolZ, L.spoolY), rr = L.filR + 0.9, pts = [];
      for (var k = 0; k <= 6; k++) {                        // filament still lying on the spool
        var ang = FF.tangentAngle + 0.55 * (1 - k / 6);
        pts.push(V(s, Cc.y + rr * Math.sin(ang), Cc.x + rr * Math.cos(ang)));
      }
      var T = pts[pts.length - 1], mouth = zy(FF.M, s), a3 = zy(FF.a, 0);
      for (var j = 1; j <= 5; j++) pts.push(T.clone().lerp(mouth, j / 5));
      var tip = mouth.clone().addScaledVector(a3, -11);
      pts.push(mouth.clone().addScaledVector(a3, -5.5)); pts.push(tip);
      var p = { color: COL.filament[i], rough: 0.4 };
      add(g, 'strand' + n, tubeGeo(curveOf(pts), 0.9, 90, 8), p);
      add(g, 'strand' + n + '_tip', new THREE.SphereGeometry(0.9, 10, 6), p, tip);
      anchors['strandTop' + n] = T.clone();
      anchors['strandTip' + n] = tip.clone();
      return g;
    }

    /* ------------------------------------------------------- internal hub */
    var INLET_ANG = [-45, -15, 15, 45].map(function (d) { return d * PI / 180; });
    function inletPoint(i, r, y) { var a = INLET_ANG[i]; return V(r * Math.sin(a), y, L.hubZ + r * Math.cos(a)); }

    /* ams.hub with sub-parts (replace-internal-hub-unit + clean-the-filaments-hub pages):
     *   hubSelector   filament selector button on top (one screw, idler lever)
     *   hubCollets    the four black push couplers on the front arc, one per slot tube (hubCollet1..4)
     *   hubMotor      3520 brushless motor with its knurled extrusion wheel (on the +X side; approximate)
     *   hubOdometer   odometer (mileage) wheel + its small board (on the -X side; approximate)
     *   hubScrews     the four hub screws that page 0700-2000-0001-0086 says to tighten (on the deck; approximate) */
    function buildHub(parent) {
      var g = part('hub', parent);
      var y0 = L.floorY, z = L.hubZ;
      add(g, 'hub_body', latheY([[0, 0], [28, 0], [28, 7], [26.5, 10], [0, 10]], 48), C.black, V(0, y0, z));
      add(g, 'hub_deck', cylY(20, 3.5, 40), C.black, V(0, y0 + 11.7, z));

      var sel = part('hubSelector', g);
      var cap = new THREE.SphereGeometry(11, 28, 10, 0, 2 * PI, 0, HALF); cap.scale(1, 0.5, 1);
      add(sel, 'hub_selectorButton', cap, { color: 0x232528, rough: 0.4 }, V(0, y0 + 13.4, z));
      for (var k = 0; k < 10; k++) {                         // radial ribs (sun pattern seen from above)
        var a = k * PI / 5 + PI / 10;
        var rib = add(sel, 'hub_rib' + k, new THREE.BoxGeometry(1.4, 2.2, 7), C.black, V(Math.sin(a) * 15.5, y0 + 14.2, z + Math.cos(a) * 15.5));
        rib.rotation.y = a;
      }
      add(sel, 'hub_selectorScrew', cylY(1.8, 1.2, 12), C.steelDark, V(0, y0 + 18.8, z));
      anchors.hubSelector = V(0, y0 + 19, z);

      var cols = part('hubCollets', g);
      INLET_ANG.forEach(function (a, i) {                    // four black push collets on the front arc
        var cg = part('hubCollet' + (i + 1), cols);
        var dir = V(Math.sin(a), 0, Math.cos(a));
        var c = inletPoint(i, 29, y0 + 4.5);
        var col = add(cg, 'hub_collet' + (i + 1), cylY(4.2, 7, 18), C.black, c);
        col.quaternion.setFromUnitVectors(V(0, 1, 0), dir);
        var ring = add(cg, 'hub_colletRing' + (i + 1), new THREE.TorusGeometry(3.6, 0.9, 8, 20), { color: 0x0d0d0e, rough: 0.5 }, c.clone().addScaledVector(dir, 3.6));
        ring.quaternion.setFromUnitVectors(V(0, 0, 1), dir);
        anchors['hubCollet' + (i + 1)] = c.clone().addScaledVector(dir, 4.5);
      });
      anchors.hubCollets = inletPoint(0, 33, y0 + 4.5).add(inletPoint(3, 33, y0 + 4.5)).multiplyScalar(0.5);

      // 3520 motor (35 mm dia x 20 mm), lying on its side next to the hub, wheel pressing into the hub body
      var mo = part('hubMotor', g);
      var mc = V(40, y0 + 13.5, z + 8);
      add(mo, 'hubMotor', cylX(17.5, 20, 28), { color: 0x2a2c30, rough: 0.45, metal: 0.3 }, mc);
      add(mo, 'hubMotor_cap', cylX(14, 1.2, 24), C.steelDark, V(mc.x + 10.6, mc.y, mc.z));
      add(mo, 'hubMotor_wheel', cylX(5.5, 6, 18), P(C.steel, { map: TEX.knurl }), V(mc.x - 13, mc.y - 6, mc.z - 2));
      cable(mo, 'hubMotor_cable', [V(mc.x + 11, mc.y - 6, mc.z - 10), V(mc.x + 22, y0 + 2, mc.z - 14), V(mc.x + 30, y0 + 1.5, mc.z + 20)], 0.9);
      anchors.hubMotor = mc.clone();
      anchors.hubMotorWheel = V(mc.x - 13, mc.y - 6, mc.z - 2);

      // odometer wheel + small board on the opposite side
      var od = part('hubOdometer', g);
      add(od, 'hubOdometer_board', rbox(1.6, 14, 18, 0.4), C.pcb, V(-30.5, y0 + 8, z + 4));
      add(od, 'hubOdometer_wheel', cylX(4.2, 3, 16), C.steelDark, V(-28, y0 + 6.5, z + 4));
      anchors.hubOdometer = V(-30.5, y0 + 9, z + 4);

      // four screws on the hub deck
      var sc = part('hubScrews', g);
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (q, i) {
        var p = V(q[0] * 20, y0 + 10, z + q[1] * 20);
        screwHead(sc, 'hubScrews_' + (i + 1), p, 'y', 1.9);
        anchors['hubScrew' + (i + 1)] = p.clone().add(V(0, 1.4, 0));
      });
      anchors.hubScrews = V(0, y0 + 11.4, z);

      // hub -> rear outlet: short internal tube up to the PTFE release fitting
      var outCurve = curveOf([V(0, y0 + 4.5, z - 27), V(0, y0 + 8, z - 34), V(0, 518, -131), V(0, L.outletY, L.rearZ + 3.4)]);
      add(g, 'hub_outletTube', tubeGeo(outCurve, 2, 40, 10), C.tube);
      anchors.hub = V(0, y0 + 19.5, z);
      return g;
    }

    /* --------------------------------------------------- internal tubes */
    function internalTubeCurve(i, s) {
      var a = INLET_ANG[i], dir = V(Math.sin(a), 0, Math.cos(a));
      var end = inletPoint(i, 32.5, L.floorY + 4.5);
      var appr = end.clone().addScaledVector(dir, 16); appr.y = L.floorY + 2.2;
      var outer = Math.abs(s) > 100;
      var pts = [V(s, 505, 82.6), V(s, 499, 71), V(s, L.floorY + 2.2, 54)];
      if (outer) pts.push(V(s * 0.95, L.floorY + 2.2, 20), V(s * 0.62, L.floorY + 2.2, -12));
      else pts.push(V(s * 0.85, L.floorY + 2.2, 18));
      pts.push(appr, end);
      return curveOf(pts);
    }
    function buildInternalTube(parent, i, s, curve) {
      var n = i + 1, g = part('internalTube' + n, parent);
      add(g, 'internalTube' + n, tubeGeo(curve, 2, 110, 10), C.tube);
      anchors['tubeAtFeeder' + n] = curve.getPoint(0);
      anchors['tubeAtHub' + n] = curve.getPoint(1);
      anchors['internalTube' + n] = curve.getPoint(0.5);
      return g;
    }
    function crossingZ(curve, x) {                         // z where a tube crosses the plane X = x
      var prev = curve.getPoint(0);
      for (var k = 1; k <= 200; k++) {
        var q = curve.getPoint(k / 200);
        if ((prev.x - x) * (q.x - x) <= 0) { var t = (x - prev.x) / ((q.x - prev.x) || 1e-6); return prev.z + t * (q.z - prev.z); }
        prev = q;
      }
      return -20;
    }

    /* ------------------------------------------------- humidity sensor */
    function buildHumiditySensor(parent) {
      var g = part('humiditySensor', parent);
      var z = L.frontRollerZ;
      add(g, 'humiditySensor', extrudeX(roundedPoly([V2(z - 6.5, L.floorY), V2(z + 6.5, L.floorY), V2(z + 6.5, 553), V2(z - 6.5, 553)], [0, 0, 1.5, 1.5]), -4, 4, 0.8, 4),   // 8 wide: bearings seat into it
        { color: 0x121315, rough: 0.5 });
      add(g, 'humiditySensor_window', rbox(3.0, 15, 0.8, 0.4), { color: 0x050506, rough: 0.2, metal: 0.3 }, V(0, 524, z - 6.7));
      add(g, 'humiditySensor_label', new THREE.PlaneGeometry(6, 6), P(C.label, { map: TEX.qr }), V(0, 503, z - 6.9), [0, PI, 0]);   // 0.4 off the face
      add(g, 'humiditySensor_vent', rbox(6, 1.2, 4, 0.4), { color: 0x2a2c2f, rough: 0.6 }, V(0, 553.4, z));
      anchors.humiditySensor = V(0, 528, z - 7.2);
      return g;
    }

    /* Heating (drying) units: one in each side air duct of the main frame. Heater 1 = left (slots 1-2,
     * "visible by fan sticker"), heater 2 = right (slots 3-4, "visible by fan blades") per the
     * replace-heating-unit page. Each: heater block + fan (heaterFanN) facing the spool bay, NTC, 4 screws.
     * Size and height approximate. */
    function buildHeaters(parent) {
      [-1, 1].forEach(function (side, i) {
        var n = i + 1, g = part('heater' + n, parent);
        var xo = side * 176, xi = side * 169.5;              // outer / inner face of the duct block
        add(g, 'heater' + n, rbox(13, 48, 112, 2.5), { color: 0x2d3034, rough: 0.6 }, V(xo, L.floorY + 25, -4));
        add(g, 'heater' + n + '_fins', rbox(2, 30, 40, 0.6), { color: 0x9aa0a6, rough: 0.4, metal: 0.4 }, V(xi - side, L.floorY + 25, -30));
        var fan = part('heaterFan' + n, g);
        var fc = V(xi - side * 0.4, L.floorY + 25, 22);
        add(fan, 'heaterFan' + n + '_ring', new THREE.TorusGeometry(17, 1.6, 6, 32), C.black, fc, [0, HALF, 0]);
        if (n === 1) {                                     // heater 1: round sticker over the hub
          add(fan, 'heaterFan1_sticker', cylX(15.5, 0.8, 28), { color: 0xd9dcdf, rough: 0.6 }, fc);
        } else {                                           // heater 2: blades visible
          add(fan, 'heaterFan2_hub', cylX(6, 2, 18), C.black, fc);
          for (var b = 0; b < 7; b++) {
            var bl = add(fan, 'heaterFan2_blade' + b, new THREE.BoxGeometry(0.8, 9, 5), { color: 0x222427, rough: 0.5 },
              V(fc.x, fc.y + Math.cos(b * 2 * PI / 7) * 10.5, fc.z + Math.sin(b * 2 * PI / 7) * 10.5));
            bl.rotation.x = -b * 2 * PI / 7; bl.rotation.y = 0.4 * side;
          }
        }
        add(g, 'heater' + n + '_ntc', rbox(3, 3, 6, 0.6), { color: 0x111111, rough: 0.6 }, V(xi, L.floorY + 8, -48));
        [[-56, 0], [48, 0], [-56, 44], [48, 44]].forEach(function (q, k) {
          screwHead(g, 'heater' + n + '_screw' + (k + 1), V(xi, L.floorY + 3 + q[1], q[0]), side < 0 ? 'x' : '-x', 1.6);
        });
        anchors['heater' + n] = V(xi, L.floorY + 25, -4);
        anchors['heaterFan' + n] = fc.clone();
      });
    }

    /* Mainboard: PCB on the underside of the main frame (seen when the frame is stood upright; the
     * disassembly page has the user "disconnect 18 cables from the AMS mainboard" in that pose). 18 sockets in
     * one row along its front edge, numbered left to right: 1-3 heater 1, 4 feeder 1, 5 RFID coil 1,
     * 6 feeder 2, 8 humidity sensor, 10-12 hub (odometer, motor, filament sensor), 13 feeder 3, 14 RFID coil 2,
     * 15 feeder 4, 16-18 heater 2. Row order and board size approximate. */
    function buildMainboard(parent) {
      var g = part('mainboard', parent);
      var yb = L.panTop - 0.9, z0 = -40, z1 = 34;
      add(g, 'mainboard', new THREE.BoxGeometry(172, 1.2, z1 - z0), C.pcb, V(0, yb, (z0 + z1) / 2));
      if (TEX.mainboard) {
        var pg = new THREE.PlaneGeometry(172, z1 - z0); pg.rotateZ(PI); pg.rotateX(HALF);
        add(g, 'mainboard_silk', pg, { color: 0xffffff, rough: 0.6, map: TEX.mainboard }, V(0, yb - 0.65, (z0 + z1) / 2));
      }
      for (var n = 1; n <= 18; n++) {
        var x = (n - 9.5) * 9;
        var colr = (n <= 3 || n >= 16) ? 0xd8d0b8 : C.plug.color;
        add(g, 'mainboard_port' + n, new THREE.BoxGeometry(6.4, 1.8, 5), { color: colr, rough: 0.5 }, V(x, yb - 1.5, z1 - 4));
        anchors['mbPort' + n] = V(x, yb - 2.4, z1 - 4);
      }
      [[-60, -30], [60, -30]].forEach(function (q, k) {
        screwHead(g, 'mainboard_screw' + (k + 1), V(q[0], yb - 0.6, q[1]), 'y', 1.6).rotation.set(PI, 0, 0);
      });
      anchors.mainboard = V(0, yb - 0.7, (z0 + z1) / 2);
      return g;
    }

    /* --------------------------------------- rear outlet + release button */
    function buildOutletAndButton() {
      var rz = L.rearZ;
      var b = part('releaseButton');
      add(b, 'releaseButton', extrudeZ(shapeOf(swapXY(stadiumPts(37, 18, 12))), -1.6, 0.3, 0.6, 12), C.silicone, V(0, L.ovalY, rz - 0.4));
      add(b, 'releaseButton_pad', latheY([[0, 0], [6.6, 0], [6.6, 0.8], [5.6, 1.4], [0, 1.4]], 28), { color: 0x0b0b0c, rough: 0.7 }, V(0, L.buttonY, rz - 1.9), [-HALF, 0, 0]);
      anchors.releaseButton = V(0, L.buttonY, rz - 3.4);

      var o = part('outlet');
      add(o, 'outlet', new THREE.TorusGeometry(4.2, 1.0, 10, 28), { color: 0x2a2c2f, rough: 0.45, metal: 0.3 }, V(0, L.outletY, rz - 2.3));
      add(o, 'outlet_hole', new THREE.CircleGeometry(3.4, 24), C.hole, V(0, L.outletY, rz - 2.4), [0, PI, 0]);   // 0.4 off the button face
      add(o, 'outlet_ptfeEnd', new THREE.RingGeometry(1.25, 2.0, 20), C.ptfe, V(0, L.outletY, rz - 2.8), [0, PI, 0]);   // 0.4 in front of the hole
      anchors.outlet = V(0, L.outletY, rz - 3.0);
      anchors.outletDir = V(0, 0, -1);
      return { button: b, outlet: o };
    }

    /* 6-pin bus cable: flat black cable from the rear 6-pin port (busPort2) back over the printer's top,
     * down the rear panel to the plug stub on top of the filament buffer (chassis rearBuffer_plug/_cable;
     * the AMS and the P2S share one frame). Default end = top of that stub; pass opts.bufferPlugTop or call
     * routeCable6pin(v) if chassis.js moves it. Route approximate. */
    var cableEnd = opts.bufferPlugTop ? opts.bufferPlugTop.clone() : V(39, 357, -217.6);
    var cablePart = null, cableMesh = null;
    function cable6pinPoints(end) {
      var p0 = anchors.busPort2.clone();
      var x = p0.x;
      return [V(x, p0.y, p0.z - 3), V(x, p0.y - 2, p0.z - 14), V(x + 2, 480.5, -168), V(x + 6, 480.5, -192),
        V(x + 9, 476.5, -205.2), V(x + 11, 462, -207), V(x + 14, 420, -207), V((x + 14 + end.x) / 2, end.y + 34, (end.z - 207) / 2),
        V(end.x, end.y + 12, end.z), end.clone()];
    }
    function buildCable6pin() {
      var g = cablePart = part('cable6pin');
      var p0 = anchors.busPort2;
      add(g, 'cable6pin_plugAms', rbox(12, 8, 7, 1.0), C.cable, V(p0.x, p0.y, p0.z - 3.4));
      cableMesh = add(g, 'cable6pin_cable', new THREE.BufferGeometry(), C.cable);
      routeCable6pin(cableEnd);
      return g;
    }
    function routeCable6pin(end) {
      if (end) cableEnd.copy(end);
      var m = cableMesh;
      var curve = curveOf(cable6pinPoints(cableEnd));
      if (m.geometry) m.geometry.dispose();
      m.geometry = tubeGeo(curve, 2.0, 90, 8);
      anchors.cable6pin = curve.getPointAt(0.5);
      anchors.cable6pinAms = anchors.busPort2.clone().add(V(0, 0, -3.4));
      anchors.cable6pinBuffer = cableEnd.clone();
      return curve;
    }

    /* Optional AMS 2 Pro power adapter: black 24 V brick lying on the printer top behind the AMS, lead
     * ending in a barrel plug in the rear DC jack, mains cord over the back edge (replace-switching-adapter
     * page names it; brick size and resting spot approximate). Hidden unless setPowerAdapter(true). */
    function buildPowerAdapter() {
      var g = part('powerAdapter');
      var bc = V(-96, 478 + 16, -172);
      add(g, 'powerAdapter', rbox(112, 31, 50, 5), C.brick, bc);
      add(g, 'powerAdapter_label', new THREE.PlaneGeometry(40, 18), { color: 0x9a9da1, rough: 0.7 }, V(bc.x, bc.y + 15.9, bc.z), [-HALF, 0, 0]);   // 0.4 above the top
      var dj = anchors.dcJack;
      cable(g, 'powerAdapter_lead', [V(bc.x + 56, bc.y - 6, bc.z + 6), V(-26, 481, -166), V(-8, 482, -156), V(0, dj.y - 2, dj.z - 13), V(0, dj.y, dj.z - 8)], 1.8);
      add(g, 'powerAdapter_plug', cylZ(4.2, 9, 18), C.brick, V(0, dj.y, dj.z - 5));
      add(g, 'powerAdapter_plugTip', cylZ(2.2, 3, 12), C.steelDark, V(0, dj.y, dj.z - 0.6));
      cable(g, 'powerAdapter_mains', [V(bc.x - 56, bc.y - 6, bc.z), V(-168, 481, -186), V(-176, 474, -206), V(-178, 440, -209), V(-176, 380, -210)], 2.6);
      anchors.powerAdapter = bc.clone();
      anchors.powerAdapterPlug = V(0, dj.y, dj.z - 5);
      g.visible = false;
      return g;
    }

    /* ----------------------------------------------------------- lid */
    function domeOutline(t) {                             // (z, y) arch: front wall -> ellipse -> rear wall
      var a = L.domeA - t, b = (L.domeTop - L.domeStraight) - t, zc = L.domeZc, pts = [];
      arcPts(pts, 0, 0, 1, 0, PI, 40);
      return pts.map(function (q) { return V2(zc + a * q.x, L.domeStraight + b * q.y); });
    }
    function buildLid() {
      var lid = part('lid', group, L.hinge);
      var body = new THREE.Group(); body.name = 'lid_body'; body.position.copy(L.hinge).multiplyScalar(-1); lid.add(body);
      var y0 = L.lidFrameY1, zf = L.domeZc + L.domeA, zr = L.domeZc - L.domeA, th = 2.6;

      // frame that seats on the base rim
      var fo = rrPts(179.5, 132, 16, 0, -4, 8), fi = rrPts(174.5, 127, 11, 0, -4, 8);
      add(body, 'lid_frame', extrudeY(withHoles(shapeOf(fo), [fi]), L.lidFrameY0, L.lidFrameY1, 0.8), C.lidFrame);

      // clear dome: thin arch extruded along X + flat end caps. Dome and caps stand 0.5 down inside the frame, and the
      // arch stops 0.35 short of each cap, so no dome face lies in the plane of a frame or cap face (z-fighting)
      var outer = domeOutline(0), inner = domeOutline(th), ys = y0 - 0.5, dx = L.domeHalfX - 0.35;
      var arch = [V2(zf, ys)].concat(outer).concat([V2(zr, ys), V2(zr + th, ys)]).concat(inner.slice().reverse()).concat([V2(zf - th, ys)]);
      add(body, 'lid_dome', extrudeX(shapeOf(arch), -dx, dx, 0, 48), C.dome);
      var cap = [V2(zf, ys)].concat(outer).concat([V2(zr, ys)]);
      add(body, 'lid_endCapL', extrudeX(shapeOf(cap), -L.domeHalfX - 2.6, -L.domeHalfX, 0, 48), C.domeEdge);
      add(body, 'lid_endCapR', extrudeX(shapeOf(cap), L.domeHalfX, L.domeHalfX + 2.6, 0, 48), C.domeEdge);

      // front grip knob (plain silver, dark centre inset) and rear hinge brackets
      add(body, 'lid_frontKnob', cylY(7, 4, 32), { color: 0xc9ced3, rough: 0.3, metal: 0.4 }, V(0, y0 + 2, 133));
      add(body, 'lid_frontKnobInset', cylY(3, 0.6, 20), { color: 0x2b2e32, rough: 0.5 }, V(0, y0 + 4.1, 133));
      [-130, -42, 42, 130].forEach(function (x, i) {
        // bracket 0.4 behind the dome's rear face; each knuckle on the rod under its own bracket, 0.4 narrower
        add(body, 'lid_hingeBracket' + (i + 1), rbox(16, 6.5, 8, 1.2), C.black, V(x, L.hinge.y + 1.5, L.hinge.z + 4.1));
        add(body, 'lid_hingeKnuckle' + (i + 1), cylX(3.3, 15.2, 16), C.black, V(x, L.hinge.y, L.hinge.z));
      });
      anchors.lidFront = V(0, y0 + 4.2, 133);
      anchors.lidHinge = L.hinge.clone();
      anchors.lidTop = V(0, L.domeTop, L.domeZc);
      anchors.lid = V(0, (L.domeTop + y0) / 2, L.domeZc);
      return lid;
    }

    function buildLidTabs() {
      var g = part('lidTabs');
      [-152, 152].forEach(function (x, i) {        // grey knurled pads on the front rim corners
        add(g, 'lidTabs_' + (i ? 'right' : 'left'), extrudeY(shapeOf(stadiumPts(24, 7.5, 8)), L.rimY, L.rimY + 2.2, 0.6, 8),
          P(C.tabGrey, { map: TEX.grip }), V(x, 0, 135));
        anchors[i ? 'lidTabR' : 'lidTabL'] = V(x, L.rimY + 2.2, 135);
      });
      anchors.lidTabs = anchors.lidTabR.clone();
      anchors.lidTabsBoth = [anchors.lidTabL.clone(), anchors.lidTabR.clone()];
      return g;
    }

    function buildDesiccant() {
      var g = part('desiccant');
      [-46, 46].forEach(function (x, i) {
        add(g, 'desiccant_' + (i ? 'right' : 'left'), rbox(66, 62, 11, 4), P({ color: 0xf0ece2, rough: 0.8 }, { map: TEX.desiccant }), V(x, L.floorY + 33, -128));
      });
      anchors.desiccant = V(0, L.floorY + 33, -122);
      return g;
    }

    /* ------------------------------------------------------------ build */
    var base = buildBase();
    buildPortPanel(base);
    buildPowerBoard(base);
    buildValves(base);
    buildFrontBand();
    var mf = part('mainFrame');
    buildMainFrameFloor(mf);
    buildRollers(mf);
    var tubeCurves = L.slotX.map(function (s, i) { return internalTubeCurve(i, s); });
    buildDividers(mf, [crossingZ(tubeCurves[0], -83.5), crossingZ(tubeCurves[3], 83.5)]);
    buildRfidCoils(mf);
    buildHub(mf);
    buildHumiditySensor(mf);
    buildHeaters(mf);
    buildMainboard(mf);
    buildOutletAndButton();
    L.slotX.forEach(function (s, i) {
      buildFeeder(mf, i, s);
      buildFunnelAndTab(mf, i, s);
      buildLED(mf, i, s);
      buildSpool(i, s);
      buildStrand(i, s);
      buildInternalTube(mf, i, s, tubeCurves[i]);
      anchors['feeder' + (i + 1)] = V(s, 536, L.feederZ1);
    });
    buildLid();
    buildLidTabs();
    buildDesiccant();
    buildCable6pin();
    buildPowerAdapter();
    anchors.mainFrame = V(0, L.floorY + 30, 0);
    anchors.rollers = V(0, L.rollerY, L.frontRollerZ);
    anchors.dividers = V(0, 560, -10);
    anchors.frontBand = V(0, (L.bandY0 + L.bandY1) / 2, L.hd);
    L.slotX.forEach(function (s, i) {
      anchors['spool' + (i + 1)] = anchors['slot' + (i + 1)].clone();
      anchors['strand' + (i + 1)] = anchors['strandTop' + (i + 1)].clone().lerp(anchors['strandTip' + (i + 1)], 0.5);
    });
    anchors.base = V(0, 520, 0);
    group.updateMatrixWorld(true);

    /* ------------------------------------------------------------- api */
    var info = {
      lidOpenRotationX: -1.85,          // parts.lid.rotation.x for "fully open" (opens backward)
      tabPushedRotationX: -0.28,        // parts.tabN.rotation.x for "pushed toward the spool"
      strandLiftY: 16,                  // parts.strandN.position.y that pulls the end clear of the funnel
      problemSlot: 3,
      slotColors: COL.filament.slice(),
      internalTubeLengths: tubeCurves.map(function (c) { return Math.round(c.getLength()); }),
      spoolCenter: V(0, L.spoolY, L.spoolZ),
      // main frame stood upright on its front end inside the bottom cover, underside (mainboard) facing the rear
      mainFrameLifted: { rotationX: HALF, position: V(0, 623, -496) }
    };
    var frameState = 'in';
    function setMainFrame(pose) {
      var up = pose === 'lifted' || pose === true;
      if (up) { mf.rotation.set(info.mainFrameLifted.rotationX, 0, 0); mf.position.copy(info.mainFrameLifted.position); }
      else { mf.rotation.set(0, 0, 0); mf.position.set(0, 0, 0); }
      // the procedure removes the spools first; they would sit inside the raised frame
      for (var n = 1; n <= 4; n++) { parts['spool' + n].visible = !up; parts['strand' + n].visible = !up; }
      frameState = up ? 'lifted' : 'in';
      return frameState;
    }
    function setPowerAdapter(on) { parts.powerAdapter.visible = !!on; return !!on; }

    var api = {
      openLid: function (t) { parts.lid.rotation.x = info.lidOpenRotationX * (t === undefined ? 1 : t); },
      pushTab: function (n, t) { parts['tab' + n].rotation.x = info.tabPushedRotationX * (t === undefined ? 1 : t); },
      liftStrand: function (n, mm) { parts['strand' + n].position.y = mm === undefined ? info.strandLiftY : mm; },
      setLed: function (n, hex, intensity) {
        parts['led' + n].traverse(function (o) {
          if (!o.isMesh) return;
          var m = o.material;
          m.emissive.set(hex); m.color.set(hex); m.emissiveIntensity = intensity === undefined ? 1 : intensity;
          m.userData.baseEmissive = m.emissive.getHex(); m.userData.baseEmissiveIntensity = m.emissiveIntensity;
        });
      },
      setMainFrame: setMainFrame,
      setPowerAdapter: setPowerAdapter,
      routeCable6pin: routeCable6pin
    };

    // CONTRACT section 5: this module owns amsLid only. Idempotent, instant, ignores every other key.
    var STATE_VALUES = { amsLid: ['closed', 'open'] };
    function applyState(state) {
      if (!state || typeof state !== 'object') return;
      if (state.amsLid === 'open') parts.lid.rotation.x = info.lidOpenRotationX;
      else if (state.amsLid === 'closed') parts.lid.rotation.x = 0;
    }

    return {
      group: group, parts: parts, anchors: anchors, info: info, api: api,
      applyState: applyState, stateKeys: ['amsLid'], stateValues: STATE_VALUES,
      openLid: api.openLid, pushTab: api.pushTab, liftStrand: api.liftStrand, setLed: api.setLed,
      setMainFrame: setMainFrame, setPowerAdapter: setPowerAdapter, routeCable6pin: routeCable6pin,
      mainFrameState: function () { return frameState; }
    };
  };
})(typeof window !== 'undefined' ? window : globalThis);
