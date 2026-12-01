#!/usr/bin/env python3
"""Build the error-code index and the fix-family list for one printer folder.

    python3 -I tools/build_codes.py --printer bambu-p2s              write the printer's code index and families
    python3 -I tools/build_codes.py --printer bambu-p2s --check      exit 1 if the files on disk are out of date
    python3 -I tools/build_codes.py --printer bambu-p2s --unmatched  list message templates nothing classifies
    python3 -I tools/build_codes.py --printer bambu-p2s --explain 0700-2000-0002-0009

Only printers whose printer.json has a "build": {"codes": {...}} section use this script; a printer that writes
its families.json and code-index.json by hand doesn't need it. It reads Bambu-style HMS tables (lists of
{ecode, intro}); a printer with another message format needs its own build step (or a hand-written index).

Options: --root DIR (the repository, default: the folder above tools/), --printer ID (default: every printer
that has a build section), --quiet.

Inputs, relative to the printer folder (paths from printer.json):
  codes.messages.file          the maker's message table (here Bambu Studio's AGPL-3.0 HMS table). Read only.
  codes.messages.source_file   SOURCE.md with the pinned SHA-256; the build stops if the table was edited.
  build.codes.taxonomy         the fix-family taxonomy: regex patterns and priorities (build input, not shipped).
  build.codes.overrides        reviewed classifications, extra families and reader-facing family text.
  build.codes.links            reviewed official link per code. Every URL must also be cited in procedures.json.
  content.procedures           procedures (their family and typical_codes).
Outputs, relative to the printer folder:
  codes.index         [{"c": code, "f": familyId, "u": officialUrl or ""}]. No message text goes in it.
  content.families    [{id, title, subsystem, place?, description, procedures, applies, official_urls}]
                      (place: the taxonomy family's place in printer.json model.places, for its 3D figure)

How a code gets its family (first rule that applies wins):
  1. overrides.codes[code]          one code (used for codes with an empty message)
  2. overrides.modules[]            a regex on the code (a whole module, for example AMS lite 12xx)
  3. overrides.templates[code]      every code with the same normalised message template as that example code
  4. taxonomy patterns              families in priority order, patterns in list order, case-insensitive
The template is the message with "AMS A".."AMS H" -> "AMS X", "AMS-HT A".."H" -> "AMS-HT X",
"slot 1".."4" / "Slot 1".."4" -> "slot N" and a bare "A1".."H4" -> "XN" (the normalisation used for the taxonomy).

How a code gets its official link: build.codes.links[code], or "" (the app then links the maker's generic
lookup page from printer.json codes.lookup). There is deliberately no automatic link discovery: links are
added by hand, one reviewed page at a time, and only pages a procedure cites.
"""
import argparse
import collections
import hashlib
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ROOT = os.path.dirname(HERE)

# Set per printer by configure() from printer.json; all relative to the printer folder.
HMS_FILE = SOURCE_NOTE = FAMILIES_RAW = PROCEDURES_RAW = OVERRIDES = LINKS = OUT_INDEX = OUT_FAMILIES = None


class BuildError(Exception):
    pass


def configure(printer_dir):
    """Read the printer's paths from its printer.json; returns False when it has no build.codes section."""
    global HMS_FILE, SOURCE_NOTE, FAMILIES_RAW, PROCEDURES_RAW, OVERRIDES, LINKS, OUT_INDEX, OUT_FAMILIES
    with open(os.path.join(printer_dir, 'printer.json'), encoding='utf-8') as f:
        cfg = json.load(f)
    b = (cfg.get('build') or {}).get('codes')
    if not b:
        return False
    codes = cfg.get('codes') or {}
    msgs = codes.get('messages') or {}
    HMS_FILE, SOURCE_NOTE = msgs['file'], msgs['source_file']
    FAMILIES_RAW, OVERRIDES, LINKS = b['taxonomy'], b['overrides'], b['links']
    PROCEDURES_RAW = cfg['content']['procedures']
    OUT_INDEX, OUT_FAMILIES = codes['index'], cfg['content']['families']
    return True


