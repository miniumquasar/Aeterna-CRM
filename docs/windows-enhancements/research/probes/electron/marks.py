#!/usr/bin/env python3
"""List every '@platform win32' mark in electron.d.ts with its line number and
what it belongs to (class / interface, and the member or event the JSDoc block
documents).  Read-only; prints TSV and a per-group count.

Usage: python3 -I marks.py /path/to/electron.d.ts [--tsv out.tsv]
"""
import re
import sys
import json

path = sys.argv[1]
out_tsv = None
if '--tsv' in sys.argv:
    out_tsv = sys.argv[sys.argv.index('--tsv') + 1]

with open(path, encoding='utf-8') as fh:
    lines = fh.read().split('\n')

# --- pass 1: container (class / interface / namespace) for every line, by brace depth
container_at = [None] * len(lines)
stack = []  # (name, kind, depth_at_open)
depth = 0
decl_re = re.compile(r'^\s*(?:export\s+)?(?:declare\s+)?(?:abstract\s+)?(class|interface|namespace|module)\s+([A-Za-z0-9_\.\'"]+)')
in_block_comment = False
for i, raw in enumerate(lines):
    line = raw
    stripped = line.strip()
    # track comments so braces in comments are ignored
    code = line
    if in_block_comment:
        if '*/' in code:
            code = code.split('*/', 1)[1]
            in_block_comment = False
        else:
            code = ''
    if '/*' in code:
        before, after = code.split('/*', 1)
        if '*/' in after:
            code = before + after.split('*/', 1)[1]
        else:
            code = before
            in_block_comment = True
    # strip line comments and string literals (roughly)
    code = re.sub(r"'(?:[^'\\]|\\.)*'", "''", code)
    code = re.sub(r'"(?:[^"\\]|\\.)*"', '""', code)
    code = re.sub(r'//.*$', '', code)
    m = decl_re.match(code)
    opens = code.count('{')
    closes = code.count('}')
    if m and opens > 0:
        stack.append((m.group(2), m.group(1), depth))
    container_at[i] = [s[0] for s in stack if s[1] in ('class', 'interface')][-1] if any(s[1] in ('class', 'interface') for s in stack) else (stack[-1][0] if stack else None)
    depth += opens - closes
    while stack and depth <= stack[-1][2]:
        stack.pop()

# --- pass 2: for each mark, find the JSDoc block end and the declaration after it
marks = []
for i, raw in enumerate(lines):
    if '@platform' not in raw:
        continue
    plats = raw.strip().lstrip('*').strip()
    if 'win32' not in plats:
        continue
    # find end of this comment block
    j = i
    while j < len(lines) and '*/' not in lines[j]:
        j += 1
    # declaration: next non-empty line(s) after the comment
    k = j + 1
    while k < len(lines) and lines[k].strip() == '':
        k += 1
    decl = lines[k].strip() if k < len(lines) else ''
    # if declaration is an overload of on/once/addListener etc take the event name
    member = decl
    ev = re.match(r"(?:static\s+)?(on|once|off|addListener|removeListener)\(event:\s*'([^']+)'", decl)
    kind = 'member'
    name = None
    if ev:
        kind = 'event'
        name = ev.group(2)
    else:
        mm = re.match(r"(?:static\s+|readonly\s+)*([A-Za-z0-9_$]+)\??\s*(\(|:|<)", decl)
        if mm:
            name = mm.group(1)
            kind = 'method' if mm.group(2) in '(<' else 'property'
        else:
            name = decl[:60]
    # find start of the comment block to grab the first sentence
    s = i
    while s > 0 and '/**' not in lines[s]:
        s -= 1
    doc = ' '.join(l.strip().lstrip('/*').strip() for l in lines[s:j + 1])
    doc = re.sub(r'\s+', ' ', doc).strip()
    marks.append({
        'line': i + 1,
        'platforms': plats.replace('@platform', '').strip(),
        'container': container_at[k] if k < len(lines) else None,
        'kind': kind,
        'name': name,
        'decl_line': k + 1,
        'decl': decl[:140],
        'doc': doc[:400],
    })

# de-duplicate events: each event is declared several times (on/once/off/addListener/removeListener)
seen = set()
unique = []
for m in marks:
    key = (m['container'], m['kind'], m['name'])
    m['dup'] = key in seen
    seen.add(key)
    unique.append(m)

print(f"total '@platform' lines mentioning win32: {len(marks)}")
print(f"unique (container, kind, name): {len(seen)}")

from collections import Counter, defaultdict
by_container = Counter(m['container'] for m in marks)
print('\nper container (all marks):')
for c, n in sorted(by_container.items(), key=lambda x: (-x[1], str(x[0]))):
    print(f"  {n:4d}  {c}")

if out_tsv:
    with open(out_tsv, 'w', encoding='utf-8') as fh:
        fh.write('line\tplatforms\tcontainer\tkind\tname\tdup\tdecl_line\tdecl\tdoc\n')
        for m in marks:
            fh.write('\t'.join(str(m[k]) for k in ('line', 'platforms', 'container', 'kind', 'name', 'dup', 'decl_line', 'decl', 'doc')) + '\n')
    with open(out_tsv.replace('.tsv', '.json'), 'w', encoding='utf-8') as fh:
        json.dump(marks, fh, indent=1)
