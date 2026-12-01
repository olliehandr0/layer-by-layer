/*
 * Shared part (parts/): simplified AMS HT module (three.js r128, global THREE, plain script). Any printer folder can
 * list it in printer.json model.scripts; it registers buildAMSHT in window.PrinterModel and the printer's assemble.js places it.
 * Unofficial community model; approximate shapes, no manufacturer logos or label replicas.
 *
 * Units mm. Axes: +X right (facing the front), +Y up, +Z toward the viewer. Floor y = 0.
 * The AMS HT is a one-spool drying/feeding unit, 114 W x 280 D x 245 H (store spec sheet). Here it sits on
 * the printer top in the AMS 2 Pro's place, centred: x [-57,57], y [478,723], z [-140,140]. Its rear outlet
 * is at the same height as the AMS 2 Pro outlet, so the AMS-to-buffer tube can route the same way.
 *
 *   var ht = window.PrinterModel.buildAMSHT(THREE [, opts]);  scene.add(ht.group);
 *   ht.applyState({ amsLid: 'open' })     front-opening top lid (lifted at the front handle, hinged at the rear)
 *   ht.stateKeys                          ['amsLid']
 *   ht.setMainFrame('lifted' | 'in')      middle frame lifted out of the bottom cover (spool hidden)
 *   ht.routeCable6pin(endVector3)         re-route the 6-pin cable to another buffer plug position
 *   opts (all optional): { bufferPlugTop: Vector3 }
 * Part specs use the module name 'amsht' (e.g. 'amsht.heatingUnit'). Anchors are rest-pose, module frame.
 *
 * Layout from the official pages (text only, no images used):
 *   wiki.bambulab.com/en/ams-ht/manual/intro-and-connection-guide   front display (humidity, temperature, time),
 *       lid-open sensor = magnet in the lid handle + Hall sensor on the middle frame, front filament inlet with
 *       indicator light and a filament release button behind it, internal hub at the head (feeder + assist motor
 *       + retraction assembly), rear outlet with a square release button below it and an outlet Hall sensor,
 *       drying module (heater, fan, NTC) below the main frame with the humidity sensor inside it,
 *       intake vent in the bottom, exhaust vent in the rear, desiccant below the rear driven shaft, RFID coil,
 *       mains power cable.
 *   wiki.bambulab.com/en/ams-ht/maintenance/disassembly-and-assembly   main frame (2 x BT3x8 bottom screws),
 *       mainboard (3 screws, slides out of a slot, 14 connectors), heating unit (4 screws + 2 side latches,
 *       fan side to the ventilation holes), power board (4 screws, valve cables #1 inlet / #2 outlet),
 *       air inlet units (outlet on the rear with the short cable, inlet on the bottom with the long cable),
 *       power socket, top lid, screen; active shaft with a black gear meshing a yellow gear in the frame.
 * Positions inside the unit are approximate.
 */
