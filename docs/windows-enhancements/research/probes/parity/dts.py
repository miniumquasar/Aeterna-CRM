# Finds declarations in electron.d.ts with their line numbers and the @platform tag in the doc comment above. Read-only.
import re, sys
path = sys.argv[1]
pats = sys.argv[2:]
lines = open(path, encoding="utf-8").read().split("\n")
for pat in pats:
    rx = re.compile(pat)
    hits = 0
    for i, l in enumerate(lines):
        if rx.search(l) and not l.strip().startswith("*") and not l.strip().startswith("//"):
            # look back for the doc comment's @platform and @deprecated / @experimental
            plat = ""
            j = i - 1
            while j >= 0 and (lines[j].strip().startswith("*") or lines[j].strip().startswith("/**")):
                m = re.search(r"@platform ([\w,]+)", lines[j])
                if m: plat = m.group(1)
                if "@deprecated" in lines[j]: plat += " DEPRECATED"
                if "@experimental" in lines[j]: plat += " EXPERIMENTAL"
                if lines[j].strip().startswith("/**"): break
                j -= 1
            print("%d\t[%s]\t%s" % (i + 1, plat or "all", l.strip()[:150]))
            hits += 1
            if hits >= 6: break
    if not hits:
        print("NONE\t\t" + pat)
