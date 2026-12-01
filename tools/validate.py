#!/usr/bin/env python3
"""Check every printer folder against its 3D model, the JSON schemas and the project rules.

    python3 -I tools/validate.py                      every printer in printers/index.json, plus printers/_template
    python3 -I tools/validate.py --printer bambu-p2s  one printer (the repository-wide file scans still run)
    python3 -I tools/validate.py --warn               also print warnings (they never fail the run)
    python3 -I tools/validate.py --root DIR

What it checks:
  0. site.json, printers/index.json, and each printer's printer.json, procedures.json, families.json and
     code-index.json against the JSON Schemas in schema/ (a built-in subset of draft 2020-12, standard library
     only). Every printer in the index has a folder whose printer.json has the same id; ids are route-safe.
  1. Model registry (printers with model.scripts): builds the assembled world in node
     (tools/dump_registry.js, vendored three.js) and reads every part key, anchor key, state key, camera
     preset and animation name. Text-only printers skip 1-3 and the 3D parts of 4.
  2. Every view spec in the printer's procedures resolves: cam (preset, "module.key", or {t, d, r}),
     touch / hot / info / hide / show (parts), labels[].at (part or anchor), anim. In the built model, with
     each step's effective state applied, every touch / hot / info part is visible and every part cam
     frames something visible; parts hidden at rest must be listed in view.show. The same for every view in
     printer.json model.places (from the default state), whose highlighted parts must also sit inside the
     figure's frame; every place a page names (place fields, content.materials.places) exists.
  3. State keys and values follow the printer's vocabulary (printer.json model.state) and the values each
     model module says it handles.
  4. Every procedure id named in step text ("see <id>", bare ids), if_still_failing, the featured procedure,
     the common list and the families exists; every procedure's family exists; every step has a source label;
     photos exist inside the printer's folder and have alt text; code-index entries name real families.
  5. No vendor images or CDN links (each printer's sources.forbidden_hosts, applied to the whole tree), no
     image files outside docs/img/ and printers/*/photos/, no hidden data (EXIF, GPS, XMP, comments) in any
     image, no external script hosts, no iframes.
  6. No personal data anywhere: printer serials, private IP addresses, access-code values, e-mail addresses,
     local home paths, session ids, the build assistant's name (WORD_RES).
  7. No vendor wordmark in the 3D model's drawn text (printer.json model.forbidden_text, string literals in
     its model scripts, comments excluded). The model stays under its triangle budget.
  8. tools/build_codes.py --check for printers with a build section, and tools/prerender_home.py --check
     (the static first frame in index.html matches site.json and the default printer).
  9. Error data: a printer with a message table names its licence and a SOURCE.md next to it; symptoms,
     summaries and step text quote that table only inside quotation marks; no "[see: ...]" markup; every
     label lands inside its step's camera frame (dump_registry.js).
 10. Maintain / Upgrade / Materials (docs/CONTRACT.md sections 8-11): every procedure file (content.procedures
     as one path or a list, plus each section's walkthrough file) gets checks 2-4 with one id space; a
     procedure's kind matches its file (fix, maintenance, upgrade); walkthroughs have no family and no codes.
     maintenance.json, shared/maintenance/*.json, upgrades.json, materials/index.json, materials/*.json and
     printers/<id>/content/materials.json against their schemas; ids unique; areas, includes, skips and
     procedure references resolve; intervals and temperature ranges are sane; every claim's src names a
     source of its item; Official sources are on an official host; no affiliate or short links; plain text.
Exceptions are listed in EXCEPTIONS below, each with its reason.
"""
import argparse
import json
import os
import re
import datetime
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))

WHERE = {'printer', 'computer', 'phone'}
VIEW_KEYS = {'cam', 'touch', 'hot', 'info', 'hide', 'show', 'labels', 'state', 'note', 'where', 'anim'}
VIEW_3D_KEYS = VIEW_KEYS - {'note', 'where'}
STEP_TAGS = {'strong', 'em', 'code', 'br'}
# words a printer id can't be: they are routes of their own, or hash names the Artifact host reserves
RESERVED_IDS = {'home', 'about', 'printers', 'codes', 'top', 'main', 'settings', 'sidebar', 'customize', 'upgrade', 'downloads'}
ID_PATTERN = re.compile(r'^[a-z0-9]+(?:-[a-z0-9]+)*$')

# Files and folders that are not part of the published guide or are third-party data, with the reason.
SKIP_DIRS = {'.git', 'node_modules', '__pycache__', 'dist'}   # dist/ is build output (gitignored), made from the checked files
EXCEPTIONS = {
    # this file names the patterns it rejects: only the lines that compile them are skipped
    'tools/validate.py': 'regex-lines',
    # the rules themselves quote the forbidden hosts and the word list
    'docs/CONTRACT.md': 'hosts-words', 'CONTRIBUTING.md': 'hosts-words', 'docs/GENERATE_WITH_AI.md': 'hosts-words',
}
# plus, added per printer: its vendor message table is third-party data kept unmodified (SHA-256 pinned in
# SOURCE.md), so only hosts are checked in it ('privacy-words')

errors, warnings = [], []


def err(msg):
    errors.append(msg)


def warn(msg):
    warnings.append(msg)


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def image_metadata(path):
    """Return a list of hidden-data problems in a JPEG or PNG: EXIF (GPS, camera, dates), XMP, IPTC, comments, text chunks."""
    try:
        data = open(path, 'rb').read()
    except OSError:
        return []
    found = []
    if data[:2] == b'\xff\xd8':  # JPEG: walk the marker segments up to start-of-scan
        i = 2
        while i + 4 <= len(data) and data[i] == 0xFF:
            marker = data[i + 1]
            if marker == 0xDA:
                break
            seg = data[i + 4:i + 2 + int.from_bytes(data[i + 2:i + 4], 'big')]
            if marker == 0xE1 and seg.startswith(b'Exif'):
                found.append('EXIF metadata' + (' with GPS location' if b'\x88\x25' in seg or b'\x25\x88' in seg else ''))
            elif marker == 0xE1:
                found.append('XMP metadata')
            elif marker == 0xED:
                found.append('IPTC/Photoshop metadata')
            elif marker == 0xFE:
                found.append('JPEG comment')
            i += 2 + int.from_bytes(data[i + 2:i + 4], 'big')
    elif data[:8] == b'\x89PNG\r\n\x1a\n':
        i = 8
        while i + 8 <= len(data):
            n = int.from_bytes(data[i:i + 4], 'big'); kind = data[i + 4:i + 8]
            if kind in (b'eXIf', b'tEXt', b'iTXt', b'zTXt'):
                found.append('PNG %s chunk' % kind.decode())
            if kind == b'IEND':
                break
            i += 12 + n
    return sorted(set(found))


# ------------------------------------------------------------------ 0. JSON Schema (the subset schema/ uses)
class Schemas:
    """A small draft 2020-12 validator: type, enum, const, pattern, properties, required, additionalProperties,
    patternProperties, items, prefixItems, minItems, maxItems, minLength, minimum, maximum, uniqueItems,
    anyOf, oneOf, allOf, not, $ref (to #/$defs/... or another file in schema/). Enough for our schemas and
    no dependencies; if you add a keyword to a schema, add it here too (unknown keywords are reported)."""
    KNOWN = {'$schema', '$id', '$defs', '$ref', '$comment', 'title', 'description', 'type', 'enum', 'const', 'pattern',
             'properties', 'required', 'additionalProperties', 'patternProperties', 'items', 'prefixItems', 'minItems',
             'maxItems', 'minLength', 'minimum', 'maximum', 'uniqueItems', 'anyOf', 'oneOf', 'allOf', 'not', 'default',
             'examples', 'format', 'propertyNames'}

    def __init__(self, root):
        self.dir = os.path.join(root, 'schema')
        self.cache = {}

    def get(self, name):
        if name not in self.cache:
            self.cache[name] = load(os.path.join(self.dir, name))
        return self.cache[name]

    def validate(self, inst, name, where, limit=25):
        out = []
        self._v(inst, self.get(name), name, where, out)
        for m in out[:limit]:
            err(m)
        if len(out) > limit:
            err('%s: %d more schema errors' % (where, len(out) - limit))
        return not out

    def _resolve(self, ref, doc):
        file, _, frag = ref.partition('#')
        doc = file or doc
        node = self.get(doc)
        for part in [p for p in frag.split('/') if p]:
            node = node[part]
        return node, doc

    @staticmethod
    def _type_ok(x, t):
        if isinstance(t, list):
            return any(Schemas._type_ok(x, u) for u in t)
        return {'object': isinstance(x, dict), 'array': isinstance(x, list), 'string': isinstance(x, str),
                'boolean': isinstance(x, bool), 'null': x is None,
                'integer': isinstance(x, int) and not isinstance(x, bool),
                'number': isinstance(x, (int, float)) and not isinstance(x, bool)}[t]

    def _v(self, x, s, doc, path, out):
        if s is True or s == {}:
            return
        if s is False:
            out.append('%s: not allowed' % path)
            return
        for k in s:
            if k not in self.KNOWN:
                out.append('schema %s: unsupported keyword %r' % (doc, k))
        if '$ref' in s:
            node, d2 = self._resolve(s['$ref'], doc)
            self._v(x, node, d2, path, out)
        if 'type' in s and not self._type_ok(x, s['type']):
            out.append('%s: should be %s, not %s' % (path, s['type'], type(x).__name__))
            return
        if 'const' in s and x != s['const']:
            out.append('%s: should be %r' % (path, s['const']))
        if 'enum' in s and x not in s['enum']:
            out.append('%s: %r is not one of %s' % (path, x, s['enum']))
        if isinstance(x, str):
            if 'pattern' in s and not re.search(s['pattern'], x):
                out.append('%s: %r does not match %s' % (path, x[:60], s['pattern']))
            if 'minLength' in s and len(x) < s['minLength']:
                out.append('%s: too short' % path)
        if isinstance(x, (int, float)) and not isinstance(x, bool):
            if 'minimum' in s and x < s['minimum']:
                out.append('%s: %r is below %r' % (path, x, s['minimum']))
            if 'maximum' in s and x > s['maximum']:
                out.append('%s: %r is above %r' % (path, x, s['maximum']))
        if isinstance(x, dict):
            for r in s.get('required', []):
                if r not in x:
                    out.append('%s: missing %r' % (path, r))
            props = s.get('properties', {})
            pats = s.get('patternProperties', {})
            for k, v in x.items():
                sub = '%s.%s' % (path, k)
                if 'propertyNames' in s:
                    self._v(k, s['propertyNames'], doc, sub + ' (name)', out)
                matched = False
                if k in props:
                    matched = True
                    self._v(v, props[k], doc, sub, out)
                for pat, ps in pats.items():
                    if re.search(pat, k):
                        matched = True
                        self._v(v, ps, doc, sub, out)
                if not matched and 'additionalProperties' in s:
                    ap = s['additionalProperties']
                    if ap is False:
                        out.append('%s: unknown field %r' % (path, k))
                    elif isinstance(ap, dict):
                        self._v(v, ap, doc, sub, out)
        if isinstance(x, list):
            if 'minItems' in s and len(x) < s['minItems']:
                out.append('%s: needs at least %d items' % (path, s['minItems']))
            if 'maxItems' in s and len(x) > s['maxItems']:
                out.append('%s: at most %d items' % (path, s['maxItems']))
            if s.get('uniqueItems'):
                seen = []
                for it in x:
                    if it in seen:
                        out.append('%s: duplicate item %r' % (path, it))
                    seen.append(it)
            pre = s.get('prefixItems', [])
            for i, it in enumerate(x):
                if i < len(pre):
                    self._v(it, pre[i], doc, '%s[%d]' % (path, i), out)
                elif 'items' in s:
                    self._v(it, s['items'], doc, '%s[%d]' % (path, i), out)
        for k in ('allOf',):
            for sub in s.get(k, []):
                self._v(x, sub, doc, path, out)
        if 'anyOf' in s:
            if not any(not self._try(x, sub, doc, path) for sub in s['anyOf']):
                out.append('%s: matches none of the allowed forms' % path)
        if 'oneOf' in s:
            n = sum(1 for sub in s['oneOf'] if not self._try(x, sub, doc, path))
            if n != 1:
                out.append('%s: should match exactly one allowed form (matches %d)' % (path, n))
        if 'not' in s and not self._try(x, s['not'], doc, path):
            out.append('%s: matches a form that is not allowed' % path)

    def _try(self, x, s, doc, path):
        tmp = []
        self._v(x, s, doc, path, tmp)
        return tmp


