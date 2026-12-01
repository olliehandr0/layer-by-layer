/* engine/prints/toys.js: small humanoid toy figures, each an original design built from the PrintKit shapes. */
(function () {
  'use strict';
  var L = window.PrintLibrary;

  // A curved band (part of a ring) between angles a0 and a1 in degrees: a visor slit, or a claw hand open at the front.
  function band(K, cx, cy, rIn, rOut, a0, a1) {
    var p = [], n = 12, i, a;
    for (i = 0; i <= n; i++) { a = (a0 + (a1 - a0) * i / n) * Math.PI / 180; p.push([cx + rOut * Math.cos(a), cy + rOut * Math.sin(a)]); }
    for (i = n; i >= 0; i--) { a = (a0 + (a1 - a0) * i / n) * Math.PI / 180; p.push([cx + rIn * Math.cos(a), cy + rIn * Math.sin(a)]); }
    return K.polygon(p);
  }

  L.add({
    id: 'boxy-robot', title: 'Boxy robot', category: 'toys',
    blurb: 'A friendly square robot with claw hands, square eyes and an antenna, a quick little toy for a desk or shelf.',
    build: function (K) {
      return [
        K.box(-10, -2, 0, 14, 22, 6, { r: 2 }), K.box(10, -2, 0, 14, 22, 6, { r: 2 }),      // feet
        K.box(-10, 0, 6, 12, 14, 18), K.box(10, 0, 6, 12, 14, 18),                        // legs
        K.box(0, 0, 24, 30, 12, 4),                                                     // hips
        K.box(0, 0, 28, 40, 26, 36, { r: 3 }),                                          // body
        K.box(0, -13, 40, 20, 3, 14, { r: 1, color: 2 }),                               // chest panel
        K.extrude(band(K, -25, 0, 3.5, 7.5, -50, 230), 29, 39),                         // claw hands, open at the front
        K.extrude(band(K, 25, 0, 3.5, 7.5, -50, 230), 29, 39),
        K.box(-25, 0, 39, 9, 11, 23, { r: 2 }), K.box(25, 0, 39, 9, 11, 23, { r: 2 }),    // arms
        K.box(0, 0, 64, 32, 26, 26, { r: 4 }),                                          // head
        K.box(-7, -13, 74, 8, 3, 8, { color: 2 }), K.box(7, -13, 74, 8, 3, 8, { color: 2 }), // eyes
        K.cylinder(0, 0, 2, 90, 100), K.sphere(0, 0, 103, 4)                             // antenna
      ];
    }
  });

  L.add({
    id: 'little-astronaut', title: 'Little astronaut', category: 'toys',
    blurb: 'A small astronaut in a plain suit with a round helmet, dark visor and backpack, ready for shelf missions.',
    build: function (K) {
      return [
        K.box(-9, -2, 0, 13, 20, 8, { r: 3 }), K.box(9, -2, 0, 13, 20, 8, { r: 3 }),      // boots
        K.cylinder(-9, 0, 7.5, 8, 32), K.cylinder(9, 0, 7.5, 8, 32),                      // legs
        K.extrude(K.slot(-8, 0, 8, 0, 7), 28, 32),                                      // seat of the suit
        K.box(0, 0, 30, 36, 24, 36, { r: 8 }),                                          // suit
        K.box(0, 14, 38, 28, 10, 26, { r: 3 }),                                         // backpack
        K.box(0, -12.5, 46, 14, 4, 10, { r: 1, color: 2 }),                             // chest controls
        K.cylinder(-21, 0, 7, 33, 40), K.cylinder(21, 0, 7, 33, 40),                      // gloves
        K.cylinder(-21, 0, 5.5, 40, 64), K.cylinder(21, 0, 5.5, 40, 64),                  // arms
        K.cylinder(0, 0, 11, 66, 70),                                                   // collar
        K.sphere(0, 0, 86, 17),                                                         // helmet
        K.sphere(0, -6, 85.5, 14, { color: 2 })                                         // visor
      ];
    }
  });

  L.add({
    id: 'toy-knight', title: 'Toy knight', category: 'toys',
    blurb: 'A stout little knight in a great helm, sword held upright and shield on his arm, ready to guard a shelf.',
    build: function (K) {
      return [
        K.extrude(K.polygon([[-13.5, -10], [-2.5, -10], [-2.5, 5], [2.5, 5], [2.5, -10], [13.5, -10], [13.5, 10], [-13.5, 10]]), 0, 24), // legs
        K.extrude(K.rect(0, 0, 26, 18, 0), 22, 38, { top: 0.88 }),                       // skirt
        K.extrude(K.rect(0, 0, 26, 18, 4), 36, 64, { top: 1.12 }),                       // chest
        K.cylinder(-16.5, 0, 5, 32, 60), K.cylinder(16.5, 0, 5, 32, 60),                  // arms
        K.sphere(-16, 0, 60, 7), K.sphere(16, 0, 60, 7),                                  // shoulder plates
        K.cylinder(0, 0, 11, 63, 90, { r2: 10 }),                                       // great helm
        K.extrude(band(K, 0, 0, 9.5, 11.6, 215, 325), 76, 80, { color: 2 }),            // eye slit
        K.extrude(K.rect(-15, -9.5, 8, 3), 32, 46, { top: 2.8 }),                         // shield point
        K.box(-15, -9.5, 46, 22.4, 8.4, 20, { r: 2 }),                                   // shield
        K.box(-15, -14.1, 47, 4, 2, 17, { color: 2 }), K.box(-15, -14.1, 55, 16, 2, 4, { color: 2 }), // cross
        K.box(23, -5, 33, 14, 5, 4),                                                    // crossguard, at the hand
        K.extrude(K.rect(23, -5, 6, 2.4), 37, 76, { top: 0.85 }),                       // blade, held upright
        K.extrude(K.rect(23, -5, 5.1, 2), 76, 86, { top: 0.05 })                        // and its point
      ];
    }
  });

  L.add({
    id: 'artist-figure', title: 'Jointed artist figure', category: 'toys',
    blurb: 'A posing figure like an artist\'s wooden mannequin, with ball joints at the knees and elbows and one arm raised to wave.',
    build: function (K) {
      var chest = K.scale(K.circle(0, 0, 9), 1, 0.66);
      // both feet in one piece, joined at the heels, toes pointing forward
      var feet = K.polygon([[-11.5, 4], [-12, 2], [-12, -9], [-10.5, -12.5], [-7, -14], [-3.5, -12.5], [-2.5, -9], [-2.5, 0],
        [2.5, 0], [2.5, -9], [3.5, -12.5], [7, -14], [10.5, -12.5], [12, -9], [12, 2], [11.5, 4]]);
      return [
        K.extrude(feet, 0, 4),                                                          // feet
        K.cylinder(-7, 0, 3.8, 4, 32, { r2: 5.5 }), K.cylinder(7, 0, 3.8, 4, 32, { r2: 5.5 }), // shins
        K.sphere(-7, 0, 35, 6), K.sphere(7, 0, 35, 6),                                    // knees
        K.cylinder(-7, 0, 5.5, 38, 58, { r2: 7 }), K.cylinder(7, 0, 5.5, 38, 58, { r2: 7 }), // thighs
        K.extrude(K.rect(0, 0, 27, 15, 6), 56, 65, { top: 0.8 }),                      // hips
        K.extrude(chest, 65, 94, { top: 1.75 }),                                        // chest
        K.cylinder(0, 0, 3.5, 94, 100),                                                 // neck
        K.sphere(0, 0, 109, 10),                                                        // head
        K.cylinder(-15.5, 0, 3, 47, 92, { r2: 3.8 }),                                   // left arm hangs, hand on the thigh
        K.sphere(-15.8, 0, 70, 4.8),                                                    // and its elbow
        K.cylinder(17.5, 0, 3.8, 90, 117, { r2: 3.2 }),                                 // right arm raised to wave
        K.sphere(17.5, 0, 104, 4.8),                                                    // and its elbow
        K.box(17.5, 0, 116.5, 8, 3.2, 12, { r: 1.5 })                                   // open hand, palm to the front
      ];
    }
  });
})();
