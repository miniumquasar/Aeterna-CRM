"""Tick a task. Usage: python3 tools/plan-runner/tick.py <task> "<sha>[, <sha>]" "<note>"
Run it on the task's branch straight after the task's last commit; then commit docs/06_Plan.md."""
import sys, re
from common import *
task, shas, note = sys.argv[1], sys.argv[2], sys.argv[3]
check_sheet(note)
s = open(PLAN, encoding='utf-8').read(); L = s.split('\n')
hits = [i for i, l in enumerate(L) if re.match(r'^- \[ \] %s ' % re.escape(task), l)]
if len(hits) != 1: raise SystemExit('open task %s not found once' % task)
i = hits[0]; L[i] = L[i].replace('- [ ] ', '- [x] ', 1) + ' — ' + shas
j = i + 1
while j < len(L) and L[j].startswith('  '): j += 1
L.insert(j, '  - Note: ' + note.strip())
s = recount('\n'.join(L))
cur = git('rev-parse', '--abbrev-ref', 'HEAD')
if cur == INTEGRATION:
    base = 'the integration branch `%s`' % INTEGRATION
else:
    try: mb = git('merge-base', 'HEAD', 'origin/' + INTEGRATION)[:7]
    except Exception: mb = git('merge-base', 'HEAD', INTEGRATION)[:7]
    base = 'branch `%s`, from the integration branch at `%s`' % (cur, mb)
    # A branch stacked on one not yet merged says so by hand ("branch `<cur>`, on `<other>` ..."); keep that and move only the sha (P3.170l).
    kept = re.search(r"\*\*Code baseline:\*\* (branch `%s`, on `[^`]+`.*?); the app's code is as at `[0-9a-f]+` · " % re.escape(cur), s)
    if kept: base = kept.group(1)
s = set_header(s, baseline='%s; the app\'s code is as at `%s`' % (base, code_sha()))
open(PLAN, 'w', encoding='utf-8').write(s)
print('ticked', task, '— now commit docs/06_Plan.md: docs(plan): tick %s' % task)