(function (G) {
  'use strict';
  G.PrinterModel = G.PrinterModel || {};

  G.PrinterModel.buildAMSHT = function (THREE, opts) {
    THREE = THREE || G.THREE;
    opts = opts || {};
    var HAS_DOM = typeof document !== 'undefined' && typeof document.createElement === 'function';
    var PI = Math.PI, HALF = Math.PI / 2;
    function V(x, y, z) { return new THREE.Vector3(x, y, z); }
    function V2(x, y) { return new THREE.Vector2(x, y); }

    /* ------------------------------------------------------------------ layout */
    var L = {
      hw: 57, hd: 140, cornerR: 14, wall: 3,
      feetY: 478, shellY: 481, panFloor: 483, ringTop: 490, wallTop: 590, bodyTop: 600,
      trayY0: 511, trayY1: 514,                    // middle-frame tray (heating unit hangs under it)
      plateX: 50.5,                                // middle-frame side plates (inner face +-49)
      shaftY: 548, activeZ: 68, drivenZ: -96, sleeveR: 8, shaftHalf: 46,
      spoolR: 100, filR: 78, boreR: 27, spoolW: 66,
      feederZ0: 90, feederZ1: 134, feederHW: 24, feederTop: 584,
      mouth: V(0, 589, 110),                       // filament inlet mouth
      hinge: V(0, 602, -140.5), lidY0: 600, lidY1: 605, lidTop: 723, domeA: 136,
      rearZ: -140, frontZ: 140,
      outletY: 534, buttonY: 516,                  // same outlet height as the AMS 2 Pro (532)
      busPortX: 26, socketX: -26, portY: 498
    };
    (function () {                                 // spool resting on the active + driven shafts
      var dz = (L.activeZ - L.drivenZ) / 2, rr = L.spoolR + L.sleeveR;
      L.spoolZ = (L.activeZ + L.drivenZ) / 2;
      L.spoolY = L.shaftY + Math.sqrt(rr * rr - dz * dz);
    })();

    /* ------------------------------------------------------------ materials */
    var C = {
      shell:     { color: 0x2b2e32, rough: 0.55, metal: 0.05 },
      smoked:    { color: 0x343a41, rough: 0.08, metal: 0.05, opacity: 0.6 },
      dome:      { color: 0x3a4046, rough: 0.05, metal: 0.1, opacity: 0.42, side: THREE.DoubleSide },
      domeEdge:  { color: 0x3a4046, rough: 0.05, metal: 0.1, opacity: 0.6, side: THREE.DoubleSide },
      lidFrame:  { color: 0x2c3136, rough: 0.3, opacity: 0.88 },
      frame:     { color: 0x3b3f44, rough: 0.78 },
      frameDark: { color: 0x1e2023, rough: 0.6 },
      steel:     { color: 0xd3d8dd, rough: 0.28, metal: 0.35 },
      steelDark: { color: 0x8c9196, rough: 0.35, metal: 0.35 },
      rubber:    { color: 0x16171a, rough: 0.92 },
      black:     { color: 0x18191b, rough: 0.55 },
      feederGrey:{ color: 0xc8ccd1, rough: 0.5 },
      white:     { color: 0xf3f4f5, rough: 0.35 },
      yellow:    { color: 0xe8b52a, rough: 0.5 },
      led:       { color: 0xf4f4f4, rough: 0.3, emissive: 0xffffff, ei: 0.7 },
      tube:      { color: 0x9ec9e8, rough: 0.35 },
      ptfe:      { color: 0xf1f3f4, rough: 0.4 },
      hole:      { color: 0x050505, rough: 0.9 },
      silicone:  { color: 0x111214, rough: 0.65 },
      grille:    { color: 0x2f3337, rough: 0.8 },
      pcb:       { color: 0x1d4a34, rough: 0.6 },
      plug:      { color: 0xe9e4d6, rough: 0.5 },
      sleeve:    { color: 0x111111, rough: 0.8 },
      cable:     { color: 0x141516, rough: 0.6 },
      copper:    { color: 0xb87333, rough: 0.4, metal: 0.4 },
      screen:    { color: 0x0c0e10, rough: 0.25, metal: 0.1 },
      magnet:    { color: 0x6d7378, rough: 0.35, metal: 0.6 }
    };
    function mat(p) {
      var m = new THREE.MeshStandardMaterial({ color: p.color !== undefined ? p.color : 0x888888,
        roughness: p.rough !== undefined ? p.rough : 0.6, metalness: p.metal !== undefined ? p.metal : 0 });
      if (p.opacity !== undefined && p.opacity < 1) { m.transparent = true; m.opacity = p.opacity; m.depthWrite = false; }
      if (p.side !== undefined) m.side = p.side;
      if (p.emissive !== undefined) { m.emissive = new THREE.Color(p.emissive); m.emissiveIntensity = p.ei !== undefined ? p.ei : 1; }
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
    TEX.filament = canvasTex(8, 32, function (ctx, w, h) {
      for (var y = 0; y < h; y += 2) { ctx.fillStyle = '#fff'; ctx.fillRect(0, y, w, 1); ctx.fillStyle = '#c4c4c4'; ctx.fillRect(0, y + 1, w, 1); }
    }, [1, 13]);
    TEX.grille = canvasTex(64, 64, function (ctx, w, h) {
      ctx.fillStyle = '#c8c8c8'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#101010';
      for (var y = 4; y < h; y += 8) for (var x = 4 + ((y / 8) % 2) * 4; x < w; x += 8) { ctx.beginPath(); ctx.arc(x, y, 2.2, 0, 2 * PI); ctx.fill(); }
    }, [2, 2]);
    TEX.desiccant = canvasTex(64, 64, function (ctx, w, h) {
      var r = rnd(11); ctx.fillStyle = '#f2efe6'; ctx.fillRect(0, 0, w, h);
      for (var i = 0; i < 160; i++) { ctx.fillStyle = r() < 0.6 ? '#e2a24a' : '#d9c9a8'; ctx.beginPath(); ctx.arc(r() * w, r() * h, 0.8 + r() * 1.6, 0, 2 * PI); ctx.fill(); }
    });
    // front display, our own drawing: humidity, temperature, remaining drying time (left to right)
    TEX.display = canvasTex(256, 96, function (ctx, w, h) {
      ctx.fillStyle = '#0c0e10'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#e8eef2'; ctx.font = 'bold 30px Arial, Helvetica, sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
      ctx.fillText('12%', 44, 46); ctx.fillText('65°C', 128, 46); ctx.fillText('5:30', 212, 46);
      ctx.fillStyle = '#7f8a92'; ctx.font = '14px Arial, Helvetica, sans-serif';
      ctx.fillText('RH', 44, 78); ctx.fillText('TEMP', 128, 78); ctx.fillText('LEFT', 212, 78);
    });
    TEX.mainboard = canvasTex(256, 96, function (ctx, w, h) {
      ctx.fillStyle = '#1d4a34'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(190,220,200,0.35)'; ctx.lineWidth = 2;
      for (var k = 0; k < 8; k++) { ctx.beginPath(); ctx.moveTo(20 + k * 28, 30); ctx.lineTo(30 + k * 26, 90); ctx.stroke(); }
      ctx.fillStyle = '#111'; ctx.fillRect(100, 40, 44, 34);
    });

    /* ------------------------------------------------------ geometry helpers */
    function arcPts(pts, cx, cy, r, a0, a1, n) {
      for (var i = 0; i <= n; i++) { var a = a0 + (a1 - a0) * i / n; pts.push(V2(cx + r * Math.cos(a), cy + r * Math.sin(a))); }
      return pts;
    }
    function rrPts(hw, hd, r, ox, oy, n) {
      n = n || 6; ox = ox || 0; oy = oy || 0;
      var cx = hw - r, cy = hd - r, p = [];
      arcPts(p, ox + cx, oy + cy, r, HALF, 0, n);
      arcPts(p, ox + cx, oy - cy, r, 0, -HALF, n);
      arcPts(p, ox - cx, oy - cy, r, -HALF, -PI, n);
      arcPts(p, ox - cx, oy + cy, r, -PI, -1.5 * PI, n);
      return p;
    }
    function shapeOf(pts) { return new THREE.Shape(pts); }
    function pathOf(pts) { return new THREE.Path(pts); }
    function withHoles(shape, holes) { holes.forEach(function (h) { shape.holes.push(pathOf(h)); }); return shape; }
    function circlePts(cx, cy, r, n) { return arcPts([], cx, cy, r, 0, 2 * PI * (1 - 1 / n), n - 1); }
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
    function extrude(shape, depth, bevel, cs) {
      var b = bevel || 0;
      return new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.01, depth - 2 * b), bevelEnabled: b > 0, bevelThickness: b,
        bevelSize: b, bevelOffset: -b, bevelSegments: b > 0 ? 2 : 0, curveSegments: cs || 10, steps: 1 });
    }
    function extrudeY(shape, y0, y1, bevel, cs) { var b = bevel || 0, g = extrude(shape, y1 - y0, b, cs); g.rotateX(HALF); g.translate(0, y1 - b, 0); return g; }
    function extrudeX(shape, x0, x1, bevel, cs) { var b = bevel || 0, g = extrude(shape, x1 - x0, b, cs); g.rotateY(-HALF); g.translate(x1 - b, 0, 0); return g; }
    function rbox(w, h, d, r) {
      var m = Math.min(w, h, d) / 2 - 0.01;
      if (THREE.RoundedBoxGeometry && r > 0 && m > 0.05) return new THREE.RoundedBoxGeometry(w, h, d, 2, Math.min(r, m));
      return new THREE.BoxGeometry(w, h, d);
    }
    function box(w, h, d) { return new THREE.BoxGeometry(w, h, d); }
    function cylX(r, len, seg) { var g = new THREE.CylinderGeometry(r, r, len, seg || 20); g.rotateZ(-HALF); return g; }
    function cylY(r, len, seg, rTop) { return new THREE.CylinderGeometry(rTop !== undefined ? rTop : r, r, len, seg || 20); }
    function cylZ(r, len, seg) { var g = new THREE.CylinderGeometry(r, r, len, seg || 20); g.rotateX(HALF); return g; }
    function latheX(profile, seg) { var g = new THREE.LatheGeometry(profile.map(function (q) { return V2(q[0], q[1]); }), seg || 48); g.rotateZ(-HALF); return g; }
    function latheY(profile, seg) { return new THREE.LatheGeometry(profile.map(function (q) { return V2(q[0], q[1]); }), seg || 32); }
    function curveOf(pts) { return new THREE.CatmullRomCurve3(pts, false, 'centripetal'); }
    function tubeGeo(curve, r, segs, radial) { return new THREE.TubeGeometry(curve, segs || 64, r, radial || 8, false); }

    /* ---------------------------------------------------------- scene graph */
    var group = new THREE.Group(); group.name = 'amsht';
    var parts = {}, anchors = {};
    function part(key, parent, pos) {
      var g = new THREE.Group(); g.name = key;
      if (pos) g.position.copy(pos);
      (parent || group).add(g); parts[key] = g; return g;
    }
    function add(parent, name, geo, p, pos, rot) {
      var m = new THREE.Mesh(geo, mat(p)); m.name = name;
      if (pos) m.position.copy(pos);
      if (rot) m.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
      parent.add(m); return m;
    }
    function cable(parent, name, pts, r, p) {
      return add(parent, name, tubeGeo(curveOf(pts), r || 0.8, Math.max(12, pts.length * 8), 6), p || C.cable);
    }
    function screw(parent, name, pos, normal, r) {      // small socket screw head facing `normal`
      var m = add(parent, name, cylY(r || 1.6, 1.2, 12), C.black, pos);
      m.quaternion.setFromUnitVectors(V(0, 1, 0), normal.clone().normalize());
      return m;
    }

    /* ======================================================= bottom cover */
    // amsht.bottomCover: pan, walls (smoked), rim, feet, rubber gasket. Children: display, powerBoard,
    // powerSocket, busPort, intakeValve, exhaustValve, intakeVent, exhaustVent.
    var bc = part('bottomCover');
    (function () {
      var hw = L.hw, hd = L.hd, r = L.cornerR, t = L.wall, n = 6;
      var outer = rrPts(hw, hd, r, 0, 0, n), inner = rrPts(hw - t, hd - t, r - t, 0, 0, n);
      add(bc, 'bottomCover_pan', extrudeY(shapeOf(outer), L.shellY, L.panFloor, 0.8, 8), C.shell);
      add(bc, 'bottomCover_ring', extrudeY(withHoles(shapeOf(outer), [inner]), L.panFloor - 0.5, L.ringTop), C.shell);
      add(bc, 'bottomCover_walls', extrudeY(withHoles(shapeOf(outer), [inner]), L.ringTop, L.wallTop), C.smoked);
      add(bc, 'bottomCover_rim', extrudeY(withHoles(shapeOf(outer), [inner]), L.wallTop, L.bodyTop, 0.8), C.shell);
      add(bc, 'bottomCover_gasket', extrudeY(withHoles(shapeOf(rrPts(hw - 0.8, hd - 0.8, r - 0.8, 0, 0, n)), [rrPts(hw - 3.5, hd - 3.5, r - 3.5, 0, 0, n)]), L.bodyTop, L.bodyTop + 1), C.rubber);
      [[-40, -118], [40, -118], [-40, 118], [40, 118]].forEach(function (q, i) {
        add(bc, 'bottomCover_foot' + (i + 1), cylY(7, 3, 16), C.rubber, V(q[0], L.feetY + 1.5, q[1]));
      });
      anchors.bottomCover = V(0, 530, 0);
      anchors.gasket = V(0, L.bodyTop + 1, L.hd - 2);
    })();

    // front display (humidity / temperature / remaining time) in a dark front panel
    (function () {
      var g = part('display', bc), z = L.frontZ;
      add(g, 'display_panel', rbox(76, 40, 2.4, 3), { color: 0x1b1d20, rough: 0.35 }, V(0, 520, z));
      add(g, 'display', new THREE.PlaneGeometry(54, 20), TEX.display ? { color: 0xffffff, rough: 0.3, map: TEX.display } : C.screen, V(0, 521, z + 1.6));   // 0.4 off the panel face
      anchors.display = V(0, 521, z + 1.3);
    })();

    // rear: outlet + square PTFE release button below it, 6-pin port, power socket, exhaust vent
    var outlet = part('outlet');
    (function () {
      var rz = L.rearZ;
      add(outlet, 'outlet', new THREE.TorusGeometry(4.2, 1.0, 10, 24), { color: 0x2a2c2f, rough: 0.45, metal: 0.3 }, V(0, L.outletY, rz - 1.3));
      add(outlet, 'outlet_hole', new THREE.CircleGeometry(3.4, 20), C.hole, V(0, L.outletY, rz - 1.1), [0, PI, 0]);
      add(outlet, 'outlet_ptfeEnd', new THREE.RingGeometry(1.25, 2.0, 16), C.ptfe, V(0, L.outletY, rz - 1.5), [0, PI, 0]);   // 0.4 in front of the hole
      anchors.outlet = V(0, L.outletY, rz - 3);
      anchors.outletDir = V(0, 0, -1);
    })();
    var rb = part('releaseButton');                 // square PTFE tube release button below the outlet
    add(rb, 'releaseButton_surround', rbox(16, 16, 1.4, 2), C.silicone, V(0, L.buttonY, L.rearZ - 0.5));
    add(rb, 'releaseButton', rbox(10, 10, 2.2, 1.5), { color: 0x0b0b0c, rough: 0.7 }, V(0, L.buttonY, L.rearZ - 1.4));
    anchors.releaseButton = V(0, L.buttonY, L.rearZ - 2.6);

    var bp = part('busPort', bc);                    // 6-pin bus socket (fed by the power board)
    add(bp, 'busPort', box(11, 7, 1.0), C.hole, V(L.busPortX, L.portY, L.rearZ - 0.6));
    add(bp, 'busPort_pins', box(8, 2.2, 0.4), { color: 0xeeeeee, rough: 0.6 }, V(L.busPortX, L.portY + 0.6, L.rearZ - 1.2));
    anchors.busPort = V(L.busPortX, L.portY, L.rearZ - 1.4);

    var ps = part('powerSocket', bc);               // mains power socket (cord: amsht.powerCord)
    add(ps, 'powerSocket', rbox(22, 16, 3, 1.5), C.black, V(L.socketX, L.portY + 2, L.rearZ - 1));
    add(ps, 'powerSocket_recess', box(14, 8, 0.6), C.hole, V(L.socketX, L.portY + 2, L.rearZ - 2.6));
    anchors.powerSocket = V(L.socketX, L.portY + 2, L.rearZ - 2.8);

    var ev = part('exhaustVent', bc);               // rear exhaust vent opening, silicone frame
    add(ev, 'exhaustVent_seal', new THREE.TorusGeometry(9, 2, 8, 24), C.silicone, V(-24, 566, L.rearZ - 0.6));
    add(ev, 'exhaustVent', new THREE.CircleGeometry(8, 20), P(C.grille, { map: TEX.grille }), V(-24, 566, L.rearZ - 0.3), [0, PI, 0]);
    anchors.exhaustVent = V(-24, 566, L.rearZ - 1);
    var iv0 = part('intakeVent', bc);               // bottom intake vent opening (faces down)
    add(iv0, 'intakeVent', new THREE.CircleGeometry(12, 20), P(C.grille, { map: TEX.grille }), V(0, L.shellY - 0.35, 62), [HALF, 0, 0]);   // 0.35 below the pan
    anchors.intakeVent = V(0, L.shellY - 0.1, 62);

    // power board: inside the rear wall, 14-pin (signal) + 2-pin (power) cables up to the frame, valve ports #1/#2
    var pb = part('powerBoard', bc);
    (function () {
      var z = L.rearZ + L.wall + 1;
      var x0 = L.busPortX;                         // board sits right behind the 6-pin socket
      add(pb, 'powerBoard', box(36, 22, 1.6), C.pcb, V(x0 - 2, 497, z));
      // plugs 0.4 forward of the board so their backs are clear of the tray's rear face
      add(pb, 'powerBoard_plug14', box(12, 4, 4), C.plug, V(x0 - 8, 510, z + 2.0));
      add(pb, 'powerBoard_plug2', box(5, 4, 4), C.plug, V(x0 + 6, 510, z + 2.0));
      [1, 2].forEach(function (n) {
        add(pb, 'powerBoard_valvePort' + n, box(4, 3, 3), C.plug, V(x0 + 13, 492 + n * 6, z + 1.6));
        anchors['powerBoardValvePort' + n] = V(x0 + 13, 492 + n * 6, z + 3);
      });
      cable(pb, 'powerBoard_cable14', [V(x0 - 8, 512, z + 1.6), V(x0 - 8, 515, z + 6), V(x0 + 8, 512, z + 30), V(42, 509, -62)], 1.6);
      cable(pb, 'powerBoard_cable2', [V(x0 + 6, 512, z + 1.6), V(x0 + 6, 516, z + 6), V(x0 + 12, 511, z + 30), V(43, 508.5, -58)], 1.0);
      anchors.powerBoard = V(x0 - 2, 497, z + 1);
      anchors.powerBoardPlug14 = V(x0 - 8, 510, z + 3.6);
      anchors.powerBoardPlug2 = V(x0 + 6, 510, z + 3.6);
    })();

    // air inlet units: valve 1 = intake in the floor (long cable), valve 2 = exhaust in the rear wall (short cable)
    var ivv = part('intakeValve', bc);
    add(ivv, 'intakeValve', cylY(11, 3, 20), C.black, V(0, L.panFloor + 1.5, 62));
    add(ivv, 'intakeValve_flap', cylY(8, 0.6, 18), C.frameDark, V(0, L.panFloor + 3.3, 62));
    add(ivv, 'intakeValve_solenoid', box(8, 6, 7), C.frameDark, V(14, L.panFloor + 3.4, 62));   // bottom 0.4 above the valve's
    cable(ivv, 'intakeValve_cable', [V(18, L.panFloor + 3, 62), V(46, L.panFloor + 2, 40), V(48, L.panFloor + 2, -90), V(L.busPortX + 14, 498, L.rearZ + 6), V(L.busPortX + 13, 498, L.rearZ + L.wall + 2.6)]);
    anchors.intakeValve = V(0, L.panFloor + 3.6, 62);
    var exv = part('exhaustValve', bc);
    // backs 0.4 / 0.8 in from the wall's inside face (were in its plane, and in each other's)
    add(exv, 'exhaustValve', cylZ(10, 5, 20), C.black, V(-24, 566, L.rearZ + L.wall + 2.9));
    add(exv, 'exhaustValve_solenoid', box(7, 7, 6), C.frameDark, V(-24, 553, L.rearZ + L.wall + 3.8));
    cable(exv, 'exhaustValve_cable', [V(-24, 549, L.rearZ + L.wall + 3), V(0, 520, L.rearZ + L.wall + 6), V(L.busPortX + 13, 504, L.rearZ + L.wall + 2.6)]);
    anchors.exhaustValve = V(-24, 566, L.rearZ + L.wall + 5);

    /* ============================================================ main frame */
    // amsht.mainFrame: middle frame (tray + side plates) with everything that lifts out with it.
    var mf = part('mainFrame');
    (function () {
      var t = L.wall;
      add(mf, 'mainFrame_tray', extrudeY(shapeOf(rrPts(L.hw - t - 0.5, L.hd - t - 0.5, L.cornerR - t, 0, 0, 6)), L.trayY0, L.trayY1), C.frame);
      add(mf, 'mainFrame_vent', new THREE.CircleGeometry(17, 24), P(C.grille, { map: TEX.grille }), V(0, L.trayY1 + 0.4, -10), [-HALF, 0, 0]);   // 0.4 proud of the tray
      [-1, 1].forEach(function (s) {
        var prof = shapeOf(rrPts(96, 21, 8, -14, 535, 4));      // (z, y) rounded plate holding the shaft bearings
        add(mf, 'mainFrame_plate' + (s < 0 ? 'L' : 'R'), extrudeX(prof, s * L.plateX - 1.5, s * L.plateX + 1.5, 0.5, 4), C.frame);
      });
      // the two BT3x8 bottom screws that hold the frame (tray, centre line)
      [[0, -60], [0, 40]].forEach(function (q, i) { screw(mf, 'mainFrame_screw' + (i + 1), V(q[0], L.trayY1 + 0.6, q[1]), V(0, 1, 0), 2.2); });
      anchors.mainFrame = V(0, 540, 0);
      anchors.mainFrameScrews = [V(0, L.trayY1 + 1.2, -60), V(0, L.trayY1 + 1.2, 40)];
    })();

    // support shafts: active (front, black gear) and driven (rear), rubber sleeves, bearings at both ends
    var shafts = part('supportShafts', mf);
    (function () {
      var sleeve = [[2.6, -6.75], [7.0, -6.75], [8.0, -5.75], [8.0, 5.75], [7.0, 6.75], [2.6, 6.75], [2.6, -6.75]];
      var bearing = [[2.6, -1.6], [5.4, -1.6], [5.8, -1.2], [5.8, 1.2], [5.4, 1.6], [2.6, 1.6], [2.6, -1.6]];
      [['activeShaft', L.activeZ], ['drivenShaft', L.drivenZ]].forEach(function (q) {
        var g = part(q[0], shafts), z = q[1];
        add(g, q[0] + '_shaft', cylX(2.6, 2 * L.shaftHalf, 8), C.steel, V(0, L.shaftY, z));
        add(g, q[0] + '_sleeveL', latheX(sleeve, 24), C.rubber, V(-27.75, L.shaftY, z));
        add(g, q[0] + '_sleeveR', latheX(sleeve, 24), C.rubber, V(27.75, L.shaftY, z));
        add(g, q[0] + '_bearingL', latheX(bearing, 16), C.steel, V(-39, L.shaftY, z));
        add(g, q[0] + '_bearingR', latheX(bearing, 16), C.steel, V(39, L.shaftY, z));
        anchors[q[0]] = V(0, L.shaftY + L.sleeveR, z);
      });
      add(parts.activeShaft, 'activeShaft_gear', extrudeX(gearShape(L.activeZ, L.shaftY, 7.6, 18, 1.1, 2.6), 41.5, 44.5, 0, 4), C.black);
      anchors.activeShaftGear = V(43, L.shaftY, L.activeZ);
      anchors.supportShafts = V(0, L.shaftY + L.sleeveR, (L.activeZ + L.drivenZ) / 2);
    })();

    // filament retraction assembly: motor + swing arm with the yellow gear that meets the black shaft gear
    var ret = part('retractionAssembly', mf);
    (function () {
      var mc = V(37, 524, 77), gc = V(43, 535.5, 73);
      add(ret, 'retractionAssembly_motor', cylX(8, 14, 18), { color: 0x2a2c30, rough: 0.45, metal: 0.3 }, mc);
      add(ret, 'retractionAssembly_arm', rbox(3, 18, 9, 1), C.frameDark, V(46, (mc.y + gc.y) / 2, (mc.z + gc.z) / 2));
      add(ret, 'retractionAssembly_gear', extrudeX(gearShape(gc.z, gc.y, 5.6, 14, 1.0, 1.2), 41.5, 44.5, 0, 4), C.yellow);
      anchors.retractionAssembly = mc.clone();
      anchors.retractionGear = gc.clone();
    })();

    // feeder unit at the head: housing, filament inlet (ceramic sleeve), indicator LED, filament release
    // button behind the inlet, 3520 internal assist motor, odometer wheel, feeder Hall sensor
    var fd = part('feeder', mf);
    (function () {
      var z0 = L.feederZ0, z1 = L.feederZ1, hw = L.feederHW;
      var hs = new THREE.Shape();
      hs.moveTo(z0, L.trayY1); hs.lineTo(z1, L.trayY1); hs.lineTo(z1, 566); hs.quadraticCurveTo(z1, L.feederTop, z1 - 18, L.feederTop); hs.lineTo(z0, L.feederTop); hs.lineTo(z0, L.trayY1);
      add(fd, 'feeder_housing', extrudeX(hs, -hw, hw, 2, 10), P(C.smoked, { opacity: 0.75 }));
      add(fd, 'feeder_base', rbox(2 * hw - 4, 9.6, z1 - z0 - 4, 2), C.feederGrey, V(0, L.trayY1 + 5.2, (z0 + z1) / 2));   // bottom 0.4 above the housing's
      var hm = part('hubMotor', fd);              // 3520 assist motor (35 x 20 mm)
      add(hm, 'hubMotor', cylX(17.5, 20, 24), { color: 0x2a2c30, rough: 0.45, metal: 0.3 }, V(-6, 543, 114));
      add(hm, 'hubMotor_wheel', cylX(5.5, 6, 16), C.steel, V(9, 552, 106));
      anchors.hubMotor = V(-6, 543, 114);
      var od = part('odometer', fd);
      add(od, 'odometer_board', box(1.6, 14, 16), C.pcb, V(15, 566, 102));
      add(od, 'odometer_wheel', cylX(4, 3, 14), C.steelDark, V(12.5, 566, 102));
      anchors.odometer = V(15, 566, 102);
      var fh = part('feederHallSensor', fd);
      add(fh, 'feederHallSensor', box(12, 1.6, 10), C.pcb, V(-12, 576, 100));
      anchors.feederHallSensor = V(-12, 577, 100);
      anchors.feeder = V(0, 552, (z0 + z1) / 2);
    })();

    // inlet funnel aimed at the filament's tangent point on the spool
    var TAN = (function () {
      var M = V2(L.mouth.z, L.mouth.y), Cc = V2(L.spoolZ, L.spoolY), d = M.clone().sub(Cc), len = d.length();
      var ang = Math.atan2(d.y, d.x) + Math.acos(L.filR / len);
      var T = V2(Cc.x + L.filR * Math.cos(ang), Cc.y + L.filR * Math.sin(ang));
      return { ang: ang, T: V(0, T.y, T.x), axis: V(0, T.y - M.y, T.x - M.x).normalize() };
    })();
    var inlet = part('inlet', fd);
    (function () {
      var cup = add(inlet, 'inlet', latheY([[1.1, -12], [3.2, -12], [3.2, -6], [9.5, -0.8], [9.5, 0], [8.2, 0], [1.1, -6], [1.1, -12]], 28), C.white, L.mouth);
      cup.quaternion.setFromUnitVectors(V(0, 1, 0), TAN.axis);
      var sl = add(inlet, 'inlet_sleeve', new THREE.TorusGeometry(1.7, 0.5, 6, 14), C.steelDark, L.mouth.clone().addScaledVector(TAN.axis, -6));
      sl.quaternion.setFromUnitVectors(V(0, 0, 1), TAN.axis);
      anchors.inlet = L.mouth.clone().addScaledVector(TAN.axis, -3);
    })();
    var led = part('led', fd);
    add(led, 'led', rbox(10, 1.4, 3, 0.6), C.led, V(15, L.feederTop + 0.5, 106));
    anchors.led = V(15, L.feederTop + 1.2, 106);
    var fr = part('filamentRelease', fd);           // filament release button, just behind the inlet
    add(fr, 'filamentRelease', rbox(12, 4, 8, 1.6), C.feederGrey, V(0, L.feederTop + 1.5, 95));
    anchors.filamentRelease = V(0, L.feederTop + 3.5, 95);

    // lid-open Hall sensor board clipped into the frame under the lid catch
    var lhs = part('lidHallSensor', mf);
    add(lhs, 'lidHallSensor', box(16, 1.6, 9), C.pcb, V(0, 592, 129));
    add(lhs, 'lidHallSensor_clip', box(18, 5, 2), C.frameDark, V(0, 589.5, 124));
    anchors.lidHallSensor = V(0, 593, 129);

    // RFID coil on the left plate, below the spool hub
    var rf = part('rfidCoil', mf);
    add(rf, 'rfidCoil', new THREE.TorusGeometry(12, 1.3, 6, 24), C.copper, V(-L.plateX + 2, 556, L.spoolZ), [0, HALF, 0]);
    anchors.rfidCoil = V(-L.plateX + 2.5, 556, L.spoolZ);

    // outlet Hall sensor near the rear outlet
    var ohs = part('outletHallSensor', mf);
    add(ohs, 'outletHallSensor', box(12, 10, 1.6), C.pcb, V(10, L.outletY, L.rearZ + 9));
    anchors.outletHallSensor = V(10, L.outletY, L.rearZ + 10);

    // internal PTFE tube: feeder -> along the tray -> rear outlet
    var itCurve = curveOf([V(0, 526, L.feederZ0 + 1), V(0, 518, 74), V(0, L.trayY1 + 2.2, 40), V(0, L.trayY1 + 2.2, -90),
      V(0, 522, -122), V(0, L.outletY, L.rearZ + 4)]);
    var it = part('internalTube', mf);
    add(it, 'internalTube', tubeGeo(itCurve, 2, 80, 8), C.tube);
    anchors.internalTube = itCurve.getPointAt(0.5);
    anchors.tubeAtFeeder = itCurve.getPoint(0);
    anchors.tubeAtOutlet = itCurve.getPoint(1);

    // desiccant below the rear driven shaft
    var de = part('desiccant', mf);
    add(de, 'desiccant', rbox(34, 22, 26, 3), P({ color: 0xf0ece2, rough: 0.8 }, { map: TEX.desiccant }), V(-24, L.trayY1 + 11, -97));
    anchors.desiccant = V(-24, L.trayY1 + 22, -97);

    // heating unit (drying module) under the tray: heater block, fan facing the tray vent, NTC, humidity sensor
    var hu = part('heatingUnit', mf);
    (function () {
      add(hu, 'heatingUnit', rbox(76, 22, 100, 3), { color: 0x2d3034, rough: 0.6 }, V(0, 498, -20));
      add(hu, 'heatingUnit_fins', box(60, 2, 30), { color: 0x9aa0a6, rough: 0.4, metal: 0.4 }, V(0, 509.8, -55));
      var fan = part('heaterFan', hu);
      add(fan, 'heaterFan_ring', new THREE.TorusGeometry(16, 1.6, 6, 28), C.black, V(0, 509.8, -10), [HALF, 0, 0]);
      add(fan, 'heaterFan_hub', cylY(5.5, 2, 16), C.black, V(0, 509.8, -10));
      for (var b = 0; b < 7; b++) {
        var a = b * 2 * PI / 7;
        var bl = add(fan, 'heaterFan_blade' + b, box(4.5, 0.8, 9), { color: 0x222427, rough: 0.5 }, V(Math.sin(a) * 10, 509.8, -10 + Math.cos(a) * 10));
        bl.rotation.set(0.35, a, 0);
      }
      add(hu, 'heatingUnit_ntc', box(3, 3, 6), { color: 0x111111, rough: 0.6 }, V(30, 509.5, 22));
      var hum = part('humiditySensor', hu);
      add(hum, 'humiditySensor', rbox(14, 10, 12, 1.5), { color: 0x121315, rough: 0.5 }, V(-24, 500, 36.5));
      anchors.humiditySensor = V(-24, 500, 42.6);
      [[-38.2, -60], [-38.2, 20], [38.2, -60], [38.2, 20]].forEach(function (q, i) {
        screw(hu, 'heatingUnit_screw' + (i + 1), V(q[0], 498, q[1]), V(Math.sign(q[0]), 0, 0), 1.5);
      });
      add(hu, 'heatingUnit_clipL', box(2, 10, 8), C.frameDark, V(-38.6, 500, 32));
      add(hu, 'heatingUnit_clipR', box(2, 10, 8), C.frameDark, V(38.6, 500, 32));
      anchors.heatingUnit = V(0, 498, -20);
      anchors.heaterFan = V(0, 510.5, -10);
    })();

    // mainboard beside the heating unit (x +45), sliding in a slot; 14 connectors per the page's diagram:
    // 1-4 on its front edge (retraction motor, lid Hall, odometer, 3520 motor), 5-12 along its top
    // (LCD, temp & humidity, thermistor, board power, feeder Hall, RFID, communication, heater fan),
    // 13-14 the sleeved AC plugs (board AC input, heating-unit AC input) on its rear edge.
    var mb = part('mainboard', mf);
    (function () {
      var x = 45.2, y0 = 487, y1 = 508, z0 = -64, z1 = 14;
      add(mb, 'mainboard', box(1.6, y1 - y0, z1 - z0), C.pcb, V(x, (y0 + y1) / 2, (z0 + z1) / 2));
      if (TEX.mainboard) add(mb, 'mainboard_silk', new THREE.PlaneGeometry(z1 - z0, y1 - y0), { color: 0xffffff, rough: 0.6, map: TEX.mainboard }, V(x - 0.85, (y0 + y1) / 2, (z0 + z1) / 2), [0, -HALF, 0]);
      var k;
      for (k = 1; k <= 4; k++) {
        add(mb, 'mainboard_port' + k, box(4, 3.4, 4), C.plug, V(x - 2.4, y0 + 2 + (k - 1) * 5, z1 - 3));
        anchors['mbPort' + k] = V(x - 4.6, y0 + 2 + (k - 1) * 5, z1 - 3);
      }
      for (k = 5; k <= 12; k++) {
        var zz = z1 - 10 - (k - 5) * 7.5;
        add(mb, 'mainboard_port' + k, box(4, 3, 5), C.plug, V(x - 2.4, y1 + 0.5, zz));
        anchors['mbPort' + k] = V(x - 2.4, y1 + 2.2, zz);
      }
      [[13, 494], [14, 502]].forEach(function (q) {
        add(mb, 'mainboard_port' + q[0], box(5, 6, 7), C.sleeve, V(x - 3, q[1], z0 + 5));
        anchors['mbPort' + q[0]] = V(x - 6, q[1], z0 + 5);
      });
      [[y0 + 3, z0 + 12], [y0 + 3, z1 - 12], [y1 - 3, (z0 + z1) / 2]].forEach(function (q, i) {
        screw(mb, 'mainboard_screw' + (i + 1), V(x - 1, q[0], q[1]), V(-1, 0, 0), 1.3);
      });
      anchors.mainboard = V(x - 1, (y0 + y1) / 2, (z0 + z1) / 2);
      anchors.mainboardHeaterPlug = anchors.mbPort14.clone();
    })();

    /* ================================================================ spool */
    var spool = part('spool', group, V(0, L.spoolY, L.spoolZ));
    (function () {
      var t = 3, half = L.spoolW / 2, inner = half - t, R = L.spoolR, fr = L.filR;
      var flange = [[L.boreR, -t / 2], [R - 1, -t / 2], [R, -t / 2 + 0.8], [R, t / 2 - 0.8], [R - 1, t / 2], [L.boreR, t / 2], [L.boreR, -t / 2]];
      var fp = { color: 0x2a2c2e, rough: 0.45 };
      add(spool, 'spool_flangeL', latheX(flange, 56), fp, V(-half + t / 2, 0, 0));
      add(spool, 'spool_flangeR', latheX(flange, 56), fp, V(half - t / 2, 0, 0));
      add(spool, 'spool_core', latheX([[L.boreR, -inner], [L.boreR + 2.6, -inner], [L.boreR + 2.6, inner], [L.boreR, inner], [L.boreR, -inner]], 40), fp);   // 0.4 inside the filament bore
      add(spool, 'spool_filament', latheX([[L.boreR + 3, -inner], [fr - 1.2, -inner], [fr, -inner + 1.2], [fr, inner - 1.2], [fr - 1.2, inner], [L.boreR + 3, inner], [L.boreR + 3, -inner]], 56),
        { color: 0xd9822b, rough: 0.45, map: TEX.filament });
      anchors.spool = V(0, L.spoolY, L.spoolZ);
      anchors.slot = anchors.spool.clone();
      anchors.slotTop = V(0, L.spoolY + R + 2, L.spoolZ);
      anchors.spoolFront = V(0, L.spoolY, L.spoolZ + R);
    })();
    var strand = part('strand');
    (function () {
      var pts = [], rr = L.filR + 0.9;
      for (var k = 0; k <= 5; k++) { var a = TAN.ang + 0.5 * (1 - k / 5); pts.push(V(0, L.spoolY + rr * Math.sin(a), L.spoolZ + rr * Math.cos(a))); }
      var T = pts[pts.length - 1];
      for (var j = 1; j <= 4; j++) pts.push(T.clone().lerp(L.mouth, j / 4));
      var tip = L.mouth.clone().addScaledVector(TAN.axis, -10);
      pts.push(tip);
      add(strand, 'strand', tubeGeo(curveOf(pts), 0.9, 60, 6), { color: 0xd9822b, rough: 0.4 });
      anchors.strandTop = T.clone();
      anchors.strandTip = tip.clone();
      anchors.strand = T.clone().lerp(L.mouth, 0.5);
    })();

    /* ================================================================== lid */
    // top lid: smoked dome hinged at the rear; the front handle carries the lid-open magnet
    var lid = part('lid', group, L.hinge);
    (function () {
      var body = new THREE.Group(); body.name = 'lid_body'; body.position.copy(L.hinge).multiplyScalar(-1); lid.add(body);
      var hw = L.hw, hd = L.hd, r = L.cornerR, n = 6, y0 = L.lidY1, th = 2.4;
      // frame opening 0.4 smaller than the dome; dome and caps stand 0.4 down inside the frame and the arch stops 0.35
      // short of each cap, so no dome face lies in the plane of a frame or cap face (z-fighting)
      add(body, 'lid_frame', extrudeY(withHoles(shapeOf(rrPts(hw - 0.5, hd - 0.5, r - 0.5, 0, 0, n)), [rrPts(hw - 4.4, hd - 4.4, r - 4.4, 0, 0, n)]), L.lidY0 + 1, y0, 0.6), C.lidFrame);
      function outline(t) {
        var a = L.domeA - t, b = (L.lidTop - y0) - t, pts = [];
        arcPts(pts, 0, 0, 1, 0, PI, 32);
        return pts.map(function (q) { return V2(a * q.x, y0 + b * q.y); });
      }
      var o = outline(0), i = outline(th), zf = L.domeA, zr = -L.domeA, ys = y0 - 0.4;
      var arch = [V2(zf, ys)].concat(o).concat([V2(zr, ys), V2(zr + th, ys)]).concat(i.slice().reverse()).concat([V2(zf - th, ys)]);
      var xh = hw - 3;
      add(body, 'lid_dome', extrudeX(shapeOf(arch), -xh + 0.35, xh - 0.35, 0, 32), C.dome);
      var cap = [V2(zf, ys)].concat(o).concat([V2(zr, ys)]);
      add(body, 'lid_endCapL', extrudeX(shapeOf(cap), -xh - 2.4, -xh, 0, 32), C.domeEdge);
      add(body, 'lid_endCapR', extrudeX(shapeOf(cap), xh, xh + 2.4, 0, 32), C.domeEdge);
      add(body, 'lid_hinge', cylX(3, 40, 12), C.black, L.hinge.clone());
      var hd0 = part('lidHandle', body);
      add(hd0, 'lidHandle', rbox(36, 9, 10, 3), { color: 0x9aa0a6, rough: 0.35, metal: 0.4 }, V(0, y0 + 3, L.hd - 3));
      var mg = part('lidMagnet', hd0);
      add(mg, 'lidMagnet', cylY(3, 2, 14), C.magnet, V(0, y0 - 1.2, L.hd - 4));
      anchors.lidHandle = V(0, y0 + 7.5, L.hd - 3);
      anchors.lidMagnet = V(0, y0 - 2.2, L.hd - 4);
      anchors.lidFront = anchors.lidHandle.clone();
      anchors.lidHinge = L.hinge.clone();
      anchors.lidTop = V(0, L.lidTop, 0);
      anchors.lid = V(0, (L.lidTop + y0) / 2, 0);
    })();

    /* ============================================== 6-pin cable + power cord */
    var cableEnd = opts.bufferPlugTop ? opts.bufferPlugTop.clone() : V(39, 357, -217.6);
    var c6 = part('cable6pin'), c6mesh;
    add(c6, 'cable6pin_plug', rbox(12, 8, 7, 1), C.cable, V(L.busPortX, L.portY, L.rearZ - 4.0));   // seated 0.4 deeper: front clear of the pins' face
    c6mesh = add(c6, 'cable6pin_cable', new THREE.BufferGeometry(), C.cable);
    function routeCable6pin(end) {
      if (end) cableEnd.copy(end);
      var x = L.busPortX, z = L.rearZ, e = cableEnd;
      var curve = curveOf([V(x, L.portY, z - 8), V(x, L.portY - 4, z - 18), V(x + 2, 480.5, -168), V(x + 4, 480.5, -192),
        V(x + 6, 476.5, -205.2), V(x + 8, 462, -207), V(x + 10, 420, -207), V((x + 10 + e.x) / 2, e.y + 34, (e.z - 207) / 2),
        V(e.x, e.y + 12, e.z), e.clone()]);
      if (c6mesh.geometry) c6mesh.geometry.dispose();
      c6mesh.geometry = tubeGeo(curve, 2.0, 80, 8);
      anchors.cable6pin = curve.getPointAt(0.5);
      anchors.cable6pinBuffer = cableEnd.clone();
      return curve;
    }
    routeCable6pin();

    // mains cord: socket -> back over the printer's top edge -> down the rear panel (in front of the tubes) -> floor
    var pc = part('powerCord');
    (function () {
      var s = anchors.powerSocket;
      add(pc, 'powerCord_plug', rbox(18, 12, 14, 2), C.black, V(s.x, s.y, s.z - 7));
      var pts = [V(s.x, s.y, s.z - 14), V(s.x - 6, 482, -166), V(-70, 481, -194), V(-96, 474, -205.5), V(-102, 440, -207),
        V(-104, 200, -207), V(-106, 30, -208), V(-110, 3, -230), V(-120, 3, -330)];
      add(pc, 'powerCord', tubeGeo(curveOf(pts), 2.6, 120, 8), C.cable);
      anchors.powerCord = V(-102, 440, -207);
      anchors.powerCordPlug = V(s.x, s.y, s.z - 7);
    })();

    group.updateMatrixWorld(true);

    /* ================================================================= api */
    var info = {
      lidOpenRotationX: -1.75,
      // frame raised 120 mm and tipped up at the front about its rear-bottom edge (cables still attached)
      mainFrameLifted: { pivot: V(0, L.trayY0, -137), lift: 120, rotationX: -0.21 },
      dims: { w: 114, d: 280, h: 245 }
    };
    var frameState = 'in';
    function setMainFrame(pose) {
      var up = pose === 'lifted' || pose === true;
      if (up) {
        var F = info.mainFrameLifted;
        mf.rotation.set(F.rotationX, 0, 0);
        mf.position.copy(F.pivot).add(V(0, F.lift, 0)).sub(F.pivot.clone().applyEuler(mf.rotation));
      }
      else { mf.position.set(0, 0, 0); mf.rotation.set(0, 0, 0); }
      spool.visible = !up; strand.visible = !up;     // the spool comes out before the frame
      frameState = up ? 'lifted' : 'in';
      return frameState;
    }
    var STATE_VALUES = { amsLid: ['closed', 'open'] };
    function applyState(state) {
      if (!state || typeof state !== 'object') return;
      if (state.amsLid === 'open') lid.rotation.x = info.lidOpenRotationX;
      else if (state.amsLid === 'closed') lid.rotation.x = 0;
    }
    var api = {
      openLid: function (t) { lid.rotation.x = info.lidOpenRotationX * (t === undefined ? 1 : t); },
      setMainFrame: setMainFrame, routeCable6pin: routeCable6pin
    };
    return {
      group: group, parts: parts, anchors: anchors, info: info, api: api,
      applyState: applyState, stateKeys: ['amsLid'], stateValues: STATE_VALUES,
      openLid: api.openLid, setMainFrame: setMainFrame, routeCable6pin: routeCable6pin,
      mainFrameState: function () { return frameState; }
    };
  };
})(typeof window !== 'undefined' ? window : globalThis);
