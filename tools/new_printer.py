#!/usr/bin/env python3
"""Start a new printer folder from printers/_template (a text-only printer: fixes as steps, no 3D model yet).

    python3 tools/new_printer.py                                   asks for what it needs
    python3 tools/new_printer.py --id acme-x1 --maker "Acme" --model "X1" [--github your-name] [--yes]

What it does:
  1. copies printers/_template/ to printers/<id>/ (refuses to overwrite an existing folder),
  2. fills printer.json: id, name ("<maker> <model>"), short name, maker, maintainers and the home-page texts,
  3. adds the printer to printers/index.json with status "text-only" and refreshes the prerendered home page.
Then: write your fixes in printers/<id>/content/procedures.json, run python3 -I tools/validate.py --printer <id>,
and open a pull request. Standard library only.
"""
import argparse
import json
import os
import re
import shutil
import sys
from collections import OrderedDict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ID_PATTERN = re.compile(r'^[a-z0-9]+(?:-[a-z0-9]+)*$')
RESERVED = {'home', 'about', 'printers', 'codes', 'top', 'main', 'settings', 'sidebar', 'customize', 'upgrade', 'downloads'}


def slug(s):
    return re.sub(r'-{2,}', '-', re.sub(r'[^a-z0-9]+', '-', s.lower())).strip('-')


def check_id(pid, root):
    if not ID_PATTERN.match(pid):
        return 'use lowercase letters and digits joined by single hyphens, for example "acme-x1"'
    if pid in RESERVED or re.match(r'^[pfc]-', pid):
        return 'that id is reserved for a page of the guide'
    if os.path.exists(os.path.join(root, 'printers', pid)):
        return 'printers/%s already exists' % pid
    return ''


def ask(prompt, default=''):
    try:
        v = input('%s%s: ' % (prompt, ' [%s]' % default if default else '')).strip()
    except EOFError:
        v = ''
    return v or default


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f, object_pairs_hook=OrderedDict)


def dump(path, obj):
    with open(path, 'w', encoding='utf-8') as f:
        f.write(json.dumps(obj, indent=1, ensure_ascii=False) + '\n')


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--root', default=ROOT, help='the repository root')
    ap.add_argument('--id', help='folder name and route prefix, e.g. acme-x1')
    ap.add_argument('--maker', help='manufacturer, e.g. "Acme"')
    ap.add_argument('--model', help='model name as owners say it, e.g. "X1"')
    ap.add_argument('--name', help='full name (default: "<maker> <model>")')
    ap.add_argument('--github', default='', help='your GitHub username, as the folder maintainer')
    ap.add_argument('--yes', action='store_true', help="don't ask; fail if something is missing")
    a = ap.parse_args(argv)
    root = os.path.abspath(a.root)
    tpl = os.path.join(root, 'printers', '_template')
    if not os.path.isfile(os.path.join(tpl, 'printer.json')):
        print('new_printer: printers/_template is missing', file=sys.stderr)
        return 2
    interactive = not a.yes and sys.stdin.isatty()

    maker = a.maker or (ask('Maker (e.g. Acme)') if interactive else '')
    model = a.model or (ask('Model (e.g. X1)') if interactive else '')
    if not maker or not model:
        print('new_printer: --maker and --model are needed', file=sys.stderr)
        return 2
    name = a.name or '%s %s' % (maker, model)
    pid = a.id or (ask('Printer id (folder name)', slug(name)) if interactive else slug(name))
    problem = check_id(pid, root)
    while problem and interactive:
        print('  ' + problem)
        pid = ask('Printer id (folder name)', slug(name))
        problem = check_id(pid, root)
    if problem:
        print('new_printer: %s' % problem, file=sys.stderr)
        return 2
    github = a.github or (ask('Your GitHub username (optional)') if interactive else '')

    dest = os.path.join(root, 'printers', pid)
    shutil.copytree(tpl, dest)
    cfg = load(os.path.join(dest, 'printer.json'))
    cfg['id'] = pid
    cfg['name'] = name
    cfg['short_name'] = model
    cfg['maker'] = maker
    cfg['maker_short'] = maker.split()[0]
    cfg['status'] = 'text-only'
    cfg['covers'] = [model]
    cfg['maintainers'] = [OrderedDict([('github', github or 'OWNER'), ('note', 'who looks after this printer folder; also add it to .github/CODEOWNERS')])]
    home = cfg.setdefault('home', OrderedDict())
    home['eyebrow'] = model
    home['headline'] = 'Find the fix for your %s.' % model
    home['search_stopwords'] = sorted(set(w.lower() for w in re.findall(r'[A-Za-z0-9]+', model) if len(w) > 1))
    cfg['sources']['official_hosts'] = []
    cfg['sources']['official_page_hosts'] = []
    cfg['disclaimer'] = ('%s and %s are trademarks of their owners. They appear here only to name the product this guide covers. '
                         '%s has not made, endorsed, sponsored or approved this guide.' % (maker, model, maker))
    dump(os.path.join(dest, 'printer.json'), cfg)

    idx_path = os.path.join(root, 'printers', 'index.json')
    idx = load(idx_path)
    idx['printers'].append(OrderedDict([('id', pid), ('name', name), ('maker', maker), ('status', 'text-only'), ('path', 'printers/%s/' % pid)]))
    dump(idx_path, idx)
    # the printer picker is part of the prerendered first frame in index.html: refresh it
    import subprocess
    subprocess.run([sys.executable, '-I', os.path.join(root, 'tools', 'prerender_home.py'), '--root', root], check=False)

    print('Created printers/%s/ (text-only) and added it to printers/index.json.' % pid)
    print('Next:')
    print('  1. Add the official site of %s to printer.json sources.official_hosts (for the Official badge).' % maker)
    print('  2. Write fixes in printers/%s/content/procedures.json: one action per step, a source on every step.' % pid)
    print('  3. python3 -I tools/validate.py --printer %s' % pid)
    print('  4. Serve the folder (python3 -m http.server) and open #%s' % pid)
    return 0


if __name__ == '__main__':
    sys.exit(main())
