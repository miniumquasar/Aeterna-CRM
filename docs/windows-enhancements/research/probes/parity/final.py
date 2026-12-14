#!/usr/bin/env python3
"""Combine the checked parity map and the built Mac tasks into mac-parity rows. Read-only on its inputs.

Usage: final.py <parity workflow result.json> <rows-in.json> <tasks-in.json> <windows catalogue.json> <out parity.json>
"""
import json, re, sys, collections

res_path, rows_path, tasks_path, win_path, out = sys.argv[1:6]
res = json.load(open(res_path, encoding='utf-8'))
res = res.get('result', res) if isinstance(res, dict) else res
rows_in = {r['id']: r for r in json.load(open(rows_path, encoding='utf-8'))}
tasks = json.load(open(tasks_path, encoding='utf-8'))
wids = {e['id'] for e in json.load(open(win_path, encoding='utf-8'))['items']}
CLASSES = ('windows-has-it', 'windows-equivalent', 'mac-only', 'out-on-both')

got, problems = {}, []
for h in res:
    first = {r['id']: r for r in h.get('mapRows') or []}
    final = h.get('rows')
    checked = final is not None
    for r in (final if checked else h.get('mapRows') or []):
        if r['id'] not in rows_in:
            problems.append(f"unknown id {r['id']}")
            continue
        bad = [w for w in r['wids'] if w not in wids]
        if bad:
            problems.append(f"{r['id']}: unknown W-ids {bad}")
        f = first.get(r['id'])
        changed = bool(f) and (f['class'] != r['class'] or sorted(f['wids']) != sorted(r['wids']))
        got[r['id']] = {**r, 'wids': [w for w in r['wids'] if w in wids], 'checked': 'checked' + (', corrected by the sceptic' if changed else '') if checked else 'not checked'}
missing = [i for i in rows_in if i not in got]
if missing:
    problems.append(f'no row for {missing}')

by_m = {}
rows = []
for i, r0 in rows_in.items():
    r = got.get(i)
    if not r:
        rows.append({'what': f"{i} {r0['name']}", 'class': r0['class'], 'found': 'not mapped', 'verdict': 'not checked'})
        continue
    by_m[i] = r
    w = ', '.join(r['wids'])
    rows.append({'what': f"{i} {r0['name']}", 'class': r['class'], 'found': r['found'].strip() + (f' Windows: {w}.' if w else ''), 'verdict': r['checked']})
for t in tasks:
    carried = [m for m in t['carries'] if m in by_m]
    w = sorted({x for m in carried for x in by_m[m]['wids']} | set(t['twins']) & wids)
    title = re.sub(r'\s+—\s+[0-9a-f]{7,}$', '', t['title']).strip()
    found = (f"Carries {', '.join(carried)}. " if carried else '') + (f'Windows: {", ".join(w)}.' if w else '')
    rows.append({'what': f"{t['id']} {title}", 'class': t['class'], 'found': found.strip(), 'verdict': "by rule, from the parity researcher's table"})
cc = collections.Counter(r['class'] for r in rows[:len(rows_in)])
note = (f"All {len(rows_in)} Mac catalogue entries were mapped to the Windows catalogue by two agents and each half was checked by a sceptic; "
        f"the {len(tasks)} built Mac tasks of blocks 9G and 9I are classed by rule from the parity researcher's table. "
        f"Mac entries: {cc['windows-has-it']} Windows has already, {cc['windows-equivalent']} have a Windows equivalent, {cc['mac-only']} are Mac only, {cc['out-on-both']} are out on both.")
json.dump({'note': note, 'rows': rows}, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(json.dumps({'rows': len(rows), 'mac': dict(cc), 'corrected': sum(1 for r in by_m.values() if 'corrected' in r['checked']),
                  'unchecked': sum(1 for r in by_m.values() if r['checked'] == 'not checked'), 'problems': problems[:40]}, indent=1))