def printers_with_build(root):
    with open(os.path.join(root, 'printers', 'index.json'), encoding='utf-8') as f:
        idx = json.load(f)
    out = []
    for p in idx.get('printers', []):
        d = os.path.join(root, p['path'])
        with open(os.path.join(d, 'printer.json'), encoding='utf-8') as f:
            if (json.load(f).get('build') or {}).get('codes'):
                out.append(p['id'])
    return out


def load_json(root, rel):
    path = os.path.join(root, rel)
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except FileNotFoundError:
        raise BuildError('missing input: %s' % rel)
    except json.JSONDecodeError as e:
        raise BuildError('%s is not valid JSON: %s' % (rel, e))


def hexcode(s):
    """Normalise a code as typed: keep hex digits only, uppercase."""
    return re.sub(r'[^0-9A-F]', '', str(s).upper())


def dashed(code):
    return '-'.join(code[i:i + 4] for i in range(0, len(code), 4))


def template(text):
    s = re.sub(r'\bAMS-HT [A-H]\b', 'AMS-HT X', text)
    s = re.sub(r'\bAMS [A-H]\b', 'AMS X', s)
    s = re.sub(r'\b[Ss]lot [1-4]\b', 'slot N', s)
    s = re.sub(r'\b[A-H][1-4]\b', 'XN', s)
    return s


def unit_a(code):
    """AMS unit B-H -> A: 0701-0707 -> 0700, 1801-1807 -> 1800 (other modules unchanged)."""
    mod = code[:4]
    if re.fullmatch(r'070[1-7]', mod):
        return '0700' + code[4:]
    if re.fullmatch(r'180[1-7]', mod):
        return '1800' + code[4:]
    return code


# ---------------------------------------------------------------- inputs

def check_source_note(root):
    """The AGPL table must stay byte-identical to the pinned download recorded in SOURCE.md."""
    try:
        note = open(os.path.join(root, SOURCE_NOTE), encoding='utf-8').read()
    except FileNotFoundError:
        raise BuildError('missing %s' % SOURCE_NOTE)
    m = re.search(r'SHA-256\s*\|\s*`([0-9a-f]{64})`', note)
    if not m:
        raise BuildError('%s has no SHA-256 line' % SOURCE_NOTE)
    with open(os.path.join(root, HMS_FILE), 'rb') as f:
        digest = hashlib.sha256(f.read()).hexdigest()
    if digest != m.group(1):
        raise BuildError('%s does not match the SHA-256 in %s. Keep the file unmodified, or update SOURCE.md '
                         'after downloading a new pinned version.' % (HMS_FILE, SOURCE_NOTE))


def load_codes(root):
    data = load_json(root, HMS_FILE).get('data', {})
    rows = []
    for kind, length in (('device_hms', 16), ('device_error', 8)):
        block = data.get(kind, {})
        for item in block.get('en', []):
            code = hexcode(item.get('ecode', ''))
            if len(code) != length:
                raise BuildError('%s code %r is not %d hex digits' % (kind, item.get('ecode'), length))
            rows.append({'kind': kind, 'code': code, 'text': item.get('intro') or ''})
    seen = collections.Counter(r['code'] for r in rows)
    dups = [c for c, n in seen.items() if n > 1]
    if dups:
        raise BuildError('duplicate codes in %s: %s' % (HMS_FILE, ', '.join(sorted(dups)[:10])))
    if not rows:
        raise BuildError('no codes found in %s' % HMS_FILE)
    return rows


