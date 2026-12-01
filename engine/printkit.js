/* engine/printkit.js: the shapes a printer model prints on the home page and the Vibe page.
 *
 *   window.PrintKit       shape kit (2D regions, upright solids) and checks. DOM-free; three.js r128 (global
 *                         THREE) is only needed to make geometry, so node can check prints without it.
 *   window.PrintLibrary   the prints: PrintLibrary.add({ id, title, category, blurb, build(K) }).
 *                         Print files (engine/prints/*.js) call add(); engine/printsim.js picks one and prints it.
 *
 * Units are mm. Print frame: x to the right, y away from the viewer (to the back of the printer), z up.
 * The origin is the centre of the plate surface, so an object stands on z = 0.
 *
 * 2D regions: { outer: [[x, y], ...], holes: [[[x, y], ...], ...] }
 *   K.rect(cx, cy, w, d, r)             rectangle, r = corner radius (0: sharp corners)
 *   K.circle(cx, cy, r, n)              circle with n segments (default: from the radius)
 *   K.ring(cx, cy, rOut, rIn)           washer
 *   K.slot(x1, y1, x2, y2, r)           stadium: a rounded slot between two centres
 *   K.polygon([[x, y], ...])            any simple polygon, either winding
 *   K.gear(cx, cy, teeth, module)       spur gear outline (pitch diameter = teeth x module)
 *   K.star(cx, cy, points, rOut, rIn)
 *   K.holes(region, [region, ...])      cut holes (the outer ring of each) into a region
 *   K.move(region, dx, dy)   K.turn(region, degrees, cx, cy)   K.scale(region, sx, sy, cx, cy)
 * Solids: all upright (they grow along z), so every layer has a plain cross-section to print.
 *   K.extrude(region, z0, z1, o)        prism; o.top scales the top face (1 = straight walls, 0.6 = tapered)
 *   K.box(cx, cy, z0, w, d, h, o)       extrude(rect(cx, cy, w, d, o.r), z0, z0 + h, o)
 *   K.cylinder(cx, cy, r, z0, z1, o)    o.r2 = top radius (a cone or frustum), o.n = segments
 *   K.tube(cx, cy, rOut, rIn, z0, z1, o)
 *   K.sphere(cx, cy, cz, r, o)          ball; keep cz - r >= 0 (it must not go into the plate)
 * Every solid takes o.color: 0-3, the AMS slot to print it in. Without it, the solid takes the print's colour.
 */
