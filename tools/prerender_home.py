#!/usr/bin/env python3
"""Write the static first frame into index.html, so the page is complete before any script runs.

engine/app.js renders every view once site.json, printers/index.json and the printer's files have loaded.
Before that, the browser shows the markup in index.html. This script fills its marked regions with the
same markup app.js renders for the default printer's home page (site.json default_printer):

    <title>, <meta name="description">, og:title   from site.json (name, description)
    prerender:brand, prerender:nav        the masthead: site wordmark, links
    prerender:vibe                        the masthead's Vibe link (only for a printer with a 3D model)
    prerender:main                        printer picker, search and 3D explorer, featured case, common problems, subsystems
    prerender:foot                        disclaimers (site.json + printer.json) and the licence line

    python3 -I tools/prerender_home.py          rewrite index.html
    python3 -I tools/prerender_home.py --check  exit 1 if index.html is out of date (tools/validate.py runs this)

Rename the guide: change "name" in site.json (and "wordmark", if it is set), then run this script. Standard library only.
"""
import argparse
import html
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def esc(s):
    return html.escape(str(s if s is not None else ''), quote=True).replace('&#x27;', '&#39;')


def plural(n, one, many=None):
    return '%d %s' % (n, one if n == 1 else (many or one + 's'))


def minutes_text(m):
    try:
        m = int(m)
    except (TypeError, ValueError):
        return ''
    if not m:
        return ''
    if m < 60:
        return '%d min' % m
    h, r = divmod(m, 60)
    return '%d h' % h + (' %d min' % r if r else '')


def diff_html(d):
    n = {'easy': 1, 'moderate': 2, 'advanced': 3}.get(d, 0)
    if not n:
        return ''
    bars = ''.join('<i class="%s"></i>' % ('on' if i <= n else '') for i in (1, 2, 3))
    return ('<span class="diff %s" title="Difficulty: %s"><span class="diff-bars" aria-hidden="true">%s</span>%s</span>'
            % (esc(d), esc(d), bars, esc(d)))


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


STATUS = {'complete': '3D model', 'text-only': 'Text only', 'in-progress': 'In progress'}


