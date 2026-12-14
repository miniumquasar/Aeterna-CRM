#!/usr/bin/env python3
"""Print Windows or Mac catalogue entries compactly. Read-only.

Usage: showw.py <catalogue.json> <id> [<id> ...]        entries by id (W-001 or M-001)
       showw.py <catalogue.json> --grep <regex>           entries whose text matches (case-insensitive)
"""
import json, re, sys

path, args = sys.argv[1], sys.argv[2:]
items = json.load(open(path, encoding='utf-8'))['items']
if args and args[0] == '--grep':
    rx = re.compile(' '.join(args[1:]), re.I)
    pick = [e for e in items if rx.search(json.dumps(e, ensure_ascii=False))]
else:
    want = set(args)
    pick = [e for e in items if e['id'] in want]
for e in pick:
    nd = e.get('needs', {})
    print(f"=== {e['id']} | tier {e.get('tier')} | {e.get('group')} | {e.get('name')} | macTwin={e.get('macTwin', '')} | plannedAs={e.get('plannedAs', '')}")
    print('  GET: ' + str(e.get('whatYouGet')))
    print('  IN: ' + str(e.get('inAeterna')))
    print('  HOW: ' + str(e.get('how')))
    print('  NEEDS: ' + '; '.join(f'{k}={v}' for k, v in nd.items()))
    if e.get('today'):
        print('  TODAY: ' + str(e.get('today')))
    if e.get('risk'):
        print('  RISK: ' + str(e.get('risk')))
print(f'({len(pick)} entries)')
