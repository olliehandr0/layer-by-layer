/*
 * P2S Fix-It Guide: optional accessories (three.js r128, global THREE, plain script).
 * Unofficial community model; approximate shapes, no manufacturer logos or label replicas.
 *
 * Units mm, same frame as chassis.js: +X right (facing the front), +Y up, +Z toward the viewer, floor y = 0.
 *
 *   var acc = window.PrinterModel.buildAccessories(THREE [, opts]);  scene.add(acc.group);
 *   acc.applyState({ externalSpool: 'on', usbDrive: 'in', e1: 'on', exhaustFan: 'on' })
 *   acc.stateKeys   ['externalSpool', 'usbDrive', 'e1', 'exhaustFan']
 * Everything starts hidden. A kit is shown only when its key is 'on' ('in' for usbDrive).
 * Part specs use the module name 'accessories' (e.g. 'accessories.e1').
 *
 *   opts (all optional) override the chassis.js positions this module plugs into (all THREE.Vector3):
 *     { usbPort, spoolMount, bufferInlet2, bufferSparePort, rearVent }
 *   Defaults copy chassis.js anchors usbPort, spoolMountUL, bufferInlet2, the buffer's spare 6-pin socket
 *   (x 12 on its top) and the perforated rear exhaust plate (ventGrilles_rearExhaust).
 *
 * Kits and their sources (official page text read for placement; no images used):
 *   externalSpool  wiki.bambulab.com/en/p2s/maintenance/replace-spool-holder: base held by two screws,
 *                  spool shaft clicks on, PTFE tube connector facing up; three rear mounting spots, the
 *                  upper-left one (seen from behind) used here feeds the buffer's free inlet.
 *   usbDrive       wiki.bambulab.com/en/p2s/maintenance/replace-usb-port-assembly: socket on the top of the P2S.
 *   e1             wiki.bambulab.com/en/e1/manual/faq: 261 x 182 x 345.5 mm, hose OD 70 mm, 6-pin cable 1.1 m.
 *                  Placed beside the printer's left side; hose from a printed adapter over the rear vent.
 *   exhaustFan     wiki.bambulab.com/en/p2s/manual/external-exhaust-fan-kit: printed housing + fan + small
 *                  control board + top cover with claws, four H1.5 screws on its back, foam strips, 100 mm duct,
 *                  300 mm 6-pin cable to the buffer. Plan 2 (original rear panel): right of the purge chute
 *                  seen from behind, on a printed adapter. Plan 1 spot (dedicated panel, below the buffer)
 *                  is given as anchor exhaustFanPlan1 only. Sizes approximate.
 */
