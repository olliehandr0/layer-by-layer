/* engine/prints/industrial.js: mechanical and industrial parts for the printer to print live. */
(function () {
  'use strict';
  var L = window.PrintLibrary;

  // A round bore with a keyway notch cut towards +x (for a shaft with a key).
  function keyedBore(K, r, w, depth) {
    var a0 = Math.asin(w / 2 / r), pts = [], n = 20;
    for (var i = 0; i <= n; i++) {
      var a = a0 + (Math.PI * 2 - 2 * a0) * i / n;
      pts.push([r * Math.cos(a), r * Math.sin(a)]);
    }
    pts.push([depth, -w / 2], [depth, w / 2]);
    return K.polygon(pts);
  }

  // A spur gear outline with broad, flat topped teeth (half the pitch thick at the pitch circle).
  function spurOutline(K, teeth, m) {
    var rp = m * teeth / 2, ra = rp + m, rr = rp - 1.25 * m, s = Math.PI * 2 / teeth, pts = [];
    for (var i = 0; i < teeth; i++) {
      [[rr, 0.15], [rp, 0.25], [ra, 0.34], [ra, 0.66], [rp, 0.75], [rr, 0.85]].forEach(function (q) {
        var a = (i + q[1]) * s;
        pts.push([q[0] * Math.cos(a), q[0] * Math.sin(a)]);
      });
    }
    return K.polygon(pts);
  }

  L.add({
    id: 'spur-gear',
    title: 'Spur gear',
    category: 'industrial',
    blurb: 'A 20 tooth spur gear with a keyed hub and a lightened web, the kind that drives a small machine.',
    build: function (K) {
      // A thick toothed rim and a tall hub joined by a thinner web cut with lightening holes.
      var bore = keyedBore(K, 6, 4, 8.5), cut = [bore];
      for (var i = 0; i < 5; i++) {
        var a = i * 72 * Math.PI / 180 + Math.PI / 2;
        cut.push(K.circle(21 * Math.cos(a), 21 * Math.sin(a), 5.5));
      }
      return [
        K.extrude(K.holes(spurOutline(K, 20, 4), [K.circle(0, 0, 29)]), 0, 12),
        K.extrude(K.holes(K.circle(0, 0, 30), cut), 0, 5),
        K.extrude(K.holes(K.circle(0, 0, 13), [bore]), 0, 22)
      ];
    }
  });

  L.add({
    id: 'pipe-flange',
    title: 'Pipe flange',
    category: 'industrial',
    blurb: 'A weld neck pipe flange with an eight bolt circle, for joining two lengths of pipe or a pipe to a valve.',
    build: function (K) {
      // The bore stays the same all the way up: the tapered neck's hole is sized so it narrows to the pipe bore.
      var bore = 21.5, cut = [K.circle(0, 0, bore)];
      for (var i = 0; i < 8; i++) {
        var a = (i + 0.5) * Math.PI / 4;
        cut.push(K.circle(46 * Math.cos(a), 46 * Math.sin(a), 6));
      }
      return [
        K.extrude(K.holes(K.circle(0, 0, 58), cut), 0, 15),
        K.tube(0, 0, 32, bore * 32 / 26, 15, 40, { top: 26 / 32 }),
        K.tube(0, 0, 26, bore, 40, 52)
      ];
    }
  });

  L.add({
    id: 'pump-impeller',
    title: 'Pump impeller',
    category: 'industrial',
    blurb: 'An open pump impeller with seven curved vanes on a back plate, which spins to fling water out into the pump casing.',
    build: function (K) {
      var out = [K.cylinder(0, 0, 54, 0, 5)];
      var r0 = 12, r1 = 52, sweep = 62 * Math.PI / 180, half = 2.2, steps = 10;
      function at(t, th0) {
        var r = r0 + (r1 - r0) * t, th = th0 - sweep * Math.sqrt(t);
        return [r * Math.cos(th), r * Math.sin(th)];
      }
      for (var v = 0; v < 7; v++) {
        var th0 = v * Math.PI * 2 / 7, left = [], right = [];
        for (var i = 0; i <= steps; i++) {
          var t = i / steps, p = at(t, th0);
          var q = at(Math.min(1, t + 0.02), th0), b = at(Math.max(0, t - 0.02), th0);
          var tx = q[0] - b[0], ty = q[1] - b[1], len = Math.sqrt(tx * tx + ty * ty) || 1;
          var nx = -ty / len * half, ny = tx / len * half;
          left.push([p[0] + nx, p[1] + ny]);
          right.unshift([p[0] - nx, p[1] - ny]);
        }
        out.push(K.extrude(K.polygon(left.concat(right)), 5, 24));
      }
      out.push(K.tube(0, 0, 16, 6, 0, 36, { top: 0.7 }));
      return out;
    }
  });

  L.add({
    id: 'finned-heat-sink',
    title: 'Finned heat sink',
    category: 'industrial',
    blurb: 'A finned heat sink with bolt ears that spreads the heat from a chip or motor driver out into the air.',
    build: function (K) {
      var out = [K.extrude(K.holes(K.rect(0, 0, 96, 62, 4), [
        K.circle(-42, 20, 3), K.circle(42, 20, 3), K.circle(-42, -20, 3), K.circle(42, -20, 3)
      ]), 0, 6)];
      for (var i = 0; i < 9; i++) out.push(K.box(-32 + i * 8, 0, 6, 3, 62, 34));
      return out;
    }
  });
})();
