/* engine/prints/organisers.js: desk and drawer organisers for the printer model to print. */
(function () {
  'use strict';
  var L = window.PrintLibrary;

  // A shallow tray with one long compartment at the back and three square ones at the front.
  L.add({
    id: 'drawer-tray',
    title: 'Drawer organiser tray',
    category: 'organisers',
    blurb: 'A shallow tray with four compartments that keeps pens, clips and odds and ends tidy in a desk drawer.',
    build: function (K) {
      var W = 130, D = 90, H = 30, t = 3.5;
      var xi = W / 2 - t, yi = D / 2 - t, ySplit = 6;
      var cw = (2 * xi - 2 * t) / 3;
      var cells = [K.rect(0, (ySplit + t + yi) / 2, 2 * xi, yi - ySplit - t, 3)];
      for (var i = 0; i < 3; i++) cells.push(K.rect(-xi + cw / 2 + i * (cw + t), (ySplit - yi) / 2, cw, yi + ySplit, 3));
      return [
        // The floor sits just inside the outer wall so the two never share a face.
        K.box(0, 0, 0, W - t, D - t, t, { r: 4 }),
        K.extrude(K.holes(K.rect(0, 0, W, D, 6), cells), 0, H)
      ];
    }
  });

  // Three hexagonal cups of different heights joined side by side, like a small honeycomb.
  L.add({
    id: 'hex-pen-cup',
    title: 'Hexagonal pen cup',
    category: 'organisers',
    blurb: 'Three joined hexagonal cups of different heights that hold pens, pencils and scissors on a desk.',
    build: function (K) {
      var R = 30, t = 4, ap = R * Math.cos(Math.PI / 6);
      var cups = [[0, 14, 96], [-ap, 14 - 1.5 * R, 76], [ap, 14 - 1.5 * R, 58]];
      var out = [];
      cups.forEach(function (c) {
        // Floor inset to the middle of the wall, so its sides hide inside the wall.
        out.push(K.extrude(K.turn(K.circle(c[0], c[1], R - t / 2, 6), 30, c[0], c[1]), 0, 4));
        out.push(K.extrude(K.turn(K.holes(K.circle(c[0], c[1], R, 6), [K.circle(c[0], c[1], R - t, 6)]), 30, c[0], c[1]), 0, c[2]));
      });
      return out;
    }
  });

  // A comb seen from above: five keyhole slots with flared mouths open to the front, each a round cable seat
  // behind a narrow neck, and a screw tab at each end.
  L.add({
    id: 'cable-comb',
    title: 'Cable organiser comb',
    category: 'organisers',
    blurb: 'A screw-down comb with five keyhole slots that holds charging cables apart and stops them sliding off the back of the desk.',
    build: function (K) {
      var W = 116, D = 36, H = 20, c = 5, f = 3, r = 6.5, yc = 2, ch = 4, pitch = 22, pts = [];
      var d = Math.asin(c / 2 / r), y0 = yc - r * Math.cos(d), fy = -D / 2;
      pts.push([-W / 2 + ch, fy]);
      for (var i = 0; i < 5; i++) {
        var x = (i - 2) * pitch;
        pts.push([x - c / 2 - f, fy], [x - c / 2, fy + f], [x - c / 2, y0]);
        for (var k = 1; k < 16; k++) {
          var a = (-Math.PI / 2 - d) - k / 16 * (2 * Math.PI - 2 * d);
          pts.push([x + r * Math.cos(a), yc + r * Math.sin(a)]);
        }
        pts.push([x + c / 2, y0], [x + c / 2, fy + f], [x + c / 2 + f, fy]);
      }
      pts.push([W / 2 - ch, fy], [W / 2, fy + ch], [W / 2, D / 2 - ch], [W / 2 - ch, D / 2],
        [-W / 2 + ch, D / 2], [-W / 2, D / 2 - ch], [-W / 2, fy + ch]);
      // A screw tab at each end, tucked into the solid end wall so the cable slots stay open right through.
      function tab(s) { return K.extrude(K.holes(K.slot(s * W / 2, 0, s * (W / 2 + 8), 0, 7), [K.circle(s * (W / 2 + 8), 0, 3, 20)]), 0, 4); }
      return [tab(-1), tab(1), K.extrude(K.polygon(pts), 0, H)];
    }
  });

  // Three stepped rows of holes: AAA cells at the front, AA cells behind, each row higher than the last.
  L.add({
    id: 'battery-holder',
    title: 'Battery holder',
    category: 'organisers',
    blurb: 'A stepped block with rows of holes that stores AA and AAA batteries upright so you can see what is left.',
    build: function (K) {
      var W = 116, back = 31, out = [];
      var rows = [
        { y: -24, d: 22, top: 20, r: 5.6, n: 8 },
        { y: -2, d: 22, top: 33, r: 7.6, n: 6 },
        { y: 20, d: 22, top: 46, r: 7.6, n: 6 }
      ];
      rows.forEach(function (row, j) {
        var holes = [], pitch = (W - 8) / row.n, y0 = row.y - row.d / 2, z = row.top - 16;
        // The top block reaches 3 mm into the next step, so the rows read as one stepped body, not three bars.
        var y1 = j < rows.length - 1 ? row.y + row.d / 2 + 3 : back;
        for (var i = 0; i < row.n; i++) holes.push(K.circle(-W / 2 + 4 + pitch / 2 + i * pitch, row.y, row.r, 16));
        out.push(K.box(0, (y0 + back) / 2, 0, W, back - y0, z, { r: 2 }));
        out.push(K.extrude(K.holes(K.rect(0, (y0 + y1) / 2, W, y1 - y0, 2), holes), z, row.top));
      });
      return out;
    }
  });
})();
