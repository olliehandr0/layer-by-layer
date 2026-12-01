/*
 * P2S Fix-It Guide (unofficial community model, MIT): TOOLHEAD module. three.js r128, plain script.
 *
 * Units: millimetres. World axes: +X = right when facing the printer front, +Y = up,
 * +Z = toward the viewer (front). Floor at y = 0.
 *
 * The toolhead is built parked at the FRONT-CENTRE (G-code X128 Y15) with the NOZZLE TIP at
 * world (0, 330, 113). Everything is built in a head-local frame whose origin is the nozzle
 * tip; the returned group is positioned at (0, 330, 113). Anchors are in that rest frame
 * (head-local + (0, 330, 113)), as in v2; assemble.js adds the head offset and the pose.
 *
 * API (CONTRACT section 4/5):
 *   var th = window.PrinterModel.buildToolhead(THREE, opts);
 *   th.group, th.parts[key], th.anchors[key]
 *   th.applyState({frontCover, housing, hotend, sock, smallCover, toolheadTube, cutter, extruder})
 *       Only the keys present are applied; others are left alone. Idempotent and instant.
 *       Anchors of parts that move (front cover, hotend, cutter, extruder...) are updated IN PLACE,
 *       so th.anchors.nozzleTip etc. always give the current position. th.restAnchors keeps the
 *       build-time copies. Exception: tubeTop / tubeBottom stay at rest (assemble adds the lift
 *       it reads from parts.internalTube.position.y).
 *   th.stateKeys, th.stateValues, th.state()
 *   th.optionalParts: parts that are hidden by default (props, tools, the inlet plug, ...)
 *   th.tools = { parts, anchors }: the hand tools, also reachable as toolhead.tool* parts
 *   th.parts.frontCover.userData.setOpen(t)   (v2 setter, kept)
 *   th.parts.coverCable.userData.follow()     (v2 setter, kept)
 *
 * Shape sources. Existing shapes: fitted in v2 to measurements of a production P2S and Bambu's P2S wiki pages.
 * New parts in v3 follow the text of these official pages (read as text, no images used):
 *   [HS] https://wiki.bambulab.com/en/p2s/maintenance/replace-hotend-and-silicone-sock
 *   [HA] https://wiki.bambulab.com/en/p2s/maintenance/replace-hotend-heating-assembly-and-cooling-fan
 *   [TH] https://wiki.bambulab.com/en/p2s/maintenance/replace-th-boards-and-fpc-cable
 *   [ES] https://wiki.bambulab.com/en/p2s/maintenance/replace-eddy-sensor
 *   [EA] https://wiki.bambulab.com/en/p2s/maintenance/adjust-the-eddy-sensor
 *   [EX] https://wiki.bambulab.com/en/p2s/maintenance/replace-extruder-components
 *   [EC] https://wiki.bambulab.com/en/p2s/maintenance/extruder-cleaning-guide
 *   [CL] https://wiki.bambulab.com/en/p2s/maintenance/replace-filament-cutter-lever
 *   [HO] https://wiki.bambulab.com/en/p2s/maintenance/replace-toolhead-housing
 *   [MO] https://wiki.bambulab.com/en/p2s/maintenance/replace-3508-extruder-servo-motor
 * Those pages give the parts, their order and what holds them; exact positions are
 * APPROXIMATE unless a comment says otherwise. No Bambu logos, wordmarks or label replicas.
 *
 * Notable facts baked in:
 *  - the filament path is vertical: collar, sensor, drive gear and nozzle share x = 0, z = 113;
 *    the housing is offset ~8 mm to the RIGHT of the nozzle.
 *  - light-grey magnetic front cover with a big round 5815 blower; a dark lower band (part of the
 *    cover) with nozzle notch + air-duct slot at the front.
 *  - grey middle frame (inverted U, top window, cable-chain hole at the rear-left), perforated rear
 *    cover; the X rods pass through the frame/rear-cover seam.
 *  - stack under the extruder [ES][EA][HA]: extruder -> eddy sensor plate -> silver heating base
 *    (three screws, hotend clip) -> hotend pushed up into it from below. Clip = hinged metal plate
 *    on the LEFT + wire bail with a ring on the RIGHT ("release the right side first, then the
 *    left plate" [HS]). The ceramic heater sits at the bottom of the base, inside the sock.
 */
