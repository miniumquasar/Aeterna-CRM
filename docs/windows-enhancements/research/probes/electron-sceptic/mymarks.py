#!/usr/bin/env python3
# Independent listing of '@platform ...win32...' marks in electron.d.ts (read-only).
import re, sys, json
path = sys.argv[1]
lines = open(path, encoding='utf-8').read().split('\n')
# container tracking: use indentation-based approach independent of the first researcher's brace counter
cont_re = re.compile(r'^(\s*)(?:export\s+)?(?:declare\s+)?(?:abstract\s+)?(class|interface|namespace|module)\s+([A-Za-z0-9_]+)')
stack = []  # (indent, name, kind)
cont_at = []
for raw in lines:
    m = cont_re.match(raw)
    if m and raw.rstrip().endswith('{'):
        ind = len(m.group(1))
        while stack and stack[-1][0] >= ind:
            stack.pop()
        stack.append((ind, m.group(3), m.group(2)))
    else:
        # closing brace at an indent pops
        m2 = re.match(r'^(\s*)\}\s*$', raw)
        if m2:
            ind = len(m2.group(1))
            while stack and stack[-1][0] > ind:
                stack.pop()
            if stack and stack[-1][0] == ind:
                # record container for this line before popping
                cont_at.append([s[1] for s in stack if s[2] in ('class','interface')][-1] if any(s[2] in ('class','interface') for s in stack) else None)
                stack.pop()
                continue
    ci = [s[1] for s in stack if s[2] in ('class','interface')]
    cont_at.append(ci[-1] if ci else None)
out = []
for i, raw in enumerate(lines):
    if '@platform' in raw and 'win32' in raw:
        plats = raw.split('@platform',1)[1].strip()
        j = i
        while '*/' not in lines[j]:
            j += 1
        k = j + 1
        while lines[k].strip() == '':
            k += 1
        decl = lines[k].strip()
        ev = re.match(r"(?:static\s+)?(on|once|off|addListener|removeListener)\(event:\s*'([^']+)'", decl)
        if ev:
            kind, name, verb = 'event', ev.group(2), ev.group(1)
        else:
            mm = re.match(r"(?:static\s+|readonly\s+)*([A-Za-z0-9_$]+)\??\s*(\(|:|<)", decl)
            kind = 'member'; name = mm.group(1) if mm else decl[:50]; verb = ''
        out.append(dict(line=i+1, plats=plats, cont=cont_at[k], kind=kind, name=name, verb=verb, decl_line=k+1, decl=decl[:120]))
json.dump(out, open(sys.argv[2], 'w'), indent=1)
lit = [o for o in out if o['plats'].startswith('win32')]
print('all', len(out), 'literal', len(lit))
uniq = sorted({(o['cont'], o['kind'], o['name']) for o in out}, key=lambda t: (str(t[0]), t[2]))
print('unique members', len(uniq))
winonly = sorted({(o['cont'], o['kind'], o['name']) for o in out if o['plats']=='win32'}, key=lambda t: (str(t[0]), t[2]))
print('unique win32-only', len(winonly))