# ------------------------------------------------------------------ 1. registry
def registry(root, pdir, pid, cfg=None, procs=None):
    """procs: every procedure of the printer when it has more than one procedure file. dump_registry.js reads
    one file named in printer.json, so it gets a scratch printer folder: the same printer.json with absolute
    model script paths and one merged procedures file."""
    tmp = None
    if procs is not None:
        tmp = tempfile.mkdtemp(prefix='lxl-validate-')
        c2 = json.loads(json.dumps(cfg))
        c2['model']['scripts'] = [os.path.normpath(os.path.join(pdir, x)) for x in c2['model'].get('scripts', [])]
        c2['content'] = {'procedures': 'procedures.json'}
        with open(os.path.join(tmp, 'printer.json'), 'w', encoding='utf-8') as f:
            json.dump(c2, f)
        with open(os.path.join(tmp, 'procedures.json'), 'w', encoding='utf-8') as f:
            json.dump(procs, f)
    try:
        out = subprocess.run(['node', os.path.join(root, 'tools', 'dump_registry.js'), root, tmp or pdir, '--views'],
                             capture_output=True, text=True, timeout=300)
    except FileNotFoundError:
        sys.exit('validate: node is needed to build the model registry')
    finally:
        if tmp:
            shutil.rmtree(tmp, ignore_errors=True)
    if out.returncode != 0:
        err('%s: dump_registry.js failed:\n%s' % (pid, out.stderr[-3000:]))
        return None
    reg = json.loads(out.stdout)
    for w in reg.get('warnings', []):
        err('%s: model warning while building the world: %s' % (pid, w))
    for e in reg.get('stateErrors', []):
        err('%s: model applyState failed: %s' % (pid, e))
    for p, n, msg in reg.get('views', []):
        err('%s: %s step %d: %s (checked in the built model)' % (pid, p, n, msg))
    for k, msg in reg.get('places', []):
        err('%s: model.places %s: %s (checked in the built model)' % (pid, k, msg))
    for name, m in reg['modules'].items():
        if m is None:
            err('%s: model module %s did not build' % (pid, name))
    return reg


class Specs:
    def __init__(self, reg, cfg):
        self.reg = reg
        self.M = {k: v for k, v in reg['modules'].items() if v}
        model = cfg.get('model') or {}
        check = set(model.get('show_check_modules') or self.M)
        self.optional = set()
        for name, m in self.M.items():
            self.optional |= set(name + '.' + k for k in m.get('optionalParts', []))
        # hidden at rest, unless a state key brings them in (accessories, a second unit, a cable...)
        self.optional |= set(x for x in reg.get('hiddenAtRest', []) if x.split('.')[0] in check)
        # parts of a module that is only shown for one state value (printer.json model.module_visibility)
        self.visibility = model.get('module_visibility') or {}

    def split(self, spec):
        bits = spec.split('.')
        return bits[0], (bits[1] if len(bits) > 1 else ''), (bits[2] if len(bits) > 2 else None)

    def is_part(self, spec):
        if not isinstance(spec, str):
            return False
        m, k, idx = self.split(spec)
        return idx is None and m in self.M and k in self.M[m]['parts']

    def is_anchor(self, spec):
        if not isinstance(spec, str):
            return False
        m, k, idx = self.split(spec)
        if m not in self.M or k not in self.M[m]['anchors']:
            return False
        if idx is None:
            return True
        return idx.isdigit() and int(idx) < self.M[m]['anchors'][k]

    def locatable(self, spec):
        return self.is_part(spec) or self.is_anchor(spec)


# ------------------------------------------------------------------ 2/3. views and state
def check_cam(cam, where, S, presets):
    if cam is None:
        return
    if isinstance(cam, str):
        if cam in presets:
            return
        if '.' in cam and S.locatable(cam):
            return
        err('%s: cam %r is not a preset or a known part/anchor' % (where, cam))
    elif isinstance(cam, dict):
        t = cam.get('t')
        ok_t = (isinstance(t, list) and len(t) == 3 and all(isinstance(x, (int, float)) for x in t)) or \
               (isinstance(t, str) and S.locatable(t))
        if not ok_t:
            err('%s: cam.t %r must be [x,y,z] or a known spec' % (where, t))
        d = cam.get('d')
        if d is not None and not (isinstance(d, list) and len(d) == 3 and all(isinstance(x, (int, float)) for x in d)):
            err('%s: cam.d %r must be [x,y,z]' % (where, d))
        if 'r' in cam and not isinstance(cam['r'], (int, float)):
            err('%s: cam.r must be a number' % where)
        extra = set(cam) - {'t', 'd', 'r', 'fov', 'off'}
        if extra:
            err('%s: cam has unknown fields %s' % (where, sorted(extra)))
    else:
        err('%s: cam has the wrong type' % where)


def check_state(state, where, reg, vocab):
    """vocab: printer.json model.state, {key: {type: enum|position|height|screen, ...}}."""
    if not isinstance(state, dict):
        err('%s: view.state must be an object (old free text belongs in view.note)' % where)
        return
    owners = {}
    for name, m in reg['modules'].items():
        for k in (m or {}).get('stateKeys', []) or []:
            owners[k] = name
    heads = set(reg.get('headPositions') or {})
    for k, v in state.items():
        spec = vocab.get(k)
        if spec is None:
            err('%s: unknown state key %r' % (where, k))
            continue
        t = spec.get('type')
        if t == 'enum':
            if v not in spec['values']:
                err('%s: state %s=%r is not one of %s' % (where, k, v, spec['values']))
            m = owners.get(k)
            sv = m and (reg['modules'][m].get('stateValues') or {}).get(k)
            if sv and v not in sv:
                err('%s: state %s=%r is not handled by the %s module (%s)' % (where, k, v, m, sv))
        elif t == 'position':
            names = heads if spec.get('names') == 'model' else set(spec.get('names') or [])
            lo, hi = spec.get('range', [float('-inf'), float('inf')])
            if isinstance(v, str):
                if v not in names:
                    err('%s: %s %r is not a named position %s' % (where, k, v, sorted(names)))
            elif not (isinstance(v, list) and len(v) == 2 and all(isinstance(x, (int, float)) and lo <= x <= hi for x in v)):
                err('%s: %s %r must be a name or [x, y] in %s..%s' % (where, k, v, lo, hi))
        elif t == 'height':
            lo, hi = spec.get('range', [float('-inf'), float('inf')])
            if isinstance(v, str):
                if v not in (spec.get('names') or []):
                    err('%s: %s %r must be %s or a number' % (where, k, v, '|'.join(spec.get('names') or [])))
            elif not (isinstance(v, (int, float)) and lo <= v <= hi):
                err('%s: %s %r must be a height %s..%s mm' % (where, k, v, lo, hi))
        elif t == 'screen':
            if isinstance(v, str):
                if v not in (spec.get('names') or []):
                    err('%s: %s %r must be %s or {path, tap, note}' % (where, k, v, ', '.join(spec.get('names') or [])))
            elif isinstance(v, dict):
                if not (isinstance(v.get('path'), list) and v['path'] and all(isinstance(x, str) and x for x in v['path'])):
                    err('%s: %s.path must be a non-empty list of labels' % (where, k))
                for f in ('tap', 'note'):
                    if f in v and not isinstance(v[f], str):
                        err('%s: %s.%s must be text' % (where, k, f))
                extra = set(v) - {'path', 'tap', 'note'}
                if extra:
                    err('%s: %s has unknown fields %s' % (where, k, sorted(extra)))
            else:
                err('%s: %s has the wrong type' % (where, k))
        else:
            err('printer.json model.state.%s: unknown type %r' % (k, t))


def plain(html):
    return re.sub(r'<[^>]+>', ' ', html or '')


ID_RE = re.compile(r'(?<![\w/.#-])([a-z][a-z0-9]*(?:-[a-z0-9]+)+)(?![\w-])')

# The vendor message table may have its own licence (P2S: AGPL): our CC files may quote a message only inside quotation marks
QUOTED = re.compile(r'\u201c[^\u201d]*\u201d|"[^"]*"|(?<![A-Za-z])\'[^\']*\'(?![A-Za-z])')
NGRAM = 7


def message_texts(path, parser):
    """All message texts of a printer's message table, read with the same parser hints the app uses."""
    try:
        j = load(path)
    except (OSError, ValueError):
        return []
    parser = parser or {}
    tk = parser.get('text', 'text')
    out = []
    if parser.get('type') == 'lists':
        for p in parser.get('lists', []):
            o = j
            for k in p.split('.'):
                o = o.get(k) if isinstance(o, dict) else None
            for e in o or []:
                out.append(str((e or {}).get(tk, '')))
    elif isinstance(j, dict):
        out = [v for v in j.values() if isinstance(v, str)]
    elif isinstance(j, list):
        out = [str((e or {}).get(tk, '')) for e in j]
    return out