def load_families(root, overrides):
    raw = load_json(root, FAMILIES_RAW)
    fams = raw['families'] if isinstance(raw, dict) else raw
    fams = sorted(fams, key=lambda f: f['priority'])
    ids = [f['id'] for f in fams]
    extra = overrides.get('extra_families', [])
    ids += [f['id'] for f in extra]
    dup = [i for i, n in collections.Counter(ids).items() if n > 1]
    if dup:
        raise BuildError('duplicate family ids: %s' % ', '.join(dup))
    compiled = []
    for f in fams:
        regs = []
        for p in f.get('patterns', []):
            try:
                regs.append((p, re.compile(p, re.I)))
            except re.error as e:
                raise BuildError('family %s: bad pattern %r: %s' % (f['id'], p, e))
        compiled.append((f['id'], regs))
    return fams, extra, compiled


def cited_urls(procs):
    """Every https URL a procedure cites: its sources[] and its steps' source labels."""
    out = set()
    for p in procs:
        for src in p.get('sources', []) or []:
            if src.get('url'):
                out.add(src['url'])
        for st in p.get('steps', []) or []:
            out.update(re.findall(r'https://[^\s"\'<>)]+', st.get('source', '') or ''))
    return out


def load_links(root, procs):
    """Reviewed code -> official page links. Each one must be a page some procedure cites."""
    raw = load_json(root, LINKS)
    links = {hexcode(c): u for c, u in (raw.get('links', raw) if isinstance(raw, dict) else {}).items() if not c.startswith('_')}
    cited = cited_urls(procs)
    problems = ['%s: link for %s is not cited by any procedure: %s' % (LINKS, dashed(c), u)
                for c, u in sorted(links.items()) if u not in cited]
    return links, problems


# ---------------------------------------------------------------- build

def classify(code, tmpl, overrides, compiled, module_rules):
    o = overrides.get('codes', {}).get(code)
    if o:
        return o['f'], 'code override'
    for rx, rule in module_rules:
        if rx.search(code):
            return rule['f'], 'module rule %s' % rule['match']
    o = overrides.get('templates', {}).get(tmpl)
    if o:
        return o['f'], 'template override'
    for fid, regs in compiled:
        for p, r in regs:
            if r.search(tmpl):
                return fid, 'pattern %r' % p
    return None, 'unmatched'


def official_url(code, links):
    if code in links:
        return links[code], 'reviewed link'
    return '', 'no page (generic index)'