def build(root):
    site = load(os.path.join(root, 'site.json'))
    printers = load(os.path.join(root, 'printers', 'index.json'))['printers']
    pid = site.get('default_printer') or printers[0]['id']
    entry = next(p for p in printers if p['id'] == pid)
    pdir = os.path.join(root, entry['path'])
    cfg = load(os.path.join(pdir, 'printer.json'))
    content = cfg.get('content', {})
    files = content.get('procedures', 'content/procedures.json')
    procs = []
    for rel in (files if isinstance(files, list) else [files]):
        procs += [p for p in load(os.path.join(pdir, rel)) if p.get('kind', 'fix') == 'fix']
    fams = load(os.path.join(pdir, content.get('families', 'content/families.json')))
    home = cfg.get('home', {})
    subsys = [(s['id'], s['title']) for s in home.get('subsystems', [])]
    order = {k: i for i, (k, _) in enumerate(subsys)}
    titles = dict(subsys)
    by_id = {p['id']: p for p in procs}
    fam_by = {f['id']: f for f in fams}
    by_fam = {}
    for p in procs:
        by_fam.setdefault(p['family'], []).append(p['id'])
    for f in fams:
        lst = [x for x in f.get('procedures') or [] if x in by_id]
        for x in by_fam.get(f['id'], []):
            if x not in lst:
                lst.append(x)
        f['procedures'] = lst
        f.setdefault('applies', True)
    short = cfg.get('short_name') or cfg.get('name') or pid

    def R(rest=''):
        return '#' + pid + ('--' + rest if rest else '')

    def hexcode(c):
        return re.sub(r'[^0-9A-Fa-f]', '', c).upper()

    def sub_title(sid):
        return titles.get(sid) or (sid or 'Other').replace('-', ' ').capitalize()

    def card(p):
        fam = fam_by.get(p['family'])
        meta = diff_html(p.get('difficulty')) + ('<span>%s</span>' % minutes_text(p.get('minutes')) if minutes_text(p.get('minutes')) else '') + \
            '<span>%s</span>' % plural(len(p['steps']), 'step')
        return ('<a class="card" href="%s">' % R('p-' + esc(p['id'])) + ('<span class="card-eyebrow">%s</span>' % esc(fam['title']) if fam else '') +
                '<h3 class="card-title">%s</h3><span class="card-meta">%s</span></a>' % (esc(p['title']), meta))

    # masthead
    brand = ('<a class="brand" id="brand" href="#%s" aria-label="%s, %s, home">\n'
             '      <span class="brand-text"><span class="brand-name" id="brand-name">%s</span><span class="brand-sub">%s</span></span>\n'
             '    </a>') % (esc(pid), esc(site['name']), esc(cfg.get('name', pid)), esc(site.get('wordmark') or site['name']), esc(site.get('tagline', '')))
    # Fix · Maintain · Upgrade · Materials, then Error codes (engine/app.js brandFor keeps the hrefs in step)
    nav = ('<a href="#%s" id="nav-fixes" data-nav="home">Fix</a>\n'
           '      <a href="%s" id="nav-maintain" data-nav="maintain">Maintain</a>\n'
           '      <a href="%s" id="nav-upgrades" data-nav="upgrades">Upgrade</a>\n'
           '      <a href="%s" id="nav-materials" data-nav="materials">Materials</a>\n'
           '      <a href="%s" id="nav-codes" data-nav="codes"><span class="nav-long">Error </span>codes</a>') % (
        esc(pid), R('maintain'), R('upgrades'), R('materials'), R('codes'))

    # the Vibe room (engine/app.js renderVibe): a printer with a 3D model only
    vibe = ('<a class="vibe-link" id="nav-vibe" href="%s" data-nav="vibe"%s aria-label="Vibe: watch the printer print, to music">'
            '<span class="vibe-link-eq" aria-hidden="true"><i></i><i></i><i></i></span>Vibe</a>') % (
        R('vibe'), '' if (cfg.get('model') or {}).get('scripts') else ' hidden')

    # main: picker, hero, feature, common, browse
    chips = ''.join('<li><a class="pchip%s" href="#%s"%s><b>%s</b><span>%s</span></a></li>' % (
        ' is-on' if p['id'] == pid else '', esc(p['id']), ' aria-current="true"' if p['id'] == pid else '',
        esc(p['name']), esc(STATUS.get(p.get('status'), p.get('status', '')))) for p in printers)
    picker = ('<nav class="pbar" aria-label="Printer"><span class="pbar-lbl">Printer</span><ul class="pbar-list">%s</ul>'
              '<a class="pbar-more" href="#printers">%s</a></nav>') % (chips, 'All printers' if len(printers) > 1 else 'Add your printer')
    ex = home.get('search_examples', [])
    groups = {}
    for f in fams:
        groups.setdefault(f['subsystem'], []).append(f)
    # the 3D explorer beside the search (engine/app.js sceneFig): one button per subsystem with fixes and a place
    places = (cfg.get('model') or {}).get('places') or {}
    has_model = bool((cfg.get('model') or {}).get('scripts'))

    def place_of(pid_):
        x = places.get(pid_) if pid_ else None
        return x if has_model and isinstance(x, dict) and isinstance(x.get('view'), dict) else None

    pills = []
    for s in home.get('subsystems', []):
        if not any(f['applies'] for f in groups.get(s['id'], [])):
            continue
        sp = next((x for x in (s.get('place'), s['id']) if x and place_of(x)), '')
        if sp:
            pills.append('<button type="button" class="pill" data-key="%s" data-place="%s" aria-pressed="false">%s</button>' % (
                esc(s['id']), esc(sp), esc(sub_title(s['id']))))
    fig = ''
    if has_model and pills:
        fig = ('<figure class="scene scene-hero" id="scene" aria-label="3D model of the %s">'
               '<div id="stage-slot"><div class="stage stage-wait"><p>Loading the 3D view</p></div></div>'
               '<p id="view-desc" class="vh" aria-live="polite"></p>' % esc(short) +
               '<div class="scene-pills" role="group" aria-label="Show a part of the %s">%s</div>' % (esc(short), ''.join(pills)) +
               '<figcaption class="scene-cap" id="scene-cap"><span class="cap-k">Explore</span>'
               '<span class="cap-t">Pick a part to see where it is on the %s.</span><span class="cap-hint">Drag to turn it</span></figcaption></figure>' % esc(short))
    hero = ('<section class="hero%s" aria-labelledby="home-h"><div class="hero-search">'
            '<p class="eyebrow">%s</p><h1 id="home-h" class="display">%s</h1><p class="lede">%s</p>'
            '<form class="search" id="search-form" role="search" action="#home"><label class="search-label" for="q">Error code or problem</label>'
            '<div class="search-row"><input id="q" name="q" type="search" autocomplete="off" spellcheck="false" placeholder="%s">'
            '<button type="submit" class="btn btn-primary" id="search-go">Search</button></div></form>%s</div>%s</section>') % (
        ' has-scene' if fig else '',
        esc(home.get('eyebrow', cfg.get('name', ''))), esc(home.get('headline', 'Find the fix for your %s.' % short)), esc(home.get('lede', '')),
        esc(home.get('search_placeholder', 'Error code or "describe the problem"')),
        ('<p class="search-hint">Codes work with or without dashes and spaces: %s.</p>' % ', '.join('<code>%s</code>' % esc(x) for x in ex)) if ex else '',
        fig)
    out = [picker, hero]
    # the case study: its photo beside the text (engine/app.js featurePhoto)
    ft = home.get('feature') or {}
    cs = by_id.get(ft.get('procedure'))
    if cs:
        phs = [x for x in cs.get('photos') or [] if isinstance(x, dict) and isinstance(x.get('src'), str)
               and not re.search(r'^[a-z]+:|^/|\.\./', x['src'], re.I)]
        ph = next((x for x in phs if ft.get('photo') and x['src'] == ft['photo']), None) or (phs[0] if phs else None)
        base = entry['path'].rstrip('/') + '/'
        out.append(
            '<section class="block feature%s" aria-labelledby="feature-h">' % (' has-photo' if ph else '') +
            ('<div class="feature-photo"><img src="%s" alt="%s" loading="lazy" decoding="async"></div>' % (
                esc(os.path.normpath(base + ph['src']).replace(os.sep, '/')), esc(ph.get('alt', ''))) if ph else '') +
            '<div class="feature-body"><p class="feature-kicker"><span class="tag-sq">%s</span> %s · %s</p>' % (
                esc(ft.get('kicker', 'Featured')), esc(cs.get('difficulty', '')), plural(len(cs['steps']), 'step')) +
            '<h2 class="feature-title" id="feature-h"><a href="%s">%s</a></h2>' % (R('p-' + esc(cs['id'])), esc(ft.get('title') or cs['title'])) +
            '<p>%s</p>' % esc(ft.get('text') or cs.get('summary', '')) +
            '<p class="feature-codes">' + ' '.join('<a href="%s"><code>%s</code></a>' % (R('c-' + hexcode(c)), esc(c)) for c in (cs.get('typical_codes') or [])[:4]) + '</p>' +
            '<a class="btn" href="%s">%s</a></div></section>' % (R('p-' + esc(cs['id'])), esc(ft.get('button', 'Read it'))))
    cps = [by_id[i] for i in home.get('common', []) if i in by_id]
    if cps:
        out.append('<section class="block" aria-labelledby="common-h"><h2 class="sect" id="common-h">Most common problems</h2>'
                   '<div class="cards">' + ''.join(card(p) for p in cps) + '</div></section>')
    subs = sorted(groups, key=lambda s: order.get(s, 50))
    secs = []
    for sid in subs:
        fl = sorted(groups[sid], key=lambda f: -len(f['procedures']))
        np = all(not f['applies'] for f in fl)
        items = ''.join('<li><a href="%s"><span>%s</span><span class="n">%s</span></a></li>' % (
            R('f-' + esc(f['id'])), esc(f['title']), plural(len(f['procedures']), 'fix', 'fixes') if f['applies'] else 'codes only') for f in fl)
        secs.append('<section class="sub%s" aria-labelledby="sub-%s"><div class="sub-head"><h3 id="sub-%s">%s</h3></div><ul class="sub-list">%s</ul></section>' % (
            ' np' if np else '', esc(sid), esc(sid), esc(sub_title(sid)), items))
    out.append('<section class="block" aria-labelledby="browse-h"><h2 class="sect" id="browse-h">Browse by subsystem'
               '<span class="vh">. </span><span class="sect-aside">%s, %s</span></h2><div class="subsys">%s</div></section>' % (
                   plural(len(procs), 'fix', 'fixes'), plural(len(fams), 'family', 'families'), ''.join(secs)))
    # footer
    pdisc = cfg.get('disclaimer', '')
    foot = ('<section class="disclaimer" id="disc-unofficial" aria-labelledby="disc-unofficial-h">\n'
            '      <h2 id="disc-unofficial-h">Unofficial project and trademarks</h2>\n'
            '      <p>%s</p>\n'
            '      <p id="disc-printer"%s>%s</p>\n'
            '    </section>\n'
            '    <section class="disclaimer" id="disc-safety" aria-labelledby="disc-safety-h">\n'
            '      <h2 id="disc-safety-h">Safety and warranty</h2>\n'
            '      <p>%s</p>\n'
            '    </section>\n'
            '    <p class="foot-meta">Code MIT · content CC BY 4.0 · each printer\'s error-message table under its own licence · <a href="#about">About, licences and how to contribute</a></p>') % (
        esc(site.get('disclaimer', '')), '' if pdisc else ' hidden', esc(pdisc), esc(site.get('safety', '')))
    # ASCII only (entities for the rest): a server that sends text/html without a charset still shows it right
    asc = lambda t: t.encode('ascii', 'xmlcharrefreplace').decode('ascii')
    return {
        'title': asc(esc(site['name'])), 'description': asc(esc(site.get('description', ''))),
        'brand': asc(brand), 'nav': asc(nav), 'vibe': asc(vibe), 'main': asc('\n  '.join(out)), 'foot': asc(foot),
    }