def hms_grams(texts):
    whole, grams = set(), set()
    for t in texts:
        w = re.sub(r'[^a-z0-9 ]', ' ', t.lower()).split()
        if len(w) >= 3:
            whole.add(' '.join(w))
        for i in range(len(w) - NGRAM + 1):
            grams.add(' '.join(w[i:i + NGRAM]))
    return whole, grams


def unquoted_vendor(text, whole, grams):
    rest = QUOTED.sub(' | ', re.sub(r'<[^>]+>', ' ', text or ''))
    for seg in rest.split('|'):
        w = re.sub(r'[^a-z0-9 ]', ' ', seg.lower()).split()
        if len(w) >= 3 and ' '.join(w) in whole:
            return seg.strip()
        for i in range(len(w) - NGRAM + 1):
            if ' '.join(w[i:i + NGRAM]) in grams:
                return seg.strip()
    return None


def host_in(url, hosts):
    m = re.match(r'https://([^/:?#]+)', url or '')
    h = m.group(1).lower() if m else ''
    return any(h == x or h.endswith('.' + x) for x in hosts)


# ------------------------------------------------------------------ places: the 3D figures outside the step player
PLACE_REFS = []   # chains of (where, place id, explicit) gathered while one printer is checked; check_place_refs reads them


def place_chain(*refs):
    """One figure's candidate places, in the order the app tries them (engine/app.js firstPlace): explicit ones
    (a place field, which must exist) and fallbacks (an id that is used only if model.places has it). The first
    candidate that exists is the one the figure shows, so only that one counts as used."""
    c = [(w, r, e) for w, r, e in refs if isinstance(r, str) and r]
    if c:
        PLACE_REFS.append(c)


def place_ref(where, ref, explicit=True):
    place_chain((where, ref, explicit))


def check_places(pid, cfg, ctx):
    """printer.json model.places: each view checked like a step view, from the default state (the figure shows
    one view on its own). dump_registry.js checks visibility and framing in the built model."""
    places = (cfg.get('model') or {}).get('places') or {}
    if places and ctx['text_only']:
        warn('%s: printer.json model.places is ignored: this printer has no 3D model' % pid)
        return
    for k, pl in sorted(places.items()):
        v = pl.get('view') if isinstance(pl, dict) else None
        w = '%s: model.places %s' % (pid, k)
        if not isinstance(v, dict):
            continue   # the schema reports it
        for x in ('note', 'where'):
            if x in v:
                warn('%s: view.%s is not shown on a figure' % (w, x))
        check_view(v, w, dict(ctx['defaults']), ctx)


def check_place_refs(pid, cfg, has_model):
    places = (cfg.get('model') or {}).get('places') or {}
    # "printer" frames the explorers (home, Maintain, Upgrade) while nothing is picked
    used = set(['printer']) & set(places)
    told = set()
    for chain in PLACE_REFS:
        hit = False
        for where, ref, explicit in chain:
            if ref in places:
                if not hit:
                    used.add(ref)
                hit = True
            elif explicit and (where, ref) not in told:
                told.add((where, ref))
                if has_model:
                    err('%s: place %r is not in printer.json model.places' % (where, ref))
                else:
                    warn('%s: place %r is ignored: this printer has no 3D model' % (where, ref))
    for k in sorted(set(places) - used):
        warn('%s: model.places %s is not used by any page' % (pid, k))
    del PLACE_REFS[:]


def check_view(v, w, eff, ctx):
    """One view spec (a step's, or a place's in printer.json model.places). eff is the effective state before
    the view; the view's state is merged into it. ctx: text_only, reg, S, vocab, presets, anims."""
    text_only, reg, S, vocab, presets, anims = (ctx[k] for k in ('text_only', 'reg', 'S', 'vocab', 'presets', 'anims'))
    extra = set(v) - VIEW_KEYS
    if extra:
        err('%s: unknown view fields %s' % (w, sorted(extra)))
    if v.get('where', 'printer') not in WHERE:
        err('%s: where %r' % (w, v.get('where')))
    if text_only:
        used = sorted(k for k in VIEW_3D_KEYS if k in v)
        if used:
            warn('%s: view fields %s are ignored: this printer has no 3D model' % (w, used))
        return
    check_state(v.get('state', {}), w, reg, vocab)
    if isinstance(v.get('state'), dict):
        eff.update(v['state'])
    check_cam(v.get('cam'), w, S, presets)
    for k in ('touch', 'hot', 'info', 'hide', 'show'):
        for spec in v.get(k) or []:
            if not S.is_part(spec):
                err('%s: %s %r is not a part key' % (w, k, spec))
                continue
            if k != 'hide':
                vis = S.visibility.get(spec.split('.')[0])
                if vis and eff.get(vis['key']) != vis['value']:
                    warn('%s: %s %s while %s=%s (not visible)' % (w, k, spec, vis['key'], eff.get(vis['key'])))
                if spec in S.optional and spec not in (v.get('show') or []):
                    err('%s: %s %s is hidden by default; add it to view.show' % (w, k, spec))
    for l in v.get('labels') or []:
        if not isinstance(l, dict) or not l.get('text'):
            err('%s: label without text' % w)
            continue
        if not S.locatable(l.get('at')):
            err('%s: label at %r does not resolve' % (w, l.get('at')))
        if l.get('cls') not in (None, '', 'focus', 'touch', 'hot', 'info', 'warn'):
            warn('%s: label class %r' % (w, l.get('cls')))
    if v.get('anim') and v['anim'] not in anims:
        err('%s: anim %r is not one of %s' % (w, v['anim'], sorted(anims)))
    if 'power' in vocab and 'screen' in vocab and v.get('where', 'printer') == 'printer' and eff.get('power') == 'off' \
            and isinstance(eff.get('screen'), dict) and v.get('cam') == 'screen':
        warn('%s: screen shows a menu while the power is off' % w)


def check_content(root, pid, pdir, cfg, reg, S, schemas):
    text_only = reg is None
    content = cfg.get('content') or {}
    P = lambda rel: os.path.join(pdir, rel)
    rel = lambda path: os.path.relpath(path, root).replace(os.sep, '/')
    procs, kinds = load_procs(pdir, cfg, pid, schemas)
    try:
        fams = load(P(content.get('families', 'content/families.json')))
    except (OSError, ValueError) as e:
        err('%s: %s' % (pid, e))
        return procs, []
    schemas.validate(fams, 'families.schema.json', '%s families' % pid)
    msgs = (cfg.get('codes') or {}).get('messages') or {}
    whole, grams = hms_grams(message_texts(P(msgs['file']), msgs.get('parser'))) if msgs.get('file') else (set(), set())
    for p in procs:
        for where, t in [('symptom', x) for x in p.get('symptoms', [])] + [('summary', p.get('summary', ''))] + \
                [('step %d' % (i + 1), st.get('text', '')) for i, st in enumerate(p.get('steps', []))]:
            hit = unquoted_vendor(t, whole, grams)
            if hit:
                err('%s: %s %s: vendor message text outside quotation marks (%s): %r' % (pid, p.get('id'), where, msgs.get('licence', 'third-party'), hit[:70]))
    ids = [p.get('id') for p in procs]
    idset = set(ids)
    famids = set(f['id'] for f in fams)
    for i in set(x for x in ids if ids.count(x) > 1):
        err('%s: duplicate procedure id %s' % (pid, i))
    model = cfg.get('model') or {}
    vocab = model.get('state') or {}
    presets = set(reg['presets']) if reg else set()
    anims = set(reg['anims']) if reg else set()
    defaults = dict(reg['defaults']) if reg else {}
    ctx = {'text_only': text_only, 'reg': reg, 'S': S, 'vocab': vocab, 'presets': presets, 'anims': anims, 'defaults': defaults}
    src_cfg = cfg.get('sources') or {}
    case_family = src_cfg.get('case_study_family')
    off_hosts = list(src_cfg.get('official_hosts', [])) + list(src_cfg.get('official_page_hosts', []))
    photo_dir = os.path.normpath(P(content.get('photos', 'photos/')))
    for p in procs:
        pw = '%s: %s' % (pid, p.get('id', '?'))
        for f in ('id', 'title', 'summary', 'steps', 'difficulty', 'sources'):
            if f not in p:
                err('%s: missing field %s' % (pw, f))
        kind, file_kind = p.get('kind', 'fix'), kinds.get(id(p), 'fix')
        if kind != file_kind:
            err('%s: kind %r, but its file holds %s procedures (set "kind": "%s" or move it)' % (pw, kind, file_kind, file_kind))
        if kind == 'fix' and p.get('family') not in famids:
            err('%s: family %r is not in families.json' % (pw, p.get('family')))
        if kind != 'fix':
            if 'family' in p:
                err('%s: a %s walkthrough has no family (families are the Fix lists)' % (pw, kind))
            if p.get('typical_codes'):
                err('%s: a %s walkthrough lists no typical_codes (code pages show fixes only)' % (pw, kind))
            if not p.get('safety'):
                err('%s: a %s walkthrough needs safety notes (power off, hot parts, blades, moving parts)' % (pw, kind))
        if p.get('difficulty') not in ('easy', 'moderate', 'advanced'):
            err('%s: difficulty %r' % (pw, p.get('difficulty')))
        for s in p.get('safety', []):
            if s.get('level') not in ('hot', 'power', 'sharp', 'care'):
                err('%s: safety level %r' % (pw, s.get('level')))
        for x in p.get('if_still_failing', []):
            if isinstance(x, str) and re.fullmatch(r'[a-z0-9]+(-[a-z0-9]+)+', x) and x not in idset:
                err('%s: if_still_failing names unknown procedure %r' % (pw, x))
        for s in p.get('sources', []):
            if not re.match(r'https://', s.get('url', '')):
                err('%s: source url %r is not https' % (pw, s.get('url')))
        for ph in p.get('photos', []) or []:
            src = ph.get('src', '')
            full = os.path.normpath(P(src))
            if not (full + os.sep).startswith(photo_dir + os.sep) or not os.path.isfile(full):
                err('%s: photo %r must be a file inside %s' % (pw, src, rel(photo_dir) + '/'))
            if not (ph.get('alt') or '').strip():
                err('%s: photo %r needs alt text' % (pw, src))
        eff = dict(defaults)
        for i, st in enumerate(p.get('steps') or []):
            w = '%s step %d' % (pw, i + 1)
            src = st.get('source', '')
            if not (re.match(r'https://', src) or re.match(r'community:\s*https://', src) or src == 'inferred'):
                # documented exception: an anonymised case study is itself the owner report
                if not (case_family and p.get('family') == case_family and src.startswith('community:')):
                    err('%s: source %r must be a URL, "community: https://..." or "inferred"' % (w, src))
            if '[see' in st.get('text', ''):
                err('%s: write "(see <id>)", not "[see: ...]"' % w)
            for tag in re.findall(r'</?\s*([a-zA-Z0-9]+)', st.get('text', '')):
                if tag.lower() not in STEP_TAGS:
                    err('%s: tag <%s> is outside the step HTML subset' % (w, tag))
            txt = plain(st.get('text'))
            for m in re.finditer(r'\b[Ss]ee:?\s+([a-z][a-z0-9]*(?:-[a-z0-9]+)+)', txt):
                if m.group(1) not in idset and m.group(1) not in famids:
                    err('%s: "see %s" names an unknown procedure' % (w, m.group(1)))
            for t in ID_RE.findall(txt):
                if t in idset:
                    continue
                looks = t.count('-') >= 2 and re.search(r'(reseat|replace|check|clean|fix|test|reload|refit|off-on|wizard|triage|calibration)$', t)
                if t not in famids and (looks or (t.count('-') >= 2 and any(x.startswith(t + '-') for x in idset))):
                    err('%s: %r looks like a procedure id but no procedure has it' % (w, t))
            v = st.get('view')
            if v is None:
                if not text_only:
                    err('%s: no view' % w)
                continue
            check_view(v, w, eff, ctx)
    kind_of = {p.get('id'): p.get('kind', 'fix') for p in procs}
    for f in fams:
        for x in f.get('procedures', []):
            if x not in idset:
                err('%s: family %s: procedure %r does not exist' % (pid, f['id'], x))
            elif kind_of[x] != 'fix':
                err('%s: family %s lists %s, a %s walkthrough (families hold fixes only)' % (pid, f['id'], x, kind_of[x]))
        for u in f.get('official_urls', []):
            if not host_in(u, off_hosts):
                err('%s: family %s: official url %r is not on %s' % (pid, f['id'], u, ', '.join(off_hosts) or 'an official host (printer.json sources)'))
    home = cfg.get('home') or {}
    for x in home.get('common', []):
        if kind_of.get(x) != 'fix':
            err('%s: printer.json home.common names %s, which is not a fix procedure' % (pid, x))
    ft = (home.get('feature') or {}).get('procedure')
    if ft and kind_of.get(ft) != 'fix':
        err('%s: printer.json home.feature names %s, which is not a fix procedure' % (pid, ft))
    if ft and kind_of.get(ft) == 'fix':
        ph = (home.get('feature') or {}).get('photo')
        fp = next(p for p in procs if p.get('id') == ft)
        if ph and ph not in [x.get('src') for x in fp.get('photos') or [] if isinstance(x, dict)]:
            err('%s: printer.json home.feature.photo %r is not one of the photos of %s' % (pid, ph, ft))
    applies = set(f.get('subsystem') for f in fams if f.get('applies', True))
    for s in home.get('subsystems', []):
        w = '%s: printer.json home.subsystems %s' % (pid, s.get('id'))
        if s.get('id') in applies:
            place_chain((w, s.get('place'), True), ('', s.get('id'), False))
        else:
            place_ref(w, s.get('place'))
    for f in fams:
        place_ref('%s: family %s' % (pid, f.get('id')), f.get('place'))
        if f.get('place') and not f.get('applies', True):
            warn('%s: family %s: place is not used (applies is false, so the family page has no figure)' % (pid, f.get('id')))
    for st, ref in sorted(((cfg.get('content') or {}).get('materials') or {}).get('places', {}).items()):
        place_ref('%s: printer.json content.materials.places.%s' % (pid, st), ref)
    check_places(pid, cfg, ctx)
    subs = set(s['id'] for s in home.get('subsystems', []))
    if subs:
        for f in fams:
            if f.get('subsystem') not in subs:
                warn('%s: family %s: subsystem %r is not in printer.json home.subsystems' % (pid, f['id'], f.get('subsystem')))
    return procs, fams