def build(root, procedures_rel):
    check_source_note(root)
    overrides = load_json(root, OVERRIDES)
    rows = load_codes(root)
    # manual_overrides.templates is keyed by an example code (no Bambu text in our files); the message
    # template comes from the AGPL table here, at build time
    tmpl_of = {r['code']: template(r['text']) for r in rows}
    by_text, missing_eg = {}, []
    for code, e in overrides.get('templates', {}).items():
        t = tmpl_of.get(hexcode(code))
        if t is None:
            missing_eg.append(code)
        else:
            by_text[t] = e
    overrides['templates'] = by_text
    fams, extra, compiled = load_families(root, overrides)
    family_ids = {f['id'] for f in fams} | {f['id'] for f in extra}
    procs = []
    # content.procedures may be one file or a list of files (fixes first); merge them into one list
    for rel in ([procedures_rel] if isinstance(procedures_rel, str) else procedures_rel):
        part = load_json(root, rel)
        if isinstance(part, dict):
            part = part.get('procedures', [])
        procs.extend(part)
    # only fixes have a family and error codes; maintenance and upgrade walkthroughs are left out
    procs = [p for p in procs if p.get('kind', 'fix') == 'fix']
    links, link_problems = load_links(root, procs)

    problems = link_problems + ['manual_overrides.templates: example code %s is not in the Bambu Studio table' % c for c in missing_eg]
    module_rules = []
    for rule in overrides.get('modules', []):
        module_rules.append((re.compile(rule['match']), rule))
    for where, entries in (('codes', overrides.get('codes', {}).values()),
                           ('templates', overrides.get('templates', {}).values()),
                           ('modules', overrides.get('modules', []))):
        for e in entries:
            if e.get('f') not in family_ids:
                problems.append('manual_overrides.%s uses unknown family %r' % (where, e.get('f')))
    for fid in overrides.get('family_text', {}):
        if fid not in family_ids:
            problems.append('manual_overrides.family_text names unknown family %r' % fid)

    index, detail, unmatched = [], {}, collections.defaultdict(list)
    for r in rows:
        tmpl = template(r['text'])
        fid, how = classify(r['code'], tmpl, overrides, compiled, module_rules)
        url, why = official_url(r['code'], links)
        if fid is None:
            unmatched[tmpl].append(r['code'])
        index.append({'c': r['code'], 'f': fid, 'u': url})
        detail[r['code']] = {'kind': r['kind'], 'template': tmpl, 'family_rule': how, 'url_rule': why}
    if unmatched and not problems:
        problems.append('%d message templates (%d codes) match no family; run --unmatched and add them to %s'
                        % (len(unmatched), sum(map(len, unmatched.values())), OVERRIDES))

    # Codes that procedures name in typical_codes but the pinned Bambu Studio table lacks (newer firmware codes).
    # They go in the index too, so a search for them still lands on the fix. Family: a code override if there is
    # one, else the family most of the naming procedures belong to (ties: first in file order). No message text.
    in_table = {e['c'] for e in index}
    unresolved = collections.OrderedDict()
    for p in procs:
        if p.get('family') not in family_ids:
            problems.append('procedure %s uses unknown family %r' % (p['id'], p.get('family')))
        for tc in p.get('typical_codes', []) or []:
            h = hexcode(tc)
            if len(h) not in (8, 16):
                problems.append('procedure %s: typical code %r is not 8 or 16 hex digits' % (p['id'], tc))
            elif h not in in_table:
                unresolved.setdefault(h, []).append(p)
    for h, plist in unresolved.items():
        o = overrides.get('codes', {}).get(h)
        if o:
            fid, how = o['f'], 'code override (not in table)'
        else:
            votes = collections.Counter(p['family'] for p in plist)
            best = max(votes.values())
            fid = next(p['family'] for p in plist if votes[p['family']] == best)
            how = 'procedure typical_codes (not in table): %s' % ', '.join(p['id'] for p in plist)
        url, why = official_url(h, links)
        index.append({'c': h, 'f': fid, 'u': url})
        detail[h] = {'kind': 'procedures', 'template': None, 'family_rule': how, 'url_rule': why}

    index.sort(key=lambda e: e['c'])
    fam_of = {e['c']: e['f'] for e in index}

    # stale overrides (warn only)
    templates_now = {d['template'] for d in detail.values()}
    stale = [t for t in overrides.get('templates', {}) if t not in templates_now]
    stale += [c for c in overrides.get('codes', {}) if c not in fam_of]

    # procedures per family: its own procedures, then procedures from other families that name one of its codes
    proc_ids = [p['id'] for p in procs]
    own = collections.defaultdict(list)
    named = collections.defaultdict(list)
    for p in procs:
        own[p.get('family')].append(p['id'])
        for tc in p.get('typical_codes', []) or []:
            f = fam_of.get(hexcode(tc))
            if f is not None and p['id'] not in named[f]:
                named[f].append(p['id'])

    texts = overrides.get('family_text', {})
    families_out = []
    for f in sorted(list(fams) + list(extra), key=lambda f: f.get('priority', 1000)):  # stable sort
        fid = f['id']
        t = texts.get(fid, {})
        plist = list(own.get(fid, []))
        plist += [pid for pid in named.get(fid, []) if pid not in plist]
        families_out.append({
            'id': fid,
            'title': t.get('title', f['title']),
            'subsystem': f['subsystem'],
            **({'place': f['place']} if f.get('place') else {}),
            'description': t.get('description', f['description']),
            'procedures': plist,
            'applies': bool(f['applies']) if 'applies' in f else f['subsystem'] != 'not-p2s',
            'official_urls': list(f.get('official_urls', [])),
        })

    return {
        'index': index, 'families': families_out, 'detail': detail, 'unmatched': unmatched,
        'problems': problems, 'stale': stale, 'unresolved': unresolved, 'rows': rows,
        'proc_ids': proc_ids, 'procedures_file': procedures_rel,
    }


