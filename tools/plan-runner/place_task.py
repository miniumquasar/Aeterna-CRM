"""After adding a lettered task NEW to the plan right after AFTER's entry, put it in the order.
Usage: python3 tools/plan-runner/place_task.py NEW AFTER   (then python3 tools/plan-runner/order.py must print no problems)"""
import sys, re
from common import *
new, after = sys.argv[1:3]
s = open(PLAN, encoding='utf-8').read(); L = s.split('\n'); tasks, _ = parse(L); idx = {t: i for i, t in enumerate(tasks)}
if idx.get(new) != idx.get(after, -9) + 1: raise SystemExit('put %s\'s entry straight after %s\'s first' % (new, after))
s0 = L.index('### The order in full'); e0 = L.index('### Owner actions and stage steps')
for i in range(s0, e0):
    for span in re.findall(r'`([^`]*)`', L[i]):
        ids = expand(span, tasks, idx)
        if new in ids: print('already in the order (inside a range)'); sys.exit()
for i in range(s0, e0):
    def sub(m):
        span = m.group(1); toks = [t.strip() for t in span.split(',')]; out = []; hit = False
        for t in toks:
            r = re.match(r'^(%s)\s*[–-]\s*(%s)$' % (ID, ID), t)
            if r and r.group(2) == after: out.append('%s–%s' % (r.group(1), new)); hit = True
            elif t == after: out += [t, new]; hit = True
            else: out.append(t)
        return '`%s`' % ', '.join(out) if hit else m.group(0)
    n = re.sub(r'`([^`]*)`', sub, L[i])
    if n != L[i]: L[i] = n; break
else: raise SystemExit('%s not found in the order' % after)
open(PLAN, 'w', encoding='utf-8').write(recount('\n'.join(L)))
print('placed', new, 'after', after)
