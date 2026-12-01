/*
 * camera.js - P2S camera hooks for the shared viewer (engine/viewer.js). DOM-free, three.js r128.
 *
 * The engine frames presets and parts generically. This file replaces that with the framing the P2S content
 * was tuned on: toolhead presets that follow the nozzle, views that switch sides while the front cover hangs
 * on the right, close-ups kept inside the chamber, labels on the drawn touchscreen, and the 'isolate' tube
 * animation. It registers one function in the printer's model registry:
 *
 *   PrinterModel.camera(W, env, THREE, presets) -> { pose(cam), labelPoint(label), skipHighlight(spec, kind, state), anims }
 *     W        the assembled world (assemble.js)
 *     env      { aspect(), narrow(), state() }
 *     presets  printer.json model.camera.presets (camera presets are data; their special cases are code, here)
 *
 * Moved here unchanged from the single-printer viewer, so all 2,094 P2S steps frame exactly as before.
 */
(function () {
  'use strict';
  var G = typeof window !== 'undefined' ? window : globalThis;
  var NS = (G.PrinterModel = G.PrinterModel || {});

  function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
  function ease(x) { return x * x * (3 - 2 * x); }

  NS.camera = function (W, env, THREE, PRESETS) {
    PRESETS = PRESETS || {};
    var q = new THREE.Quaternion(), mInv = new THREE.Matrix4(), sphr = new THREE.Sphere(), fbox = new THREE.Box3();
    function vec(a) { return new THREE.Vector3(+a[0] || 0, +a[1] || 0, +a[2] || 0); }
    function rotToWorld(v) { W.pose.updateWorldMatrix(true, false); W.pose.getWorldQuaternion(q); return v.applyQuaternion(q); }
    function restPoint(p) { W.pose.updateWorldMatrix(true, false); mInv.copy(W.pose.matrixWorld).invert(); return p.clone().applyMatrix4(mInv); }
    function fitFactor() { var a = env.aspect() || 1.2; return a < 1.18 ? 1.18 / a : 1; }
    function coverHung() { var st = env.state(); return !!(st && st.frontCover === 'hanging'); }
    // toolheadWide while the front cover hangs: from the front-left, inside the chamber and below the top
    // front beam, so the head, the hung cover and the hot nozzle are all in view
    // overview with no AMS on top: fit the printer alone
    var OVERVIEW_BARE = { t: [0, 265, 0], d: [0.62, 0.36, 1], r: 1180 };
    var WIDE_HUNG = { t: 'head', off: [0, 40, 0], d: [-0.55, 0.15, 0.8], r: 260 };
    function presetPose(v, name) {
      if (name === 'toolheadWide' && coverHung()) v = WIDE_HUNG;
      if (name === 'overview' && env.state() && env.state().ams === 'none') v = OVERVIEW_BARE;
      var t = null;
      if (v.t === 'head') {
        t = W.locate('toolhead.nozzleTip') || W.toWorld(vec([0, 330, 0]));
        t.add(rotToWorld(vec(v.off || [0, 0, 0])));
      } else if (typeof v.t === 'string') { t = W.locate(v.t); if (t && v.off) t.add(rotToWorld(vec(v.off))); }
      else if (Array.isArray(v.t)) t = W.toWorld(vec(v.t));
      if (!t) t = W.toWorld(vec(PRESETS.overview.t));
      var dv = (v.d || [0.3, 0.25, 1]).slice();
      // the hung front cover sits on the right of the head: look at the head from the front-left instead
      var nearHead = v.t === 'head' || (typeof v.t === 'string' && v.t.indexOf('toolhead.') === 0);
      if (nearHead && coverHung() && dv[0] > 0) dv[0] = -dv[0];
      var d = rotToWorld(vec(dv)).normalize();
      var r = (+v.r || 600) * fitFactor();
      if (name === 'screen' && env.narrow()) r *= 0.82;
      // close head views: keep the camera inside the chamber, below the top front bar of the frame
      // (z 200..203, y 421..474), or the bar fills the view
      if (nearHead && r < 300 && d.z > 0.05 && !(W.poseName && W.poseName() === 'side')) {
        var pz = t.z + d.z * r, py = t.y + d.y * r;
        if (pz > 194 && py > 410) r = Math.max(40, (194 - t.z) / d.z);
      }
      var res = { pos: t.clone().addScaledVector(d, r), target: t, fov: +v.fov || 35 };
      return (nearHead && r < 300) ? unblock(res, v.t === 'head' ? 'toolhead.nozzleTip' : v.t) : res;
    }
    function dirFor(spec, c) {
      var mod = spec.split('.')[0], rc = restPoint(c);
      if (mod === 'toolhead') {
        var n = W.restAnchor('toolhead.nozzleHome') || W.restAnchor('toolhead.nozzleTip') || new THREE.Vector3(0, 330, 0);   // nozzleHome stays put when the hotend is out
        var rel = rc.clone().sub(n);
        if (rel.z < -14) return [0.5, 0.45, -0.75];          // back of the head (rear cover, boards)
        if (rel.x < -10 && /cutter/i.test(spec)) return [-0.72, 0.3, 0.62];   // left side (cutter lever)
        return coverHung() ? [-0.45, 0.34, 0.9] : [0.45, 0.34, 0.9];
      }
      if (mod === 'ams' || mod === 'amsht') return rc.z < -110 ? [0.32, 0.3, -1] : [0.22, 0.62, 1];
      if (W.poseName && W.poseName() === 'side' && rc.y < 60) return [0.25, -1, 0.3];
      if (rc.z < -188) return [rc.x >= 0 ? 0.35 : -0.35, 0.3, -1];   // outside the back panel
      if (rc.x < -192) return [-1, 0.25, 0.4];
      if (rc.x > 192) return [1, 0.25, 0.4];
      if (rc.y < 60) return [0.35, 0.12, 1];
      if (rc.y > 470) return [0.2, 0.8, 1];
      return [0.3, 0.25, 1];
    }
    // frame a part: keep its anchor centred, back off until its visible bounds fit, from a sensible side
    function framePart(spec) {
      var c = W.locate(spec);
      if (!c) return null;
      var obj = W.part(spec), rad = 30;
      if (obj) {
        W.visibleBox(obj, fbox);
        if (!fbox.isEmpty()) { fbox.getBoundingSphere(sphr); rad = sphr.radius + sphr.center.distanceTo(c) * 0.6; }
      }
      rad = clamp(rad, 14, 700);
      var fov = rad < 70 ? 50 : (rad < 160 ? 42 : 35);
      var dist = Math.max(85, rad / Math.sin(fov * Math.PI / 360) * 1.15) * fitFactor();
      var d = rotToWorld(vec(dirFor(spec, c))).normalize();
      return unblock({ pos: c.clone().addScaledVector(d, dist), target: c, fov: fov }, spec);
    }
    // Close views of parts inside the printer: if the printer's own frame (front bar, frame lip, side walls)
    // sits between the part and the camera, move the camera in front of it, inside the chamber.
    var occRay = new THREE.Raycaster(), occDir = new THREE.Vector3();
    function shownChain(o) { for (var p = o; p; p = p.parent) if (!p.visible) return false; return true; }
    function unblock(p, spec) {
      var mod = typeof spec === 'string' ? spec.split('.')[0] : '';
      if (mod !== 'toolhead' && mod !== 'chassis' && mod !== 'tubes') return p;
      var full = p.pos.distanceTo(p.target);
      occDir.copy(p.pos).sub(p.target).normalize();
      occRay.set(p.target, occDir);
      occRay.near = 8; occRay.far = full;
      var own = spec ? W.part(spec) : null, hit = null;
      // only the enclosure counts as an obstacle (not the bed, plate or other parts next to the target)
      var shell = ['shell', 'chamber', 'frontCover', 'door', 'innerLining', 'sidePanel', 'leftSidePanel', 'rearPanel', 'topLid']
        .map(function (k) { return W.chassis.parts[k]; }).filter(Boolean);
      var hits = occRay.intersectObjects(shell, true);
      for (var i = 0; i < hits.length; i++) {
        var o = hits[i].object, m = [].concat(o.material)[0];
        if (!o.isMesh || o.userData.isGhost || !shownChain(o)) continue;
        if (m && m.transparent && m.opacity < 0.6) continue;
        var inside = false;
        for (var qq = o; qq; qq = qq.parent) if (qq === own) { inside = true; break; }
        if (inside) continue;
        hit = hits[i]; break;
      }
      if (!hit || hit.distance < 30) return p;
      var nd = hit.distance - 6;
      return { pos: p.target.clone().addScaledVector(occDir, nd), target: p.target, fov: Math.min(62, p.fov * Math.min(1.6, full / nd)) };
    }
    function viewPose(cam) {
      if (typeof cam === 'string') {
        if (PRESETS[cam]) return presetPose(PRESETS[cam], cam);
        if (cam.indexOf('.') > 0) { var fp = framePart(cam); if (fp) return fp; }
      } else if (isObj(cam) && cam.t != null) return presetPose(cam);
      return presetPose(PRESETS.overview, 'overview');
    }
    // label "screen:u,v": a point on the drawn touchscreen (854 x 480 screen pixels)
    function screenPoint(u, v) {
      var sf = W.chassis.parts.screenFace;
      if (!sf || !sf.geometry || !sf.geometry.parameters || !sf.geometry.parameters.width) return W.locate('chassis.screenCentre');
      var gp = sf.geometry.parameters;
      sf.updateWorldMatrix(true, false);
      return sf.localToWorld(new THREE.Vector3((u / 854 - 0.5) * gp.width, (0.5 - v / 480) * gp.height, 0.6));
    }
    function labelWorld(l) {
      var p;
      if (typeof l.at === 'string' && l.at.indexOf('screen:') === 0) {
        var uv = l.at.slice(7).split(',');
        p = screenPoint(+uv[0], +uv[1]);
      } else if (l.follow) p = W.follow(l.at, l.follow);
      else p = W.locate(l.at);
      if (p && l.up) p.y += l.up;
      return p;
    }
    // a menu drawn on the screen already marks the button to tap: tinting the whole display would wash it out
    function skipHighlight(spec, kind, state) {
      return spec === 'chassis.screen' && kind === 'touch' && isObj(state && state.screen);
    }
    // 'isolate': the AMS and bracket tubes pull out of their couplings and go back, on a loop
    var anims = {
      isolate: {
        update: function (t) {
          var T = t % 5, k = ease(clamp((T - 0.6) / 0.8, 0, 1)) - ease(clamp((T - 3.4) / 0.8, 0, 1));
          W.setTubeState({ amsPull: Math.round(k * 120) / 10, bracketPull: Math.round(k * 120) / 10 });
        },
        final: function () { W.setTubeState({ amsPull: 12, bracketPull: 12 }); },
        exit: function () { W.setTubeState({ amsPull: 0, bracketPull: 0 }); }
      }
    };
    return { pose: viewPose, labelPoint: labelWorld, skipHighlight: skipHighlight, anims: anims };
  };
})();