def check_codes(root, pid, pdir, cfg, fams, procs, schemas):
    codes = cfg.get('codes') or {}
    famids = set(f['id'] for f in fams)
    fmt = codes.get('format') or {}
    lengths = fmt.get('lengths') or []
    if codes.get('index'):
        path = os.path.join(pdir, codes['index'])
        try:
            idx = load(path)
        except (OSError, ValueError) as e:
            err('%s: code index: %s' % (pid, e))
            idx = []
        schemas.validate(idx, 'code-index.schema.json', '%s code-index' % pid, limit=10)
        seen = set()
        for e in idx:
            c = e.get('c', '')
            if c in seen:
                err('%s: code-index: duplicate code %s' % (pid, c))
            seen.add(c)
            if e.get('f') and e['f'] not in famids:
                err('%s: code-index: %s names unknown family %r' % (pid, c, e['f']))
            if lengths and len(c) not in lengths:
                err('%s: code-index: %s is not %s hex digits (printer.json codes.format.lengths)' % (pid, c, ' or '.join(map(str, lengths))))
    for p in procs:
        for tc in p.get('typical_codes', []) or []:
            h = re.sub(r'[^0-9A-F]', '', tc.upper())
            if lengths and len(h) not in lengths:
                err('%s: %s: typical code %r is not %s hex digits' % (pid, p['id'], tc, ' or '.join(map(str, lengths))))
    msgs = codes.get('messages') or {}
    if msgs.get('file'):
        if not os.path.isfile(os.path.join(pdir, msgs['file'])):
            err('%s: codes.messages.file %s does not exist' % (pid, msgs['file']))
        for k in ('licence', 'licence_file', 'source_file', 'source'):
            if not msgs.get(k):
                err('%s: codes.messages needs %s (where the table comes from and under which licence)' % (pid, k))
        for k in ('licence_file', 'source_file'):
            if msgs.get(k) and not os.path.isfile(os.path.join(pdir, msgs[k])):
                err('%s: codes.messages.%s %s does not exist' % (pid, k, msgs[k]))
        if msgs.get('file') and os.path.dirname(msgs['file']) != os.path.dirname(msgs.get('source_file', '')):
            err('%s: keep SOURCE.md in the same folder as the message table it describes' % pid)


def check_model(root, pid, pdir, cfg, reg):
    model = cfg.get('model') or {}
    rx = model.get('forbidden_text')
    if rx:
        try:
            wm = re.compile(rx)
        except re.error as e:
            err('%s: model.forbidden_text is not a valid regex: %s' % (pid, e))
            wm = None
        if wm:
            for s in model.get('scripts', []):
                full = os.path.normpath(os.path.join(pdir, s))
                relp = os.path.relpath(full, root).replace(os.sep, '/')
                src = open(full, encoding='utf-8').read()
                for line, t in js_strings(src):
                    if wm.search(t) and not re.match(r'https?://', t):
                        err('%s:%d: string %r looks like a wordmark or certification label' % (relp, line, t[:60]))
            for t in reg.get('modelText', []):
                if wm.search(t):
                    err('%s: model text %r looks like a wordmark' % (pid, t))
    budget = model.get('triangle_budget')
    if budget and reg.get('triangles', 0) > budget:
        err('%s: the model has %d triangles in its default state, over its budget of %d' % (pid, reg['triangles'], budget))
    for name, preset in (model.get('camera') or {}).get('presets', {}).items():
        t = preset.get('t')
        if isinstance(t, str) and t not in ('head',) and '.' not in t:
            warn('%s: camera preset %s: t %r is not a part spec' % (pid, name, t))


def check_printer_files(root, pid, pdir, cfg):
    model = cfg.get('model') or {}
    for s in model.get('scripts', []):
        full = os.path.normpath(os.path.join(pdir, s))
        relp = os.path.relpath(full, root).replace(os.sep, '/')
        if relp.startswith('..') or not os.path.isfile(full):
            err('%s: model script %s is missing or outside the repository' % (pid, s))
        elif not (relp.startswith(os.path.relpath(pdir, root).replace(os.sep, '/') + '/') or relp.startswith('parts/')):
            err('%s: model script %s must be in the printer folder or in parts/' % (pid, s))
    content = cfg.get('content') or {}
    paths = [('families', content.get('families'))] + [('procedures', f) for f, _ in proc_files(cfg)]
    for k in ('maintenance', 'upgrades', 'materials'):
        b = content.get(k)
        if isinstance(b, dict):
            paths.append(('%s.file' % k, b.get('file')))
    for k, f in paths:
        if f and not os.path.isfile(os.path.join(pdir, f)):
            err('%s: content.%s %s does not exist' % (pid, k, f))
    if not cfg.get('maintainers'):
        warn('%s: printer.json lists no maintainers' % pid)


# ------------------------------------------------------------------ 10. Maintain, Upgrade, Materials
def proc_files(cfg):
    """[(path, kind)] for every procedure file of a printer: content.procedures (one path or a list: fixes),
    then the walkthrough files of the maintenance and upgrades sections."""
    content = cfg.get('content') or {}
    main = content.get('procedures', 'content/procedures.json')
    out = [(f, 'fix') for f in (main if isinstance(main, list) else [main]) if isinstance(f, str)]
    for sec, kind in (('maintenance', 'maintenance'), ('upgrades', 'upgrade')):
        b = content.get(sec)
        if isinstance(b, dict) and isinstance(b.get('procedures'), str):
            out.append((b['procedures'], kind))
    return out


def load_procs(pdir, cfg, pid, schemas):
    """All procedures of a printer in file order, and {id(procedure): the kind its file holds}. With schemas
    None nothing is reported (the registry pass loads the files before the content pass reports on them)."""
    procs, kinds = [], {}
    for f, kind in proc_files(cfg):
        try:
            arr = load(os.path.join(pdir, f))
        except (OSError, ValueError) as e:
            if schemas:
                err('%s: %s' % (pid, e))
            continue
        if schemas:
            schemas.validate(arr, 'procedures.schema.json', '%s %s' % (pid, f))
        for p in arr if isinstance(arr, list) else []:
            if isinstance(p, dict):
                procs.append(p)
                kinds[id(p)] = kind
    return procs, kinds


AFFILIATE = re.compile(r'[?&#](?:tag|ref|ref_|aff|affid|aff_id|affiliate|ascsubtag|irclickid|clickid|sca_ref|linkid|partner|campaign|utm_[a-z]+)='
                       r'|/ref=|\b(?:amzn\.to|a\.co|bit\.ly|tinyurl\.com|t\.co|s\.click\.aliexpress\.com|click\.linksynergy\.com|awin1\.com|shareasale\.com|go\.skimresources\.com)/', re.I)
TAG = re.compile(r'<\s*/?\s*[A-Za-z]')


