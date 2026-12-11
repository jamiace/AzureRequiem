"""46.57：KTX2 檔頭（寬度、各層大小）"""
import struct
def width_of(p):
    with open(p, 'rb') as f: h = f.read(48)
    return struct.unpack_from('<I', h, 20)[0]