INDENT = {'brand': '    ', 'nav': '      ', 'vibe': '    ', 'main': '  ', 'foot': '    '}


def apply(src, parts):
    src = re.sub(r'<title>[^<]*</title>', lambda m: '<title>%s</title>' % parts['title'], src, count=1)
    src = re.sub(r'<meta name="description" content="[^"]*">', lambda m: '<meta name="description" content="%s">' % parts['description'], src, count=1)
    src = re.sub(r'<meta property="og:title" content="[^"]*">', lambda m: '<meta property="og:title" content="%s">' % parts['title'], src, count=1)
    for key, ind in INDENT.items():
        a, b = '<!-- prerender:%s -->' % key, '<!-- /prerender:%s -->' % key
        i, j = src.index(a) + len(a), src.index(b)
        src = src[:i] + '\n' + ind + parts[key] + '\n' + ind + src[j:]
    return src


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--root', default=ROOT)
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    path = os.path.join(a.root, 'index.html')
    src = open(path, encoding='utf-8').read()
    new = apply(src, build(a.root))
    if a.check:
        if new != src:
            print('index.html: the static first frame is out of date; run python3 -I tools/prerender_home.py')
            return 1
        return 0
    if new != src:
        with open(path, 'w', encoding='utf-8') as f:
            f.write(new)
        print('index.html updated')
    else:
        print('index.html up to date')
    return 0


if __name__ == '__main__':
    sys.exit(main())