def strings(o, path=''):
    if isinstance(o, str):
        yield path, o
    elif isinstance(o, dict):
        for k, v in o.items():
            if k not in ('$schema', 'src', 'id'):
                yield from strings(v, '%s.%s' % (path, k) if path else k)
    elif isinstance(o, list):
        for i, v in enumerate(o):
            yield from strings(v, '%s[%d]' % (path, i))


def check_item_sources(where, item, official, community):
    """item.sources: labels honest, URLs clean; every src list inside the item names one of them."""
    srcs = [s for s in item.get('sources') or [] if isinstance(s, dict)]
    ids = [s.get('id') for s in srcs]
    for x in sorted(set(i for i in ids if ids.count(i) > 1)):
        err('%s: duplicate source id %s' % (where, x))
    for s in srcs:
        w = '%s: source %s' % (where, s.get('id'))
        lab, url = s.get('label'), s.get('url', '')
        if lab in ('official', 'community') and not url:
            err('%s: a %s source needs a url' % (w, lab))
        if lab == 'inferred' and not (s.get('note') or '').strip():
            err('%s: an inferred source needs a note saying how it was worked out' % w)
        if url and AFFILIATE.search(url):
            err('%s: %s looks like an affiliate, tracking or short link; link the plain page' % (w, url[:80]))
        if lab == 'official' and url:
            if host_in(url, community):
                err('%s: %s is on a community host (%s), so it is Community, not Official' % (w, url[:80], ', '.join(community)))
            elif not host_in(url, official):
                err('%s: labelled official, but %s is not on an official host (%s)' % (w, url[:80], ', '.join(sorted(set(official))) or 'none listed'))
    used = set()

    def walk(o, path):
        if isinstance(o, dict):
            for r in o.get('src') or [] if isinstance(o.get('src'), list) else []:
                used.add(r)
                if r not in ids:
                    err('%s: %s names %r, which is not in its sources' % (where, path + '.src' if path else 'src', r))
            for k, v in o.items():
                if k not in ('sources', 'src'):
                    walk(v, '%s.%s' % (path, k) if path else k)
        elif isinstance(o, list):
            for i, v in enumerate(o):
                walk(v, '%s[%d]' % (path, i))
    walk(item, '')
    for i in ids:
        if i not in used:
            warn('%s: source %s is not cited by any src' % (where, i))
    for path, t in strings({k: v for k, v in item.items() if k != 'sources'}):
        if TAG.search(t):
            err('%s: %s: plain text only, no HTML' % (where, path))
    return {s.get('id'): s.get('label') for s in srcs}


def hosts_of(cfg):
    src = cfg.get('sources') or {}
    return (list(src.get('official_hosts', [])) + list(src.get('official_page_hosts', [])), list(src.get('community_hosts', [])))


def check_task(where, t, areas, official, community, procs, shared):
    check_item_sources(where, t, official, community)
    for i, c in enumerate(t.get('consumables') or []):
        if not isinstance(c, dict):
            continue
        url = c.get('url', '')
        if url and AFFILIATE.search(url):
            err('%s: consumables[%d] url looks like an affiliate, tracking or short link; link the plain page' % (where, i))
        if url and c.get('origin') == 'official' and not host_in(url, official):
            err('%s: consumables[%d] is "official" but %s is not on %s' % (where, i, url[:60], ', '.join(official) or 'an official host'))
    if t.get('area') not in areas:
        err('%s: area %r is not in the areas list (%s)' % (where, t.get('area'), ', '.join(sorted(areas)) or 'empty'))
    iv = t.get('interval')
    if isinstance(iv, dict):
        limits = [k for k in ('print_hours', 'filament_kg', 'days', 'months') if k in iv]
        if not limits:
            err('%s: interval needs at least one of print_hours, filament_kg, days, months' % where)
        if 'days' in iv and 'months' in iv:
            err('%s: interval: give days or months, not both' % where)
    elif not t.get('triggers'):
        err('%s: needs an interval, triggers or both' % where)
    if not shared:
        pr = t.get('procedure')
        if pr is not None:
            k = procs.get(pr)
            if k is None:
                err('%s: procedure %r does not exist in this printer' % (where, pr))
            elif k not in ('maintenance', 'fix'):
                err('%s: procedure %s is a %s walkthrough, not maintenance or fix' % (where, pr, k))
        elif 'how' not in t:
            err('%s: needs a procedure (walkthrough) or a short how' % where)


_shared_cache = {}


def load_shared(root, sid, schemas):
    """shared/maintenance/<sid>.json, validated once per run; None if missing or broken."""
    if sid in _shared_cache:
        return _shared_cache[sid]
    path = os.path.join(root, 'shared', 'maintenance', sid + '.json')
    doc = None
    try:
        doc = load(path)
    except (OSError, ValueError) as e:
        err('shared/maintenance/%s.json: %s' % (sid, e))
    if doc is not None:
        where = 'shared/maintenance/%s.json' % sid
        schemas.validate(doc, 'maintenance-shared.schema.json', where)
        if doc.get('id') != sid:
            err('%s: id %r must match the file name' % (where, doc.get('id')))
        areas = [a.get('id') for a in doc.get('areas') or []]
        for x in sorted(set(a for a in areas if areas.count(a) > 1)):
            err('%s: duplicate area %s' % (where, x))
        tids = [t.get('id') for t in doc.get('tasks') or []]
        for x in sorted(set(i for i in tids if tids.count(i) > 1)):
            err('%s: duplicate task id %s' % (where, x))
        for t in doc.get('tasks') or []:
            check_task('%s: %s' % (where, t.get('id')), t, set(areas), doc.get('official_hosts') or [],
                       doc.get('community_hosts') or [], {}, True)
            if t.get('place'):
                warn('%s: task %s has a place, which is ignored: places belong to a printer. Set it in the printer\'s '
                     'include (place or places)' % (where, t.get('id')))
        for a in doc.get('areas') or []:
            if isinstance(a, dict) and a.get('place'):
                warn('%s: area %s has a place, which is ignored: places belong to a printer. To give it one, add an '
                     'area %s with a place to the printer\'s maintenance.json areas' % (where, a.get('id'), a.get('id')))
    _shared_cache[sid] = doc
    return doc


def check_shared_all(root, schemas):
    d = os.path.join(root, 'shared', 'maintenance')
    if os.path.isdir(d):
        for fn in sorted(os.listdir(d)):
            if fn.endswith('.json'):
                if not ID_PATTERN.match(fn[:-5]):
                    err('shared/maintenance/%s: file name must be an id (lowercase words joined by hyphens)' % fn)
                else:
                    load_shared(root, fn[:-5], schemas)


def check_maintenance(root, pid, pdir, cfg, procs, schemas, vendor):
    b = (cfg.get('content') or {}).get('maintenance')
    if not isinstance(b, dict) or not b.get('file'):
        return 0, set()
    try:
        doc = load(os.path.join(pdir, b['file']))
    except (OSError, ValueError) as e:
        err('%s: maintenance: %s' % (pid, e))
        return 0, set()
    where0 = '%s: %s' % (pid, b['file'])
    if not schemas.validate(doc, 'maintenance.schema.json', where0):
        return 0, set()
    official, community = hosts_of(cfg)
    areas = [a['id'] for a in doc['areas']]
    for x in sorted(set(a for a in areas if areas.count(a) > 1)):
        err('%s: duplicate area %s' % (where0, x))
    area_place = {}
    for a in doc['areas']:
        place_chain(('%s: area %s' % (where0, a['id']), a.get('place'), True), ('', a['id'], False))
        area_place.setdefault(a['id'], a.get('place'))
    seen, used_procs = {}, set()
    for t in doc['tasks']:
        place_chain(('%s: task %s' % (pid, t['id']), t.get('place'), True), ('', area_place.get(t.get('area')), False), ('', t.get('area'), False))
        check_task('%s: task %s' % (pid, t['id']), t, set(areas), official, community, procs, False)
        if t.get('procedure'):
            used_procs.add(t['procedure'])
        if vendor:
            for path, s in strings(t):
                hit = unquoted_vendor(s, *vendor)
                if hit:
                    err('%s: task %s %s: vendor message text outside quotation marks: %r' % (pid, t['id'], path, hit[:70]))
        seen.setdefault(t['id'], []).append('this printer')
    incl = [i['shared'] for i in doc['include']]
    for x in sorted(set(i for i in incl if incl.count(i) > 1)):
        err('%s: includes shared/maintenance/%s.json twice' % (where0, x))
    for inc in doc['include']:
        sid = inc['shared']
        sh = load_shared(root, sid, schemas)
        w = '%s: include %s' % (where0, sid)
        if sh is None:
            err('%s: shared/maintenance/%s.json is missing or broken' % (w, sid))
            continue
        tids = set(t.get('id') for t in sh.get('tasks') or [])
        skip = set(inc.get('skip') or [])
        for x in sorted(skip - tids):
            err('%s: skip names %s, which is not a task in that file' % (w, x))
        ip = inc.get('places') or {}
        for tid, ref in sorted(ip.items()):
            if tid not in tids or tid in skip:
                err('%s: places maps %s, which is not an included task' % (w, tid))
                place_ref('%s: places.%s' % (w, tid), ref)
        if inc.get('place') and all(t.get('id') in skip or t.get('id') in ip for t in sh.get('tasks') or []):
            place_ref(w, inc.get('place'))   # checked even when every task has its own entry
        for t in sh.get('tasks') or []:
            tid = t.get('id')
            if tid in skip:
                continue
            ref, rw = (ip[tid], '%s: places.%s' % (w, tid)) if tid in ip else (inc.get('place'), w)
            place_chain((rw, ref, True), ('', area_place.get(t.get('area')), False), ('', t.get('area'), False))
        for a in sh.get('areas') or []:
            if isinstance(a, dict) and a.get('id') not in area_place:
                place_ref('', a.get('id'), False)
        mp = inc.get('procedures') or {}
        for tid, pr in sorted(mp.items()):
            if tid not in tids or tid in skip:
                err('%s: procedures maps %s, which is not an included task' % (w, tid))
            k = procs.get(pr)
            if k is None:
                err('%s: procedures.%s names %r, which does not exist in this printer' % (w, tid, pr))
            elif k not in ('maintenance', 'fix'):
                err('%s: procedures.%s names %s, a %s walkthrough' % (w, tid, pr, k))
            used_procs.add(pr)
        for t in sh.get('tasks') or []:
            if t.get('id') in skip:
                continue
            seen.setdefault(t.get('id'), []).append('shared/maintenance/%s.json' % sid)
            if 'how' not in t and t.get('id') not in mp:
                err('%s: shared task %s has no how, so map it to a walkthrough in procedures (or skip it)' % (w, t.get('id')))
    for tid, origins in sorted(seen.items()):
        if len(origins) > 1:
            err('%s: maintenance task id %s comes from %s' % (pid, tid, ' and '.join(origins)))
    return len(seen), used_procs


