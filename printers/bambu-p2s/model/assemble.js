/* ---- assembly + PTFE tube routing ---- */
/*
 * assemble.js - puts the P2S modules together, routes the PTFE tubes and applies printer state.
 * DOM-free (runs in node for the smoke test). three.js r128, global THREE.
 *
 *   var W = window.PrinterModel.assemble(THREE);
 *   W.root                      THREE.Group (world coordinates, mm). Holds W.pose, which holds every module.
 *   W.pose                      THREE.Group that tips the whole printer onto its left side (printerPose 'side')
 *   W.part('ams.tab3')          Object3D for a "module.partKey" spec
 *                               (modules: chassis, toolhead, ams, amsht, accessories, tubes)
 *   W.anchor('toolhead.collar') world Vector3 (toolhead anchors follow the head; everything follows the pose)
 *   W.locate(spec)              best live world position for a spec: an anchor that rides with its part,
 *                               a plain anchor, or the centre of the part's visible meshes
 *   W.follow(anchorSpec, partSpec)  anchor carried along with a part that has moved since build
 *   W.routeTubes([which])       (re)build tubeAmsBuffer / tubeBufferBracket / tubeInternal (/ tubeExternal)
 *   W.setTubeState({lift, amsPull, bracketPull})
 *   W.setHead(X, Y)             printer G-code coordinates (X 0..256 left->right, Y 0..252 front->rear;
 *                               Y is held at 252, where the head's rear cover meets the back wall, see 'park')
 *   W.applyState(state)         section 5 of docs/CONTRACT.md. Missing keys take PrinterModel.DEFAULT_STATE.
 *                               head / printerPose / ams / bed are handled here; every other key goes to the
 *                               module that lists it in its stateKeys. Keys nobody owns fall back to the
 *                               simple setters the v2 modules already had.
 *   W.state()                   the last applied (full) state
 *   W.buildRoute()              dense world polyline from the A3 spool (or the active feed) to the nozzle tip
 *   W.printer                   live printing hooks for engine/printsim.js (plate group, nozzle height, setZ, setHead)
 *
 * Coordinates: every module's anchors are in the printer's rest frame (upright, head at X128 Y15), which is
 * what chassis / toolhead / ams already use. W.anchor / W.locate convert them to the world.
 */
