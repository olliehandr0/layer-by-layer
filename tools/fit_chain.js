#!/usr/bin/env node
/*
 * tools/fit_chain.js: relaxes the cable chain over the toolhead's travel and writes the shape table the model uses
 * (printers/bambu-p2s/model/chassis.js, L.chainShapes).
 *
 *   node tools/fit_chain.js          relax, check, and print the result
 *   node tools/fit_chain.js --write  also write the table into chassis.js
 *
 * Run it after changing the chain (mount, links, pitch, chain hole), the room it may use (L.chainRoom) or the
 * table's layout (L.chainShapes without its deg strings). Takes a minute or two.
 *
 * The chain is its links' headings in plan view. The first link leaves the mount heading +X; the last ends on the
 * toolhead's chain hole. For each point of a grid over the head's travel the chain is relaxed the way a real one
 * lies: as straight as it can be (least bending) while it keeps to its room. The room is L.chainRoom: the centre
 * line inside the walls by `margin`, clear of the toolhead's own tube and of the AP cover, no bend tighter than
 * bendR, and no two parts of the chain closer than selfGap (endGap to the chain hole). The table has two parts, each
 * with its own way of lying (L.chainShapes, `turn`): in each, the chain is placed at the middle point and the head is
 * then walked out to every other point in small steps, the chain relaxing as it goes, so it never jumps to another
 * way of lying and neighbouring shapes are alike. Then the model's own code (chainAngles in chassis.js, which blends
 * the table between its points) is checked on a fine grid and along a sweep of the whole travel: every shape must
 * keep to the room, and no link may jump except where the head crosses from one part to the other (reported on its
 * own). It exits non-zero if any check fails.
 */
'use strict';
var fs = require('fs'), path = require('path');
var FILE = path.join(__dirname, '..', 'printers', 'bambu-p2s', 'model', 'chassis.js');
var src = fs.readFileSync(FILE, 'utf8');
function between(a, b) {
  var i = src.indexOf(a), j = src.indexOf(b, i + 1);
  if (i < 0 || j < 0) throw new Error('chassis.js: cannot find ' + JSON.stringify(a) + ' .. ' + JSON.stringify(b));
  return src.slice(i, j);
}
var PI = Math.PI, opts = {}, L;
eval(between('    var L = {', '    var group = new THREE.Group();').replace('var L =', 'L ='));
var C = L.chainRoom, N = L.chainLinks, P = L.chainPitch, F = [L.chainFixedX, L.chainFixedZ];
var MAXTURN = P / C.bendR;                  // the most one link may turn from the one before (rad)
var S = L.chainShapes;                      // the grids (their sizes are kept; the headings are replaced)
var TOL = 0.5;                              // mm (or the equivalent) a checked shape may overshoot its room by

function headEnd(X, Y) { return [X - 128 + L.chainEndOffset.x, 128 - Y + L.chainEndOffset.z]; }
function jointsOf(th) {
  var p = [[F[0], F[1]]];
  for (var i = 0; i < N; i++) p.push([p[i][0] + P * Math.cos(th[i]), p[i][1] + P * Math.sin(th[i])]);
  return p;
}

/* ---------------------------------------------------------------- the room, as penalties
 * Each check gives how far (mm) a point is into a place it must not be, and the direction that gets it out.
 * Joints and link midpoints are checked; the chain's two ends are fixed. While the grid points are relaxed the room
 * keeps PAD further from the toolhead's tube and from itself, so the shapes the model blends between them keep to the
 * real room too (the walls are left as they are: with the head at the back the chain has little room behind it). */
