#!/usr/bin/env python3
"""Build dist/ for GitHub Pages (or any static host).

index.html is written for the claude.ai Artifact host, which adds the document skeleton itself
(doctype, <html>, <head>, <body>, charset, viewport and a few base styles). This script writes a
full HTML document that wraps it, plus copies of every asset the page loads by relative URL.

Usage:
    python3 -I tools/make_standalone.py            # writes ROOT/dist
    python3 -I tools/make_standalone.py --out DIR  # writes DIR instead (it is emptied first)
    python3 -I tools/make_standalone.py --allow-downloads
        # also show a "Download" button for slicer profiles (adds <meta name="lxl:downloads" content="on">).
        # Off by default: docs/CONTRACT.md section 2 forbids downloads on the Artifact host, and section 11 asks
        # for a contract change before a standalone-only download button ships.

Standard library only. The output is self-contained: serve it with `python3 -m http.server -d dist`.
"""
import argparse
import json
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# folders and files the page needs at runtime (or links to from the About view). Printer folders are copied
# for the printers listed in printers/index.json only, without their build/ inputs; printers/_template is
# a skeleton for contributors and is not published.
COPY_DIRS = ['engine', 'parts', 'LICENSES', 'materials', 'shared', 'media']
COPY_FILES = ['site.json', 'printers/index.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'CONTRIBUTING.md', 'README.md']
SKIP_NAMES = {'.DS_Store', 'Thumbs.db', '__pycache__', '.git', '.gitkeep'}
SKIP_PRINTER_DIRS = {'build'}

# What the Artifact host's skeleton gives the page, so dist renders the same.
SKELETON_CSS = (
    ':root{color-scheme:light;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}'
    'body{margin:0;font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}'
    'img{max-width:100%}[hidden]{display:none!important}'
)

HEAD_TAG = re.compile(r'\s*(<title>.*?</title>|<meta\b[^>]*>|<link\b[^>]*>)', re.S | re.I)


def split_head(src):
    """Leading <title>/<meta>/<link> tags go in <head>; the rest is the body."""
    head, pos = [], 0
    while True:
        m = HEAD_TAG.match(src, pos)
        if not m:
            break
        head.append(m.group(1))
        pos = m.end()
    return head, src[pos:].lstrip('\n')


def wrap(src, allow_downloads=False):
    bad = re.search(r'<(!doctype|html|head|body)\b', src, re.I)
    if bad:
        raise SystemExit('index.html must not contain <%s> (the Artifact host adds the skeleton)' % bad.group(1))
    head, body = split_head(src)
    title = [h for h in head if h.lower().startswith('<title')]
    rest = [h for h in head if not h.lower().startswith('<title')]
    links = [h for h in rest if h.lower().startswith('<link')]
    metas = [h for h in rest if not h.lower().startswith('<link')]
    out = ['<!doctype html>', '<html lang="en">', '<head>',
           '<meta charset="utf-8">',
           '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">']
    out += title or ['<title>Fix-It Guide</title>']
    out += metas
    if allow_downloads:
        out.append('<meta name="lxl:downloads" content="on">')
    out.append('<style>' + SKELETON_CSS + '</style>')
    out += links
    out += ['</head>', '<body>', body.rstrip('\n'), '</body>', '</html>', '']
    return '\n'.join(out)


def copy_tree(src, dst, stats, skip_top=()):
    for dirpath, dirnames, filenames in os.walk(src):
        dirnames[:] = [d for d in dirnames if d not in SKIP_NAMES and not (dirpath == src and d in skip_top)]
        rel = os.path.relpath(dirpath, src)
        tdir = os.path.join(dst, rel) if rel != '.' else dst
        os.makedirs(tdir, exist_ok=True)
        for name in filenames:
            if name in SKIP_NAMES:
                continue
            shutil.copy2(os.path.join(dirpath, name), os.path.join(tdir, name))
            stats['files'] += 1
            stats['bytes'] += os.path.getsize(os.path.join(tdir, name))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('--out', default=os.path.join(ROOT, 'dist'), help='output folder (default: ROOT/dist)')
    ap.add_argument('--allow-downloads', action='store_true', help='show a Download button for slicer profiles (see the docstring)')
    args = ap.parse_args(argv)
    out = os.path.abspath(args.out)
    if out == ROOT or ROOT.startswith(out + os.sep):
        raise SystemExit('refusing to write over the source folder: ' + out)

    with open(os.path.join(ROOT, 'index.html'), encoding='utf-8') as f:
        page = wrap(f.read(), args.allow_downloads)

    if os.path.isdir(out):
        shutil.rmtree(out)
    os.makedirs(out)
    stats = {'files': 0, 'bytes': 0}
    for d in COPY_DIRS:
        src = os.path.join(ROOT, d)
        if os.path.isdir(src):
            copy_tree(src, os.path.join(out, d), stats)
    for name in COPY_FILES:
        src = os.path.join(ROOT, name)
        if os.path.isfile(src):
            os.makedirs(os.path.dirname(os.path.join(out, name)), exist_ok=True)
            shutil.copy2(src, os.path.join(out, name))
            stats['files'] += 1
    with open(os.path.join(ROOT, 'printers', 'index.json'), encoding='utf-8') as f:
        printers = json.load(f)['printers']
    for p in printers:
        copy_tree(os.path.join(ROOT, p['path']), os.path.join(out, p['path']), stats, skip_top=SKIP_PRINTER_DIRS)
    with open(os.path.join(out, 'index.html'), 'w', encoding='utf-8') as f:
        f.write(page)
    open(os.path.join(out, '.nojekyll'), 'w').close()   # GitHub Pages: serve files as they are

    # every relative script/stylesheet the page names must exist in the output
    missing = []
    for ref in re.findall(r'<(?:script|link)\b[^>]*(?:src|href)="([^"#?]+)"', page):
        if re.match(r'^[a-z]+:', ref) or ref.startswith('//'):
            continue
        if not os.path.isfile(os.path.join(out, ref)):
            missing.append(ref)
    # ...and every model script a printer loads at run time (printer.json model.scripts, relative to its folder)
    for p in printers:
        with open(os.path.join(ROOT, p['path'], 'printer.json'), encoding='utf-8') as f:
            cfg = json.load(f)
        for s in (cfg.get('model') or {}).get('scripts', []):
            ref = os.path.normpath(os.path.join(p['path'], s))
            if not os.path.isfile(os.path.join(out, ref)):
                missing.append(ref)
    print('wrote %s (%d files)' % (out, stats['files'] + 1))
    if missing:
        print('warning: the page references files that are not in the output: ' + ', '.join(missing), file=sys.stderr)
    return 0


if __name__ == '__main__':
    sys.exit(main())
