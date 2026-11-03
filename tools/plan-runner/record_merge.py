"""Record a merge's Full check. Usage, on the integration branch after the merge commit:
python3 tools/plan-runner/record_merge.py <branch> "<scope>" "<result>" "<found and fixed, or Nothing>"
Then commit docs/PASSES.md and docs/06_Plan.md: docs(passes): record pass N, the full check of <branch>'s merge"""
import sys, re
from common import *
branch, scope, result, found = sys.argv[1:5]
check_sheet(scope, result, found)
merge = git('rev-parse', '--short=7', 'HEAD')
p = open(PASSES, encoding='utf-8').read()
nums = [int(x) for x in re.findall(r'^\| (\d+) \| `', p, re.M)]
n = max(nums) + 1
last = re.search(r'\n\nLast pass: \*\*.*$', p, re.S)
if not last: raise SystemExit('Last pass line not found')
row = '| %d | `%s` (the merge of `%s`) | Full check | %s | %s | %s |' % (n, merge, branch, scope, result, found)
p = p[:last.start()] + '\n' + row + '\n\nLast pass: **%d, on `%s`** (the full check of `%s`\'s merge; the last full check is %d, on `%s`).\n' % (n, merge, branch, n, merge)
open(PASSES, 'w', encoding='utf-8').write(p)
s = open(PLAN, encoding='utf-8').read()
s = set_header(s, baseline='the integration branch `%s` at `%s`; the app\'s code is as at `%s`' % (INTEGRATION, merge, code_sha()),
               last_pass='%d, on `%s` (the full check of `%s`\'s merge; `docs/PASSES.md`)' % (n, merge, branch))
open(PLAN, 'w', encoding='utf-8').write(recount(s))
print('recorded pass', n, 'on', merge)
