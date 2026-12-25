"""Shared helpers for the plan runner: the plan's checkboxes, progress tables and header.
The repository is found from this file's place (tools/plan-runner/), so it works from any clone."""
import os, re, subprocess
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PLAN = REPO + '/docs/06_Plan.md'
PASSES = REPO + '/docs/PASSES.md'
ID = r'P\d+\.\d+[a-z]*'
# The recovery sheet's warning, in two pieces so this file never holds it (as scripts/secret-scan.mjs).
SHEET = ['Keep this sheet', 'sealed and locked away']
INTEGRATION = 'claude/aeterna-crm-build'

def git(*a):
    return subprocess.run(['git', '-C', REPO] + list(a), capture_output=True, text=True, check=True).stdout.strip()

def code_sha():
    return git('log', '-1', '--format=%h', '--', '.', ':(exclude)docs/**', ':(exclude)*.md', ':(exclude).cursorrules')

def check_sheet(*texts):
    for t in texts:
        for p in SHEET:
            if p in t: raise SystemExit('refused: the recovery sheet warning, or part of it')

def parse(lines):
    tasks, done = [], set()
    for l in lines:
        m = re.match(r'^- \[([ x])\] (%s) ' % ID, l)
        if m:
            tasks.append(m.group(2))
            if m.group(1) == 'x': done.add(m.group(2))
    return tasks, done

def expand(span, tasks, idx):
    out = []
    for tok in span.split(','):
        tok = tok.strip(); m = re.match(r'^(%s)\s*[–-]\s*(%s)$' % (ID, ID), tok)
        if m: out += tasks[idx[m.group(1)]:idx[m.group(2)] + 1]
        elif re.match('^%s$' % ID, tok): out.append(tok)
    return out

def recount(s):
    """Recompute the progress table and the stage table's task counts from the checkboxes.
    A phase or stage number may have any number of digits (Phase 11, P11.4)."""
    L = s.split('\n'); tasks, done = parse(L); idx = {t: i for i, t in enumerate(tasks)}
    for i, l in enumerate(L):
        m = re.match(r'^(\| (\d+) \| .* \| )(\d+) of (\d+) done \|$', l)
        if m:
            ph = m.group(2); ids = [t for t in tasks if t.startswith('P%s.' % ph)]
            L[i] = '%s%d of %d done |' % (m.group(1), len([t for t in ids if t in done]), len(ids))
        if l.startswith('| **All** | | **'):
            L[i] = '| **All** | | **%d of %d done** |' % (len(done), len(tasks))
    s0 = L.index('### The order in full'); e0 = L.index('### Owner actions and stage steps')
    cnt, stage = {}, None
    for l in L[s0:e0]:
        if l.startswith('- **'):
            if l.startswith('- **The shortest path'): stage = 'H'
            else:
                m = re.match(r'^- \*\*Stage (\d+)', l); stage = m.group(1) if m else stage
        for span in re.findall(r'`([^`]*)`', l):
            ids = expand(span, tasks, idx); c = cnt.setdefault(stage, [0, 0]); c[0] += len(ids); c[1] += len([t for t in ids if t in done])
    for i, l in enumerate(L):
        m = re.match(r'^\| \*\*(\d+|H)\. ', l)
        if not m or m.group(1) not in cnt: continue
        cells = l.split(' | ')
        if not re.match(r'^\d+( \(\d+ done\))?$', cells[2]): continue
        n, d = cnt[m.group(1)]; cells[2] = '%d (%d done)' % (n, d) if d else '%d' % n
        L[i] = ' | '.join(cells)
    return '\n'.join(L)

def set_header(s, baseline=None, last_pass=None):
    m = re.search(r'\*\*Code baseline:\*\* (.*?) · \*\*Last recorded pass:\*\* (.*?) · \*\*App version:\*\*', s)
    if not m: raise SystemExit('header not found')
    b = baseline if baseline is not None else m.group(1)
    p = last_pass if last_pass is not None else m.group(2)
    return s[:m.start()] + '**Code baseline:** %s · **Last recorded pass:** %s · **App version:**' % (b, p) + s[m.end():]