(function (G) {
  'use strict';
  G.PrinterModel = G.PrinterModel || {};

  G.PrinterModel.buildAccessories = function (THREE, opts) {
    THREE = THREE || G.THREE;
    opts = opts || {};
    var HAS_DOM = typeof document !== 'undefined' && typeof document.createElement === 'function';
    var PI = Math.PI, HALF = Math.PI / 2;
    function V(x, y, z) { return new THREE.Vector3(x, y, z); }
    function V2(x, y) { return new THREE.Vector2(x, y); }
    function pick(v, d) { return v && v.isVector3 ? v.clone() : d; }

    // chassis.js positions (see header)
    var REAR = -203.6;                                         // outside face of the rear panel
    var A = {
      usbPort: pick(opts.usbPort, V(-118, 478, 186)),
      spoolMount: pick(opts.spoolMount, V(136.5, 402.5, -205.6)),
      bufferInlet2: pick(opts.bufferInlet2, V(83, 282, -217.6)),
      bufferSparePort: pick(opts.bufferSparePort, V(12, 325.8, -217.6)),   // top face of the spare 6-pin socket
      rearVent: pick(opts.rearVent, V(-126.5, 207, REAR))
    };

    /* ------------------------------------------------------------ materials */
    var C = {
      grey:      { color: 0x9a9fa5, rough: 0.6 },
      printed:   { color: 0x3b3e42, rough: 0.85 },            // 3D-printed parts (dark PETG look)
      black:     { color: 0x18191b, rough: 0.55 },
      cable:     { color: 0x141516, rough: 0.6 },
      steel:     { color: 0xd3d8dd, rough: 0.28, metal: 0.4 },
      ptfe:      { color: 0xe9eef2, rough: 0.35, opacity: 0.92 },
      hole:      { color: 0x050505, rough: 0.9 },
      pcb:       { color: 0x1d4a34, rough: 0.6 },
      foam:      { color: 0x2a2b2d, rough: 0.98 },
      e1:        { color: 0xd9dcdf, rough: 0.5 },              // light purifier body
      e1Dark:    { color: 0x2b2e32, rough: 0.5 },
      hose:      { color: 0x8d9298, rough: 0.7 },
      filter:    { color: 0xe7e1d0, rough: 0.9 },
      screen:    { color: 0x0c0e10, rough: 0.25, metal: 0.1 },
      usbBody:   { color: 0x25282c, rough: 0.45 },
      usbPlug:   { color: 0xc9ccd0, rough: 0.3, metal: 0.7 }
    };
    function mat(p) {
      var m = new THREE.MeshStandardMaterial({ color: p.color !== undefined ? p.color : 0x888888,
        roughness: p.rough !== undefined ? p.rough : 0.6, metalness: p.metal !== undefined ? p.metal : 0 });
      if (p.opacity !== undefined && p.opacity < 1) { m.transparent = true; m.opacity = p.opacity; m.depthWrite = false; }
      if (p.side !== undefined) m.side = p.side;
      if (p.emissive !== undefined) { m.emissive = new THREE.Color(p.emissive); m.emissiveIntensity = p.ei !== undefined ? p.ei : 1; }
      m.userData.baseEmissive = m.emissive.getHex(); m.userData.baseEmissiveIntensity = m.emissiveIntensity;
      if (p.map) m.map = p.map;
      return m;
    }
    function P(base, extra) { var o = {}, k; for (k in base) o[k] = base[k]; for (k in extra) o[k] = extra[k]; return o; }

    var TEX = {};
    function canvasTex(w, h, draw, repeat) {
      if (!HAS_DOM) return null;
      try {
        var c = document.createElement('canvas'); c.width = w; c.height = h;
        var ctx = c.getContext('2d'); if (!ctx) return null;
        draw(ctx, w, h);
        var t = new THREE.CanvasTexture(c);
        if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
        return t;
      } catch (e) { return null; }
    }
    TEX.filament = canvasTex(8, 32, function (ctx, w, h) {
      for (var y = 0; y < h; y += 2) { ctx.fillStyle = '#fff'; ctx.fillRect(0, y, w, 1); ctx.fillStyle = '#c4c4c4'; ctx.fillRect(0, y + 1, w, 1); }
    }, [1, 13]);
    TEX.grille = canvasTex(64, 64, function (ctx, w, h) {
      ctx.fillStyle = '#bfc3c7'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#16181a';
      for (var y = 4; y < h; y += 8) for (var x = 4 + ((y / 8) % 2) * 4; x < w; x += 8) { ctx.beginPath(); ctx.arc(x, y, 2.2, 0, 2 * PI); ctx.fill(); }
    }, [3, 3]);
    TEX.slots = canvasTex(64, 64, function (ctx, w, h) {
      ctx.fillStyle = '#c9ccd0'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#26292c';
      for (var x = 3; x < w; x += 8) ctx.fillRect(x, 4, 3, h - 8);
    }, [4, 1]);
    TEX.pleats = canvasTex(64, 16, function (ctx, w, h) {
      for (var x = 0; x < w; x += 4) { ctx.fillStyle = '#ffffff'; ctx.fillRect(x, 0, 2, h); ctx.fillStyle = '#b9b3a3'; ctx.fillRect(x + 2, 0, 2, h); }
    }, [8, 1]);
    TEX.e1Screen = canvasTex(128, 128, function (ctx, w, h) {   // our own simple status drawing
      ctx.fillStyle = '#0c0e10'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#3fb37f'; ctx.lineWidth = 8; ctx.beginPath(); ctx.arc(64, 64, 46, -2.4, 0.9); ctx.stroke();
      ctx.fillStyle = '#e8eef2'; ctx.font = 'bold 30px Arial, Helvetica, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('AUTO', 64, 66);
    });

    /* ------------------------------------------------------ geometry helpers */
    function rbox(w, h, d, r) {
      var m = Math.min(w, h, d) / 2 - 0.01;
      if (THREE.RoundedBoxGeometry && r > 0 && m > 0.05) return new THREE.RoundedBoxGeometry(w, h, d, 2, Math.min(r, m));
      return new THREE.BoxGeometry(w, h, d);
    }
    function box(w, h, d) { return new THREE.BoxGeometry(w, h, d); }
    function cylX(r, len, seg) { var g = new THREE.CylinderGeometry(r, r, len, seg || 20); g.rotateZ(-HALF); return g; }
    function cylY(r, len, seg) { return new THREE.CylinderGeometry(r, r, len, seg || 20); }
    function cylZ(r, len, seg, open) { var g = new THREE.CylinderGeometry(r, r, len, seg || 20, 1, !!open); g.rotateX(HALF); return g; }
    function latheZ(profile, seg) {                 // profile [[r, z], ...] revolved about the Z axis
      var g = new THREE.LatheGeometry(profile.map(function (q) { return V2(q[0], q[1]); }), seg || 48);
      g.rotateX(HALF); return g;
    }
    function curveOf(pts) { return new THREE.CatmullRomCurve3(pts, false, 'centripetal'); }
    function tubeGeo(curve, r, segs, radial) { return new THREE.TubeGeometry(curve, segs || 64, r, radial || 8, false); }

    /* ---------------------------------------------------------- scene graph */
    var group = new THREE.Group(); group.name = 'accessories';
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
    function cable(parent, name, pts, r, p, seg) {
      var c = curveOf(pts);
      add(parent, name, tubeGeo(c, r || 2, seg || Math.max(24, pts.length * 10), 8), p || C.cable);
      return c;
    }
    function screwZ(parent, name, pos, r) {          // screw head facing -Z (on the rear)
      return add(parent, name, cylZ(r || 2.2, 1.4, 12), C.black, pos);
    }
    // 6-pin plug pushed down into the buffer's spare socket, cable leaving upward
    function sparePortPlug(parent, name) {
      var s = A.bufferSparePort;
      add(parent, name, rbox(12, 11, 8, 1), C.cable, V(s.x, s.y + 5.5, s.z));
      return V(s.x, s.y + 11, s.z);
    }

    /* ============================================== external spool + holder */
    var spoolKit = part('externalSpoolKit');
    (function () {
      var m = A.spoolMount, zb = m.z;                     // zb: face of the chassis mounting plate
      var holder = part('spoolHolder', spoolKit);
      // base plate (two screws) on the mounting plate
      var base = part('spoolHolderBase', holder);
      add(base, 'spoolHolderBase', rbox(36, 42, 6, 2), C.grey, V(m.x, m.y, zb - 3));
      [m.y + 12, m.y - 12].forEach(function (y, i) { screwZ(base, 'spoolHolderBase_screw' + (i + 1), V(m.x, y, zb - 6.6), 2.4); });
      // horizontal shaft sticking straight back, end lip
      var shaftY = m.y + 6, z0 = zb - 8, z1 = zb - 106;
      var shaft = part('spoolHolderShaft', holder);
      add(shaft, 'spoolHolderShaft_clip', rbox(32, 34, 10, 3), C.grey, V(m.x, m.y + 2, zb - 11));
      add(shaft, 'spoolHolderShaft', cylZ(12, z0 - z1, 24), C.grey, V(m.x, shaftY, (z0 + z1) / 2));
      add(shaft, 'spoolHolderShaft_lip', cylZ(19, 4, 24), C.grey, V(m.x, shaftY + 4, z1 + 2));
      // tube bracket rising beside the shaft root to just above the spool rim, PTFE tube connector on top (facing up)
      var tb = part('tubeBracket', holder);
      var cx = m.x - 14, cz = zb - 19, cTop = 512;
      add(tb, 'tubeBracket', rbox(8, cTop - 8 - (m.y + 18), 5, 1.5), C.grey, V(cx, (cTop - 8 + m.y + 18) / 2, cz));
      var con = part('ptfeConnector', tb);
      add(con, 'ptfeConnector', cylY(5.5, 14, 18), C.black, V(cx, cTop - 7, cz));
      add(con, 'ptfeConnector_screw', cylZ(2.2, 1.4, 12), C.steel, V(cx, cTop - 7, cz - 6));
      anchors.spoolHolder = V(m.x, shaftY, (z0 + z1) / 2);
      anchors.spoolHolderBase = V(m.x, m.y, zb - 6);
      anchors.spoolHolderShaft = V(m.x, shaftY + 12, (z0 + z1) / 2);
      anchors.tubeBracket = V(cx, (cTop + m.y) / 2, cz - 2.5);
      anchors.ptfeConnector = V(cx, cTop - 7, cz);
      anchors.ptfeConnectorTop = V(cx, cTop, cz);
      anchors.ptfeConnectorMouth = V(cx, cTop - 14, cz);

      // spool hanging on the shaft (bore resting on its top), axis along Z, clear behind the buffer
      var R = 100, fr = 78, boreR = 27, W = 66, t = 3;
      var sc = V(m.x, shaftY + 12 - boreR, zb - 34 - W / 2);
      var sp = part('externalSpool', spoolKit, sc);
      var flange = [[boreR, -t / 2], [R - 1, -t / 2], [R, -t / 2 + 0.8], [R, t / 2 - 0.8], [R - 1, t / 2], [boreR, t / 2], [boreR, -t / 2]];
      var fp = { color: 0x30333a, rough: 0.45 };
      add(sp, 'externalSpool_flangeF', latheZ(flange, 56), fp, V(0, 0, W / 2 - t / 2));
      add(sp, 'externalSpool_flangeB', latheZ(flange, 56), fp, V(0, 0, -W / 2 + t / 2));
      var inner = W / 2 - t;
      add(sp, 'externalSpool_core', latheZ([[boreR, -inner], [boreR + 3, -inner], [boreR + 3, inner], [boreR, inner], [boreR, -inner]], 40), fp);
      add(sp, 'externalSpool_filament', latheZ([[boreR + 3, -inner], [fr - 1.2, -inner], [fr, -inner + 1.2], [fr, inner - 1.2], [fr - 1.2, inner], [boreR + 3, inner], [boreR + 3, -inner]], 56),
        { color: 0x2e9d5a, rough: 0.45, map: TEX.filament });
      anchors.externalSpool = sc.clone();
      anchors.externalSpoolTop = V(sc.x, sc.y + R + 2, sc.z);
      anchors.externalSpoolOuter = V(sc.x, sc.y, sc.z - W / 2 - 2);

      // filament: off the top of the spool, over the front flange rim, up into the connector
      var st = part('externalStrand', spoolKit);
      var top = V(sc.x - 6, sc.y + fr + 0.9, sc.z - 4);
      var sCurve = cable(st, 'externalStrand', [top, V(sc.x - 8, sc.y + fr + 8, sc.z + 14), V(cx + 2.5, sc.y + R + 3, sc.z + W / 2 - 7),
        V(cx + 1, sc.y + R + 5.5, sc.z + W / 2 + 4), V(cx, cTop - 13.5, cz - 4), anchors.ptfeConnectorMouth.clone()], 0.9, { color: 0x2e9d5a, rough: 0.4 }, 40);
      anchors.externalStrand = sCurve.getPointAt(0.5);

      // PTFE tube: connector top -> loop over -> down to the buffer's free inlet (enters heading -X).
      // Runs 8 mm further from the panel than the AMS tube where the two cross, then joins the inlet row.
      var tu = part('externalTube', spoolKit), bi = A.bufferInlet2;
      var tCurve = cable(tu, 'externalTube', [V(cx, cTop, cz), V(cx, cTop + 16, cz - 2), V(cx - 18, cTop + 22, cz - 4), V(cx - 34, cTop + 4, cz - 6),
        V(cx - 38, 440, bi.z - 8.5), V(cx - 36, 340, bi.z - 8.5), V(bi.x + 26, 288, bi.z - 7), V(bi.x + 12, bi.y, bi.z - 1), bi.clone()], 2.0, C.ptfe, 90);
      anchors.externalTube = tCurve.getPointAt(0.5);
      anchors.externalTubeStart = V(cx, cTop, cz);
      anchors.externalTubeEnd = bi.clone();
      anchors.externalTubeMid = anchors.externalTube;
      anchors.externalSpoolKit = anchors.externalSpool.clone();
    })();

    /* ===================================================== USB flash drive */
    var usb = part('usbDrive');
    (function () {
      var p = A.usbPort;                                    // socket on the top surface; drive stands upright
      add(usb, 'usbDrive_plug', box(12, 3, 4.5), C.usbPlug, V(p.x, p.y + 1.5, p.z));
      add(usb, 'usbDrive', rbox(15, 30, 6.5, 2), C.usbBody, V(p.x, p.y + 18, p.z));
      add(usb, 'usbDrive_loop', new THREE.TorusGeometry(3, 1, 6, 16), C.usbBody, V(p.x, p.y + 34, p.z));
      add(usb, 'usbDrive_led', box(3, 1.2, 0.6), { color: 0x3a8be0, rough: 0.3, emissive: 0x3a8be0, ei: 0.6 }, V(p.x, p.y + 27, p.z + 3.3));
      anchors.usbDrive = V(p.x, p.y + 18, p.z);
      anchors.usbDriveTop = V(p.x, p.y + 33, p.z);
      anchors.usbDrivePlug = V(p.x, p.y + 1.5, p.z);
    })();

    /* ======================================================= E1 purifier */
    var e1Kit = part('e1Kit');
    (function () {
      var W = 261, D = 182, H = 345.5;
      var cx = -196 - 50 - W / 2, cz = -195 + D / 2, zr = cz - D / 2, zf = cz + D / 2;   // left of the printer, rear flush-ish
      var e1 = part('e1', e1Kit);
      add(e1, 'e1', rbox(W, H - 14, D, 18), C.e1, V(cx, (H - 14) / 2 + 8, cz));
      add(e1, 'e1_base', rbox(W - 10, 10, D - 10, 4), C.e1Dark, V(cx, 5, cz));
      // top air outlet grille
      var out = part('e1Outlet', e1);
      var og = new THREE.PlaneGeometry(W - 70, D - 60); og.rotateX(-HALF);
      add(out, 'e1Outlet', og, P(C.e1Dark, { map: TEX.slots, color: 0xffffff }), V(cx, H - 6 + 0.2, cz + 4));
      anchors.e1Outlet = V(cx, H - 5.5, cz + 4);
      // front display (2.1 in, round)
      var dsp = part('e1Display', e1);
      add(dsp, 'e1Display_bezel', cylZ(31, 2, 32), C.e1Dark, V(cx, H - 70, zf + 0.6));
      add(dsp, 'e1Display', new THREE.CircleGeometry(27, 32), TEX.e1Screen ? { color: 0xffffff, rough: 0.3, map: TEX.e1Screen } : C.screen, V(cx, H - 70, zf + 1.7));
      anchors.e1Display = V(cx, H - 70, zf + 2);
      // rear: cover that slides up over the filter cartridge (pull handle), round air inlet with the hose,
      // power socket and 6-pin socket near the bottom
      var rc = part('e1RearCover', e1);
      add(rc, 'e1RearCover', rbox(W - 40, 230, 4, 3), C.e1, V(cx, 175, zr - 2));
      add(rc, 'e1RearCover_grip', rbox(70, 8, 3, 1.5), C.e1Dark, V(cx, 285, zr - 4.5));
      var fl = part('e1Filter', e1);
      add(fl, 'e1Filter', box(W - 56, 214, 24), { color: 0xffffff, rough: 0.9, map: TEX.pleats }, V(cx, 175, zr + 14));
      add(fl, 'e1Filter_handle', rbox(46, 10, 6, 2), C.e1Dark, V(cx, 279, zr + 0.5));
      anchors.e1Filter = V(cx, 175, zr + 2);
      anchors.e1FilterHandle = V(cx, 279, zr - 3);
      anchors.e1RearCover = V(cx, 175, zr - 4);
      var inl = part('e1Inlet', e1);
      var ic = V(cx + 40, 150, zr - 4);
      add(inl, 'e1Inlet', cylZ(38, 10, 32), C.e1Dark, V(ic.x, ic.y, ic.z - 1));
      add(inl, 'e1Inlet_grille', new THREE.CircleGeometry(31, 28), P(C.e1Dark, { map: TEX.grille, color: 0xffffff }), V(ic.x, ic.y, ic.z - 6.2), [0, PI, 0]);
      anchors.e1Inlet = V(ic.x, ic.y, ic.z - 6);
      var pw = part('e1PowerSocket', e1);
      add(pw, 'e1PowerSocket', rbox(20, 14, 3, 1.5), C.black, V(cx - 80, 36, zr - 1.5));
      anchors.e1PowerSocket = V(cx - 80, 36, zr - 3);
      var pp = part('e1Port', e1);
      add(pp, 'e1Port', box(11, 7, 1.2), C.hole, V(cx - 50, 36, zr - 0.6));
      anchors.e1Port = V(cx - 50, 36, zr - 1.2);
      anchors.e1 = V(cx, H / 2, cz);
      anchors.e1Front = V(cx, H / 2, zf);
      anchors.e1Rear = V(cx, H / 2, zr);

      // printed hose adapter over the rear vent of the original panel
      var ad = part('e1Adapter', e1Kit), v = A.rearVent;
      add(ad, 'e1Adapter', rbox(64, 112, 8, 4), C.printed, V(v.x, v.y, v.z - 4));
      add(ad, 'e1Adapter_collar', cylZ(36, 16, 32), C.printed, V(v.x, v.y, v.z - 16));
      [[v.x - 24, v.y + 46], [v.x + 24, v.y + 46], [v.x, v.y - 48]].forEach(function (q, i) { screwZ(ad, 'e1Adapter_screw' + (i + 1), V(q[0], q[1], v.z - 8.7), 2.2); });
      anchors.e1Adapter = V(v.x, v.y, v.z - 24);

      // exhaust hose (OD 70) from the adapter collar to the E1's rear inlet, with ribs
      var hs = part('e1Hose', e1Kit);
      var hPts = [V(v.x, v.y, v.z - 24), V(v.x, v.y - 4, v.z - 70), V(v.x - 70, v.y - 22, zr - 112), V(ic.x + 40, ic.y + 8, zr - 112),
        V(ic.x, ic.y, zr - 60), V(ic.x, ic.y, ic.z - 10)];
      var hCurve = curveOf(hPts);
      add(hs, 'e1Hose', tubeGeo(hCurve, 35, 64, 20), C.hose);
      for (var k = 1; k < 24; k++) {
        var u = k / 24, pos = hCurve.getPointAt(u), tan = hCurve.getTangentAt(u);
        var rib = add(hs, 'e1Hose_rib' + k, new THREE.TorusGeometry(35.2, 1.4, 4, 20), P(C.hose, { color: 0x7b8086 }), pos);
        rib.quaternion.setFromUnitVectors(V(0, 0, 1), tan);
      }
      anchors.e1Hose = hCurve.getPointAt(0.5);

      // 6-pin cable (1.1 m): E1 rear socket -> along the floor behind the printer -> up beside the buffer -> spare socket
      var cb = part('e1Cable', e1Kit);
      var plugTop = sparePortPlug(cb, 'e1Cable_plug');
      var s = A.bufferSparePort;
      // runs right of the purge-chute exit and behind the buffer window, so neither is blocked
      var cCurve = cable(cb, 'e1Cable', [V(cx - 50, 36, zr - 4), V(cx - 50, 8, zr - 20), V(-250, 3, -240), V(-10, 3, -243),
        V(4, 40, -243), V(5, 300, -242), V(8, 354, -232), V(s.x, plugTop.y + 10, s.z - 2), plugTop.clone()], 2.0, C.cable, 120);
      add(cb, 'e1Cable_plugE1', rbox(12, 9, 8, 1), C.cable, V(cx - 50, 36, zr - 5));
      anchors.e1Cable = cCurve.getPointAt(0.55);
      anchors.e1CableBuffer = plugTop.clone();
      anchors.e1Kit = anchors.e1.clone();
    })();

    /* ============================================ external exhaust fan kit */
    var fanKit = part('exhaustFanKit');
    (function () {
      var v = A.rearVent;
      // printed adapter (Plan 2), three M3x6 screws
      var ad = part('exhaustFanAdapter', fanKit);
      add(ad, 'exhaustFanAdapter', rbox(76, 120, 6, 2.5), C.printed, V(v.x - 8, v.y, v.z - 3));
      [[v.x - 40, v.y + 52], [v.x + 24, v.y + 52], [v.x - 40, v.y - 52]].forEach(function (q, i) { screwZ(ad, 'exhaustFanAdapter_screw' + (i + 1), V(q[0], q[1], v.z - 6.6), 2.2); });
      anchors.exhaustFanAdapter = V(v.x - 8, v.y, v.z - 6);

      // fan unit: housing + fan + control board + cover with claws + foam + 4 screws on the back
      var cx = -150, cy = v.y, zf = v.z - 6, zb = zf - 36, cz = (zf + zb) / 2;   // zf: face against the adapter
      var fan = part('exhaustFan', fanKit);
      add(fan, 'exhaustFan', rbox(112, 132, 30, 6), C.printed, V(cx, cy, zf - 2 - 15));
      var foam = part('exhaustFanFoam', fan);
      [[0, 64, 108, 4], [0, -64, 108, 4], [-54, 0, 4, 124], [54, 0, 4, 124]].forEach(function (q, i) {
        add(foam, 'exhaustFanFoam_' + (i + 1), box(q[2], q[3], 2), C.foam, V(cx + q[0], cy + q[1], zf - 1));
      });
      var cover = part('exhaustFanCover', fan);
      add(cover, 'exhaustFanCover', rbox(116, 136, 4, 3), P(C.printed, { color: 0x4a4e53 }), V(cx, cy, zb + 2));
      for (var k = 0; k < 3; k++) {
        [-1, 1].forEach(function (sd) {
          add(cover, 'exhaustFanCover_claw' + (sd < 0 ? 'L' : 'R') + (k + 1), box(4, 12, 10), P(C.printed, { color: 0x4a4e53 }), V(cx + sd * 59, cy - 40 + k * 40, zb + 6));
        });
      }
      var rotor = part('exhaustFanRotor', fan);                 // seen inside the outlet collar
      add(rotor, 'exhaustFanRotor_hub', cylZ(14, 6, 20), C.black, V(cx, cy, zb - 4));
      for (var b = 0; b < 7; b++) {
        var a = b * 2 * PI / 7;
        var bl = add(rotor, 'exhaustFanRotor_blade' + b, box(12, 26, 1.2), { color: 0x222427, rough: 0.5 }, V(cx + Math.sin(a) * 26, cy + Math.cos(a) * 26, zb - 4));
        bl.rotation.set(0, 0.45, -a);
      }
      var outl = part('exhaustFanOutlet', fan);                 // 100 mm OD duct collar on the cover
      add(outl, 'exhaustFanOutlet', latheZ([[46, 0], [50, 0], [50, -14], [46, -14], [46, 0]], 40), P(C.printed, { color: 0x4a4e53 }), V(cx, cy, zb));
      add(outl, 'exhaustFanOutlet_guard', new THREE.RingGeometry(16, 46, 32, 1), P(C.printed, { color: 0x4a4e53, side: THREE.DoubleSide, opacity: 0.35 }), V(cx, cy, zb - 0.5));
      var scr = part('exhaustFanScrews', fan);
      [[-46, 56], [46, 56], [-46, -56], [46, -56]].forEach(function (q, i) { screwZ(scr, 'exhaustFanScrews_' + (i + 1), V(cx + q[0], cy + q[1], zb - 0.7), 1.6); });
      var board = part('exhaustFanBoard', fan);
      add(board, 'exhaustFanBoard', box(26, 1.6, 20), { color: 0x1d4a34, rough: 0.6 }, V(cx + 30, cy + 66.8, cz));
      add(board, 'exhaustFanBoard_socket', box(11, 7, 6), C.black, V(cx + 44, cy + 66.5, cz));
      anchors.exhaustFan = V(cx, cy, cz);
      anchors.exhaustFanRear = V(cx, cy, zb - 14);
      anchors.exhaustFanCover = V(cx, cy + 50, zb);
      anchors.exhaustFanRotor = V(cx, cy, zb - 4);
      anchors.exhaustFanOutlet = V(cx, cy + 48, zb - 14);
      anchors.exhaustFanScrews = V(cx, cy, zb - 1.4);
      anchors.exhaustFanBoard = V(cx + 30, cy + 67.6, cz);
      anchors.exhaustFanFoam = V(cx, cy + 64, zf - 1);
      anchors.exhaustFanPlan1 = V(25, 205, REAR - 20);          // Plan 1: dedicated rear panel, below the buffer

      // optional 100 mm duct: short flexible run leaving the outlet backward, then down
      var duct = part('exhaustDuct', fanKit);
      var dCurve = curveOf([V(cx, cy, zb - 12), V(cx, cy, zb - 70), V(cx, cy - 30, zb - 130), V(cx, cy - 110, zb - 160)]);
      add(duct, 'exhaustDuct', tubeGeo(dCurve, 50, 40, 24), P(C.hose, { side: THREE.DoubleSide }));
      for (var j = 1; j < 14; j++) {
        var uu = j / 14, pp = dCurve.getPointAt(uu), tt = dCurve.getTangentAt(uu);
        var rb = add(duct, 'exhaustDuct_rib' + j, new THREE.TorusGeometry(50.3, 1.5, 4, 24), P(C.hose, { color: 0x7b8086 }), pp);
        rb.quaternion.setFromUnitVectors(V(0, 0, 1), tt);
      }
      anchors.exhaustDuct = dCurve.getPointAt(0.5);

      // 6-pin cable (300 mm) from the fan's board socket to the buffer's spare socket
      var cb = part('exhaustFanCable', fanKit);
      var plugTop = sparePortPlug(cb, 'exhaustFanCable_plug'), s = A.bufferSparePort;
      var cCurve = cable(cb, 'exhaustFanCable', [V(cx + 44, cy + 70, cz), V(cx + 50, cy + 80, cz - 2), V(-70, 300, -228), V(-24, 348, -224),
        V(s.x, plugTop.y + 10, s.z - 2), plugTop.clone()], 2.0, C.cable, 60);
      anchors.exhaustFanCable = cCurve.getPointAt(0.5);
      anchors.exhaustFanCableBuffer = plugTop.clone();
      anchors.exhaustFanKit = anchors.exhaustFan.clone();
    })();

    /* ================================================================= state */
    // CONTRACT section 5: externalSpool 'off'|'on', usbDrive 'out'|'in', e1 'off'|'on', exhaustFan 'off'|'on'.
    var KITS = {
      externalSpool: { obj: spoolKit, on: 'on' },
      usbDrive: { obj: usb, on: 'in' },
      e1: { obj: e1Kit, on: 'on' },
      exhaustFan: { obj: fanKit, on: 'on' }
    };
    Object.keys(KITS).forEach(function (k) { KITS[k].obj.visible = false; });   // everything starts hidden
    var STATE_VALUES = { externalSpool: ['off', 'on'], usbDrive: ['out', 'in'], e1: ['off', 'on'], exhaustFan: ['off', 'on'] };
    function applyState(state) {
      if (!state || typeof state !== 'object') return;
      Object.keys(KITS).forEach(function (k) {
        if (!Object.prototype.hasOwnProperty.call(state, k) || state[k] == null) return;   // key absent: leave alone
        KITS[k].obj.visible = state[k] === KITS[k].on || state[k] === true;
      });
    }
    group.updateMatrixWorld(true);

    return {
      group: group, parts: parts, anchors: anchors,
      applyState: applyState, stateKeys: ['externalSpool', 'usbDrive', 'e1', 'exhaustFan'], stateValues: STATE_VALUES,
      info: { mounts: A }
    };
  };
})(typeof window !== 'undefined' ? window : globalThis);