def check_upgrades(root, pid, pdir, cfg, procs, schemas, vendor):
    b = (cfg.get('content') or {}).get('upgrades')
    if not isinstance(b, dict) or not b.get('file'):
        return 0, set()
    try:
        doc = load(os.path.join(pdir, b['file']))
    except (OSError, ValueError) as e:
        err('%s: upgrades: %s' % (pid, e))
        return 0, set()
    if not schemas.validate(doc, 'upgrades.schema.json', '%s: %s' % (pid, b['file'])):
        return 0, set()
    official, community = hosts_of(cfg)
    today = datetime.date.today().isoformat()
    ids = [u['id'] for u in doc['upgrades']]
    for x in sorted(set(i for i in ids if ids.count(i) > 1)):
        err('%s: duplicate upgrade id %s' % (pid, x))
    used = set()
    for u in doc['upgrades']:
        w = '%s: upgrade %s' % (pid, u['id'])
        place_chain((w, u.get('place'), True), ('', u.get('category'), False))
        labels = check_item_sources(w, u, official + list(u.get('part_maker_hosts') or []), community)
        pr = u.get('procedure')
        if pr is not None:
            used.add(pr)
            if procs.get(pr) is None:
                err('%s: procedure %r does not exist in this printer' % (w, pr))
            elif procs[pr] not in ('upgrade', 'fix'):
                err('%s: procedure %s is a %s walkthrough, not upgrade or fix' % (w, pr, procs[pr]))
        c = u.get('cost')
        if c:
            if c['min'] > c['max']:
                err('%s: cost min %s is above max %s' % (w, c['min'], c['max']))
            if c['as_of'] > today:
                err('%s: cost as_of %s is in the future' % (w, c['as_of']))
        r = u['reversible']
        if r['value'] and not (r.get('how') or '').strip():
            err('%s: reversible.value is true, so say how in reversible.how' % w)
        wa = u['warranty']
        if wa['status'] != 'check-with-maker':
            if not wa.get('src') or not (wa.get('text') or '').strip():
                err('%s: warranty %s needs text and src (only state what a source says; otherwise "check-with-maker")' % (w, wa['status']))
            elif all(labels.get(x) == 'inferred' for x in wa['src']):
                err('%s: warranty %s rests on inferred sources only; use "check-with-maker"' % (w, wa['status']))
        for i, part in enumerate(u['parts']):
            url = part.get('url', '')
            if url and AFFILIATE.search(url):
                err('%s: parts[%d] url looks like an affiliate, tracking or short link' % (w, i))
            if url and part['origin'] == 'official' and not host_in(url, official):
                err('%s: parts[%d] is "official" but %s is not on %s' % (w, i, url[:60], ', '.join(official)))
        if vendor:
            for path, s in strings(u):
                hit = unquoted_vendor(s, *vendor)
                if hit:
                    err('%s %s: vendor message text outside quotation marks: %r' % (w, path, hit[:70]))
    return len(ids), used


# nozzle-temperature sanity per base type (recommended value): a warning, not a rule
TYPE_NOZZLE = {'PLA': (180, 250), 'PETG': (210, 280), 'PET': (240, 300), 'TPU': (190, 260), 'ABS': (220, 300),
               'ASA': (220, 300), 'PC': (240, 320), 'PA': (240, 320), 'PVA': (180, 240), 'HIPS': (210, 260)}


def check_ranges(where, m, typ):
    """Temperature and speed blocks of a material or an override (only the blocks present)."""
    def rng(name, r, lo, hi):
        if not isinstance(r, dict):
            return
        a, b, rec = r.get('min'), r.get('max'), r.get('recommended')
        if a is None or b is None:
            return
        if a > b:
            err('%s: %s min %s is above max %s' % (where, name, a, b))
        if rec is not None and not (a <= rec <= b):
            err('%s: %s recommended %s is outside %s-%s' % (where, name, rec, a, b))
        if a < lo or b > hi:
            err('%s: %s %s-%s is outside the sane range %s-%s C' % (where, name, a, b, lo, hi))
    rng('nozzle_temp', m.get('nozzle_temp'), 150, 450)
    rng('bed_temp', m.get('bed_temp'), 0, 150)
    for i, p in enumerate(m.get('plates') or []):
        rng('plates[%d].bed_temp' % i, p.get('bed_temp'), 0, 150)
    ch = m.get('chamber') or {}
    if 'temp_min' in ch and 'temp_max' in ch and ch['temp_min'] > ch['temp_max']:
        err('%s: chamber temp_min is above temp_max' % where)
    co = m.get('cooling') or {}
    if 'fan_min_pct' in co and 'fan_max_pct' in co and co['fan_min_pct'] > co['fan_max_pct']:
        err('%s: cooling fan_min_pct is above fan_max_pct' % where)
    if isinstance(m.get('cooling'), dict) and not ({'fan_min_pct', 'fan_max_pct', 'note'} & set(co)):
        err('%s: cooling needs fan_min_pct, fan_max_pct or a note' % where)
    dr = m.get('drying') or {}
    if 'temp_max' in dr and dr['temp_max'] < dr.get('temp', 0):
        err('%s: drying temp_max is below temp' % where)
    nz = m.get('nozzle_temp') or {}
    if dr.get('temp') and nz.get('min') and dr['temp'] >= nz['min']:
        err('%s: drying temp %s is not below the nozzle minimum %s' % (where, dr['temp'], nz['min']))
    base = (typ or '').split('-')[0]
    if base in TYPE_NOZZLE and nz.get('recommended') is not None:
        lo, hi = TYPE_NOZZLE[base]
        if not lo <= nz['recommended'] <= hi:
            warn('%s: recommended nozzle %s C is unusual for %s (%s-%s); check the source' % (where, nz['recommended'], base, lo, hi))
    if '-CF' in (typ or '') or '-GF' in (typ or ''):
        if isinstance(m.get('nozzle'), dict) and not m['nozzle'].get('hardened_required'):
            warn('%s: %s is a filled type but nozzle.hardened_required is false; check the source' % (where, typ))


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


# slicer settings a material may export: an allow-list with a sane range per key (keep in step with
# schema/material.schema.json slicer.settings and SLICER_KEYS in engine/app.js). Anything else, and any key
# naming G-code, is rejected: the reader pastes the exported preset straight into their slicer.
SLICER_TEXT = {'filament_type': re.compile(r'^[A-Z][A-Z0-9+-]{0,15}$'),
               'filament_vendor': re.compile(r"^[A-Za-z0-9][A-Za-z0-9 .&'+-]{0,39}$")}
SLICER_BOOL = {'filament_soluble', 'filament_is_support'}
SLICER_NUM = {'nozzle_temperature': (150, 350), 'nozzle_temperature_initial_layer': (150, 350),
              'nozzle_temperature_range_low': (150, 350), 'nozzle_temperature_range_high': (150, 350),
              'chamber_temperatures': (0, 65), 'chamber_temperature': (0, 65),
              'fan_min_speed': (0, 100), 'fan_max_speed': (0, 100), 'overhang_fan_speed': (0, 100),
              'additional_cooling_fan_speed': (0, 100), 'close_fan_the_first_x_layers': (0, 20),
              'fan_cooling_layer_time': (0, 300), 'slow_down_layer_time': (0, 60), 'slow_down_min_speed': (0, 100),
              'filament_max_volumetric_speed': (0.5, 100), 'filament_flow_ratio': (0.8, 1.2),
              'filament_density': (0.5, 3), 'filament_diameter': (1.6, 3.0), 'filament_cost': (0, 1000),
              'temperature_vitrification': (0, 300)}
SLICER_PLATE = re.compile(r'^(cool|eng|hot|textured|textured_cool|supertack)_plate_temp(_initial_layer)?$')


def slicer_key_problem(k, v):
    """None when key k with value v may be exported, else why not."""
    if 'gcode' in k:
        return 'G-code settings are never exported'
    vs = v if isinstance(v, list) else [v]
    if isinstance(v, list) and not 1 <= len(v) <= 4:
        return 'give 1-4 values'
    if k in SLICER_TEXT:
        bad = [x for x in vs if not isinstance(x, str) or not SLICER_TEXT[k].match(x)]
        return 'value %r is not allowed' % bad[0] if bad else None
    if k in SLICER_BOOL:
        bad = [x for x in vs if x not in (True, False, 0, 1, '0', '1')]
        return 'value %r is not a boolean' % bad[0] if bad else None
    rng = (0, 130) if SLICER_PLATE.match(k) else SLICER_NUM.get(k)
    if rng is None:
        return 'not on the allow-list of exportable settings'
    for x in vs:
        n = None if isinstance(x, bool) else num(x)
        if n is None or not rng[0] <= n <= rng[1]:
            return 'value %r is outside %s-%s' % (x, rng[0], rng[1])
    return None


def check_slicer(where, settings, nozzle, bed, typ):
    for k, v in sorted((settings or {}).items()):
        why = slicer_key_problem(k, v)
        if why:
            err('%s: slicer setting %s: %s' % (where, k, why))
            continue
        vals = [num(x) for x in (v if isinstance(v, list) else [v])]
        if k in ('nozzle_temperature', 'nozzle_temperature_initial_layer') and nozzle:
            for x in vals:
                if x is not None and not (nozzle['min'] <= x <= nozzle['max']):
                    err('%s: slicer %s %s is outside nozzle_temp %s-%s' % (where, k, x, nozzle['min'], nozzle['max']))
        if re.search(r'_plate_temp(_initial_layer)?$', k):
            hi = bed['max'] if bed else 150     # 0 means "this plate is not supported" in the slicers
            for x in vals:
                if x is not None and not 0 <= x <= hi:
                    err('%s: slicer %s %s is outside 0-%s C' % (where, k, x, hi))
        if k == 'filament_max_volumetric_speed':
            for x in vals:
                if x is not None and not (0.5 <= x <= 100):
                    err('%s: slicer %s %s is outside 0.5-100 mm3/s' % (where, k, x))
        if k == 'filament_type':
            for x in (v if isinstance(v, list) else [v]):
                if typ and str(x).split('-')[0] != typ.split('-')[0]:
                    warn('%s: slicer filament_type %r does not match type %s' % (where, x, typ))


