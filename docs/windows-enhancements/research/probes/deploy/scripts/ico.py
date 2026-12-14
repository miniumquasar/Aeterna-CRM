import struct, sys
p = sys.argv[1]
b = open(p, 'rb').read()
reserved, typ, count = struct.unpack_from('<HHH', b, 0)
print('file', p, 'bytes', len(b), 'reserved', reserved, 'type', typ, 'count', count)
for i in range(count):
    w, h, colors, res, planes, bpp, size, off = struct.unpack_from('<BBBBHHII', b, 6 + 16 * i)
    w = w or 256; h = h or 256
    sig = b[off:off+8]
    kind = 'PNG' if sig.startswith(b'\x89PNG') else 'BMP/DIB'
    print(f'  entry {i}: {w}x{h} colours={colors} planes={planes} bpp={bpp} bytes={size} offset={off} {kind}')
