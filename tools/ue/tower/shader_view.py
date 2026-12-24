# -*- coding: utf-8 -*-
"""把 AzrStorm.ush 原文用 clang 編成 C++，照 Unreal 的走法畫 1618／1736／1712／04 機位的小樣（比 tower_render.py 多了著色器自己的明暗、雨幕、金邊）。
  python shader_view.py <T_AzrStorm_Atlas.png> <輸出資料夾> <標籤> [1712 …] [--ush 另一份 AzrStorm.ush]
  泡泡雜訊用 make_real_cloud_textures.py 的同一組算式現算（和 T_AzrRealShape、T_AzrRealDetail 相同）。沒有用 Unreal 編過；大氣、天光用常數，顏色只能看相對關係。"""
import numpy as np, sys, os, subprocess
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE + '/..'); Image.MAX_IMAGE_PIXELS = None
# 機位同 tower_storm.SHOTS；太陽（相對 +y 往右，度）、日光、天光（漫射照度）、天空上下色。顏色是對著 r19 實拍調的
V = {'1712': ((-1635., -33007., 122.), -8, 11, 45, (-65, 11), (10., 7.8, 5.), (.32, .38, .46), ((.05, .15, .24), (.60, .50, .30))),
     '1618': ((766., -20316., 762.), 0, 5, 60, (-71, 23), (22., 19.5, 16.), (.42, .54, .72), ((.02, .14, .36), (.40, .50, .56))),
     '1736': ((766., -20316., 4572.), 0, 4, 40, (-62, 5.5), (34., 17., 6.), (.36, .36, .54), ((.10, .11, .30), (.62, .34, .20))),
     '04': ((-1635., -33007., 122.), 0, 11, 45, (-18, 11), (10., 7.8, 5.), (.32, .38, .46), ((.05, .15, .24), (.60, .50, .30))),      # 1712 的機位、太陽移到塔的左後方：看金邊
     '影片': ((3000., -30000., 14500.), 8, -8, 37.3, (40, 42), (22., 20., 17.5), (.45, .56, .76), ((.03, .12, .36), (.42, .52, .62))),      # 導演的客機影片 075332：離雲堆約 27 km、比雲頂高約 2 km、太陽在右後方
     '1600': ((766., -20316., 762.), 3, 5, 60, (-71, 27), (22., 19.8, 16.6), (.42, .54, .72), ((.02, .14, .36), (.40, .50, .56))),      # r21 下午雲塔（導演看過的那張）
     '20k': ((1500., -24000., 6096.), 10, 0, 40, (60, 32), (22., 20., 17.), (.45, .56, .76), ((.03, .12, .36), (.42, .52, .62))),      # 20,000 ft 平視塔身中段
     '塔底': ((7000., -19000., 500.), 14, 5, 45, (-30, 11), (10., 7.8, 5.), (.32, .38, .46), ((.05, .15, .24), (.60, .50, .30))),      # 塔底的暗雲帶和雨幕
     'rain': ((-19500., -15000., 500.), 14, 5, 40, (-18, 11), (10., 7.8, 5.), (.32, .38, .46), ((.05, .15, .24), (.60, .50, .30))),      # 左邊那段雨的近看
     'back': ((-1635., -33007., 122.), 8, 11, 45, (178, 11), (10., 7.8, 5.), (.32, .38, .46), ((.05, .15, .24), (.30, .36, .40)))}      # 順光：不可以多一圈描邊


def tone(a): a = np.maximum(a, 0); a = a * (2.51 * a + .03) / (a * (2.43 * a + .59) + .14); return (np.clip(a, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)


def compile_(ush, d):
    s = open(ush, encoding='utf-8').read().replace('#pragma once', ''); open(d + '/shader.inc', 'w', encoding='utf-8').write(s); exe = d + '/view'
    subprocess.check_call(['clang++', '-std=c++17', '-O3', '-march=native', '-ffast-math', '-pthread', '-w', '-Xclang', '-cl-single-precision-constant', '-I', d] + (['-DHAS_RAIN'] if 'AzrStorm_Rain(' in s else []) + [HERE + '/shader_view.cpp', '-o', exe]); return exe


def atlas(fn, d):
    A = np.asarray(Image.open(fn)); f = d + '/vol.bin'; o = open(f, 'wb')
    for k in range(512): o.write(A[k // 16 * 512:(k // 16 + 1) * 512, k % 16 * 1024:(k % 16 + 1) * 1024].tobytes())
    o.close(); return f


def noise(d):
    import make_real_cloud_textures as M; q = lambda a: np.clip(np.asarray(a) * 255 + .5, 0, 255).astype(np.uint8)
    q(np.stack([M.norm(M.fbm(128, 3, 4, 3))] + [M.worley(128, f, 3) for f in (4, 8, 16)], -1)).tofile(d + '/s1.bin'); q(np.stack([M.worley(64, f, 3) for f in (4, 8, 16)] + [M.norm(1 - np.abs(M.fbm(64, 4, 3, 3)))], -1)).tofile(d + '/s2.bin'); return d + '/s1.bin', d + '/s2.bin'


def view(exe, vol, s1, s2, d, L, W=960, H=540, n=1024):
    c, yaw, p, fov, sun, sc, sk, sky = V[L]; o = d + '/o.bin'; print(L, subprocess.check_output([exe, vol, s1, s2, o, str(W), str(H)] + ['%g' % q for q in (*c, yaw, p, fov, *sun, *sc, *sk)] + [str(n)]).decode().strip(), flush=True)
    a = np.fromfile(o, np.float32).reshape(H, W, 4); y = np.tan(np.radians(fov / 2)) * (1 - 2 * (np.arange(H) + .5) / H); el = np.degrees(np.arctan(y)) + p; t = np.clip(el / 24, 0, 1)[:, None, None] ** .7; f = lambda q: np.array(q, np.float32)
    bg = (f(sky[1]) * (1 - t) + f(sky[0]) * t) * np.ones((1, W, 1)); g = np.clip(-el / 14, 0, 1)[:, None, None] ** .4; bg = np.where((el < 0)[:, None, None], f((.20, .24, .28)) * (1 - g) + f((.03, .08, .14)) * g, bg); return tone(a[..., :3] + a[..., 3:] * bg)


if __name__ == '__main__':
    a = sys.argv[1:]; ush = a.pop(a.index('--ush') + 1) if '--ush' in a else HERE + '/../../../ue/Shaders/AzrStorm.ush'; a = [q for q in a if q != '--ush']; fn, out, tag = a[:3]; d = out + '/tmp_' + tag; os.makedirs(d, exist_ok=True)
    exe = compile_(ush, d); vol = atlas(fn, d); s1, s2 = noise(d)
    for L in a[3:]: Image.fromarray(view(exe, vol, s1, s2, d, L)).save('%s/%s_%s.png' % (out, L, tag))
    os.remove(vol)