var PAD = 0;
function pointPen(q, e, nearEnd, out) {
  var m = C.margin, d;
  if ((d = q[0] - (C.x1 - m)) > 0) out.push([d, -1, 0]);
  if ((d = C.x0 + m - q[0]) > 0) out.push([d, 1, 0]);
  if ((d = q[1] - (C.z1 - m)) > 0) out.push([d, 0, -1]);
  if ((d = C.z0 + m - q[1]) > 0) out.push([d, 0, 1]);
  if (!nearEnd) {                                   // the toolhead's tube, beside the chain hole: its box, rounded out by half
    var K = C.headTube, h = C.half + PAD, x0 = e[0] + K.x0, x1 = e[0] + K.x1, z0 = e[1] + K.z0, z1 = e[1] + K.z1;
    var cx = Math.max(x0, Math.min(x1, q[0])), cz = Math.max(z0, Math.min(z1, q[1])), gx = q[0] - cx, gz = q[1] - cz, g = Math.hypot(gx, gz);
    if (g > 1e-9) { if (g < h) out.push([h - g, gx / g, gz / g]); }
    else {
      var l = q[0] - x0, r = x1 - q[0], b = q[1] - z0, f = z1 - q[1], mn = Math.min(l, r, b, f);
      out.push(mn === l ? [l + h, -1, 0] : mn === r ? [r + h, 1, 0] : mn === b ? [b + h, 0, -1] : [f + h, 0, 1]);
    }
  }
  var ax = C.apCover.x1 + m - q[0], az = q[1] - (C.apCover.z0 - m);   // the AP cover, front left
  if (ax > 0 && az > 0) out.push(ax < az ? [ax, 1, 0] : [az, 0, -1]);
}
// the mount's link and the toolhead's link against each other: the head may come close to the mount (the model's
// collision checks keep the head itself off the mount block), the chain's own body may not
function endPair(i, j) { return i <= 1 && j >= N - 1; }
function gapOf(j) { return j === N ? C.endGap : C.selfGap + PAD; }   // j > i; joint N is the chain hole
// worst overshoot (mm; bends and self-distance included) of a whole shape; <= 0 when it keeps to its room.
// With why, also says which rule and where.
function overshoot(th, e, why) {
  var p = jointsOf(th), w = -1e9, i, j, o = [], what = '';
  function at(v, s) { if (v > w) { w = v; what = s; } }
  function pts(q, k) { o.length = 0; pointPen(q, e, Math.hypot(q[0] - e[0], q[1] - e[1]) < 18, o); o.forEach(function (v) { at(v[0], 'room at ' + k); }); }
  for (i = 1; i <= N; i++) {
    if (i < N) pts(p[i], 'joint ' + i);
    pts([(p[i][0] + p[i - 1][0]) / 2, (p[i][1] + p[i - 1][1]) / 2], 'link ' + i);
  }
  for (i = 0; i < N - 1; i++) at((Math.abs(th[i + 1] - th[i]) - MAXTURN) * C.bendR, 'bend at joint ' + (i + 1));
  for (i = 0; i <= N; i++) for (j = i + 3; j <= N; j++) if (!endPair(i, j)) at(gapOf(j) - Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]), 'joints ' + i + ' and ' + j);
  return why ? { w: w, what: what + ' (' + p.map(function (q) { return Math.round(q[0]) + ',' + Math.round(q[1]); }).join(' ') + ')' } : w;
}

/* ---------------------------------------------------------------- relaxation
 * Least squares over the headings (Levenberg-Marquardt). The residuals: each turn between links (the bending), a
 * turn past the bend limit, each point's depth into a place it may not be, each pair of the chain's parts closer
 * than selfGap, a light pull towards a reference shape (the neighbours) and, heaviest, the end's distance from the
 * chain hole. The room's weight is raised in steps, so a shape can first pass through an obstacle on its way to a
 * good place and is then pushed clear. */
