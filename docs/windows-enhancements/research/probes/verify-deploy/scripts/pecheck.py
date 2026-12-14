import struct, sys, re
def info(path):
    with open(path,'rb') as f:
        data=f.read()
    pe=struct.unpack_from('<I',data,0x3c)[0]
    assert data[pe:pe+4]==b'PE\0\0'
    opt=pe+24
    magic=struct.unpack_from('<H',data,opt)[0]
    ddoff = opt + (96 if magic==0x10b else 112)
    sec_rva,sec_size=struct.unpack_from('<II',data,ddoff+4*8)
    m=re.search(rb'<assembly.*?</assembly>',data,re.S)
    man=m.group(0).decode('utf8','replace') if m else None
    return sec_size, man
for p in sys.argv[1:]:
    s,man=info(p)
    print(p, 'SIGNATURE' if s else 'unsigned', s)
    if man and '--manifest' in sys.argv[0:1]: pass
    if man and p.endswith('Setup 5.1.0.exe'):
        print(man[:3000])
