# Lists the 9G and 9I tasks of the Mac repository's plan: id, tick, title, Why, Files. Read-only.
import re, sys, json
plan = sys.argv[1]
mode = sys.argv[2] if len(sys.argv) > 2 else "list"
lines = open(plan, encoding="utf-8").read().split("\n")
start = next(i for i, l in enumerate(lines) if l.startswith("### 9G. The Mac app"))
end = next(i for i, l in enumerate(lines) if l.startswith("## Parked until Phases 1 and 2"))
tasks = []
cur = None
for i in range(start, end):
    l = lines[i]
    m = re.match(r"^- \[([ x])\] (P9\.\d+[a-z]*) (.*)$", l)
    if m:
        cur = {"id": m.group(2), "done": m.group(1) == "x", "title": m.group(3), "line": i + 1, "why": "", "files": "", "note": "", "branch": "", "depends": ""}
        tasks.append(cur)
        continue
    if cur is None:
        continue
    s = l.strip()
    for key, lab in (("why", "- Why:"), ("files", "- Files:"), ("note", "- Note:"), ("branch", "- Branch:"), ("depends", "- Depends on:")):
        if s.startswith(lab) and not cur[key]:
            cur[key] = s[len(lab):].strip()
if mode == "json":
    json.dump(tasks, open(sys.argv[3], "w", encoding="utf-8"), indent=1)
    print(len(tasks), "tasks", sum(t["done"] for t in tasks), "ticked")
elif mode == "list":
    lo, hi = int(sys.argv[3]), int(sys.argv[4])
    wl = int(sys.argv[5]) if len(sys.argv) > 5 else 420
    fl = int(sys.argv[6]) if len(sys.argv) > 6 else 320
    for n, t in enumerate(tasks):
        if lo <= n < hi:
            print("## %s [%s] L%d %s" % (t["id"], "x" if t["done"] else " ", t["line"], t["title"][:150]))
            print("   WHY: " + t["why"][:wl])
            print("   FILES: " + t["files"][:fl])