var BEND_SAFE = 0.96, WB = 4000, WE = 1e6;
function residuals(th, e, ref, wref, wp, wantJ) {
  var p = jointsOf(th), R = [], J = [], i, j, o = [];
  var dp = [];                                  // dp[k][i] = d p_k / d th_i = P(-sin th_i, cos th_i) for i < k
  var sn = th.map(Math.sin), cs = th.map(Math.cos);
  function row() { var r = new Float64Array(N); return r; }
  // a residual that is a (weighted) linear function of points: sum_k w_k . p_k
  function ptRow(terms) {
    var r = row();
    terms.forEach(function (t) { for (var a = 1; a < t.k; a++) r[a] += P * (-sn[a] * t.gx + cs[a] * t.gz); });
    return r;
  }
  function push(v, jr) { R.push(v); if (wantJ) J.push(jr); }
  for (i = 0; i < N - 1; i++) {
    var dt = th[i + 1] - th[i], jr = wantJ ? row() : null;
    if (jr) { jr[i + 1] = 1; if (i > 0) jr[i] = -1; }
    push(dt, jr);
    var ex = Math.abs(dt) - MAXTURN * BEND_SAFE;
    if (ex > 0) {
      var s = dt > 0 ? 1 : -1, jb = wantJ ? row() : null, w = Math.sqrt(WB);
      if (jb) { jb[i + 1] = w * s; if (i > 0) jb[i] = -w * s; }
      push(w * ex, jb);
    }
  }
  if (ref) for (i = 1; i < N; i++) { var jf = wantJ ? row() : null, wr = Math.sqrt(wref); if (jf) jf[i] = wr; push(wr * (th[i] - ref[i]), jf); }
  var wq = Math.sqrt(wp);
  function pen(q, near, ka, kb) {
    o.length = 0; pointPen(q, e, near, o);
    o.forEach(function (v) {
      // depth grows against the escape direction; the point is (p_ka + p_kb) / 2
      push(wq * v[0], wantJ ? ptRow([{ k: ka, gx: -wq * v[1] / 2, gz: -wq * v[2] / 2 }, { k: kb, gx: -wq * v[1] / 2, gz: -wq * v[2] / 2 }]) : null);
    });
  }
  for (i = 1; i <= N; i++) {
    if (i < N) pen(p[i], Math.hypot(p[i][0] - e[0], p[i][1] - e[1]) < 18, i, i);
    var mid = [(p[i][0] + p[i - 1][0]) / 2, (p[i][1] + p[i - 1][1]) / 2];
    pen(mid, Math.hypot(mid[0] - e[0], mid[1] - e[1]) < 18, i - 1, i);
  }
  for (i = 0; i <= N; i++) for (j = i + 3; j <= N; j++) {
    if (endPair(i, j)) continue;
    var dx = p[j][0] - p[i][0], dz = p[j][1] - p[i][1], d = Math.hypot(dx, dz), gap = gapOf(j) + 2 - d;
    if (gap > 0 && d > 1e-9) push(wq * gap, wantJ ? ptRow([{ k: j, gx: -wq * dx / d, gz: -wq * dz / d }, { k: i, gx: wq * dx / d, gz: wq * dz / d }]) : null);
  }
  var we = Math.sqrt(WE);
  push(we * (p[N][0] - e[0]), wantJ ? ptRow([{ k: N + 1, gx: we, gz: 0 }]) : null);
  push(we * (p[N][1] - e[1]), wantJ ? ptRow([{ k: N + 1, gx: 0, gz: we }]) : null);
  return { R: R, J: J };
}
function cost(r) { var c = 0; r.R.forEach(function (v) { c += v * v; }); return c; }
function solveSym(A, b) {                       // Cholesky; A is n x n (arrays), b length n
  var n = b.length, Lm = [], i, j, k;
  for (i = 0; i < n; i++) { Lm.push(new Float64Array(n)); }
  for (i = 0; i < n; i++) for (j = 0; j <= i; j++) {
    var s = A[i][j];
    for (k = 0; k < j; k++) s -= Lm[i][k] * Lm[j][k];
    if (i === j) { if (s <= 1e-12) return null; Lm[i][i] = Math.sqrt(s); } else Lm[i][j] = s / Lm[j][j];
  }
  var y = new Float64Array(n), x = new Float64Array(n);
  for (i = 0; i < n; i++) { var t = b[i]; for (k = 0; k < i; k++) t -= Lm[i][k] * y[k]; y[i] = t / Lm[i][i]; }
  for (i = n - 1; i >= 0; i--) { var u = y[i]; for (k = i + 1; k < n; k++) u -= Lm[k][i] * x[k]; x[i] = u / Lm[i][i]; }
  return x;
}
function lm(th, e, ref, wref, wp, iters) {
  th = th.slice(); th[0] = 0;
  var cur = residuals(th, e, ref, wref, wp, true), c0 = cost(cur), lam = 1e-2, n = N - 1;
  for (var it = 0; it < iters; it++) {
    var A = [], g = new Float64Array(n), a, b, r;
    for (a = 0; a < n; a++) A.push(new Float64Array(n));
    for (r = 0; r < cur.R.length; r++) {
      var jr = cur.J[r], v = cur.R[r];
      for (a = 0; a < n; a++) {
        var ja = jr[a + 1]; if (!ja) continue;
        g[a] += ja * v;
        for (b = 0; b <= a; b++) A[a][b] += ja * jr[b + 1];
      }
    }
    for (a = 0; a < n; a++) for (b = 0; b < a; b++) A[b][a] = A[a][b];
    var improved = false;
    for (var tries = 0; tries < 12 && !improved; tries++) {
      var M2 = A.map(function (row, k) { var q = Float64Array.from(row); q[k] += lam * (row[k] + 1); return q; });
      var d = solveSym(M2, Array.from(g, function (v) { return -v; }));
      if (!d) { lam *= 10; continue; }
      var t = th.slice();
      for (a = 0; a < n; a++) t[a + 1] += Math.max(-0.3, Math.min(0.3, d[a]));
      var c1 = cost(residuals(t, e, ref, wref, wp, false));   // the Jacobian only for a step that is kept
      if (c1 < c0) { th = t; cur = residuals(t, e, ref, wref, wp, true); improved = c0 - c1 > 1e-9 * c0 ? true : 'flat'; c0 = c1; lam = Math.max(1e-7, lam / 3); }
      else lam *= 8;
    }
    if (!improved || improved === 'flat') break;
  }
  return th;
}
function onEnd(th, e) {                        // put the end exactly on the chain hole
  for (var it = 0; it < 30; it++) {
    var q = jointsOf(th)[N], rx = e[0] - q[0], rz = e[1] - q[1];
    if (rx * rx + rz * rz < 1e-10) return;
    var a = 0, b = 0, c = 0, i;
    for (i = 1; i < N; i++) { var sn = Math.sin(th[i]), cs = Math.cos(th[i]); a += sn * sn; b -= sn * cs; c += cs * cs; }
    var det = (a * c - b * b) * P * P || 1e-9, lx = (c * rx - b * rz) / det, lz = (a * rz - b * rx) / det;
    for (i = 1; i < N; i++) th[i] += P * (-Math.sin(th[i]) * lx + Math.cos(th[i]) * lz);
  }
}
var RAMP = [0.3, 3, 30, 300, 3000];
function relax(th, e, ref, wref) {
  RAMP.forEach(function (wp) { th = lm(th, e, ref, wref, wp, 60); });
  onEnd(th, e);
  return th;
}

