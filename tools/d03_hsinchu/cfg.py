"""46.40 新竹細部區（清大、陽明交大光復校區、新竹科學園區）共用設定。"""
import math, os
LAT0, LON0, S = 25.178, 121.410, 2.0
KX = 111320.0 * math.cos(math.radians(LAT0)) * S; KZ = 111320.0 * S
X0, Z0, TILE, NTX, NTZ, STEP = -91136, 76800, 2048, 9, 9, 8
NX, NZ = NTX * 256 + 1, NTZ * 256 + 1
X1, Z1 = X0 + TILE * NTX, Z0 + TILE * NTZ
GEO = os.environ.get('HSC_GEO', r'D:\Azure_Requiem\_geo\hsinchu')
SRC = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
def g2ll(x, z): return LON0 + x / KX, LAT0 - z / KZ
def ll2g(lon, lat): return (lon - LON0) * KX, (LAT0 - lat) * KZ
