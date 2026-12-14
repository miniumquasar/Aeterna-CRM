# Classifies every Mac catalogue id and every built 9G/9I task; checks coverage and prints counts. Read-only on its inputs.
import json, re, sys, collections
cat = json.load(open(sys.argv[1], encoding="utf-8"))["items"]
tasks = json.load(open("tasks.json", encoding="utf-8"))
C = {}
def put(cls, ids):
    for i in ids.split():
        k = "M-%03d" % int(i)
        assert k not in C, k
        C[k] = cls
put("H", "6 18 19 20 22 55 92 102 105 120 140 145 149 150 153 161 181 183 184 187 188")
put("E", "1 3 4 5 7 8 10 13 23 24 25 26 31 35 36 38 39 41 45 51 54 56 57 58 59 60 62 63 64 65 68 69 70 71 72 73 74 75 76 77 78 80 87 88 89 90 93 94 95 97 98 99 104 106 107 108 109 111 112 113 114 115 117 118 122 123 131 133 134 135 136 137 142 144 147 151 152 155 156 157 158 159 160 162 163 169 171 172 173 180 189 190 192")
put("M", "2 9 11 14 21 27 28 29 30 32 33 34 37 42 43 46 47 49 50 61 66 82 84 91 96 103 110 116 119 121 124 126 129 132 139 141 143 146 148 154 166 167 168 170 174 182 185 186 191")
put("O", "12 15 16 17 40 44 48 52 53 67 79 81 83 85 86 100 101 125 127 128 130 138 164 165 175 176 177 178 179 193 194")
ids = [e["id"] for e in cat]
missing = [i for i in ids if i not in C]; extra = [i for i in C if i not in ids]
print("catalogue ids", len(ids), "classified", len(C), "missing", missing, "extra", extra)
names = {"H": "windows-has-it", "E": "windows-equivalent", "M": "mac-only", "O": "out-on-both"}
cnt = collections.Counter(C.values()); print({names[k]: v for k, v in cnt.items()})
# tasks
T = {}
rules = [
 ("M", r"^P9\.(60|61a?|62[a-d]?|63[c-e]|67[a-e]|68[fg]|70|71[pqs]|72|72a|72b|72d|72[nostu]|73[nop]|74u|75[cmn]|76[hkr]|77|77a|77[c-n]|77n[ab]|77o|77oa|77od|77oe)$"),
 ("H", r"^P9\.(63|63a|63b|64[ab]?|65[a-c]?|66[ab]?|71l|71la|71m|71u|71v|73m|73ma|73s|73t|73aa|75f|75o|77b)$"),
 ("E", r"^P9\.(67|67f|67g|68|68[a-e]|68[h-s]|71|71a|71aa|71b|71c|71d|71e|71f|71g|71h|71i|71j|71k|71n|71o|71r|71t|72c|72ca|72e|72f|72fa|72fb|72g|72h|72i|72j|72k|72l|72m|72p|72q|72r|73|73[a-l]|73[u-z]|73q|73r|73ab|74|74[a-t]|74[v-z]|74zc|74zd|75|75a|75b|75d|75e|75g|75h|75i|75j|76|76[a-g]|76i|76j|76[l-q]|77ob|77oc)$"),
]
for t in tasks:
    if not t["done"]: continue
    hit = [c for c, rx in rules if re.match(rx, t["id"])]
    assert len(hit) == 1, (t["id"], hit)
    T[t["id"]] = hit[0]
tc = collections.Counter(T.values()); print("built tasks", len(T), {names[k]: v for k, v in tc.items()})
if len(sys.argv) > 2:
    grp = collections.defaultdict(list)
    for e in cat: grp[(e["group"], C[e["id"]])].append(e["id"][2:])
    for k in sorted(grp): print(k, " ".join(grp[k]))
    for c in "HEMO": print(c, " ".join(i for i in T if T[i] == c))