(function () {
  'use strict';
  var G = typeof window !== 'undefined' ? window : globalThis;
  var TAU = Math.PI * 2;

  /* ------------------------------------------------------------------ 2D */
  function area(p) {
    var a = 0;
    for (var i = 0, n = p.length; i < n; i++) { var q = p[i], r = p[(i + 1) % n]; a += q[0] * r[1] - r[0] * q[1]; }
    return a / 2;
  }
  function ccw(p) { return area(p) < 0 ? p.slice().reverse() : p.slice(); }
  function cw(p) { return area(p) > 0 ? p.slice().reverse() : p.slice(); }
  function clean(p) {
    var out = [];
    p.forEach(function (q) {
      var x = +q[0], y = +q[1];
      if (!isFinite(x) || !isFinite(y)) return;
      var l = out[out.length - 1];
      if (!l || Math.abs(l[0] - x) > 1e-6 || Math.abs(l[1] - y) > 1e-6) out.push([x, y]);
    });
    var f = out[0], l2 = out[out.length - 1];
    if (out.length > 1 && Math.abs(f[0] - l2[0]) < 1e-6 && Math.abs(f[1] - l2[1]) < 1e-6) out.pop();
    return out;
  }
  function region(outer, holes) {
    return { outer: ccw(clean(outer)), holes: (holes || []).map(function (h) { return cw(clean(h)); }) };
  }
  function asRegion(r) { return Array.isArray(r) ? region(r) : r; }
  function segs(r) { return Math.max(12, Math.min(96, Math.round(r * 1.4))); }
  function circlePts(cx, cy, r, n) {
    n = n || segs(r);
    var p = [];
    for (var i = 0; i < n; i++) { var a = i / n * TAU; p.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    return p;
  }
  function rectPts(cx, cy, w, d, r) {
    r = Math.max(0, Math.min(+r || 0, w / 2 - 0.01, d / 2 - 0.01));
    if (!r) return [[cx - w / 2, cy - d / 2], [cx + w / 2, cy - d / 2], [cx + w / 2, cy + d / 2], [cx - w / 2, cy + d / 2]];
    var p = [], seg = Math.max(3, Math.min(10, Math.round(r)));
    [[cx + w / 2 - r, cy - d / 2 + r, -Math.PI / 2], [cx + w / 2 - r, cy + d / 2 - r, 0],
      [cx - w / 2 + r, cy + d / 2 - r, Math.PI / 2], [cx - w / 2 + r, cy - d / 2 + r, Math.PI]].forEach(function (c) {
      for (var i = 0; i <= seg; i++) { var a = c[2] + i / seg * Math.PI / 2; p.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]); }
    });
    return p;
  }
  function slotPts(x1, y1, x2, y2, r) {
    var a = Math.atan2(y2 - y1, x2 - x1), p = [], n = Math.max(6, Math.round(segs(r) / 2));
    for (var i = 0; i <= n; i++) { var t = a - Math.PI / 2 + i / n * Math.PI; p.push([x2 + r * Math.cos(t), y2 + r * Math.sin(t)]); }
    for (var j = 0; j <= n; j++) { var u = a + Math.PI / 2 + j / n * Math.PI; p.push([x1 + r * Math.cos(u), y1 + r * Math.sin(u)]); }
    return p;
  }
  function gearPts(cx, cy, teeth, m) {
    teeth = Math.max(6, Math.round(teeth));
    var rp = m * teeth / 2, ra = rp + m, rr = Math.max(m, rp - 1.25 * m), s = TAU / teeth, p = [];
    for (var i = 0; i < teeth; i++) {
      var a0 = i * s;
      [[rr, 0], [rr, 0.06], [ra, 0.24], [ra, 0.42], [rr, 0.6]].forEach(function (q) {
        var a = a0 + q[1] * s;
        p.push([cx + q[0] * Math.cos(a), cy + q[0] * Math.sin(a)]);
      });
    }
    return p;
  }
  function starPts(cx, cy, n, r1, r2) {
    var p = [];
    for (var i = 0; i < n * 2; i++) { var a = Math.PI / 2 + i / (n * 2) * TAU, r = i % 2 ? r2 : r1; p.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    return p;
  }
  function mapRegion(rg, fn) {
    rg = asRegion(rg);
    return region(rg.outer.map(fn), rg.holes.map(function (h) { return h.map(fn); }));
  }
  function bounds2(pts) {
    var b = [Infinity, Infinity, -Infinity, -Infinity];
    pts.forEach(function (q) { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); });
    return b;
  }
  function inside(pt, ring) {
    var x = pt[0], y = pt[1], c = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var a = ring[i], b = ring[j];
      if (((a[1] > y) !== (b[1] > y)) && (x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0])) c = !c;
    }
    return c;
  }

  /* ------------------------------------------------------------------ solids */
  // A solid: { kind, z0, z1, color, section(z) -> [ring, ...] (outer first, then holes) or null, geometry(THREE) }
  function prism(rg, z0, z1, o) {
    o = o || {};
    rg = asRegion(rg);
    var top = o.top != null ? +o.top : 1, bb = bounds2(rg.outer), cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
    if (z1 < z0) { var t = z0; z0 = z1; z1 = t; }
    function sc(z) { return 1 + (top - 1) * Math.max(0, Math.min(1, (z - z0) / ((z1 - z0) || 1))); }
    return {
      kind: 'extrude', z0: z0, z1: z1, color: o.color, region: rg,
      section: function (z) {
        if (z < z0 - 1e-6 || z > z1 + 1e-6) return null;
        var s = sc(z), f = function (q) { return [cx + (q[0] - cx) * s, cy + (q[1] - cy) * s]; };
        return [rg.outer.map(f)].concat(rg.holes.map(function (h) { return h.map(f); }));
      },
      geometry: function (THREE) {
        var V2 = THREE.Vector2;
        var shape = new THREE.Shape(rg.outer.map(function (q) { return new V2(q[0], q[1]); }));
        rg.holes.forEach(function (h) { shape.holes.push(new THREE.Path(h.map(function (q) { return new V2(q[0], q[1]); }))); });
        var g = new THREE.ExtrudeGeometry(shape, { depth: z1 - z0, bevelEnabled: false, curveSegments: 1, steps: 1 });
        var pa = g.attributes.position;
        for (var i = 0; i < pa.count; i++) {
          var z = pa.getZ(i), s = 1 + (top - 1) * (z / ((z1 - z0) || 1));
          pa.setXYZ(i, cx + (pa.getX(i) - cx) * s, cy + (pa.getY(i) - cy) * s, z + z0);
        }
        pa.needsUpdate = true;
        g.computeVertexNormals();
        return g;
      }
    };
  }
  function cylinder(cx, cy, r, z0, z1, o) {
    o = o || {};
    var r2 = o.r2 != null ? +o.r2 : r, n = o.n || segs(Math.max(r, r2));
    if (z1 < z0) { var t = z0; z0 = z1; z1 = t; }
    return {
      kind: 'cylinder', z0: z0, z1: z1, color: o.color,
      section: function (z) {
        if (z < z0 - 1e-6 || z > z1 + 1e-6) return null;
        var rz = r + (r2 - r) * ((z - z0) / ((z1 - z0) || 1));
        return rz > 0.2 ? [circlePts(cx, cy, rz, n)] : null;
      },
      geometry: function (THREE) {
        var g = new THREE.CylinderGeometry(r2, r, z1 - z0, n, 1);
        g.rotateX(Math.PI / 2);
        g.translate(cx, cy, z0 + (z1 - z0) / 2);
        return g;
      }
    };
  }
  function sphere(cx, cy, cz, r, o) {
    o = o || {};
    var z0 = cz - r, z1 = cz + r;
    return {
      kind: 'sphere', z0: z0, z1: z1, color: o.color,
      section: function (z) {
        var d = z - cz;
        if (Math.abs(d) >= r) return null;
        var rz = Math.sqrt(r * r - d * d);
        return rz > 0.3 ? [circlePts(cx, cy, rz, segs(r))] : null;
      },
      geometry: function (THREE) {
        var g = new THREE.SphereGeometry(r, Math.max(16, Math.min(40, Math.round(r * 1.2))), Math.max(10, Math.min(24, Math.round(r * 0.8))));
        g.translate(cx, cy, cz);
        return g;
      }
    };
  }

  var K = {
    rect: function (cx, cy, w, d, r) { return region(rectPts(cx, cy, w, d, r)); },
    circle: function (cx, cy, r, n) { return region(circlePts(cx, cy, r, n)); },
    ring: function (cx, cy, rOut, rIn) { return region(circlePts(cx, cy, rOut), [circlePts(cx, cy, rIn)]); },
    slot: function (x1, y1, x2, y2, r) { return region(slotPts(x1, y1, x2, y2, r)); },
    polygon: function (pts) { return region(pts); },
    gear: function (cx, cy, teeth, m) { return region(gearPts(cx, cy, teeth, m || 2)); },
    star: function (cx, cy, n, r1, r2) { return region(starPts(cx, cy, n, r1, r2)); },
    holes: function (rg, list) {
      rg = asRegion(rg);
      return region(rg.outer, rg.holes.concat((list || []).map(function (h) { return asRegion(h).outer; })));
    },
    move: function (rg, dx, dy) { return mapRegion(rg, function (q) { return [q[0] + dx, q[1] + dy]; }); },
    turn: function (rg, deg, cx, cy) {
      var a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      cx = cx || 0; cy = cy || 0;
      return mapRegion(rg, function (q) { var x = q[0] - cx, y = q[1] - cy; return [cx + x * c - y * s, cy + x * s + y * c]; });
    },
    scale: function (rg, sx, sy, cx, cy) {
      sy = sy == null ? sx : sy; cx = cx || 0; cy = cy || 0;
      return mapRegion(rg, function (q) { return [cx + (q[0] - cx) * sx, cy + (q[1] - cy) * sy]; });
    },
    extrude: prism,
    box: function (cx, cy, z0, w, d, h, o) { return prism(region(rectPts(cx, cy, w, d, o && o.r)), z0, z0 + h, o); },
    cylinder: cylinder,
    tube: function (cx, cy, rOut, rIn, z0, z1, o) { return prism(region(circlePts(cx, cy, rOut), [circlePts(cx, cy, rIn)]), z0, z1, o); },
    sphere: sphere
  };

  /* ------------------------------------------------------------------ checks (node and the browser) */
  // For contributors and tests: does a print stand on the plate, fit the printer, and print without floating parts?
  // even-odd over every ring of a section, so a point over a hole is not over material
  function inSection(q, rings) { var c = false; for (var i = 0; i < rings.length; i++) if (inside(q, rings[i])) c = !c; return c; }
  // points just inside the material at every corner and edge midpoint of a section (outer rings run anticlockwise
  // and holes clockwise, so the material is on the left of each edge)
  function probes(rings) {
    var out = [];
    rings.forEach(function (ring) {
      var n = ring.length;
      function left(k) { var a = ring[k % n], b = ring[(k + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.sqrt(dx * dx + dy * dy) || 1; return [-dy / l, dx / l]; }
      for (var k = 0; k < n; k++) {
        var a = ring[k], b = ring[(k + 1) % n], m = left(k), p = left(k + n - 1), bx = m[0] + p[0], by = m[1] + p[1], bl = Math.sqrt(bx * bx + by * by) || 1;
        out.push([a[0] + bx / bl * 0.02, a[1] + by / bl * 0.02]);
        out.push([(a[0] + b[0]) / 2 + m[0] * 0.02, (a[1] + b[1]) / 2 + m[1] * 0.02]);
      }
    });
    return out;
  }
  // do two sections' outlines cross anywhere? (two boundaries that cross always share some material)
  function crosses(A, B) {
    function o(p, q, r) { return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); }
    return A.some(function (a) {
      return B.some(function (b) {
        for (var i = 0, n = a.length; i < n; i++) for (var j = 0, m = b.length; j < m; j++) {
          var p = a[i], q = a[(i + 1) % n], r = b[j], t = b[(j + 1) % m];
          if (o(p, q, r) * o(p, q, t) < 0 && o(r, t, p) * o(r, t, q) < 0) return true;
        }
        return false;
      });
    });
  }
  // does the solid below hold this one up: do their sections share any material?
  function sharesMaterial(own, below) {
    return probes(own).some(function (q) { return inSection(q, below); }) ||
      probes(below).some(function (q) { return inSection(q, own); }) || crosses(own, below);
  }

  function check(def, limits) {
    limits = limits || { half: 95, minH: 10, maxH: 150, maxSolids: 24, maxTris: 9000 };
    var problems = [], solids = null;
    if (!def || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(def.id || '')) problems.push('id must be lowercase words joined by hyphens');
    if (!def || !def.title) problems.push('title is missing');
    if (!def || ['tools', 'toys', 'organisers', 'industrial'].indexOf(def.category) < 0) problems.push('category must be tools, toys, organisers or industrial');
    try { solids = def.build(K); } catch (e) { problems.push('build() failed: ' + (e && e.message)); }
    if (!Array.isArray(solids) || !solids.length) return { ok: false, problems: problems.concat(['build() returned no solids']) };
    if (solids.length > limits.maxSolids) problems.push('more than ' + limits.maxSolids + ' solids');
    var zMin = Infinity, zMax = -Infinity, xy = [Infinity, Infinity, -Infinity, -Infinity];
    solids.forEach(function (s, i) {
      if (!s || typeof s.section !== 'function') { problems.push('solid ' + i + ' is not a kit solid'); return; }
      zMin = Math.min(zMin, s.z0); zMax = Math.max(zMax, s.z1);
      if (s.color != null && [0, 1, 2, 3].indexOf(s.color) < 0) problems.push('solid ' + i + ': color must be 0-3');
      for (var k = 0; k <= 8; k++) {
        var sec = s.section(s.z0 + (s.z1 - s.z0) * k / 8);
        if (sec) sec[0].forEach(function (q) { xy[0] = Math.min(xy[0], q[0]); xy[1] = Math.min(xy[1], q[1]); xy[2] = Math.max(xy[2], q[0]); xy[3] = Math.max(xy[3], q[1]); });
      }
    });
    if (zMin < -0.01) problems.push('something goes below the plate (z ' + zMin.toFixed(1) + ')');
    if (zMin > 0.01) problems.push('nothing stands on the plate (lowest z ' + zMin.toFixed(1) + ')');
    if (zMax - Math.max(0, zMin) < limits.minH) problems.push('lower than ' + limits.minH + ' mm');
    if (zMax > limits.maxH) problems.push('taller than ' + limits.maxH + ' mm');
    if (Math.max(-xy[0], -xy[1], xy[2], xy[3]) > limits.half) problems.push('wider than ' + (limits.half * 2) + ' mm (x ' + xy[0].toFixed(0) + '..' + xy[2].toFixed(0) + ', y ' + xy[1].toFixed(0) + '..' + xy[3].toFixed(0) + ')');
    // every solid that starts above the plate must start on something
    solids.forEach(function (s, i) {
      if (!s || typeof s.section !== 'function' || s.z0 <= 0.3) return;
      var zb = s.kind === 'sphere' ? s.z0 + Math.min(1.2, (s.z1 - s.z0) * 0.05) : s.z0 + 0.05;
      var own = s.section(zb);
      // a cone that starts at a point has no section at its very bottom: use the first one up
      for (var st = 1; !own && st <= 40; st++) own = s.section(Math.min(s.z1, zb + (s.z1 - s.z0) * st / 40));
      if (!own) return;
      var held = solids.some(function (o, j) {
        if (j === i || !o || o.z0 > s.z0 - 0.05 || o.z1 < s.z0 - 0.4) return false;
        var below = o.section(Math.max(o.z0, Math.min(o.z1, s.z0 - 0.3)));
        return !!below && sharesMaterial(own, below);
      });
      if (!held) problems.push('solid ' + i + ' (' + s.kind + ') starts at z ' + s.z0.toFixed(1) + ' with nothing under it');
    });
    var tris = 0;
    if (G.THREE) solids.forEach(function (s) {
      try {
        var g = s.geometry(G.THREE);
        tris += g.index ? g.index.count / 3 : g.attributes.position.count / 3;
        g.dispose();
      } catch (e) { problems.push('geometry failed: ' + (e && e.message)); }
    });
    if (tris > limits.maxTris) problems.push('too many triangles (' + Math.round(tris) + ' > ' + limits.maxTris + ')');
    return { ok: !problems.length, problems: problems, height: zMax, size: [xy[2] - xy[0], xy[3] - xy[1], zMax], triangles: Math.round(tris), solids: solids.length };
  }

  G.PrintKit = { K: K, check: check, inside: inside, bounds: bounds2, area: area };

  var LIB = G.PrintLibrary = G.PrintLibrary || { items: [] };
  if (!LIB.add) {
    LIB.add = function (def) {
      if (!def || !def.id || typeof def.build !== 'function') return;
      for (var i = 0; i < LIB.items.length; i++) if (LIB.items[i].id === def.id) { LIB.items[i] = def; return; }
      LIB.items.push(def);
    };
  }
})();