# ---------------------------------------------------------------- output

def dump_index(index):
    return '[\n' + ',\n'.join(json.dumps(e, ensure_ascii=False, separators=(',', ':')) for e in index) + '\n]\n'


def dump_families(families):
    return json.dumps(families, ensure_ascii=False, indent=1) + '\n'


def report(res, out=sys.stdout):
    idx, fams = res['index'], res['families']
    w = lambda s='': print(s, file=out)
    n = len(idx)
    kinds = collections.Counter(d['kind'] for d in res['detail'].values())
    with_url = sum(1 for e in idx if e['u'])
    applies = {f['id']: f['applies'] for f in fams}
    p2s = [e for e in idx if applies.get(e['f'])]
    p2s_url = sum(1 for e in p2s if e['u'])
    rules = collections.Counter(d['family_rule'].split(' ')[0] + ' ' + d['family_rule'].split(' ')[1]
                                if d['family_rule'].startswith(('code', 'module', 'template')) else d['family_rule'].split(' ')[0]
                                for d in res['detail'].values())
    url_rules = collections.Counter(d['url_rule'].split(' for ')[0].split(' that ')[0] for d in res['detail'].values())
    tmpl_count = len({d['template'] for d in res['detail'].values() if d['template'] is not None})
    w('codes: %d = Bambu Studio table %d (device_hms %d, device_error %d; %d message templates) + %d named only by procedures'
      % (n, kinds['device_hms'] + kinds['device_error'], kinds['device_hms'], kinds['device_error'], tmpl_count,
         kinds['procedures']))
    w('classified by: ' + ', '.join('%s %d' % kv for kv in sorted(rules.items())))
    w('official URL: %d of %d codes (%.1f%%); applicable codes: %d of %d (%.1f%%)'
      % (with_url, n, 100.0 * with_url / n, p2s_url, len(p2s), 100.0 * p2s_url / max(1, len(p2s))))
    w('url source: ' + ', '.join('%s %d' % kv for kv in url_rules.most_common()))
    url_of = {e['c']: e['u'] for e in idx}
    by_t = collections.defaultdict(list)
    for c, d in res['detail'].items():
        if d['template'] is not None:
            by_t[d['template']].append(c)
    fam_of = {e['c']: e['f'] for e in idx}
    p2s_t = [t for t, cs in by_t.items() if applies.get(fam_of[cs[0]])]
    linked_t = [t for t in p2s_t if any(url_of[c] for c in by_t[t])]
    unit_a_codes = [e for e in p2s if unit_a(e['c']) == e['c']]
    w('Applicable message templates with a link on at least one code: %d of %d (%.1f%%); codes for AMS unit A '
      'or non-AMS modules: %d of %d linked (%.1f%%)' % (
          len(linked_t), len(p2s_t), 100.0 * len(linked_t) / max(1, len(p2s_t)),
          sum(1 for e in unit_a_codes if e['u']), len(unit_a_codes),
          100.0 * sum(1 for e in unit_a_codes if e['u']) / max(1, len(unit_a_codes))))
    w()
    per = collections.Counter(e['f'] for e in idx)
    per_url = collections.Counter(e['f'] for e in idx if e['u'])
    w('%-30s %6s %6s %5s  %s' % ('family', 'codes', 'w/url', 'procs', 'applies'))
    for f in fams:
        w('%-30s %6d %6d %5d  %s' % (f['id'], per[f['id']], per_url[f['id']], len(f['procedures']),
                                     'yes' if f['applies'] else 'no (other hardware)'))
    w()
    nop = [f for f in fams if not f['procedures'] and per[f['id']]]
    w('families with codes but no procedure: %d families, %d codes' % (len(nop), sum(per[f['id']] for f in nop)))
    for f in nop:
        w('  %-30s %5d codes%s' % (f['id'], per[f['id']], '' if f['applies'] else '  (other hardware)'))
    empty = [f['id'] for f in fams if not per[f['id']]]
    w('families with no codes: %s' % (', '.join(empty) or 'none'))
    if res['unresolved']:
        fam_of = {e['c']: e['f'] for e in idx}
        w('typical_codes missing from the Bambu Studio table, indexed with their procedure family (%d): %s' % (
            len(res['unresolved']), ', '.join('%s %s' % (dashed(c), fam_of[c]) for c in sorted(res['unresolved']))))
    if res['stale']:
        w('overrides that no longer match anything (%d): %s' % (len(res['stale']), '; '.join(s[:60] for s in res['stale'])))