/* ---------------------------------------------------------------- relax over the grids
 * The table has two parts that meet at X = seamX (see L.chainShapes). In each part:
 * 1. At the point in the middle the chain is relaxed from a spread of starting shapes (cubic curves leaving the mount
 *    and reaching the chain hole from different sides), and the least bent one that keeps to the room is kept.
 * 2. Spreading outwards from there, each point is reached by walking the head over from a placed neighbour in small
 *    steps, the chain relaxing at each step from where it was. So the chain keeps its shape (it does not jump to
 *    another way of lying) and neighbouring shapes are alike.
 * 3. A few rounds of each point relaxing again, pulled lightly towards its neighbours, smooth the table. */
function seedShape(e, a0, a1, r) {
  var c0 = Math.cos(a0 * PI / 180), s0 = Math.sin(a0 * PI / 180), c1 = Math.cos(a1 * PI / 180), s1 = Math.sin(a1 * PI / 180);
  function poly(k, m) {
    var o = [];
    for (var q = 0; q <= m; q++) {
      var t = q / m, u = 1 - t, A = u * u * u, B = 3 * u * u * t, Cc = 3 * u * t * t, D = t * t * t;
      o.push([A * F[0] + B * (F[0] + k * c0) + Cc * (e[0] + k * r * c1) + D * e[0], A * F[1] + B * (F[1] + k * s0) + Cc * (e[1] + k * r * s1) + D * e[1]]);
    }
    return o;
  }
  function len(p) { var s = 0; for (var q = 1; q < p.length; q++) s += Math.hypot(p[q][0] - p[q - 1][0], p[q][1] - p[q - 1][1]); return s; }
  var lo = 0, hi = 3000;
  for (var it = 0; it < 40; it++) { var mid = (lo + hi) / 2; if (len(poly(mid, 60)) < N * P) lo = mid; else hi = mid; }
  var pts = poly(lo, 400), cum = [0];
  for (var q = 1; q < pts.length; q++) cum.push(cum[q - 1] + Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]));
  var J = [], k2 = 1;
  for (var n = 0; n <= N; n++) {
    var sv = n * cum[cum.length - 1] / N;
    while (k2 < cum.length - 1 && cum[k2] < sv) k2++;
    var t2 = (sv - cum[k2 - 1]) / Math.max(1e-9, cum[k2] - cum[k2 - 1]);
    J.push([pts[k2 - 1][0] + (pts[k2][0] - pts[k2 - 1][0]) * t2, pts[k2 - 1][1] + (pts[k2][1] - pts[k2 - 1][1]) * t2]);
  }
  var th = [0], prev = 0;
  for (var m = 1; m < N; m++) {
    var a = Math.atan2(J[m + 1][1] - J[m][1], J[m + 1][0] - J[m][0]);
    while (a - prev > PI) a -= 2 * PI;
    while (a - prev < -PI) a += 2 * PI;
    th.push(a); prev = a;
  }
  return th;
}
var SEEDS = [];
[0, 45, 90].forEach(function (a0) { for (var a1 = 90; a1 <= 330; a1 += 40) [0.5, 1.5].forEach(function (r) { SEEDS.push([a0, a1, r]); }); });
var OK = 0.25;                                  // mm: a relaxed shape this close to its room is kept
var STEP = 3;                                   // mm: the head's step when it is walked from one point to the next
var WP = RAMP[RAMP.length - 1];
function shapeDist(a, b) { var A = jointsOf(a), B = jointsOf(b), d = 0; for (var q = 1; q < N; q++) d += Math.hypot(A[q][0] - B[q][0], A[q][1] - B[q][1]); return d / (N - 1); }
function bending(th) { var b = 0; for (var q = 0; q < N - 1; q++) b += (th[q + 1] - th[q]) * (th[q + 1] - th[q]); return b; }
function avg(list) { var t = []; for (var k = 0; k < N; k++) t.push(list.reduce(function (s, a) { return s + a[k]; }, 0) / list.length); return t; }
// relax in place: full weight on the room from the start, so the shape stays the way it lies
function settle(th, e, ref, wref, iters) { th = lm(th, e, ref, wref, WP, iters); onEnd(th, e); return th; }
// walk the head from (X0, Y0) to (X1, Y1) with the chain starting as th
function walk(th, X0, Y0, X1, Y1) {
  var n = Math.max(1, Math.ceil(Math.hypot(X1 - X0, Y1 - Y0) / STEP));
  for (var s = 1; s <= n; s++) {
    var e = headEnd(X0 + (X1 - X0) * s / n, Y0 + (Y1 - Y0) * s / n);
    th = settle(th, e, th, 0.02, 25);
  }
  return firm(th, headEnd(X1, Y1));
}
// at a grid point: relax, then raise the room's weight further so the shape keeps to it as closely as it can
function firm(th, e) {
  [WP, WP * 10, WP * 100].forEach(function (wp) { th = lm(th, e, null, 0, wp, 60); });
  onEnd(th, e);
  return th;
}

