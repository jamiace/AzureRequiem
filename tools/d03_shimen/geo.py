"""46.22：石門 NLSC 拼圖（z18，col0 219344、row0 112386）像素 ↔ 經緯度 ↔ 遊戲座標"""
import math
NN = 256 * 2 ** 18; C0, R0 = 219344, 112386
LAT0, LON0, S = 25.178, 121.410, 2.0
KX = 111320.0 * math.cos(math.radians(LAT0)) * S; KZ = 111320.0 * S
def px2ll(X, Y):
    lon = (X + C0 * 256) / NN * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (Y + R0 * 256) / NN))))
    return lon, lat
def ll2px(lon, lat):
    return (lon + 180) / 360 * NN - C0 * 256, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * NN - R0 * 256
def ll2g(lon, lat): return (lon - LON0) * KX, -(lat - LAT0) * KZ
def g2ll(x, z): return LON0 + x / KX, LAT0 - z / KZ
def img2g(x, y, sc, X0, Y0):
    """縮圖（比例 sc、左上角在全圖 (X0, Y0)）的像素 → 遊戲座標"""
    return ll2g(*px2ll(x / sc + X0, y / sc + Y0))
