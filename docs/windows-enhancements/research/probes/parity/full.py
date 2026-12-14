# Prints catalogue entries in a compact, complete form. Read-only.
import json, sys
path, lo, hi = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
d = json.load(open(path, encoding="utf-8"))
for e in d["items"]:
    n = int(e["id"].split("-")[1])
    if lo <= n <= hi:
        nd = e.get("needs", {})
        print("=== %s | tier %s | %s | %s | plannedAs=%s | effort=%s | conf=%s" % (e["id"], e.get("tier"), e.get("group"), e.get("name"), e.get("plannedAs"), e.get("effort"), e.get("confidence")))
        print("  GET: " + str(e.get("whatYouGet")))
        print("  IN: " + str(e.get("inAeterna")))
        print("  HOW: " + str(e.get("how")))
        print("  NEEDS: hw=%s | os=%s | sign=%s | new=%s" % (nd.get("hardware"), nd.get("macOS"), nd.get("signing"), nd.get("newParts")))
        print("  RISK: " + str(e.get("risk")))
