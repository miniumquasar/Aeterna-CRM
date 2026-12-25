# Lists every entry of the Mac catalogue: id, tier, group, name.
# Read-only. Run with: python3 -I list_catalogue.py <catalogue.json> [mode]
import json, sys, collections

path = sys.argv[1]
mode = sys.argv[2] if len(sys.argv) > 2 else "list"
with open(path, encoding="utf-8") as fh:
    data = json.load(fh)

if mode == "shape":
    print(type(data).__name__)
    if isinstance(data, dict):
        for k, v in data.items():
            print(k, type(v).__name__, (len(v) if hasattr(v, "__len__") else v))
    else:
        print(len(data))
        print(json.dumps(data[0], indent=2)[:3000])
    sys.exit(0)

entries = data if isinstance(data, list) else data.get("items") or data.get("entries") or data.get("catalogue")

if mode == "list":
    for e in entries:
        print("\t".join(str(e.get(k, "")) for k in ("id", "tier", "group", "name")))
    print("TOTAL", len(entries))
elif mode == "counts":
    c = collections.Counter((e.get("group"), e.get("tier")) for e in entries)
    for k, v in sorted(c.items(), key=lambda kv: (str(kv[0][0]), str(kv[0][1]))):
        print(v, k)
    print(collections.Counter(e.get("tier") for e in entries))
    print(collections.Counter(e.get("group") for e in entries))
elif mode == "full":
    lo = int(sys.argv[3]); hi = int(sys.argv[4])
    for e in entries:
        n = int(e["id"].split("-")[1])
        if lo <= n <= hi:
            print("=" * 8, e["id"], "|", e.get("tier"), "|", e.get("group"), "|", e.get("name"))
            for k in ("whatYouGet", "inAeterna", "how", "needs"):
                print("  %s: %s" % (k, e.get(k)))
            extra = {k: v for k, v in e.items() if k not in ("id", "tier", "group", "name", "whatYouGet", "inAeterna", "how", "needs")}
            if extra:
                print("  extra:", json.dumps(extra)[:600])
