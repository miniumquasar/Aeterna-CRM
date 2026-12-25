#!/usr/bin/env python3
"""Search the app's src/ for uses of named Electron APIs (read-only).

Usage: python3 -I uses.py /path/to/src name1 name2 ...
   or: python3 -I uses.py /path/to/src @file-with-one-name-per-line
Prints, per name, the count and up to N matching lines (file:line: text).
"""
import os
import sys

root = sys.argv[1]
names = []
maxshow = 5
for a in sys.argv[2:]:
    if a.startswith('--max='):
        maxshow = int(a.split('=')[1])
    elif a.startswith('@'):
        with open(a[1:], encoding='utf-8') as fh:
            names += [l.rstrip('\n') for l in fh if l.strip() and not l.startswith('#')]
    else:
        names.append(a)

files = []
for d, _dirs, fs in os.walk(root):
    for f in fs:
        if f.endswith(('.ts', '.tsx', '.css', '.html', '.mjs', '.js', '.json', '.yml', '.yaml', '.nsh')):
            files.append(os.path.join(d, f))
files.sort()
content = {}
for f in files:
    try:
        with open(f, encoding='utf-8') as fh:
            content[f] = fh.read().split('\n')
    except Exception:
        pass

for n in names:
    hits = []
    for f, lines in content.items():
        for i, l in enumerate(lines):
            if n in l:
                hits.append((f, i + 1, l.strip()))
    if hits:
        print(f'== {n}  ({len(hits)})')
        for f, i, l in hits[:maxshow]:
            print(f'   {os.path.relpath(f, os.path.dirname(root))}:{i}: {l[:170]}')
    else:
        print(f'-- {n}  (0)')
