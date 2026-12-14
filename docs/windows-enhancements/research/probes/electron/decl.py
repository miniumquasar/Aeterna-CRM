#!/usr/bin/env python3
"""Find declarations in electron.d.ts: prints 'Container.member  line  decl' for each
requested 'Container.member' (or bare member -> all containers).  Read-only.

Usage: python3 -I decl.py /path/electron.d.ts Name1 Container.member2 ... [--doc]
"""
import re
import sys

path = sys.argv[1]
want = [a for a in sys.argv[2:] if not a.startswith('--')]
show_doc = '--doc' in sys.argv

with open(path, encoding='utf-8') as fh:
    lines = fh.read().split('\n')

container_at = [None] * len(lines)
stack = []
depth = 0
decl_re = re.compile(r'^\s*(?:export\s+)?(?:declare\s+)?(?:abstract\s+)?(class|interface|namespace|module)\s+([A-Za-z0-9_\.\'"]+)')
in_block = False
for i, raw in enumerate(lines):
    code = raw
    if in_block:
        if '*/' in code:
            code = code.split('*/', 1)[1]
            in_block = False
        else:
            code = ''
    if '/*' in code:
        before, after = code.split('/*', 1)
        if '*/' in after:
            code = before + after.split('*/', 1)[1]
        else:
            code = before
            in_block = True
    code = re.sub(r"'(?:[^'\\]|\\.)*'", "''", code)
    code = re.sub(r'"(?:[^"\\]|\\.)*"', '""', code)
    code = re.sub(r'//.*$', '', code)
    m = decl_re.match(code)
    opens = code.count('{')
    closes = code.count('}')
    if m and opens > 0:
        stack.append((m.group(2), m.group(1), depth))
    ci = [s[0] for s in stack if s[1] in ('class', 'interface')]
    container_at[i] = ci[-1] if ci else (stack[-1][0] if stack else None)
    depth += opens - closes
    while stack and depth <= stack[-1][2]:
        stack.pop()


def doc_before(i):
    j = i - 1
    while j >= 0 and lines[j].strip() == '':
        j -= 1
    if j < 0 or '*/' not in lines[j]:
        return ''
    s = j
    while s > 0 and '/**' not in lines[s]:
        s -= 1
    return ' '.join(l.strip().lstrip('/*').strip() for l in lines[s:j + 1]).strip()


for w in want:
    if '.' in w and not w.startswith("'"):
        cont, mem = w.split('.', 1)
    else:
        cont, mem = None, w
    found = 0
    ev = mem.startswith("'")
    for i, raw in enumerate(lines):
        s = raw.strip()
        if cont and container_at[i] != cont:
            continue
        ok = False
        if ev:
            ok = s.startswith('on(event: ' + mem)
        else:
            ok = bool(re.match(r'(?:static\s+|readonly\s+)*' + re.escape(mem) + r'\??\s*[\(:<]', s))
        if ok:
            found += 1
            print(f"{container_at[i]}.{mem}\t{i + 1}\t{s[:150]}")
            if show_doc:
                d = doc_before(i)
                print('    DOC: ' + d[:900])
    if not found:
        # container itself?
        for i, raw in enumerate(lines):
            if re.match(r'^\s*(class|interface)\s+' + re.escape(w) + r'\b', raw):
                found += 1
                print(f"{w}\t{i + 1}\t{raw.strip()[:150]}")
    if not found:
        print(f"NOT FOUND: {w}")
