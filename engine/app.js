/*
 * app.js - the shared guide engine: printer picker, routing, home, search, family, procedure, code, code
 * browser and About views. Printer-agnostic: everything about a printer comes from its folder.
 * Plain browser script, no build step. Data comes from our own relative files via fetch():
 *   site.json                         the guide's name and defaults (rename the guide there)
 *   printers/index.json               the printers this guide covers
 *   printers/<id>/printer.json        one printer's manifest: texts, model scripts, camera, code format, data paths
 *   printers/<id>/content/*.json      its procedures (fixes and walkthroughs) and fix families
 *   its code index and message table  lazily, for search and code pages (optional)
 *   its Maintain / Upgrade / Materials files, shared/maintenance/*.json and materials/*.json
 *                                     lazily, for those pages and for search (docs/CONTRACT.md sections 8-11)
 * Model scripts (printer.json model.scripts) are loaded in order, on demand, into a registry per printer.
 *
 * Routes (hash; letters, digits and hyphens only):
 *   #home (or empty)       the remembered printer, else the only printer, else the picker
 *   #printers              all printers
 *   #<printer>             that printer's home
 *   #<printer>--p-<procedureId>[-step-<n>]   #<printer>--f-<familyId>   #<printer>--c-<code>   #<printer>--codes
 *   #<printer>--maintain   #<printer>--m-<taskId>      Maintain: tasks by area and the "what's due" planner
 *   #<printer>--upgrades   #<printer>--u-<upgradeId>   Upgrade (never a bare #upgrade: the host reserves it)
 *   #<printer>--materials  #<printer>--mat-<materialId> Materials with this printer's overrides, slicer profile
 *   #about
 * Older single-printer links (#p-..., #f-..., #c-..., #codes) redirect to site.json legacy_routes_printer.
 */
