# make_altocumulus.py <T_AzrSkyHigh.png> <輸出.png> [種子]：在高空圖的 A 格加高積雲（一片片小雲塊排成波紋，成群、邊緣漸散）【提案】
import sys, numpy as np
from PIL import Image
from scipy import ndimage as nd
N, KM = 2048, 102.4
f = np.fft.fftfreq(N, 1 / N) / KM; FX, FY = np.meshgrid(f, f); R = np.random.default_rng(int(sys.argv[3]) if len(sys.argv) > 3 else 5); PX = N / KM
yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
def band(lo, hi, ax=1.0, ay=1.0, ang=0.0):
    c, s = np.cos(ang), np.sin(ang); k = np.hypot((FX * c + FY * s) * ax, (-FX * s + FY * c) * ay) + 1e-9
    a = np.exp(-(k * lo) ** 2) * (1 - np.exp(-(k * hi) ** 4)) / k
    h = np.fft.ifft2(a * np.fft.fft2(R.normal(size=(N, N)))).real; return ((h - h.mean()) / h.std()).astype(np.float32)
w1, w2 = band(3, 14), band(3, 14)
warp = lambda a, k: nd.map_coordinates(a, [yy + w1 * k * PX, xx + w2 * k * PX], order=1, mode="grid-wrap")
grp = warp(band(6, 30, .7, 1.4, .5), 1.2)                       # 大群與空隙
# 雲塊大小不一：小的一粒粒、大的連成片，由大尺度的圖決定哪裡用哪種；方向也彎來彎去，不是一整片同寬的水波紋
big = np.clip(.5 + .55 * warp(band(5, 22), 1.0), 0, 1); bend = np.clip(.5 + .6 * band(8, 30), 0, 1)
small = warp(band(.20, .55, 1.1, .9, .5), .09); mid = warp(band(.42, 1.3, 1.35, .75, .5), .11); mid2 = warp(band(.40, 1.2, .8, 1.3, .1), .11); large = warp(band(1.0, 3.6), .2)
cell = small * (1 - big) + (mid * bend + mid2 * (1 - bend)) * big + .55 * large; cell = cell / cell.std()
fine = .6 * band(.12, .4) + .5 * band(.09, .2)
m = np.clip((grp - .35 + .25 * large) / 1.2, 0, 1)                            # 群的邊緣：雲塊越來越小、越來越疏
v = np.clip((cell + .45 * fine - (1.25 - 2.1 * m)) / 2.6, 0, 1) * np.clip(m * 2.5, 0, 1)      # 濃淡慢慢過渡，不是一塊塊硬邊的白片
v = nd.gaussian_filter(v, .9, mode="wrap"); v = np.clip(v + .42 * m ** 1.5 * np.clip(.6 + .4 * cell, 0, 1), 0, 1)      # 群中間底下墊一層薄的，不是一顆顆散開的球
a = np.asarray(Image.open(sys.argv[1]).convert("RGBA")).copy(); a[..., 3] = np.round(v * 255).astype(np.uint8)
Image.fromarray(a, "RGBA").save(sys.argv[2], compress_level=3); print("覆蓋 %.2f" % (v > .1).mean())
if len(sys.argv) > 4: Image.fromarray((v * 255).astype(np.uint8)).resize((900, 900), 1).save(sys.argv[4])
