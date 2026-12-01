/* engine/prints/tools.js: useful everyday printed tools and helpers. */
(function () {
  'use strict';
  var L = window.PrintLibrary;

  // points on an arc around (cx, cy), from angle a0 to a1 in degrees
  function arc(cx, cy, r, a0, a1, n) {
    var p = [];
    for (var i = 0; i <= n; i++) {
      var a = (a0 + (a1 - a0) * i / n) * Math.PI / 180;
      p.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return p;
  }

  L.add({
    id: 'phone-stand',
    title: 'Phone stand',
    category: 'tools',
    blurb: 'A desk stand that holds a phone tilted back for video calls, with a slot in the front lip for the charging cable.',
    build: function (K) {
      var s = [
        K.box(0, 2, 0, 76, 86, 6, { r: 6 }),
        K.box(-22, -36, 6, 32, 8, 12, { r: 3 }),
        K.box(22, -36, 6, 32, 8, 12, { r: 3 })
      ];
      // the backrest leans back 20 degrees, built from short slabs; a 12 mm groove behind the lip fits a phone in a case
      for (var i = 0; i < 13; i++) {
        var z0 = 6 + i * 7.4, front = -20 + (i + 0.5) * 7.4 * 0.36;
        s.push(K.box(0, front + 4.5, z0, 76, 9, 7.4));
      }
      return s;
    }
  });

  L.add({
    id: 'kitchen-funnel',
    title: 'Kitchen funnel',
    category: 'tools',
    blurb: 'A kitchen funnel for pouring oil, rice or flour into a narrow jar or bottle, with a tab to hang it on a hook.',
    build: function (K) {
      // a 60 degree cone like a shop funnel, which also keeps the overhang printable spout down
      return [
        K.extrude(K.holes(K.circle(0, 0, 5, 32), [K.circle(0, 0, 3.4, 32)]), 0, 24, { top: 1.3 }),
        K.extrude(K.holes(K.circle(0, 0, 7, 64), [K.circle(0, 0, 6, 64)]), 22, 70, { top: 37 / 7 }),
        K.tube(0, 0, 39.5, 32, 68, 73),
        K.extrude(K.holes(K.slot(42, 0, 50, 0, 6.5), [K.circle(50, 0, 3.5, 24)]), 68, 73)
      ];
    }
  });

  L.add({
    id: 'wall-hook',
    title: 'Wall hook',
    category: 'tools',
    blurb: 'A double coat hook for a wall or door, printed on its side so the layers run round the curve and it will not snap.',
    build: function (K) {
      // printed on its side: this is the profile you see from the side when it is on the wall.
      // Wall plate along y, a curled lower hook for a coat and a longer peg at the top for a hat.
      var cx = 0, cy = -21, ro = 26, ri = 15, tw = (ro - ri) / 2, tx = cx + ri + tw, tipY = 2;
      var hook = arc(cx, cy, ro, 180, 360, 24)
        .concat(arc(tx, tipY, tw, 0, 180, 10))
        .concat(arc(cx, cy, ri, 360, 180, 18));
      return [
        K.box(-21, -2, 0, 10, 92, 20, { r: 5 }),
        K.extrude(K.polygon(hook), 0, 20),
        K.extrude(K.slot(-20, 22, 10, 44, 5), 0, 20),
        K.cylinder(10, 44, 7, 0, 20, { n: 28 }),
        K.cylinder(tx, tipY, 7, 0, 20, { n: 28 })
      ];
    }
  });

  L.add({
    id: 'bit-holder',
    title: 'Screwdriver bit holder',
    category: 'tools',
    blurb: 'A stepped block that keeps 24 hex screwdriver bits standing upright and easy to grab on a workbench.',
    build: function (K) {
      function row(y) {
        var h = [];
        for (var i = 0; i < 8; i++) h.push(K.circle(-38.5 + i * 11, y, 4.3, 6));
        return h;
      }
      // three tiers that each run to the back, so every row of sockets sits in the middle of its step and is 10 mm deep
      return [
        K.box(0, 0, 0, 96, 64, 4, { r: 3 }),
        K.extrude(K.holes(K.rect(0, 0, 96, 64, 3), row(-21.5)), 4, 14),
        K.extrude(K.holes(K.rect(0, 10.5, 96, 43, 3), row(-0.5)), 4, 24),
        K.extrude(K.holes(K.rect(0, 21, 96, 22, 3), row(21)), 4, 34)
      ];
    }
  });
})();