function fitPart(G, label) {
  var nodes = [];
  for (var j = 0; j < G.rows; j++) for (var i = 0; i < G.cols; i++) nodes.push({ i: i, j: j, X: G.x0 + i * G.dx, Y: G.y0 + j * G.dy, th: null });
  function node(i, j) { return i >= 0 && j >= 0 && i < G.cols && j < G.rows ? nodes[j * G.cols + i] : null; }
  function nbrs(n) { return [node(n.i - 1, n.j), node(n.i + 1, n.j), node(n.i, n.j - 1), node(n.i, n.j + 1)].filter(Boolean); }
  function over(n, th) { return overshoot(th || n.th, headEnd(n.X, n.Y)); }
  var start = node(Math.floor(G.cols / 2), Math.floor(G.rows / 2)), e0 = headEnd(start.X, start.Y), best = null;
  // the part's way of lying: the shape whose last link has turned nearest G.turn degrees from the first
  SEEDS.forEach(function (sd) {
    var th = firm(relax(seedShape(e0, sd[0], sd[1], sd[2]), e0, null, 0), e0), o = overshoot(th, e0);
    var cand = { th: th, o: o, t: Math.abs(th[N - 1] * 180 / PI - G.turn), c: bending(th) };
    var fa = cand.o <= OK, fb = best && best.o <= OK;
    if (!best || (fa !== fb ? fa : fa ? (Math.abs(cand.t - best.t) > 30 ? cand.t < best.t : cand.c < best.c) : cand.o < best.o)) best = cand;
  });
  if (best.o > OK || best.t > 45) throw new Error(label + ': no shape at X' + start.X + ' Y' + start.Y + ' lies the way the part asks (turn ' + G.turn + ')');
  start.th = best.th;
  var queue = [start], order = [];
  while (queue.length) {
    var n = queue.shift(); order.push(n);
    nbrs(n).forEach(function (m) {
      if (m.th) return;
      // walk over from every placed neighbour; keep the result that fits best and is most like them
      var placed = nbrs(m).filter(function (x) { return x.th; }), pick = null;
      placed.forEach(function (x) {
        var th = walk(x.th, x.X, x.Y, m.X, m.Y), o = over(m, th), c = 0;
        placed.forEach(function (y) { c += shapeDist(th, y.th); });
        var fa = o <= OK, fb = pick && pick.o <= OK;
        if (!pick || (fa !== fb ? fa : fa ? c < pick.c : o < pick.o)) pick = { th: th, o: o, c: c };
      });
      m.th = pick.th;
      queue.push(m);
    });
  }
  for (var round = 0; round < 4; round++) {
    order.forEach(function (n) {
      var e = headEnd(n.X, n.Y), near = nbrs(n).map(function (x) { return x.th; }), ref = avg(near);
      var t = firm(settle(n.th, e, ref, 0.05, 60), e), o0 = over(n), o1 = overshoot(t, e);
      var d0 = 0, d1 = 0;
      near.forEach(function (q) { d0 += shapeDist(n.th, q); d1 += shapeDist(t, q); });
      if (o1 <= Math.max(OK, o0) && d1 <= d0 + 1e-6) n.th = t;
    });
  }
  var steps = 0, sat = null, worst = -1e9, wat = null;
  nodes.forEach(function (n) {
    nbrs(n).forEach(function (m) { var d = shapeDist(n.th, m.th); if (d > steps) { steps = d; sat = [n.X, n.Y, m.X, m.Y]; } });
    var o = over(n); if (o > worst) { worst = o; wat = [n.X, n.Y]; }
  });
  console.log(label + ': relaxed at the grid points: worst overshoot of the narrowed room ' + worst.toFixed(2) + ' mm (X' + wat[0] + ' Y' + wat[1] +
    '); largest mean joint difference between neighbours ' + steps.toFixed(1) + ' mm (X' + sat[0] + ' Y' + sat[1] + ' / X' + sat[2] + ' Y' + sat[3] + ')');
  return nodes;
}