(function () {
  'use strict';
  var G = typeof window !== 'undefined' ? window : globalThis;
  var NS = (G.PrinterModel = G.PrinterModel || {});   // captured now: the app keeps one registry per printer

  // Shared state vocabulary (CONTRACT section 5). The viewer and the app read these.
  G.PrinterModel.DEFAULT_STATE = {
    power: 'on', door: 'closed', topLid: 'on', rearPanel: 'on', sidePanel: 'on', printerPose: 'upright',
    head: 'centre', bed: 'mid', plate: 'on', frontCover: 'on', housing: 'on', hotend: 'in', sock: 'on',
    smallCover: 'on', toolheadTube: 'in', cutter: 'rest', extruder: 'on', amsLid: 'closed', ams: 'ams2pro',
    externalSpool: 'off', usbDrive: 'out', e1: 'off', exhaustFan: 'off', screen: 'home'
  };
  // G-code XY for the named head positions. 'front' is the model's home (nozzle at x 0, z 113), the pose the
  // toolhead presets were tuned on. 'rear-left' is where v2's Load animation took the head (X60 Y220).
  // 'park' is the idle position at the rear-left, by the purge chute and the wiper. Y 252 is as far back as the model's
  // head goes before its rear cover meets the chamber's back wall and rear beams (the real head reaches a little
  // further, over the wiper; the model's rear is approximate), so park and the wipe stay there.
  G.PrinterModel.HEAD_POSITIONS = { front: [128, 15], centre: [128, 128], center: [128, 128], 'rear-left': [60, 220], park: [65, 252] };
  // plate top height (mm). 'mid' is the height measured on a production P2S that the model was fitted to.
  G.PrinterModel.BED_HEIGHTS = { low: 92, mid: 239.5, high: 318 };

  G.PrinterModel.assemble = function (THREE, opts) {
    opts = opts || {};
    var P = NS;
    function V(x, y, z) { return new THREE.Vector3(x, y, z); }
    function warn() { if (G.console && console.warn) console.warn.apply(console, arguments); }
    function build(fn) {
      if (typeof P[fn] !== 'function') return null;
      try { return P[fn](THREE, opts[fn]); } catch (e) { warn('assemble: ' + fn + ' failed', e); return null; }
    }

    var root = new THREE.Group();
    root.name = 'p2s';
    var pose = new THREE.Group();
    pose.name = 'pose';
    root.add(pose);
    var ch = P.buildChassis(THREE, opts.buildChassis);   // chassis and toolhead are required
    var th = P.buildToolhead(THREE, opts.buildToolhead);
    var am = build('buildAMS');
    var ht = build('buildAMSHT');
    var acc = build('buildAccessories');
    var MODS = { chassis: ch, toolhead: th };
    if (am) MODS.ams = am;
    if (ht) MODS.amsht = ht;
    if (acc) MODS.accessories = acc;
    Object.keys(MODS).forEach(function (k) {
      var m = MODS[k];
      m.parts = m.parts || {};
      m.anchors = m.anchors || {};
      if (m.group) pose.add(m.group);
    });
    if (ht && ht.group) ht.group.visible = false;
    var tubesGroup = new THREE.Group();
    tubesGroup.name = 'tubes';
    pose.add(tubesGroup);

    var HOME = th.anchors.nozzleTip.clone();          // (0, 330, 113): toolhead parked front-centre
    var headOff = V(0, 0, 0);
    var headXY = [128, 15];
    var tstate = { lift: 0, amsPull: 0, bracketPull: 0 };
    var DIRECTIONS = { tubeTopDir: 1, collarPressDir: 1, chamberCameraDir: 1, outletDir: 1 };
    var amsKind = am ? 'ams2pro' : 'none';

    /* ------------------------------------------------------------ tubes */
    var TUBES = {
      tubeAmsBuffer: { color: 0xc3c8cc, r: 2 },       // AMS rear outlet -> buffer inlet (outside the back)
      tubeBufferBracket: { color: 0xc3c8cc, r: 2 },   // buffer outlet -> orange rear bracket
      tubeInternal: { color: 0xa3b1bd, r: 2 },        // bracket inner port -> cable chain -> toolhead tube
      tubeExternal: { color: 0xc3c8cc, r: 2 }         // external spool holder -> buffer second inlet (only when shown)
    };
    var tubeParts = {}, tubeMeshes = {}, tubeCurves = {}, tubeAnchors = {}, tubeInfo = {};
    Object.keys(TUBES).forEach(function (k) {
      var g = new THREE.Group();
      g.name = k;
      tubesGroup.add(g);
      var m = new THREE.Mesh(new THREE.BufferGeometry(),
        new THREE.MeshStandardMaterial({ color: TUBES[k].color, roughness: 0.42, metalness: 0 }));
      m.name = k;
      m.userData.noEdges = true;
      g.add(m);
      tubeParts[k] = g;
      tubeMeshes[k] = m;
    });
    tubeParts.tubeExternal.visible = false;

    function setTube(k, pts) {
      var curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      var len = curve.getLength();
      var geo = new THREE.TubeGeometry(curve, Math.max(24, Math.ceil(len / 4)), TUBES[k].r, 10, false);
      var m = tubeMeshes[k];
      m.geometry.dispose();
      m.geometry = geo;
      tubeCurves[k] = curve;
      tubeInfo[k] = { length: Math.round(len), points: pts.length };
      var a = tubeAnchors;
      (a[k + 'Start'] = a[k + 'Start'] || V()).copy(pts[0]);
      (a[k + 'End'] = a[k + 'End'] || V()).copy(pts[pts.length - 1]);
      (a[k + 'Mid'] = a[k + 'Mid'] || V()).copy(curve.getPointAt(0.5));
      a[k] = a[k + 'Mid'];
    }

    function activeUnit() { return amsKind === 'ams2pro' ? am : (amsKind === 'amsht' ? ht : null); }

    var amsTubeOk = false;
    function routeExternal() {
      var bi = ch.anchors.bufferInlet;
      var unit = activeUnit();
      var out = unit && unit.anchors && unit.anchors.outlet;
      amsTubeOk = !!(out && bi);
      tubeParts.tubeAmsBuffer.visible = amsTubeOk && cur.rearPanel !== 'off';
      if (out && bi) {
        // AMS outlet: straight back (-z), over the printer's top-rear edge, out past the +X side
        // (left when you stand behind it), down, and into the buffer's +X inlet heading -X.
        var o = out.clone();
        var od = (unit.anchors.outletDir && unit.anchors.outletDir.isVector3) ? unit.anchors.outletDir.clone().normalize() : V(0, 0, -1);
        o.addScaledVector(od, tstate.amsPull);
        var o1 = o.clone().addScaledVector(od, 15);
        o1.y += 1;
        var pts = [o, o1];
        if (unit === am) pts.push(V(14, 543, -180));
        else pts.push(V(o.x * 0.6 + 14 * 0.4, Math.max(o.y + 6, 492), Math.min(o1.z - 12, -184)));
        pts.push(V(72, 534, -206), V(156, 494, -215), V(212, 420, -217), V(216, 336, -219), V(190, 278, -219.5),
          V(140, 276, -219), V(bi.x + 22, bi.y - 1, bi.z), bi.clone());
        // AMS HT outlet lower than the printer top edge: drop the waypoints that would loop above it
        if (unit !== am && o.y < 500) pts.splice(3, 1);
        setTube('tubeAmsBuffer', pts);
      }
      // Buffer outlet (-X end): loops out past the -X side and up into the orange bracket heading +X.
      var bo = ch.anchors.bufferOutlet, br0 = ch.anchors.bracketOuter;
      if (bo && br0) {
        var br = br0.clone();
        br.x -= tstate.bracketPull;
        setTube('tubeBufferBracket', [
          bo.clone(), V(bo.x - 18, bo.y, bo.z - 0.2), V(-98, 296, -219.5), V(-170, 326, -219.5),
          V(-222, 392, -216.5), V(-224, 448, -213), V(-203, 469, -210.6), V(br.x - 12, br.y, br.z), br
        ]);
      }
      // External spool (accessories) -> buffer's second inlet, when the accessories module gives a tube start.
      var es = acc && (acc.anchors.spoolTube || acc.anchors.externalSpoolTube || acc.anchors.spoolTubeStart);
      var bi2 = ch.anchors.bufferInlet2 || bi;
      var showExt = !!(es && es.isVector3 && bi2 && cur.externalSpool === 'on');
      tubeParts.tubeExternal.visible = showExt;
      if (showExt) {
        var mid = es.clone().lerp(bi2, 0.5);
        mid.z = Math.min(es.z, bi2.z) - 30;
        setTube('tubeExternal', [es.clone(), mid, V(bi2.x + 22, bi2.y, bi2.z), bi2.clone()]);
      }
    }

    function routeInternal() {
      // Bracket inner port -> along the outer side of the cable chain (chassis ptfeRoute, through the
      // black chain clip) -> into the toolhead's own tube end (toolhead anchors.tubeTop / tubeTopDir).
      var route = ch.anchors.ptfeRoute;
      if (!route || !route.length || !th.anchors.tubeTop) return;
      var tt = th.anchors.tubeTop.clone().add(headOff);
      tt.y += tstate.lift;
      var dir = (th.anchors.tubeTopDir || V(0, 1, 0)).clone().normalize();
      var E = tt.clone().addScaledVector(dir, 14);
      // E at the height the tube rides along the chain, so the tube comes in over the links and only drops into the
      // toolhead's tube end beside the chain hole (the chain may lie under E)
      E.y = Math.max(E.y, route[route.length - 1].y);
      // Follow the chain at least through its clip (the chain can curl round the head and pass near E before it
      // ends); after that, trim only the tail points that sit around the tube's entry point E.
      var ca = ch.anchors.chainClip, ci = 2, cd = Infinity, best = route.length - 1, bd = Infinity, i, d;
      if (ca) for (i = 2; i < route.length; i++) { d = route[i].distanceTo(ca); if (d < cd) { cd = d; ci = i; } }
      for (i = ci + 1; i < route.length; i++) {
        d = route[i].distanceTo(E);
        if (d < bd) { bd = d; best = i; }
      }
      var end = best;
      while (end > ci + 1 && route[end].distanceTo(E) < 38) end--;
      var pts = [];
      for (i = 0; i <= end; i++) pts.push(route[i].clone());
      pts.push(E, tt);
      setTube('tubeInternal', pts);
    }

    function routeTubes(which) {
      if (!which || which === 'all' || which === 'ext') routeExternal();
      if (!which || which === 'all' || which === 'int') routeInternal();
    }

    function setTubeState(s) {
      var ext = false, int = false;
      if (s.amsPull != null && s.amsPull !== tstate.amsPull) { tstate.amsPull = s.amsPull; ext = true; }
      if (s.bracketPull != null && s.bracketPull !== tstate.bracketPull) { tstate.bracketPull = s.bracketPull; ext = true; }
      if (s.lift != null && s.lift !== tstate.lift) {
        tstate.lift = s.lift;
        if (th.parts.internalTube) th.parts.internalTube.position.y = s.lift;
        int = true;
      }
      if (ext) routeExternal();
      if (int) { root.updateMatrixWorld(true); routeInternal(); }
      return ext || int;
    }

    /* ------------------------------------------------------------ lookup */
    function splitSpec(spec) {
      var i = spec.indexOf('.');
      return i < 0 ? [spec, ''] : [spec.slice(0, i), spec.slice(i + 1)];
    }
    function part(spec) {
      if (!spec || typeof spec !== 'string') return null;
      var s = splitSpec(spec), mod = s[0], key = s[1];
      if (mod === 'tubes') return tubeParts[key] || null;
      return (MODS[mod] && MODS[mod].parts[key]) || null;
    }
    function poseMatrix() { pose.updateWorldMatrix(true, false); return pose.matrixWorld; }
    function toWorld(p) { return p.applyMatrix4(poseMatrix()); }
    function dirToWorld(d) { return d.transformDirection(poseMatrix()); }
    // raw anchor in the rest frame (no pose), with the head offset for toolhead points
    function restAnchor(spec) {
      if (!spec) return null;
      if (spec.isVector3) return spec.clone();
      if (Array.isArray(spec)) return V(+spec[0], +spec[1], +spec[2]);
      if (typeof spec !== 'string') return null;
      var bits = spec.split('.');
      var mod = bits[0], key = bits[1], idx = bits.length > 2 ? +bits[2] : null;
      var src = mod === 'tubes' ? tubeAnchors : (MODS[mod] && MODS[mod].anchors);
      if (!src) return null;
      var a = src[key];
      if (Array.isArray(a)) a = a[idx == null ? 0 : idx];
      if (!a || !a.isVector3) return null;
      var p = a.clone();
      if (mod === 'toolhead' && !DIRECTIONS[key]) p.add(headOff);
      return p;
    }
    function anchor(spec) {
      var p = restAnchor(spec);
      if (!p) return null;
      if (typeof spec === 'string' && DIRECTIONS[spec.split('.')[1]]) return dirToWorld(p);
      return toWorld(p);
    }

    // Matrices of every part at build time, so anchors can ride along with parts that move.
    var restInv = {}, restAnch = {};
    root.updateMatrixWorld(true);
    Object.keys(MODS).forEach(function (mod) {
      Object.keys(MODS[mod].parts).forEach(function (k) {
        var o = MODS[mod].parts[k];
        if (o && o.matrixWorld) restInv[mod + '.' + k] = o.matrixWorld.clone().invert();
        var a = MODS[mod].anchors[k];
        if (a && a.isVector3) restAnch[mod + '.' + k] = a.clone();
      });
    });
    function follow(anchorSpec, partSpec) {
      var o = part(partSpec), inv = restInv[partSpec];
      var bits = anchorSpec.split('.');
      var a = restAnch[anchorSpec];
      if (!a) {
        var src = MODS[bits[0]] && MODS[bits[0]].anchors;
        a = src && src[bits[1]];
        if (Array.isArray(a)) a = a[bits.length > 2 ? +bits[2] : 0];
      }
      if (!o || !inv || !a || !a.isVector3) return anchor(anchorSpec);
      o.updateWorldMatrix(true, false);
      return a.clone().applyMatrix4(inv).applyMatrix4(o.matrixWorld);
    }
    var box = new THREE.Box3(), tmpBox = new THREE.Box3();
    function visibleBox(obj, target) {
      target = target || new THREE.Box3();
      target.makeEmpty();
      if (!obj) return target;
      obj.updateWorldMatrix(true, true);
      obj.traverseVisible(function (o) {
        if (!o.isMesh || o.userData.isGhost || o.userData.isEdge) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        tmpBox.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
        target.union(tmpBox);
      });
      return target;
    }
    // Live world position for a spec: anchor riding with the part of the same name, else anchor, else part centre.
    function locate(spec) {
      if (!spec) return null;
      if (spec.isVector3 || Array.isArray(spec)) return anchor(spec);
      if (typeof spec !== 'string') return null;
      if (restAnch[spec] && restInv[spec]) return follow(spec, spec);
      var a = anchor(spec);
      if (a) return a;
      var o = part(spec);
      if (!o) return null;
      visibleBox(o, box);
      if (box.isEmpty()) { o.updateWorldMatrix(true, false); return o.getWorldPosition(V()); }
      return box.getCenter(V());
    }

    /* ------------------------------------------------------------ head */
    function setHead(X, Y) {
      X = Math.max(0, Math.min(256, +X || 0));
      Y = Math.max(0, Math.min(252, +Y || 0));
      headXY = [X, Y];
      var x = X - 128, z = 128 - Y;
      headOff.set(x - HOME.x, 0, z - HOME.z);
      th.group.position.set(x, HOME.y, z);
      if (typeof ch.setHead === 'function') ch.setHead(x, z);
      root.updateMatrixWorld(true);
      routeInternal();
      return { x: x, y: HOME.y, z: z };
    }
    function headSpec(v) {
      if (Array.isArray(v) && v.length >= 2) return [+v[0], +v[1]];
      return P.HEAD_POSITIONS[v] || P.HEAD_POSITIONS.centre;
    }

    /* ------------------------------------------------------------ pose, AMS, bed */
    // Printer tipped onto its LEFT side (the -X panel down, the bottom facing +X) for bottom access.
    var sideOffset = (function () {
      var b = visibleBox(ch.group, new THREE.Box3());
      // rotation about Z by +90 deg maps (x, y) -> (-y, x)
      var minX = -b.max.y, maxX = -b.min.y, minY = b.min.x;
      return V(-(minX + maxX) / 2, -minY, 0);
    })();
    var poseName = 'upright';
    function setPose(p) {
      p = p === 'side' ? 'side' : 'upright';
      if (p === poseName) return false;
      poseName = p;
      if (p === 'side') { pose.rotation.set(0, 0, Math.PI / 2); pose.position.copy(sideOffset); }
      else { pose.rotation.set(0, 0, 0); pose.position.set(0, 0, 0); }
      root.updateMatrixWorld(true);
      return true;
    }
    function setAms(kind) {
      if (kind !== 'amsht' && kind !== 'none') kind = 'ams2pro';
      if (poseName === 'side') kind = 'none';     // nobody tips the printer over with a unit on top
      if (kind === 'ams2pro' && !am) kind = 'none';
      if (kind === 'amsht' && !ht) kind = 'none';
      var changed = kind !== amsKind;
      amsKind = kind;
      if (am && am.group) am.group.visible = kind === 'ams2pro';
      if (ht && ht.group) ht.group.visible = kind === 'amsht';
      return changed;
    }
    function setBed(v) {
      var y = typeof v === 'number' ? v : P.BED_HEIGHTS[v];
      if (y == null || isNaN(y)) y = P.BED_HEIGHTS.mid;
      if (typeof ch.setBedHeight === 'function') ch.setBedHeight(Math.max(60, Math.min(326, y)));
    }

    /* ------------------------------------------------------------ fallbacks for keys no module owns yet */
    var coverRest = th.parts.frontCover ? { p: th.parts.frontCover.position.clone(), r: th.parts.frontCover.rotation.clone() } : null;
    function vis(o, on) { if (o) o.visible = !!on; }
    // per module: used only for the keys that module does not handle itself (no applyState, or not in its stateKeys)
    var FALLBACK = {
      chassis: {
        door: function (v) { if (typeof ch.setDoorOpen === 'function') ch.setDoorOpen(v === 'open' ? 1 : 0); },
        topLid: function (v) { vis(ch.parts.topLid, v !== 'off'); },
        plate: function (v) { vis(ch.parts.plate, v !== 'off'); },
        rearPanel: function (v) { vis(ch.parts.rearPanel, v !== 'off'); },
        sidePanel: function (v) { vis(ch.parts.sidePanel, v !== 'off'); }
      },
      toolhead: {
        frontCover: function (v) {
          var fc = th.parts.frontCover;
          if (!fc || !coverRest) return;
          fc.visible = v !== 'off';
          // 'hanging': moved to the right of the head and hooked over the upper X rod (v2 pose, cable attached)
          if (v === 'hanging') { fc.position.set(coverRest.p.x + 68, coverRest.p.y - 15, coverRest.p.z - 36.5); fc.rotation.set(coverRest.r.x + 0.06, coverRest.r.y, coverRest.r.z); }
          else { fc.position.copy(coverRest.p); fc.rotation.copy(coverRest.r); }
          if (th.parts.coverCable && th.parts.coverCable.userData.follow) th.parts.coverCable.userData.follow();
          if (th.parts.coverCable) th.parts.coverCable.visible = v !== 'off';
        },
        housing: function (v) { vis(th.parts.middleFrame, v !== 'off'); vis(th.parts.rearCover, v !== 'off'); },
        sock: function (v) { vis(th.parts.sock, v !== 'off'); },
        smallCover: function (v) { vis(th.parts.extruderSmallCover, v !== 'off'); },
        toolheadTube: function (v) { if (th.parts.internalTube) th.parts.internalTube.position.y = v === 'out' ? 15 : 0; },
        extruder: function (v) { vis(th.parts.extruderBlock, v !== 'off'); }
      },
      ams: {
        amsLid: function (v) {
          if (am.api && am.api.openLid) am.api.openLid(v === 'open' ? 1 : 0);
          else if (am.parts.lid) am.parts.lid.rotation.x = v === 'open' ? -1.85 : 0;
        }
      },
      accessories: {
        externalSpool: function (v) { vis(acc.parts.externalSpool || acc.parts.spoolHolder, v === 'on'); },
        usbDrive: function (v) { vis(acc.parts.usbDrive, v === 'in'); },
        e1: function (v) { vis(acc.parts.e1, v === 'on'); },
        exhaustFan: function (v) { vis(acc.parts.exhaustFan, v === 'on'); }
      }
    };

    /* ------------------------------------------------------------ state */
    var cur = {};
    function clone(o) { var r = {}; for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) r[k] = o[k]; return r; }
    function merged(s) {
      var r = clone(P.DEFAULT_STATE);
      if (s && typeof s === 'object') for (var k in s) if (Object.prototype.hasOwnProperty.call(s, k) && s[k] != null) r[k] = s[k];
      return r;
    }
    function handles(m, k) {
      return typeof m.applyState === 'function' && (!Array.isArray(m.stateKeys) || m.stateKeys.indexOf(k) >= 0);
    }
    function applyState(s) {
      var st = merged(s);
      var prevHead = String(headXY), prevAms = amsKind, prevExt = cur.externalSpool;
      cur = st;
      var poseChanged = setPose(st.printerPose);
      var amsChanged = setAms(st.ams);
      var h = headSpec(st.head);
      if (String(h) !== prevHead) setHead(h[0], h[1]);
      setBed(st.bed);
      // module keys: each module gets the keys it lists in stateKeys
      Object.keys(MODS).forEach(function (name) {
        var m = MODS[name];
        if (typeof m.applyState !== 'function') return;
        var sub;
        if (Array.isArray(m.stateKeys)) {
          sub = {};
          m.stateKeys.forEach(function (k) { if (k in st) sub[k] = st[k]; });
          if (!Object.keys(sub).length) return;
        } else sub = clone(st);     // no stateKeys: the module ignores what it doesn't own (contract)
        try { m.applyState(sub); } catch (e) { warn('applyState failed in ' + name, e); }
      });
      Object.keys(FALLBACK).forEach(function (name) {
        var m = MODS[name];
        if (!m) return;
        Object.keys(FALLBACK[name]).forEach(function (k) {
          if (!(k in st) || handles(m, k)) return;
          try { FALLBACK[name][k](st[k]); } catch (e) { warn('fallback ' + name + '.' + k + ' failed', e); }
        });
      });
      root.updateMatrixWorld(true);
      // tubes follow what moved: the active unit's outlet, the toolhead tube lift
      var lift = th.parts.internalTube ? th.parts.internalTube.position.y : 0;
      var liftChanged = Math.abs(lift - tstate.lift) > 1e-6;
      tstate.lift = lift;
      if (amsChanged || prevAms !== amsKind || prevExt !== st.externalSpool || poseChanged) routeExternal();
      if (liftChanged || poseChanged) routeInternal();
      // rear panel off: the buffer and the PTFE bracket come off with it, so the tubes to them go too
      // (otherwise they end in mid-air where the buffer was)
      var rearOn = st.rearPanel !== 'off';
      if (tubeParts.tubeAmsBuffer) tubeParts.tubeAmsBuffer.visible = rearOn && amsTubeOk;
      if (tubeParts.tubeBufferBracket) tubeParts.tubeBufferBracket.visible = rearOn;
      root.updateMatrixWorld(true);
      return st;
    }

    /* ------------------------------------------------------------ route */
    function findMesh(obj, pred) {
      var r = null;
      if (obj) obj.traverse(function (o) { if (!r && o.isMesh && pred(o)) r = o; });
      return r;
    }
    function isTube(o) { return o.geometry && o.geometry.type === 'TubeGeometry' && o.geometry.parameters && o.geometry.parameters.path; }
    var poseInv = new THREE.Matrix4(), mtmp = new THREE.Matrix4();
    function samplePath(mesh, n) {
      if (!mesh) return [];
      mesh.updateWorldMatrix(true, false);
      mtmp.multiplyMatrices(poseInv, mesh.matrixWorld);       // rest frame
      var path = mesh.geometry.parameters.path, out = [];
      for (var i = 0; i <= n; i++) out.push(path.getPointAt(i / n, new THREE.Vector3()).applyMatrix4(mtmp));
      return out;
    }
    function sampleCurve(c, n) {
      var out = [];
      if (!c) return out;
      for (var i = 0; i <= n; i++) out.push(c.getPointAt(i / n, new THREE.Vector3()));
      return out;
    }
    function orient(pts, start) {
      if (start && pts.length > 1 && pts[0].distanceTo(start) > pts[pts.length - 1].distanceTo(start)) pts.reverse();
      return pts;
    }

    function buildRoute() {
      root.updateMatrixWorld(true);
      poseInv.copy(poseMatrix()).invert();
      var R = [], marks = {};
      function push(arr) {
        arr.forEach(function (p) {
          if (p && p.isVector3 && (!R.length || R[R.length - 1].distanceToSquared(p) > 0.04)) R.push(p.clone());
        });
      }
      function mark(name) { marks[name] = R.length ? R.length - 1 : 0; }
      var C = ch.anchors, T = th.anchors;
      var h = function (p) { return p ? p.clone().add(headOff) : null; };
      if (amsKind === 'ams2pro' && am) {
        var A = am.anchors;
        mark('spool');
        push(orient(samplePath(findMesh(am.parts.strand3, isTube), 24), A.strandTop3));
        mark('feeder');
        push([A.strandTip3, A.tubeAtFeeder3]);
        mark('amsTube');
        push(orient(samplePath(findMesh(am.parts.internalTube3, isTube), 36), A.tubeAtFeeder3));
        mark('hub');
        push([A.tubeAtHub3, A.hub]);
        push(orient(samplePath(findMesh(am.parts.hub, function (o) { return o.name === 'hub_outletTube' && isTube(o); }), 10), A.hub));
      } else if (amsKind === 'amsht' && ht) {
        mark('spool');
        push([ht.anchors.spool, ht.anchors.feeder, ht.anchors.hub]);
      }
      if (amsKind !== 'none' && tubeParts.tubeAmsBuffer.visible) {
        mark('outlet');
        var unit = activeUnit();
        push([unit && unit.anchors.outlet]);
        push(sampleCurve(tubeCurves.tubeAmsBuffer, 70));
      } else if (tubeParts.tubeExternal.visible) {
        mark('outlet');
        push(sampleCurve(tubeCurves.tubeExternal, 40));
      }
      mark('buffer');
      if (C.bufferInlet && C.bufferOutlet) {
        push([C.bufferInlet, V((C.bufferInlet.x + C.bufferOutlet.x) / 2, (C.bufferInlet.y + C.bufferOutlet.y) / 2, C.bufferInlet.z), C.bufferOutlet]);
      }
      push(sampleCurve(tubeCurves.tubeBufferBracket, 50));
      mark('bracket');
      push([C.bracketOuter, C.bracketInner]);
      push(sampleCurve(tubeCurves.tubeInternal, 140));
      mark('toolheadTube');
      var tTube = findMesh(th.parts.internalTube, function (o) { return o.name === 'internalTube_tube' && isTube(o); });
      push(orient(samplePath(tTube, 30), h(T.tubeTop)));
      mark('collar');
      push([h(T.collar), h(T.filamentSensor), T.driveGear ? h(V(T.nozzleTip.x, T.driveGear.y, T.nozzleTip.z)) : null, h(T.hotend), h(T.nozzleTip)]);
      mark('nozzle');
      var M = poseMatrix();
      R.forEach(function (p) { p.applyMatrix4(M); });
      var cum = [0];
      for (var i = 1; i < R.length; i++) cum.push(cum[i - 1] + R[i].distanceTo(R[i - 1]));
      var total = cum[cum.length - 1] || 1;
      function at(u, target) {
        target = target || V();
        if (!R.length) return target.set(0, 0, 0);
        var s = Math.max(0, Math.min(1, u)) * total;
        var lo = 0, hi = cum.length - 1;
        while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (cum[mid] < s) lo = mid; else hi = mid; }
        var seg = cum[hi] - cum[lo] || 1;
        return target.copy(R[lo]).lerp(R[hi] || R[lo], (s - cum[lo]) / seg);
      }
      return { points: R, cum: cum, total: total, marks: marks, at: at };
    }

    /* ------------------------------------------------------------ printing (engine/printsim.js)
     * A live print: while layer z prints, the plate top sits z mm under the nozzle tip, and the head follows the
     * toolpath in G-code XY. Prints hang on the plate group (local frame: x right, y up, z to the front, origin =
     * centre of the plate surface), so they ride with the bed. */
    var printer = {
      volume: [256, 256, 256],
      parent: ch.parts.plate || null,
      nozzle: th.parts.nozzleTip || null,               // rides with the head; the exploded view keeps the print under it
      nozzleY: HOME.y,
      toPlate: function (X, Y) { return { x: X - 128, z: 128 - Y }; },
      setHead: setHead,
      setZ: function (z) { if (typeof ch.setBedHeight === 'function') ch.setBedHeight(HOME.y - Math.max(0, +z || 0)); },
      setBedTop: function (y) { if (typeof ch.setBedHeight === 'function') ch.setBedHeight(+y); },
      bedTop: function () { return ch.anchors.bedCentre ? ch.anchors.bedCentre.y : P.BED_HEIGHTS.mid; },
      head: function () { return headXY.slice(); },
      park: P.HEAD_POSITIONS.park.slice(),
      wipe: [[50, 252], [100, 252]],
      // where the head may go while it prints (G-code X0, X1, Y0, Y1): left of X 220, where the cable chain swaps to
      // the shape it has by the right wall (chassis.js, L.chainShapes.seamX)
      reach: [0, 216, 0, 252],
      door: function (t) { if (typeof ch.setDoorOpen === 'function') ch.setDoorOpen(t); }
    };

    routeTubes();
    root.updateMatrixWorld(true);
    var world = {
      root: root, pose: pose, chassis: ch, toolhead: th, ams: am, amsht: ht, accessories: acc, modules: MODS,
      tubes: { group: tubesGroup, parts: tubeParts, anchors: tubeAnchors, curves: tubeCurves, info: tubeInfo },
      routeTubes: routeTubes, setTubeState: setTubeState, tubeState: tstate,
      setHead: setHead, headOffset: function () { return headOff.clone(); }, headXY: function () { return headXY.slice(); },
      part: part, anchor: anchor, restAnchor: restAnchor, locate: locate, follow: follow, visibleBox: visibleBox,
      toWorld: toWorld, dirToWorld: dirToWorld, buildRoute: buildRoute, home: HOME.clone(),
      applyState: applyState, state: function () { return clone(cur); }, defaults: clone(P.DEFAULT_STATE),
      poseName: function () { return poseName; }, amsKind: function () { return amsKind; },
      printer: printer
    };
    applyState(P.DEFAULT_STATE);
    return world;
  };
})();