def load_materials(root, schemas, all_official, all_community):
    """materials/index.json and every materials/<id>.json. Returns ({id: material that passed its schema},
    {brand id: brand}, {every id listed in the index})."""
    d = os.path.join(root, 'materials')
    if not os.path.isdir(d):
        return {}, {}, set()
    try:
        idx = load(os.path.join(d, 'index.json'))
    except (OSError, ValueError) as e:
        err('materials/index.json: %s' % e)
        return {}, {}, set()
    if not schemas.validate(idx, 'materials-index.schema.json', 'materials/index.json'):
        return {}, {}, set()
    brands = {b['id']: b for b in idx['brands']}
    types = set(t['id'] for t in idx['types'])
    for what, lst in (('brand', [b['id'] for b in idx['brands']]), ('type', [t['id'] for t in idx['types']]),
                      ('material', [m['id'] for m in idx['materials']])):
        for x in sorted(set(i for i in lst if lst.count(i) > 1)):
            err('materials/index.json: duplicate %s %s' % (what, x))
    if 'generic' not in brands:
        err('materials/index.json: brands needs the "generic" brand')
    listed = set()
    mats = {}
    for e in idx['materials']:
        w = 'materials/%s' % e['file']
        listed.add(e['file'])
        if e['file'] != e['id'] + '.json':
            err('materials/index.json: %s: file must be %s.json' % (e['id'], e['id']))
        try:
            m = load(os.path.join(d, e['file']))
        except (OSError, ValueError) as ex:
            err('%s: %s' % (w, ex))
            continue
        if not schemas.validate(m, 'material.schema.json', w):
            continue
        mats[m['id']] = m
        for k in ('id', 'kind', 'type', 'brand', 'name'):
            if m.get(k) != e.get(k):
                err('%s: %s %r differs from materials/index.json %r' % (w, k, m.get(k), e.get(k)))
        if m['type'] not in types:
            err('%s: type %s is not in materials/index.json types' % (w, m['type']))
        b = brands.get(m['brand'])
        if b is None:
            err('%s: brand %s is not in materials/index.json brands' % (w, m['brand']))
            b = {}
        if (m['kind'] == 'generic') != (m['brand'] == 'generic'):
            err('%s: kind generic goes with brand generic, and only with it' % w)
        if m.get('product_url') and not host_in(m['product_url'], b.get('official_hosts') or []):
            err('%s: product_url is not on the brand\'s official hosts' % w)
        if m.get('product_url') and AFFILIATE.search(m['product_url']):
            err('%s: product_url looks like an affiliate, tracking or short link; link the plain page' % w)
        check_item_sources(w, m, list(b.get('official_hosts') or []) + all_official,
                           list(b.get('community_hosts') or []) + all_community)
        check_ranges(w, m, m['type'])
        check_slicer(w, (m.get('slicer') or {}).get('settings'), m['nozzle_temp'], m['bed_temp'], m['type'])
        if (m.get('slicer') or {}).get('compatible_printers'):
            err('%s: slicer.compatible_printers belongs in a printer\'s materials.json override' % w)
    for fn in sorted(os.listdir(d)):
        if fn.endswith('.json') and fn != 'index.json' and fn not in listed:
            err('materials/%s is not listed in materials/index.json' % fn)
        elif not fn.endswith('.json') and fn.lower() not in ('readme.md',):
            err('materials/%s: only <id>.json files, index.json and README.md belong here' % fn)
    return mats, brands, set(m['id'] for m in idx['materials'])


def check_printer_materials(root, pid, pdir, cfg, schemas, mats, brands, known):
    b = (cfg.get('content') or {}).get('materials')
    if not isinstance(b, dict) or not b.get('file'):
        return 0
    w0 = '%s: %s' % (pid, b['file'])
    try:
        doc = load(os.path.join(pdir, b['file']))
    except (OSError, ValueError) as e:
        err('%s: %s' % (w0, e))
        return 0
    if not schemas.validate(doc, 'printer-materials.schema.json', w0):
        return 0
    if isinstance(doc['show'], list):
        for x in doc['show']:
            if x not in known:
                err('%s: show names unknown material %s' % (w0, x))
        if doc.get('hide'):
            err('%s: hide only goes with show "all"' % w0)
    for x in doc.get('hide') or []:
        if x not in known:
            err('%s: hide names unknown material %s' % (w0, x))
    official, community = hosts_of(cfg)
    seen = set()
    for o in doc['overrides']:
        mid = o['material']
        w = '%s: override %s' % (w0, mid)
        if mid in seen:
            err('%s: two overrides for the same material' % w)
        seen.add(mid)
        m = mats.get(mid)
        if m is None:
            if mid not in known:
                err('%s: no material %s in materials/index.json' % (w, mid))
            continue     # listed but broken: its own errors are reported
        if len(set(o) - {'material', 'sources'}) == 0:
            err('%s: changes nothing' % w)
        br = brands.get(m['brand']) or {}
        check_item_sources(w, o, official + list(br.get('official_hosts') or []), community + list(br.get('community_hosts') or []))
        check_ranges(w, o, m['type'])
        sl = o.get('slicer') or {}
        check_slicer(w, dict((m.get('slicer') or {}).get('settings') or {}, **(sl.get('settings') or {})),
                     o.get('nozzle_temp') or m['nozzle_temp'], o.get('bed_temp') or m['bed_temp'], m['type'])
    return len(doc['overrides'])


def check_sections(root, pid, pdir, cfg, procs, schemas):
    kinds = {p.get('id'): p.get('kind', 'fix') for p in procs}
    msgs = (cfg.get('codes') or {}).get('messages') or {}
    vendor = None
    if msgs.get('file'):
        vendor = hms_grams(message_texts(os.path.join(pdir, msgs['file']), msgs.get('parser')))
    nt, used_m = check_maintenance(root, pid, pdir, cfg, kinds, schemas, vendor)
    nu, used_u = check_upgrades(root, pid, pdir, cfg, kinds, schemas, vendor)
    for p in procs:
        k = p.get('kind', 'fix')
        if k == 'maintenance' and p.get('id') not in used_m:
            warn('%s: maintenance walkthrough %s is not used by any task' % (pid, p.get('id')))
        if k == 'upgrade' and p.get('id') not in used_u:
            warn('%s: upgrade walkthrough %s is not used by any upgrade' % (pid, p.get('id')))
    nm = check_printer_materials(root, pid, pdir, cfg, schemas, *MATERIALS)
    return nt, nu, nm


MATERIALS = ({}, {}, set())   # filled in main(): (materials by id, brands by id, ids in materials/index.json)


# ------------------------------------------------------------------ 5/6. files: hosts, images, privacy
TEXT_EXT = {'.html', '.js', '.css', '.json', '.md', '.txt', '.py', '.yml', '.yaml', ''}
IMG_EXT = {'.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif', '.bmp', '.ico'}
GENERIC_HOST_RES = [
    (re.compile(r'<img[^>]+src=["\']?https?://', re.I), 'remote <img>'),
    (re.compile(r'<script[^>]+src=["\']?(https?:)?//', re.I), 'external script'),
    (re.compile(r'<iframe', re.I), 'iframe'),
]
PRIV_RES = [
    (re.compile(r'\b(?:0[0-9A-Z]{2}|22E)[0-9A-Z]{2}[A-Z]{1,2}\d{9}\b'), 'printer-serial-like string'),
    (re.compile(r'192\.168\.\d'), 'private IP address'),
    (re.compile(r'\b(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b'), 'private IP address'),
    (re.compile(r'access[ _-]?code\W{0,12}(?:is\W{0,3})?\d{6,10}\b', re.I), 'access code value'),
    (re.compile(r'/home/[A-Za-z]|-home-[A-Za-z]|/Users/[A-Za-z]|/tmp/claude|C:\\Users\\', re.I), 'local path'),
    (re.compile(r'\b[A-Za-z0-9._%+-]+@(?!example\.(?:com|org|net)\b)(?!users\.noreply\.github\.com\b)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b'), 'e-mail address'),
    (re.compile(r'\bsession_[A-Za-z0-9]{12,}\b|claude\.ai/code/session'), 'session id'),
]
WORD_RES = [(re.compile(r'\bClaude\b'), 'the word "Claude"')]
IMG_DIRS = re.compile(r'^(docs/img/|printers/[a-z0-9_-]+/photos/)')


def walk(root):
    for dp, dns, fns in os.walk(root):
        dns[:] = [d for d in dns if d not in SKIP_DIRS]
        for fn in fns:
            full = os.path.join(dp, fn)
            yield os.path.relpath(full, root).replace(os.sep, '/'), full


def check_files(root, host_res, exceptions):
    for rel, full in walk(root):
        ext = os.path.splitext(rel)[1].lower()
        if ext in IMG_EXT and not IMG_DIRS.match(rel):
            err('%s: image file outside docs/img/ or printers/<id>/photos/' % rel)
        if ext in IMG_EXT:
            for problem in image_metadata(full):
                err('%s: %s (strip it: re-save the pixels only, see CONTRIBUTING.md)' % (rel, problem))
        if ext not in TEXT_EXT or rel.endswith('.pyc'):
            continue
        try:
            txt = open(full, encoding='utf-8').read()
        except (UnicodeDecodeError, OSError):
            continue
        exc = exceptions.get(rel, '')
        if exc == 'all':
            continue
        if exc == 'regex-lines':
            # blank out the lines that define a pattern, keep the line count
            txt = '\n'.join('' if 're.compile(' in ln else ln for ln in txt.split('\n'))
        if exc != 'hosts-words':
            for rx, what in host_res:
                if rel.startswith('engine/vendor/') and what in ('external script', 'remote <img>'):
                    continue
                for m in rx.finditer(txt):
                    err('%s:%d: %s (%s)' % (rel, txt.count('\n', 0, m.start()) + 1, what, m.group(0)[:60]))
        for rx, what in PRIV_RES:
            if rel.startswith('engine/vendor/') and what in ('private IP address', 'e-mail address'):
                continue    # minified third-party code: numbers and @-strings that are not addresses
            for m in rx.finditer(txt):
                err('%s:%d: %s (%s)' % (rel, txt.count('\n', 0, m.start()) + 1, what, m.group(0)[:40]))
        if exc not in ('privacy-words', 'hosts-words'):
            for rx, what in WORD_RES:
                for m in rx.finditer(txt):
                    err('%s:%d: %s' % (rel, txt.count('\n', 0, m.start()) + 1, what))


# ------------------------------------------------------------------ 7. wordmarks in model text
def js_strings(src):
    """String literals of a JS file with comments removed (good enough for our hand-written modules)."""
    out, i, n = [], 0, len(src)
    while i < n:
        c = src[i]
        if src.startswith('//', i):
            j = src.find('\n', i)
            i = n if j < 0 else j
        elif src.startswith('/*', i):
            j = src.find('*/', i + 2)
            i = n if j < 0 else j + 2
        elif c in '\'"`':
            j = i + 1
            while j < n and src[j] != c:
                j += 2 if src[j] == '\\' else 1
            out.append((src.count('\n', 0, i) + 1, src[i + 1:j]))
            i = j + 1
        elif c == '/' and re.match(r'[=(,:;!&|?{}\[\n]\s*$', src[max(0, i - 20):i][-3:] or '\n'):
            j = i + 1     # regex literal
            while j < n and src[j] not in '/\n':
                j += 2 if src[j] == '\\' else 1
            i = j + 1
        else:
            i += 1
    return out