var t0 = Date.now();
PAD = 1.5;
var fitted = S.parts.map(function (G, k) { return fitPart(G, 'part ' + (k + 1) + ' (X ' + G.x0 + '..' + (G.x0 + G.dx * (G.cols - 1)) + ')'); });
process.stderr.write('relaxed in ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s\n');

/* ---------------------------------------------------------------- check with the model's own code */
PAD = 0;
var parts = S.parts.map(function (G, k) {
  var deg = [];
  fitted[k].forEach(function (n) { for (var q = 1; q < N; q++) deg.push(Math.round(n.th[q] * 1800 / PI)); });
  return { turn: G.turn, x0: G.x0, dx: G.dx, cols: G.cols, y0: G.y0, dy: G.dy, rows: G.rows, deg: deg.join(',') };
});
L.chainShapes = { seamX: S.seamX, parts: parts };
var chainAngles;
eval(between('    var chainTables = [];', '    /* end of the chain shape */').replace('function chainAngles(', 'chainAngles = function ('));
var worst = -1e9, wat = null;
for (var X2 = 0; X2 <= 256; X2 += 2) for (var Y2 = 0; Y2 <= 252; Y2 += 2) {
  var e2 = headEnd(X2, Y2), o2 = overshoot(chainAngles(e2[0], e2[1]), e2);
  if (o2 > worst) { worst = o2; wat = [X2, Y2]; }
}
// a serpentine sweep of the whole travel in 1 mm steps; the step across the seam is reported on its own
var jump = 0, jat = null, seamJump = 0, prev = null, prevX = null;
for (var Y3 = 0; Y3 <= 252; Y3 += 1) for (var c = 0; c <= 256; c++) {
  var X3 = Y3 % 2 ? 256 - c : c, e3 = headEnd(X3, Y3), J = jointsOf(chainAngles(e3[0], e3[1]));
  if (prev) {
    var crosses = (prevX < S.seamX) !== (X3 < S.seamX), d = 0;
    J.forEach(function (q, i) { d = Math.max(d, Math.hypot(q[0] - prev[i][0], q[1] - prev[i][1])); });
    if (crosses) seamJump = Math.max(seamJump, d);
    else if (d > jump) { jump = d; jat = [X3, Y3]; }
  }
  prev = J; prevX = X3;
}
var e4 = headEnd(wat[0], wat[1]);
console.log('blended between them (2 mm grid): worst overshoot ' + worst.toFixed(2) + ' mm (X' + wat[0] + ' Y' + wat[1] + ': ' + overshoot(chainAngles(e4[0], e4[1]), e4, true).what + ')');
console.log('largest joint move for a 1 mm head move: ' + jump.toFixed(2) + ' mm (X' + jat[0] + ' Y' + jat[1] + '); across the seam at X ' + S.seamX + ': ' + seamJump.toFixed(0) + ' mm');
var good = worst <= TOL && jump <= 4;
var text = 'chainShapes: { seamX: ' + S.seamX + ', parts: [\n' + parts.map(function (G) {
  return "        { turn: " + G.turn + ", x0: " + G.x0 + ", dx: " + G.dx + ", cols: " + G.cols + ", y0: " + G.y0 + ", dy: " + G.dy + ", rows: " + G.rows +
    ",\n          deg: '" + G.deg + "' }";
}).join(',\n') + '] }';
if (process.argv.indexOf('--write') > 0) {
  if (!good) { console.log('not written: the checks failed'); process.exit(1); }
  var re = /chainShapes: \{[\s\S]*?\}(?=,?\s*\/\/ end of chainShapes)/;
  if (!re.test(src)) throw new Error('chassis.js: no chainShapes table to replace');
  fs.writeFileSync(FILE, src.replace(re, function () { return text; }));
  console.log('wrote the table into ' + path.relative(process.cwd(), FILE));
} else if (process.argv.indexOf('--dump') > 0) {
  console.log(JSON.stringify(fitted.map(function (nodes) {
    return nodes.map(function (n) { return { X: n.X, Y: n.Y, o: +over0(n).toFixed(2), p: jointsOf(n.th).map(function (q) { return [Math.round(q[0]), Math.round(q[1])]; }) }; });
  })));
}
function over0(n) { return overshoot(n.th, headEnd(n.X, n.Y)); }
process.exit(good ? 0 : 1);
