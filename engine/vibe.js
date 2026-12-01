/* engine/vibe.js: the Vibe page. The printer model goes through the whole life of a print, over and over,
 * to music.
 *
 *   var room = Vibe.mount(root, { viewer, tracks, mediaBase, printerName })
 *   room.stop()            leave: the music stops and the model is put back as it was
 *
 * root holds the stage (the shared 3D view) and two empty boxes that mount() fills: .vibe-hud (what the
 * printer is doing) and .vibe-player (the music). mount() returns null when the model has no printing hooks
 * (W.printer in its assemble.js) or engine/printkit.js, engine/printsim.js and the prints aren't loaded.
 *
 * One cycle: load filament, heat up, level the bed, purge and wipe, print a random print from engine/prints/,
 * cool down, open the door and take the print off. Each track sets a mood: the scene colour, an accent for
 * the page, and the chamber lamp's colour; while music plays, the lamp follows the bass. The picked track loops
 * until another is picked (media/vibe/tracks.json, "loop"). Turning the model
 * hands the camera to the reader; 8 seconds after the last touch the camera goes back to the show.
 * Reduced motion: the scene starts held on a half-done print, the camera doesn't drift and the lamp doesn't
 * pulse. "Pause scene" holds it at any time (an animation that runs on its own needs a way to stop it).
 */