# ------------------------------------------------------------------ site and printer list
def check_site(root, schemas):
    try:
        site = load(os.path.join(root, 'site.json'))
        index = load(os.path.join(root, 'printers', 'index.json'))
    except (OSError, ValueError) as e:
        err(str(e))
        return {}, []
    schemas.validate(site, 'site.schema.json', 'site.json')
    schemas.validate(index, 'printers-index.schema.json', 'printers/index.json')
    entries = index.get('printers', [])
    ids = [p.get('id') for p in entries]
    for p in entries:
        pid = p.get('id', '')
        if not ID_PATTERN.match(pid) or pid in RESERVED_IDS or re.match(r'^[pfc]-', pid):
            err('printers/index.json: id %r must be lowercase words joined by single hyphens, not a reserved word %s and not start with p-, f- or c-'
                % (pid, sorted(RESERVED_IDS)))
        if ids.count(pid) > 1:
            err('printers/index.json: duplicate id %s' % pid)
        if p.get('path') != 'printers/%s/' % pid:
            err('printers/index.json: %s path must be printers/%s/' % (pid, pid))
    for k in ('default_printer', 'legacy_routes_printer'):
        if site.get(k) and site[k] not in ids:
            err('site.json %s %r is not in printers/index.json' % (k, site[k]))
    return site, entries


def check_printer(root, pid, pdir, entry, schemas, a):
    try:
        cfg = load(os.path.join(pdir, 'printer.json'))
    except (OSError, ValueError) as e:
        err('%s: printer.json: %s' % (pid, e))
        return None
    schemas.validate(cfg, 'printer.schema.json', '%s printer.json' % pid)
    if entry is not None:
        if cfg.get('id') != pid:
            err('%s: printer.json id %r does not match its folder and printers/index.json' % (pid, cfg.get('id')))
        for k in ('name', 'maker', 'status'):
            if entry.get(k) != cfg.get(k):
                err('%s: printers/index.json %s %r differs from printer.json %r' % (pid, k, entry.get(k), cfg.get(k)))
    has_model = bool((cfg.get('model') or {}).get('scripts'))
    if cfg.get('status') == 'complete' and not has_model:
        err('%s: status "complete" needs model.scripts; use "text-only" for a printer without a 3D model' % pid)
    if cfg.get('status') == 'text-only' and has_model:
        err('%s: status "text-only" but printer.json lists model scripts' % pid)
    check_printer_files(root, pid, pdir, cfg)
    del PLACE_REFS[:]
    merged = None
    if has_model and len(proc_files(cfg)) > 1:
        merged, _ = load_procs(pdir, cfg, pid, None)
    reg = registry(root, pdir, pid, cfg, merged) if has_model else None
    if has_model and reg is None:
        return cfg
    S = Specs(reg, cfg) if reg else None
    procs, fams = check_content(root, pid, pdir, cfg, reg, S, schemas)
    check_codes(root, pid, pdir, cfg, fams, procs, schemas)
    if reg:
        check_model(root, pid, pdir, cfg, reg)
    sec = check_sections(root, pid, pdir, cfg, procs, schemas)
    check_place_refs(pid, cfg, has_model)
    nsteps = sum(len(p.get('steps', [])) for p in procs)
    print('validate: %s: %d procedures, %d steps, %d families, %d maintenance tasks, %d upgrades, %d material overrides; %s' % (
        pid, len(procs), nsteps, len(fams), sec[0], sec[1], sec[2],
        ('registry: ' + ', '.join('%s %d parts/%d anchors' % (k, len(v['parts']), len(v['anchors'])) for k, v in reg['modules'].items() if v))
        if reg else 'text-only (no 3D model)'))
    return cfg


def check_vibe(root):
    """media/vibe/tracks.json: the Vibe room's tracks (engine/vibe.js). A listed file that isn't there is a warning."""
    path = os.path.join(root, 'media', 'vibe', 'tracks.json')
    if not os.path.exists(path):
        return
    try:
        doc = json.load(open(path, encoding='utf-8'))
    except ValueError as e:
        err('media/vibe/tracks.json: %s' % e)
        return
    moods = {'deep', 'moon', 'drive', 'rise', 'day'}
    seen = set()
    for i, t in enumerate(doc.get('tracks') or []):
        where = 'media/vibe/tracks.json track %d' % (i + 1)
        if not isinstance(t, dict) or not t.get('title') or not t.get('file'):
            err(where + ': needs a title and a file')
            continue
        if not re.match(r'^[a-z0-9][a-z0-9-]*\.(mp3|m4a|ogg|opus)$', t['file']):
            err(where + ': file %r must be a plain lowercase name ending .mp3, .m4a, .ogg or .opus' % t['file'])
        elif not os.path.exists(os.path.join(root, 'media', 'vibe', t['file'])):
            warn(where + ': %s is not in media/vibe/ yet' % t['file'])
        if t.get('mood') and t['mood'] not in moods:
            err(where + ': mood must be one of ' + ', '.join(sorted(moods)))
        if t.get('id') in seen:
            err(where + ': id %r is used twice' % t.get('id'))
        seen.add(t.get('id'))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--root', default=os.path.dirname(HERE))
    ap.add_argument('--printer', help='check only this printer folder (printers/<id>); file scans still cover the whole tree')
    ap.add_argument('--warn', action='store_true')
    a = ap.parse_args()
    root = os.path.abspath(a.root)
    schemas = Schemas(root)
    site, entries = check_site(root, schemas)
    todo = [(p['id'], os.path.join(root, 'printers', p['id']), p) for p in entries]
    # the skeleton contributors copy must stay valid too (it is not listed, so it is not published)
    if os.path.isdir(os.path.join(root, 'printers', '_template')):
        todo.append(('_template', os.path.join(root, 'printers', '_template'), None))
    listed = set(p['id'] for p in entries) | {'_template'}
    for d in sorted(os.listdir(os.path.join(root, 'printers'))):
        if os.path.isdir(os.path.join(root, 'printers', d)) and d not in listed:
            err('printers/%s is not listed in printers/index.json' % d)
    if a.printer:
        todo = [t for t in todo if t[0] == a.printer]
        if not todo:
            sys.exit('validate: no printer %r' % a.printer)
    host_res = list(GENERIC_HOST_RES)
    exceptions = dict(EXCEPTIONS)
    all_hosts = []
    every = [(p['id'], os.path.join(root, 'printers', p['id'])) for p in entries] + [('_template', os.path.join(root, 'printers', '_template'))]
    for pid, pdir in every:
        try:
            cfg = load(os.path.join(pdir, 'printer.json'))
        except (OSError, ValueError):
            continue
        for h in (cfg.get('sources') or {}).get('forbidden_hosts', []):
            if h not in all_hosts:
                all_hosts.append(h)
        mf = ((cfg.get('codes') or {}).get('messages') or {}).get('file')
        if mf:
            exceptions[os.path.relpath(os.path.join(pdir, mf), root).replace(os.sep, '/')] = 'privacy-words'
    all_official, all_community = [], []
    for pid, pdir in every:
        if pid == '_template':
            continue     # its example.com hosts are placeholders
        try:
            o, c = hosts_of(load(os.path.join(pdir, 'printer.json')))
        except (OSError, ValueError):
            continue
        all_official += [h for h in o if h not in all_official]
        all_community += [h for h in c if h not in all_community]
    global MATERIALS
    MATERIALS = load_materials(root, schemas, all_official, all_community)
    for b in MATERIALS[1].values():
        for h in b.get('forbidden_hosts') or []:
            if h not in all_hosts:
                all_hosts.append(h)
    check_shared_all(root, schemas)
    for h in all_hosts:
        try:
            host_res.append((re.compile(h, re.I), 'forbidden vendor host or image URL'))
        except re.error as e:
            err('printer.json sources.forbidden_hosts %r: %s' % (h, e))
    for pid, pdir, entry in todo:
        check_printer(root, pid, pdir, entry, schemas, a)
    check_files(root, host_res, exceptions)
    bc = subprocess.run([sys.executable, '-I', os.path.join(root, 'tools', 'build_codes.py'), '--check', '--quiet', '--root', root] +
                        (['--printer', a.printer] if a.printer and a.printer != '_template' else []),
                        capture_output=True, text=True)
    if bc.returncode != 0:
        err('build_codes.py --check: ' + (bc.stdout + bc.stderr).strip()[-500:])
    # the prints the printer models print (engine/prints/, tools/check_prints.js) and the Vibe room's music
    cp = subprocess.run(['node', os.path.join(root, 'tools', 'check_prints.js'), root], capture_output=True, text=True)
    if cp.returncode != 0:
        for line in (cp.stdout + cp.stderr).strip().splitlines():
            if line.startswith('ERROR'):
                err('check_prints.js: ' + line[6:])
        if not any(l.startswith('ERROR') for l in (cp.stdout + cp.stderr).splitlines()):
            err('check_prints.js failed: ' + (cp.stdout + cp.stderr).strip()[-300:])
    check_vibe(root)
    # z-fighting: faces of different meshes in (nearly) the same plane, overlapping, flicker as the camera moves
    if os.path.isfile(os.path.join(root, 'printers', 'bambu-p2s', 'printer.json')):
        fc = subprocess.run(['node', os.path.join(root, 'tools', 'find_coplanar.js'), root], capture_output=True, text=True)
        if fc.returncode != 0:
            err('find_coplanar.js failed: ' + (fc.stdout + fc.stderr).strip()[-300:])
        else:
            for line in fc.stdout.strip().splitlines()[:20]:
                err('coplanar overlapping faces (z-fighting): ' + ' '.join(line.split()))
    ph = subprocess.run([sys.executable, '-I', os.path.join(root, 'tools', 'prerender_home.py'), '--check', '--root', root],
                        capture_output=True, text=True)
    if ph.returncode != 0:
        err('prerender_home.py --check: ' + (ph.stdout + ph.stderr).strip()[-500:])
    if a.warn:
        for w in warnings:
            print('warning: ' + w)
    for e in errors:
        print('ERROR: ' + e)
    print('validate: %d errors, %d warnings%s' % (len(errors), len(warnings), '' if a.warn else ' (--warn to list)'))
    return 1 if errors else 0


if __name__ == '__main__':
    sys.exit(main())
