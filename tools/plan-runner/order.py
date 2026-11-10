"""Check the plan's order: every task once in *The order in full*, none unknown, none before a task it depends on.
Usage: python3 tools/plan-runner/order.py [docs/06_Plan.md]"""
import os, re, sys
PLAN = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'docs', '06_Plan.md')
src = open(PLAN, encoding='utf-8').read().split('\n')
tasks, deps = [], {}
cur = None
for line in src:
    m = re.match(r'^- \[[ x]\] (P\d+\.\d+[a-z]*) ', line)
    if m:
        cur = m.group(1); tasks.append(cur); continue
    if cur and line.startswith('  - Depends on:'):
        deps[cur] = set(re.findall(r'P\d+\.\d+[a-z]*', line))
    if line.startswith('#'):
        cur = None
idx = {t: i for i, t in enumerate(tasks)}
s = src.index('### The order in full')
e = src.index('### Owner actions and stage steps')
seq = []
for line in src[s:e]:
    for span in re.findall(r'`([^`]*)`', line):
        for tok in span.split(','):
            tok = tok.strip()
            m = re.match(r'^(P\d+\.\d+[a-z]*)\s*[–-]\s*(P\d+\.\d+[a-z]*)$', tok)
            if m:
                a, b = m.groups()
                seq += tasks[idx[a]:idx[b] + 1]
            elif re.match(r'^P\d+\.\d+[a-z]*$', tok):
                seq.append(tok)
pos = {}
dups = []
for i, t in enumerate(seq):
    if t in pos: dups.append(t)
    pos.setdefault(t, i)
missing = [t for t in tasks if t not in pos]
raw = {}
cur=None
for line in src:
    m = re.match(r"^- \[[ x]\] (P\d+\.\d+[a-z]*) ", line)
    if m: cur=m.group(1); continue
    if cur and line.startswith("  - Depends on:"): raw[cur]=line
late = [(t, d) for t in tasks for d in deps.get(t, ()) if t in pos and d in pos and pos[d] > pos[t] and not (d == "P2.53" and "or OD-" in raw.get(t, ""))]
unknown = [t for t in seq if t not in idx]
print('tasks', len(tasks), 'in order', len(seq), 'dups', dups[:10], 'missing', missing[:10], 'unknown', unknown[:10])
print('dependency after task:', late[:20])