(function () {
  'use strict';
  var G = window, D = document;
  function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
  function ease(x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function mmss(t) { t = Math.max(0, Math.floor(+t || 0)); return Math.floor(t / 60) + ':' + ('0' + (t % 60)).slice(-2); }
  function reducedMotion() { return !!(G.matchMedia && G.matchMedia('(prefers-reduced-motion: reduce)').matches); }

  var STAGES = [
    { id: 'load', title: 'Loading filament', short: 'Load' },
    { id: 'heat', title: 'Heating up', short: 'Heat' },
    { id: 'level', title: 'Levelling the bed', short: 'Level' },
    { id: 'purge', title: 'Purge and wipe', short: 'Purge' },
    { id: 'print', title: 'Printing', short: 'Print' },
    { id: 'cool', title: 'Cooling down', short: 'Cool' },
    { id: 'remove', title: 'Taking it off', short: 'Remove' }
  ];
  // per track: scene colour, the page's accent, the chamber lamp, how much of the normal light stays on
  var MOODS = {
    deep: { scene: '#0b191c', accent: '#3fd0c9', lamp: 0x3fd0c9, lampI: 1.25, light: 0.55, dark: true },
    moon: { scene: '#0d1220', accent: '#9ec9ff', lamp: 0x9ec9ff, lampI: 1.05, light: 0.5, dark: true },
    drive: { scene: '#0a0a0b', accent: '#ff4a3d', lamp: 0xff3b2f, lampI: 1.5, light: 0.42, dark: true },
    rise: { scene: '#17110a', accent: '#ffc94a', lamp: 0xffc061, lampI: 1.3, light: 0.6, dark: true },
    day: { scene: '#e4e8ec', accent: '#1d2327', lamp: 0xfff3df, lampI: 0.55, light: 1, dark: false }
  };
  var MOOD_ORDER = ['deep', 'moon', 'drive', 'rise', 'day'];

  /* ---------------------------------------------------------------- timelines */
  // a list of [seconds, fn(f 0..1), onStart] run one after another; returns step(dt) -> true when all are done
  function timeline(list) {
    var i = 0, t = 0, started = -1;
    return function (dt) {
      while (i < list.length) {
        var seg = list[i];
        if (started !== i) { started = i; if (seg[2]) seg[2](); }
        t += dt;
        dt = 0;
        var f = seg[0] > 0 ? clamp(t / seg[0], 0, 1) : 1;
        if (seg[1]) seg[1](f);
        if (f < 1) return false;
        dt = t - seg[0];
        t = 0;
        i++;
      }
      return true;
    };
  }

  /* ---------------------------------------------------------------- the director: the printer's life */
  function director(v, hooks) {
    var W = v.world, P = W.printer;
    var sim = G.PrintSim.create(v, { duration: hooks.printSecs || 75 });
    if (!sim) return null;
    var plate = P.parent, plate0 = plate.position.clone();
    var d = { stage: -1, held: false, step: null, cycle: 0, prev: '', shot: null, shotT: 0, refly: false, wasEx: false, stageT: 0, reset: false, kept: false };

    function lerp2(a, b, e) { return [a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e]; }
    // the model's state for a view: everything as it is now (show() would otherwise reset the head and bed)
    function view(spec, note) {
      v.show(spec || {}, { keepCamera: true, state: { head: P.head(), bed: clamp(P.bedTop(), 60, 326), door: 'closed', screen: { path: [], note: note || '' } } });
    }
    function headShot(d0, r) {
      var h = P.head();
      return { t: [h[0] - 128, 370, 128 - h[1]], d: d0, r: r };
    }
    function touched() { var lt = v.lastTouch(); return !!lt && performance.now() - lt < 8000; }
    // a shot leaves room for the words: further back than a figure's camera, and the subject moved right of
    // the heading on a wide screen, or below it on a tall one
    var UP = new THREE.Vector3(0, 1, 0);
    function frame(p) {
      var a = v.camera.aspect || 1.5, dir = p.pos.clone().sub(p.target), dist = dir.length() * (a > 1.2 ? 1.32 : 1.18);
      dir.normalize();
      var fwd = dir.clone().negate(), right = new THREE.Vector3().crossVectors(fwd, UP).normalize(), up = new THREE.Vector3().crossVectors(right, fwd);
      var halfH = dist * Math.tan((p.fov || v.camera.fov) * Math.PI / 360), shift;
      shift = a > 1.2 ? right.multiplyScalar(-halfH * a * 0.2) : up.multiplyScalar(halfH * 0.2);
      var t = p.target.clone().add(shift);
      return { pos: t.clone().addScaledVector(dir, dist), target: t, fov: p.fov };
    }
    function shotTo(spec, dur) {
      var p;
      try { p = v.poseFor(spec); } catch (e) { p = null; }
      if (!p) return;
      p = frame(p);
      d.shot = p;
      d.shotT = 0;
      if (!touched() && !v.exploded()) v.flyTo(p, { dur: dur || 2600 });
      else d.refly = true;
    }
    // between moves the camera sways slowly around what it looks at
    function drift(dt) {
      var ex = v.exploded() > 0;
      if (d.wasEx && !ex) d.refly = true;
      d.wasEx = ex;
      if (!d.shot || ex) return;
      // Reset view: straight back to the show's shot (the camera would otherwise snap back when its own tween ends)
      if (d.reset) { d.reset = false; d.kept = false; d.refly = false; d.shotT = 0; v.flyTo(d.shot, { dur: 1400 }); return; }
      if (touched()) { d.refly = true; if (d.held) d.kept = true; return; }
      // paused: where the reader turned the model stays until they run the scene again
      if (d.held && d.kept) return;
      if (d.refly) { d.refly = false; d.shotT = 0; v.flyTo(d.shot, { dur: 2200 }); return; }
      if (v.flying() || d.held || hooks.reduced()) return;
      d.shotT += dt;
      var a = 0.17 * Math.sin(d.shotT * Math.PI * 2 / 38), b = 0.05 * Math.sin(d.shotT * Math.PI * 2 / 23);
      var off = d.shot.pos.clone().sub(d.shot.target), c = Math.cos(a), s = Math.sin(a), len = off.length();
      off.set(off.x * c + off.z * s, off.y + b * len, -off.x * s + off.z * c);
      v.setCameraPose({ pos: d.shot.target.clone().add(off), target: d.shot.target, fov: d.shot.fov });
    }
    function moveSeg(secs, to, bedTo) {
      var from, b0;
      return [secs, function (f) {
        var e = ease(f), h = lerp2(from, to, e);
        P.setHead(h[0], h[1]);
        if (bedTo != null) P.setBedTop(b0 + (bedTo - b0) * e);
      }, function () { from = P.head(); b0 = P.bedTop(); }];
    }
    function pickPrint() {
      var lib = G.PrintLibrary.items, pool = lib.filter(function (x) { return x.id !== d.prev; });
      var def = pool[Math.floor(Math.random() * pool.length)] || lib[0];
      d.prev = def.id;
      return def;
    }

    var ENTER = {
      load: function () {
        if (!sim.def) sim.load(pickPrint());
        view({ anim: 'path' }, 'Loading ' + sim.colorName + ' filament');
        shotTo('ams');
        return timeline([[7]]);
      },
      heat: function () {
        view({ hot: ['toolhead.heatingBlock', 'chassis.plate'] }, 'Heating: nozzle 220 °C, bed 55 °C');
        shotTo(headShot([-0.5, 0.14, 1], 640));
        return timeline([moveSeg(2.2, [128, 128], P.nozzleY - 60), [4]]);
      },
      level: function () {
        view({}, 'Levelling the bed');
        shotTo({ t: [0, 305, 0], d: [0.42, 0.1, 1], r: 820 });
        var hover = P.nozzleY - 7, touch = P.nozzleY - 0.3, pts = [[64, 64], [128, 64], [192, 64], [192, 128], [128, 128], [64, 128], [64, 192], [128, 192], [192, 192]];
        var segs = [moveSeg(1.4, pts[0], hover)];
        pts.forEach(function (p, i) {
          if (i) segs.push(moveSeg(0.5, p));
          segs.push([0.2, function (f) { P.setBedTop(hover + (touch - hover) * ease(f)); }]);
          segs.push([0.2, function (f) { P.setBedTop(touch + (hover - touch) * ease(f)); }]);
        });
        return timeline(segs);
      },
      purge: function () {
        view({ info: ['chassis.wiper'] }, 'Purging and wiping the nozzle');
        shotTo({ t: 'chassis.wiper', d: [0.5, 0.03, 1], r: 760 });
        var w = P.wipe, segs = [moveSeg(1.6, P.park, P.nozzleY - 40), [1.8], moveSeg(0.6, w[0])];
        for (var i = 0; i < 4; i++) segs.push(moveSeg(0.32, w[(i + 1) % 2]));
        segs.push(moveSeg(0.6, P.park));
        return timeline(segs);
      },
      print: function () {
        view({}, 'Printing ' + sim.def.title);
        var o = sim.offset(), H = sim.height();
        shotTo({ t: [o[0], P.nozzleY - Math.max(30, H * 0.55), -o[1]], d: [0.45, 0.12, 1], r: 520 + H * 2.6 });
        if (sim.phase === 'idle') sim.play();
        else sim.resume();
        return function (dt) { sim.update(0, dt); return sim.phase === 'done'; };
      },
      cool: function () {
        view({ info: ['chassis.leftAuxFan'] }, 'Cooling down');
        shotTo({ t: [0, 330, 0], d: [0.62, 0.3, 1], r: 1380 });
        return timeline([[5]]);
      },
      remove: function () {
        view({}, 'Done. Take the print off');
        shotTo({ t: [0, 250, 150], d: [0.28, 0.2, 1], r: 1150 });
        var g = sim.group(), y0 = plate0.y, z0 = plate0.z, out = 235;
        return timeline([
          [1.3, function (f) { P.door(ease(f)); }],
          [1.9, function (f) { plate.position.z = z0 + out * ease(f); plate.position.y = y0 + 3 * ease(f); }],
          [0.5],
          [1.1, function (f) {   // the print comes off the plate and away
            if (!g) return;
            var e = ease(f);
            g.position.y = 0.02 + 70 * e;
            g.position.z = -sim.offset()[1] + 90 * e;
            g.scale.setScalar(Math.max(0.001, 1 - e));
            g.visible = f < 1;
          }],
          [0.4],
          [1.9, function (f) { var e = 1 - ease(f); plate.position.z = z0 + out * e; plate.position.y = y0 + 3 * e; }],
          [1.3, function (f) { P.door(1 - ease(f)); }],
          [0.4, null, function () { sim.clear(); plate.position.copy(plate0); }]
        ]);
      }
    };

    function go(i) {
      d.stage = i % STAGES.length;
      if (d.stage === 0 && i) d.cycle++;
      d.stageT = 0;
      d.step = ENTER[STAGES[d.stage].id]();
      if (hooks.onStage) hooks.onStage(d.stage, STAGES[d.stage], sim);
    }
    function update(now, dt) {
      drift(dt);
      if (d.held || !d.step) return;
      d.stageT += dt;
      if (d.step(dt)) go(d.stage + 1);
      if (hooks.onTick) hooks.onTick(d, sim);
    }
    return {
      sim: sim,
      state: d,
      start: function (still) {
        if (still) {
          // a still frame: half a print, nothing moving until the reader asks for it
          sim.load(pickPrint());
          d.stage = 4;
          view({}, 'Printing ' + sim.def.title);
          sim.showAt(0.55);
          var o = sim.offset();
          shotTo({ t: [o[0], P.nozzleY - Math.max(30, sim.height() * 0.55), -o[1]], d: [0.45, 0.12, 1], r: 520 + sim.height() * 2.6 }, 1);
          d.held = true;
          d.step = function (dt) { sim.update(0, dt); return sim.phase === 'done'; };
          if (hooks.onStage) hooks.onStage(d.stage, STAGES[d.stage], sim);
          if (hooks.onTick) hooks.onTick(d, sim);
        } else go(0);
      },
      hold: function (on) {
        d.held = !!on;
        if (!on) d.kept = false;
        // the view's own animation (the filament dot, the highlight pulse) stops with the scene
        if (v.setAnimTime) v.setAnimTime(on && v.animTime ? v.animTime() : null);
        if (d.stage === 4) { if (on) sim.pause(); else sim.resume(); }
      },
      stop: function () {
        if (v.setAnimTime) v.setAnimTime(null);
        sim.detach();
        sim.clear();
        plate.position.copy(plate0);
        P.door(0);
      },
      update: update
    };
  }

  /* ---------------------------------------------------------------- the page */
  function mount(root, o) {
    var v = o && o.viewer;
    if (!root || !v || v.ok === false || !v.world || !v.world.printer || !v.addTicker || !G.PrintSim || !G.PrintLibrary || !G.PrintLibrary.items.length) return null;
    var hud = root.querySelector('.vibe-hud'), pl = root.querySelector('.vibe-player');
    var tracks = ((o.tracks && o.tracks.tracks) || []).filter(function (t) { return t && t.title; });
    var base = o.mediaBase || 'media/vibe/';
    var reduced = reducedMotion();

    // ---- the head-up display
    hud.innerHTML = '<p class="vibe-eyebrow">Vibe <span>the life of a print</span></p>' +
      '<p class="vibe-stage"><span class="vibe-n">01</span><span class="vibe-t">' + esc(STAGES[0].title) + '</span></p>' +
      '<p class="vibe-what"><b></b> <span class="vibe-col"></span> <span class="vibe-pc"></span></p>' +
      '<ol class="vibe-steps">' + STAGES.map(function (s, i) { return '<li data-i="' + i + '"><span>' + esc(s.short) + '</span><i></i></li>'; }).join('') + '</ol>' +
      '<button type="button" class="vibe-hold">Pause scene</button>';
    var $n = hud.querySelector('.vibe-n'), $t = hud.querySelector('.vibe-t'), $what = hud.querySelector('.vibe-what b');
    var $col = hud.querySelector('.vibe-col'), $pc = hud.querySelector('.vibe-pc'), $steps = [].slice.call(hud.querySelectorAll('.vibe-steps li'));
    var $hold = hud.querySelector('.vibe-hold');

    // ---- the music. The picked track loops until another is picked. With Web Audio the decoded file loops at
    // exact sample points, so a loop has no gap: between tracks.json "loop" [start, end] (seconds of the file; the
    // file carries a little of the cycle's end before start and of its beginning after end, so it plays the same
    // whichever way a browser trims an MP3's encoder delay) or, without one, the whole file. Without Web Audio, when
    // the host refuses fetch() or Web Audio can't decode the file, and on iPhones and iPads before iOS 16.4, an
    // <audio> element plays it and jumps back at the end of the loop, with the small gap that leaves. Media keys and
    // lock-screen controls reach only the <audio> element; Web Audio has no media session.
    var AC = G.AudioContext || G.webkitAudioContext;
    var hasAudio = !!AC || typeof G.Audio === 'function';
    pl.innerHTML = '<div class="vibe-bar" aria-hidden="true"><i></i></div>' +
      '<div class="vibe-deck">' +
      '<button type="button" class="vibe-play"' + (tracks.length && hasAudio ? '' : ' disabled') + '><span class="vibe-eq" aria-hidden="true"><i></i><i></i><i></i></span><span class="vibe-play-l">Play</span></button>' +
      '<ol class="vibe-tracks">' + tracks.map(function (t, i) {
        return '<li><button type="button" class="vibe-track" data-i="' + i + '"><span class="vt-n">' + ('0' + (i + 1)).slice(-2) + '</span>' +
          '<span class="vt-t">' + esc(t.title) + '</span><span class="vt-s">' + esc([t.style, t.bpm ? t.bpm + ' BPM' : '', t.composer].filter(Boolean).join(' · ')) + '</span></button></li>';
      }).join('') + '</ol>' +
      '<p class="vibe-time"><span class="vibe-now">0:00</span> / <span class="vibe-dur">' + (tracks[0] && tracks[0].length ? mmss(tracks[0].length) : '0:00') + '</span></p></div>' +
      '<p class="vibe-note" role="status"></p>' +
      '<p class="vibe-credit">' + (o.tracks && o.tracks.credit ? esc(o.tracks.credit) : '') + '</p>';
    var $play = pl.querySelector('.vibe-play'), $playL = pl.querySelector('.vibe-play-l'), $note = pl.querySelector('.vibe-note');
    var $now = pl.querySelector('.vibe-now'), $dur = pl.querySelector('.vibe-dur'), $bar = pl.querySelector('.vibe-bar i');
    var $tracks = [].slice.call(pl.querySelectorAll('.vibe-track'));

    var cur = 0, actx = null, an = null, bins = null, level = 0;
    // mode: '' (nothing loaded yet), 'buffer' (Web Audio) or 'element' (<audio>); want: the visitor asked for sound
    var mode = '', want = false, playing = false, token = 0, buf = null, src = null, el = null, elNode = null;
    var loopA = 0, loopB = 0, pos = 0, t0 = 0, shownNow = '', clock = 0, ticked = false;
    // iPhones and iPads before iOS 16.4 have no navigator.audioSession and mute Web Audio when the ringer is off;
    // there the <audio> element plays (it isn't muted) on its own, not through Web Audio, with its small gap at the
    // loop and a steady lamp
    var NAV = G.navigator || {};
    var oldIOS = !NAV.audioSession && (/iP(hone|ad|od)/.test(NAV.userAgent || '') || (NAV.platform === 'MacIntel' && NAV.maxTouchPoints > 1));
    function graph() {
      if (actx || !AC) return;
      try {
        actx = new AC();
        an = actx.createAnalyser();
        an.fftSize = 256;
        an.smoothingTimeConstant = 0.7;
        an.connect(actx.destination);
        bins = new Uint8Array(an.frequencyBinCount);
        // the system stopped or restarted the sound (a call, another app's audio): show it, and keep the place
        actx.onstatechange = function () {
          if (mode !== 'buffer' || !src) return;
          var on = actx.state === 'running';
          if (on !== playing) { want = on; setPlaying(on); }
        };
      } catch (e) { actx = null; an = null; }
    }
    function wake() {
      if (!actx || actx.state === 'running' || actx.state === 'closed' || !actx.resume) return;
      var r = actx.resume();
      if (r && r.catch) r.catch(function () { /* outside a tap; the next one resumes it */ });
    }
    function bass() {
      if (!an || !playing) return 0;
      an.getByteFrequencyData(bins);
      var s = 0;
      for (var i = 1; i < 7; i++) s += bins[i];
      return s / (6 * 255);
    }
    function markTrack() {
      $tracks.forEach(function (b, i) { if (i === cur) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
    }
    function setLabel() { $playL.textContent = want ? 'Pause' : 'Play'; }
    function setPlaying(on) {
      playing = !!on;
      root.classList.toggle('is-playing', playing);
      setLabel();
      // the clock keeps time even when the 3D view (and its ticker) stops, e.g. scrolled off a phone screen
      if (playing && !clock) clock = G.setInterval(onClock, 250);
      else if (!playing && clock) { G.clearInterval(clock); clock = 0; showTime(); }
    }
    function onClock() {
      showTime();
      // the ticker drives the lamp and the button's bars; while it is stopped, the clock does
      if (!ticked) meter();
      ticked = false;
    }
    // where the loop runs, in seconds of the file
    function setLoop(t, dur) {
      var L = t.loop, x = L && L.length === 2 ? +L[0] : NaN, y = L && L.length === 2 ? +L[1] : NaN;
      if (x >= 0 && y > x + 1 && y <= dur + 0.01) { loopA = x; loopB = Math.min(y, dur); } else { loopA = 0; loopB = dur; }
      $dur.textContent = mmss(loopB - loopA);
    }
    function wrap(x) { return loopB > loopA && x >= loopB ? loopA + (x - loopA) % (loopB - loopA) : x; }
    function position() {
      if (mode === 'buffer') return src ? wrap(pos + actx.currentTime - t0) : pos;
      if (mode === 'element' && el) return el.currentTime || 0;
      return 0;
    }
    function showTime() {
      if (!mode || loopB <= loopA) return;
      var p = position() - loopA, s = mmss(p);
      if (s !== shownNow) { shownNow = s; $now.textContent = s; }
      $bar.style.transform = 'scaleX(' + clamp(p / (loopB - loopA), 0, 1).toFixed(4) + ')';
    }
    function missing() {
      // the next Play or a click on the track tries again from the start
      mode = ''; buf = null; want = false; setPlaying(false);
      $note.textContent = '“' + tracks[cur].title + '” isn’t in the guide yet.';
    }
    function silence() {
      if (src) { try { src.stop(); } catch (e) { /* not started */ } src.disconnect(); src = null; }
      if (el) el.pause();
    }
    // Web Audio: a fresh source for each start, looping between loopA and loopB
    function startBuffer() {
      if (!buf || !actx) return;
      wake();
      src = actx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.loopStart = loopA;
      src.loopEnd = loopB;
      src.connect(an || actx.destination);
      t0 = actx.currentTime;
      src.start(0, pos);
      // on a context the system has stopped, it waits: the state change to 'running' starts the show
      setPlaying(actx.state === 'running');
    }
    function decode(ab) {
      return new Promise(function (ok, no) {
        var p = actx.decodeAudioData(ab, ok, no);
        if (p && p.catch) p.catch(no);
      });
    }
    // <audio>: plays from the loop's start and jumps back at its end (a whole-file loop uses the element's own loop)
    function playEl() {
      wake();   // when the element plays through Web Audio, it is silent while the context is stopped
      var my = token, p = el.play();
      // a play() cut short by a pause or a new track (AbortError) is not a refusal
      if (p && p.catch) p.catch(function (e) { if (my !== token || mode !== 'element' || !el.paused || (e && e.name === 'AbortError')) return; want = false; setPlaying(false); });
    }
    function elLoop() {
      if (!isFinite(el.duration)) return;
      setLoop(tracks[cur], el.duration);
      el.loop = loopA === 0 && loopB >= el.duration - 0.01;
      if (el.currentTime < loopA) el.currentTime = loopA;
    }
    function startElement(my) {
      if (typeof G.Audio !== 'function') { mode = ''; want = false; setPlaying(false); return; }
      if (!el) {
        el = new G.Audio();
        el.preload = 'none';
        el.addEventListener('play', function () {
          if (mode !== 'element') { el.pause(); return; }   // e.g. a media key on a track that is no longer picked
          wake(); want = true; setPlaying(true);
        });
        el.addEventListener('pause', function () {
          if (mode !== 'element' || !el.paused || el.ended) return;
          want = false; setPlaying(false);
        });
        el.addEventListener('timeupdate', function () { if (mode === 'element' && !el.loop && loopB > loopA && el.currentTime >= loopB) el.currentTime = wrap(el.currentTime); });
        el.addEventListener('ended', function () { if (mode === 'element') { el.currentTime = loopA; playEl(); } });
        el.addEventListener('loadedmetadata', function () { if (mode === 'element') elLoop(); });
        el.addEventListener('error', function () { if (mode === 'element' && el.getAttribute('src')) missing(); });
        if (actx && an) { try { elNode = actx.createMediaElementSource(el); elNode.connect(an); } catch (e) { elNode = null; } }
      }
      if (my !== token) return;
      mode = 'element';
      el.src = base + tracks[cur].file;
      if (want) playEl();
    }
    function load(i) {
      if (!hasAudio || !tracks.length) return;
      silence();
      // an element left from an earlier track lets go of its file, so nothing (a media key) can start it again
      if (el && el.getAttribute('src')) { el.removeAttribute('src'); try { el.load(); } catch (e) { /* gone */ } }
      cur = (i + tracks.length) % tracks.length;
      var t = tracks[cur], my = ++token;
      mode = ''; buf = null; pos = 0; loopA = loopB = 0; want = true; shownNow = '';
      setPlaying(false);
      $now.textContent = '0:00';
      $dur.textContent = t.length ? mmss(t.length) : '0:00';
      $bar.style.transform = 'scaleX(0)';
      $note.textContent = '';
      markTrack();
      mood(t.mood || MOOD_ORDER[cur % MOOD_ORDER.length]);
      // in the click: the audio context may only start from a gesture; on iPhones, play even with the ringer off
      try { if (NAV.audioSession) NAV.audioSession.type = 'playback'; } catch (e) { /* not supported */ }
      if (!oldIOS) graph();
      wake();
      if (!actx || oldIOS || typeof G.fetch !== 'function') { startElement(my); return; }
      mode = 'buffer';
      $note.textContent = 'Loading “' + t.title + '”…';
      G.fetch(base + t.file).then(function (r) {
        if (!r.ok) throw { missing: true };
        return r.arrayBuffer();
      }).then(function (ab) {
        if (my !== token) throw { stale: true };
        return decode(ab);
      }).then(function (b) {
        if (my !== token) return;
        buf = b;
        setLoop(t, b.duration);
        // on whole frames of the decoded audio, so every pass plays the same samples (a context at 48 kHz
        // resamples a 44.1 kHz file and would otherwise read between them)
        var f = b.sampleRate;
        loopA = Math.round(loopA * f) / f;
        loopB = loopA + Math.round((loopB - loopA) * f) / f;
        pos = loopA;
        $note.textContent = '';
        if (want) startBuffer();
      }).catch(function (e) {
        if (my !== token || (e && e.stale)) return;
        $note.textContent = '';
        if (e && e.missing) missing(); else startElement(my);
      });
    }
    function toggle() {
      if (!mode) { load(cur); return; }
      want = !want;
      if (mode === 'buffer') {
        // stopped by the system: Play brings it back where it was (and a second press, while that waits, cancels)
        if (want && src && actx.state !== 'running') { wake(); setLabel(); return; }
        if (want && !src) startBuffer();
        else if (!want && src) { pos = position(); silence(); setPlaying(false); }
        setLabel();
      } else if (el) {
        if (want) playEl(); else el.pause();
        setLabel();
      }
    }
    $play.addEventListener('click', function () { if (hasAudio && tracks.length) toggle(); });
    $tracks.forEach(function (b) {
      b.addEventListener('click', function () {
        var i = +b.getAttribute('data-i');
        if (i === cur && mode) toggle(); else load(i);
      });
    });

    // ---- moods: the scene, the accent and the light
    var L = v.lights, saved = { hemi: L.hemi.intensity, key: L.key.intensity, fill: L.fill.intensity, rim: L.rim.intensity, cam: L.camLamp.intensity, lamp: L.lamp.intensity, lampC: L.lamp.color.getHex(), lampD: L.lamp.distance };
    var M = MOODS.deep;
    function mood(name) {
      M = MOODS[name] || MOODS.deep;
      root.style.setProperty('--scene', M.scene);
      root.style.setProperty('--vibe-accent', M.accent);
      root.style.setProperty('--edge', M.dark ? '#5a656d' : '#aab4bd');
      root.setAttribute('data-mood', name);
      root.classList.toggle('is-dark', M.dark);
      v.setTheme();
      L.hemi.intensity = saved.hemi * M.light;
      L.key.intensity = saved.key * M.light;
      L.fill.intensity = saved.fill * M.light;
      L.camLamp.intensity = saved.cam * M.light;
      L.lamp.color.setHex(M.lamp);
      L.lamp.intensity = M.lampI;
      L.lamp.distance = 1100;
    }
    mood((tracks[0] && tracks[0].mood) || 'deep');
    markTrack();

    // ---- the show
    var shown = { stage: -1, pc: -1 };
    var dir = director(v, {
      printSecs: 75,
      reduced: reducedMotion,
      onStage: function (i, s, sim) {
        $n.textContent = ('0' + (i + 1)).slice(-2);
        $t.textContent = s.title;
        $what.textContent = sim.def ? sim.def.title : '';
        $col.textContent = sim.def ? 'in ' + sim.colorName : '';
        $steps.forEach(function (li, k) { li.classList.toggle('is-on', k === i); li.classList.toggle('is-done', k < i); });
        shown.stage = i;
        shown.pc = -1;
        $pc.textContent = '';
      },
      onTick: function (d, sim) {
        var pc = d.stage === 4 ? Math.round(sim.progress() * 100) : -1;
        if (pc !== shown.pc) { shown.pc = pc; $pc.textContent = pc >= 0 ? pc + '%' : ''; }
        if ($steps[4]) $steps[4].style.setProperty('--p', d.stage === 4 ? sim.progress().toFixed(3) : d.stage > 4 ? 1 : 0);
      }
    });
    if (!dir) return null;
    if (v.setFrameCap) v.setFrameCap(60);
    var rmq = G.matchMedia ? G.matchMedia('(prefers-reduced-motion: reduce)') : null;
    // the lamp and the play button's bars follow the bass
    function meter() {
      if (rmq && rmq.matches) {
        // reduced motion, even when it is turned on after the room opened: a steady lamp
        if (level) { level = 0; L.lamp.intensity = M.lampI; root.style.removeProperty('--vibe-level'); }
      } else {
        var b = bass();
        level += (b - level) * 0.35;
        L.lamp.intensity = M.lampI * (0.55 + 1.1 * Math.pow(level, 1.4));
        root.style.setProperty('--vibe-level', level.toFixed(3));
      }
    }
    var untick = v.addTicker(function (now, dt) {
      var lit = L.lamp.intensity;
      dir.update(now, dt);
      if (playing) showTime();
      ticked = true;
      meter();
      // a paused scene under a steady lamp has nothing new to draw
      if (dir.state.held && Math.abs(L.lamp.intensity - lit) < 1e-3) return false;
    });
    // Reset view in the room means back to the show (this runs after the view's own reset)
    var $reset = root.querySelector('.v-reset');
    function onReset() { dir.state.reset = true; }
    if ($reset) $reset.addEventListener('click', onReset);
    function setHold(on) {
      dir.hold(on);
      $hold.textContent = on ? 'Run scene' : 'Pause scene';
      root.classList.toggle('is-held', on);
    }
    $hold.addEventListener('click', function () { setHold(!dir.state.held); });
    dir.start(reduced);
    if (reduced) setHold(true);

    return {
      director: dir,
      // what the music is doing: the track, whether it plays, how (buffer or element) and where, in seconds of
      // the loop
      music: function () { return { track: cur, playing: playing, mode: mode, at: Math.max(0, position() - loopA), loop: [loopA, loopB] }; },
      mood: mood,
      stop: function () {
        untick();
        if ($reset) $reset.removeEventListener('click', onReset);
        token++; want = false;
        silence();
        if (clock) { G.clearInterval(clock); clock = 0; }
        if (el) { el.removeAttribute('src'); try { el.load(); } catch (e) { /* gone */ } }
        if (actx && actx.close) { try { actx.close(); } catch (e) { /* closed */ } }
        dir.stop();
        ['--scene', '--vibe-accent', '--edge', '--vibe-level'].forEach(function (k) { root.style.removeProperty(k); });
        v.setTheme();
        L.hemi.intensity = saved.hemi; L.key.intensity = saved.key; L.fill.intensity = saved.fill; L.rim.intensity = saved.rim;
        L.camLamp.intensity = saved.cam; L.lamp.intensity = saved.lamp; L.lamp.color.setHex(saved.lampC); L.lamp.distance = saved.lampD;
        if (v.setFrameCap) v.setFrameCap(60);
      }
    };
  }

  G.Vibe = { mount: mount, STAGES: STAGES, MOODS: MOODS };
})();
