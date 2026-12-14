import struct, sys
for p in sys.argv[1:]:
    b = open(p, 'rb').read()
    if b[:2] != b'BM':
        print(p, 'not a BMP'); continue
    size, _, _, off = struct.unpack_from('<IHHI', b, 2)
    hdr = struct.unpack_from('<I', b, 14)[0]
    w, h, planes, bpp, comp = struct.unpack_from('<iiHHI', b, 18)
    xppm, yppm = struct.unpack_from('<ii', b, 38)
    print(p.split('/')[-1], f'{w}x{h} bpp={bpp} compression={comp} header={hdr} ppm={xppm}x{yppm} bytes={len(b)}')
