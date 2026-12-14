import struct, sys, os

def info(path):
    with open(path, 'rb') as f:
        head = f.read(4096)
        if head[:2] != b'MZ':
            return None
        e_lfanew = struct.unpack_from('<I', head, 0x3c)[0]
        if e_lfanew + 256 > len(head):
            f.seek(0); head = f.read(e_lfanew + 512)
        if head[e_lfanew:e_lfanew+4] != b'PE\0\0':
            return None
        machine = struct.unpack_from('<H', head, e_lfanew + 4)[0]
        opt = e_lfanew + 24
        magic = struct.unpack_from('<H', head, opt)[0]
        ddir = opt + (112 if magic == 0x20b else 96)
        sec_off, sec_size = struct.unpack_from('<II', head, ddir + 8 * 4)
        dllchar = struct.unpack_from('<H', head, opt + 70)[0]
        return machine, magic, sec_off, sec_size, dllchar

root = sys.argv[1]
names = {0x8664: 'x64', 0x14c: 'x86', 0xaa64: 'arm64'}
for dirpath, dirs, files in os.walk(root):
    for fn in sorted(files):
        if fn.lower().endswith(('.exe', '.dll', '.node')):
            p = os.path.join(dirpath, fn)
            r = info(p)
            if r is None:
                print('not-PE', p); continue
            m, magic, off, size, dc = r
            print(f"{names.get(m, hex(m)):5} sig={'YES' if size else 'no '} sigbytes={size:6} {os.path.relpath(p, root)}")
