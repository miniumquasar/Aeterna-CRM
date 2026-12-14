"""Emit the next batch: undone tasks of the HMRC path (plus a prelude), grouped into branch runs.
The output also lists the batch's documents-only tasks (docsOnly), which the workflow runs at low effort.
Usage: python3 tools/plan-runner/next_runs.py <max tasks> [prelude ids...]"""
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import PLAN, expand, ID
L = open(PLAN, encoding='utf-8').read().split('\n')
tasks, deps, done, branch, docs_only = [], {}, set(), {}, set()
cur = None
for l in L:
    m = re.match(r'^- \[([ x])\] (%s) ' % ID, l)
    if m:
        cur = m.group(2); tasks.append(cur)
        if m.group(1) == 'x': done.add(cur)
        continue
    if cur and l.startswith('  - Depends on:'): deps[cur] = set(re.findall(ID, l)) - {'P2.53'}
    if cur and l.startswith('  - Files:'):
        # documents only: every path the line names is under docs/, a *.md file or .cursorrules
        paths = [x for x in re.findall(r'`([^`]+)`', l) if re.search(r'[/.]', x) and ' ' not in x]
        if paths and all(x.startswith('docs/') or x.endswith('.md') or x == '.cursorrules' for x in paths): docs_only.add(cur)
    if cur and l.startswith('  - Branch:'):
        b = re.findall(r'`([^`]+)`', l); branch[cur] = b[0] if b else l[11:].strip()
    if l.startswith('#'): cur = None
idx = {t: i for i, t in enumerate(tasks)}
s0 = L.index('### The order in full'); e0 = L.index('### Owner actions and stage steps')
H = []
for l in L[s0:e0]:
    if l.startswith('- **The shortest path'):
        for span in re.findall(r'`([^`]*)`', l): H += expand(span, tasks, idx)
maxn = int(sys.argv[1]); pre = sys.argv[2:]
seq = [t for t in pre + H if t not in done]
seen = set(); seq = [t for t in seq if not (t in seen or seen.add(t))]
# drop tasks whose open deps are neither done nor earlier in seq (they'd only be skipped)
pos = {t: i for i, t in enumerate(seq)}
out = []
for t in seq:
    bad = [d for d in deps.get(t, ()) if d not in done and (d not in pos or pos[d] > pos[t])]
    if bad: print('waits outside the batch:', t, bad, file=sys.stderr); continue
    out.append(t)
    if len(out) >= maxn: break
# finish the last branch's run rather than cut it
while len(out) < len(seq) and seq[len(out)] not in out and branch.get(seq[len(out)]) == branch.get(out[-1]):
    out.append(seq[len(out)])
runs = []
for t in out:
    b = branch.get(t, '?')
    if runs and runs[-1]['branch'] == b: runs[-1]['tasks'].append(t)
    else: runs.append({'branch': b, 'tasks': [t]})
inb = set(out)
print(json.dumps({'runs': runs, 'deps': {t: sorted(d for d in deps.get(t, ()) if d in inb) for t in out},
                  'docsOnly': [t for t in out if t in docs_only]}))
print('tasks', len(out), 'runs', len(runs), 'path left', len([t for t in H if t not in done]), file=sys.stderr)