def run_one(root, a):
    try:
        res = build(root, PROCEDURES_RAW)
    except BuildError as e:
        print('build_codes: error: %s' % e, file=sys.stderr)
        return 2

    if a.unmatched:
        for t, codes in sorted(res['unmatched'].items(), key=lambda kv: -len(kv[1])):
            print('%4d  %s  %s' % (len(codes), dashed(codes[0]), t))
        print('%d unmatched templates' % len(res['unmatched']))
        return 1 if res['unmatched'] else 0

    if a.explain:
        c = hexcode(a.explain)
        d = res['detail'].get(c)
        if not d:
            print('%s is not in %s' % (c, HMS_FILE))
            return 1
        e = next(x for x in res['index'] if x['c'] == c)
        print(json.dumps(dict(code=c, **d, family=e['f'], url=e['u']), indent=1, ensure_ascii=False))
        return 0

    if res['problems']:
        for p in res['problems']:
            print('build_codes: error: %s' % p, file=sys.stderr)
        return 1

    outputs = {OUT_INDEX: dump_index(res['index']), OUT_FAMILIES: dump_families(res['families'])}
    if a.check:
        stale = []
        for rel, text in outputs.items():
            try:
                with open(os.path.join(root, rel), encoding='utf-8') as f:
                    if f.read() != text:
                        stale.append(rel)
            except FileNotFoundError:
                stale.append(rel)
        if stale:
            print('build_codes: out of date: %s (run python3 -I tools/build_codes.py)' % ', '.join(stale), file=sys.stderr)
            return 1
        print('build_codes: %s and %s are up to date' % (OUT_INDEX, OUT_FAMILIES))
        return 0

    for rel, text in outputs.items():
        path = os.path.join(root, rel)
        tmp = path + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            f.write(text)
        os.replace(tmp, path)
    if not a.quiet:
        print('wrote %s (%d codes) and %s (%d families) using %s'
              % (OUT_INDEX, len(res['index']), OUT_FAMILIES, len(res['families']), res['procedures_file']))
        report(res)
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--root', default=DEFAULT_ROOT, help='the repository root')
    ap.add_argument('--printer', help='printer id (default: every printer with a build.codes section)')
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--unmatched', action='store_true')
    ap.add_argument('--explain', metavar='CODE')
    ap.add_argument('--quiet', action='store_true')
    a = ap.parse_args(argv)
    root = os.path.abspath(a.root)
    ids = [a.printer] if a.printer else printers_with_build(root)
    worst = 0
    for pid in ids:
        pdir = os.path.join(root, 'printers', pid)
        if not os.path.isfile(os.path.join(pdir, 'printer.json')):
            print('build_codes: error: no printer folder printers/%s' % pid, file=sys.stderr)
            return 2
        if not configure(pdir):
            print('build_codes: printers/%s has no build.codes section in printer.json; nothing to build' % pid)
            continue
        if len(ids) > 1 and not a.quiet:
            print('== %s' % pid)
        worst = max(worst, run_one(pdir, a))
    return worst


if __name__ == '__main__':
    sys.exit(main())
