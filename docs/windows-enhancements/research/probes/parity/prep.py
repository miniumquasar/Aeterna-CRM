#!/usr/bin/env python3
"""Prepare the Mac-to-Windows parity map. Read-only on its inputs.

Usage: prep.py <mac catalogue.json> <windows catalogue.json> <merged items.json> <classify.py> <tasks.json> <out-dir> [halves=2]
Writes <out-dir>/rows-in.json (one row per Mac catalogue id with its class, the candidate Windows entries and the research
records that named it), <out-dir>/in-N.md (the same, compact, for the agents) and <out-dir>/tasks-in.json (the built Mac
tasks with their class and the Mac ids they carry out).
"""
import json, os, re, sys, collections

mac_path, win_path, items_path, cls_path, tasks_path, out = sys.argv[1:7]
halves = int(sys.argv[7]) if len(sys.argv) > 7 else 2
NAMES = {'H': 'windows-has-it', 'E': 'windows-equivalent', 'M': 'mac-only', 'O': 'out-on-both'}
mac = json.load(open(mac_path, encoding='utf-8'))['items']
win = json.load(open(win_path, encoding='utf-8'))['items']
items = {i['id']: i for i in json.load(open(items_path, encoding='utf-8'))}
src = open(cls_path, encoding='utf-8').read()

# The class table, as the parity researcher wrote it, with the parity sceptic's two corrections.
C = {}
for cls, ids in re.findall(r'^put\("([HEMO])", "([^"]+)"\)', src, re.M):
    for i in ids.split():
        C['M-%03d' % int(i)] = cls
CORR = {'M-103': ('E', "the parity sceptic: the same idea needs a code change on Windows too, so it is not Mac only"),
        'M-143': ('E', "the parity sceptic: speechSynthesis reaches Windows' own voices through Chromium's SAPI back end")}
for k, (c, why) in CORR.items():
    C[k] = c
assert len(C) == 194 and all(e['id'] in C for e in mac), (len(C), [e['id'] for e in mac if e['id'] not in C])

rules = re.findall(r'\("([HEM])", r"([^"]+)"\)', src)
rules = [(c, re.compile(rx)) for c, rx in rules]

mid = re.compile(r'M-\d{3}')
pid = re.compile(r'P9\.\d+[a-z]*')
by_twin = collections.defaultdict(set)    # M-id or P-id -> W-ids whose macTwin names it
by_rec = collections.defaultdict(set)     # M-id -> W-ids holding a research record that named it
recs = collections.defaultdict(list)      # M-id -> research record ids that named it
for i in items.values():
    for m in set(mid.findall(str(i.get('macEquivalent', '')))):
        recs[m].append(i['id'])
owner = {}
for e in win:
    for s in e['srcIds']:
        owner[s] = e['id']
    for m in set(mid.findall(e.get('macTwin', ''))) | set(pid.findall(e.get('macTwin', ''))):
        by_twin[m].add(e['id'])
for m, rs in recs.items():
    for r in rs:
        if r in owner:
            by_rec[m].add(owner[r])
wmap = {e['id']: e for e in win}

rows = []
for e in mac:
    k = e['id']
    cand = sorted(by_twin[k] | by_rec[k])
    for p in pid.findall(str(e.get('plannedAs', ''))):
        cand = sorted(set(cand) | by_twin[p])
    rows.append({'id': k, 'name': e['name'], 'macTier': e['tier'], 'macGroup': e['group'], 'plannedAs': e.get('plannedAs', ''),
                 'whatYouGet': e['whatYouGet'], 'class': NAMES[C[k]], 'classNote': CORR.get(k, ('', ''))[1],
                 'candidates': [{'id': w, 'name': wmap[w]['name'], 'tier': wmap[w]['tier'], 'macTwin': wmap[w].get('macTwin', ''), 'byTwin': w in by_twin[k]} for w in cand],
                 'records': sorted(recs.get(k, []))})
os.makedirs(out, exist_ok=True)
json.dump(rows, open(os.path.join(out, 'rows-in.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

per = -(-len(rows) // halves)
for h in range(halves):
    part = rows[h * per:(h + 1) * per]
    lines = [f'# Mac catalogue entries {part[0]["id"]} to {part[-1]["id"]} ({len(part)})', '']
    for r in part:
        lines.append(f"## {r['id']} | Mac tier {r['macTier']} | {r['macGroup']} | {r['name']} | plannedAs {r['plannedAs'] or '-'}")
        lines.append(f"Mac: {r['whatYouGet']}")
        lines.append(f"Researcher's class: {r['class']}" + (f" (corrected by {r['classNote']})" if r['classNote'] else ''))
        lines.append('Candidate Windows entries: ' + ('; '.join(f"{c['id']} [{c['tier']}] {c['name']}" + (' (its macTwin names this)' if c['byTwin'] else ' (holds a research record that named this)') for c in r['candidates']) or 'none'))
        lines.append('Research records that named it: ' + (', '.join(r['records']) or 'none'))
        lines.append('')
    open(os.path.join(out, f'in-{h + 1}.md'), 'w', encoding='utf-8').write('\n'.join(lines))

tasks = json.load(open(tasks_path, encoding='utf-8'))
trows = []
for t in tasks:
    if str(t['done']) not in ('True', 'true', '1') and t['done'] is not True:
        continue
    hit = [c for c, rx in rules if rx.match(t['id'])]
    assert len(hit) == 1, (t['id'], hit)
    carries = [e['id'] for e in mac if t['id'] in pid.findall(str(e.get('plannedAs', '')))]
    trows.append({'id': t['id'], 'title': t['title'], 'class': NAMES[hit[0]], 'carries': carries, 'twins': sorted(by_twin[t['id']])})
json.dump(trows, open(os.path.join(out, 'tasks-in.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
cc = collections.Counter(r['class'] for r in rows)
print(json.dumps({'macRows': len(rows), 'classes': cc, 'withCandidates': sum(1 for r in rows if r['candidates']),
                  'tasks': len(trows), 'taskClasses': collections.Counter(r['class'] for r in trows),
                  'tasksCarrying': sum(1 for r in trows if r['carries'])}, indent=1))