(function () {
  'use strict';
  var G = window;
  var D = document;
  var main = D.getElementById('main');

  /* ================================================================== small helpers */
  function $(sel, root) { return (root || D).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || D).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function unent(s) {
    return String(s).replace(/&(amp|lt|gt|quot|#39|nbsp);/g, function (m, e) {
      return { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }[e];
    });
  }
  // per-viewer conveniences only; with storage blocked (private mode) they last for this page session
  var mem = {};
  function lsGet(k) {
    try { var v = G.localStorage.getItem(k); if (v != null) return v; } catch (e) { /* storage blocked */ }
    return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null;
  }
  function lsSet(k, v) { mem[k] = String(v); try { G.localStorage.setItem(k, v); } catch (e) { /* storage blocked: memory only */ } }
  function lsDel(k) { delete mem[k]; try { G.localStorage.removeItem(k); } catch (e) { /* storage blocked */ } }
  function reduced() { return !!(G.matchMedia && G.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function narrowScreen() { return !!(G.matchMedia && G.matchMedia('(max-width: 880px)').matches); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  var NEWTAB = '<span class="vh"> (opens in a new tab)</span>';
  function ext(url, label, cls, attrs) {
    var c = cls || '';
    if (!/\bext\b/.test(c)) c = (c + ' ext').trim();
    return '<a class="' + c + '" href="' + esc(url) + '" target="_blank" rel="noopener"' + (attrs || '') + '>' + label + NEWTAB + '</a>';
  }
  function safeUrl(u) { return typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/.test(u) ? u : ''; }
  function hostOf(u) { try { return new URL(u).hostname; } catch (e) { return ''; } }
  function hostIn(host, list) {
    return (list || []).some(function (h) { return host === h || host.slice(-(h.length + 1)) === '.' + h; });
  }
  function poss(name) { return name ? name + (/s$/.test(name) ? '\'' : '\'s') : ''; }
  // printer folder paths are relative to the folder: join and normalise to a page-relative URL ("../../parts/x.js" works)
  function joinPath(base, rel) {
    var parts = (base + rel).split('/'), out = [];
    parts.forEach(function (p, i) {
      if (p === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else out.push(p); }
      else if (p !== '.' && (p !== '' || i === parts.length - 1)) out.push(p);
    });
    return out.join('/');
  }
  function getJSON(url) {
    return fetch(url, { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) throw new Error(url + ': HTTP ' + r.status);
      return r.json();
    });
  }

  /* ================================================================== theme */
  var THEMES = ['auto', 'light', 'dark'];
  var themeBtn = D.getElementById('theme-toggle');
  function applyTheme(mode) {
    var root = D.documentElement;
    if (mode === 'light' || mode === 'dark') root.setAttribute('data-theme', mode);
    else root.removeAttribute('data-theme');
    if (themeBtn) {
      var lbl = { auto: 'Auto', light: 'Light', dark: 'Dark' }[mode] || 'Auto';
      $('.theme-lbl', themeBtn).textContent = lbl;
      themeBtn.setAttribute('aria-label', 'Colour theme: ' + (mode === 'auto' ? 'follow the system' : mode) + '. Change theme');
    }
  }
  var themeMode = lsGet('fixit-theme');
  if (THEMES.indexOf(themeMode) < 0) themeMode = 'auto';
  applyTheme(themeMode);
  if (themeBtn) themeBtn.addEventListener('click', function () {
    themeMode = THEMES[(THEMES.indexOf(themeMode) + 1) % THEMES.length];
    applyTheme(themeMode);
    lsSet('fixit-theme', themeMode);
  });

  /* ================================================================== site and printers */
  var SITE = { name: D.title || 'Fix-It Guide' };
  // lookups keyed by ids from data or the URL have no prototype, so '#x--m-constructor' is just 'not found'
  function dict(o) { var d = Object.create(null); Object.keys(o || {}).forEach(function (k) { d[k] = o[k]; }); return d; }
  var PRINTERS = [], PRINTER_BY = dict();
  var PR = dict();      // loaded printers by id
  var S = null;         // the current printer (see newPrinter)
  var bootError = null;

  function newPrinter(entry, cfg) {
    var base = String(entry.path || ('printers/' + entry.id + '/')).replace(/\/?$/, '/');
    return {
      id: entry.id, entry: entry, cfg: cfg, base: base,
      procs: [], procById: {}, fams: [], famById: {}, ids: [], idRe: null, subBy: {},
      codeIndex: null, codeMap: null, hms: null, codesLoaded: false, codesPromise: null,
      typicalBy: {}, searchRows: [], modelPromise: null, registry: null,
      lastQuery: '', codesFilter: { q: '', fam: '', page: 0 }, coreError: null,
      walks: [], sec: null, secPromise: null, secLoaded: false, secRows: [],
      upgFilter: { cat: '', diff: '', rev: '' }, matFilter: { q: '', type: '', brand: '', ams: '', encl: '', hard: '' }, planOnlyDue: false
    };
  }
  function cf(path, dflt) {     // a printer.json value by dotted path
    var o = S && S.cfg;
    String(path).split('.').forEach(function (k) { o = o == null ? undefined : o[k]; });
    return o == null ? dflt : o;
  }
  function pname() { return cf('short_name') || cf('name') || 'printer'; }
  function maker() { return cf('maker') || 'the maker'; }
  function makerShort() { return cf('maker_short') || cf('maker') || ''; }
  function hasModel() { return !!(cf('model.scripts') || []).length; }
  function R(rest) { return '#' + S.id + (rest ? '--' + rest : ''); }   // a route inside the current printer

  function famFromRaw(f) {
    return {
      id: f.id, title: f.title || f.id, subsystem: f.subsystem || 'other', description: f.description || '',
      procedures: Array.isArray(f.procedures) ? f.procedures.slice() : null,
      applies: typeof f.applies === 'boolean' ? f.applies : true,
      official_urls: Array.isArray(f.official_urls) ? f.official_urls.filter(safeUrl) : [],
      model: f.model || '', place: typeof f.place === 'string' ? f.place : ''
    };
  }
  function loadPrinter(id) {
    if (PR[id]) return PR[id].ready;
    var entry = PRINTER_BY[id];
    var pr = newPrinter(entry, {});
    PR[id] = pr;
    pr.ready = getJSON(pr.base + 'printer.json').then(function (cfg) {
      pr.cfg = cfg || {};
      var c = pr.cfg.content || {};
      // content.procedures is one path or a list (fix files, merged in order); each section block names its
      // walkthrough file. All of them share one id space.
      var fixFiles = Array.isArray(c.procedures) ? c.procedures : [c.procedures || 'content/procedures.json'];
      var walkFiles = ['maintenance', 'upgrades'].map(function (k) { return c[k] && typeof c[k] === 'object' && typeof c[k].procedures === 'string' ? c[k].procedures : ''; }).filter(Boolean);
      return Promise.all([
        Promise.all(fixFiles.map(function (f) { return getJSON(joinPath(pr.base, f)); })),
        getJSON(joinPath(pr.base, c.families || 'content/families.json')).catch(function () { return []; }),
        Promise.all(walkFiles.map(function (f) {
          return getJSON(joinPath(pr.base, f)).catch(function (e) { if (G.console) console.warn('guide: ' + f + ' did not load', e); return []; });
        }))
      ]);
    }).then(function (res) {
      function list(j) { return Array.isArray(j) ? j : (j && j.procedures) || []; }
      var all = [];
      res[0].concat(res[2]).forEach(function (j) { all = all.concat(list(j)); });
      var famsRaw = Array.isArray(res[1]) ? res[1] : (res[1] && res[1].families) || [];
      all = all.filter(function (p) { return p && p.id && Array.isArray(p.steps) && !pr.procById[p.id] && (pr.procById[p.id] = p); });
      // fixes feed the Fix pages, families and search; walkthroughs (kind maintenance/upgrade) are reached
      // from their task or upgrade only
      pr.procs = all.filter(function (p) { return procKind(p) === 'fix'; });
      pr.walks = all.filter(function (p) { return procKind(p) !== 'fix'; });
      pr.fams = famsRaw.filter(function (f) { return f && f.id; }).map(famFromRaw);
      pr.fams.forEach(function (f) { pr.famById[f.id] = f; });
      // families the procedures name but the family file lacks
      pr.procs.forEach(function (p) {
        if (!pr.famById[p.family]) {
          var f = famFromRaw({ id: p.family, title: p.family, subsystem: 'other' });
          f.procedures = [];
          pr.fams.push(f);
          pr.famById[f.id] = f;
        }
      });
      var byFam = {};
      pr.procs.forEach(function (p) { (byFam[p.family] = byFam[p.family] || []).push(p.id); });
      pr.fams.forEach(function (f) {
        if (!f.procedures) f.procedures = byFam[f.id] || [];
        else f.procedures = f.procedures.filter(function (x) { return pr.procById[x]; });
        (byFam[f.id] || []).forEach(function (x) { if (f.procedures.indexOf(x) < 0) f.procedures.push(x); });
      });
      pr.ids = all.map(function (p) { return p.id; }).sort(function (a, b) { return b.length - a.length; });
      pr.idRe = pr.ids.length ? new RegExp('(^|[^a-z0-9-])(' + pr.ids.map(function (s) { return s.replace(/[-]/g, '\\-'); }).join('|') + ')(?![a-z0-9-])', 'g') : null;
      ((pr.cfg.home && pr.cfg.home.subsystems) || []).forEach(function (s, i) { pr.subBy[s.id] = { id: s.id, title: s.title, blurb: s.blurb || '', n: i }; });
      buildSearchIndex(pr);
    }).catch(function (e) {
      pr.coreError = e;
      if (G.console) console.error('guide: printer ' + id + ' failed to load', e);
    });
    return pr.ready;
  }
  function procKind(p) { return p && (p.kind === 'maintenance' || p.kind === 'upgrade') ? p.kind : 'fix'; }
  function subTitle(id) { return S.subBy[id] ? S.subBy[id].title : String(id || 'Other').replace(/-/g, ' ').replace(/^./, function (c) { return c.toUpperCase(); }); }

  /* ---------------------------------------------------------------- model scripts, one registry per printer */
  var scriptChain = Promise.resolve();
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = D.createElement('script');
      s.src = src;
      s.charset = 'utf-8';
      s.async = false;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('could not load ' + src)); };
      D.body.appendChild(s);
    });
  }
  function loadModel(pr) {
    if (pr.modelPromise) return pr.modelPromise;
    var list = ((pr.cfg.model && pr.cfg.model.scripts) || []).map(function (s) { return joinPath(pr.base, s); });
    // scripts register into window.PrinterModel; give each printer its own registry (chained, so two printers
    // never load at the same time into the same object)
    pr.modelPromise = scriptChain = scriptChain.catch(function () {}).then(function () {
      var reg = {};
      G.PrinterModel = reg;
      return list.reduce(function (p, src) { return p.then(function () { return loadScript(src); }); }, Promise.resolve())
        .then(function () { pr.registry = reg; return reg; });
    });
    return pr.modelPromise;
  }

  /* ================================================================== codes */
  function fmtOf() { return cf('codes.format', {}) || {}; }
  // HMS_0700-2000-0002-0009 and 0x0700200000020009 are codes too: drop a known prefix before keeping hex digits
  function prefixRe() {
    var px = (fmtOf().strip_prefixes || []).map(function (p) { return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (/^0x$/i.test(p) ? '' : '[_\\s-]*'); });
    return px.length ? new RegExp('^\\s*(?:' + px.join('|') + ')', 'i') : null;
  }
  function normCode(s) {
    var t = String(s || ''), rx = S ? prefixRe() : null;
    if (rx) t = t.replace(rx, '');
    return t.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  }
  function fmtCode(h) {
    h = normCode(h);
    var f = fmtOf(), g = f.group || 4;
    if ((f.lengths || []).indexOf(h.length) >= 0 && g > 0) return h.match(new RegExp('.{1,' + g + '}', 'g')).join('-');
    return h;
  }
  // "bed" or "face" are hex too; a code query has a digit, at least 4 hex digits and nothing else
  function looksLikeCode(q) {
    var t = String(q || '').trim(), rx = prefixRe();
    if (rx) t = t.replace(rx, '');
    if (!t || !/^[0-9a-fA-F\s_\-.:]+$/.test(t)) return false;
    var h = normCode(t);
    return h.length >= 4 && /\d/.test(h);
  }
  function fullCode(h) { var L = fmtOf().lengths || []; return L.length ? L.indexOf(h.length) >= 0 : h.length >= 4; }

  // a vendor message table: lists of {code, text} objects at dotted paths, or a plain {code: text} object
  function parseMessages(j, parser) {
    var m = new Map();
    parser = parser || {};
    var ck = parser.code || 'code', tk = parser.text || 'text';
    function add(list) {
      if (!Array.isArray(list)) return;
      list.forEach(function (e) { if (e && e[ck] != null) m.set(normCode(e[ck]), String(e[tk] || '')); });
    }
    if (parser.type === 'lists') {
      (parser.lists || []).forEach(function (path) {
        var o = j;
        path.split('.').forEach(function (k) { o = o == null ? undefined : o[k]; });
        add(o);
      });
    } else if (Array.isArray(j)) add(j);
    else if (j && typeof j === 'object') Object.keys(j).forEach(function (k) { if (typeof j[k] === 'string') m.set(normCode(k), j[k]); });
    return m;
  }
  function loadCodes() {
    var pr = S;
    if (pr.codesPromise) return pr.codesPromise;
    var c = pr.cfg.codes || {}, msg = c.messages || {};
    pr.codesPromise = Promise.all([
      c.index ? getJSON(joinPath(pr.base, c.index)).catch(function () { return null; }) : Promise.resolve(null),
      msg.file ? getJSON(joinPath(pr.base, msg.file)).catch(function () { return null; }) : Promise.resolve(null)
    ]).then(function (r) {
      var idx = Array.isArray(r[0]) ? r[0] : (r[0] && Array.isArray(r[0].codes) ? r[0].codes : null);
      var prev = S;
      S = pr;   // normCode reads the printer's prefixes
      if (idx) {
        pr.codeIndex = idx.filter(function (e) { return e && e.c; }).map(function (e) { return { c: normCode(e.c), f: e.f || '', u: safeUrl(e.u) }; });
        pr.codeMap = new Map();
        pr.codeIndex.forEach(function (e) { pr.codeMap.set(e.c, e); });
      }
      pr.hms = r[1] ? parseMessages(r[1], msg.parser) : null;
      S = prev;
      pr.codesLoaded = true;
    });
    return pr.codesPromise;
  }
  function buildSearchIndex(pr) {
    var prev = S;
    S = pr;
    pr.typicalBy = {};
    pr.searchRows = pr.procs.map(function (p) {
      (p.typical_codes || []).forEach(function (c) { var h = normCode(c); (pr.typicalBy[h] = pr.typicalBy[h] || []).push(p.id); });
      var fam = pr.famById[p.family];
      return {
        p: p,
        title: nrm(p.title),
        sym: nrm((p.symptoms || []).join(' • ')),
        sum: nrm(p.summary),
        fam: fam ? nrm(fam.title + ' ' + subTitle(fam.subsystem)) : ''
      };
    });
    S = prev;
  }
  function famOfCode(h) {
    var e = S.codeMap && S.codeMap.get(h);
    if (e && S.famById[e.f]) return S.famById[e.f];
    var t = S.typicalBy[h];
    return t && t.length ? S.famById[S.procById[t[0]].family] || null : null;
  }

  /* ================================================================== rich step text */
  var CODE_RE = /\b([0-9A-F]{4}-[0-9A-F]{4}(?:-[0-9A-F]{4}-[0-9A-F]{4})?)\b/g;
  function linkText(t, selfId, inCode) {
    var s = esc(unent(t));
    if (S.idRe) {
      s = s.replace(S.idRe, function (m, pre, id) {
        if (id === selfId) return m;
        var p = S.procById[id];
        return pre + '<a class="xref" href="' + R('p-' + id) + '" title="' + esc(id) + '">' + esc(p.title) + '</a>';
      });
    }
    s = s.replace(CODE_RE, function (m, c) {
      if (inCode) return '<a class="cref" href="' + R('c-' + normCode(c)) + '">' + c + '</a>';
      return '<a class="cref" href="' + R('c-' + normCode(c)) + '"><code>' + c + '</code></a>';
    });
    return s;
  }
  // only strong, em, code and br survive; everything else is text
  function rich(html, selfId) {
    var parts = String(html || '').split(/(<[^>]*>)/), out = '', stack = [];
    var MAP = { strong: 'strong', b: 'strong', em: 'em', i: 'em', code: 'code' };
    parts.forEach(function (piece) {
      if (!piece) return;
      var m = /^<\s*(\/?)\s*([a-zA-Z]+)[^>]*?(\/?)\s*>$/.exec(piece);
      if (m && piece.charAt(0) === '<') {
        var tag = m[2].toLowerCase();
        if (tag === 'br') { out += '<br>'; return; }
        var t = MAP[tag];
        if (!t) return;
        if (m[1]) {
          var at = stack.lastIndexOf(t);
          if (at < 0) return;
          while (stack.length > at) out += '</' + stack.pop() + '>';
        } else { stack.push(t); out += '<' + t + '>'; }
        return;
      }
      if (piece.charAt(0) === '<') { out += esc(piece); return; }
      out += linkText(piece, selfId, stack.indexOf('code') >= 0);
    });
    while (stack.length) out += '</' + stack.pop() + '>';
    return out;
  }
  function plainLinks(text, selfId) { return linkText(String(text || ''), selfId, false); }

  /* ================================================================== sources */
  function sourceInfo(src) {
    var s = String(src || '').trim();
    if (!s || /^inferred/i.test(s)) return { kind: 'inferred', label: 'Inferred', url: '', note: s.replace(/^inferred:?\s*/i, '') };
    var url = (s.match(/https:\/\/[^\s"'<>)]+/) || [])[0] || '';
    if (/^community/i.test(s)) return { kind: 'community', label: 'Community', url: url, note: url ? '' : s.replace(/^community:?\s*/i, '') };
    if (url) {
      var host = hostOf(url);
      if (hostIn(host, cf('sources.community_hosts', []))) return { kind: 'community', label: 'Community', url: url, note: '' };
      if (hostIn(host, cf('sources.official_hosts', []))) return { kind: 'official', label: 'Official', url: url, note: '' };
      return { kind: 'community', label: 'Community', url: url, note: '' };
    }
    return { kind: 'inferred', label: 'Inferred', url: '', note: s };
  }
  function srcBadge(src) {
    var si = sourceInfo(src);
    var title = si.kind === 'official' ? 'From a ' + maker() + ' page' : (si.kind === 'community' ? 'From the community, not checked by ' + maker() : 'Worked out by this guide, not from ' + maker());
    var b = si.url
      ? '<a class="src ' + si.kind + '" href="' + esc(si.url) + '" target="_blank" rel="noopener" title="' + esc(title + '. Open the source') + '">' + si.label + NEWTAB + '</a>'
      : '<span class="src ' + si.kind + '" title="' + esc(title) + '">' + si.label + '</span>';
    if (si.note) b += ' <span class="src-note">' + esc(si.note) + '</span>';
    return b;
  }
  function urlLabel(url, p) {
    var hit = p && (p.sources || []).filter(function (s) { return s.url === url && s.title; })[0];
    if (hit) return hit.title;
    try {
      var u = new URL(url), seg = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
      seg = decodeURIComponent(seg).replace(/[-_]+/g, ' ').replace(/\.(pdf|html?)$/i, '');
      // model and part names keep their capitals (printer.json sources.uppercase_words)
      var up = cf('sources.uppercase_words', []);
      if (up.length) seg = seg.replace(new RegExp('\\b(' + up.join('|') + ')\\b', 'gi'), function (w) { return w.toUpperCase(); });
      return seg.charAt(0).toUpperCase() + seg.slice(1);
    } catch (e) { return 'Official page'; }
  }
  function offLink(u, label) { return ext(u, label, 'offlink ext', makerShort() ? ' data-src="' + esc(makerShort()) + '"' : ''); }
  // "the vendor's page for this code": the device comes from the URL (printer.json codes.links)
  function codeLinkInfo(u) {
    var L = cf('codes.links', {}) || {}, dev = '';
    if (L.device_pattern) { try { var m = new RegExp(L.device_pattern).exec(u || ''); dev = m ? m[1] : ''; } catch (e) { dev = ''; } }
    var name = (L.devices || {})[dev] || (dev ? dev.toUpperCase() : '');
    var codePage = L.code_page_pattern ? String(u).indexOf(L.code_page_pattern) >= 0 : false;
    return { dev: dev, name: name, codePage: codePage, own: !dev || dev === L.own_device };
  }
  function codeLinkLabel(u) {
    var i = codeLinkInfo(u), who = poss(makerShort()) || 'The';
    if (i.codePage) return i.name && !i.own ? who + ' ' + i.name + ' page for this code' : who + ' page for this code';
    return (i.name ? who + ' ' + i.name + ' page: ' : (makerShort() || 'Official') + ' page: ') + urlLabel(u);
  }
  function officialLinks(p, fam, max) {
    var urls = [], hosts = cf('sources.official_page_hosts', cf('sources.official_hosts', []));
    (p ? (p.sources || []) : []).forEach(function (s) {
      var u = safeUrl(s.url);
      if (u && s.official && sourceInfo(u).kind === 'official' && hostIn(hostOf(u), hosts) && urls.indexOf(u) < 0) urls.push(u);
    });
    ((fam && fam.official_urls) || []).forEach(function (u) { if (safeUrl(u) && urls.indexOf(u) < 0) urls.push(u); });
    return urls.slice(0, max || 3);
  }

  /* ================================================================== bits of markup */
  var DIFF = { easy: 1, moderate: 2, advanced: 3 };
  function diffHTML(d) {
    var n = DIFF[d] || 0;
    if (!n) return '';
    var bars = '';
    for (var i = 1; i <= 3; i++) bars += '<i class="' + (i <= n ? 'on' : '') + '"></i>';
    return '<span class="diff ' + esc(d) + '" title="Difficulty: ' + esc(d) + '"><span class="diff-bars" aria-hidden="true">' + bars + '</span>' + esc(d) + '</span>';
  }
  function minutesText(m) {
    m = +m;
    if (!m) return '';
    if (m < 60) return m + ' min';
    var h = Math.floor(m / 60), r = m % 60;
    return h + ' h' + (r ? ' ' + r + ' min' : '');
  }
  function procCard(p, opts) {
    opts = opts || {};
    var fam = S.famById[p.family];
    var eyebrow = opts.eyebrow != null ? opts.eyebrow : (fam ? fam.title : '');
    return '<a class="card" href="' + R('p-' + esc(p.id)) + '">' +
      (eyebrow ? '<span class="card-eyebrow">' + esc(eyebrow) + '</span>' : '') +
      '<h3 class="card-title">' + esc(p.title) + '</h3>' +
      (opts.summary ? '<p>' + esc(p.summary || '') + '</p>' : '') +
      '<span class="card-meta">' + diffHTML(p.difficulty) +
      (minutesText(p.minutes) ? '<span>' + minutesText(p.minutes) + '</span>' : '') +
      '<span>' + plural(p.steps.length, 'step') + '</span></span></a>';
  }
  function crumbs(list) {
    return '<nav class="crumbs" aria-label="Breadcrumb">' + list.map(function (c, i) {
      return (i ? '<span aria-hidden="true">/</span>' : '') + (c[1] ? '<a href="' + c[1] + '">' + esc(c[0]) + '</a>' : '<span>' + esc(c[0]) + '</span>');
    }).join('') + '</nav>';
  }
  function setNav(name) {
    $$('.topnav a, #nav-vibe').forEach(function (a) {
      if (a.getAttribute('data-nav') === name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }
  function loadingNote(t) { return '<p class="muted">' + esc(t) + '</p>'; }
  function coreFailed(what) {
    return '<section class="notfound"><h1 class="display">The guide could not load its content.</h1>' +
      '<p class="lede">It reads <code>' + esc(what || 'site.json') + '</code> with <code>fetch()</code>. If you opened this file straight from disk, serve the folder instead, for example with <code>python3 -m http.server</code>, and open the address it prints.</p></section>';
  }
  function statusLabel(st) { return { complete: '3D model', 'text-only': 'Text only', 'in-progress': 'In progress' }[st] || (st || ''); }

  // the masthead, the footer note and the canvas label follow the current printer
  function brandFor() {
    var b = $('#brand');
    if (b) { b.setAttribute('href', S ? '#' + S.id : '#home'); b.setAttribute('aria-label', SITE.name + (S ? ', ' + (cf('name') || S.id) : '') + ', home'); }
    var bn = $('#brand-name');
    if (bn) bn.textContent = SITE.wordmark || SITE.name;
    var nf = $('#nav-fixes'), nc = $('#nav-codes');
    if (nf) nf.setAttribute('href', S ? '#' + S.id : '#home');
    if (nc) { nc.setAttribute('href', S ? R('codes') : '#printers'); nc.hidden = !!(S && !cf('codes.index') && !cf('codes.messages.file')); }
    [['#nav-maintain', 'maintain'], ['#nav-upgrades', 'upgrades'], ['#nav-materials', 'materials']].forEach(function (x) {
      var a = $(x[0]);
      if (a) a.setAttribute('href', S ? R(x[1]) : '#printers');
    });
    var dp = $('#disc-printer');
    if (dp) { dp.textContent = S ? (cf('disclaimer') || '') : ''; dp.hidden = !(S && cf('disclaimer')); }
    // the Vibe room needs a 3D model
    var vb = $('#nav-vibe');
    if (vb) { vb.setAttribute('href', S ? R('vibe') : '#printers'); vb.hidden = !(S && hasModel()); }
  }
  function pickerBar() {
    if (!PRINTERS.length) return '';
    return '<nav class="pbar" aria-label="Printer"><span class="pbar-lbl">Printer</span><ul class="pbar-list">' + PRINTERS.map(function (p) {
      var on = S && p.id === S.id;
      return '<li><a class="pchip' + (on ? ' is-on' : '') + '" href="#' + esc(p.id) + '"' + (on ? ' aria-current="true"' : '') + '><b>' + esc(p.name) + '</b><span>' + esc(statusLabel(p.status)) + '</span></a></li>';
    }).join('') + '</ul><a class="pbar-more" href="#printers">' + (PRINTERS.length > 1 ? 'All printers' : 'Add your printer') + '</a></nav>';
  }

  /* ================================================================== search */
  var STOP = { the: 1, and: 1, for: 1, with: 1, not: 1, my: 1, is: 1, it: 1, of: 1, to: 1, on: 1, in: 1, a: 1, an: 1, or: 1, at: 1, from: 1, printer: 1, doesnt: 1, dont: 1, wont: 1, cant: 1, isnt: 1 };
  // "wi-fi" and "wifi" are the same word; a few common synonyms map onto the words the content uses
  var SYN = { wlan: 'wifi', wireless: 'wifi' };
  function nrm(s) { return String(s || '').toLowerCase().replace(/([a-z])-(?=[a-z])/g, '$1'); }
  function terms(q) {
    var extra = {};
    cf('home.search_stopwords', []).forEach(function (w) { extra[String(w).toLowerCase()] = 1; });
    return nrm(q).replace(/[’']/g, '').split(/[^a-z0-9°]+/).map(function (t) { return SYN[t] || t; }).filter(function (t) { return t.length > 1 && !STOP[t] && !extra[t]; });
  }
  function wordHit(hay, t) {
    var i = hay.indexOf(t);
    while (i >= 0) {
      if (i === 0 || /[^a-z0-9]/.test(hay.charAt(i - 1))) return true;
      i = hay.indexOf(t, i + 1);
    }
    return false;
  }
  function codeMessage(h) { return S.hms ? (S.hms.get(h) || '') : ''; }
  function search(q) {
    var res = { kind: 'none', codes: [], procs: [], fams: [], exact: null, pending: false };
    var qt = String(q || '').trim();
    if (!qt) return res;
    if (looksLikeCode(qt)) {
      res.kind = 'code';
      var h = normCode(qt);
      if (!S.codesLoaded) res.pending = true;
      var seen = {};
      var addCode = function (c) { if (!seen[c] && res.codes.length < 12) { seen[c] = 1; res.codes.push(c); } };
      if ((S.codeMap && S.codeMap.has(h)) || (S.hms && S.hms.has(h)) || S.typicalBy[h]) { res.exact = h; addCode(h); }
      var pool = S.codeIndex ? S.codeIndex.map(function (e) { return e.c; }) : (S.hms ? Array.from(S.hms.keys()) : []);
      Object.keys(S.typicalBy).forEach(function (c) { if (pool.indexOf(c) < 0) pool.push(c); });
      pool.forEach(function (c) { if (c.indexOf(h) === 0) addCode(c); });
      if (res.codes.length < 12) pool.forEach(function (c) { if (c.indexOf(h) > 0) addCode(c); });
      var pids = {};
      Object.keys(S.typicalBy).forEach(function (c) {
        if (c.indexOf(h) === 0 || h.indexOf(c) === 0) S.typicalBy[c].forEach(function (id) { pids[id] = 1; });
      });
      res.procs = Object.keys(pids).map(function (id) { return S.procById[id]; }).slice(0, 8);
      return res;
    }
    res.kind = 'text';
    var ts = terms(qt);
    if (!ts.length) return res;
    function scoreRows(need) {
      var out = [];
      S.searchRows.forEach(function (r) {
        var sc = 0, hit = 0;
        ts.forEach(function (t) {
          var w = wordHit(r.title, t) ? 5 : (wordHit(r.sym, t) ? 3 : (wordHit(r.fam, t) ? 2 : (wordHit(r.sum, t) ? 1.2 : 0)));
          if (w) { hit++; sc += w; }
        });
        if (hit >= need) out.push({ p: r.p, sc: sc + hit * 2 });
      });
      return out.sort(function (a, b) { return b.sc - a.sc; });
    }
    var rows = scoreRows(ts.length);
    if (!rows.length && ts.length > 1) rows = scoreRows(Math.ceil(ts.length / 2));
    res.procs = rows.slice(0, 8).map(function (r) { return r.p; });
    res.fams = S.fams.map(function (f) {
      var t = nrm(f.title + ' ' + subTitle(f.subsystem)), d = nrm(f.description), sc = 0, hit = 0;
      ts.forEach(function (x) { var w = wordHit(t, x) ? 4 : (wordHit(d, x) ? 1 : 0); if (w) { hit++; sc += w; } });
      return { f: f, sc: hit === ts.length ? sc : 0 };
    }).filter(function (x) { return x.sc > 0; }).sort(function (a, b) { return b.sc - a.sc; }).slice(0, 4).map(function (x) { return x.f; });
    res.secs = S.secLoaded ? searchSections(ts) : [];
    if (!S.secLoaded) res.secPending = true;
    if (!S.codesLoaded) res.pending = true;
    else if (S.hms) {
      var pool2 = S.codeIndex ? S.codeIndex.map(function (e) { return e.c; }) : Array.from(S.hms.keys());
      for (var i = 0; i < pool2.length && res.codes.length < 6; i++) {
        var msg = nrm(S.hms.get(pool2[i]));
        if (msg && ts.every(function (x) { return wordHit(msg, x); })) res.codes.push(pool2[i]);
      }
    }
    return res;
  }
  function codeRow(h) {
    var fam = famOfCode(h), msg = codeMessage(h);
    var sub = msg ? '“' + (msg.length > 140 ? msg.slice(0, 137) + '...' : msg) + '”' : (fam ? fam.title : 'No message on file');
    if (fam && msg) sub += ' · ' + fam.title;
    if (fam && !fam.applies) sub = 'Not ' + pname() + ' hardware · ' + sub;
    return '<li><a href="' + R('c-' + h) + '"><span class="res-kind code">Code</span><span class="res-title mono">' + fmtCode(h) + '</span><span class="res-sub">' + esc(sub) + '</span></a></li>';
  }
  function renderResults(box, q) {
    if (!box) return;
    var qt = String(q || '').trim();
    S.lastQuery = qt;
    if (!qt) { box.hidden = true; box.innerHTML = ''; return; }
    var r = search(qt), html = '';
    if (r.kind === 'code') {
      if (r.codes.length) html += '<div class="res-group"><h3>Error codes</h3><ul class="res-list">' + r.codes.map(codeRow).join('') + '</ul></div>';
      if (r.procs.length) html += '<div class="res-group"><h3>Fixes that list this code</h3><ul class="res-list">' + r.procs.map(procRow).join('') + '</ul></div>';
    } else {
      if (r.procs.length) html += '<div class="res-group"><h3>Fixes</h3><ul class="res-list">' + r.procs.map(procRow).join('') + '</ul></div>';
      if (r.fams.length) html += '<div class="res-group"><h3>Fix families</h3><ul class="res-list">' + r.fams.map(famRow).join('') + '</ul></div>';
      if ((r.secs || []).length) {
        [['task', 'Maintenance'], ['upgrade', 'Upgrades'], ['material', 'Materials']].forEach(function (g) {
          var rows = r.secs.filter(function (x) { return x.kind === g[0]; });
          if (rows.length) html += '<div class="res-group"><h3>' + g[1] + '</h3><ul class="res-list">' + rows.map(secRow).join('') + '</ul></div>';
        });
      }
      if (r.codes.length) html += '<div class="res-group"><h3>Error messages</h3><ul class="res-list">' + r.codes.map(codeRow).join('') + '</ul></div>';
    }
    if (!html) {
      html = r.pending ? '<p class="res-empty">Searching the error-code list...</p>'
        : '<p class="res-empty">Nothing matches <strong>' + esc(qt) + '</strong>. Try fewer words, or the code exactly as the screen shows it.</p>';
    } else if (r.pending) html += '<p class="res-note">Still loading the error-code list; more results may appear.</p>';
    else if (S.codesLoaded && !S.hms && !S.codeIndex) html += '<p class="res-note">The error-code list is not available, so only fixes are searched.</p>';
    box.innerHTML = html;
    box.hidden = false;
    var pr = S;
    if (r.pending) loadCodes().then(function () { if (S === pr && S.lastQuery === qt && box.isConnected) renderResults(box, qt); });
    if (r.secPending) loadSections(pr).then(function () { if (S === pr && S.lastQuery === qt && box.isConnected) renderResults(box, qt); });
  }
  function procRow(p) {
    var fam = S.famById[p.family];
    return '<li><a href="' + R('p-' + esc(p.id)) + '"><span class="res-kind">Fix</span><span class="res-title">' + esc(p.title) + '</span><span class="res-sub">' +
      esc((fam ? fam.title + ' · ' : '') + (p.difficulty || '') + (minutesText(p.minutes) ? ' · ' + minutesText(p.minutes) : '')) + '</span></a></li>';
  }
  function famRow(f) {
    return '<li><a href="' + R('f-' + esc(f.id)) + '"><span class="res-kind">Family</span><span class="res-title">' + esc(f.title) + '</span><span class="res-sub">' +
      esc(subTitle(f.subsystem) + ' · ' + plural(f.procedures.length, 'fix', 'fixes')) + '</span></a></li>';
  }
  function bestHref(q) {
    var r = search(q);
    if (r.kind === 'code' && (r.exact || r.codes.length === 1)) return R('c-' + (r.exact || r.codes[0]));
    if (r.kind === 'code' && looksLikeCode(q) && !r.codes.length && !r.pending) return R('c-' + normCode(q));
    if (r.procs.length) return R('p-' + r.procs[0].id);
    if (r.codes.length) return R('c-' + r.codes[0]);
    if (r.fams.length) return R('f-' + r.fams[0].id);
    if ((r.secs || []).length) return r.secs[0].href;
    return '';
  }

  /* ================================================================== printer picker */
  function renderPrinters() {
    setNav('');
    var cards = PRINTERS.map(function (p) {
      var on = S && S.id === p.id;
      return '<a class="card pcard' + (on ? ' match' : '') + '" href="#' + esc(p.id) + '">' +
        '<span class="card-eyebrow">' + esc(p.maker || '') + '</span><h3 class="card-title">' + esc(p.name) + '</h3>' +
        '<span class="card-meta"><span class="pstat ' + esc(p.status || '') + '">' + esc(statusLabel(p.status)) + '</span>' + (on ? '<span>Current</span>' : '') + '</span></a>';
    }).join('');
    main.innerHTML = '<header class="fam-head"><p class="eyebrow">' + esc(SITE.name) + '</p><h1 class="display">Pick your printer</h1>' +
      '<p class="lede">Each printer has its own fixes, error codes and, where someone has built one, a 3D model. The guide remembers your choice on this device.</p></header>' +
      '<div class="cards pcards">' + cards +
      '<div class="card pcard add"><span class="card-eyebrow">Not listed?</span><h3 class="card-title">Add your printer</h3>' +
      '<p>Start with a text-only folder: run <code>python3 tools/new_printer.py</code>, write a few fixes with a source on every step, and open a pull request. A 3D model can come later.</p>' +
      '<p><a href="CONTRIBUTING.md" target="_blank" rel="noopener">How to contribute' + NEWTAB + '</a></p></div></div>';
  }

  /* ================================================================== printer home */
  function renderHome() {
    setNav('home');
    var ft = cf('home.feature');
    var cs = ft && S.procById[ft.procedure];
    var common = cf('home.common', []).map(function (id) { return S.procById[id]; }).filter(Boolean);
    var groups = {};
    S.fams.forEach(function (f) { (groups[f.subsystem] = groups[f.subsystem] || []).push(f); });
    var subs = Object.keys(groups).sort(function (a, b) { return (S.subBy[a] ? S.subBy[a].n : 50) - (S.subBy[b] ? S.subBy[b].n : 50); });
    var ex = cf('home.search_examples', []);
    // the explorer: one button per subsystem that has fixes and a place on the model
    var pills = cf('home.subsystems', []).filter(function (s) {
      return s && groups[s.id] && groups[s.id].some(function (f) { return f.applies; }) && subPlaceId(s.id);
    }).map(function (s) { return { key: s.id, place: subPlaceId(s.id), text: subTitle(s.id) }; });
    var fig = hasModel() && pills.length && !S.coreError ? sceneFig({ cls: 'scene-hero', label: '3D model of the ' + pname(), pills: pills, pillsLabel: 'Show a part of the ' + pname(), cap: homeCap('') }) : '';
    var html = pickerBar() +
      '<section class="hero' + (fig ? ' has-scene' : '') + '" aria-labelledby="home-h"><div class="hero-search">' +
      '<p class="eyebrow">' + esc(cf('home.eyebrow', cf('name', ''))) + '</p>' +
      '<h1 id="home-h" class="display">' + esc(cf('home.headline', 'Find the fix for your ' + pname() + '.')) + '</h1>' +
      '<p class="lede">' + esc(cf('home.lede', 'Type the error code from the screen or describe what you see. Every fix is a numbered list of steps.')) + '</p>' +
      '<form class="search" id="search-form" role="search" action="#home"><label class="search-label" for="q">Error code or problem</label>' +
      '<div class="search-row"><input id="q" name="q" type="search" autocomplete="off" spellcheck="false" placeholder="' + esc(placeholder()) + '">' +
      '<button type="submit" class="btn btn-primary" id="search-go">Search</button></div></form>' +
      '<div class="results" id="search-results" role="region" aria-label="Search results" aria-live="polite" hidden></div>' +
      (ex.length ? '<p class="search-hint">Codes work with or without dashes and spaces: ' + ex.map(function (x) { return '<code>' + esc(x) + '</code>'; }).join(', ') + '.</p>' : '') +
      '</div>' + fig + '</section>';
    if (S.coreError) { main.innerHTML = html + coreFailed(S.base + 'printer.json'); wireSearch(); return; }
    if (cs) {
      var ph = featurePhoto(cs, ft);
      html += '<section class="block feature' + (ph ? ' has-photo' : '') + '" aria-labelledby="feature-h">' +
        (ph ? '<div class="feature-photo"><img src="' + esc(joinPath(S.base, ph.src)) + '" alt="' + esc(ph.alt || '') + '" loading="lazy" decoding="async"></div>' : '') +
        '<div class="feature-body"><p class="feature-kicker"><span class="tag-sq">' + esc(ft.kicker || 'Featured') + '</span> ' + esc(cs.difficulty || '') + ' · ' + plural(cs.steps.length, 'step') + '</p>' +
        '<h2 class="feature-title" id="feature-h"><a href="' + R('p-' + esc(cs.id)) + '">' + esc(ft.title || cs.title) + '</a></h2>' +
        '<p>' + esc(ft.text || cs.summary || '') + '</p>' +
        '<p class="feature-codes">' + (cs.typical_codes || []).slice(0, 4).map(function (c) { return '<a href="' + R('c-' + normCode(c)) + '"><code>' + esc(c) + '</code></a>'; }).join(' ') + '</p>' +
        '<a class="btn" href="' + R('p-' + esc(cs.id)) + '">' + esc(ft.button || 'Read it') + '</a></div></section>';
    }
    if (common.length) {
      html += '<section class="block" aria-labelledby="common-h"><h2 class="sect" id="common-h">Most common problems</h2>' +
        '<div class="cards">' + common.map(function (p) { return procCard(p); }).join('') + '</div></section>';
    }
    html += '<section class="block" aria-labelledby="browse-h"><h2 class="sect" id="browse-h">Browse by subsystem<span class="vh">. </span><span class="sect-aside">' + plural(S.procs.length, 'fix', 'fixes') + ', ' + plural(S.fams.length, 'family', 'families') + '</span></h2>' +
      (subs.length ? '<div class="subsys">' + subs.map(function (sid) {
        var fams = groups[sid].slice().sort(function (a, b) { return b.procedures.length - a.procedures.length; });
        var np = fams.every(function (f) { return !f.applies; });
        return '<section class="sub' + (np ? ' np' : '') + '" aria-labelledby="sub-' + esc(sid) + '"><div class="sub-head"><h3 id="sub-' + esc(sid) + '">' + esc(subTitle(sid)) + '</h3></div>' +
          '<ul class="sub-list">' + fams.map(function (f) {
            var n = f.procedures.length;
            return '<li><a href="' + R('f-' + esc(f.id)) + '"><span>' + esc(f.title) + '</span><span class="n">' + (f.applies ? plural(n, 'fix', 'fixes') : 'codes only') + '</span></a></li>';
          }).join('') + '</ul></section>';
      }).join('') + '</div>' : loadingNote('No fix families found.')) + '</section>';
    main.innerHTML = html;
    wireSearch();
    if (fig) {
      mountScene('', { intro: true, live: true, onPick: function (key) { var c = $('#scene-cap'); if (c) c.innerHTML = homeCap(key); } });
      wireJumps($('#scene-cap'));
    }
  }
  // the caption under the home figure: what to do, or the picked subsystem and a jump to its fixes
  function homeCap(sid) {
    if (!sid) return capHTML('Explore', 'Pick a part to see where it is on the ' + esc(pname()) + '.');
    var s = S.subBy[sid];
    var n = S.fams.filter(function (f) { return f.subsystem === sid && f.applies; }).length;
    return capHTML(subTitle(sid), esc(s ? s.blurb : ''),
      '<button type="button" class="cap-go" data-jump="sub-' + esc(sid) + '">' + plural(n, 'fix family', 'fix families') + ' <span class="arr" aria-hidden="true">›</span></button>');
  }
  // the case study's photo: home.feature.photo names one of the procedure's photos, else the first one
  function featurePhoto(p, ft) {
    var ph = (p.photos || []).filter(function (x) { return x && typeof x.src === 'string' && !/^[a-z]+:|^\/|\.\.\//i.test(x.src); });
    return (ft.photo ? ph.filter(function (x) { return x.src === ft.photo; })[0] : null) || ph[0] || null;
  }
  // buttons with data-jump="<heading id>" scroll to that heading's section and move focus there
  function wireJumps(box) {
    if (!box) return;
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-jump]');
      if (b) jumpTo(b.getAttribute('data-jump'));
    });
  }
  function jumpTo(id) {
    var h = D.getElementById(id);
    if (!h) return;
    var sec = h.closest('section') || h;
    if (sec.hidden) return;
    sec.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
    h.setAttribute('tabindex', '-1');
    try { h.focus({ preventScroll: true }); } catch (e) { h.focus(); }
    sec.classList.remove('flash');
    void sec.offsetWidth;
    sec.classList.add('flash');
  }
  function placeholder() {
    var wide = cf('home.search_placeholder', 'Error code or "describe the problem"');
    return G.matchMedia && G.matchMedia('(max-width: 480px)').matches ? 'Code or problem' : wide;
  }
  function wireSearch() {
    var form = $('#search-form'), input = $('#q'), box = $('#search-results');
    if (!form || !input) return;
    if (S.lastQuery) { input.value = S.lastQuery; renderResults(box, S.lastQuery); }
    fitPlaceholder();
    var tm = 0;
    input.addEventListener('input', function () {
      clearTimeout(tm);
      var v = input.value;
      tm = setTimeout(function () { renderResults(box, v); }, 110);
      if (v.trim()) { loadCodes(); loadSections(S); }
    });
    input.addEventListener('focus', function () { loadCodes(); loadSections(S); }, { once: true });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { input.value = ''; renderResults(box, ''); }
      else if (e.key === 'ArrowDown' && box && !box.hidden) { var a = $('a', box); if (a) { e.preventDefault(); a.focus(); } }
    });
    if (box) box.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      var links = $$('a', box), i = links.indexOf(D.activeElement);
      if (i < 0) return;
      e.preventDefault();
      if (e.key === 'ArrowDown' && links[i + 1]) links[i + 1].focus();
      else if (e.key === 'ArrowUp') (links[i - 1] || input).focus();
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var q = input.value.trim();
      if (!q) return;
      var go = function () { var h = bestHref(q); if (h) location.hash = h; else renderResults(box, q); };
      if (looksLikeCode(q) && !S.codesLoaded) loadCodes().then(go); else go();
    });
  }

  /* ================================================================== family */
  function notHereText(fam, what) {
    return what + ' belong' + (/s$/.test(what) ? '' : 's') + ' to hardware the ' + pname() + ' doesn\'t have' + (fam ? (fam.model ? ' (' + esc(fam.model) + ')' : '') : '') + '.';
  }
  function renderFamily(id) {
    var f = S.famById[id];
    if (!f) return renderNotFound('There is no fix family called ' + id + '.');
    setNav('home');
    var procs = f.procedures.map(function (pid) { return S.procById[pid]; }).filter(Boolean);
    var urls = officialLinks(null, f, 6);
    var fpl = placeOf(famPlaceId(f));
    var html = crumbs([['Fixes', R('')], [subTitle(f.subsystem), ''], [f.title, '']]) +
      '<header class="fam-head' + (fpl ? ' has-scene' : '') + '"><div class="head-text"><p class="eyebrow">Fix family</p><h1 class="display">' + esc(f.title) + '</h1>' +
      (f.description ? '<p class="lede">' + plainLinks(f.description) + '</p>' : '') + '</div>' + (fpl ? locator(fpl) : '') + '</header>';
    if (!f.applies) {
      html += '<div class="notice np"><strong>Not on the ' + esc(pname()) + '</strong><p>These codes belong to hardware the ' + esc(pname()) + ' doesn\'t have' + (f.model ? ' (' + esc(f.model) + ')' : '') + '. If your ' + esc(pname()) + ' shows one, restart it and check that the firmware is up to date, then contact ' + esc(maker()) + ' support.</p></div>';
    }
    if (procs.length) {
      html += '<section class="block" aria-labelledby="fam-fixes"><h2 class="sect" id="fam-fixes">Fixes<span class="vh">. </span><span class="sect-aside">' + plural(procs.length, 'procedure') + '</span></h2>' +
        '<div class="cards">' + procs.map(function (p) { return procCard(p, { eyebrow: '', summary: true }); }).join('') + '</div></section>';
    }
    html += '<section class="block" aria-labelledby="fam-codes"><h2 class="sect" id="fam-codes">Error codes in this family</h2><div id="fam-code-list">' + loadingNote('Loading the code list...') + '</div></section>';
    if (urls.length) {
      html += '<section class="block" aria-labelledby="fam-off"><h2 class="sect" id="fam-off">Official pages</h2><div class="btn-row">' +
        urls.map(function (u) { return offLink(u, esc(urlLabel(u))); }).join('') + '</div></section>';
    }
    main.innerHTML = html;
    if (fpl) mountScene(fpl.id);
    var pr = S;
    loadCodes().then(function () {
      var box = $('#fam-code-list');
      if (!box || S !== pr) return;
      var codes = [];
      if (S.codeIndex) S.codeIndex.forEach(function (e) { if (e.f === f.id) codes.push(e.c); });
      procs.forEach(function (p) { (p.typical_codes || []).forEach(function (c) { var h = normCode(c); if (codes.indexOf(h) < 0 && famOfCode(h) === f) codes.push(h); }); });
      if (!codes.length) { box.innerHTML = loadingNote(S.codeIndex ? 'No error codes are filed under this family.' : 'The error-code list is not available for this printer.'); return; }
      var max = 80;
      box.innerHTML = '<p class="muted">' + plural(codes.length, 'code') + '. Open one to read ' + esc(poss(makerShort()) || 'the') + ' message.</p><p class="code-chips">' +
        codes.slice(0, max).map(function (c) { return '<a href="' + R('c-' + c) + '"><code>' + fmtCode(c) + '</code></a>'; }).join(' ') + '</p>' +
        (codes.length > max ? '<p><a href="' + R('codes') + '">Browse all ' + codes.length + ' codes</a> and filter by this family.</p>' : '');
      if (codes.length > max) S.codesFilter = { q: '', fam: f.id, page: 0 };
    });
  }

  /* ================================================================== procedure */
  var V = { pid: '', stage: null, canvas: null, viewer: null, badge: null, offp: null };
  var P = null;      // the open procedure: { p, i, viewer, pid }
  function resetViewerFor(pid) {
    if (V.pid === pid) return;
    if (V.viewer && V.viewer.dispose) { try { V.viewer.dispose(); } catch (e) { /* already gone */ } }
    V = { pid: pid, stage: null, canvas: null, viewer: null, badge: null, offp: null, turn: null };
  }
  function ensureStage() {
    if (V.stage) return V.stage;
    var st = D.createElement('div');
    st.className = 'stage';
    st.id = 'stage';
    var cv = D.createElement('canvas');
    cv.id = 'viewer-canvas';
    cv.setAttribute('aria-describedby', 'view-desc');
    st.appendChild(cv);
    var badge = D.createElement('div');
    badge.className = 'stage-badge';
    badge.setAttribute('aria-hidden', 'true');
    st.appendChild(badge);
    var off = D.createElement('div');
    off.className = 'offp';
    off.hidden = true;
    off.innerHTML = '<div><strong></strong><span></span></div>';
    st.appendChild(off);
    V.stage = st; V.canvas = cv; V.badge = badge; V.offp = off;
    return st;
  }
  function ensureViewer(reg) {
    if (V.viewer) return V.viewer;
    if (reg && G.PrinterViewer && G.PrinterViewer.create) {
      try {
        V.viewer = G.PrinterViewer.create(V.canvas, {
          container: V.stage, registry: reg, camera: cf('model.camera', {}), ringParts: cf('model.camera.ring_parts', {}), modelName: pname()
        });
      } catch (e) { V.viewer = null; if (G.console) console.error('3D view failed', e); }
    }
    if (!V.viewer) {
      var note = D.createElement('div');
      note.className = 'v-fallback';
      note.innerHTML = '<strong>The 3D view didn\'t load.</strong><span>The steps, checklists and links below still work.</span>';
      V.canvas.hidden = true;
      V.stage.appendChild(note);
      V.viewer = { ok: false, show: function () {}, setState: function () {}, resetView: function () {}, renderNow: function () {} };
    }
    return V.viewer;
  }
  /* ================================================================== 3D figures on other pages
   * printer.json model.places names views ({ title, view }) for pages other than the step player: the
   * explorers on the printer home, Maintain and Upgrade, and the "where it is" figure on family, code,
   * task, upgrade and material pages. They borrow the step player's canvas and viewer, so the whole site
   * keeps one WebGL context. */
  var SC = null;   // the open figure: { pr, cur, o }
  function placeOf(id) {
    var pl = cf('model.places', {}) || {};
    var x = id && Object.prototype.hasOwnProperty.call(pl, id) ? pl[id] : null;
    return hasModel() && x && x.view && typeof x.view === 'object' ? { id: id, title: x.title || titleCase(id), view: x.view } : null;
  }
  function firstPlace(ids) {
    for (var i = 0; i < ids.length; i++) if (ids[i] && placeOf(ids[i])) return ids[i];
    return '';
  }
  function subPlaceId(sid) {
    var s = cf('home.subsystems', []).filter(function (x) { return x && x.id === sid; })[0];
    return firstPlace([s && s.place, sid]);
  }
  function famPlaceId(f) { return f && f.applies ? (f.place ? firstPlace([f.place]) : subPlaceId(f.subsystem)) : ''; }
  function coarse() { return !!(G.matchMedia && G.matchMedia('(pointer: coarse)').matches); }
  // o = { cls, label, cap (HTML), pills: [{ key, place, text, on }], pillsLabel }
  function sceneFig(o) {
    var pills = o.pills || [];
    return '<figure class="scene' + (o.cls ? ' ' + o.cls : '') + '" id="scene" aria-label="' + esc(o.label || '3D view') + '">' +
      '<div id="stage-slot"><div class="stage stage-wait"><p>Loading the 3D view</p></div></div>' +
      '<p id="view-desc" class="vh" aria-live="polite"></p>' +
      (pills.length ? '<div class="scene-pills" role="group" aria-label="' + esc(o.pillsLabel || 'Show a part of the printer') + '">' + pills.map(function (p) {
        return '<button type="button" class="pill" data-key="' + esc(p.key) + '" data-place="' + esc(p.place) + '" aria-pressed="' + (p.on ? 'true' : 'false') + '">' + esc(p.text) + '</button>';
      }).join('') + '</div>' : '') +
      '<figcaption class="scene-cap" id="scene-cap">' + (o.cap || '') + '</figcaption></figure>';
  }
  function capHTML(k, t, extra) {
    return '<span class="cap-k">' + esc(k) + '</span><span class="cap-t">' + t + '</span>' + (extra || '<span class="cap-hint">Drag to turn it</span>');
  }
  function locator(pl, what) {
    return sceneFig({ cls: 'scene-loc', label: what ? '3D view of the ' + pname() + ' showing where ' + what + ' goes' : '3D view of the ' + pname() + ' showing where to find: ' + pl.title,
      cap: capHTML('Where it is', esc(pl.title)) });
  }
  // the starting camera for the home figure: the default view seen from the other side, a little higher
  function introCam() {
    var c = cf('model.camera', {}) || {}, p = (c.presets || {})[c['default'] || 'overview'];
    if (!p || !Array.isArray(p.d)) return c['default'] || 'overview';
    var o = { t: p.t, d: [-p.d[0] * 0.7, p.d[1] + 0.3, p.d[2]], r: (+p.r || 1400) * 1.1 };
    if (p.fov) o.fov = p.fov;
    if (p.off) o.off = p.off;
    return o;
  }
  // o = { intro, base (place when no pill is on), onPick(key) }
  function mountScene(placeId, o) {
    o = o || {};
    if (!hasModel() || !$('#stage-slot')) return null;
    resetViewerFor(S.id);
    var pr = S, fig = o.fig || $('#scene'), me = { pr: pr, cur: placeId || '', o: o, fig: fig };
    SC = me;
    function go(reg) {
      var slot = fig && fig.isConnected ? $('#stage-slot', fig) : null;
      if (SC !== me || S !== pr || !slot) return;
      slot.replaceWith(ensureStage());
      ensureViewer(reg);
      setSceneMode(true);
      if (V.viewer.ok === false) {
        // no WebGL or no model: a short notice instead of an empty panel; the buttons and jumps still work
        fig.classList.add('is-failed');
        var fb = $('.v-fallback span', V.stage);
        if (fb) {
          if (!fb.hasAttribute('data-orig')) fb.setAttribute('data-orig', fb.textContent);
          fb.textContent = (V.stage.classList.contains('v-nogl') ? 'It needs WebGL, which is turned off or not supported here. ' : '') + 'Everything else on this page still works.';
        }
      }
      if (V.viewer.resize) V.viewer.resize();
      if (o.intro && !reduced() && V.viewer.ok !== false && !pr.introDone) {
        pr.introDone = true;
        V.viewer.show({ cam: introCam() }, { instant: true });
        showPlace(me.cur, false);
      } else showPlace(me.cur, true);
      if (o.live) startLive(me);
    }
    if (V.viewer) go(pr.registry);
    else loadModel(pr).then(function (reg) {
      G.requestAnimationFrame(function () { setTimeout(function () { go(reg); }, 0); });
    }, function (e) {
      if (G.console) console.error('3D model scripts failed to load', e);
      go(null);
    });
    $$('.pill', fig).forEach(function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('aria-pressed') !== 'true' ? b.getAttribute('data-key') : '';
        scenePick(key);
        if (o.onPick) o.onPick(key);
      });
    });
    // phones: the buttons sit in one sideways row; keep the focused one in view
    var row = fig && $('.scene-pills', fig);
    if (row) row.addEventListener('focusin', function (e) {
      if (e.target.classList.contains('pill') && e.target.scrollIntoView) e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    return me;
  }
  // turn one pill on (key) or all of them off (''), and show its place
  function scenePick(key) {
    var me = SC;
    if (!me) return;
    var hit = null;
    $$('.pill', me.fig).forEach(function (x) {
      var on = !!key && x.getAttribute('data-key') === key;
      if (on) hit = x;
      x.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var next = hit ? hit.getAttribute('data-place') : (me.o.base || '');
    if (next === me.cur) return;
    me.cur = next;
    showPlace(next, false);
  }
  function showPlace(id, instant) {
    var pl = placeOf(id), v = V.viewer, d = $('#view-desc');
    if (d) d.textContent = v && v.ok === false ? '' : pl && id !== 'printer' ? '3D view of the ' + pname() + '. Highlighted: ' + pl.title + '.' : '3D view of the whole ' + pname() + '.';
    if (!v || v.ok === false || !V.stage || !V.stage.isConnected) return;
    // a live print holds still while a part is shown (its view may move the head, bed or door)
    var L = LIVE && LIVE.me === SC && LIVE.sim ? LIVE : null, whole = !pl || id === 'printer';
    if (L && !whole) { L.paused = true; L.sim.pause(); liveTag(L); }
    // nothing picked: the whole printer, framed for a figure by the place "printer" when the printer has one
    var view = pl ? pl.view : ((placeOf('printer') || {}).view || {}), so = { instant: !!instant };
    // with a print on the plate the bed stays where the print put it (the usual height would push a tall print into
    // the toolhead), unless the view names a bed of its own; for the whole printer the head stays put too
    if (L && L.sim.def && v.world && v.world.printer) {
      var vs = view.state || {}, st = {}, k, P = v.world.printer;
      for (k in vs) if (Object.prototype.hasOwnProperty.call(vs, k)) st[k] = vs[k];
      if (vs.bed == null) st.bed = P.bedTop();
      if (whole && vs.head == null) st.head = P.head();
      so.state = st;
    }
    v.show(view, so);
    if (L && whole) {
      L.paused = false;
      // held by the reader: the head and bed go back onto the print and wait there
      if (L.held) { if (!reduced() && L.sim.phase !== 'done' && L.sim.phase !== 'lift') L.sim.showAt(L.sim.progress()); }
      else livePlace(L);
      liveTag(L);
    }
  }

  /* ---------------------------------------------------------------- the Vibe room (an Easter egg)
   * The printer model goes through the whole life of a print, to music: engine/vibe.js does the show and the
   * player, media/vibe/tracks.json lists the tracks. The page borrows the shared 3D view like the figures do. */
  var VIBE = null, vibeP = null;
  function renderVibe(seq) {
    setNav('vibe');
    D.documentElement.classList.add('vibe-on');
    if (!hasModel() || S.coreError) {
      main.innerHTML = '<section class="notfound"><p class="eyebrow">Vibe</p><h1 class="display">The Vibe room needs a 3D model.</h1>' +
        '<p class="lede">There is no 3D model of the ' + esc(pname()) + ' yet, so there is nothing to watch here.</p>' +
        '<p><a class="btn btn-ink" href="#' + esc(S.id) + '">Back to the guide</a></p></section>';
      D.documentElement.classList.remove('vibe-on');
      return;
    }
    resetViewerFor(S.id);
    main.innerHTML = '<section class="vibe" id="vibe" aria-labelledby="vibe-h">' +
      '<h1 class="vh" id="vibe-h">Vibe: the life of a print on the ' + esc(pname()) + ', to music</h1>' +
      '<div class="vibe-stagewrap"><div id="stage-slot"><div class="stage stage-wait"><p>Loading the 3D view</p></div></div>' +
      '<p id="view-desc" class="vh">3D view of the ' + esc(pname()) + ' printing, from loading the filament to taking the print off.</p>' +
      '<div class="vibe-hud"></div><p class="vibe-fail">The show needs WebGL and the 3D model, and one of them didn\'t load here.</p></div>' +
      '<section class="vibe-player" aria-label="Music"></section>' +
      '<p class="vibe-back"><a href="#' + esc(S.id) + '">Back to the guide</a></p></section>';
    var pr = S, root = $('#vibe');
    if (!vibeP) {
      vibeP = Promise.all([
        loadPrints().then(function () { return loadScript('engine/vibe.js'); }),
        getJSON('media/vibe/tracks.json').catch(function () { return { tracks: [] }; })
      ]).then(function (r) { return r[1]; });
      vibeP.catch(function () { vibeP = null; });
    }
    Promise.all([loadModel(pr), vibeP]).then(function (res) {
      if (seq !== routeSeq || S !== pr || !root.isConnected) return;
      var slot = $('#stage-slot', root);
      if (!slot) return;
      slot.replaceWith(ensureStage());
      if (V.offp) V.offp.hidden = true;
      ensureViewer(res[0]);
      setSceneMode(false);
      var v = V.viewer;
      if (v.ok === false) { root.classList.add('is-failed'); return; }
      if (v.resize) v.resize();
      v.show({ cam: introCam() }, { instant: true });
      VIBE = G.Vibe && G.Vibe.mount(root, { viewer: v, tracks: res[1], mediaBase: 'media/vibe/', printerName: pname() });
      if (!VIBE) root.classList.add('is-failed');
    }, function (e) {
      if (G.console) console.error('Vibe failed to load', e);
      if (seq === routeSeq) root.classList.add('is-failed');
    });
  }
  function stopVibe() {
    D.documentElement.classList.remove('vibe-on');
    var vb = VIBE;
    VIBE = null;
    if (vb) { try { vb.stop(); } catch (e) { if (G.console) console.error(e); } }
  }

  /* ---------------------------------------------------------------- live print on the home figure
   * The printer prints a random print from engine/prints/, then another. engine/printkit.js, engine/printsim.js
   * and the prints load after the model, and only for a model with printing hooks (W.printer in its assemble.js).
   * Showing a part pauses it; the whole printer again takes it back to where it was. Reduced motion: a print
   * half done, standing still. */
  var LIVE = null, printsP = null;
  function loadPrints() {
    if (!printsP) {
      printsP = loadScript('engine/printkit.js').then(function () { return loadScript('engine/printsim.js'); })
        .then(function () { return getJSON('engine/prints/index.json'); })
        .then(function (m) {
          return Promise.all(((m && m.files) || []).filter(function (f) { return /^[a-z0-9-]+\.js$/.test(f); }).map(function (f) {
            return loadScript('engine/prints/' + f).catch(function (e) { if (G.console) console.warn(e.message); });
          }));
        })
        .then(function () {
          if (!G.PrintSim || !G.PrintLibrary || !G.PrintLibrary.items.length) throw new Error('no prints loaded');
          return G.PrintLibrary;
        });
      printsP.catch(function (e) { printsP = null; if (G.console) console.warn('live print is off: ' + (e && e.message)); });
    }
    return printsP;
  }
  // a random print, not the one just printed
  function pickPrint(prev) {
    var lib = G.PrintLibrary.items, pool = lib.filter(function (d) { return d.id !== prev; });
    return pool[Math.floor(Math.random() * pool.length)] || lib[0];
  }
  function startLive(me) {
    stopLive();
    var v = V.viewer;
    if (!v || v.ok === false || !v.world || !v.world.printer || !v.addTicker) return;
    var L = LIVE = { me: me, v: v, sim: null, tag: null, btn: null, wait: 0, untick: null, prev: '', shown: '', paused: false, held: false, due: false };
    try { L.held = G.sessionStorage.getItem('lxl-live-held') === '1'; } catch (e) { /* storage blocked */ }
    loadPrints().then(function () {
      if (LIVE !== L || SC !== me || V.viewer !== v || !V.stage) return;
      L.sim = G.PrintSim.create(v, {
        duration: 80,
        onDone: function () {
          liveTag(L);
          L.wait = setTimeout(function () { if (L.held) L.due = true; else nextPrint(L); }, 6000);
        }
      });
      if (!L.sim) { LIVE = null; return; }
      var tag = L.tag = D.createElement('p');
      tag.className = 'v-live';
      tag.innerHTML = '<i aria-hidden="true"></i><span class="v-live-k"></span><b></b><span class="v-live-pc"></span>';
      // nothing moves under reduced motion, so there is nothing to pause
      if (!reduced()) {
        var hb = L.btn = D.createElement('button');
        hb.type = 'button';
        hb.className = 'v-live-btn';
        hb.addEventListener('click', function () { setLiveHold(L, !L.held); });
        tag.appendChild(hb);
      }
      V.stage.appendChild(tag);
      if (v.setFrameCap) v.setFrameCap(coarse() ? 24 : 30);
      L.paused = !!(me.cur && me.cur !== 'printer');
      nextPrint(L);
      // the tag only touches the page, never the 3D scene: false, so the view can go idle
      if (!reduced()) L.untick = v.addTicker(function () { liveTag(L); return false; });
    }, function () {});
  }
  // the reader's own pause, kept for the visit; the pause while a part is shown is separate (L.paused)
  function setLiveHold(L, on) {
    L.held = !!on;
    try { if (on) G.sessionStorage.setItem('lxl-live-held', '1'); else G.sessionStorage.removeItem('lxl-live-held'); } catch (e) { /* storage blocked */ }
    if (L.sim && L.sim.def) {
      if (on) L.sim.pause();
      else if (L.due) { L.due = false; nextPrint(L); }   // the next print was held back
      else if (!L.paused) livePlace(L);
    }
    L.shown = '';
    liveTag(L);
  }
  function nextPrint(L) {
    if (LIVE !== L) return;
    var def = pickPrint(L.prev);
    L.prev = def.id;
    if (!L.sim.load(def)) return;
    // reduced motion: a still, half-printed frame, once the whole printer is showing (a part view has its own head and bed)
    if (reduced()) { if (!L.paused) { L.sim.showAt(0.6); L.v.renderNow(); } }
    else {
      L.sim.attach();
      L.sim.play();
      if (L.paused || L.held) L.sim.pause();
    }
    liveTag(L);
  }
  // back to the whole printer: the head and bed go back to the print
  function livePlace(L) {
    if (reduced()) { if (L.sim.def) { L.sim.showAt(0.6); L.v.renderNow(); } return; }
    L.sim.resume();
  }
  function liveTag(L) {
    var s = L.sim, t = L.tag;
    if (!s || !t || !s.def) return;
    var ph = s.phase, pc = Math.round(s.progress() * 100);
    var k = ph === 'lift' || ph === 'done' ? 'Printed' : L.paused || L.held ? 'Paused' : 'Printing';
    var key = k + '|' + s.def.id + '|' + pc + '|' + L.held;
    if (key === L.shown) return;
    L.shown = key;
    $('.v-live-k', t).textContent = k;
    $('b', t).textContent = s.def.title;
    $('.v-live-pc', t).textContent = pc + '%';
    t.classList.toggle('is-idle', k !== 'Printing');
    t.title = s.def.blurb || '';
    if (L.btn) {
      L.btn.textContent = L.held ? 'Resume' : 'Pause';
      L.btn.setAttribute('aria-label', L.held ? 'Resume the live print' : 'Pause the live print');
    }
  }
  function stopLive() {
    var L = LIVE;
    LIVE = null;
    if (!L) return;
    clearTimeout(L.wait);
    if (L.untick) L.untick();
    if (L.sim) { L.sim.detach(); L.sim.clear(); }
    if (L.tag && L.tag.parentNode) L.tag.parentNode.removeChild(L.tag);
    if (L.v && L.v.setFrameCap) L.v.setFrameCap(60);
  }
  // figure mode: the mouse wheel scrolls the page, and on touch screens a Rotate button hands swipes to the model
  function setSceneMode(on) {
    var st = V.stage, v = V.viewer;
    if (!st) return;
    if (v && v.setTheme) v.setTheme();
    st.classList.toggle('is-scene', !!on);
    if (on && V.offp) V.offp.hidden = true;
    if (!on) {
      var fb = $('.v-fallback span[data-orig]', st);
      if (fb) fb.textContent = fb.getAttribute('data-orig');
    }
    canvasLabel(on ? (coarse() ? 'Press Rotate, then swipe sideways to turn it.' : 'Drag to turn it.') : '');
    var touch = on && coarse() && v && v.ok !== false;
    if (touch && !V.turn) {
      var tb = V.turn = D.createElement('button');
      tb.type = 'button';
      tb.className = 'v-turn';
      tb.textContent = 'Rotate';
      tb.setAttribute('aria-pressed', 'false');
      tb.addEventListener('click', function () { setTurn(tb.getAttribute('aria-pressed') !== 'true'); });
      st.appendChild(tb);
    }
    if (V.turn) V.turn.hidden = !touch;
    if (touch) setTurn(false);
    else if (v && v.setControls) v.setControls(on ? { zoom: false, pan: false } : {});
  }
  function setTurn(on) {
    var tb = V.turn, v = V.viewer;
    if (!tb) return;
    tb.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (v && v.setControls) v.setControls({ enabled: on, zoom: on, pan: false });
    canvasLabel(on ? 'Swipe sideways to turn it, pinch to zoom.' : 'Press Rotate, then swipe sideways to turn it.');
  }
  // the canvas's accessible name: the step player's (set by viewer.js) or a figure's
  function canvasLabel(how) {
    var cv = V.canvas;
    if (!cv) return;
    if (V.label == null) V.label = cv.getAttribute('aria-label') || '';
    cv.setAttribute('aria-label', how ? '3D model of the ' + pname() + '. ' + how : V.label);
  }
  function stepView(st) { return (st && st.view) || null; }
  function whereOf(st) { var v = stepView(st); return (v && (v.where || st.where)) || (st && st.where) || 'printer'; }
  function photoHTML(p) {
    var ph = (p.photos || []).filter(function (x) { return x && typeof x.src === 'string' && !/^[a-z]+:|^\/|\.\.\//i.test(x.src); });
    if (!ph.length) return '';
    return '<section aria-labelledby="photos-h"><h2 id="photos-h">Photos</h2><div class="photos">' + ph.map(function (x) {
      return '<figure class="photo"><a href="' + esc(joinPath(S.base, x.src)) + '" target="_blank" rel="noopener"><img src="' + esc(joinPath(S.base, x.src)) + '" alt="' + esc(x.alt || '') + '" loading="lazy" decoding="async"></a>' +
        (x.caption ? '<figcaption>' + esc(x.caption) + '</figcaption>' : '') + '</figure>';
    }).join('') + '</div><p class="muted">Photos from contributors, licensed CC BY 4.0 like the rest of the content.</p></section>';
  }

  function renderProc(id, stepNo) {
    var p = S.procById[id];
    if (!p) return renderNotFound('There is no procedure called ' + id + '.');
    var kind = procKind(p);
    setNav(NAV_OF[kind]);
    resetViewerFor(S.id);
    var withModel = hasModel();
    var fam = S.famById[p.family];
    var n = p.steps.length;
    var urls = officialLinks(p, fam, 3);
    var safetyOk = lsGet('fixit-safety-ack') === '1';
    var codes = (p.typical_codes || []).map(function (c) { return '<a href="' + R('c-' + normCode(c)) + '"><code>' + esc(c) + '</code></a>'; }).join(' ');
    var cr = [['Fixes', R('')]], owner = walkOwner(p);
    if (kind !== 'fix') {
      cr = [[kind === 'maintenance' ? 'Maintain' : 'Upgrade', R(NAV_OF[kind])]];
      if (owner) cr.push([owner.title, R((kind === 'maintenance' ? 'm-' : 'u-') + owner.id)]);
    } else {
      if (fam && subTitle(fam.subsystem) !== fam.title) cr.push([subTitle(fam.subsystem), '']);
      if (fam) cr.push([fam.title, R('f-' + fam.id)]);
    }
    var safetyHTML = (p.safety || []).length ? '<section class="safety" aria-labelledby="safety-h"><h2 id="safety-h">Safety for this ' + { fix: 'fix', maintenance: 'task', upgrade: 'upgrade' }[kind] + '</h2><ul>' + p.safety.map(function (s) {
        var lv = /^(hot|power|sharp|care)$/.test(s.level) ? s.level : 'care';
        return '<li><span class="lvl ' + lv + '">' + { hot: 'Hot', power: 'Mains', sharp: 'Sharp', care: 'Care' }[lv] + '</span><span>' + plainLinks(s.text, p.id) + '</span></li>';
      }).join('') + '</ul></section>' : '';
    var mk = maker();
    var panel = withModel
      ? '<section class="viewer-panel" id="viewer-panel" aria-label="3D view of the printer for the current step"><div id="stage-slot"><div class="stage stage-wait"><p>Loading the 3D view.</p></div></div>' +
        '<p id="view-desc" class="vh" aria-live="polite"></p>' +
        '<div class="viewer-foot"><div class="model-note" id="model-note" hidden><b>Model</b><span></span></div>' +
        '<div class="legend"><span><i class="sw touch"></i>Your hands go here</span><span><i class="sw hot"></i>Hot, don\'t touch</span><span><i class="sw info"></i>Look here</span><span class="hint">Drag to rotate, scroll to zoom</span></div>'
      : '<section class="viewer-panel no-model" id="viewer-panel" aria-label="The current step">' +
        '<div class="stage stage-text" id="stage-text"><div class="st-in"><p class="st-fig" id="st-fig"></p><p class="st-num" id="st-num" aria-hidden="true"></p>' +
        '<p class="st-where" id="st-where"></p><p class="st-note" id="st-note" hidden></p>' +
        '<p class="st-empty">No 3D model for the ' + esc(pname()) + ' yet. Every step works as text. <a href="CONTRIBUTING.md" target="_blank" rel="noopener">Help build one' + NEWTAB + '</a></p></div></div>' +
        '<div class="viewer-foot">';
    var html = crumbs(cr) +
      '<header class="proc-head"><div class="proc-title"><p class="eyebrow">' + { fix: 'Procedure', maintenance: 'Maintenance walkthrough', upgrade: 'Upgrade walkthrough' }[kind] + '</p>' +
      '<h1 class="display">' + esc(p.title) + '</h1>' +
      (p.summary ? '<p class="lede">' + plainLinks(p.summary, p.id) + '</p>' : '') +
      ((p.symptoms || []).length ? '<details class="symptoms"><summary>Symptoms this fixes (' + p.symptoms.length + ')</summary><ul>' + p.symptoms.map(function (t) { return '<li>' + plainLinks(t, p.id) + '</li>'; }).join('') + '</ul></details>' : '') +
      '</div>' +
      '<dl class="spec"><dt>Difficulty</dt><dd>' + (diffHTML(p.difficulty) || 'Not rated') + '</dd>' +
      '<dt>Time</dt><dd>' + (minutesText(p.minutes) || 'Not timed') + ' · ' + plural(n, 'step') + '</dd>' +
      '<dt>Tools</dt><dd>' + ((p.tools || []).length ? p.tools.map(esc).join(' · ') : 'None') + '</dd>' +
      (codes ? '<dt>Codes</dt><dd class="code-chips">' + codes + '</dd>' : '') + '</dl>' +
      (urls.length ? '<div class="official"><span class="lbl">Official pages</span>' + urls.map(function (u) { return offLink(u, esc(urlLabel(u, p))); }).join('') + '</div>' : '') +
      '</header>' +
      '<div class="proc-body">' + panel +
      '<div class="step-nav"><button type="button" class="btn btn-sm" id="step-prev"><span class="arr" aria-hidden="true">‹</span> Back</button>' +
      '<span class="pos" id="step-pos" aria-live="polite"></span>' +
      '<button type="button" class="btn btn-sm btn-ink" id="step-next">Next <span class="arr" aria-hidden="true">›</span></button></div></div></section>' +
      '<div class="steps-col">' +
      safetyHTML +
      (safetyOk ? '' : '<div class="pre-safety" id="pre-safety" role="note"><strong>Before you start</strong><p>Unless a step says the printer must stay on, switch it off, unplug it and let the hotend and heatbed cool to room temperature. Never force a part. Steps marked Community or Inferred don\'t come from ' + esc(mk) + '. If this guide and ' + esc(poss(mk)) + ' page disagree, follow ' + esc(poss(mk)) + '. Under warranty? Contact ' + esc(mk) + ' support before you open the printer.</p><button type="button" class="btn btn-sm" id="safety-ack">I understand</button></div>') +
      '<ol class="steps" id="steps">' + p.steps.map(function (st, i) {
        var w = whereOf(st);
        var whereBadge = w === 'computer' ? '<span class="where">On your computer</span>' : (w === 'phone' ? '<span class="where">On your phone</span>' : '');
        return '<li class="step" id="step-' + (i + 1) + '" data-i="' + i + '">' +
          '<button type="button" class="step-num" id="stepbtn-' + (i + 1) + '" data-i="' + i + '" aria-label="Step ' + (i + 1) + ' of ' + n + (withModel ? ': show in the 3D view' : '') + '">' + pad2(i + 1) + '</button>' +
          '<div class="step-body"><p class="step-text">' + rich(st.text, p.id) + '</p>' +
          '<div class="step-meta">' + srcBadge(st.source) + whereBadge + '</div></div></li>';
      }).join('') + '</ol>' +
      '<p class="kbd-hint">Tip: the left and right arrow keys move between steps.</p>' +
      '</div><div class="after-col">' +
      photoHTML(p) +
      ((p.verify || []).length ? '<section id="verify" aria-labelledby="verify-h"><h2 id="verify-h">Check that it worked</h2><ul class="checks">' + p.verify.map(function (v, k) {
        var cid = 'chk-' + p.id + '-' + k;
        return '<li><input type="checkbox" id="' + esc(cid) + '"><label for="' + esc(cid) + '">' + plainLinks(v, p.id) + '</label></li>';
      }).join('') + '</ul></section>' : '') +
      ((p.if_still_failing || []).length ? '<section aria-labelledby="fail-h"><h2 id="fail-h">If it still fails</h2><ul class="linklist">' + p.if_still_failing.map(function (x) {
        var q = S.procById[x];
        if (q) return '<li><span class="k">Next</span><a href="' + R('p-' + esc(q.id)) + '">' + esc(q.title) + '</a> <span class="muted">' + esc(q.difficulty || '') + (minutesText(q.minutes) ? ' · ' + minutesText(q.minutes) : '') + '</span></li>';
        return '<li><span class="k">Then</span>' + plainLinks(x, p.id) + '</li>';
      }).join('') + '</ul></section>' : '') +
      ((p.sources || []).length ? '<section aria-labelledby="src-h"><h2 id="src-h">Sources</h2><ol class="sources">' + p.sources.map(function (s) {
        var u = safeUrl(s.url), kind = u ? sourceInfo(u).kind : 'inferred';
        if (s.official === false && kind === 'official') kind = 'community';
        var t = esc(s.title || s.url || 'Source');
        return '<li>' + (u ? ext(u, t, '') : t) + ' <span class="src ' + kind + '">' + { official: 'Official', community: 'Community', inferred: 'Note' }[kind] + '</span></li>';
      }).join('') + '</ol></section>' : '') +
      '</div></div>';
    main.innerHTML = html;

    // 3D view: the page paints first; the printer's model scripts load (once) and the world is built after that
    P = { p: p, i: -1, viewer: null, shown: false, pid: S.id };
    var mine = P, pr = S;
    function attachViewer(reg) {
      if (P !== mine || S !== pr || !$('#stage-slot')) return;
      $('#stage-slot').replaceWith(ensureStage());
      P.viewer = ensureViewer(reg);
      setSceneMode(false);
      if (P.viewer && P.viewer.resize) P.viewer.resize();
      goStep(P.i < 0 ? 0 : P.i, { instant: true, noHash: true, viewOnly: true });
      measurePanel();
    }
    if (withModel) {
      if (V.viewer) attachViewer(pr.registry);
      else loadModel(pr).then(function (reg) {
        G.requestAnimationFrame(function () { setTimeout(function () { attachViewer(reg); }, 0); });
      }, function (e) {
        if (G.console) console.error('3D model scripts failed to load', e);
        attachViewer(null);
      });
    }
    // wiring
    $('#steps').addEventListener('click', function (e) {
      if (e.target.closest('a')) return;
      var li = e.target.closest('.step');
      if (!li) return;
      var i = +li.getAttribute('data-i');
      if (i !== P.i) goStep(i, { scroll: false, focusViewer: narrowScreen() });
    });
    $('#step-prev').addEventListener('click', function () { if (P.i > 0) goStep(P.i - 1, { scroll: true }); });
    $('#step-next').addEventListener('click', function () {
      if (P.i < n - 1) goStep(P.i + 1, { scroll: true });
      else { var v = $('#verify') || $('.after-col'); if (v) v.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' }); }
    });
    var ack = $('#safety-ack');
    if (ack) ack.addEventListener('click', function () {
      lsSet('fixit-safety-ack', '1');
      var box = $('#pre-safety');
      if (box) box.parentNode.removeChild(box);
      var first = $('#step-1 .step-num');
      if (first) first.focus();
    });
    $$('.checks input').forEach(function (cb) {
      var key = 'fixit-' + S.id + '-' + cb.id;
      cb.checked = lsGet(key) === '1';
      cb.addEventListener('change', function () { lsSet(key, cb.checked ? '1' : '0'); });
    });
    measurePanel();
    var start = stepNo ? Math.max(0, Math.min(n - 1, stepNo - 1)) : 0;
    goStep(start, { instant: true, scroll: !!stepNo, noHash: true });
  }
  function measurePanel() {
    var vp = $('#viewer-panel');
    if (vp) D.documentElement.style.setProperty('--vp-h', vp.offsetHeight + 'px');
  }
  G.addEventListener('resize', measurePanel);
  G.addEventListener('resize', function () { fitPlaceholder(); });

  // text for screen readers: what the 3D view highlights in this step
  function partName(spec) {
    var k = String(spec || '').split('.').pop() || '';
    return k.replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/\b([A-Z])\b/g, '$1').toLowerCase();
  }
  function describeView(v, where, i, n) {
    if (where === 'computer' || where === 'phone') return 'Step ' + (i + 1) + ': off-printer step, the 3D view is unchanged.';
    if (!v) return '';
    var out = [], ls = (v.labels || []).map(function (l) { return l && l.text; }).filter(Boolean);
    function names(list) { return (list || []).map(partName).filter(function (x, k, a) { return x && a.indexOf(x) === k; }).join(', '); }
    if ((v.touch || []).length) out.push('Hands: ' + names(v.touch) + '.');
    if ((v.hot || []).length) out.push('Hot: ' + names(v.hot) + '.');
    if ((v.info || []).length) out.push('Look at: ' + names(v.info) + '.');
    if (ls.length) out.push('Labels: ' + ls.join('; ') + '.');
    if (v.note) out.push('Model: ' + v.note + '.');
    return '3D view, step ' + (i + 1) + ' of ' + n + '. ' + (out.join(' ') || 'Overview of the printer.');
  }
  var WHERE_TEXT = { printer: 'At the printer', computer: 'On your computer', phone: 'On your phone' };
  function goStep(i, o) {
    o = o || {};
    if (!P) return;
    var p = P.p, n = p.steps.length;
    i = Math.max(0, Math.min(n - 1, i));
    var prev = P.i;
    P.i = i;
    $$('#steps .step').forEach(function (li, k) {
      var on = k === i;
      li.classList.toggle('is-active', on);
      var b = $('.step-num', li);
      if (on) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    });
    var pos = $('#step-pos');
    if (pos) pos.innerHTML = '<span class="k">Step</span> ' + (i + 1) + ' <span class="k">of</span> ' + n;
    var pb = $('#step-prev');
    var hadFocus = D.activeElement === pb;
    pb.disabled = i === 0;
    // Back pressed down to step 1: the button is now disabled, so keep focus on the page (Next)
    if (hadFocus && i === 0) { try { $('#step-next').focus({ preventScroll: true }); } catch (e) { $('#step-next').focus(); } }
    var nx = $('#step-next');
    nx.innerHTML = i === n - 1 ? 'Check it worked' : 'Next <span class="arr" aria-hidden="true">›</span>';
    if (V.badge) V.badge.textContent = 'Fig. ' + (i + 1) + ' / ' + n;

    var st = p.steps[i], view = stepView(st), where = whereOf(st);
    var nt = view && (view.note || (typeof view.state === 'string' ? view.state : ''));
    // text-only printer: the panel shows the step number, where it happens and the note
    if ($('#stage-text')) {
      $('#st-fig').textContent = 'Step ' + (i + 1) + ' of ' + n;
      $('#st-num').textContent = pad2(i + 1);
      $('#st-where').textContent = WHERE_TEXT[where] || WHERE_TEXT.printer;
      var sn = $('#st-note');
      sn.hidden = !nt; sn.textContent = nt || '';
    }
    var vd = $('#view-desc');
    if (vd) vd.textContent = describeView(view, where, i, n);
    var off = where === 'computer' || where === 'phone';
    var note = $('#model-note');
    if (note) { note.hidden = !nt; $('span', note).textContent = nt || ''; }
    if (V.offp) {
      V.offp.hidden = !off;
      if (off) {
        $('strong', V.offp).textContent = where === 'phone' ? 'On your phone' : 'On your computer';
        $('span', V.offp).textContent = 'This step happens away from the printer. The model keeps the last printer view.';
      }
    }
    var viewer = P.viewer;
    if (o.viewOnly) o.scroll = false;
    if (viewer && viewer.ok !== false) {
      if (off || !view) {
        // keep the framing of the last printer step
        var j = i - 1;
        while (j >= 0 && (whereOf(p.steps[j]) !== 'printer' || !stepView(p.steps[j]))) j--;
        var pv = j >= 0 ? stepView(p.steps[j]) : null;
        var keep = P.shown && prev >= 0 && Math.abs(prev - i) <= 1;
        viewer.show({ cam: pv ? pv.cam : undefined, hide: pv ? pv.hide : [] }, { steps: p.steps, index: i, keepCamera: keep, instant: !P.shown || o.instant });
      } else {
        viewer.show(view, { steps: p.steps, index: i, instant: !P.shown || o.instant });
      }
      P.shown = true;
    }
    if (!o.noHash) {
      var h = R('p-' + p.id + '-step-' + (i + 1));
      try { history.replaceState(null, '', h); } catch (e) { /* sandboxed: keep the old hash */ }
    }
    if (o.scroll) {
      var li = $('#step-' + (i + 1));
      if (li) {
        measurePanel();
        if (narrowScreen()) li.scrollIntoView({ block: 'start', behavior: reduced() || o.instant ? 'auto' : 'smooth' });
        else li.scrollIntoView({ block: 'nearest', behavior: reduced() || o.instant ? 'auto' : 'smooth' });
      }
    }
    if (o.focusViewer && narrowScreen()) {
      var vp = $('#viewer-panel');
      if (vp && vp.getBoundingClientRect().top < -10) vp.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
    }
  }
  D.addEventListener('keydown', function (e) {
    if (!P || !P.p || !$('#steps')) return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    var t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    if (e.key === 'ArrowRight' && P.i < P.p.steps.length - 1) { e.preventDefault(); goStep(P.i + 1, { scroll: true }); }
    else if (e.key === 'ArrowLeft' && P.i > 0) { e.preventDefault(); goStep(P.i - 1, { scroll: true }); }
  });

  /* ================================================================== code page */
  function renderCode(raw) {
    setNav('codes');
    var h = normCode(raw);
    var shown = fmtCode(h);
    var kinds = fmtOf().kinds || {};
    var msgs = cf('codes.messages', {}) || {};
    main.innerHTML = crumbs([['Error codes', R('codes')], [shown, '']]) +
      '<header class="code-hero"><div class="head-text"><p class="eyebrow">' + esc(kinds[String(h.length)] || 'Error code') + '</p><h1 class="code-plate">' + esc(shown || raw) + '</h1>' +
      '<div id="code-msg">' + loadingNote('Loading the message...') + '</div></div></header><div id="code-body"></div>';
    var pr = S, seq = routeSeq;
    loadCodes().then(function () {
      if (!$('#code-msg') || S !== pr || seq !== routeSeq) return;
      if (!fullCode(h)) {
        var L = fmtOf().lengths || [], egs = [fmtOf().example].concat(cf('home.search_examples', []).slice(0, 1)).filter(Boolean);
        $('#code-msg').innerHTML = '<div class="notice"><strong>Not a full code</strong><p>' + esc(pname()) + ' codes have ' + L.join(' or ') + ' characters' +
          (egs.length ? ' (' + egs.map(function (x) { return '<code>' + esc(x) + '</code>'; }).join(', ') + ')' : '') + '. Search for the part you have instead.</p></div>';
        $('#code-body').innerHTML = '<p><a class="btn btn-sm" href="' + R('') + '">Search for ' + esc(shown) + '</a></p>';
        S.lastQuery = shown;
        return;
      }
      var entry = S.codeMap && S.codeMap.get(h);
      var msg = codeMessage(h);
      var fam = famOfCode(h);
      var listed = (S.typicalBy[h] || []).map(function (id) { return S.procById[id]; }).filter(Boolean);
      var tbl = msgs.name || 'message table';
      var mhtml = msg
        ? '<figure class="msg"><figcaption class="lbl">' + esc(msgs.label || maker() + ' message') + '</figcaption><q>' + esc(msg) + '</q></figure>'
        : '<p class="muted">' + (!msgs.file ? 'This printer has no message table on file.' : (!S.hms ? 'The ' + esc(tbl) + ' is not available right now.'
          : (S.hms.has(h) ? 'The ' + esc(tbl) + ' lists this code without a message.' : 'The bundled ' + esc(tbl) + (msgs.as_of ? ' (' + esc(msgs.as_of) + ')' : '') + ' does not list this code yet.'))) + '</p>';
      $('#code-msg').innerHTML = mhtml;
      var cpl = placeOf(famPlaceId(fam));
      if (!entry && !msg && !listed.length) {
        $('#code-body').innerHTML = '<div class="notice"><strong>Not in this guide yet</strong><p>We don\'t have this code on file. Check that you copied all of it from the printer\'s screen or app, then search with part of it.</p></div>' +
          '<p class="btn-row"><a class="btn btn-sm" href="' + R('') + '">Back to search</a> <a class="btn btn-sm" href="' + R('codes') + '">Browse all codes</a></p>';
        return;
      }
      var body = '';
      if (fam && !fam.applies) {
        body += '<div class="notice np"><strong>Not ' + esc(pname()) + ' hardware</strong><p>This code belongs to hardware the ' + esc(pname()) + ' doesn\'t have: ' + esc(fam.model || fam.title) + '. If your ' + esc(pname()) + ' shows it, restart the printer and update the firmware. If it keeps coming back, contact ' + esc(maker()) + ' support.</p></div>';
      }
      var fixes = listed.slice();
      if (fam) fam.procedures.forEach(function (id) { var q = S.procById[id]; if (q && fixes.indexOf(q) < 0) fixes.push(q); });
      var off = (entry && entry.u) || '';
      var famUrls = fam ? fam.official_urls.filter(function (u) { return u !== off; }).slice(0, 2) : [];
      body += '<div class="code-grid"><section aria-labelledby="fix-h"><h2 class="sect" id="fix-h">Fixes</h2>';
      if (fixes.length) {
        body += '<ol class="fixlist">' + fixes.map(function (q, k) {
          var m = listed.indexOf(q) >= 0;
          return '<li><a class="card' + (m ? ' match' : '') + '" href="' + R('p-' + esc(q.id)) + '"><span class="nr">' + pad2(k + 1) + '</span><span class="bd">' +
            '<span class="card-eyebrow">' + (m ? 'Lists this code' : 'Same family') + '</span><span class="card-title">' + esc(q.title) + '</span>' +
            '<span class="card-meta">' + diffHTML(q.difficulty) + (minutesText(q.minutes) ? '<span>' + minutesText(q.minutes) + '</span>' : '') + '<span>' + plural(q.steps.length, 'step') + '</span></span></span></a></li>';
        }).join('') + '</ol>';
      } else body += loadingNote(fam && !fam.applies ? 'There is nothing to fix on a ' + pname() + ' for this code.' : 'No step-by-step fix for this code yet. Use the official page.');
      body += '</section><div class="detail-side">' + (cpl ? locator(cpl) : '') + '<aside class="side-box" aria-label="About this code">';
      if (fam) body += '<h2>Family</h2><a class="fam-link" href="' + R('f-' + esc(fam.id)) + '">' + esc(fam.title) + '</a><span class="muted">' + esc(subTitle(fam.subsystem)) + '</span>';
      body += '<h2>Official page</h2>';
      var lk = cf('codes.lookup', {}) || {}, lkx = lk[String(h.length)];
      if (off) {
        var li = codeLinkInfo(off);
        body += ext(off, esc(codeLinkLabel(off)), 'btn btn-primary ext') + (li.own || !li.codePage ? '' : '<p class="muted">' + esc(makerShort() || maker()) + ' lists this page for the ' + esc(pname()) + ' too.</p>');
      } else if (lkx && safeUrl(lkx.url)) {
        body += ext(lkx.url, esc(lk.label || 'Look it up on the maker\'s site'), 'btn btn-primary ext') + (lkx.hint ? '<p class="muted">' + esc(lkx.hint) + '</p>' : '');
      } else body += '<p class="muted">No official page on file for this code.</p>';
      if (famUrls.length) body += '<h2>Official pages for this problem</h2><div class="btn-row">' + famUrls.map(function (u) { return offLink(u, esc(urlLabel(u))); }).join('') + '</div>';
      body += '<h2>Copy</h2><p class="mono">' + esc(fmtCode(h)) + '</p></aside></div></div>';
      $('#code-body').innerHTML = body;
      if (cpl) mountScene(cpl.id);
    });
  }

  /* ================================================================== codes browser */
  var PAGE = 50;
  function renderCodes() {
    setNav('codes');
    var lbl = cf('codes.messages.label', 'Message');
    main.innerHTML = '<header class="fam-head"><p class="eyebrow">Reference</p><h1 class="display">All error codes</h1>' +
      '<p class="lede">Every ' + esc(pname()) + ' code this guide knows, with ' + esc(poss(makerShort()) || 'the maker\'s') + ' message and the family of fixes it belongs to. Filter by code, words from the message, or family.</p></header>' +
      '<div class="filters"><div class="field"><label for="codes-q">Filter</label><input id="codes-q" type="search" autocomplete="off" spellcheck="false" placeholder="Code or &quot;words&quot;"></div>' +
      '<div class="field"><label for="codes-fam">Family</label><select id="codes-fam"><option value="">All families</option></select></div></div>' +
      '<div id="codes-out">' + loadingNote('Loading the code list...') + '</div>';
    var pr = S;
    loadCodes().then(function () {
      var out = $('#codes-out');
      if (!out || S !== pr) return;
      var rows = [];
      if (S.codeIndex) rows = S.codeIndex.map(function (e) { return { c: e.c, f: e.f }; });
      else if (S.hms) rows = Array.from(S.hms.keys()).map(function (c) { var f = famOfCode(c); return { c: c, f: f ? f.id : '' }; });
      if (!rows.length) { out.innerHTML = '<div class="notice"><strong>Code list not available</strong><p>This printer has no error-code list on file yet, or it could not be loaded. Search on its home page still finds fixes.</p></div>'; return; }
      rows.sort(function (a, b) { return a.c < b.c ? -1 : (a.c > b.c ? 1 : 0); });
      rows.forEach(function (r) { r.m = codeMessage(r.c); r.ml = nrm(r.m); var f = S.famById[r.f]; r.ft = f ? f.title : ''; r.np = f ? !f.applies : false; });
      var sel = $('#codes-fam'), counts = {};
      rows.forEach(function (r) { counts[r.f] = (counts[r.f] || 0) + 1; });
      Object.keys(counts).filter(function (k) { return k; }).sort(function (a, b) {
        var fa = S.famById[a], fb = S.famById[b];
        return ((fa && fa.title) || a).localeCompare((fb && fb.title) || b);
      }).forEach(function (k) {
        var o = D.createElement('option');
        o.value = k;
        o.textContent = ((S.famById[k] && S.famById[k].title) || k) + ' (' + counts[k] + ')';
        sel.appendChild(o);
      });
      var qi = $('#codes-q'), F = S.codesFilter;
      qi.value = F.q || '';
      sel.value = counts[F.fam] ? F.fam : '';
      function filtered() {
        var q = qi.value.trim(), fam = sel.value;
        var isCode = looksLikeCode(q), h = normCode(q), ts = isCode ? [] : terms(q);
        return rows.filter(function (r) {
          if (fam && r.f !== fam) return false;
          if (!q) return true;
          if (isCode) return r.c.indexOf(h) >= 0;
          var hay = r.ml + ' ' + nrm(r.ft);
          return ts.every(function (t) { return hay.indexOf(t) >= 0; });
        });
      }
      function draw() {
        var list = filtered();
        var pages = Math.max(1, Math.ceil(list.length / PAGE));
        F.page = Math.max(0, Math.min(F.page, pages - 1));
        var a = F.page * PAGE, b = Math.min(list.length, a + PAGE);
        function pager(w) {
          return '<div class="pager"><span>' + (list.length ? 'Showing ' + (a + 1) + '–' + b + ' of ' + list.length.toLocaleString('en') : 'No codes match') + '</span>' +
            '<span class="btn-row"><button type="button" class="btn btn-sm" id="codes-prev-' + w + '" data-pg="-1"' + (F.page === 0 ? ' disabled' : '') + '>Previous</button>' +
            '<button type="button" class="btn btn-sm" id="codes-next-' + w + '" data-pg="1"' + (F.page >= pages - 1 ? ' disabled' : '') + '>Next</button></span></div>';
        }
        out.innerHTML = pager('top') + '<div class="table-wrap"><table class="codes-table"><caption class="vh" id="codes-cap" tabindex="-1">Error codes, page ' + (F.page + 1) + ' of ' + pages + '</caption><thead><tr><th scope="col">Code</th><th scope="col">' + esc(lbl) + '</th><th scope="col">Family</th></tr></thead><tbody>' +
          list.slice(a, b).map(function (r) {
            return '<tr' + (r.np ? ' class="np"' : '') + '><td class="c"><a href="' + R('c-' + r.c) + '">' + fmtCode(r.c) + '</a></td>' +
              '<td class="m">' + (r.m ? '“' + esc(r.m) + '”' : '<span class="muted">No message on file</span>') + '</td>' +
              '<td class="f">' + (r.f && S.famById[r.f] ? '<a href="' + R('f-' + esc(r.f)) + '">' + esc(r.ft) + '</a>' + (r.np ? ' <span class="muted">(not ' + esc(pname()) + ')</span>' : '') : '<span class="muted">Unfiled</span>') + '</td></tr>';
          }).join('') + '</tbody></table></div>' + (pages > 1 ? pager('bot') : '');
      }
      out.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-pg]');
        if (!b || b.disabled) return;
        var was = b.id;
        F.page += +b.getAttribute('data-pg');
        draw();
        var top = $('.filters');
        if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: 'start' });
        // the redraw replaced the buttons: keep keyboard focus on the same one (or its partner, or the table)
        var w = /-bot$/.test(was) ? 'bot' : 'top', same = D.getElementById(was);
        var other = D.getElementById((/prev/.test(was) ? 'codes-next-' : 'codes-prev-') + w);
        var f = (same && !same.disabled) ? same : ((other && !other.disabled) ? other : D.getElementById('codes-cap'));
        if (f) { try { f.focus({ preventScroll: true }); } catch (e2) { f.focus(); } }
      });
      var tm = 0;
      qi.addEventListener('input', function () { clearTimeout(tm); tm = setTimeout(function () { F.q = qi.value; F.page = 0; draw(); }, 120); });
      sel.addEventListener('change', function () { F.fam = sel.value; F.page = 0; draw(); });
      draw();
    });
  }

  /* ================================================================== Maintain, Upgrade, Materials: data */
  // docs/CONTRACT.md sections 8-11. The files load lazily (first visit to a section page, or the first search).
  var SECTION_PAGES = dict({ maintain: 'Maintain', upgrades: 'Upgrade', materials: 'Materials' });
  var SECTION_KINDS = dict({ maintain: 1, upgrades: 1, materials: 1, m: 1, u: 1, mat: 1 });
  var NAV_OF = dict({ fix: 'home', maintenance: 'maintain', upgrade: 'upgrades', m: 'maintain', u: 'upgrades', mat: 'materials', maintain: 'maintain', upgrades: 'upgrades', materials: 'materials' });
  var SLICERS = [['bambu-studio', 'Bambu Studio'], ['orcaslicer', 'OrcaSlicer']];
  var MAT = { idx: null, p: null, files: {}, shared: {} };
  function arr(x) { return Array.isArray(x) ? x : []; }
  function warn(what, e) { if (G.console) console.warn('guide: ' + what + ' did not load', e); }
  function titleCase(id) { return String(id || '').replace(/-/g, ' ').replace(/^./, function (c) { return c.toUpperCase(); }); }

  function loadMatIndex() {
    if (!MAT.p) {
      MAT.p = getJSON('materials/index.json').then(function (j) {
        MAT.idx = { brands: arr(j && j.brands), types: arr(j && j.types), materials: arr(j && j.materials).filter(function (e) { return e && e.id && e.file; }) };
      }).catch(function (e) {
        warn('materials/index.json', e);
        MAT.idx = { brands: [], types: [], materials: [], failed: true };
      });
    }
    return MAT.p;
  }
  function loadMatFile(e) {
    if (!MAT.files[e.id]) {
      MAT.files[e.id] = /^[a-z0-9-]+\.json$/.test(e.file)
        ? getJSON('materials/' + e.file).catch(function (err) { warn('materials/' + e.file, err); return null; })
        : Promise.resolve(null);
    }
    return MAT.files[e.id];
  }
  function loadSharedMaint(id) {
    if (!MAT.shared[id]) {
      MAT.shared[id] = /^[a-z0-9]+(-[a-z0-9]+)*$/.test(String(id))
        ? getJSON('shared/maintenance/' + id + '.json').catch(function (err) { warn('shared/maintenance/' + id + '.json', err); return null; })
        : Promise.resolve(null);
    }
    return MAT.shared[id];
  }
  function sectionCfg(pr, key) {
    var b = pr.cfg && pr.cfg.content && pr.cfg.content[key];
    return b && typeof b === 'object' && typeof b.file === 'string' ? b : null;
  }
  function brandName(id) {
    var b = MAT.idx && MAT.idx.brands.filter(function (x) { return x.id === id; })[0];
    return b ? (b.name || b.id) : titleCase(id);
  }
  function typeTitle(id) {
    var t = MAT.idx && MAT.idx.types.filter(function (x) { return x.id === id; })[0];
    return t ? (t.title || t.id) : String(id || '');
  }

  function loadSections(pr) {
    if (!pr || pr.secPromise) return pr ? pr.secPromise : Promise.resolve();
    var sec = pr.sec = {
      maint: { reg: false, failed: '', missing: [], areas: [], areaBy: dict(), tasks: [], taskBy: dict() },
      upg: { reg: false, failed: '', list: [], byId: dict() },
      mat: { reg: false, failed: '', missing: [], list: [], byId: dict() }
    };
    var jobs = [], mc = sectionCfg(pr, 'maintenance'), uc = sectionCfg(pr, 'upgrades'), tc = sectionCfg(pr, 'materials');
    if (mc) {
      sec.maint.reg = true;
      jobs.push(getJSON(joinPath(pr.base, mc.file)).then(function (j) { return buildMaint(pr, j || {}); })
        .catch(function (e) { sec.maint.failed = mc.file; warn(mc.file, e); }));
    }
    if (uc) {
      sec.upg.reg = true;
      jobs.push(getJSON(joinPath(pr.base, uc.file)).then(function (j) {
        arr(j && j.upgrades).forEach(function (u) {
          if (u && u.id && u.title && !sec.upg.byId[u.id]) { sec.upg.list.push(u); sec.upg.byId[u.id] = u; }
        });
      }).catch(function (e) { sec.upg.failed = uc.file; warn(uc.file, e); }));
    }
    if (tc) {
      sec.mat.reg = true;
      jobs.push(Promise.all([getJSON(joinPath(pr.base, tc.file)), loadMatIndex()]).then(function (r) { return buildMats(pr, r[0] || {}); })
        .catch(function (e) { sec.mat.failed = tc.file; warn(tc.file, e); }));
    } else jobs.push(loadMatIndex());
    pr.secPromise = Promise.all(jobs).then(function () { buildSecSearch(pr); pr.secLoaded = true; });
    return pr.secPromise;
  }

  function buildMaint(pr, j) {
    var M = pr.sec.maint;
    function addArea(a) {
      if (a && a.id && !M.areaBy[a.id]) { var x = { id: a.id, title: a.title || titleCase(a.id), blurb: a.blurb || '', place: typeof a.place === 'string' ? a.place : '' }; M.areas.push(x); M.areaBy[a.id] = x; }
    }
    function addTask(t, extra) {
      if (!t || !t.id || !t.title || M.taskBy[t.id]) return;
      var x = {};
      Object.keys(t).forEach(function (k) { x[k] = t[k]; });
      Object.keys(extra || {}).forEach(function (k) { x[k] = extra[k]; });
      M.tasks.push(x);
      M.taskBy[x.id] = x;
    }
    arr(j.areas).forEach(addArea);
    arr(j.tasks).forEach(function (t) { addTask(t); });
    return Promise.all(arr(j.include).map(function (inc) {
      return loadSharedMaint(inc && inc.shared).then(function (sh) { return { inc: inc, sh: sh }; });
    })).then(function (rs) {
      rs.forEach(function (r) {
        if (!r.sh) { M.missing.push(String(r.inc && r.inc.shared)); return; }
        var skip = arr(r.inc.skip), map = r.inc.procedures || {};
        arr(r.sh.areas).forEach(function (a) { if (a) addArea({ id: a.id, title: a.title, blurb: a.blurb }); });
        arr(r.sh.tasks).forEach(function (t) {
          if (t && skip.indexOf(t.id) < 0) addTask(t, { procedure: map[t.id] || '', place: (r.inc.places || {})[t.id] || r.inc.place || '', shared: { id: r.sh.id, title: r.sh.title || r.sh.id, maker: r.sh.maker || '' } });
        });
      });
      M.tasks.forEach(function (t) { if (!M.areaBy[t.area]) addArea({ id: t.area || 'other', title: titleCase(t.area || 'other') }); });
    });
  }

  // a shared material with this printer's override applied: blocks are replaced whole, slicer settings merge
  var MBLOCKS = ['nozzle_temp', 'bed_temp', 'plates', 'chamber', 'cooling', 'max_volumetric_speed', 'drying', 'nozzle', 'ams', 'notes'];
  var MSHARED = MBLOCKS.concat(['storage', 'density', 'colour_notes']);
  function effMaterial(m, ov) {
    var e = { id: m.id, m: m, ov: ov, b: {}, from: {}, fit: (ov && ov.fit) || null };
    MSHARED.forEach(function (k) { if (m[k] != null) { e.b[k] = m[k]; e.from[k] = 'shared'; } });
    if (ov) MBLOCKS.forEach(function (k) { if (ov[k] != null) { e.b[k] = ov[k]; e.from[k] = 'printer'; } });
    var ms = m.slicer || {}, os = (ov && ov.slicer) || {};
    var sl = e.slicer = { inherits: {}, inhFrom: {}, compat: {}, settings: {}, setFrom: {}, shared: m.slicer ? ms : null, printer: ov && ov.slicer ? os : null };
    SLICERS.forEach(function (x) {
      var k = x[0], oi = (os.inherits || {})[k], mi = (ms.inherits || {})[k];
      if (oi || mi) { sl.inherits[k] = oi || mi; sl.inhFrom[k] = oi ? 'printer' : 'shared'; }
      var cp = (os.compatible_printers || {})[k] || (ms.compatible_printers || {})[k];
      if (Array.isArray(cp)) sl.compat[k] = cp.map(String);
    });
    Object.keys(ms.settings || {}).forEach(function (k) { if (slicerOK(k, ms.settings[k])) { sl.settings[k] = ms.settings[k]; sl.setFrom[k] = 'shared'; } });
    Object.keys(os.settings || {}).forEach(function (k) { if (slicerOK(k, os.settings[k])) { sl.settings[k] = os.settings[k]; sl.setFrom[k] = 'printer'; } });
    e.ams = e.b.ams ? e.b.ams.status : 'unknown';
    e.encl = e.b.chamber ? e.b.chamber.enclosure : '';
    e.hard = e.b.nozzle ? (e.b.nozzle.hardened_required ? 'yes' : 'no') : '';
    return e;
  }
  function buildMats(pr, j) {
    var T = pr.sec.mat, idx = MAT.idx || { materials: [] };
    T.indexFailed = !!idx.failed;
    var ovBy = {}, hide = arr(j.hide);
    arr(j.overrides).forEach(function (o) { if (o && o.material) ovBy[o.material] = o; });
    var entries = j.show === 'all'
      ? idx.materials.filter(function (e) { return hide.indexOf(e.id) < 0; })
      : arr(j.show).map(function (id) { return idx.materials.filter(function (e) { return e.id === id; })[0] || { id: id, file: '', missing: true }; });
    return Promise.all(entries.map(function (e) { return e.missing ? Promise.resolve(null) : loadMatFile(e); })).then(function (files) {
      files.forEach(function (m, i) {
        if (!m || !m.id || !m.name) { T.missing.push(entries[i].id); return; }
        var x = effMaterial(m, ovBy[m.id] || null);
        T.list.push(x);
        T.byId[m.id] = x;
      });
      T.list.sort(function (a, b) {
        var ga = a.m.kind === 'generic' ? 0 : 1, gb = b.m.kind === 'generic' ? 0 : 1;
        return ga - gb || String(a.m.type).localeCompare(String(b.m.type)) || String(a.m.name).localeCompare(String(b.m.name));
      });
    });
  }

  // search rows for tasks, upgrades and materials (home search box)
  function buildSecSearch(pr) {
    var rows = [], sec = pr.sec, base = '#' + pr.id + '--';
    sec.maint.tasks.forEach(function (t) {
      var a = sec.maint.areaBy[t.area];
      rows.push({ kind: 'task', label: 'Task', href: base + 'm-' + t.id, t: t.title, s: (a ? a.title + ' · ' : '') + intervalText(t.interval),
        title: nrm(t.title), sym: nrm(arr(t.triggers).map(function (x) { return x.text; }).join(' • ')), fam: nrm((a ? a.title : '') + ' maintenance ' + (t.shared ? t.shared.title : '')), sum: nrm(t.summary) });
    });
    sec.upg.list.forEach(function (u) {
      rows.push({ kind: 'upgrade', label: 'Upgrade', href: base + 'u-' + u.id, t: u.title, s: catTitle(u.category) + (u.difficulty ? ' · ' + u.difficulty : ''),
        title: nrm(u.title), sym: nrm(arr(u.improves).join(' • ')), fam: nrm(catTitle(u.category) + ' ' + u.category + ' upgrade mod ' + arr(u.parts).map(function (p) { return p.name; }).join(' ')), sum: nrm(u.summary) });
    });
    sec.mat.list.forEach(function (e) {
      var m = e.m, bn = m.kind === 'generic' ? '' : brandName(m.brand);
      rows.push({ kind: 'material', label: 'Material', href: base + 'mat-' + m.id, t: (bn ? bn + ' ' : '') + m.name, s: typeTitle(m.type) + tempRange(e.b.nozzle_temp, ' · nozzle '),
        title: nrm((bn ? bn + ' ' : '') + m.name + ' ' + m.type + ' ' + String(m.type).replace(/-/g, ' ')), sym: nrm(typeTitle(m.type)), fam: nrm('filament material ' + bn), sum: nrm(m.summary) });
    });
    pr.secRows = rows;
  }
  function searchSections(ts) {
    function score(need) {
      var out = [];
      S.secRows.forEach(function (r) {
        var sc = 0, hit = 0;
        ts.forEach(function (t) {
          var w = wordHit(r.title, t) ? 5 : (wordHit(r.sym, t) ? 3 : (wordHit(r.fam, t) ? 2 : (wordHit(r.sum, t) ? 1.2 : 0)));
          if (w) { hit++; sc += w; }
        });
        if (hit >= need) out.push({ r: r, sc: sc + hit * 2 });
      });
      return out.sort(function (a, b) { return b.sc - a.sc; });
    }
    var rows = score(ts.length);
    if (!rows.length && ts.length > 1) rows = score(Math.ceil(ts.length / 2));
    return rows.slice(0, 8).map(function (x) { return x.r; });
  }
  function secRow(r) {
    return '<li><a href="' + esc(r.href) + '"><span class="res-kind">' + esc(r.label) + '</span><span class="res-title">' + esc(r.t) + '</span><span class="res-sub">' + esc(r.s) + '</span></a></li>';
  }

  /* ================================================================== Maintain, Upgrade, Materials: shared markup */
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(s) {
    var m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(String(s || ''));
    if (!m) return String(s || '');
    return (m[3] ? +m[3] + ' ' : '') + MONTHS[+m[2] - 1] + ' ' + m[1];
  }
  function num(n, dp) { var f = Math.pow(10, dp || 0); return String(Math.round(n * f) / f); }
  function intervalParts(iv) {
    if (!iv) return [];
    var out = [];
    if (iv.print_hours) out.push(num(iv.print_hours) + ' print h');
    if (iv.filament_kg) out.push(num(iv.filament_kg, 2) + ' kg');
    if (iv.days) out.push(plural(iv.days, 'day'));
    if (iv.months) out.push(plural(iv.months, 'month'));
    return out;
  }
  function intervalText(iv) { var p = intervalParts(iv); return p.length ? 'Every ' + p.join(' or ') : 'When needed'; }
  function intervalBadges(iv) {
    var p = intervalParts(iv);
    if (!p.length) return '<span class="ivb none">When needed</span>';
    return '<span class="ivbs" title="Whichever comes first">' + p.map(function (x) { return '<span class="ivb">' + esc(x) + '</span>'; }).join('<span class="ivor" aria-hidden="true">or</span>') +
      (p.length > 1 ? '<span class="vh">, whichever comes first</span>' : '') + '</span>';
  }
  function tempRange(r, pre) {
    if (!r || r.min == null) return '';
    return (pre || '') + num(r.min) + (r.max != null && r.max !== r.min ? '–' + num(r.max) : '') + ' °C';
  }
  // a source badge for the labelled sources of sections 8-11
  var SRC_TITLE = { official: 'From the maker\'s own page', community: 'From the community, not checked by the maker', inferred: 'Worked out by this guide' };
  function srcLabel(s) { return SLABEL_OF[s && s.label] ? s.label : 'inferred'; }
  var SLABEL_OF = { official: 'Official', community: 'Community', inferred: 'Inferred' };
  function badge(s) {
    var k = srcLabel(s), u = safeUrl(s.url);
    var t = SRC_TITLE[k] + (s.title ? ': ' + s.title : '') + (s.note ? '. ' + s.note : '');
    // the source title goes in visually hidden text too, so several badges in a row have distinct link names
    return u ? '<a class="src ' + k + '" href="' + esc(u) + '" target="_blank" rel="noopener" title="' + esc(t + '. Open the source') + '">' + SLABEL_OF[k] +
      '<span class="vh"> source: ' + esc(s.title || hostOf(u)) + '</span>' + NEWTAB + '</a>'
      : '<span class="src ' + k + '" title="' + esc(t) + '">' + SLABEL_OF[k] + '</span>';
  }
  function cites(ids, sources) {
    var by = {};
    arr(sources).forEach(function (s) { if (s && s.id) by[s.id] = s; });
    var seen = {}, out = arr(ids).map(function (id) {
      if (seen[id] || !by[id]) return '';
      seen[id] = 1;
      return badge(by[id]);
    }).join('');
    return out ? '<span class="cites">' + out + '</span>' : '';
  }
  function claimList(list, sources, cls) {
    list = arr(list).filter(function (c) { return c && c.text; });
    if (!list.length) return '';
    return '<ul class="claims' + (cls ? ' ' + cls : '') + '">' + list.map(function (c) { return '<li><span>' + esc(c.text) + '</span> ' + cites(c.src, sources) + '</li>'; }).join('') + '</ul>';
  }
  function sourcesBlock(groups, hid) {
    // groups: [[heading or '', sources]]
    var body = groups.filter(function (g) { return arr(g[1]).length; }).map(function (g) {
      return (g[0] ? '<h3 class="src-group">' + esc(g[0]) + '</h3>' : '') + '<ol class="sources">' + g[1].map(function (s) {
        var u = safeUrl(s.url), t = esc(s.title || (u ? urlLabel(u) : 'Our own working'));
        return '<li>' + badge(s) + ' ' + (u ? ext(u, t, '') : '<span>' + t + '</span>') +
          (s.note ? '<span class="src-note"> ' + esc(s.note) + '</span>' : '') +
          (s.checked ? ' <span class="muted mono">checked ' + esc(fmtDate(s.checked)) + '</span>' : '') + '</li>';
      }).join('') + '</ol>';
    }).join('');
    if (!body) return '';
    return '<section class="block" aria-labelledby="' + hid + '"><h2 class="sect" id="' + hid + '">Sources</h2>' + body +
      '<p class="muted src-key"><span class="src official">Official</span> the maker\'s own page says it. <span class="src community">Community</span> owners, forums or our test prints. <span class="src inferred">Inferred</span> worked out by us; the note says how.</p></section>';
  }
  function safetyList(list, what) {
    list = arr(list).filter(function (s) { return s && s.text; });
    if (!list.length) return '';
    return '<section class="safety" aria-labelledby="safety-h"><h2 id="safety-h">Safety for this ' + esc(what) + '</h2><ul>' + list.map(function (s) {
      var lv = /^(hot|power|sharp|care)$/.test(s.level) ? s.level : 'care';
      return '<li><span class="lvl ' + lv + '">' + { hot: 'Hot', power: 'Mains', sharp: 'Sharp', care: 'Care' }[lv] + '</span><span>' + esc(s.text) + '</span></li>';
    }).join('') + '</ul></section>';
  }
  var ORIGIN = { official: 'Official part', 'third-party': 'Third-party', printed: 'Printed', generic: 'Generic' };
  function originTag(o) { return '<span class="otag ' + esc(o || 'generic') + '">' + esc(ORIGIN[o] || titleCase(o)) + '</span>'; }
  function emptyState(what, text) {
    return '<div class="empty-state"><strong>Nothing here yet</strong><p>' + text + '</p><p><a class="btn btn-sm ext" href="CONTRIBUTING.md" target="_blank" rel="noopener">Help add ' + esc(what) + NEWTAB + '</a></p></div>';
  }
  function failedNote(file) {
    return '<div class="notice hotn"><strong>Part of this page did not load</strong><p>The guide could not read <code>' + esc(file) + '</code>. Reload the page to try again.</p></div>';
  }
  function walkButton(pid, label) {
    var q = pid && S.procById[pid];
    if (!q) return '';
    return '<a class="btn btn-primary" href="' + R('p-' + esc(q.id)) + '">' + esc(label) + ' <span class="arr" aria-hidden="true">›</span></a>' +
      '<span class="muted walk-meta">' + plural(q.steps.length, 'step') + (minutesText(q.minutes) ? ' · ' + minutesText(q.minutes) : '') + (hasModel() ? ' · 3D view' : '') + '</span>';
  }
  // which task or upgrade a walkthrough belongs to (for its breadcrumb)
  function walkOwner(p) {
    if (!S.sec || procKind(p) === 'fix') return null;
    var list = procKind(p) === 'maintenance' ? S.sec.maint.tasks : S.sec.upg.list;
    return list.filter(function (x) { return x.procedure === p.id; })[0] || null;
  }
  function sectionHead(eyebrow, title, lede) {
    return '<header class="fam-head sec-head"><div class="head-text"><p class="eyebrow">' + esc(eyebrow) + '</p><h1 class="display">' + esc(title) + '</h1>' +
      (lede ? '<p class="lede">' + esc(lede) + '</p>' : '') + '</div></header>';
  }
  // a section page's top: its header and first controls (left), and the explorer (right) when there is one
  function sectionTop(head, left, fig) {
    return pickerBar() + (fig ? '<div class="sec-top has-scene"><div class="sec-col">' + head + left + '</div>' + fig + '</div>' : head + left);
  }
  // where a maintenance area, task, upgrade or material sits on the model (printer.json model.places)
  function areaPlaceId(a) { return a ? firstPlace([a.place, a.id]) : ''; }
  function taskPlaceId(t) { var a = S.sec.maint.areaBy[t.area]; return firstPlace([t.place, a && a.place, t.area]); }
  function upgPlaceId(u) { return firstPlace([u.place, u.category]); }
  function matPlaceId(b) {
    var map = cf('content.materials.places', {}) || {}, st = b && b.ams && b.ams.status;
    return st && typeof map[st] === 'string' ? firstPlace([map[st]]) : '';
  }
  var CATEGORY = { nozzle: 'Nozzle', hotend: 'Hotend', plate: 'Build plate', 'enclosure-cooling': 'Enclosure and cooling', 'ams-spool': 'AMS and spools',
    motion: 'Motion', electronics: 'Electronics', 'camera-lighting': 'Camera and lighting', 'quality-of-life': 'Quality of life', other: 'Other' };
  function catTitle(k) { return CATEGORY[k] || titleCase(k); }
  function selectHTML(id, label, opts, val) {
    return '<div class="field"><label for="' + id + '">' + esc(label) + '</label><select id="' + id + '">' + opts.map(function (o) {
      return '<option value="' + esc(o[0]) + '"' + (o[0] === val ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
    }).join('') + '</select></div>';
  }

  function renderSection(kind, arg, seq) {
    setNav(NAV_OF[kind]);
    var pr = S;
    var draw = function () {
      if (seq !== routeSeq || S !== pr) return;
      if (kind === 'maintain') renderMaintain();
      else if (kind === 'm') renderTask(arg);
      else if (kind === 'upgrades') renderUpgrades();
      else if (kind === 'u') renderUpgrade(arg);
      else if (kind === 'materials') renderMaterials();
      else if (kind === 'mat') renderMaterial(arg);
    };
    if (pr.secLoaded) { draw(); return; }
    main.innerHTML = '<header class="fam-head"><p class="eyebrow">' + esc(SECTION_PAGES[kind] || { m: 'Maintenance', u: 'Upgrade', mat: 'Material' }[kind]) + '</p><h1 class="display">' +
      esc(arg ? titleCase(arg) : SECTION_PAGES[kind]) + '</h1>' + loadingNote('Loading...') + '</header>';
    loadSections(pr).then(draw);
  }

  /* ================================================================== Maintain: the planner */
  // localStorage fixit-maint-<printer>: {taskId: {date, hours, kg}, _now: {hours, kg}}. Nothing leaves the browser.
  function planKey() { return 'fixit-maint-' + S.id; }
  function planGet() {
    var o = null;
    try { o = JSON.parse(lsGet(planKey()) || 'null'); } catch (e) { o = null; }
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  }
  function planPut(o) {
    var empty = !Object.keys(o).some(function (k) { return k !== '_now' || (o._now && (o._now.hours != null || o._now.kg != null)); });
    if (empty) lsDel(planKey()); else lsSet(planKey(), JSON.stringify(o));
  }
  function todayStr() { var d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function parseDay(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }
  function addMonths(d, n) {
    var r = new Date(d.getFullYear(), d.getMonth() + n, 1), last = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate();
    r.setDate(Math.min(d.getDate(), last));
    return r;
  }
  function dayStr(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function numOrNull(v) { var n = parseFloat(v); return isFinite(n) && n >= 0 ? n : null; }
  // whichever limit comes first decides. Usage: overdue once the limit is reached, due soon in its last 10%.
  // Time: overdue after the due day, due soon in the last 10% or the last 14 days, whichever window is shorter.
  function taskStatus(t, plan) {
    var iv = t.interval;
    if (!iv || !intervalParts(iv).length) return { st: 'when', label: 'When needed', text: 'No fixed interval: see when to do it.' };
    var rec = plan[t.id] || null, now = plan._now || {}, parts = [], DAY = 86400000;
    var today = parseDay(todayStr());
    function use(used, limit, unit, dp) {
      if (used == null || !limit) return;
      used = Math.max(0, used);
      parts.push({ frac: used / limit, left: limit - used, over: used >= limit, soon: used / limit >= 0.9, unit: unit, dp: dp });
    }
    // never marked done: count usage from new (0 h, 0 kg); a record without a reading can't count usage
    var fromNew = !rec;
    function base(k) { return !rec ? 0 : (rec[k] != null ? rec[k] : null); }
    if (iv.print_hours && now.hours != null && base('hours') != null) use(now.hours - base('hours'), iv.print_hours, 'print h', 0);
    if (iv.filament_kg && now.kg != null && base('kg') != null) use(now.kg - base('kg'), iv.filament_kg, 'kg', 2);
    var done = rec && parseDay(rec.date);
    if (done && (iv.days || iv.months)) {
      // calendar arithmetic, so a clock change inside the interval doesn't shift the due day
      var due = iv.days ? new Date(done.getFullYear(), done.getMonth(), done.getDate() + iv.days) : addMonths(done, iv.months);
      var span = Math.max(1, Math.round((due - done) / DAY)), used = Math.round((today - done) / DAY), left = Math.round((due - today) / DAY);
      parts.push({ frac: used / span, left: left, over: left < 0, soon: used / span >= 0.9 || left <= Math.min(14, Math.ceil(span * 0.1)), date: due, time: true });
    }
    if (!parts.length) {
      return { st: 'none', label: 'Not tracked', text: rec ? 'Enter print hours or filament used to track this. It counts from when you first enter them.' : (iv.days || iv.months) && !iv.print_hours && !iv.filament_kg ? 'Mark it done once to start the clock.' : 'Enter print hours, or mark it done.' };
    }
    var lead = parts.slice().sort(function (a, b) { return b.frac - a.frac; })[0];
    var st = parts.some(function (x) { return x.over; }) ? 'overdue' : (parts.some(function (x) { return x.soon; }) ? 'soon' : 'ok');
    var txt;
    if (lead.time) txt = lead.left < 0 ? 'Overdue since ' + fmtDate(dayStr(lead.date)) : (lead.left === 0 ? 'Due today' : 'Due by ' + fmtDate(dayStr(lead.date)) + ' (' + plural(lead.left, 'day') + ')');
    else txt = lead.left <= 0 ? 'Overdue by ' + num(-lead.left, lead.dp) + ' ' + lead.unit : 'Due in ' + num(lead.left, lead.dp) + ' ' + lead.unit;
    if (fromNew && !lead.time) txt += ' (counted from new)';
    else if (!lead.time && rec && rec.late && rec.late[lead.unit === 'kg' ? 'kg' : 'hours']) txt += ' (counted from when you first entered ' + (lead.unit === 'kg' ? 'filament used' : 'print hours') + ')';
    return { st: st, label: { overdue: 'Overdue', soon: 'Due soon', ok: 'OK' }[st], text: txt };
  }
  function statusHTML(s) { return '<span class="stat st-' + s.st + '">' + esc(s.label) + '</span><span class="stat-txt">' + esc(s.text) + '</span>'; }
  function lastDoneText(rec) {
    if (!rec) return 'Never marked done';
    var bits = [];
    var late = rec.late || {};
    if (rec.hours != null && !late.hours) bits.push(num(rec.hours) + ' h');
    if (rec.kg != null && !late.kg) bits.push(num(rec.kg, 2) + ' kg');
    return 'Last done ' + (rec.date ? fmtDate(rec.date) : 'on an unknown date') + (bits.length ? ' at ' + bits.join(', ') : '');
  }
  function markDone(t, plan, date, hours, kg) {
    var now = plan._now || {};
    plan[t.id] = { date: date || todayStr(), hours: hours != null ? hours : (now.hours != null ? now.hours : null), kg: kg != null ? kg : (now.kg != null ? now.kg : null) };
    planPut(plan);
  }

  function renderMaintain() {
    setNav('maintain');
    var M = S.sec.maint, name = pname();
    var head = sectionHead(cf('name', name) + ' · Maintain', 'Keep your ' + name + ' in good shape.',
      'Regular care, grouped by part of the printer. Enter your print hours to see what is due. An interval means whichever limit comes first.');
    var html = head;
    if (M.failed) html += failedNote(M.failed);
    if (M.missing.length) html += '<div class="notice np"><strong>Some shared tasks are missing</strong><p>Could not read ' + M.missing.map(function (x) { return '<code>shared/maintenance/' + esc(x) + '.json</code>'; }).join(', ') + '.</p></div>';
    if (!M.tasks.length) {
      main.innerHTML = pickerBar() + html + emptyState('maintenance tasks', 'No maintenance tasks for the ' + esc(name) + ' yet. Each task needs an interval or a trigger, and a source for every claim.');
      return;
    }
    var byArea = {};
    M.tasks.forEach(function (t) { (byArea[t.area] = byArea[t.area] || []).push(t); });
    var apills = M.areas.filter(function (a) { return byArea[a.id] && areaPlaceId(a); }).map(function (a) {
      return { key: a.id, place: areaPlaceId(a), text: a.title };
    });
    function maintCap(aid) {
      var a = M.areaBy[aid];
      if (!a) return capHTML('Explore', 'Pick a part to see where it is and jump to its tasks.');
      return capHTML(a.title, esc(a.blurb || a.title),
        '<button type="button" class="cap-go" data-jump="area-' + esc(a.id) + '">' + plural(byArea[a.id].length, 'task') + ' <span class="arr" aria-hidden="true">›</span></button>');
    }
    var fig = apills.length ? sceneFig({ cls: 'scene-sec', label: '3D model of the ' + name, pills: apills, pillsLabel: 'Show a part of the ' + name, cap: maintCap('') }) : '';
    var plan = planGet(), now = plan._now || {};
    var top = html.slice(head.length);   // notices about missing files
    html = '<section class="planner" aria-labelledby="plan-h"><div class="planner-head"><h2 id="plan-h">What\'s due</h2>' +
      '<p class="muted">Saved only in this browser. Nothing leaves your device.</p></div>' +
      '<div class="planner-fields"><div class="field"><label for="plan-hours">Print hours so far</label><input id="plan-hours" type="number" inputmode="decimal" min="0" step="1" placeholder="e.g. 350" value="' + (now.hours != null ? esc(now.hours) : '') + '"></div>' +
      '<div class="field"><label for="plan-kg">Filament used so far (kg)</label><input id="plan-kg" type="number" inputmode="decimal" min="0" step="0.1" placeholder="e.g. 12.5" value="' + (now.kg != null ? esc(now.kg) : '') + '"></div></div>' +
      '<p class="hint">The printer\'s screen or its app may show the total print time. Leave a box empty if you don\'t know; dates still work once you mark a task done. A task you have never marked done counts from new.</p>' +
      '<div class="plan-sum" id="plan-sum" role="status" aria-live="polite"></div>' +
      '<div class="planner-foot"><label class="tgl"><input type="checkbox" id="plan-only"' + (S.planOnlyDue ? ' checked' : '') + '> Show only overdue and due soon</label>' +
      '<button type="button" class="btn btn-sm" id="plan-reset">Clear planner data</button></div></section>';
    // the planner sits beside the explorer, so the first screen shows both
    html = sectionTop(head, top + html, fig) + '<div id="task-areas">';
    M.areas.filter(function (a) { return byArea[a.id]; }).forEach(function (a) {
      html += '<section class="block area" aria-labelledby="area-' + esc(a.id) + '" data-area="' + esc(a.id) + '"><h2 class="sect" id="area-' + esc(a.id) + '">' + esc(a.title) +
        '<span class="vh">. </span><span class="sect-aside">' + plural(byArea[a.id].length, 'task') + '</span></h2>' + (a.blurb ? '<p class="muted area-blurb">' + esc(a.blurb) + '</p>' : '') +
        '<ul class="tlist">' + byArea[a.id].map(function (t) {
          var walk = t.procedure && S.procById[t.procedure];
          return '<li class="trow" data-task="' + esc(t.id) + '"><div class="trow-main"><a class="trow-title" href="' + R('m-' + esc(t.id)) + '">' + esc(t.title) + '</a>' +
            '<p class="trow-sum">' + esc(t.summary || '') + '</p><div class="trow-meta">' + intervalBadges(t.interval) + diffHTML(t.difficulty) +
            (minutesText(t.minutes) ? '<span>' + minutesText(t.minutes) + '</span>' : '') + (walk ? '<span class="otag walk">Walkthrough</span>' : '') +
            (t.shared ? '<span class="otag">' + esc(t.shared.title) + '</span>' : '') + '</div></div>' +
            '<div class="trow-side"><div class="trow-status"></div><p class="trow-last muted"></p>' +
            (t.interval ? '<div class="btn-row"><button type="button" class="btn btn-sm" data-done="' + esc(t.id) + '">Done today<span class="vh">: ' + esc(t.title) + '</span></button>' +
              '<button type="button" class="btn btn-sm btn-quiet" data-undo="' + esc(t.id) + '">Clear<span class="vh"> the record for ' + esc(t.title) + '</span></button></div>' : '') +
            '</div></li>';
        }).join('') + '</ul></section>';
    });
    main.innerHTML = html + '</div>';
    if (apills.length) {
      mountScene('', { onPick: function (key) { var c = $('#scene-cap'); if (c) c.innerHTML = maintCap(key); } });
      // a jump to an area the "due only" filter hides turns the filter off first
      $('#scene-cap').addEventListener('click', function (e) {
        var b = e.target.closest('[data-jump]'), h = b && D.getElementById(b.getAttribute('data-jump'));
        if (!b) return;
        var sec = h && h.closest('section');
        if (sec && sec.hidden && S.planOnlyDue) {
          S.planOnlyDue = false;
          $('#plan-only').checked = false;
          paint();
        }
        jumpTo(b.getAttribute('data-jump'));
      });
    }
    var pr = S;
    function paint() {
      if (S !== pr) return;
      var p = planGet(), n = { overdue: [], soon: [], ok: [], none: [], when: [] };
      $$('.trow').forEach(function (li) {
        var t = M.taskBy[li.getAttribute('data-task')], s = taskStatus(t, p);
        n[s.st].push(t);
        li.setAttribute('data-st', s.st);
        $('.trow-status', li).innerHTML = statusHTML(s);
        var last = $('.trow-last', li);
        last.textContent = t.interval ? lastDoneText(p[t.id]) : '';
        last.hidden = !t.interval;
        var u = $('[data-undo]', li);
        if (u) u.hidden = !p[t.id];
        li.hidden = S.planOnlyDue && s.st !== 'overdue' && s.st !== 'soon';
      });
      $$('.area').forEach(function (sec) { sec.hidden = !$$('.trow', sec).some(function (li) { return !li.hidden; }); });
      var bits = [];
      if (n.overdue.length) bits.push('<span class="stat st-overdue">' + n.overdue.length + ' overdue</span> ' + n.overdue.map(function (t) { return '<a href="' + R('m-' + esc(t.id)) + '">' + esc(t.title) + '</a>'; }).join(', '));
      if (n.soon.length) bits.push('<span class="stat st-soon">' + n.soon.length + ' due soon</span> ' + n.soon.map(function (t) { return '<a href="' + R('m-' + esc(t.id)) + '">' + esc(t.title) + '</a>'; }).join(', '));
      if (n.ok.length) bits.push('<span class="stat st-ok">' + n.ok.length + ' OK</span>');
      if (n.none.length) bits.push('<span class="stat st-none">' + n.none.length + ' not tracked</span>');
      if (n.when.length) bits.push('<span class="stat st-when">' + n.when.length + ' when needed</span>');
      var sum = $('#plan-sum');
      sum.innerHTML = bits.map(function (b) { return '<p>' + b + '</p>'; }).join('');
      if (S.planOnlyDue && !n.overdue.length && !n.soon.length) sum.innerHTML += '<p class="muted">Nothing is overdue or due soon.</p>';
    }
    function saveNow() {
      var p = planGet();
      var now = p._now = { hours: numOrNull($('#plan-hours').value), kg: numOrNull($('#plan-kg').value) };
      // a usage task marked done before any reading was entered: start counting from this first reading
      Object.keys(p).forEach(function (id) {
        var rec = p[id], t = M.taskBy[id], iv = t && t.interval;
        if (id === '_now' || !iv || !rec || typeof rec !== 'object') return;
        [['hours', 'print_hours'], ['kg', 'filament_kg']].forEach(function (k) {
          if (iv[k[1]] && rec[k[0]] == null && now[k[0]] != null) { rec[k[0]] = now[k[0]]; rec.late = rec.late || {}; rec.late[k[0]] = true; }
        });
      });
      planPut(p);
      paint();
    }
    var tm = 0;
    ['#plan-hours', '#plan-kg'].forEach(function (sel) {
      $(sel).addEventListener('input', function () { clearTimeout(tm); tm = setTimeout(saveNow, 250); });
      $(sel).addEventListener('change', function () { clearTimeout(tm); saveNow(); });
    });
    $('#plan-only').addEventListener('change', function () { S.planOnlyDue = this.checked; paint(); });
    var arm = 0, rb = $('#plan-reset');
    rb.addEventListener('click', function () {
      // no confirm() on the Artifact host: a second click within 4 seconds clears
      if (!arm) {
        rb.textContent = 'Click again to clear everything';
        arm = setTimeout(function () { arm = 0; rb.textContent = 'Clear planner data'; }, 4000);
        return;
      }
      clearTimeout(arm); arm = 0;
      lsDel(planKey());
      $('#plan-hours').value = ''; $('#plan-kg').value = '';
      rb.textContent = 'Planner cleared';
      setTimeout(function () { if (rb.isConnected) rb.textContent = 'Clear planner data'; }, 2500);
      paint();
    });
    $('#task-areas').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-done], button[data-undo]');
      if (!b) return;
      var p = planGet(), id = b.getAttribute('data-done') || b.getAttribute('data-undo'), t = M.taskBy[id];
      if (!t) return;
      if (b.hasAttribute('data-done')) markDone(t, p); else { delete p[id]; planPut(p); }
      paint();
      if (b.hidden) { var d = $('[data-done="' + id + '"]'); if (d) d.focus(); }
    });
    paint();
  }

  function renderTask(id) {
    var M = S.sec.maint, t = M.taskBy[id];
    if (!t) return renderNotFound('There is no maintenance task called ' + id + '.');
    setNav('maintain');
    var a = M.areaBy[t.area], src = t.sources;
    var walk = t.procedure && S.procById[t.procedure];
    var tpl = placeOf(taskPlaceId(t));
    var html = crumbs([['Maintain', R('maintain')], [a ? a.title : titleCase(t.area), ''], [t.title, '']]) +
      '<header class="proc-head"><div class="proc-title"><p class="eyebrow">Maintenance</p>' +
      '<h1 class="display">' + esc(t.title) + '</h1><p class="lede">' + esc(t.summary || '') + ' ' + cites(t.src, src) + '</p></div>' +
      '<dl class="spec"><dt>Interval</dt><dd>' + intervalBadges(t.interval) + (t.interval ? ' ' + cites(t.interval.src, src) + (intervalParts(t.interval).length > 1 ? '<span class="muted small"> Whichever comes first.</span>' : '') + (t.interval.note ? '<span class="muted small"> ' + esc(t.interval.note) + '</span>' : '') : '') + '</dd>' +
      '<dt>Difficulty</dt><dd>' + (diffHTML(t.difficulty) || 'Not rated') + '</dd>' +
      '<dt>Time</dt><dd>' + (minutesText(t.minutes) || 'Not timed') + '</dd>' +
      '<dt>Tools</dt><dd>' + (arr(t.tools).length ? t.tools.map(esc).join(' · ') : 'None') + '</dd>' +
      (t.shared ? '<dt>Applies to</dt><dd>' + esc(t.shared.title) + (t.shared.maker ? ' <span class="muted">(' + esc(t.shared.maker) + ')</span>' : '') + '</dd>' : '') +
      '</dl></header>';
    html += '<div class="detail-grid"><div class="detail-main">';
    // the way to do it: a walkthrough in the step player, or a short how-to
    html += '<section class="howto" aria-labelledby="how-h"><h2 class="sect" id="how-h">How to do it</h2>';
    if (walk) html += '<p>' + esc(walk.summary || 'Step-by-step, with the ' + (hasModel() ? '3D view' : 'step player') + '.') + '</p><div class="btn-row walk-row">' + walkButton(walk.id, 'Start walkthrough') + '</div>';
    if (t.how && t.how.text) html += '<p class="how-text">' + esc(t.how.text) + ' ' + cites(t.how.src, src) + '</p>';
    if (!walk && !(t.how && t.how.text)) html += '<p class="muted">No walkthrough yet. Follow the linked sources.</p>';
    html += '</section>';
    html += safetyList(t.safety, 'task');
    if (arr(t.triggers).length) {
      html += '<section class="block" aria-labelledby="trig-h"><h2 class="sect" id="trig-h">Also do it when...</h2><ul class="claims">' + t.triggers.map(function (x) {
        return '<li><span class="otag">' + esc(titleCase(x.event)) + '</span> <span>' + esc(x.text) + '</span> ' + cites(x.src, src) + '</li>';
      }).join('') + '</ul></section>';
    }
    if (arr(t.consumables).length) {
      html += '<section class="block" aria-labelledby="cons-h"><h2 class="sect" id="cons-h">Parts and consumables</h2><ul class="parts">' + t.consumables.map(function (c) {
        var u = safeUrl(c.url);
        return '<li><span class="pname">' + (u ? ext(u, esc(c.name), '') : esc(c.name)) + '</span> ' + originTag(c.origin) + (c.note ? '<span class="muted small">' + esc(c.note) + '</span>' : '') + '</li>';
      }).join('') + '</ul></section>';
    }
    if (arr(t.notes).length) html += '<section class="block" aria-labelledby="notes-h"><h2 class="sect" id="notes-h">Notes</h2>' + claimList(t.notes, src) + '</section>';
    html += '</div><div class="detail-side">' + (tpl ? locator(tpl) : '') + '<aside class="side-box plan-box" aria-labelledby="log-h">';
    if (t.interval) {
      var now = (planGet()._now) || {};
      html += '<h2 id="log-h">Your record</h2><div id="task-status" role="status" aria-live="polite"></div><p class="muted" id="task-last"></p>' +
        '<form id="task-log" class="log-form"><div class="field"><label for="log-date">Date done</label><input id="log-date" type="date" value="' + todayStr() + '" max="' + todayStr() + '"></div>' +
        '<div class="field"><label for="log-hours">Print hours then</label><input id="log-hours" type="number" inputmode="decimal" min="0" step="1" value="' + (now.hours != null ? esc(now.hours) : '') + '"></div>' +
        '<div class="field"><label for="log-kg">Filament used then (kg)</label><input id="log-kg" type="number" inputmode="decimal" min="0" step="0.1" value="' + (now.kg != null ? esc(now.kg) : '') + '"></div>' +
        '<div class="btn-row"><button type="submit" class="btn btn-sm btn-ink">Mark done</button><button type="button" class="btn btn-sm btn-quiet" id="log-clear">Clear record</button></div></form>' +
        '<p class="muted small">Saved only in this browser. Set your current print hours on the <a href="' + R('maintain') + '">Maintain page</a>.</p>';
    } else {
      html += '<h2 id="log-h">When to do it</h2><p>This task has no fixed interval. Do it when one of the situations on the left happens.</p>';
    }
    html += '</aside></div>' + sourcesBlock([['', src]], 'tsrc-h');
    main.innerHTML = html;
    if (tpl) mountScene(tpl.id);
    if (!t.interval) return;
    function paint() {
      var p = planGet();
      $('#task-status').innerHTML = statusHTML(taskStatus(t, p));
      $('#task-last').textContent = lastDoneText(p[t.id]);
      $('#log-clear').hidden = !p[t.id];
    }
    $('#task-log').addEventListener('submit', function (e) {
      e.preventDefault();
      var d = $('#log-date').value;
      if (!parseDay(d)) d = todayStr();
      var p = planGet();
      markDone(t, p, d, numOrNull($('#log-hours').value), numOrNull($('#log-kg').value));
      paint();
    });
    $('#log-clear').addEventListener('click', function () { var p = planGet(); delete p[t.id]; planPut(p); paint(); $('#log-date').focus(); });
    paint();
  }

  /* ================================================================== Upgrade */
  var WARRANTY = {
    'no-effect': ['No effect on the warranty', 'ok'], 'may-void': ['May affect the warranty', 'soon'],
    voids: ['Voids the warranty', 'overdue'], 'check-with-maker': ['Check with the maker', 'none']
  };
  function costText(c) {
    if (!c || c.min == null) return '';
    function f(n) {
      try { return new Intl.NumberFormat('en', { style: 'currency', currency: c.currency, maximumFractionDigits: n % 1 ? 2 : 0 }).format(n); } catch (e) { return c.currency + ' ' + n; }
    }
    return (c.max != null && c.max !== c.min ? f(c.min) + '–' + f(c.max) : f(c.min));
  }
  function renderUpgrades() {
    setNav('upgrades');
    var U = S.sec.upg, name = pname();
    var head = sectionHead(cf('name', name) + ' · Upgrade', 'Upgrades for your ' + name + '.',
      'Mods and part swaps: what each one improves, what it costs, whether you can undo it, and what it means for your warranty.');
    var html = head;
    if (U.failed) html += failedNote(U.failed);
    if (!U.list.length) { main.innerHTML = pickerBar() + html + emptyState('an upgrade', 'No upgrades for the ' + esc(name) + ' yet. Say what it improves, cite every claim, and never guess about the warranty.'); return; }
    var F = S.upgFilter, cats = {};
    U.list.forEach(function (u) { cats[u.category] = (cats[u.category] || 0) + 1; });
    var ckeys = Object.keys(cats).sort(function (a, b) { return catTitle(a) < catTitle(b) ? -1 : 1; });
    // a category shows the place most of its upgrades name
    var cpills = ckeys.map(function (k) {
      var n = {}, best = '';
      U.list.forEach(function (u) {
        var id = u.category === k ? upgPlaceId(u) : '';
        if (id) { n[id] = (n[id] || 0) + 1; if (!best || n[id] > n[best]) best = id; }
      });
      return best ? { key: k, place: best, text: catTitle(k), on: F.cat === k } : null;
    }).filter(Boolean);
    function upgCap(k) {
      if (!k || !cats[k]) return capHTML('Explore', 'Pick a category to see where its upgrades go. The list below follows your pick.');
      var cp = cpills.filter(function (x) { return x.key === k; })[0], pl = cp && placeOf(cp.place);
      return capHTML(catTitle(k), plural(cats[k], 'upgrade') + ' in this category.' + (pl ? ' Highlighted: ' + esc(pl.title) + '.' : ''),
        '<span class="cap-note">' + (cp ? (coarse() ? 'Tap' : 'Pick') + ' it again to show all' : 'Choose All categories to show all') + '</span>');
    }
    var fig = cpills.length ? sceneFig({ cls: 'scene-sec scene-sm', label: '3D model of the ' + name, pills: cpills, pillsLabel: 'Show a category on the ' + name, cap: upgCap(F.cat) }) : '';
    var filters = '<div class="filters f3">' +
      selectHTML('upg-cat', 'Category', [['', 'All categories']].concat(ckeys.map(function (k) { return [k, catTitle(k) + ' (' + cats[k] + ')']; })), F.cat) +
      selectHTML('upg-diff', 'Difficulty', [['', 'Any'], ['easy', 'Easy'], ['moderate', 'Moderate'], ['advanced', 'Advanced']], F.diff) +
      selectHTML('upg-rev', 'Can you undo it?', [['', 'Either'], ['yes', 'Reversible'], ['no', 'Permanent']], F.rev) + '</div>';
    // the filters sit beside the explorer; the count and cards follow underneath
    html = sectionTop(head, html.slice(head.length) + filters, fig) +
      '<p class="muted" id="upg-count" role="status" aria-live="polite"></p><div class="cards" id="upg-cards"></div>';
    main.innerHTML = html;
    function draw() {
      var list = U.list.filter(function (u) {
        return (!F.cat || u.category === F.cat) && (!F.diff || u.difficulty === F.diff) &&
          (!F.rev || (F.rev === 'yes') === !!(u.reversible && u.reversible.value));
      });
      $('#upg-count').textContent = list.length === U.list.length ? plural(list.length, 'upgrade') : 'Showing ' + list.length + ' of ' + U.list.length;
      $('#upg-cards').innerHTML = list.length ? list.map(function (u) {
        var w = WARRANTY[(u.warranty || {}).status] || WARRANTY['check-with-maker'], rev = u.reversible && u.reversible.value;
        return '<a class="card ucard" href="' + R('u-' + esc(u.id)) + '"><span class="card-eyebrow">' + esc(catTitle(u.category)) + '</span><h3 class="card-title">' + esc(u.title) + '</h3>' +
          '<p>' + esc(u.summary || '') + '</p><span class="card-meta">' + diffHTML(u.difficulty) + (minutesText(u.minutes) ? '<span>' + minutesText(u.minutes) + '</span>' : '') +
          (costText(u.cost) ? '<span>' + esc(costText(u.cost)) + '</span>' : '') + '</span><span class="card-meta tags">' +
          '<span class="otag ' + (rev ? 'rev' : 'perm') + '">' + (rev ? 'Reversible' : 'Permanent') + '</span>' +
          '<span class="stat st-' + w[1] + '">' + esc(w[0]) + '</span>' + (u.procedure && S.procById[u.procedure] ? '<span class="otag walk">Walkthrough</span>' : '') + '</span></a>';
      }).join('') : '<p class="muted">No upgrades match these filters.</p>';
    }
    $('#upg-cat').addEventListener('change', function () {
      F.cat = this.value;
      draw();
      scenePick(F.cat);
      var c = $('#scene-cap');
      if (c) c.innerHTML = upgCap(F.cat);
    });
    $('#upg-diff').addEventListener('change', function () { F.diff = this.value; draw(); });
    $('#upg-rev').addEventListener('change', function () { F.rev = this.value; draw(); });
    draw();
    if (cpills.length) {
      var start = (cpills.filter(function (x) { return x.key === F.cat; })[0] || {}).place || '';
      mountScene(start, { onPick: function (key) {
        F.cat = key;
        $('#upg-cat').value = key;
        draw();
        var c = $('#scene-cap');
        if (c) c.innerHTML = upgCap(key);
      } });
    }
  }
  function renderUpgrade(id) {
    var u = S.sec.upg.byId[id];
    if (!u) return renderNotFound('There is no upgrade called ' + id + '.');
    setNav('upgrades');
    var src = u.sources, c = u.compatibility || {}, w = u.warranty || { status: 'check-with-maker' }, wl = WARRANTY[w.status] || WARRANTY['check-with-maker'];
    var rv = u.reversible || {};
    var upl = placeOf(upgPlaceId(u));
    var html = crumbs([['Upgrade', R('upgrades')], [catTitle(u.category), ''], [u.title, '']]) +
      '<header class="proc-head"><div class="proc-title"><p class="eyebrow">Upgrade · ' + esc(catTitle(u.category)) + '</p><h1 class="display">' + esc(u.title) + '</h1>' +
      '<p class="lede">' + esc(u.summary || '') + ' ' + cites(u.src, src) + '</p>' +
      (arr(u.improves).length ? '<ul class="improves">' + u.improves.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') + '</div>' +
      '<dl class="spec"><dt>Difficulty</dt><dd>' + (diffHTML(u.difficulty) || 'Not rated') + '</dd><dt>Time</dt><dd>' + (minutesText(u.minutes) || 'Not timed') + '</dd>' +
      '<dt>Cost</dt><dd>' + (u.cost ? esc(costText(u.cost)) + ' <span class="muted small">as of ' + esc(fmtDate(u.cost.as_of)) + (u.cost.note ? ', ' + esc(u.cost.note) : '') + '</span> ' + cites(u.cost.src, src) : '<span class="muted">Not listed</span>') + '</dd>' +
      '<dt>Undo</dt><dd>' + (rv.value ? 'Reversible' : 'Permanent') + (rv.how ? '<span class="muted small"> ' + esc(rv.how) + '</span>' : '') + ' ' + cites(rv.src, src) + '</dd>' +
      '<dt>Warranty</dt><dd><span class="stat st-' + wl[1] + '">' + esc(wl[0]) + '</span> ' + cites(w.src, src) + '</dd></dl></header>';
    html += '<div class="detail-grid"><div class="detail-main">';
    html += '<section class="block first" aria-labelledby="compat-h"><h2 class="sect" id="compat-h">Will it fit?</h2><p>' + esc(c.text || '') + ' ' + cites(c.src, src) + '</p>' +
      ((c.firmware || arr(c.requires).length || arr(c.conflicts).length) ? '<dl class="spec compact">' +
        (c.firmware ? '<dt>Firmware</dt><dd>' + esc(c.firmware) + '</dd>' : '') +
        (arr(c.requires).length ? '<dt>Needs</dt><dd><ul>' + c.requires.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></dd>' : '') +
        (arr(c.conflicts).length ? '<dt>Clashes with</dt><dd><ul>' + c.conflicts.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></dd>' : '') + '</dl>' : '') + '</section>';
    var walk = u.procedure && S.procById[u.procedure];
    html += '<section class="howto" aria-labelledby="how-h"><h2 class="sect" id="how-h">How to fit it</h2>' +
      (walk ? '<div class="btn-row walk-row">' + walkButton(walk.id, 'Start walkthrough') + '</div>' : '<p class="muted">No walkthrough yet. Follow the part maker\'s instructions in the sources.</p>') + '</section>';
    html += safetyList(u.safety, 'upgrade');
    if (arr(u.parts).length) {
      html += '<section class="block" aria-labelledby="parts-h"><h2 class="sect" id="parts-h">Parts</h2><ul class="parts">' + u.parts.map(function (p) {
        var lk = safeUrl(p.url);
        return '<li><span class="pname">' + (p.qty > 1 ? '<span class="mono">' + esc(p.qty) + ' ×</span> ' : '') + (lk ? ext(lk, esc(p.name), '') : esc(p.name)) + '</span> ' + originTag(p.origin) +
          (p.note ? '<span class="muted small">' + esc(p.note) + '</span>' : '') + '</li>';
      }).join('') + '</ul><p class="muted small">Links go to the maker or the model page. This guide earns nothing from them.</p></section>';
    }
    if (arr(u.risks).length) html += '<section class="block" aria-labelledby="risk-h"><h2 class="sect" id="risk-h">Risks and downsides</h2>' + claimList(u.risks, src, 'risks') + '</section>';
    if (arr(u.notes).length) html += '<section class="block" aria-labelledby="notes-h"><h2 class="sect" id="notes-h">Notes</h2>' + claimList(u.notes, src) + '</section>';
    html += '</div><div class="detail-side">' + (upl ? locator(upl, 'this upgrade') : '') + '<aside class="side-box" aria-labelledby="war-h"><h2 id="war-h">Warranty</h2><p><span class="stat st-' + wl[1] + '">' + esc(wl[0]) + '</span></p>' +
      '<p>' + (w.text ? esc(w.text) + ' ' + cites(w.src, src) : 'We have no source that says how this affects the warranty. Ask ' + esc(maker()) + ' support before you fit it if your printer is under warranty.') + '</p>' +
      '<p class="muted small">This is not legal advice. Your local consumer law and ' + esc(poss(maker())) + ' own terms decide.</p></aside></div>' +
      sourcesBlock([['', src]], 'usrc-h');
    main.innerHTML = html;
    if (upl) mountScene(upl.id);
  }

  /* ================================================================== Materials */
  var PLATES = { 'textured-pei': 'Textured PEI', 'smooth-pei': 'Smooth PEI (high temp)', 'cool-plate': 'Cool plate', 'cool-plate-supertack': 'Cool plate (SuperTack)', 'engineering-plate': 'Engineering plate', glass: 'Glass', other: 'Other plate' };
  var FIT = { recommended: ['Recommended', 'ok'], ok: ['Works', 'ok'], limited: ['Limited', 'soon'], 'not-recommended': ['Not recommended', 'overdue'] };
  var ENCL = { open: 'Open (door or lid open helps)', either: 'Open or enclosed', closed: 'Enclosure needed', heated: 'Heated chamber needed' };
  var ENCL_SHORT = { open: 'Open', either: 'Either', closed: 'Needed', heated: 'Heated' };
  var AMS = { yes: 'Works', limited: 'Limited', no: 'No', unknown: 'Unknown' };
  function matTitle(m) { return (m.kind === 'generic' ? '' : brandName(m.brand) + ' ') + m.name; }
  function renderMaterials() {
    setNav('materials');
    var T = S.sec.mat, name = pname();
    var html = pickerBar() + sectionHead(cf('name', name) + ' · Materials', 'Filament settings for your ' + name + '.',
      'Shared filament profiles with the ' + name + '\'s own adjustments already applied. Each value says where it comes from. Exported slicer profiles are unofficial starting points.');
    if (T.failed) html += failedNote(T.failed);
    if (T.indexFailed) html += failedNote('materials/index.json');
    if (!T.list.length) { main.innerHTML = html + emptyState('a material', 'No materials are listed for the ' + esc(name) + ' yet. Start with a generic type such as PLA, cite every temperature, and leave out anything you cannot source.'); return; }
    var F = S.matFilter, types = {}, brands = {};
    T.list.forEach(function (e) { types[e.m.type] = 1; brands[e.m.brand] = 1; });
    html += '<div class="filters f-mat"><div class="field fq"><label for="mat-q">Filter</label><input id="mat-q" type="search" autocomplete="off" spellcheck="false" placeholder="Name or type" value="' + esc(F.q) + '"></div>' +
      selectHTML('mat-type', 'Type', [['', 'All types']].concat(Object.keys(types).sort().map(function (k) { return [k, k]; })), F.type) +
      selectHTML('mat-brand', 'Brand', [['', 'All brands']].concat(Object.keys(brands).sort().map(function (k) { return [k, brandName(k)]; })), F.brand) +
      selectHTML('mat-ams', 'AMS', [['', 'Any'], ['yes', 'Works in AMS'], ['limited', 'Limited'], ['no', 'Not in AMS']], F.ams) +
      selectHTML('mat-encl', 'Enclosure', [['', 'Any'], ['no', 'Not needed'], ['yes', 'Needed']], F.encl) +
      selectHTML('mat-hard', 'Nozzle', [['', 'Any'], ['no', 'Standard nozzle OK'], ['yes', 'Hardened nozzle needed']], F.hard) + '</div>' +
      '<p class="muted" id="mat-count" role="status" aria-live="polite"></p><div id="mat-out"></div>';
    main.innerHTML = html;
    function draw() {
      var ts = terms(F.q);
      var list = T.list.filter(function (e) {
        var m = e.m;
        if (F.type && m.type !== F.type) return false;
        if (F.brand && m.brand !== F.brand) return false;
        if (F.ams && e.ams !== F.ams) return false;
        if (F.encl && (F.encl === 'yes') !== (e.encl === 'closed' || e.encl === 'heated')) return false;
        if (F.encl === 'no' && !e.encl) return false;
        if (F.hard && e.hard !== F.hard) return false;
        if (ts.length) { var hay = nrm(matTitle(m) + ' ' + m.type + ' ' + typeTitle(m.type)); if (!ts.every(function (t) { return hay.indexOf(t) >= 0; })) return false; }
        return true;
      });
      $('#mat-count').textContent = list.length === T.list.length ? plural(list.length, 'material') : 'Showing ' + list.length + ' of ' + T.list.length;
      $('#mat-out').innerHTML = list.length ? '<div class="table-wrap"><table class="codes-table mat-table"><caption class="vh">Materials for the ' + esc(name) + '</caption><thead><tr>' +
        '<th scope="col">Material</th><th scope="col">Type</th><th scope="col">Nozzle</th><th scope="col">Bed</th><th scope="col">AMS</th><th scope="col">Enclosure</th><th scope="col">Hardened nozzle</th><th scope="col">On the ' + esc(name) + '</th></tr></thead><tbody>' +
        list.map(function (e) {
          var m = e.m, fit = e.fit && FIT[e.fit.value];
          return '<tr><td class="mn"><a href="' + R('mat-' + esc(m.id)) + '">' + esc(matTitle(m)) + '</a>' + (m.kind === 'generic' ? ' <span class="otag">Generic</span>' : '') + '</td>' +
            '<td data-l="Type">' + esc(m.type) + '</td><td data-l="Nozzle" class="mono">' + esc(tempRange(e.b.nozzle_temp) || '–') + '</td><td data-l="Bed" class="mono">' + esc(tempRange(e.b.bed_temp) || '–') + '</td>' +
            '<td data-l="AMS">' + esc(AMS[e.ams] || 'Unknown') + '</td><td data-l="Enclosure">' + esc(ENCL_SHORT[e.encl] || '–') + '</td>' +
            '<td data-l="Hardened nozzle">' + (e.hard === 'yes' ? '<strong>Needed</strong>' : (e.hard === 'no' ? 'No' : '–')) + '</td>' +
            '<td data-l="On the ' + esc(name) + '">' + (fit ? '<span class="stat st-' + fit[1] + '">' + esc(fit[0]) + '</span>' : '<span class="muted">No notes</span>') + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<p class="muted">No materials match these filters.</p>';
    }
    var tm = 0;
    $('#mat-q').addEventListener('input', function () { var v = this.value; clearTimeout(tm); tm = setTimeout(function () { F.q = v; draw(); }, 120); });
    [['#mat-type', 'type'], ['#mat-brand', 'brand'], ['#mat-ams', 'ams'], ['#mat-encl', 'encl'], ['#mat-hard', 'hard']].forEach(function (x) {
      $(x[0]).addEventListener('change', function () { F[x[1]] = this.value; draw(); });
    });
    draw();
  }

  // the exported preset: a user filament preset that inherits the slicer's own system preset (CONTRACT section 11)
  // defence in depth: only allow-listed settings with sane values reach the page or the exported preset
  // (the same list as tools/validate.py SLICER_*; no G-code or free text ever)
  var SLICER_NUM = {
    nozzle_temperature: [150, 350], nozzle_temperature_initial_layer: [150, 350], nozzle_temperature_range_low: [150, 350], nozzle_temperature_range_high: [150, 350],
    chamber_temperatures: [0, 65], chamber_temperature: [0, 65], fan_min_speed: [0, 100], fan_max_speed: [0, 100], overhang_fan_speed: [0, 100],
    additional_cooling_fan_speed: [0, 100], close_fan_the_first_x_layers: [0, 20], fan_cooling_layer_time: [0, 300], slow_down_layer_time: [0, 60],
    slow_down_min_speed: [0, 100], filament_max_volumetric_speed: [0.5, 100], filament_flow_ratio: [0.8, 1.2], filament_density: [0.5, 3],
    filament_diameter: [1.6, 3], filament_cost: [0, 1000], temperature_vitrification: [0, 300]
  };
  var SLICER_TEXT = { filament_type: /^[A-Z][A-Z0-9+-]{0,15}$/, filament_vendor: /^[A-Za-z0-9][A-Za-z0-9 .&'+-]{0,39}$/ };
  var SLICER_BOOL = { filament_soluble: 1, filament_is_support: 1 };
  function slicerOK(k, v) {
    if (typeof k !== 'string' || /gcode/.test(k)) return false;
    var vs = Array.isArray(v) ? v : [v];
    if (!vs.length || vs.length > 4) return false;
    var own = Object.prototype.hasOwnProperty;
    if (own.call(SLICER_TEXT, k)) return vs.every(function (x) { return typeof x === 'string' && SLICER_TEXT[k].test(x); });
    if (own.call(SLICER_BOOL, k)) return vs.every(function (x) { return [true, false, 0, 1, '0', '1'].indexOf(x) >= 0; });
    var r = /^(cool|eng|hot|textured|textured_cool|supertack)_plate_temp(_initial_layer)?$/.test(k) ? [0, 130] : (own.call(SLICER_NUM, k) ? SLICER_NUM[k] : null);
    return !!r && vs.every(function (x) {
      var n = typeof x === 'number' ? x : (typeof x === 'string' && /^-?\d+(\.\d+)?$/.test(x) ? parseFloat(x) : NaN);
      return isFinite(n) && n >= r[0] && n <= r[1];
    });
  }
  // slicer preset and file names stay plain ASCII (the × becomes x)
  function presetName(e) { return matTitle(e.m) + ' (' + pname() + ') - ' + SITE.name.replace(/\u00d7/g, 'x'); }
  function presetJSON(e, sl) {
    var x = e.slicer, name = presetName(e);
    function list(v) {
      if (Array.isArray(v)) return v.map(function (y) { return typeof y === 'boolean' ? (y ? '1' : '0') : String(y); });
      return [typeof v === 'boolean' ? (v ? '1' : '0') : String(v)];
    }
    var o = { type: 'filament', name: name, inherits: x.inherits[sl], from: 'User', instantiation: 'true', filament_settings_id: [name], compatible_printers: x.compat[sl] || [] };
    Object.keys(x.settings).sort().forEach(function (k) { o[k] = list(x.settings[k]); });
    if (!o.filament_notes) o.filament_notes = ['Unofficial starting point from ' + SITE.name + ', a community guide. Not made or checked by the slicer or printer maker. Check every value before you print.'];
    return JSON.stringify(o, null, 4) + '\n';
  }
  function fileName(e) { return presetName(e).replace(/[^A-Za-z0-9 ._()-]+/g, '').replace(/\s+/g, ' ').trim() + '.json'; }
  function downloadsAllowed() { var m = $('meta[name="lxl:downloads"]'); return !!(m && m.getAttribute('content') === 'on'); }
  function copyText(text, pre) {
    function fallback() {
      var ta = D.createElement('textarea'), ok = false;
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.opacity = '0';
      D.body.appendChild(ta); ta.select();
      try { ok = D.execCommand('copy'); } catch (e) { ok = false; }
      D.body.removeChild(ta);
      if (!ok && pre) { try { var r = D.createRange(); r.selectNodeContents(pre); var s = G.getSelection(); s.removeAllRanges(); s.addRange(r); } catch (e) { /* nothing selectable */ } }
      return ok;
    }
    if (G.navigator && navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallback(); });
    }
    return Promise.resolve(fallback());
  }
  function valueRow(label, valueHTML, e, key, ids) {
    var from = e.from[key], srcs = from === 'printer' ? e.ov.sources : e.m.sources;
    return '<div class="tile' + (from === 'printer' ? ' is-ov' : '') + '"><span class="tile-l">' + esc(label) + '</span><span class="tile-v">' + valueHTML + '</span>' +
      '<span class="tile-f">' + (from === 'printer' ? '<span class="otag ov">' + esc(pname()) + ' value</span>' : '<span class="otag">Shared</span>') + cites(ids, srcs) + '</span></div>';
  }
  function rangeHTML(r) {
    return esc(tempRange(r)) + (r.recommended != null ? ' <span class="muted">(' + esc(num(r.recommended)) + ' °C to start)</span>' : '') + (r.note ? '<span class="muted small"> ' + esc(r.note) + '</span>' : '');
  }
  function renderMaterial(id) {
    var T = S.sec.mat, e = T.byId[id];
    if (!e) return renderNotFound('There is no material called ' + id + ' for the ' + pname() + '.');
    setNav('materials');
    var m = e.m, b = e.b, name = pname(), fit = e.fit && FIT[e.fit.value];
    var mpl = placeOf(matPlaceId(b));
    var html = crumbs([['Materials', R('materials')], [m.type, ''], [matTitle(m), '']]) +
      '<header class="proc-head' + (mpl ? ' has-scene' : '') + '">' + (mpl ? '<div class="proc-left">' : '') + '<div class="proc-title"><p class="eyebrow">Material · ' + esc(typeTitle(m.type)) + '</p>' +
      '<h1 class="display">' + esc(matTitle(m)) + '</h1><p class="lede">' + esc(m.summary || '') + ' ' + cites(m.src, m.sources) + '</p>' +
      (fit ? '<p><span class="stat st-' + fit[1] + '">' + esc(fit[0]) + ' on the ' + esc(name) + '</span> ' + (e.fit.note ? esc(e.fit.note) + ' ' : '') + cites(e.fit.src, e.ov.sources) + '</p>' : '') + '</div>' +
      '<dl class="spec"><dt>Type</dt><dd>' + esc(m.type) + '</dd>' + (m.diameter_mm ? '<dt>Diameter</dt><dd>' + esc(m.diameter_mm) + ' mm</dd>' : '') +
      (m.shore ? '<dt>Hardness</dt><dd>Shore ' + esc(m.shore) + '</dd>' : '') +
      (b.density ? '<dt>Density</dt><dd>' + esc(b.density.value) + ' g/cm³ ' + cites(b.density.src, m.sources) + '</dd>' : '') +
      '<dt>Kind</dt><dd>' + (m.kind === 'generic' ? 'Generic type: brands differ, so check the label on your spool' : 'Branded product') + '</dd></dl>' +
      (safeUrl(m.product_url) ? '<div class="official"><span class="lbl">Product page</span>' + ext(m.product_url, esc(matTitle(m)), 'offlink ext') + '</div>' : '') +
      (mpl ? '</div>' + sceneFig({ cls: 'scene-loc', label: '3D view of the ' + name + ' showing where ' + matTitle(m) + ' loads', cap: capHTML('Where it loads', esc(mpl.title)) }) : '') + '</header>';
    if (e.ov) html += '<div class="notice"><strong>Values for the ' + esc(name) + '</strong><p>Values marked <span class="otag ov">' + esc(name) + ' value</span> replace the shared profile for this printer. The rest are shared by every printer.</p></div>';
    var tiles = [];
    if (b.nozzle_temp) tiles.push(valueRow('Nozzle', rangeHTML(b.nozzle_temp), e, 'nozzle_temp', b.nozzle_temp.src));
    if (b.bed_temp) tiles.push(valueRow('Bed', rangeHTML(b.bed_temp), e, 'bed_temp', b.bed_temp.src));
    if (b.chamber) tiles.push(valueRow('Enclosure', esc(ENCL[b.chamber.enclosure] || b.chamber.enclosure) + (b.chamber.temp_min != null || b.chamber.temp_max != null ? ' <span class="muted">(chamber ' + (b.chamber.temp_min != null && b.chamber.temp_max != null ? num(b.chamber.temp_min) + '–' + num(b.chamber.temp_max) : (b.chamber.temp_max != null ? 'up to ' + num(b.chamber.temp_max) : 'at least ' + num(b.chamber.temp_min))) + ' °C)</span>' : '') + (b.chamber.note ? '<span class="muted small"> ' + esc(b.chamber.note) + '</span>' : ''), e, 'chamber', b.chamber.src));
    if (b.cooling) tiles.push(valueRow('Part cooling fan', (b.cooling.fan_min_pct != null ? num(b.cooling.fan_min_pct) + (b.cooling.fan_max_pct != null && b.cooling.fan_max_pct !== b.cooling.fan_min_pct ? '–' + num(b.cooling.fan_max_pct) : '') + ' %' : '') + (b.cooling.note ? '<span class="muted small"> ' + esc(b.cooling.note) + '</span>' : ''), e, 'cooling', b.cooling.src));
    if (b.max_volumetric_speed) tiles.push(valueRow('Max flow', esc(num(b.max_volumetric_speed.value, 1)) + ' mm³/s' + (b.max_volumetric_speed.nozzle_mm ? ' <span class="muted">(' + esc(b.max_volumetric_speed.nozzle_mm) + ' mm nozzle)</span>' : '') + (b.max_volumetric_speed.note ? '<span class="muted small"> ' + esc(b.max_volumetric_speed.note) + '</span>' : ''), e, 'max_volumetric_speed', b.max_volumetric_speed.src));
    if (b.nozzle) tiles.push(valueRow('Nozzle type', b.nozzle.hardened_required ? '<strong>Hardened nozzle needed</strong>' : 'Standard nozzle is fine' + (b.nozzle.min_diameter_mm ? ' <span class="muted">(' + esc(b.nozzle.min_diameter_mm) + ' mm or larger)</span>' : ''), e, 'nozzle', b.nozzle.src));
    if (b.ams) tiles.push(valueRow('AMS', esc(AMS[b.ams.status] || b.ams.status) + (arr(b.ams.units).length ? ' <span class="muted">(' + b.ams.units.map(esc).join(', ') + ')</span>' : '') + (b.ams.note ? '<span class="muted small"> ' + esc(b.ams.note) + '</span>' : ''), e, 'ams', b.ams.src));
    html += '<section class="block" aria-labelledby="set-h"><h2 class="sect" id="set-h">Print settings<span class="vh">. </span><span class="sect-aside">for the ' + esc(name) + '</span></h2>' +
      (tiles.length ? '<div class="tiles">' + tiles.join('') + '</div>' : '<p class="muted">No settings on file.</p>') + '</section>';
    if (arr(b.plates).length) {
      var psrc = e.from.plates === 'printer' ? e.ov.sources : m.sources;
      html += '<section class="block" aria-labelledby="plate-h"><h2 class="sect" id="plate-h">Build plates' + (e.from.plates === 'printer' ? '<span class="vh">. </span><span class="sect-aside"><span class="otag ov">' + esc(name) + ' value</span></span>' : '') + '</h2><div class="table-wrap"><table class="codes-table plates-table"><thead><tr><th scope="col">Plate</th><th scope="col">Fit</th><th scope="col">Glue</th><th scope="col">Bed</th><th scope="col">Source</th></tr></thead><tbody>' +
        b.plates.map(function (p) {
          var f = { recommended: ['Recommended', 'ok'], ok: ['Works', 'ok'], 'not-recommended': ['Not recommended', 'overdue'] }[p.fit] || ['–', 'none'];
          return '<tr><td>' + esc(PLATES[p.plate] || p.plate) + (p.note ? '<span class="muted small"> ' + esc(p.note) + '</span>' : '') + '</td><td data-l="Fit"><span class="stat st-' + f[1] + '">' + f[0] + '</span></td>' +
            '<td data-l="Glue">' + esc(p.glue ? { none: 'None', optional: 'Optional', recommended: 'Recommended', required: 'Required' }[p.glue] : '–') + '</td>' +
            '<td data-l="Bed" class="mono">' + esc(tempRange(p.bed_temp) || '–') + '</td><td data-l="Source">' + cites(arr(p.src).concat(p.bed_temp ? arr(p.bed_temp.src) : []), psrc) + '</td></tr>';
        }).join('') + '</tbody></table></div></section>';
    }
    if (b.drying || b.storage) {
      html += '<section class="block" aria-labelledby="dry-h"><h2 class="sect" id="dry-h">Drying and storage</h2><div class="tiles">' +
        (b.drying ? valueRow('Drying', esc(num(b.drying.temp)) + (b.drying.temp_max ? '–' + esc(num(b.drying.temp_max)) : '') + ' °C for ' + esc(num(b.drying.hours, 1)) + ' h' + (b.drying.note ? '<span class="muted small"> ' + esc(b.drying.note) + '</span>' : ''), e, 'drying', b.drying.src) : '') +
        (b.storage ? valueRow('Storage', esc(b.storage.text) + (b.storage.humidity_max_pct != null ? ' <span class="muted">(below ' + esc(num(b.storage.humidity_max_pct)) + ' % humidity)</span>' : ''), e, 'storage', b.storage.src) : '') + '</div></section>';
    }
    var notes = claimList(b.colour_notes, m.sources) + claimList(b.notes, e.from.notes === 'printer' ? e.ov.sources : m.sources);
    if (notes) html += '<section class="block" aria-labelledby="mnotes-h"><h2 class="sect" id="mnotes-h">Notes</h2>' + notes + '</section>';
    // slicer profile
    var avail = SLICERS.filter(function (x) { return e.slicer.inherits[x[0]]; });
    html += '<section class="block" aria-labelledby="slicer-h"><h2 class="sect" id="slicer-h">Slicer profile</h2>';
    if (!avail.length) {
      html += '<p class="muted">No slicer profile for this material yet. A profile needs the exact name of the slicer\'s own preset to build on. <a href="CONTRIBUTING.md" target="_blank" rel="noopener">Help add it' + NEWTAB + '</a></p>';
    } else {
      var sh = e.slicer.shared, ps = e.slicer.printer;
      html += '<div class="notice np"><strong>Unofficial starting point</strong><p>This profile is made by ' + esc(SITE.name) + ', not by the slicer or printer maker. It builds on the slicer\'s own preset and changes only the values listed. Print a small test first.</p></div>' +
        '<div class="seg" role="group" aria-label="Slicer">' + avail.map(function (x, i) { return '<button type="button" class="btn btn-sm" data-slicer="' + x[0] + '" aria-pressed="' + (i ? 'false' : 'true') + '">' + esc(x[1]) + '</button>'; }).join('') + '</div>' +
        '<p class="small" id="slicer-base"></p><div class="setlist" id="slicer-set"></div>' +
        '<div class="codeblock"><div class="codeblock-bar"><span class="mono small" id="slicer-file"></span><span class="btn-row">' +
        '<button type="button" class="btn btn-sm btn-ink" id="slicer-copy">Copy JSON</button>' + (downloadsAllowed() ? '<button type="button" class="btn btn-sm" id="slicer-dl">Download</button>' : '') + '</span></div>' +
        '<pre id="slicer-json" tabindex="0" aria-label="Slicer profile JSON"></pre></div><p class="small" id="slicer-msg" role="status" aria-live="polite"></p>' +
        '<p class="small muted">To use it: ' + (downloadsAllowed() ? 'download it, or ' : '') + 'copy the JSON into a text file named as shown above, then in the slicer choose File &gt; Import &gt; Import Configs.</p>' +
        '<p class="small">Sources: ' + (sh ? cites(sh.src, m.sources) : '') + (ps ? ' ' + cites(ps.src, e.ov.sources) : '') + '</p>';
    }
    html += '</section>';
    html += sourcesBlock([[e.ov ? 'Shared material profile' : '', m.sources], [e.ov ? pname() + ' adjustments' : '', e.ov ? e.ov.sources : []]], 'msrc-h');
    main.innerHTML = html;
    if (mpl) mountScene(mpl.id);
    if (!avail.length) return;
    var cur = avail[0][0];
    function show() {
      $$('[data-slicer]').forEach(function (bt) { bt.setAttribute('aria-pressed', bt.getAttribute('data-slicer') === cur ? 'true' : 'false'); });
      var x = e.slicer, keys = Object.keys(x.settings).sort();
      $('#slicer-base').innerHTML = 'Builds on <code>' + esc(x.inherits[cur]) + '</code>' + (x.inhFrom[cur] === 'printer' ? ' <span class="otag ov">' + esc(pname()) + ' value</span>' : '') +
        ((x.compat[cur] || []).length ? ' for <code>' + x.compat[cur].map(esc).join('</code>, <code>') + '</code>' : '') + '.';
      $('#slicer-set').innerHTML = keys.length ? '<ul>' + keys.map(function (k) {
        return '<li><code>' + esc(k) + '</code> ' + esc(Array.isArray(x.settings[k]) ? x.settings[k].join(', ') : String(x.settings[k])) + (x.setFrom[k] === 'printer' ? ' <span class="otag ov">' + esc(pname()) + ' value</span>' : '') + '</li>';
      }).join('') + '</ul>' : '<p class="muted small">No changes: the profile is the slicer\'s own preset under a new name.</p>';
      $('#slicer-json').textContent = presetJSON(e, cur);
      $('#slicer-file').textContent = fileName(e);
      $('#slicer-msg').textContent = '';
    }
    $$('[data-slicer]').forEach(function (bt) { bt.addEventListener('click', function () { cur = bt.getAttribute('data-slicer'); show(); }); });
    $('#slicer-copy').addEventListener('click', function () {
      copyText(presetJSON(e, cur), $('#slicer-json')).then(function (ok) {
        $('#slicer-msg').textContent = ok ? 'Copied. Paste it into a new file named ' + fileName(e) + '.' : 'Your browser blocked copying. The JSON is selected: press Ctrl+C (or Cmd+C) to copy it.';
      });
    });
    var dl = $('#slicer-dl');
    if (dl) dl.addEventListener('click', function () {
      try {
        var url = URL.createObjectURL(new Blob([presetJSON(e, cur)], { type: 'application/json' }));
        var a = D.createElement('a');
        a.href = url; a.download = fileName(e); a.rel = 'noopener';
        D.body.appendChild(a); a.click(); D.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        $('#slicer-msg').textContent = 'Saved as ' + fileName(e) + '.';
      } catch (err) { $('#slicer-msg').textContent = 'Downloads are blocked here. Use Copy JSON instead.'; }
    });
    show();
  }

  /* ================================================================== about */
  function renderAbout() {
    setNav('about');
    var disc = $('#site-foot') ? $$('#site-foot .disclaimer').map(function (s) { return s.outerHTML.replace(/ id="([^"]+)"/g, ' id="about-$1"').replace(/aria-labelledby="([^"]+)"/g, 'aria-labelledby="about-$1"'); }).join('') : '';
    var msgs = S ? (cf('codes.messages', {}) || {}) : {};
    var lic = '<tr><td>Code: the page, the viewer, the tools and the 3D model scripts</td><td>MIT (<a href="LICENSE" target="_blank" rel="noopener">LICENSE' + NEWTAB + '</a>)</td></tr>' +
      '<tr><td>Content: procedures, families, maintenance tasks, upgrades, material profiles (<code>materials/</code>, <code>shared/</code>), step text, photos and the code-to-family maps</td><td>CC BY 4.0 (<a href="LICENSES/CC-BY-4.0.txt" target="_blank" rel="noopener">LICENSES/CC-BY-4.0.txt' + NEWTAB + '</a>)</td></tr>';
    if (S && msgs.file) {
      lic += '<tr><td>' + esc(cf('name')) + ': error-message table <code>' + esc(joinPath(S.base, msgs.file)) + '</code>' + (msgs.name ? ' (' + esc(msgs.name) + ', unmodified)' : '') + '</td><td>' + esc(msgs.licence || 'see its folder') +
        (msgs.licence_file ? ' (<a href="' + esc(joinPath(S.base, msgs.licence_file)) + '" target="_blank" rel="noopener">licence' + NEWTAB + '</a>' : ' (') +
        (msgs.source_file ? (msgs.licence_file ? ', ' : '') + '<a href="' + esc(joinPath(S.base, msgs.source_file)) + '" target="_blank" rel="noopener">source and version' + NEWTAB + '</a>' : '') + ')</td></tr>';
    }
    lic += '<tr><td>three.js r128 (vendored)</td><td>MIT (<a href="engine/vendor/three/LICENSE" target="_blank" rel="noopener">licence' + NEWTAB + '</a>)</td></tr>';
    lic += '<tr><td>Vibe room music (<code>media/vibe/</code>): five tracks made for this guide, synthesised in code; the Prelude from Bach\'s Cello Suite No. 1, BWV 1007, is a public-domain score in a new rendition</td><td>CC BY 4.0 (credit line in <code>media/vibe/TRACKS.md</code>)</td></tr>';
    main.innerHTML = '<header class="fam-head"><p class="eyebrow">About this guide</p><h1 class="display">' + esc(SITE.name) + '</h1>' +
      '<p class="lede">An unofficial, open-source service manual for 3D printers, written by owners for owners. Each printer has its own folder of fixes. Every fix is a numbered list of steps, and every step says where it comes from. Where a printer has a 3D model, each step moves it.</p></header>' +
      '<div class="prose about-disc">' + disc +
      '<h2>How to read a step</h2><ul>' +
      '<li><span class="src official">Official</span> The step follows the maker\'s own page. The badge links to it.</li>' +
      '<li><span class="src community">Community</span> The step comes from owners or a forum. The maker hasn\'t checked it.</li>' +
      '<li><span class="src inferred">Inferred</span> Our own reasoning, not stated by the maker or the community. A note says how we worked it out. Treat it with care.</li>' +
      '<li>In the 3D view, <strong>amber</strong> shows where your hands go, <strong>red</strong> marks hot parts and <strong>cyan</strong> shows where to look.</li></ul>' +
      (S && cf('model.note') ? '<h2>The ' + esc(pname()) + ' 3D model</h2><p>' + esc(cf('model.note')) + '</p>' : '') +
      '<h2>Printers</h2><ul>' + PRINTERS.map(function (p) { return '<li><a href="#' + esc(p.id) + '">' + esc(p.name) + '</a> <span class="muted">' + esc(statusLabel(p.status)) + '</span></li>'; }).join('') + '</ul>' +
      '<h2>Licences</h2><div class="table-wrap"><table class="lic"><thead><tr><th scope="col">What</th><th scope="col">Licence</th></tr></thead><tbody>' + lic + '</tbody></table></div>' +
      '<p>Error codes and the short messages quoted from them belong to the printer makers. They are shown only so you can identify a code. Slicer preset names and individual values in the Materials section are cited as facts from the Bambu Studio and OrcaSlicer profile files (AGPL-3.0), with links; no preset file is copied. Third-party notices, including those citations, are in <a href="THIRD_PARTY_NOTICES.md" target="_blank" rel="noopener">THIRD_PARTY_NOTICES.md' + NEWTAB + '</a>.</p>' +
      '<h2>How to contribute</h2><ol>' +
      '<li>Read <a href="CONTRIBUTING.md" target="_blank" rel="noopener">CONTRIBUTING.md' + NEWTAB + '</a> in the project repository.</li>' +
      '<li>Each printer lives in <code>printers/&lt;printer-id&gt;/</code>. Its fixes are in <code>content/procedures.json</code>. Write each step in your own words, one action per step, and give it a source: an official URL, <code>community:</code> with a link, or <code>inferred</code>.</li>' +
      '<li>Your printer isn\'t here? Run <code>python3 tools/new_printer.py</code> to start a text-only folder. A 3D model is optional and can come later.</li>' +
      '<li>Run <code>python3 tools/validate.py</code> before you send a change. It checks part names, states, sources and the legal and privacy rules.</li>' +
      '<li>Don\'t add manufacturer photos, logos or copied text, and leave out serial numbers, IP addresses, access codes and anything else personal.</li>' +
      '<li>Open a pull request. Say which printer and firmware you tested on.</li></ol>' +
      '<h2>Run it yourself</h2><p>It is a static site. Serve the folder with <code>python3 -m http.server</code> and open the address it prints, or publish it with GitHub Pages using <code>tools/make_standalone.py</code>.</p>' +
      '</div>';
  }

  function renderNotFound(msg) {
    setNav('');
    main.innerHTML = '<section class="notfound"><p class="eyebrow">Not found</p><h1 class="display">That page isn\'t here.</h1><p class="lede">' + esc(msg || '') + ' Search for the code or the problem instead.</p><p><a class="btn btn-ink" href="' + (S ? '#' + S.id : '#home') + '">Go to search</a></p></section>';
  }

  /* ================================================================== router */
  // returns { kind, pid, arg } for a hash without its '#'
  function parseHash(h) {
    if (!h || h === 'home' || h === 'top' || h === 'main') return { kind: 'home' };
    if (h === 'about' || h === 'printers') return { kind: h };
    if (/^(p|f|c)-/.test(h) || h === 'codes') return { kind: 'legacy', arg: h };
    var cut = h.indexOf('--'), pid = cut < 0 ? h : h.slice(0, cut), rest = cut < 0 ? '' : h.slice(cut + 2), m;
    if (!PRINTER_BY[pid]) return { kind: 'missing', arg: h };
    if (!rest) return { kind: 'printer', pid: pid };
    if (rest === 'codes' || rest === 'vibe' || SECTION_PAGES[rest]) return { kind: rest, pid: pid };
    if ((m = /^(mat|[pfcmu])-(.+)$/.exec(rest))) return { kind: m[1], pid: pid, arg: m[2] };
    return { kind: 'missing', pid: pid, arg: h };
  }
  function rememberedPrinter() {
    var id = lsGet('fixit-printer');
    if (id && PRINTER_BY[id]) return id;
    if (PRINTERS.length === 1) return PRINTERS[0].id;
    return '';
  }
  function replaceHash(h) {
    try { history.replaceState(null, '', h); return true; } catch (e) { location.replace(h); return false; }
  }
  var routeSeq = 0;
  function route(initial) {
    var h = (location.hash || '').replace(/^#/, '');
    try { h = decodeURIComponent(h); } catch (e) { /* keep it */ }
    if (bootError) { main.innerHTML = coreFailed('site.json and printers/index.json'); return; }
    var r = parseHash(h);
    if (r.kind === 'legacy') {
      var lp = SITE.legacy_routes_printer;
      if (lp && PRINTER_BY[lp]) { if (replaceHash('#' + lp + '--' + r.arg)) route(initial); return; }
      r = { kind: 'missing', arg: h };
    }
    if (r.kind === 'home') {
      var rp = rememberedPrinter();
      if (rp) { if (replaceHash('#' + rp)) route(initial); return; }
      r = { kind: 'printers' };
    }
    var seq = ++routeSeq;
    SC = null;
    stopLive();
    stopVibe();
    var pid = r.pid || (S && S.id) || rememberedPrinter() || (SITE.default_printer && PRINTER_BY[SITE.default_printer] ? SITE.default_printer : (PRINTERS[0] && PRINTERS[0].id));
    var need = pid ? loadPrinter(pid) : Promise.resolve();
    need.then(function () {
      if (seq !== routeSeq) return;   // a newer route won
      if (pid) S = PR[pid];
      if (r.pid) lsSet('fixit-printer', r.pid);
      if (preTyped && S && !S.lastQuery) { S.lastQuery = preTyped; preTyped = ''; }   // typed into the static page before it went live
      brandFor();
      var full = true;
      if (r.kind === 'p') {
        var pidp = r.arg, sn = 0, ms = /^(.+)-step-(\d+)$/.exec(pidp);
        if (!S.procById[pidp] && ms && S.procById[ms[1]]) { pidp = ms[1]; sn = +ms[2]; }
        if (P && P.p && P.p.id === pidp && P.pid === S.id && $('#steps')) {
          if (sn) goStep(sn - 1, { scroll: true, noHash: true });
          return;
        }
        var wp = S.procById[pidp];
        if (wp && procKind(wp) !== 'fix' && !S.secLoaded) {
          // a walkthrough's breadcrumb names its task or upgrade: read the section files first (small)
          P = null;
          setNav(NAV_OF[procKind(wp)]);
          main.innerHTML = '<header class="fam-head"><p class="eyebrow">Walkthrough</p><h1 class="display">' + esc(wp.title) + '</h1>' + loadingNote('Loading...') + '</header>';
          var pr2 = S;
          loadSections(pr2).then(function () { if (seq === routeSeq && S === pr2) renderProc(pidp, sn); });
        } else renderProc(pidp, sn);
        if (sn > 1) full = false;
      } else {
        P = null;
        if (r.kind === 'f') renderFamily(r.arg);
        else if (r.kind === 'c') renderCode(r.arg);
        else if (r.kind === 'codes') renderCodes();
        else if (SECTION_KINDS[r.kind]) renderSection(r.kind, r.arg, seq);
        else if (r.kind === 'printer') renderHome();
        else if (r.kind === 'vibe') renderVibe(seq);
        else if (r.kind === 'about') renderAbout();
        else if (r.kind === 'printers') renderPrinters();
        else renderNotFound('There is no page called #' + h + '.');
      }
      if (!initial && full) {
        G.scrollTo(0, 0);
        try { main.focus({ preventScroll: true }); } catch (e) { main.focus(); }
      }
    });
  }
  G.addEventListener('hashchange', function () {
    var h = (location.hash || '').replace(/^#/, '');
    if (h === 'main' || h === 'top') return;        // skip link
    route(false);
  });

  // skip link: move focus to the content without putting #main in the address (a reload would land on home)
  var skip = $('a.skip');
  if (skip) skip.addEventListener('click', function (e) {
    e.preventDefault();
    try { main.focus({ preventScroll: true }); } catch (e2) { main.focus(); }
    main.scrollIntoView();
  });

  // narrow screens: a placeholder that fits the box
  function fitPlaceholder() {
    var q = $('#q');
    if (!q || !G.matchMedia) return;
    if (!q.getAttribute('data-wide')) q.setAttribute('data-wide', q.placeholder);
    q.placeholder = G.matchMedia('(max-width: 480px)').matches ? 'Code or problem' : q.getAttribute('data-wide');
  }
  fitPlaceholder();

  // first frame: index.html holds a complete static home page for the default printer (made by
  // tools/prerender_home.py). A deep link to another view replaces it at once with a page-shaped placeholder.
  (function firstFrame() {
    var h = (location.hash || '').replace(/^#/, '');
    var m = /^(?:[a-z0-9-]+?--)?(mat|[pfcmu])-([A-Za-z0-9-]+)$/.exec(h), title = '', kind = '', nav = 'home';
    var sp = /--(maintain|upgrades|materials)$/.exec(h);
    if (m) {
      kind = { p: 'Procedure', f: 'Fix family', c: 'Error code', m: 'Maintenance', u: 'Upgrade', mat: 'Material' }[m[1]];
      title = m[1] === 'c' ? m[2].toUpperCase() : m[2].replace(/-step-\d+$/, '').replace(/-/g, ' ');
      nav = { c: 'codes', m: 'maintain', u: 'upgrades', mat: 'materials' }[m[1]] || 'home';
    } else if (sp) { kind = SECTION_PAGES[sp[1]]; title = kind; nav = sp[1]; }
    else if (/(^|--)codes$/.test(h)) { kind = 'Reference'; title = 'All error codes'; nav = 'codes'; }
    else if (h === 'about') { kind = 'About this guide'; title = 'About'; }
    else if (/--vibe$/.test(h)) { kind = 'Vibe'; title = 'The life of a print'; nav = 'vibe'; }
    else if (h === 'printers') { kind = 'Printers'; title = 'Pick your printer'; }
    if (!kind) return;
    setNav(h === 'about' ? 'about' : nav);
    main.innerHTML = '<header class="fam-head"><p class="eyebrow">' + esc(kind) + '</p><h1 class="display">' + esc(title.charAt(0).toUpperCase() + title.slice(1)) + '</h1>' +
      loadingNote('Loading...') + '</header>' + (m && m[1] === 'p' ? '<div class="stage stage-wait" aria-hidden="true"></div>' : '');
  })();

  var preTyped = ($('#q') && $('#q').value) || '';
  var ready = Promise.all([getJSON('site.json'), getJSON('printers/index.json')]).then(function (res) {
    var site = res[0] || {};
    Object.keys(site).forEach(function (k) { SITE[k] = site[k]; });
    PRINTERS = ((res[1] && res[1].printers) || []).filter(function (p) { return p && p.id; });
    PRINTERS.forEach(function (p) { PRINTER_BY[p.id] = p; });
    if (!PRINTERS.length) throw new Error('printers/index.json lists no printers');
    if (SITE.name) D.title = SITE.name;
  }).catch(function (e) {
    bootError = e;
    if (G.console) console.error('guide: site.json or printers/index.json failed to load', e);
  }).then(function () {
    route(true);
  });
  G.FixApp = {
    ready: ready,
    viewer: function () { return V.viewer; },
    vibe: function () { return VIBE; },
    live: function () { return LIVE; },
    data: function () { return S; },
    printers: function () { return PRINTERS; },
    go: function (h) { location.hash = h; },
    search: function (q) { return search(q); }
  };
})();