(function () {
  'use strict';
  var W = (typeof window !== 'undefined') ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  W.PrinterModel = W.PrinterModel || {};

  W.PrinterModel.buildToolhead = function (THREE, opts) {
    THREE = THREE || W.THREE;
    opts = opts || {};
    var PI = Math.PI, HALF = Math.PI / 2;
    var HAS_DOM = typeof document !== 'undefined' && typeof document.createElement === 'function';

    function V(x, y, z) { return new THREE.Vector3(x, y, z); }
    function V2(x, y) { return new THREE.Vector2(x, y); }

    /* ================================================================ layout */
    // Head-local frame: origin = nozzle tip, axes = world axes.
    var NOZZLE_WORLD = V(0, 330, 113);
    var L = {
      xc: 8,            // housing centre x (nozzle sits ~8 mm left of the housing centre)
      xl: -23, xr: 39,  // housing sides (62 mm wide)
      yt: 116,          // housing top (world 446)
      zf: 38,           // front-cover face (world 151)
      zb: -58,          // rear-cover back face (world 55)
      zSeamF: 4,        // front cover / middle frame seam on the sides
      zRod: -36.5,      // X rods (world z 76.5) = middle frame / rear cover seam
      yRodLo: 42, yRodHi: 96,   // X rods (world y 372 / 426), measured from wiki front views
      rodCut: 6.6,
      win: { x0: -14, x1: 30, z0: -8, z1: 9.5 },  // top window in the middle frame (front edge = cover lip)
      chain: { x: -6, z: -25, r: 6.3 },           // cable-chain hole (rear-left of the top)
      fan: { x: 7.5, y: 57.6, rFace: 25.5, rCore: 23.5 },
      collarTop: 101.7, extTop: 97.3
    };

    /* ============================================================ materials */
    var C = {
      cover: 0xc6c9cb, frame: 0xb2b6b9, rear: 0xa9adb1, band: 0x55595d, bandLow: 0x6e7276,
      duct: 0x131416, blade: 0x0f1011, hub: 0x2c2f32, fanBack: 0x1b1d1f, backPanel: 0x3a3d41,
      black: 0x1c1d1f, blackSoft: 0x232427, carriage: 0x222427, sideGrey: 0x6b6f73, sideSilver: 0xaeb2b5,
      collar: 0x17181a, collarLip: 0x0d0e0f, socket: 0x050505,
      tube: 0xa3b1bd, pcb: 0x24452c, gold: 0xc9a54a, lever: 0xb7babc, leverGroove: 0x8d9193,
      gear: 0xe7b21f, steel: 0xb3b7bb, brass: 0xc99b45, sock: 0x151515, heatsink: 0x1a1b1d,
      white: 0xeceae4, wire: 0x101010, magnet: 0xa8adb2, led: 0xff9a1f, filament: 0x1a1a1a,
      alu: 0xc9cdd1, ceramic: 0xe9e6dc, copper: 0xb8733a, pla: 0xe8e2d6, red: 0xc62828,
      thPcb: 0x1f5a34, conn: 0xf1efe8, foam: 0x3b3d40, blade2: 0xd9dde0, hexKey: 0x2b2d30
    };
    // Every call returns a NEW material, so each mesh/part can be highlighted on its own.
    function M(color, rough, metal, extra) {
      var p = { color: color, roughness: rough === undefined ? 0.6 : rough, metalness: metal || 0 };
      if (extra) { for (var k in extra) { if (Object.prototype.hasOwnProperty.call(extra, k)) p[k] = extra[k]; } }
      return new THREE.MeshStandardMaterial(p);
    }
    function ALU() { return M(C.alu, 0.36, 0.75); }
    // depth bias for thin details sitting on (or a hair above) another surface: they win the depth test
    // instead of flickering against it (z-fighting)
    function PO(extra) {
      var p = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 };
      if (extra) { for (var k in extra) { if (Object.prototype.hasOwnProperty.call(extra, k)) p[k] = extra[k]; } }
      return p;
    }

    /* ======================================================== mesh helpers */
    function mk(geom, mat, name, parent, x, y, z) {
      var m = new THREE.Mesh(geom, mat);
      m.name = name;
      if (x !== undefined) m.position.set(x, y, z);
      if (parent) parent.add(m);
      return m;
    }
    function grp(name, parent) {
      var g = new THREE.Group();
      g.name = name;
      if (parent) parent.add(g);
      return g;
    }
    // a group placed at a pivot whose inner group cancels the offset: children keep head-local
    // coordinates, and rotating the outer group turns them about the pivot.
    function pivotGroup(name, parent, pivot) {
      var outer = grp(name, parent);
      outer.position.copy(pivot);
      var inner = grp(name + '_inner', outer);
      inner.position.set(-pivot.x, -pivot.y, -pivot.z);
      return { outer: outer, inner: inner, pivot: pivot.clone() };
    }

    /* ---- 2-D point lists (CCW unless noted; Extrude fixes winding anyway) ---- */
    function arcPts(cx, cy, r, a0, a1, n) {
      var p = [];
      for (var i = 0; i <= n; i++) {
        var a = a0 + (a1 - a0) * i / n;
        p.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
      return p;
    }
    // rounded rectangle, r = number or [bottomLeft, bottomRight, topRight, topLeft]
    function rrPts(x0, y0, x1, y1, r, seg) {
      var R = Array.isArray(r) ? r : [r, r, r, r];
      seg = seg || 6;
      var p = [];
      function corner(cx, cy, rad, a0) {
        if (rad <= 0) { p.push([cx, cy]); return; }
        p.push.apply(p, arcPts(cx, cy, rad, a0, a0 + HALF, seg));
      }
      corner(x1 - R[1], y0 + R[1], R[1], -HALF);
      corner(x1 - R[2], y1 - R[2], R[2], 0);
      corner(x0 + R[3], y1 - R[3], R[3], HALF);
      corner(x0 + R[0], y0 + R[0], R[0], PI);
      return p;
    }
    function circlePts(cx, cy, r, n) { var p = arcPts(cx, cy, r, 0, 2 * PI, n); p.pop(); return p; }
    function capsulePts(x1, y1, x2, y2, r, seg) {
      var a = Math.atan2(y2 - y1, x2 - x1);
      seg = seg || 8;
      return arcPts(x2, y2, r, a - HALF, a + HALF, seg).concat(arcPts(x1, y1, r, a + HALF, a + 3 * HALF, seg));
    }
    function stadiumPts(cx, cy, len, w, ang, seg) {
      var h = Math.max(0, len / 2 - w / 2), dx = Math.cos(ang) * h, dy = Math.sin(ang) * h;
      return capsulePts(cx - dx, cy - dy, cx + dx, cy + dy, w / 2, seg || 6);
    }
    function annSectorPts(cx, cy, r0, r1, a0, a1, n) {
      return arcPts(cx, cy, r1, a0, a1, n).concat(arcPts(cx, cy, r0, a1, a0, n));
    }

    /* ---- smooth normals with a crease angle (Extrude output is flat-shaded) ---- */
    function crease(g, deg) {
      if (g.index) return g;
      var p = g.attributes.position.array, n = p.length / 3, tri = n / 3;
      var fn = new Float32Array(n * 3);
      var a = V(), b = V(), c = V(), ab = V(), ac = V();
      for (var t = 0; t < tri; t++) {
        var i = t * 9;
        a.set(p[i], p[i + 1], p[i + 2]); b.set(p[i + 3], p[i + 4], p[i + 5]); c.set(p[i + 6], p[i + 7], p[i + 8]);
        ab.subVectors(b, a); ac.subVectors(c, a); ab.cross(ac);
        for (var k = 0; k < 3; k++) { var o = (t * 3 + k) * 3; fn[o] = ab.x; fn[o + 1] = ab.y; fn[o + 2] = ab.z; }
      }
      var buckets = {};
      for (var v = 0; v < n; v++) {
        var key = Math.round(p[v * 3] * 200) + ',' + Math.round(p[v * 3 + 1] * 200) + ',' + Math.round(p[v * 3 + 2] * 200);
        (buckets[key] || (buckets[key] = [])).push(v);
      }
      var cosT = Math.cos(deg * PI / 180), out = new Float32Array(n * 3);
      Object.keys(buckets).forEach(function (kk) {
        var list = buckets[kk];
        for (var x = 0; x < list.length; x++) {
          var vi = list[x] * 3, nx = fn[vi], ny = fn[vi + 1], nz = fn[vi + 2];
          var l1 = Math.sqrt(nx * nx + ny * ny + nz * nz);
          if (l1 === 0) { out[vi + 1] = 1; continue; }
          var sx = 0, sy = 0, sz = 0;
          for (var y = 0; y < list.length; y++) {
            var vj = list[y] * 3, mx = fn[vj], my = fn[vj + 1], mz = fn[vj + 2];
            var l2 = Math.sqrt(mx * mx + my * my + mz * mz);
            if (l2 === 0) continue;
            if ((nx * mx + ny * my + nz * mz) / (l1 * l2) >= cosT) { sx += mx; sy += my; sz += mz; }
          }
          var l3 = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
          out[vi] = sx / l3; out[vi + 1] = sy / l3; out[vi + 2] = sz / l3;
        }
      });
      g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
      return g;
    }

    /*
     * Extrude an outline lying in one of the three axis planes, filling w0..w1 exactly
     * along the plane normal (bevel stays inside the outline thanks to bevelOffset = -bevel).
     *   'xy': points [x, y], extruded along z
     *   'zy': points [z, y], extruded along x
     *   'xz': points [x, z], extruded along y
     */
    function ext(plane, outer, holes, w0, w1, bevel, opt) {
      opt = opt || {};
      var map = plane === 'xy' ? function (q) { return V2(q[0], q[1]); }
        : plane === 'zy' ? function (q) { return V2(-q[0], q[1]); }
          : function (q) { return V2(q[0], -q[1]); };
      var shape = new THREE.Shape(outer.map(map));
      (holes || []).forEach(function (h) { shape.holes.push(new THREE.Path(h.map(map))); });
      var b = bevel || 0;
      var bt = opt.bevelThickness !== undefined ? opt.bevelThickness : b;
      if (b <= 0) bt = 0;
      var depth = Math.max(0.02, (w1 - w0) - 2 * bt);
      var g = new THREE.ExtrudeGeometry(shape, {
        depth: depth, steps: 1, curveSegments: 4,
        bevelEnabled: b > 0, bevelSize: b, bevelThickness: bt, bevelOffset: -b,
        bevelSegments: b > 0 ? (opt.bevelSegments || 3) : 0
      });
      g.translate(0, 0, w0 + bt);
      if (plane === 'zy') g.rotateY(HALF);        // (u,v,w) -> (w, v, -u)
      else if (plane === 'xz') g.rotateX(-HALF);  // (u,v,w) -> (u, w, -v)
      crease(g, opt.crease || 38);
      return g;
    }
    // rounded box from x0..x1, y0..y1, z0..z1 (vertical edges radius r, front/back edges bevel)
    function rbox(x0, x1, y0, y1, z0, z1, r) {
      r = Math.min(r || 0.5, (x1 - x0) / 2 - 0.01, (y1 - y0) / 2 - 0.01);
      var bev = Math.min(r * 0.7, (z1 - z0) / 2 - 0.01);
      return ext('xy', rrPts(x0, y0, x1, y1, r, 4), null, z0, z1, Math.max(0, bev));
    }
    // plain box from x0..x1, y0..y1, z0..z1 (cheap: 12 triangles)
    function bx(x0, x1, y0, y1, z0, z1) {
      var g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
      g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      return g;
    }
    // lathe around +Y from [[r, y], ...] (closed if last == first)
    function lathe(pts, seg) {
      var g = new THREE.LatheGeometry(pts.map(function (q) { return V2(Math.max(0, q[0]), q[1]); }), seg || 32);
      return crease(g.toNonIndexed(), 40);
    }
    function ringPts(r0, r1, y0, y1) { return [[r0, y0], [r1, y0], [r1, y1], [r0, y1], [r0, y0]]; }
    // orient a +Y-built geometry along an axis: 'x+', 'x-', 'y+', 'y-', 'z+', 'z-'
    function orient(g, axis) {
      if (axis === 'x+') g.rotateZ(-HALF);
      else if (axis === 'x-') g.rotateZ(HALF);
      else if (axis === 'y-') g.rotateX(PI);
      else if (axis === 'z+') g.rotateX(HALF);
      else if (axis === 'z-') g.rotateX(-HALF);
      return g;
    }
    // cylinder of radius r between two points (rod, pin, filament piece)
    function rod(a, b, r, seg) {
      var d = b.clone().sub(a), len = d.length();
      var g = new THREE.CylinderGeometry(r, r, len, seg || 12, 1);
      var q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize());
      g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q));   // r128: no applyQuaternion
      var c = a.clone().add(b).multiplyScalar(0.5);
      g.translate(c.x, c.y, c.z);
      return g;
    }
    // flat quad (double sided) from 4 points
    function quad(a, b, c, d) {
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([
        a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z], 3));
      g.computeVertexNormals();
      return g;
    }
    // concatenate non-indexed geometries (position + normal)
    function mergeGeo(list) {
      var n = 0, i, k;
      list.forEach(function (g) { n += g.attributes.position.count; });
      var P = new Float32Array(n * 3), N = new Float32Array(n * 3), off = 0;
      for (i = 0; i < list.length; i++) {
        var pa = list[i].attributes.position.array, na = list[i].attributes.normal.array;
        for (k = 0; k < pa.length; k++) { P[off + k] = pa[k]; N[off + k] = na[k]; }
        off += pa.length;
        list[i].dispose();
      }
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(P, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
      return g;
    }
    // round cable / wire along a smooth path
    function tubeGeo(pts, r, radial, segLen) {
      var curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      return new THREE.TubeGeometry(curve, Math.max(8, Math.round(curve.getLength() / (segLen || 1.6))), r, radial || 6, false);
    }
    // flat ribbon (FPC / flat cable) along a smooth path. o.widthDir: constant width direction
    // (thickness is perpendicular to it); o.normal: constant thickness direction (in-plane bends).
    function ribbonGeo(pts, width, thick, o) {
      var curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      var seg = Math.max(6, Math.round(curve.getLength() / 1.6));
      var P = [], idx = [], t = V(), w = V(), n = V(), i, k;
      for (i = 0; i <= seg; i++) {
        var c = curve.getPointAt(i / seg);
        curve.getTangentAt(i / seg, t);
        if (o.widthDir) { w.copy(o.widthDir); n.crossVectors(t, w).normalize(); w.crossVectors(n, t).normalize(); }
        else { n.copy(o.normal); w.crossVectors(t, n).normalize(); n.crossVectors(w, t).normalize(); }
        for (k = 0; k < 4; k++) {
          var sw = (k === 0 || k === 3) ? -1 : 1, sn = k < 2 ? -1 : 1;
          P.push(c.x + w.x * sw * width / 2 + n.x * sn * thick / 2,
            c.y + w.y * sw * width / 2 + n.y * sn * thick / 2,
            c.z + w.z * sw * width / 2 + n.z * sn * thick / 2);
        }
      }
      for (i = 0; i < seg; i++) for (k = 0; k < 4; k++) {
        var a = i * 4 + k, b = i * 4 + (k + 1) % 4;
        idx.push(a, b, b + 4, a, b + 4, a + 4);
      }
      var e = seg * 4;
      idx.push(0, 2, 1, 0, 3, 2, e, e + 1, e + 2, e, e + 2, e + 3);
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      g.setIndex(idx);
      return crease(g.toNonIndexed(), 50);
    }
    // coil spring along +Y (radius r, wire radius wr) from y0 to y1
    function helixGeo(r, wr, y0, y1, turns) {
      var pts = [], n = Math.round(turns * 14);
      for (var i = 0; i <= n; i++) {
        var a = i / n * turns * 2 * PI;
        pts.push(V(r * Math.cos(a), y0 + (y1 - y0) * i / n, r * Math.sin(a)));
      }
      return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n * 2, wr, 5, false);
    }
    // socket-head / pan-head screw: head at `pos`, pointing along axis (outward), radius r
    function screw(parent, name, pos, axis, r, h, color, metal) {
      var s = grp(name, parent);
      s.position.copy(pos);
      var head = lathe([[0, 0], [r, 0], [r, h * 0.7], [r * 0.85, h], [0, h]], 18);
      mk(orient(head, axis), M(color, 0.35, metal === undefined ? 0.85 : metal), name + '_head', s);
      var sock = new THREE.CylinderGeometry(r * 0.42, r * 0.42, h * 0.6, 6);
      sock.translate(0, h - h * 0.3 + 0.03, 0);
      mk(orient(sock, axis), M(C.socket, 0.9, 0, PO()), name + '_socket', s);
      return s;
    }

    /* ---- canvas decals (browser only) ---- */
    function canvasTex(w, h, draw) {
      if (!HAS_DOM) return null;
      try {
        var cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        var ctx = cv.getContext && cv.getContext('2d');
        if (!ctx) return null;
        draw(ctx, w, h);
        var t = new THREE.CanvasTexture(cv);
        t.anisotropy = 4;
        return t;
      } catch (e) { return null; }
    }
    function decal(parent, name, tex, w, h, pos, rotY, extra) {
      if (!tex) return null;
      var p = {
        map: tex, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
      };
      if (extra) { for (var k in extra) { if (Object.prototype.hasOwnProperty.call(extra, k)) p[k] = extra[k]; } }
      var m = mk(new THREE.PlaneGeometry(w, h), M(0xffffff, 0.6, 0, p), name, parent, pos.x, pos.y, pos.z);
      if (rotY) m.rotation.y = rotY;
      return m;
    }

    /* ================================================================ root */
    var group = new THREE.Group();
    group.name = 'toolhead';
    group.position.copy(NOZZLE_WORLD);
    var parts = {};
    function part(key, obj) { parts[key] = obj; return obj; }
    var optional = [];   // parts hidden by default (props, tools)
    function optionalPart(key, obj) { part(key, obj); obj.visible = false; obj.userData.optional = true; optional.push(key); return obj; }

    /* =========================================================== FRONT COVER
     * Pivot = top-rear edge of the cover (head-local (8, 116, 4)), so translating +z and
     * rotating about x reads as "pulled forward and hung".
     */
    var P_COVER = V(L.xc, L.yt, L.zSeamF);
    var frontCover = part('frontCover', grp('frontCover', group));
    frontCover.position.copy(P_COVER);
    var fc = grp('frontCover_inner', frontCover);
    fc.position.set(-P_COVER.x, -P_COVER.y, -P_COVER.z);

    // main shell: light-grey front block with the round blower opening (bevel flares the opening)
    var shellOutline = rrPts(L.xl, 29.4, L.xr, L.yt, [0.6, 0.6, 7, 7], 8);
    var fanHole = circlePts(L.fan.x, L.fan.y, L.fan.rCore, 56);
    mk(ext('xy', shellOutline, [fanHole], L.win.z1, L.zf, 2, { bevelThickness: 4.5, bevelSegments: 4 }),
      M(C.cover, 0.55, 0.05), 'frontCover_shell', fc);
    // rear block of the cover (z 4..14, i.e. it also swallows the shell's rear bevel so the
    // cover sides read as one surface); notched down in the middle under the top window
    var lowerOutline = [[-23.02, 23.4], [39.02, 23.4], [39.02, 108], [L.win.x1, 108], [L.win.x1, 96],
      [L.win.x0, 96], [L.win.x0, 108], [-23.02, 108]];
    mk(ext('xy', lowerOutline, [circlePts(L.fan.x, L.fan.y, L.fan.rCore, 56)], L.zSeamF, L.win.z1 + 4.5, 0),
      M(C.cover, 0.55, 0.05), 'frontCover_rear', fc);
    // dark inside of the cover seen through the front part of the top window
    mk(ext('xz', [[L.win.x0, L.zSeamF], [L.win.x1, L.zSeamF], [L.win.x1, L.win.z1 + 4.4], [L.win.x0, L.win.z1 + 4.4]], null, 96, 96.3, 0),
      M(C.backPanel, 0.85, 0), 'frontCover_innerTop', fc);
    // dark inner back panel (what you see when the cover hangs): magnets + cable grommet
    var backOutline = [[-20.9, 25.2], [36.9, 25.2], [36.9, 106.2], [31.8, 106.2], [31.8, 94.2],
      [-15.8, 94.2], [-15.8, 106.2], [-20.9, 106.2]];
    mk(ext('xy', backOutline, null, 3.55, 4.05, 0), M(C.backPanel, 0.8, 0), 'frontCover_backPanel', fc);
    // frontCoverMagnets: the eight round magnets, four down each side of the cover's back face,
    // that hold it on the middle frame [HO] ("secured to the Toolhead Middle Frame via magnets").
    var fcMag = part('frontCoverMagnets', grp('frontCoverMagnets', fc));
    [-19.6, 35.6].forEach(function (mx, si) {
      [40, 58, 76, 94].forEach(function (my, i) {
        mk(orient(lathe(ringPts(0, 2.3, 0, 1.0), 20), 'z-'), M(C.magnet, 0.3, 0.9),
          'frontCoverMagnets_' + (si ? 'R' : 'L') + (i + 1), fcMag, mx, my, 3.6);
      });
    });
    mk(orient(lathe(ringPts(1.0, 2.3, 0, 0.9), 20), 'z-'), M(C.black, 0.7, 0), 'frontCover_grommet', fc, 33, 103, 3.6);
    // partFanBack: back of the 5815 part-cooling blower as seen on the cover's inner face, with its
    // four mounting screws and its short cable to the grommet (approximate; [HO] says the blower is
    // part of the front cover assembly).
    var pfb = part('partFanBack', grp('partFanBack', fc));
    mk(new THREE.CircleGeometry(23.6, 40).rotateY(PI), M(0x2a2d30, 0.7, 0.05), 'partFanBack_plate', pfb, L.fan.x, L.fan.y, 3.2);
    [[-17.5, -17.5], [17.5, -17.5], [17.5, 17.5], [-17.5, 17.5]].forEach(function (o, i) {
      screw(pfb, 'partFanBack_screw' + (i + 1), V(L.fan.x + o[0], L.fan.y + o[1], 3.2), 'z-', 1.3, 0.8, C.black, 0.5);
    });
    mk(tubeGeo([V(L.fan.x + 21, L.fan.y + 10, 2.9), V(27, 85, 2.7), V(31.5, 97, 2.7), V(33, 102.4, 2.8)], 0.7, 5),
      M(C.wire, 0.5, 0), 'partFanBack_cable', pfb);

    /* ---- part-cooling blower (5815) seen through the round opening ---- */
    var fan = part('fan', grp('fan', fc));
    fan.position.set(L.fan.x, L.fan.y, 0);
    mk(new THREE.CircleGeometry(23.8, 48), M(C.fanBack, 0.8, 0), 'fan_housing', fan, 0, 0, 17.8);
    mk(new THREE.CircleGeometry(23.2, 48), M(C.blade, 0.7, 0), 'fan_impellerDisc', fan, 0, 0, 21.0);
    (function () {
      // 58 forward-curved impeller blades baked into one geometry (correct bounding boxes)
      var n = 58, list = [], o = new THREE.Object3D();
      for (var i = 0; i < n; i++) {
        var a = i / n * 2 * PI, bg = new THREE.BoxGeometry(0.75, 7.6, 11.5).toNonIndexed();
        o.position.set(Math.cos(a) * 19.2, Math.sin(a) * 19.2, 26.75);
        o.rotation.set(0, 0, a - HALF + 0.42);
        o.updateMatrix();
        bg.applyMatrix4(o.matrix);
        list.push(bg);
      }
      mk(mergeGeo(list), M(C.blade, 0.55, 0.05), 'fan_blades', fan);
    })();
    var hub = lathe([[0, 35.2], [6, 35.05], [10.5, 34.6], [13.6, 33.8], [14.9, 32.6], [15.2, 31.2], [15.2, 20.6], [0, 20.6]], 48);
    mk(orient(hub, 'z+'), M(C.hub, 0.45, 0.1), 'fan_hub', fan);
    mk(new THREE.CircleGeometry(0.55, 12), M(0x0a0a0a, 0.9, 0), 'fan_hubDot1', fan, -1.6, 3.2, 35.22);
    mk(new THREE.CircleGeometry(0.55, 12), M(0x0a0a0a, 0.9, 0), 'fan_hubDot2', fan, 0.4, -1.7, 35.22);

    /* ---- dark lower band (nozzle cover), part of the front cover. Plain: no logo. ---- */
    var band = part('logoBand', grp('logoBand', fc));
    // smooth rounded "chin": large bottom-front fillet on the sides, soft (bevelled) edges everywhere
    var BEV = { bevelThickness: 1.1, bevelSegments: 3 };
    var bandSide = [[-4, 6]].concat(arcPts(31.3, 13, 7, -HALF, 0, 8))
      .concat([[38.3, 19.6], [38.0, 19.9], [38.0, 29.4], [18, 29.4], [12, 23.4], [-4, 23.4]]);
    mk(ext('zy', bandSide, null, -23.3, -20.8, 1.8, BEV), M(C.band, 0.65, 0.05), 'logoBand_sideL', band);
    mk(ext('zy', bandSide, null, 36.8, 39.3, 1.8, BEV), M(C.band, 0.65, 0.05), 'logoBand_sideR', band);
    mk(ext('xy', rrPts(-23.0, 19.4, 39.0, 29.2, 0.3, 2), null, 35.3, 38.3, 1.6, BEV), M(C.band, 0.65, 0.05), 'logoBand_frontUpper', band);
    var bandLow = [[-23.0, 19.4]].concat(arcPts(-20.0, 9, 3, PI, 1.5 * PI, 4))
      .concat([[-11.6, 6]]).concat(arcPts(-9.1, 12.6, 2.5, PI, HALF, 4))
      .concat(arcPts(6.4, 12.6, 2.5, HALF, 0, 4)).concat([[8.9, 6], [19.7, 6]])
      .concat(arcPts(21.2, 13.6, 1.5, PI, HALF, 3)).concat(arcPts(25.0, 13.6, 1.5, HALF, 0, 3))
      .concat([[26.5, 7.1]]).concat(arcPts(36.0, 10.1, 3, -HALF, 0, 4)).concat([[39.0, 19.4]]);
    mk(ext('xy', bandLow, null, 35.0, 38.0, 1.6, BEV), M(C.band, 0.65, 0.05), 'logoBand_frontLower', band);   // same colour: the seam reads as a line
    [[-20.8, -11.6, 6], [8.9, 19.7, 6], [26.5, 36.8, 7.1]].forEach(function (f, i) {
      mk(ext('xz', rrPts(f[0], 16, f[1], 35.2, 0.4, 2), null, f[2], f[2] + 1.4, 0), M(C.band, 0.7, 0.05), 'logoBand_floor' + (i + 1), band);
    });

    /* ---- angular air-duct outlet (dark cavities behind the notches) ---- */
    var duct = part('ductSlot', grp('ductSlot', fc));
    var dmat = function () { return M(C.duct, 0.85, 0, PO({ side: THREE.DoubleSide })); };
    // second notch: ramp + back wall + side walls
    mk(quad(V(19.8, 15.0, 35.1), V(26.4, 15.0, 35.1), V(26.4, 19.2, 24), V(19.8, 19.2, 24)), dmat(), 'ductSlot_ramp2', duct);
    mk(quad(V(19.8, 7.4, 24), V(26.4, 7.4, 24), V(26.4, 19.2, 24), V(19.8, 19.2, 24)), dmat(), 'ductSlot_back2', duct);
    mk(quad(V(19.8, 7.4, 24), V(19.8, 19.2, 24), V(19.8, 15.0, 35.1), V(19.8, 7.4, 35.1)), dmat(), 'ductSlot_sideA2', duct);
    mk(quad(V(26.4, 7.4, 24), V(26.4, 19.2, 24), V(26.4, 15.0, 35.1), V(26.4, 7.4, 35.1)), dmat(), 'ductSlot_sideB2', duct);
    // nozzle notch: angled outlet ceiling aiming down/back at the nozzle + side walls
    mk(quad(V(-11.4, 15.0, 35.1), V(8.7, 15.0, 35.1), V(8.7, 21.5, 13.0), V(-11.4, 21.5, 13.0)), dmat(), 'ductSlot_rampN', duct);
    mk(quad(V(-11.4, 6.2, 35.1), V(-11.4, 15.0, 35.1), V(-11.4, 21.5, 13.0), V(-11.4, 6.2, 13.0)), dmat(), 'ductSlot_sideAN', duct);
    mk(quad(V(8.7, 6.2, 35.1), V(8.7, 15.0, 35.1), V(8.7, 21.5, 13.0), V(8.7, 6.2, 13.0)), dmat(), 'ductSlot_sideBN', duct);
    // outlet louvre lips (the "angular" slot edges)
    mk(ext('zy', [[29, 16.2], [35.1, 15.0], [35.1, 16.4], [29, 17.6]], null, 19.8, 26.4, 0), M(C.duct, 0.7, 0), 'ductSlot_lip2', duct);
    mk(ext('zy', [[27, 16.6], [35.1, 15.0], [35.1, 16.4], [27, 18.0]], null, -11.4, 8.7, 0), M(C.duct, 0.7, 0), 'ductSlot_lipN', duct);

    /* ========================================================== MIDDLE FRAME */
    var mf = part('middleFrame', grp('middleFrame', group));
    var shoulderL = annSectorPts(-16, 109, 4.5, 7, HALF, PI, 10);
    var shoulderR = annSectorPts(32, 109, 4.5, 7, 0, HALF, 10);
    mk(ext('xy', shoulderL, null, L.zRod, L.win.z1, 0.35), M(C.frame, 0.55, 0.05), 'middleFrame_shoulderL', mf);
    mk(ext('xy', shoulderR, null, L.zRod, L.win.z1, 0.35), M(C.frame, 0.55, 0.05), 'middleFrame_shoulderR', mf);
    var topOutline = [[-16, L.zRod], [32, L.zRod], [32, L.win.z1], [L.win.x1, L.win.z1]]
      .concat(arcPts(L.win.x1 - 2, L.win.z0 + 2, 2, 0, -HALF, 4))
      .concat(arcPts(L.win.x0 + 2, L.win.z0 + 2, 2, -HALF, -PI, 4))
      .concat([[L.win.x0, L.win.z1], [-16, L.win.z1]]);
    var topHoles = [
      circlePts(L.chain.x, L.chain.z, L.chain.r, 40),
      stadiumPts(-10, -13, 9, 2.2, 35 * PI / 180, 5),
      stadiumPts(5, -27, 8, 2, HALF, 5)
    ];
    mk(ext('xz', topOutline, topHoles, 113.5, L.yt, 0.4), M(C.frame, 0.55, 0.05), 'middleFrame_top', mf);
    // rear wall of the window with sloping ribs (left/centre part; the connector sits at the right)
    mk(rbox(L.win.x0, L.win.x1, 104, 113.6, -9.2, -8, 0.2), M(C.frame, 0.6, 0.05), 'middleFrame_ribWall', mf);
    mk(ext('xz', [[L.win.x0, -8], [15, -8], [15, -3.6], [L.win.x0, -3.6]], null, 107, 108, 0), M(C.frame, 0.6, 0.05), 'middleFrame_ribLedge', mf);
    [-10, -4.5, 1, 6.5, 12].forEach(function (rx, i) {
      mk(ext('zy', [[-8.3, 115.6], [-8.3, 108], [-3.6, 108]], null, rx - 0.55, rx + 0.55, 0), M(C.frame, 0.55, 0.05), 'middleFrame_rib' + (i + 1), mf);
    });
    // side plates with half-round cut-outs where the X rods pass (rear edge)
    // the light-grey side panels run down to y ~20 (photos), hiding the dark carriage behind them
    var mfSide = [[L.zSeamF, 20], [L.zSeamF, 109], [L.zRod, 109]]
      .concat(arcPts(L.zRod, L.yRodHi, L.rodCut, HALF, -HALF, 12))
      .concat(arcPts(L.zRod, L.yRodLo, L.rodCut, HALF, -HALF, 12))
      .concat([[L.zRod, 20]]);
    var leftSlot = rrPts(-14, 72, -11, 86, 1.4, 3);
    mk(ext('zy', mfSide, [leftSlot], L.xl, L.xl + 2.5, 0.5), M(C.frame, 0.55, 0.05), 'middleFrame_sideL', mf);
    var vents = [];
    for (var vc = 0; vc < 4; vc++) for (var vr = 0; vr < 7; vr++) vents.push(circlePts(-9 + vc * 3.2, 34.5 + vr * 3.2, 0.85, 8));
    mk(ext('zy', mfSide, vents, L.xr - 2.5, L.xr, 0.5, { bevelSegments: 1 }), M(C.frame, 0.55, 0.05), 'middleFrame_sideR', mf);
    // front corner bosses + screws (visible only with the front cover off, as in the wiki photos)
    [[-17.9, 110.6], [33.9, 110.6]].forEach(function (b, i) {
      mk(orient(lathe(ringPts(0, 3.1, L.win.z1 - 8, L.win.z1 - 0.3), 24), 'z+'), M(C.frame, 0.55, 0.05), 'middleFrame_boss' + (i + 1), mf, b[0], b[1], 0);
      screw(mf, 'middleFrame_screwFront' + (i + 1), V(b[0], b[1], L.win.z1 - 0.3), 'z+', 2.1, 1.1, C.steel);
    });
    // two screw heads low on each side, just above the panel's bottom edge (photos 230301 / 230048), + the top pair
    [[-16, 25], [-32, 25], [-18, 103]].forEach(function (s, i) {
      screw(mf, 'middleFrame_screwL' + (i + 1), V(L.xl, s[1], s[0]), 'x-', 1.9, 1.0, C.steel);
      screw(mf, 'middleFrame_screwR' + (i + 1), V(L.xr, s[1], s[0]), 'x+', 1.9, 1.0, C.steel);
    });
    // frameMagnets: the matching magnets on the middle frame's front edge, four per side, where the
    // front cover's magnets land [HO] ("central plastic housing with magnets"). Approximate spacing.
    var frMag = part('frameMagnets', grp('frameMagnets', mf));
    [-21.75, 37.75].forEach(function (mx, si) {
      [40, 58, 76, 94].forEach(function (my, i) {
        mk(orient(lathe(ringPts(0, 1.0, 0, 0.75), 14), 'z+'), M(C.magnet, 0.3, 0.9),
          'frameMagnets_' + (si ? 'R' : 'L') + (i + 1), frMag, mx, my, 3.6);
      });
    });

    /* ---- top window (opening) lining + rim: the part to highlight ---- */
    var topOpening = part('topOpening', grp('topOpening', group));
    var rim = [[L.win.x0 - 1.2, L.win.z1], [L.win.x0 - 1.2, L.win.z0 - 1.2], [L.win.x1 + 1.2, L.win.z0 - 1.2],
      [L.win.x1 + 1.2, L.win.z1], [L.win.x1, L.win.z1], [L.win.x1, L.win.z0], [L.win.x0, L.win.z0], [L.win.x0, L.win.z1]];
    mk(ext('xz', rim, null, L.yt, L.yt + 0.12, 0), M(C.frame, 0.5, 0.05, PO()), 'topOpening_rim', topOpening);
    mk(rbox(L.win.x0, L.win.x0 + 0.6, 108.5, L.yt, L.win.z0, L.win.z1, 0.1), M(C.frame, 0.6, 0.05), 'topOpening_wallL', topOpening);
    mk(rbox(L.win.x1 - 0.6, L.win.x1, 108.5, L.yt, L.win.z0, L.win.z1, 0.1), M(C.frame, 0.6, 0.05), 'topOpening_wallR', topOpening);
    mk(rbox(L.win.x0 + 0.6, L.win.x1 - 0.6, 113.4, L.yt, L.win.z0, L.win.z0 + 0.6, 0.1), M(C.frame, 0.6, 0.05), 'topOpening_wallRear', topOpening);

    /* ---- cable-chain mount (grommet in the round hole at the rear-left of the top) ---- */
    var chainMount = part('chainMount', grp('chainMount', group));
    mk(lathe([[4.6, 109], [6.3, 109], [6.3, 116.25], [5.8, 116.5], [4.6, 116.5], [4.6, 109]], 32), M(C.black, 0.7, 0), 'chainMount_grommet', chainMount, L.chain.x, 0, L.chain.z);
    mk(lathe(ringPts(0, 4.7, 109.3, 109.6), 24), M(0x0c0c0c, 0.9, 0), 'chainMount_floor', chainMount, L.chain.x, 0, L.chain.z);

    /* ============================================================= REAR COVER */
    var rc = part('rearCover', grp('rearCover', group));
    var zRT = -51;  // where the rounded top-rear edge starts
    mk(ext('xy', shoulderL, null, zRT, L.zRod + 0.3, 0.35), M(C.rear, 0.6, 0.05), 'rearCover_shoulderL', rc);
    mk(ext('xy', shoulderR, null, zRT, L.zRod + 0.3, 0.35), M(C.rear, 0.6, 0.05), 'rearCover_shoulderR', rc);
    mk(ext('xz', [[-16, zRT], [32, zRT], [32, L.zRod], [-16, L.zRod]], null, 113.5, L.yt, 0.3), M(C.rear, 0.6, 0.05), 'rearCover_top', rc);
    mk(ext('zy', annSectorPts(zRT, 109, 4.5, 7, HALF, PI, 10), null, -16, 32, 0), M(C.rear, 0.6, 0.05), 'rearCover_roundEdge', rc);
    [[-16, -HALF], [32, PI]].forEach(function (o, i) {
      mk(new THREE.SphereGeometry(7, 12, 8, o[1], HALF, 0, HALF), M(C.rear, 0.6, 0.05), 'rearCover_corner' + (i + 1), rc, o[0], 109, zRT);
    });
    var rcSide = [[-55.8, 20], [L.zRod, 20]]
      .concat(arcPts(L.zRod, L.yRodLo, L.rodCut, -HALF, -1.5 * PI, 12))
      .concat(arcPts(L.zRod, L.yRodHi, L.rodCut, -HALF, -1.5 * PI, 12))
      .concat([[L.zRod, 109], [-55.8, 109]]);
    mk(ext('zy', rcSide, null, L.xl, L.xl + 2.5, 0.5), M(C.rear, 0.6, 0.05), 'rearCover_sideL', rc);
    mk(ext('zy', rcSide, null, L.xr - 2.5, L.xr, 0.5), M(C.rear, 0.6, 0.05), 'rearCover_sideR', rc);
    var grid = [];
    for (var gc = 0; gc < 11; gc++) for (var gr = 0; gr < 12; gr++) grid.push(circlePts(-18.5 + gc * 5.3, 25 + gr * 4.7, 1.1, 8));
    mk(ext('xy', rrPts(L.xl, 21, L.xr, 109, [2, 2, 0, 0], 3), grid, L.zb, -55.5, 0.5, { bevelSegments: 1 }), M(C.rear, 0.6, 0.05), 'rearCover_back', rc);
    // four H1.5 screws [HO] "Remove the four screws": the upper pair was measured from photos; the
    // lower pair (index 2) mirrors the middle frame's low screws and is APPROXIMATE.
    [[-49, 103], [-49, 25]].forEach(function (s, i) {
      screw(rc, 'rearCover_screwL' + (i + 1), V(L.xl, s[1], s[0]), 'x-', 1.9, 1.0, C.steel);
      screw(rc, 'rearCover_screwR' + (i + 1), V(L.xr, s[1], s[0]), 'x+', 1.9, 1.0, C.steel);
    });

    /* ============================================================== CARRIAGE
     * Black inner structure: back plate, bearing housings around both X rods (rod seals
     * show in the side cut-outs), lower body around the hotend area.
     */
    var car = part('carriage', grp('carriage', group));
    mk(rbox(-20, 36, 20, 110, -14, -12, 1), M(C.carriage, 0.6, 0.1), 'carriage_backPlate', car);
    mk(rbox(-18, 34, 36, 104, -34, -14, 1.5), M(C.carriage, 0.6, 0.1), 'carriage_core', car);
    [L.yRodHi, L.yRodLo].forEach(function (ry, i) {
      var hous = new THREE.CylinderGeometry(8, 8, 56.8, 32);
      hous.rotateZ(HALF);
      mk(hous, M(C.carriage, 0.5, 0.2), 'carriage_bearingHousing' + (i ? 'Lo' : 'Hi'), car, L.xc, ry, L.zRod);
      mk(orient(lathe(ringPts(4.05, 6.5, 0, 2.6), 32), 'x-'), M(C.black, 0.5, 0.1), 'carriage_rodSealL' + (i ? 'Lo' : 'Hi'), car, -20.5, ry, L.zRod);
      mk(orient(lathe(ringPts(4.05, 6.5, 0, 2.6), 32), 'x+'), M(C.black, 0.5, 0.1), 'carriage_rodSealR' + (i ? 'Lo' : 'Hi'), car, 36.5, ry, L.zRod);
    });
    // raised + inset so nothing black shows below the grey side panels (y < 20) on either side
    mk(rbox(-18, 34, 21, 34, -54, -6, 1.5), M(C.carriage, 0.6, 0.1), 'carriage_lowerBody', car);
    // light silver block at the rear end of the dark band (photos: z -16..-8, y 2..21)
    mk(rbox(-23.2, -20.4, 2, 21, -16, -6, 0.8), M(C.sideSilver, 0.5, 0.05), 'carriage_lowerSideCoverL', car);
    screw(car, 'carriage_screw1', V(32.4, 74.9, -12), 'z+', 1.6, 0.9, C.black, 0.5);
    mk(orient(lathe(ringPts(1.0, 2.0, 0, 0.8), 20), 'z+'), M(C.steel, 0.3, 0.9), 'carriage_ring1', car, 32.7, 62.8, -12);
    mk(orient(lathe(ringPts(1.0, 2.0, 0, 0.8), 20), 'z+'), M(C.steel, 0.3, 0.9), 'carriage_ring2', car, -17.5, 71.4, -12);

    /* extruderMotor: X3508 servo motor in the carriage behind the extruder, two M2.5x5 screws, cable
     * to the left [MO]. Only its front face and pinion show, once the extruder is lifted off.
     * Position APPROXIMATE (pinion meshes with the yellow drive gear). */
    var mot = part('extruderMotor', grp('extruderMotor', group));
    var MOT = V(6.2, 75.5, 0);
    mk(orient(lathe([[0, -30], [15, -30], [15, -12.25], [14.4, -11.6], [0, -11.6]], 40), 'z+'),
      M(0x2e3134, 0.45, 0.35), 'extruderMotor_body', mot, MOT.x, MOT.y, 0);
    mk(orient(lathe(ringPts(10.6, 11.4, -12.8, -11.3), 40), 'z+'), M(0x111214, 0.7, 0.1), 'extruderMotor_ring', mot, MOT.x, MOT.y, 0);
    mk(orient(new THREE.CylinderGeometry(2.4, 2.4, 12.3, 12).translate(0, -6.85, 0), 'z+'), M(C.steel, 0.35, 0.85), 'extruderMotor_pinion', mot, MOT.x, MOT.y, 0);
    [[-9.6, 8.2], [9.6, -8.2]].forEach(function (o, i) {
      screw(mot, 'extruderMotor_screw' + (i + 1), V(MOT.x + o[0], MOT.y + o[1], -11.6), 'z+', 1.7, 0.8, C.black, 0.5);
    });
    mk(tubeGeo([V(MOT.x - 14.8, MOT.y + 2, -20), V(-12, 79, -21), V(-17.6, 80, -22)], 1.1, 6), M(C.wire, 0.5, 0), 'extruderMotor_cable', mot);

    /* driveBearing (= extruderBearing): the small silver bearing for the drive-gear shaft that seats
     * in the toolhead carriage behind the extruder and can drop out when the extruder is lifted
     * [EX] "2 bearings ... on the Extruder Unit Front Cover and the Toolhead Carriage", [EC]. */
    var dbr = part('driveBearing', grp('driveBearing', group));
    parts.extruderBearing = dbr;
    mk(orient(lathe(ringPts(1.25, 3.0, 0, 1.4), 24), 'z+'), M(C.steel, 0.28, 0.9), 'driveBearing_ring', dbr, -5.7, 73.3, -11.6);
    mk(orient(lathe(ringPts(1.6, 2.5, 1.38, 1.46), 24), 'z+'), M(0x3a3d40, 0.6, 0.2, PO()), 'driveBearing_seal', dbr, -5.7, 73.3, -11.6);

    /* ---- hotend fan (black block right of the hotend) + its air duct on the left [HA][ES] ----
     * The v2 block is split at its seam: left = hotendFanDuct (two BT2x5 screws, screw post the heater
     * cable is routed over), right = the fan (one BT2x5 screw). parts.hotendFan still covers both. */
    var hf = part('hotendFan', grp('hotendFan', group));
    var hfd = part('hotendFanDuct', grp('hotendFanDuct', hf));
    parts.hotendAirDuct = hfd;
    mk(ext('xy', [[9.4, 26.8], [20.4, 26.8], [20.4, 57.4], [14.6, 57.4], [9.4, 52.2]], null, -10, 9.1, 0.6),
      M(C.black, 0.55, 0.05), 'hotendFanDuct_body', hfd);
    screw(hfd, 'hotendFanDuct_screw1', V(15.0, 30.4, 9.1), 'z+', 1.3, 0.8, C.black, 0.5);
    screw(hfd, 'hotendFanDuct_screw2', V(17.4, 53.6, 9.1), 'z+', 1.3, 0.8, C.black, 0.5);
    mk(new THREE.CylinderGeometry(1.1, 1.1, 4.6, 12).translate(12.4, 24.6, 7.4), M(C.black, 0.5, 0.05), 'hotendFanDuct_post', hfd);
    mk(ext('xy', [[20.9, 26.8], [32.4, 26.8], [32.4, 57.4], [20.9, 57.4]], null, -10, 9.1, 0.6),
      M(C.black, 0.55, 0.05), 'hotendFan_body', hf);
    mk(bx(20.3, 21.0, 27.2, 57.0, -9.6, 8.9), M(0x0a0a0a, 0.9, 0), 'hotendFan_gap', hf);
    mk(rbox(20.4, 20.9, 27.2, 57.0, 8.9, 9.25, 0.1), M(0x0a0a0a, 0.9, 0), 'hotendFan_seam', hf);
    screw(hf, 'hotendFan_screw', V(29.4, 54.0, 9.1), 'z+', 1.3, 0.8, C.black, 0.5);

    /* ============================================================ EXTRUDER
     * parts.extruder = the whole unit that lifts off the carriage (state extruder 'off' / 'open'):
     * body, small cover, gears, bearing, filament sensor, collar, pressure screw, four screws.
     */
    var exAssy = part('extruder', grp('extruder', group));
    var ex = part('extruderBlock', grp('extruderBlock', exAssy));
    // small-cover window in the body (behind the small cover) onto the filament channel [EC] 3.1
    var WIN = { x0: -9.6, x1: 1.6, y0: 58.9, y1: 69.1 };
    mk(ext('xy', rrPts(-12.5, 57.6, 30.3, L.extTop, 1, 3), [rrPts(WIN.x0, WIN.y0, WIN.x1, WIN.y1, 0.8, 2)], -12.3, 6.2, 0.6),
      M(C.black, 0.55, 0.05), 'extruderBlock_body', ex);
    mk(ext('xy', rrPts(-14.4, 69.9, 6.8, L.extTop, 0.8, 3), null, 6, 8, 0.35), M(C.black, 0.5, 0.05), 'extruderBlock_frontPlateL', ex);
    mk(ext('xy', [[13.9, L.extTop], [34.3, L.extTop], [34.3, 83.2], [30.3, 83.2], [30.3, 62.8], [13.9, 62.8]], null, 6, 8, 0.35),
      M(C.black, 0.5, 0.05), 'extruderBlock_frontPlateR', ex);
    mk(ext('xy', rrPts(2.1, 62.8, 13.9, 69.9, 0.4, 2), null, 6, 7.6, 0.3), M(C.black, 0.5, 0.05), 'extruderBlock_bottomStrip', ex);
    mk(ext('xy', rrPts(-19.1, 62, -14.4, L.extTop, 0.6, 2), null, 1.8, 5.6, 0.3), M(C.blackSoft, 0.6, 0.05), 'extruderBlock_leftStrip', ex);
    screw(ex, 'extruderBlock_screw1', V(-4.2, 95, 8), 'z+', 1.6, 0.9, C.black, 0.5);
    screw(ex, 'extruderBlock_screw2', V(-2.1, 82.7, 8), 'z+', 1.6, 0.9, C.black, 0.5);
    mk(orient(lathe(ringPts(0, 1.05, -0.2, 0.9), 16), 'z+'), M(C.steel, 0.25, 0.95), 'extruderBlock_gearShaftEnd', ex, -5.7, 73.3, 8);
    mk(orient(lathe(ringPts(0, 0.9, 0, 0.7), 12), 'z+'), M(C.steel, 0.3, 0.9), 'extruderBlock_pin', ex, 5.7, 62.3, 7.6);
    // pressure-screw boss (the round seat the screw head sits in)
    mk(lathe([[3.4, L.extTop - 0.2], [4.5, L.extTop - 0.2], [4.5, 99.1], [4.2, 99.4], [3.4, 99.4], [3.4, L.extTop - 0.2]], 32),
      M(C.black, 0.5, 0.05), 'extruderBlock_screwBoss', ex, 10.3, 0, -1.5);
    var qr = canvasTex(64, 64, function (ctx, w, h) {
      // generic made-up 2-D code pattern (not a real label)
      ctx.fillStyle = '#f4f4f2'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#111';
      var s = 12345;
      for (var i = 0; i < 12; i++) for (var j = 0; j < 12; j++) {
        s = (s * 1103515245 + 12345) & 0x7fffffff;
        if ((s >> 16) & 1) ctx.fillRect(8 + i * 4, 8 + j * 4, 4, 4);
      }
      [[8, 8], [40, 8], [8, 40]].forEach(function (q) { ctx.fillRect(q[0], q[1], 14, 14); ctx.fillStyle = '#f4f4f2'; ctx.fillRect(q[0] + 3, q[1] + 3, 8, 8); ctx.fillStyle = '#111'; ctx.fillRect(q[0] + 5, q[1] + 5, 4, 4); });
    });
    decal(ex, 'extruderBlock_qrLabel', qr, 6.2, 6.3, V(26.4, 91.05, 8.07));

    // bearing: the small silver drive-gear bearing on the extruder front cover, beside the window
    // (v2 mesh extruderBlock_gearBearing, now its own part) [EX].
    var brg = part('bearing', grp('bearing', exAssy));
    mk(orient(lathe(ringPts(1.1, 2.7, 0, 0.6), 24), 'z+'), M(C.steel, 0.3, 0.9), 'bearing_ring', brg, -5.7, 73.3, 8);

    // extruderScrews: the four H2.0 screws that hold the extruder on the carriage [EC] 4 "positions
    // 1-4", [EX] "Tighten the four screws". Corner positions are APPROXIMATE.
    var exScrews = part('extruderScrews', grp('extruderScrews', exAssy));
    var EXS = [V(-11.6, 94.8, 8), V(32.0, 94.8, 8), V(28.0, 65.2, 8), V(-12.2, 72.2, 8)];
    EXS.forEach(function (p, i) { screw(exScrews, 'extruderScrews_' + (i + 1), p, 'z+', 1.6, 1.1, C.black, 0.55); });

    // small removable cover (lower left, one screw) -> window onto the filament channel
    var smallCover = part('extruderSmallCover', grp('extruderSmallCover', exAssy));
    mk(ext('xy', rrPts(-11.2, 55.7, 2.1, 69.9, [0.8, 0.8, 0.3, 0.3], 3), null, 6, 8.4, 0.4), M(C.black, 0.5, 0.05), 'extruderSmallCover_plate', smallCover);
    screw(smallCover, 'extruderSmallCover_screw', V(-5.7, 62.3, 8.4), 'z+', 1.5, 0.9, C.black, 0.5);

    // filamentChannel: what the window shows with the small cover off (state smallCover 'off'):
    // a recess with the vertical filament channel at x = 0 between the drive wheels [EC] 3.1.
    var chn = part('filamentChannel', grp('filamentChannel', exAssy));
    mk(bx(WIN.x0 - 0.4, WIN.x1 + 0.4, WIN.y0 - 0.4, WIN.y1 + 0.4, -6.4, -5.6), M(0x2b2e31, 0.8, 0), 'filamentChannel_back', chn);
    mk(bx(-2.3, -1.15, WIN.y0, WIN.y1, -5.6, 1.4), M(0x464a4f, 0.65, 0.05), 'filamentChannel_railL', chn);
    mk(bx(1.15, 2.3, WIN.y0, WIN.y1, -5.6, 1.4), M(0x464a4f, 0.65, 0.05), 'filamentChannel_railR', chn);
    // channelFilament: a filament piece in the channel (visible only through the open window)
    var chf = part('channelFilament', mk(rod(V(0, 58.0, 0), V(0, 71.5, 0), 0.875, 12), M(C.pla, 0.5, 0), 'channelFilament', exAssy));

    /* ---- yellow drive gear (inside the extruder; teeth peek out on the left) ---- */
    var DG = V(-5.7, 73.3, 0);
    var dg = part('driveGear', grp('driveGear', exAssy));
    dg.position.copy(DG);
    (function () {
      var N = 28, rr = 8.4, rt = 9.6, pts = [];
      for (var k = 0; k < N; k++) {
        var a = k / N * 2 * PI, pp = 2 * PI / N;
        pts.push([Math.cos(a - 0.25 * pp) * rr, Math.sin(a - 0.25 * pp) * rr]);
        pts.push([Math.cos(a - 0.1 * pp) * rt, Math.sin(a - 0.1 * pp) * rt]);
        pts.push([Math.cos(a + 0.1 * pp) * rt, Math.sin(a + 0.1 * pp) * rt]);
        pts.push([Math.cos(a + 0.25 * pp) * rr, Math.sin(a + 0.25 * pp) * rr]);
      }
      mk(ext('xy', pts, [circlePts(0, 0, 1.25, 12)], -4.6, -0.4, 0.2, { crease: 30 }), M(C.gear, 0.45, 0.05), 'driveGear_teeth', dg);
      mk(orient(lathe(ringPts(1.25, 3.2, -0.4, 1.0), 24), 'z+'), M(C.gear, 0.45, 0.05), 'driveGear_hub', dg);
      mk(orient(lathe(ringPts(0, 1.25, -6, 7.7), 16), 'z+'), M(C.steel, 0.3, 0.9), 'driveGear_shaft', dg);
      // hobbed drive wheel right on the filament path
      mk(orient(lathe(ringPts(1.25, 4.75, 1.2, 4.4), 24), 'z+'), M(C.steel, 0.35, 0.9), 'driveGear_hobbedWheel', dg);
    })();

    /* idlerGear: the driven wheel opposite the drive gear, in the extruder front cover, pressed by a
     * spring-loaded clamping block [EX][EC]. gearInternals = driven wheel + clamping (pressure) block +
     * spring with its metal cap ON TOP of the spring [EX note 3]. Hidden inside the body; the
     * 'open' extruder state explodes them forward. Shapes APPROXIMATE. */
    var gi = part('gearInternals', grp('gearInternals', exAssy));
    var IG = V(5.7, 73.3, 0);
    var idler = part('idlerGear', grp('idlerGear', gi));
    idler.position.copy(IG);
    (function () {
      var N = 20, rr = 5.6, rt = 6.5, pts = [];
      for (var k = 0; k < N; k++) {
        var a = k / N * 2 * PI + 0.08, pp = 2 * PI / N;
        pts.push([Math.cos(a - 0.25 * pp) * rr, Math.sin(a - 0.25 * pp) * rr]);
        pts.push([Math.cos(a - 0.1 * pp) * rt, Math.sin(a - 0.1 * pp) * rt]);
        pts.push([Math.cos(a + 0.1 * pp) * rt, Math.sin(a + 0.1 * pp) * rt]);
        pts.push([Math.cos(a + 0.25 * pp) * rr, Math.sin(a + 0.25 * pp) * rr]);
      }
      mk(ext('xy', pts, [circlePts(0, 0, 1.1, 10)], -3.2, 0.4, 0.15, { crease: 30 }), M(0xc8ccd0, 0.35, 0.85), 'idlerGear_teeth', idler);
      mk(orient(lathe(ringPts(1.1, 4.75, 1.2, 4.4), 24), 'z+'), M(C.steel, 0.35, 0.9), 'idlerGear_hobbedWheel', idler);
      mk(orient(lathe(ringPts(0, 1.1, -3.8, 5.0), 12), 'z+'), M(C.steel, 0.3, 0.9), 'idlerGear_axle', idler);
    })();
    var pblk = grp('gearInternals_pressureBlock', gi);
    mk(ext('xy', [[1.9, 66.4], [12.4, 66.4], [12.4, 80.6], [8.4, 82.2], [1.9, 80.0]], [circlePts(IG.x, IG.y, 1.4, 10)], -5.0, 5.2, 0.4),
      M(0x26282b, 0.55, 0.05), 'gearInternals_pressureBlock', pblk);
    var spr = grp('gearInternals_spring', gi);
    mk(helixGeo(1.55, 0.32, 81.6, 94.6, 6), M(C.steel, 0.3, 0.85), 'gearInternals_spring', spr, 10.3, 0, -1.5);
    var cap = grp('gearInternals_springCap', gi);
    mk(lathe([[0, 94.6], [1.9, 94.6], [1.9, 95.9], [1.3, 96.4], [0, 96.4]], 18), M(0xd0d3d6, 0.25, 0.9), 'gearInternals_springCap', cap, 10.3, 0, -1.5);

    /* ====================================================== FILAMENT SENSOR
     * Black sensor block in the extruder top (the collar is glued into it), green PCB edge on
     * its left, black FPC up to the interface board. sensorLift carries sensor + collar + stub.
     */
    var sensorLift = grp('extruder_sensorLift', exAssy);
    var fs = part('filamentSensor', grp('filamentSensor', sensorLift));
    mk(ext('xy', rrPts(-6, 86, 6, 97.9, 0.8, 3), null, -6.5, 6.5, 0.35), M(C.blackSoft, 0.5, 0.05), 'filamentSensor_block', fs);
    mk(rbox(-7.5, -6.2, 86.5, 98.3, -6, 6.8, 0.2), M(C.pcb, 0.5, 0.1), 'filamentSensor_pcb', fs);
    mk(rbox(-7.55, -6.15, 98.0, 98.35, -2, 4.5, 0.05), M(C.gold, 0.35, 0.9, PO()), 'filamentSensor_pads', fs);
    var seat = new THREE.RingGeometry(3.75, 5.5, 40);
    seat.rotateX(-HALF);
    mk(seat, M(0x080808, 0.95, 0, PO()), 'filamentSensor_seatShadow', fs, 0, 97.93, 0);
    // filamentSensorScrews: the two black BT2-5 screws (H1.5) on the sensor block [EX][EC]; position APPROXIMATE
    var fss = part('filamentSensorScrews', grp('filamentSensorScrews', fs));
    [[-4.6, -4.8], [4.6, -4.8]].forEach(function (p, i) {
      screw(fss, 'filamentSensorScrews_' + (i + 1), V(p[0], 97.9, p[1]), 'y+', 1.05, 0.7, C.black, 0.5);
    });
    // filamentSensorRibbon (= sensorFpc): the sensor's black flex cable, up the back of the sensor and
    // over into the white lidded connector on the interface board [TH][EX] (v2 strip + new loop).
    var fsr = part('filamentSensorRibbon', grp('filamentSensorRibbon', fs));
    parts.sensorFpc = fsr;
    mk(rbox(3, 7.5, 98.0, 103.5, -6.7, -6.4, 0.05), M(0x111111, 0.6, 0), 'filamentSensor_fpc', fsr);
    mk(ribbonGeo([V(5.25, 103.5, -6.55), V(5.3, 105.6, -6.55), V(6.8, 107.3, -6.55), V(9.4, 107.4, -6.55), V(10.9, 106.1, -6.55), V(10.9, 103.9, -6.55)],
      3.6, 0.22, { normal: V(0, 0, 1) }), M(0x111111, 0.6, 0, { side: THREE.DoubleSide }), 'filamentSensorRibbon_loop', fsr);

    /* ================================================================ COLLAR
     * Black push-to-connect fitting: a body ring plus the collet LIP you press DOWN.
     */
    var collar = part('collar', grp('collar', sensorLift));
    mk(lathe([[2.3, 97.5], [3.75, 97.5], [3.75, 99.95], [2.3, 99.95], [2.3, 97.5]], 48), M(C.collar, 0.55, 0.05), 'collar_body', collar);
    mk(lathe([[2.3, 99.95], [4.8, 99.95], [5.05, 100.2], [5.1, 100.5], [5.1, 101.2], [4.95, 101.5],
      [4.6, L.collarTop], [2.7, L.collarTop], [2.45, 101.55], [2.3, 101.3], [2.3, 99.95]], 48),
    M(C.collarLip, 0.32, 0.1), 'collar_lip', collar);
    // fine grip ridge on top of the lip
    mk(lathe(ringPts(3.45, 3.75, L.collarTop - 0.01, L.collarTop + 0.12), 48), M(0x1d1e20, 0.4, 0.1, PO()), 'collar_ridge', collar);

    /* ======================================================= PRESSURE SCREW */
    var PS = V(10.3, 0, -1.5);
    var ps = part('pressureScrew', grp('pressureScrew', exAssy));
    ps.position.copy(PS);
    mk(lathe([[0, 97.6], [3.0, 97.6], [3.0, 100.05], [2.7, 100.5], [0, 100.5]], 32), M(C.black, 0.35, 0.6), 'pressureScrew_head', ps);
    var hex = new THREE.CylinderGeometry(1.3, 1.3, 1.5, 6);
    hex.translate(0, 99.8, 0);
    mk(hex, M(C.socket, 0.9, 0, PO()), 'pressureScrew_socket', ps);
    mk(new THREE.CylinderGeometry(1.0, 1.0, 3.2, 10).translate(0, 96.0, 0), M(C.steel, 0.35, 0.85), 'pressureScrew_thread', ps);

    /* ===================================================== INTERFACE BOARD */
    var ib = part('interfaceBoard', grp('interfaceBoard', group));
    // dark: Bambu's cover-off photos show black parts here, no green board in view
    mk(rbox(-13.6, 32, 96, 107.6, -8.6, -7.4, 0.3), M(0x1c1f21, 0.5, 0.1), 'interfaceBoard_pcb', ib);
    var fpcConn = part('fpcConnector', mk(rbox(8.5, 13.3, 101.8, 104.6, -7.4, -5.6, 0.2), M(C.white, 0.6, 0), 'interfaceBoard_fpcConnector', ib));
    [[-9, 104.5], [-1, 105.6], [-11, 100.2], [0.6, 100.6]].forEach(function (q, i) {
      mk(rbox(q[0] - 1.2, q[0] + 1.2, q[1] - 0.8, q[1] + 0.8, -7.4, -6.9, 0.1), M(0x111214, 0.5, 0.2), 'interfaceBoard_ic' + (i + 1), ib);
    });
    // fpcLatch: the small black hinged cover on the white connector that holds the sensor flex cable
    // [EX] "open the connector cover on the extruder interface board". Flips up when the extruder is off.
    var latchPiv = pivotGroup('fpcLatch', ib, V(10.9, 104.6, -7.4));
    part('fpcLatch', latchPiv.outer);
    mk(bx(8.3, 13.5, 104.6, 105.15, -7.4, -5.3), M(0x161616, 0.45, 0.05), 'fpcLatch_lid', latchPiv.inner);
    // interfaceBoardScrews: two silver screws at the top-left / top-right of the board [TH] "two screws
    // (BT2x5) securing the extrusion interface board"; coverHallSensor: tiny sensor at the top-right
    // corner (front-cover detection). Both APPROXIMATE.
    var ibs = part('interfaceBoardScrews', grp('interfaceBoardScrews', ib));
    screw(ibs, 'interfaceBoardScrews_L', V(-12.2, 102.8, -7.4), 'z+', 1.25, 0.8, C.steel);
    screw(ibs, 'interfaceBoardScrews_R', V(31.0, 102.8, -7.4), 'z+', 1.25, 0.8, C.steel);
    part('coverHallSensor', mk(bx(30.1, 31.9, 105.9, 107.3, -7.4, -6.8), M(0x0d0d0e, 0.4, 0.1), 'coverHallSensor', ib));

    /* ===================================================== COVER CONNECTOR
     * Black latched connector at the top right of the opening (front-cover cable).
     */
    var cc = part('coverConnector', grp('coverConnector', group));
    mk(ext('xy', rrPts(17, 100, 29.8, 106, 0.4, 2), null, -7.4, -1.6, 0.3), M(0x141516, 0.5, 0.05), 'coverConnector_receptacle', cc);
    var ccPlug = mk(ext('xy', rrPts(17.6, 106, 29.2, 110.2, 0.4, 2), null, -6.9, -2.1, 0.3), M(0x1b1c1e, 0.45, 0.05), 'coverConnector_plug', cc);
    var ccLatch = mk(ext('zy', [[-2.1, 105.2], [-1.05, 105.2], [-0.7, 109.6], [-1.0, 110.9], [-2.1, 110.9]], null, 21.2, 25.6, 0),
      M(0x26272a, 0.4, 0.05), 'coverConnector_latch', cc);

    /* ========================================================== COVER CABLE
     * 4 black wires from the plug to the grommet on the back of the front cover.
     * userData.follow() re-routes them after the front cover was moved/tilted.
     */
    var cable = part('coverCable', grp('coverCable', group));
    var CAB_FIXED = [V(23.4, 110.2, -4.5), V(24.6, 112.6, -4.3), V(29.4, 112.7, -2.6), V(33.6, 110.2, 0.8)];
    var CAB_COVER = [V(33.5, 106.2, 2.8), V(33.0, 103.0, 3.6)];   // points that ride with the cover
    var wireMats = [0, 1, 2, 3].map(function () { return M(C.wire, 0.45, 0.05); });
    var wireMeshes = [];
    function cablePoints() {
      frontCover.updateMatrix();
      var moved = CAB_COVER.map(function (p) { return p.clone().sub(P_COVER).applyMatrix4(frontCover.matrix); });
      var pts = CAB_FIXED.map(function (p) { return p.clone(); }).concat(moved);
      // extra slack point between connector side and cover side when the cover is away
      var gap = moved[0].distanceTo(CAB_COVER[0]);
      if (gap > 2) {
        var mid = CAB_FIXED[3].clone().lerp(moved[0], 0.5);
        mid.y += Math.min(14, gap * 0.25);
        pts.splice(4, 0, mid);
      }
      return pts;
    }
    function buildCable() {
      var base = cablePoints();
      for (var i = 0; i < 4; i++) {
        var off = (i - 1.5);
        var pts = base.map(function (p, k) {
          var s = k < 2 ? 1.05 : (k < 3 ? 0.75 : 0.5);
          return V(p.x + (k < 2 ? off * s : 0), p.y, p.z + (k < 2 ? 0 : off * s));
        });
        var curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
        var g = new THREE.TubeGeometry(curve, 48, 0.48, 6, false);
        if (wireMeshes[i]) { wireMeshes[i].geometry.dispose(); wireMeshes[i].geometry = g; }
        else wireMeshes[i] = mk(g, wireMats[i], 'coverCable_wire' + (i + 1), cable);
      }
    }
    buildCable();
    cable.userData.follow = function () { buildCable(); updateAnchors(); };

    /* ========================================================= CUTTER LEVER
     * Grey lever on the LEFT side: upper handle you push inward, lower arm down to the pivot at the
     * locking screw [CL]. The whole lever turns about a z axis through the pivot:
     *   cutter 'pressed' = handle pushed in (blade slides through the filament channel),
     *   cutter 'swung'   = locking screw loosened, lever rotated away from the toolhead [CL] step 2.
     */
    var PIV = V(-16.8, 38.5, 0);
    var levPiv = pivotGroup('cutterLever', group, PIV);
    var lev = part('cutterLever', levPiv.outer);
    var levIn = levPiv.inner;
    var handle = [[3, 58], [16, 58]].concat(arcPts(9.5, 95, 6.5, 0, PI, 10));
    mk(ext('zy', handle, null, -30.2, -23.5, 0.9), M(C.lever, 0.5, 0.05), 'cutterLever_handle', levIn);
    mk(ext('zy', stadiumPts(9.5, 80, 26, 3.4, HALF, 5), null, -30.45, -30.0, 0), M(C.leverGroove, 0.7, 0.05, PO()), 'cutterLever_grip', levIn);
    mk(ext('xy', capsulePts(-26.8, 58.5, -16.8, 38.5, 3.3, 8), null, 11.6, 15, 0.5), M(C.lever, 0.5, 0.05), 'cutterLever_arm', levIn);
    mk(orient(lathe(ringPts(0, 1.25, 0, 1.0), 16), 'z+'), M(C.steel, 0.3, 0.9), 'cutterLever_pin', levIn, -15.4, 46.6, 15);
    // blade holder tab: carries the blade's two pins in open-ended slots [CL] step 3
    mk(rbox(-24.8, -16.2, 59.35, 60.6, -2.6, 4.4, 0.4), M(C.lever, 0.5, 0.05), 'cutterLever_bladeHolder', levIn);
    // cutterMagnet: small round magnet in the upper handle, on the face toward the filament sensor
    // (approximate position, from the content request; the sensor reads the lever through it)
    var cmag = part('cutterMagnet', grp('cutterMagnet', levIn));
    mk(orient(lathe(ringPts(0, 1.6, 0, 0.45), 18), 'x+'), M(C.magnet, 0.3, 0.9), 'cutterMagnet_disc', cmag, -23.55, 92, 9.5);
    // cutterBlade: small flat steel blade held by two pins in the holder slots; it slides into a
    // slot in the left side of the extruder just above the hotend [CL][EA] and cuts at x = 0.
    // (own pivot group with the lever's pivot, so highlighting the lever does not light the blade)
    var bladePiv = pivotGroup('cutterBladePivot', group, PIV);
    var blade = part('cutterBlade', grp('cutterBlade', bladePiv.inner));
    mk(ext('xz', [[-24.0, -1.8], [-3.2, -1.8], [-0.9, 0.6], [-0.9, 3.2], [-24.0, 3.2]], null, 58.75, 59.3, 0),
      M(C.blade2, 0.22, 0.95), 'cutterBlade_plate', blade);
    [-21.8, -17.6].forEach(function (x, i) {
      mk(rod(V(x, 58.1, 0.9), V(x, 60.3, 0.9), 0.55, 10), M(C.steel, 0.3, 0.9), 'cutterBlade_pin' + (i + 1), blade);
    });
    // cutterPinClip: the pivot pin with its coiled (radial) spring behind the lever, the washer and
    // the round retaining clip in front [CL] step 4 ("clip ... washer ... radial spring").
    var cpc = part('cutterPinClip', grp('cutterPinClip', group));
    mk(orient(lathe(ringPts(0, 1.0, 9.0, 15.6), 12), 'z+'), M(C.steel, 0.3, 0.9), 'cutterPinClip_pin', cpc, PIV.x, PIV.y, 0);
    mk(orient(helixGeo(2.3, 0.3, 9.4, 11.4, 2.5), 'z+'), M(C.steel, 0.3, 0.85), 'cutterPinClip_spring', cpc, PIV.x, PIV.y, 0);
    mk(orient(lathe(ringPts(1.3, 3.0, 15.0, 15.35), 24), 'z+'), M(C.steel, 0.3, 0.9), 'cutterPinClip_washer', cpc, PIV.x, PIV.y, 0);
    mk(new THREE.TorusGeometry(2.4, 0.26, 6, 24, 5.3), M(0x8f9397, 0.35, 0.85), 'cutterPinClip_clip', cpc, PIV.x, PIV.y, 15.6);
    // cutterScrew: the H2.0 locking screw at the lever's lower end (pivot); backs out when 'swung'
    var CS_Z = 15.8;
    var cutterScrew = part('cutterScrew', screw(group, 'cutterScrew', V(PIV.x, PIV.y, CS_Z), 'z+', 2.1, 1.3, C.steel));

    /* ====================================================== HEATING ASSEMBLY
     * heatingBlock (= heatingBase = heatingAssembly): the silver hotend heating assembly that STAYS on
     * the toolhead when the hotend is pulled out: a base plate behind the hotend with three M2.5x5
     * screws just above the clip [HA] step 5, a U-shaped top flange the hotend top pushes up into
     * (open to the front), hinge cheeks for the clip, and the ceramic heater (+ NTC bead) at the
     * bottom that the nozzle presses against [HS][HA]. Inside the sock. Shapes APPROXIMATE.
     */
    var hb = part('heatingBlock', grp('heatingBlock', group));
    parts.heatingBase = hb; parts.heatingAssembly = hb;
    mk(rbox(-8, 8, 8, 55.5, -11.3, -9.4, 0.5), ALU(), 'heatingBlock_backPlate', hb);
    mk(ext('xz', [[-12, -11.6], [9.3, -11.6], [9.3, 8.6], [7.4, 8.6], [7.4, -8.0], [-8.2, -8.0], [-8.2, 8.6], [-12, 8.6]], null, 53.5, 55.8, 0.25),
      ALU(), 'heatingBlock_flange', hb);
    mk(rbox(-12, -10.85, 36, 53.5, -11.6, -6.6, 0.3), ALU(), 'heatingBlock_cheekL', hb);
    mk(rbox(7.6, 9.3, 36, 53.5, -11.6, -8.9, 0.3), ALU(), 'heatingBlock_cheekR', hb);
    mk(rbox(8.0, 9.3, 42.4, 49.6, 8.6, 10.8, 0.25), ALU(), 'heatingBlock_bailMount', hb);
    mk(rbox(8.0, 9.55, 49.4, 53.6, 7.4, 9.6, 0.25), ALU(), 'heatingBlock_bailStrut', hb);
    mk(rod(V(-11.1, 36.6, -6.3), V(-11.1, 51.4, -6.3), 0.55, 10), M(C.steel, 0.3, 0.9), 'heatingBlock_hingePin', hb);
    // heaterCeramic: the ceramic heater with its NTC sensor at the bottom of the assembly
    var hcer = part('heaterCeramic', grp('heaterCeramic', hb));
    mk(rbox(-6, 6, 8, 21, -9.4, -3.1, 0.6), ALU(), 'heaterCeramic_frame', hcer);
    mk(rbox(-4.2, 4.2, 9.4, 19.6, -3.2, -2.9, 0.3), M(C.ceramic, 0.8, 0, PO()), 'heaterCeramic_face', hcer);
    mk(new THREE.SphereGeometry(0.65, 10, 8), M(0x0b0b0b, 0.3, 0.1), 'heaterCeramic_ntc', hcer, 4.9, 10.0, -2.85);
    // heatingBaseScrews: the three M2.5x5 (H2.0) screws on the base plate, just above the clip
    var hbs = part('heatingBaseScrews', grp('heatingBaseScrews', hb));
    [-5.6, 0, 5.6].forEach(function (x, i) { screw(hbs, 'heatingBaseScrews_' + (i + 1), V(x, 51.4, -9.4), 'z+', 1.9, 0.75, C.steel); });

    /* heaterCable: heating-assembly cable from the heater, over the screw post of the fan duct, along
     * the right side to connector 1 of the TH board [HA] step 1, [TH]. Route APPROXIMATE. */
    var hcab = part('heaterCable', grp('heaterCable', group));
    mk(tubeGeo([V(5.9, 16.5, -6.2), V(8.4, 17.6, -4.0), V(10.6, 21.6, 2.4), V(12.4, 22.4, 8.6), V(16.6, 24.6, 9.4),
      V(24.0, 24.6, 8.0), V(32.6, 23.6, 3.0), V(35.0, 23.0, -6), V(35.2, 23.4, -30), V(34.6, 26, -44),
      V(30.5, 36.5, -52.6), V(24.6, 42.4, -53.6), V(22.0, 42.5, -53.6)], 0.85, 6), M(0x34363a, 0.5, 0.05), 'heaterCable_wire', hcab);

    /* ============================================================ HOTEND CLIP
     * hotendClip (= hotendLatch): quick-release clip on the heating base. LEFT: a flat metal plate
     * hinged at its rear edge, with a lip round the front-left corner of the heatsink. RIGHT: a bent
     * wire bail hinged at the front-right, with a round finger ring; it closes over the plate's lip.
     * Open = plate swung out to the left, bail swung forward [HS] step 3 / install step 1.
     */
    var clip = part('hotendClip', grp('hotendClip', group));
    parts.hotendLatch = clip;
    var plateP = pivotGroup('hotendClip_plateHinge', clip, V(-10.4, 0, -6.4));
    var plateG = part('hotendClipPlate', grp('hotendClipPlate', plateP.inner));
    mk(rbox(-10.75, -10.0, 37, 51, -6.0, 9.3, 0.2), M(C.steel, 0.3, 0.9), 'hotendClipPlate_plate', plateG);
    mk(rbox(-10.0, -7.4, 41.2, 48.8, 8.7, 9.3, 0.2), M(C.steel, 0.3, 0.9), 'hotendClipPlate_lip', plateG);
    mk(rod(V(-10.4, 37, -6.4), V(-10.4, 51, -6.4), 0.75, 10), M(C.steel, 0.3, 0.9), 'hotendClipPlate_knuckle', plateG);
    var bailP = pivotGroup('hotendClip_bailHinge', clip, V(9.0, 0, 9.9));
    var bailG = part('hotendClipBail', grp('hotendClipBail', bailP.inner));
    (function () {
      var z = 9.9, pts = [V(9.0, 48.8, z)];
      pts = pts.concat(arcPts(-8.4, 47.6, 1.2, HALF, PI, 4).map(function (q) { return V(q[0], q[1], z); }));
      pts = pts.concat(arcPts(-8.4, 44.4, 1.2, PI, 1.5 * PI, 4).map(function (q) { return V(q[0], q[1], z); }));
      pts.push(V(9.0, 43.2, z));
      mk(tubeGeo(pts, 0.38, 6, 1.0), M(C.steel, 0.28, 0.92), 'hotendClipBail_wire', bailG);
      mk(rod(V(9.0, 43.2, z), V(9.0, 48.8, z), 0.42, 8), M(C.steel, 0.28, 0.92), 'hotendClipBail_hinge', bailG);
      // existing v2 ring, now on the bail: the round ring you press into place
      mk(new THREE.TorusGeometry(1.9, 0.42, 8, 24), M(C.steel, 0.3, 0.9), 'hotendClipBail_ring', bailG, 6.4, 46.0, 10.3);
    })();

    /* ============================================================ EDDY SENSOR
     * eddySensor: thin flat black coil plate between the extruder and the heating base, just above the
     * hotend top, with two tiny H1.5 screws from below that are reachable only with the hotend out
     * [ES] step 5 / install step 1 ("screw holes facing downward"), [EA]. Copper coil on its underside.
     */
    var ed = part('eddySensor', grp('eddySensor', group));
    mk(ext('xz', rrPts(-9, -8.8, 7, 3.6, 1.2, 3), [circlePts(0, 0, 4.0, 24)], 55.9, 57.5, 0.25), M(0x141517, 0.5, 0.1), 'eddySensor_plate', ed);
    mk(lathe(ringPts(4.4, 6.9, 55.4, 55.9), 32), M(C.copper, 0.35, 0.8), 'eddySensor_coil', ed);
    var eds = part('eddySensorScrews', grp('eddySensorScrews', ed));
    screw(eds, 'eddySensorScrews_1', V(-6.6, 55.9, -6.9), 'y-', 1.05, 0.6, C.black, 0.5);
    screw(eds, 'eddySensorScrews_2', V(5.2, 55.9, -6.9), 'y-', 1.05, 0.6, C.black, 0.5);
    // eddyCable: from the plate's rear edge back to connector 5 of the TH board (mostly hidden)
    var edc = part('eddyCable', grp('eddyCable', group));
    mk(tubeGeo([V(-6.5, 56.7, -8.9), V(-7.4, 56.2, -11.2), V(-8.4, 50.5, -12.2), V(-12, 42, -22), V(-12.5, 40, -40),
      V(-6, 40.5, -51), V(2.0, 42.5, -52.4)], 0.45, 5), M(C.wire, 0.5, 0), 'eddyCable_wire', edc);

    /* ============================================================== TH BOARD
     * thBoard: the TH circuit board on the back of the toolhead, under the rear cover, held by four
     * BT2x5 screws [TH]. Connectors (numbers from [TH]): 1 hotend heating assembly, 2 TH board FPC,
     * 3 extruder servo motor, 4 hotend cooling fan, 5 eddy sensor (these face the rear cover),
     * 6 toolhead cable (on the face toward the carriage, "the back of the TH board"). Foam pad and tape
     * over connectors 1/4/5 ([HA] step 4, [ES] step 4). Three status LEDs (top, lower-left, lower-right).
     * Layout of the connectors on the board is APPROXIMATE.
     */
    var TZ = -49.4, TZF = -47.8;   // board back face (toward the rear cover) / front face (toward the carriage)
    var thb = part('thBoard', grp('thBoard', group));
    mk(rbox(-14, 30, 36, 100, TZ, TZF, 0.8), M(C.thPcb, 0.55, 0.1), 'thBoard_pcb', thb);
    var THS = {   // connector housings on the back face: [x0, x1, y0, y1, depth, colour]
      1: [18.5, 25.5, 40.0, 45.0, 3.2, C.conn], 4: [9.8, 14.2, 40.5, 44.5, 2.6, C.conn], 5: [-0.2, 4.2, 40.5, 44.5, 2.6, C.conn],
      3: [-11.5, -4.5, 59.5, 64.5, 3.0, C.conn], 2: [0, 16, 90, 94, 1.8, 0x111213]
    };
    var thSock = {};
    Object.keys(THS).forEach(function (k) {
      var s = THS[k];
      thSock[k] = V((s[0] + s[1]) / 2, (s[2] + s[3]) / 2, TZ - s[4]);
      mk(bx(s[0], s[1], s[2], s[3], TZ - s[4], TZ), M(s[5], 0.55, 0), 'thBoard_socket' + k, thb);
    });
    mk(bx(0, 16, 93.3, 94.3, TZ - 2.3, TZ - 1.8), M(0x5a3a1c, 0.5, 0), 'thBoard_socket2Latch', thb);
    mk(bx(0, 16, 68, 76, TZF, TZF + 1.9), M(C.conn, 0.55, 0), 'thBoard_socket6', thb);
    thSock[6] = V(8, 72, TZF + 1.9);
    // plugs in 3 / 4 / 5 with short wire stubs; plug 1 is heaterConnector (its own part)
    [[3, 0x2a2a2a, V(-14.5, 62, TZ - 3.4)], [4, 0x2a2a2a, V(12, 38.0, TZ - 3.2)], [5, 0x2a2a2a, null]].forEach(function (q) {
      var s = THS[q[0]];
      mk(bx(s[0] + 0.5, s[1] - 0.5, s[2] + 0.5, s[3] - 0.5, TZ - s[4] - 0.8, TZ - s[4]), M(0xdedbd2, 0.6, 0), 'thBoard_plug' + q[0], thb);
      if (q[2]) mk(tubeGeo([V((s[0] + s[1]) / 2, (s[2] + s[3]) / 2, TZ - s[4] - 0.6), q[2]], 0.5, 5), M(C.wire, 0.5, 0), 'thBoard_plugWire' + q[0], thb);
    });
    [[-11.8, 38.4], [27.8, 38.4], [-11.8, 97.6], [27.8, 97.6]].forEach(function (p, i) {
      screw(thb, 'thBoard_screw' + (i + 1), V(p[0], p[1], TZ), 'z-', 1.4, 0.8, C.steel);
    });
    var LEDS = { top: [22, 97.2], left: [-11.6, 50], right: [27.6, 50] };
    Object.keys(LEDS).forEach(function (k) {
      var p = LEDS[k];
      mk(bx(p[0] - 0.8, p[0] + 0.8, p[1] - 0.5, p[1] + 0.5, TZ - 0.6, TZ), M(0x39d353, 0.4, 0, { emissive: 0x39d353, emissiveIntensity: 0.5 }), 'thBoard_led_' + k, thb);
    });
    mk(bx(-9, -1, 70, 78, TZ - 1.0, TZ), M(0x111214, 0.5, 0.2), 'thBoard_ic1', thb);
    mk(bx(18, 26, 70, 80, TZ - 1.2, TZ), M(0x111214, 0.5, 0.2), 'thBoard_ic2', thb);
    // heaterConnector: the heating-assembly plug in connector 1 [HA] step 4
    var hcon = part('heaterConnector', grp('heaterConnector', thb));
    (function () {
      var s = THS[1];
      mk(bx(s[0] + 0.5, s[1] - 0.5, s[2] + 0.5, s[3] - 0.5, TZ - s[4] - 1.0, TZ - s[4]), M(0xe1ddd2, 0.6, 0), 'heaterConnector_plug', hcon);
    })();
    // thFoam: foam pad + tape over connectors 1, 4 and 5
    var thf = part('thFoam', grp('thFoam', thb));
    mk(rbox(-3, 28, 38.5, 47.5, -55.0, -53.7, 1.0), M(C.foam, 1, 0), 'thFoam_pad', thf);
    mk(bx(-4, 29, 39.2, 46.8, -55.2, -55.0), M(0xd9a441, 0.5, 0, PO({ transparent: true, opacity: 0.55 })), 'thFoam_tape', thf);

    // thFpc: the TH board FPC cable, from connector 2 over the top of the carriage to the back of the
    // extrusion interface board [TH] "connector on the back of the extrusion interface board".
    var thfpc = part('thFpc', grp('thFpc', group));
    mk(ribbonGeo([V(8, 92.6, TZ - 1.95), V(8, 99.5, TZ - 2.3), V(8, 103.6, -50.4), V(8, 106.0, -46.4), V(8, 108.6, -38),
      V(8, 110.6, -24), V(8, 111.0, -14.5), V(8, 110.4, -11.4), V(8, 108.0, -9.5), V(8, 104.6, -8.9)],
    9, 0.25, { widthDir: V(1, 0, 0) }), M(0xc9822b, 0.5, 0.1, { side: THREE.DoubleSide }), 'thFpc_ribbon', thfpc);

    // toolheadCable: the flat MC-TH toolhead cable from the cable chain (grommet at the top rear-left)
    // down behind the upper X-rod housing into connector 6 [TH] step 3, ("clipped between the two cable
    // clips"); it continues through the chain to the MC board (chassis). Route APPROXIMATE.
    var thcab = part('toolheadCable', grp('toolheadCable', group));
    mk(ribbonGeo([V(L.chain.x, 116.6, L.chain.z), V(L.chain.x, 109.5, L.chain.z - 0.2), V(-5.6, 106.6, -30), V(-3.6, 105.6, -40),
      V(0.8, 103.2, -46.3), V(4.6, 92, -46.5), V(7.4, 80, -46.6), V(8, 76.4, -46.4)],
    7, 0.6, { widthDir: V(1, 0, 0) }), M(0x1a1b1c, 0.6, 0, { side: THREE.DoubleSide }), 'toolheadCable_ribbon', thcab);

    /* ============================================================ BELT CLAMPS
     * beltClamps: the belt fixing blocks on the left and right of the toolhead carriage, three screws
     * each and two small toothed belt holders per side (from the content request; no official page
     * read for this). Inside the rear cover, behind the X-rod housings. Position APPROXIMATE; the
     * belts themselves belong to the chassis (anchors beltEnd*).
     */
    var bcs = part('beltClamps', grp('beltClamps', group));
    [['L', -19.8, -14.6, -20.6, -22.8], ['R', 30.6, 35.8, 36.6, 38.8]].forEach(function (b) {
      var g = part('beltClamp' + b[0], grp('beltClamp' + b[0], bcs));
      mk(rbox(b[1], b[2], 57, 81, -53.0, -45.4, 0.8), M(C.black, 0.55, 0.1), 'beltClamp' + b[0] + '_block', g);
      [61, 69, 77].forEach(function (y, i) {
        screw(g, 'beltClamp' + b[0] + '_screw' + (i + 1), V((b[1] + b[2]) / 2, y, -53.0), 'z-', 1.3, 0.8, C.steel);
      });
      var hx0 = b[0] === 'L' ? b[3] : b[2], hx1 = b[0] === 'L' ? b[1] : b[3];   // holder on the outer face
      [[58.4, 65.6], [72.4, 79.6]].forEach(function (yy, i) {
        mk(bx(hx0, hx1, yy[0], yy[1], -51.4, -47.6), M(0x4a4d50, 0.5, 0.1), 'beltClamp' + b[0] + '_holder' + (i + 1), g);
        mk(bx(b[0] === 'L' ? b[4] : b[3] - 0.4, b[0] === 'L' ? b[3] + 0.4 : b[4], yy[0] + 0.4, yy[1] - 0.4, -50.2, -48.8), M(0x101010, 0.8, 0), 'beltClamp' + b[0] + '_belt' + (i + 1), g);
      });
    });

    /* ============================================================ HOTEND CARRIER
     * Everything that leaves with the hotend: hotend (heatsink), nozzle, sock, inlet plug, and the
     * hand tools that work on it. hotend 'out' = this group held below and in front of the head.
     */
    var carrier = grp('hotendCarrier', group);

    /* =============================================================== HOTEND */
    var he = part('hotend', grp('hotend', carrier));
    // inlet boss on top of the heatsink with its bore and a small chamfer (the "hotend inlet")
    mk(lathe([[1.15, 53], [3.5, 53], [3.5, 57.6], [3.2, 58], [2.0, 58], [1.15, 57.2], [1.15, 53]], 24), M(C.heatsink, 0.4, 0.5), 'hotend_neck', he);
    mk(new THREE.CircleGeometry(1.15, 16).rotateX(-HALF), M(0x050505, 0.95, 0, PO()), 'hotend_bore', he, 0, 53.05, 0);
    mk(rbox(-7.5, 6.7, 41.6, 53, -7.6, 7.6, 0.6), M(C.heatsink, 0.45, 0.5), 'hotend_heatsinkCore', he);
    for (var fi = 0; fi < 7; fi++) {
      var fy = 42.3 + fi * 1.62;
      mk(rbox(-10, 9.2, fy - 0.47, fy + 0.47, -8.6, 8.6, 0.3), M(C.heatsink, 0.4, 0.55), 'hotend_fin' + (fi + 1), he);
    }
    mk(rbox(-10, 9.2, 35.3, 40.6, -8.2, 8.4, 0.6), M(0x111213, 0.5, 0.2), 'hotend_labelPlate', he);
    decal(he, 'hotend_label', canvasTex(256, 64, function (ctx, w, h) {
      ctx.clearRect(0, 0, w, h); ctx.fillStyle = '#f2f2f2';
      ctx.font = '700 40px "Helvetica Neue", Arial, sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
      ctx.fillText('1.1 | 0.4', w / 2, h / 2 + 2);
    }), 16, 4.2, V(-0.4, 37.95, 8.46));

    // inletPlug: a short red PLA plug stuck inside the inlet bore (case study). Hidden by default.
    optionalPart('inletPlug', mk(lathe([[0, 48.6], [1.08, 48.6], [1.08, 56.9], [0.8, 57.15], [0, 57.25]], 16),
      M(C.red, 0.5, 0), 'inletPlug', carrier));

    /* ================================================================= SOCK */
    var sock = part('sock', grp('sock', carrier));
    mk(rbox(-8.9, 7.6, 16.5, 31.4, -8.5, 9.5, 2.2), M(C.sock, 0.92, 0), 'sock_upper', sock);
    mk(rbox(-8.15, 7.35, 4.2, 16.5, -8.1, 8.5, 4.2), M(C.sock, 0.92, 0), 'sock_lower', sock);
    decal(sock, 'sock_caution', canvasTex(256, 224, function (ctx, w, h) {
      // generic heat-warning mark (three heat waves + bar) and "CAUTION HOT"
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = '#f29a2e'; ctx.lineWidth = 11; ctx.lineCap = 'round';
      for (var i = 0; i < 3; i++) {
        var x = 96 + i * 32;
        ctx.beginPath(); ctx.moveTo(x, 30);
        ctx.bezierCurveTo(x - 18, 55, x + 18, 75, x, 100); ctx.stroke();
      }
      ctx.fillStyle = '#f29a2e';
      ctx.fillRect(78, 112, 100, 9);
      ctx.font = '700 34px "Helvetica Neue", Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('CAUTION HOT', w / 2, 170);
    }), 12.5, 10.9, V(-0.65, 24.2, 9.53));
    // sockMarkers: the three small orange marker dots on the sock's front face (v2 sock_led meshes)
    var smk = part('sockMarkers', grp('sockMarkers', sock));
    [-2.7, -0.4, 1.9].forEach(function (lx, i) {
      mk(rbox(lx - 1.0, lx + 1.0, 8.65, 9.95, 8.2, 8.75, 0.3), M(C.led, 0.4, 0, PO({ emissive: C.led, emissiveIntensity: 0.55 })), 'sock_led' + (i + 1), smk);
    });

    /* =============================================================== NOZZLE */
    var nz = part('nozzle', grp('nozzle', carrier));
    mk(lathe([[0, 0], [0.32, 0], [0.62, 0.25], [1.7, 2.8], [2.2, 3.6], [2.2, 4.9], [0, 4.9]], 32), M(C.brass, 0.3, 0.9), 'nozzle_tip', nz);
    mk(new THREE.CircleGeometry(0.22, 12).rotateX(HALF), M(0x050505, 0.9, 0), 'nozzle_bore', nz, 0, -0.01, 0);
    // nozzleBody: nozzle body that the ceramic heater presses on, plus the heat break up to the heatsink
    // (inside the sock; shows with the sock off or the hotend out). Own part so 'nozzle' stays the tip.
    var nzb = part('nozzleBody', grp('nozzleBody', carrier));
    mk(lathe([[0, 4.85], [2.6, 4.85], [2.6, 26], [1.6, 28.2], [1.6, 31.0], [0, 31.0]], 20), M(C.brass, 0.32, 0.85), 'nozzleBody_body', nzb);
    mk(lathe(ringPts(0, 1.55, 30.8, 35.4), 16), M(C.steel, 0.3, 0.85), 'nozzleBody_heatBreak', nzb);

    /* ============================================================ TOOLS (hidden by default)
     * Generic hand tools, approximate shapes, carried with the hotend so they stay on it in both
     * hotend states. Also exported as th.tools {cleaningNeedle, pliers, hexKeyH15, lighter}.
     */
    // toolNeedle: thin steel cleaning needle with a small handle, entering the nozzle tip from below
    var tN = optionalPart('toolNeedle', grp('toolNeedle', carrier));
    mk(rod(V(0, -32, 0), V(0, 2.2, 0), 0.2, 8), M(0xd8dbde, 0.25, 0.95), 'toolNeedle_wire', tN);
    mk(rod(V(0, -34.5, 0), V(0, -31.5, 0), 1.0, 10), M(C.steel, 0.3, 0.85), 'toolNeedle_ferrule', tN);
    mk(rod(V(0, -46, 0), V(0, -34.4, 0), 2.2, 14), M(0x2f6fb5, 0.5, 0.05), 'toolNeedle_handle', tN);
    // needle-nose pliers builder: jaw tips at the origin, the tool runs along +x, jaws close along z
    function makePliers(parent, name, gap) {
      var g = grp(name, parent);
      var hw = Math.max(0.3, gap);
      mk(ext('xz', [[0, hw], [17, hw + 0.4], [17, hw + 3.4], [0, hw + 1.1]], null, -1.15, 1.15, 0.2), M(0x9ea3a8, 0.35, 0.85), name + '_jawA', g);
      mk(ext('xz', [[0, -hw], [17, -hw - 0.4], [17, -hw - 3.4], [0, -hw - 1.1]], null, -1.15, 1.15, 0.2), M(0x9ea3a8, 0.35, 0.85), name + '_jawB', g);
      mk(rod(V(18.6, -1.8, 0), V(18.6, 1.8, 0), 2.7, 16), M(0x7d8287, 0.35, 0.85), name + '_pivot', g);
      mk(ext('xz', capsulePts(19, 1.6, 31, 4.2, 1.3, 4), null, -1.0, 1.0, 0.2), M(0x9ea3a8, 0.35, 0.85), name + '_armA', g);
      mk(ext('xz', capsulePts(19, -1.6, 31, -4.2, 1.3, 4), null, -1.0, 1.0, 0.2), M(0x9ea3a8, 0.35, 0.85), name + '_armB', g);
      mk(ext('xz', capsulePts(31, 4.2, 74, 9.5, 2.5, 6), null, -1.7, 1.7, 0.8), M(0xb8312a, 0.55, 0.02), name + '_gripA', g);
      mk(ext('xz', capsulePts(31, -4.2, 74, -9.5, 2.5, 6), null, -1.7, 1.7, 0.8), M(0xb8312a, 0.55, 0.02), name + '_gripB', g);
      return g;
    }
    // toolPliers: needle-nose pliers gripping filament residue at the hotend inlet
    var tP = optionalPart('toolPliers', grp('toolPliers', carrier));
    mk(rod(V(0, 56.0, 0), V(0, 63.6, 0), 0.875, 10), M(C.pla, 0.5, 0), 'toolPliers_residue', tP);
    var tPj = makePliers(tP, 'toolPliers_tool', 0.85);
    tPj.position.set(-1.6, 61.6, 0);
    tPj.rotation.set(0, 0, 0.28);
    // toolHexKey: L-shaped H1.5 hex key, short end glowing (heated), pushed into the inlet bore, its
    // long leg held in pliers
    var tK = optionalPart('toolHexKey', grp('toolHexKey', carrier));
    var KEY_Y = 67.4;
    mk(rod(V(0, 59.4, 0), V(0, KEY_Y - 1.4, 0), 0.75, 6), M(C.hexKey, 0.4, 0.7), 'toolHexKey_short', tK);
    mk(rod(V(0, 53.4, 0), V(0, 59.4, 0), 0.76, 6), M(0xff6a22, 0.45, 0.3, { emissive: 0xff4a10, emissiveIntensity: 1.1 }), 'toolHexKey_hotTip', tK);
    mk(new THREE.TorusGeometry(1.4, 0.75, 6, 8, HALF).rotateZ(0), M(C.hexKey, 0.4, 0.7), 'toolHexKey_bend', tK, -1.4, KEY_Y - 1.4, 0);
    mk(rod(V(-1.4, KEY_Y, 0), V(-44, KEY_Y, 0), 0.75, 6), M(C.hexKey, 0.4, 0.7), 'toolHexKey_long', tK);
    var tKp = makePliers(tK, 'toolHexKey_pliers', 0.75);
    tKp.position.set(-36, KEY_Y, -1.6);
    tKp.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(0, 0, 1), V(1, 0, 0), V(0, 1, 0)));
    // toolLighter: an ordinary gas lighter, its flame at the nozzle tip
    var tL = optionalPart('toolLighter', grp('toolLighter', carrier));
    var tLi = grp('toolLighter_body', tL);
    tLi.position.set(7.0, -13.5, 4.0);
    tLi.rotation.set(0, 0, 0.5);
    mk(rbox(-5.5, 5.5, -27, 0, -3.6, 3.6, 1.6), M(0xc23b22, 0.4, 0.02), 'toolLighter_case', tLi);
    mk(rbox(-5.5, 5.5, 0, 5.4, -3.6, 3.6, 0.6), M(C.steel, 0.35, 0.85), 'toolLighter_hood', tLi);
    mk(rod(V(-2.6, 6.6, -2.4), V(-2.6, 6.6, 2.4), 1.7, 14), M(0x6f7377, 0.5, 0.7), 'toolLighter_wheel', tLi);
    mk(new THREE.ConeGeometry(1.7, 9.0, 12).translate(2.2, 10.0, 0), M(0xffb02e, 0.6, 0, { emissive: 0xff8a10, emissiveIntensity: 1.2, transparent: true, opacity: 0.85 }), 'toolLighter_flame', tLi);
    mk(new THREE.ConeGeometry(0.8, 3.0, 10).translate(2.2, 6.9, 0), M(0x4a7dff, 0.6, 0, { emissive: 0x2a5aff, emissiveIntensity: 1.0, transparent: true, opacity: 0.8 }), 'toolLighter_flameCore', tLi);

    /* ========================================================= INTERNAL TUBE
     * Grey PTFE (4 mm OD / 2.5 mm ID). Seats ~10 mm into the collar, rises through the top
     * window and bends toward the cable chain (rear-right). Separate group: lift it with +y.
     */
    var DIR_TOP = V(0.8, 0, -0.6).normalize();
    var tubeBottom = V(0, L.collarTop - 10, 0);
    var tubePts = [];
    (function () {
      var yBend = 112, R = 16, i;
      for (i = 0; i <= 8; i++) tubePts.push(V(0, tubeBottom.y + (yBend - tubeBottom.y) * i / 8, 0));
      var cen = V(0, yBend, 0).add(DIR_TOP.clone().multiplyScalar(R));
      for (i = 1; i <= 12; i++) {
        var th = i / 12 * HALF;
        tubePts.push(cen.clone().add(DIR_TOP.clone().multiplyScalar(-R * Math.cos(th))).add(V(0, R * Math.sin(th), 0)));
      }
      var bendEnd = tubePts[tubePts.length - 1].clone();
      for (i = 1; i <= 10; i++) tubePts.push(bendEnd.clone().add(DIR_TOP.clone().multiplyScalar(25 * i / 10)));
    })();
    var tubeTopLocal = tubePts[tubePts.length - 1].clone();
    var tube = part('internalTube', grp('internalTube', group));
    var tubeCurve = new THREE.CatmullRomCurve3(tubePts, false, 'centripetal');
    mk(new THREE.TubeGeometry(tubeCurve, 96, 2.0, 14, false), M(C.tube, 0.35, 0, { side: THREE.DoubleSide }), 'internalTube_tube', tube);
    [[tubeBottom, V(0, -1, 0)], [tubeTopLocal, DIR_TOP]].forEach(function (e, i) {
      var rg = new THREE.RingGeometry(1.25, 2.0, 24);
      var m = mk(rg, M(C.tube, 0.4, 0, { side: THREE.DoubleSide }), 'internalTube_end' + (i ? 'Top' : 'Bottom'), tube, e[0].x, e[0].y, e[0].z);
      m.quaternion.setFromUnitVectors(V(0, 0, 1), e[1]);
    });
    var TUBE_LIFT = 15;

    /* ================================================================= STUB
     * 15 mm broken filament piece in the collar channel (hidden by default).
     */
    var stubGeo = new THREE.CylinderGeometry(0.875, 0.875, 15, 20, 1);
    (function () {
      var pa = stubGeo.attributes.position;
      for (var i = 0; i < pa.count; i++) if (pa.getY(i) > 7) pa.setY(i, pa.getY(i) - 0.5 + pa.getX(i) * 0.4);
      pa.needsUpdate = true;
      stubGeo.computeVertexNormals();
    })();
    var stub = optionalPart('stub', mk(stubGeo, M(C.filament, 0.45, 0.05), 'stub', sensorLift, 0, L.collarTop - 7.5, 0));

    /* testStrand: straight filament fed in from above through the collar for the extruder test; with
     * the hotend out it pokes out below the extruder (hidden by default). */
    optionalPart('testStrand', mk(rod(V(0, 44, 0), V(0, 118, 0), 0.875, 10), M(C.pla, 0.5, 0), 'testStrand', exAssy));

    /* paperSheet: a sheet of paper under the nozzle for the paper (feeler) test (hidden by default). */
    optionalPart('paperSheet', mk(bx(-35, 35, -0.22, -0.12, -45, 45), M(0xf7f7f2, 0.95, 0), 'paperSheet', group));

    /* ============================================================== ANCHORS */
    function W3(x, y, z) { return V(x, y, z).add(NOZZLE_WORLD); }
    var anchors = {};
    var bindings = [];
    // matrix of obj relative to the toolhead group (uses local matrices only: independent of
    // where assemble has put the group or the printer)
    var mRel = new THREE.Matrix4();
    function matRel(obj, out) {
      out.identity();
      var o = obj;
      while (o && o !== group) { o.updateMatrix(); out.premultiply(o.matrix); o = o.parent; }
      return out;
    }
    // fixed anchor (head-local point)
    function A(key, x, y, z) { anchors[key] = W3(x, y, z); return anchors[key]; }
    // anchor that rides with obj (head-local point at build time)
    function B(key, obj, x, y, z) {
      var p = V(x, y, z);
      var local = p.clone().applyMatrix4(matRel(obj, mRel).clone().invert());
      anchors[key] = W3(x, y, z);
      bindings.push({ key: key, obj: obj, p: local });
      return anchors[key];
    }
    function updateAnchors() {
      for (var i = 0; i < bindings.length; i++) {
        var b = bindings[i];
        anchors[b.key].copy(b.p).applyMatrix4(matRel(b.obj, mRel)).add(NOZZLE_WORLD);
      }
    }

    // --- v2 anchors (same keys and rest positions)
    B('nozzleTip', nz, 0, 0, 0);
    B('collar', collar, 0, L.collarTop, 0);                    // top centre of the collar lip
    anchors.tubeTop = tubeTopLocal.clone().add(NOZZLE_WORLD);  // free end of the internal tube (rest; assemble adds the lift)
    B('pressureScrew', ps, 10.3, 100.5, -1.5);
    A('coverConnector', 23.4, 110.9, -1.0);                    // top of the latch
    B('cutterLever', levIn, -30.2, 95, 9.5);                   // push point, upper end, outer face
    B('frontCoverGripL', fc, L.xl, 36, 25);
    B('frontCoverGripR', fc, L.xr, 36, 25);
    A('topOpening', (L.win.x0 + L.win.x1) / 2, L.yt, (L.win.z0 + L.win.z1) / 2);
    A('chainEnd', L.chain.x, L.yt, L.chain.z);                 // centre of the cable-chain hole, top surface
    B('fan', fc, L.fan.x, L.fan.y, L.zf);
    B('logoBand', fc, -23.36, 14.2, 10);                       // left side of the dark band (plain, no logo)
    anchors.tubeTopDir = DIR_TOP.clone();                      // direction (not a point)
    anchors.tubeBottom = tubeBottom.clone().add(NOZZLE_WORLD);
    anchors.collarPressDir = V(0, -1, 0);                      // direction (not a point)
    B('frontCoverPivot', fc, P_COVER.x, P_COVER.y, P_COVER.z);
    B('logoFront', fc, 7.2, 92.4, L.zf);                       // upper front face of the cover (plain)
    A('rodUpper', L.xc, L.yRodHi, L.zRod);                     // X-rod axes (points on the axis)
    A('rodLower', L.xc, L.yRodLo, L.zRod);
    B('driveGear', dg, -5.7, 73.3, -2.5);
    B('filamentSensor', fs, 0, 92, 0);
    B('hotend', he, -0.4, 46, 0);
    B('sock', sock, -0.65, 24, 9.5);
    B('extruderSmallCover', smallCover, -4.55, 62.8, 8.4);
    A('interfaceBoard', 9, 102, -7.4);
    B('stubTop', collar, 0, L.collarTop, 0);
    B('coverCableEntry', fc, 33.0, 103.0, 3.6);

    // --- v3 anchors (new). Fixed ones first.
    A('nozzleHome', 0, 0, 0);                  // nozzle tip with the hotend fitted: never moves (camera presets)
    A('headCentre', L.xc, 60, -10);            // middle of the toolhead body
    A('interfaceBoardScrewL', -12.2, 103.6, -7.4);
    A('interfaceBoardScrewR', 31.0, 103.6, -7.4);
    A('interfaceBoardScrews', 9.4, 103.6, -7.4);
    A('coverHallSensor', 31.0, 106.6, -6.8);
    A('fpcConnector', 10.9, 103.2, -5.6);
    B('fpcLatch', latchPiv.inner, 10.9, 105.15, -6.3);
    A('heatingBlock', -1, 31, -8.6);           // visual centre of the silver heating assembly
    anchors.heatingBase = anchors.heatingBlock; anchors.heatingAssembly = anchors.heatingBlock;
    A('heaterCeramic', 0, 14.5, -2.9);
    A('heatingBaseScrews', 0, 51.4, -8.6);
    for (var hsI = 0; hsI < 3; hsI++) A('heatingBaseScrew' + (hsI + 1), -5.6 + hsI * 5.6, 51.4, -8.6);
    A('heaterCable', 22, 24.6, 8.6);
    A('eddySensor', -1, 56.7, -2.6);
    A('eddySensorScrews', -0.7, 55.3, -6.9);
    A('eddyCable', -8.4, 50.5, -12.2);
    A('hotendFanDuct', 14.9, 42, 9.6);
    anchors.hotendAirDuct = anchors.hotendFanDuct;
    A('hotendFanDuctScrews', 16.2, 42, 10.4);
    A('hotendFanBody', 26.6, 42, 9.6);
    A('extruderMotor', MOT.x, MOT.y, -11.95);
    A('driveBearing', -5.7, 73.3, -10.5);
    anchors.extruderBearing = anchors.driveBearing;
    A('thBoard', 8, 68, TZ);
    for (var sk = 1; sk <= 6; sk++) A('thSocket' + sk, thSock[sk].x, thSock[sk].y, thSock[sk].z);
    A('heaterConnector', thSock[1].x, thSock[1].y, thSock[1].z - 1.0);
    A('thFoam', 12.5, 43, -55.2);
    A('thLedTop', LEDS.top[0], LEDS.top[1], TZ - 0.6);
    A('thLedLeft', LEDS.left[0], LEDS.left[1], TZ - 0.6);
    A('thLedRight', LEDS.right[0], LEDS.right[1], TZ - 0.6);
    A('thFpc', 8, 108.6, -38);
    A('toolheadCable', 2.6, 98, -46.4);
    A('toolheadCableTop', L.chain.x, 116.6, L.chain.z);
    A('beltClampL', -17.2, 69, -53);
    A('beltClampR', 33.2, 69, -53);
    A('beltEndL1', -23, 62, -49.5); A('beltEndL2', -23, 76, -49.5);
    A('beltEndR1', 39, 62, -49.5); A('beltEndR2', 39, 76, -49.5);
    A('frameMagnetsL', -21.75, 67, 4.1);
    A('frameMagnetsR', 37.75, 67, 4.1);
    A('cutterPinClip', PIV.x, PIV.y, 15.8);
    A('paperSheet', 0, -0.12, 0);
    // moving ones
    B('cutterScrew', cutterScrew, PIV.x, PIV.y, CS_Z + 1.3);
    B('cutterBlade', blade, -14, 59.3, 0.9);
    B('cutterBladeTip', blade, -0.9, 59.3, 2.1);
    B('cutterMagnet', cmag, -23.1, 92, 9.5);
    B('frontCoverMagnetsL', fc, -19.6, 67, 2.9);
    B('frontCoverMagnetsR', fc, 35.6, 67, 2.9);
    B('partFanBack', fc, L.fan.x, L.fan.y, 3.4);
    B('hotendInlet', he, 0, 58, 0);            // top of the hotend inlet bore
    B('hotendFront', he, -0.4, 46, 8.6);       // front face of the heatsink
    B('inletPlug', he, 0, 57.2, 0);
    B('sockMarkers', smk, -0.4, 9.3, 8.75);
    B('nozzleBody', nzb, 0, 15, 2.6);
    B('hotendClip', bailG, 0, 46, 10.3);       // front of the closed clip
    anchors.hotendLatch = anchors.hotendClip;
    B('hotendClipPlate', plateG, -10.75, 44, 2);
    B('hotendClipBail', bailG, 6.4, 46, 10.7);
    B('extruder', exAssy, 9, 77, 8);
    B('extruderOutlet', ex, 0, 62.5, 0);        // bottom of the extruder block, where filament leaves it (rides with the extruder)
    B('extruderBlock', ex, 9, 77, 8);
    B('extruderScrews', exScrews, 9, 80, 9.1);
    EXS.forEach(function (p, i) { B('extruderScrew' + (i + 1), exScrews, p.x, p.y, p.z + 1.1); });
    B('filamentChannel', chn, -4, 64, 0);
    B('channelFilament', chf, 0, 64, 0.875);
    B('bearing', brg, -5.7, 73.3, 8.6);
    B('idlerGear', idler, 5.7, 73.3, 4.4);
    B('gearInternals', gi, 8, 80, 5.2);
    B('pressureBlock', pblk, 7.2, 74, 5.2);
    B('springCap', cap, 10.3, 96.4, -1.5);
    B('filamentSensorScrews', fss, 0, 98.6, -4.8);
    B('filamentSensorRibbon', fsr, 8.2, 107.4, -6.8);
    anchors.sensorFpc = anchors.filamentSensorRibbon;
    B('testStrand', exAssy, 0, 48, 0);         // lower end (below the extruder)
    B('testStrandTop', exAssy, 0, 118, 0);
    B('toolNeedle', tN, 0, -20, 0);
    B('toolNeedleTip', tN, 0, 2.2, 0);
    B('toolPliers', tP, 30, 70, 0);
    B('toolPliersJaws', tP, 0, 61.6, 0);
    B('toolHexKey', tK, -22, KEY_Y, 0);
    B('toolHexKeyTip', tK, 0, 53.4, 0);
    B('toolLighter', tL, 13.5, -24.5, 4.0);
    tLi.updateMatrix();
    var flameP = V(2.2, 10.0, 0).applyMatrix4(tLi.matrix);
    B('toolLighterFlame', tL, flameP.x, flameP.y, flameP.z);

    group.userData = {
      module: 'toolhead',
      nozzleWorld: NOZZLE_WORLD.clone(),
      housing: { xLocal: [L.xl, L.xr], yLocal: [0, L.yt], zLocal: [L.zb, L.zf] },
      notes: 'Head-local origin = nozzle tip. Housing centre is 8 mm right of the nozzle. X rods at world y 372/426, z 76.5.'
    };

    /* ================================================================ STATE (CONTRACT section 5) */
    var STATE_VALUES = {
      frontCover: ['on', 'off', 'hanging'],
      housing: ['on', 'off'],
      hotend: ['in', 'out', 'unlatched'],   // 'unlatched' (extra): hotend fitted, clip open
      sock: ['on', 'off'],
      smallCover: ['on', 'off'],
      toolheadTube: ['in', 'out'],
      cutter: ['rest', 'pressed', 'swung'],
      extruder: ['on', 'off', 'open']
    };
    var STATE_KEYS = Object.keys(STATE_VALUES);
    var cur = { frontCover: 'on', housing: 'on', hotend: 'in', sock: 'on', smallCover: 'on', toolheadTube: 'in', cutter: 'rest', extruder: 'on' };
    var ALIAS = { hung: 'hanging', hang: 'hanging', removed: 'off' };
    function norm(k, v) {
      var vals = STATE_VALUES[k];
      if (v === true) v = vals[0];
      else if (v === false) v = vals.indexOf('off') >= 0 ? 'off' : vals[1];
      if (typeof v !== 'string') return null;
      v = v.trim();
      if (vals.indexOf(v) < 0 && ALIAS[v] && vals.indexOf(ALIAS[v]) >= 0) v = ALIAS[v];
      return vals.indexOf(v) >= 0 ? v : null;
    }
    // poses (all instant). HANG = v2 pose: moved right of the head, top edge hooked over the upper X rod.
    var HANG = { dx: 68, dy: -15, dz: -36.5, rx: 0.06 };
    var HOTEND_OUT = { p: V(-2, -46, 36), rx: 0.35 };
    var PLATE_OPEN = -0.95, BAIL_OPEN = 1.25;
    // 'off' / 'open': the lifted extruder sits at a fixed bench pose in front of the head, inside the
    // chamber, so close views see it (lifting it straight up put it behind the top frame bar). APPROXIMATE.
    var EXTRUDER_OFF = V(0, -30, 45);
    var coverPoseKey = 'on';
    var POSE = {
      frontCover: function (v) {
        frontCover.visible = v !== 'off';
        if (v === 'hanging') {
          frontCover.position.set(P_COVER.x + HANG.dx, P_COVER.y + HANG.dy, P_COVER.z + HANG.dz);
          frontCover.rotation.set(HANG.rx, 0, 0);
        } else {
          frontCover.position.copy(P_COVER);
          frontCover.rotation.set(0, 0, 0);
        }
        cable.visible = v !== 'off';            // 'off' = cover unplugged and set aside
        ccPlug.visible = ccLatch.visible = v !== 'off';
        var key = v === 'hanging' ? 'hanging' : 'on';
        if (key !== coverPoseKey) { coverPoseKey = key; buildCable(); }
      },
      housing: function (v) {
        var on = v !== 'off';
        mf.visible = on; rc.visible = on; topOpening.visible = on;
      },
      hotend: function (v) {
        if (v === 'out') { carrier.position.copy(HOTEND_OUT.p); carrier.rotation.set(HOTEND_OUT.rx, 0, 0); }
        else { carrier.position.set(0, 0, 0); carrier.rotation.set(0, 0, 0); }
        var open = v !== 'in';
        plateP.outer.rotation.set(0, open ? PLATE_OPEN : 0, 0);
        bailP.outer.rotation.set(0, open ? BAIL_OPEN : 0, 0);
      },
      sock: function (v) { sock.visible = v !== 'off'; },
      smallCover: function (v) { smallCover.visible = v !== 'off'; },
      toolheadTube: function (v) { tube.position.set(0, v === 'out' ? TUBE_LIFT : 0, 0); },
      cutter: function (v) {
        var ang = v === 'pressed' ? -0.05 : (v === 'swung' ? 0.62 : 0);
        lev.rotation.set(0, 0, ang);
        bladePiv.outer.rotation.set(0, 0, ang);
        blade.position.set(v === 'pressed' ? 2.8 : 0, 0, 0);
        cutterScrew.position.set(PIV.x, PIV.y, CS_Z + (v === 'swung' ? 2.4 : 0));
      },
      extruder: function (v) {
        var lifted = v !== 'on', open = v === 'open';
        if (lifted) exAssy.position.copy(EXTRUDER_OFF); else exAssy.position.set(0, 0, 0);
        // exploded view (on the lifted extruder): gears and their parts pulled out forward, sensor
        // and pressure screw lifted [EX] "Separate the Extruder front cover and extruder gear assembly"
        dg.position.set(DG.x, DG.y, open ? 18 : 0);
        idler.position.set(IG.x + (open ? 4 : 0), IG.y, open ? 18 : 0);
        pblk.position.set(open ? 9 : 0, 0, open ? 28 : 0);
        spr.position.set(open ? 9 : 0, open ? 8 : 0, open ? 28 : 0);
        cap.position.set(open ? 9 : 0, open ? 12 : 0, open ? 28 : 0);
        ps.position.set(PS.x, open ? 16 : 0, PS.z);
        sensorLift.position.set(0, open ? 13 : 0, 0);
        latchPiv.outer.rotation.set(lifted ? -1.6 : 0, 0, 0);
      }
    };
    function getState() { var r = {}; STATE_KEYS.forEach(function (k) { r[k] = cur[k]; }); return r; }
    function applyState(s) {
      if (s && typeof s === 'object') {
        STATE_KEYS.forEach(function (k) {
          if (!Object.prototype.hasOwnProperty.call(s, k) || s[k] == null) return;
          var v = norm(k, s[k]);
          if (!v) return;                   // unknown value: ignore, keep the current pose
          cur[k] = v;
          POSE[k](v);
        });
      }
      updateAnchors();
      group.updateMatrixWorld(true);
      return getState();
    }

    /* ---- front cover pose helper (v2 setter, kept) ---- */
    frontCover.userData.pivot = anchors.frontCoverPivot.clone();
    frontCover.userData.setOpen = function (t) {
      t = Math.max(0, Math.min(1, t || 0));
      frontCover.position.set(P_COVER.x, P_COVER.y, P_COVER.z + 35 * t);
      frontCover.rotation.x = -0.35 * t;
      coverPoseKey = t > 0 ? 'custom' : 'on';
      buildCable();
      updateAnchors();
    };

    // build in the default state (every part in place)
    STATE_KEYS.forEach(function (k) { POSE[k](cur[k]); });
    updateAnchors();
    // v2 anchor-only keys that content also uses as specs: alias them to the mesh they sit on,
    // so W.part() resolves and W.locate() follows the moving part.
    parts.nozzleTip = nz.getObjectByName('nozzle_tip');
    parts.tubeTop = tube.getObjectByName('internalTube_endTop');
    parts.stubTop = collar.getObjectByName('collar_lip');
    var restAnchors = {};
    Object.keys(anchors).forEach(function (k) { restAnchors[k] = anchors[k].clone(); });

    var toolParts = { cleaningNeedle: tN, pliers: tP, hexKeyH15: tK, lighter: tL };
    var toolAnchors = {
      cleaningNeedle: anchors.toolNeedle, needleTip: anchors.toolNeedleTip, pliers: anchors.toolPliers,
      pliersJaws: anchors.toolPliersJaws, hexKeyH15: anchors.toolHexKey, hexKeyTip: anchors.toolHexKeyTip,
      lighter: anchors.toolLighter, lighterFlame: anchors.toolLighterFlame
    };

    group.updateMatrixWorld(true);
    return {
      group: group, parts: parts, anchors: anchors, restAnchors: restAnchors,
      applyState: applyState, stateKeys: STATE_KEYS.slice(), stateValues: STATE_VALUES,
      state: getState, updateAnchors: updateAnchors,
      optionalParts: optional.slice(),
      tools: { parts: toolParts, anchors: toolAnchors, headRelative: true }
    };
  };
})();
