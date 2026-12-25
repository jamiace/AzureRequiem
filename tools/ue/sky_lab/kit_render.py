# -*- coding: utf-8 -*-
"""雲端離線實拍：直接執行 ue/Shaders/AzrSkyKit.ush 原文（Slang、CPU），配真的分布圖和 ue_sky.py 的大氣，畫出某張拍圖清單會長什麼樣子。
用途：上 ROG 前先淘汰。不是 Unreal：日光遮蔽取樣、步長、海面、曝光是自己重做的近似。
準備（一次）：pip install slangpy；python3 ../make_sky_kit.py /tmp/kit；python3 ../make_real_cloud_textures.py /tmp/realtex
用法：python3 kit_render.py <shots.json> <輸出資料夾> [名字…] [--w 640] [--q 0.6]（q 小＝步子細、慢）"""
import copy, json, os, subprocess, sys, tempfile
from multiprocessing import get_context
import numpy as np
from PIL import Image
from scipy import ndimage as nd
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.abspath(HERE + "/../../.."); CACHE = os.environ.get("AZR_KIT_CACHE", "/tmp/kit_render_tex")
OUTD = "/mnt/project-files/Azure_Requiem/ue_cloud_out"; Image.MAX_IMAGE_PIXELS = None
KIT = dict(ACov=.62, ABaseM=1500, AThickM=650, AKm=64, ADir=20, AOffE=0, AOffN=0, ARag=1, BCov=.25, BBaseM=3800, BThickM=260, BKm=60, BDir=50, BOffE=0, BOffN=0, BMix=0, CAmt=.6, CBaseM=8200, CKm=90, CDir=60, COffE=0, COffN=0, UCov=0, UBaseM=900,
           UThickM=1600, UKm=64, UDir=0, UOffE=0, UOffN=0, Dens=.03, Shade=1, Lit=.9, Warm=1, FogTopM=620, GndOn=1)
import re
CLEAR = dict(CloudRealMsOcclusion=.85, CloudRealSky=1, SkyRealMie=.0015, SkyRealAerial=.6, PostExposureBias=-.47, PostContrast=1.22, PostSaturation=1.38, SunCloudLight=4., PostManualEV=12.743)      # 晴天預設（preset clear）蓋掉的總表預設
GAIN = [[1.12, 1.10, 1.04], [.72, .76, .77]]      # 雲的天光、日光倍率（三色）：認可的 05、08、09、r27 的 14,000 ft 與 r29 的 30,000 ft 白天雲海五張一起對，白天日落同一組（2026-12-25，雲的平均差 5.7、6.3、4.3、12.5、12.5 階）
_T = open(ROOT + "/ue/Source/AzrWeather/Public/Core/AzrWeatherParamTable.h", encoding="utf-8").read()
DEF = {m[0]: float(m[1]) for m in re.findall(r"X\((\w+),\s*\w+,\s*\w+,\s*[^,]+,\s*[-\d.e]+,\s*[-\d.e]+,\s*([-\d.e]+),", _T)}
DEF.update(CLEAR); KIT = {n: DEF.get("CloudRealKit" + n, v) for n, v in KIT.items()}; KIT.update({m[12:]: DEF[m] for m in DEF if m.startswith("CloudRealKit") and len(m) > 12})


def textures(R=None):
    """R、B 換成現在 ROG 用的那兩張；A 是低雲第四版、G 是 make_sky_kit 的"""
    os.makedirs(CACHE, exist_ok=True)
    if not os.path.exists(CACHE + "/h.npy"):      # 每種天空自己的高空雲：環境變數 AZR_KIT_HIGH＝make_sky_highs.py 的輸出資料夾，沒給就空白
        H = np.zeros((4096, 4096, 4), "f4"); g = os.environ.get("AZR_KIT_HIGH"); o = []
        if not g: print("注意：沒給 AZR_KIT_HIGH，高空薄雲（CDir 有小數的）會是空白，次數和畫面都少了薄雲")
        for k in range(16):
            if g and os.path.exists(f"{g}/tiles/{k + 4}.npy"): y, x = k % 4 // 2 * 2048, k % 2 * 2048; H[y:y + 2048, x:x + 2048, k // 4] = np.load(f"{g}/tiles/{k + 4}.npy")
        while True:
            o.append(np.round(np.clip(H, 0, 1) * 65535).astype("u2").reshape(-1, 4))
            if H.shape[0] == 1: break
            H = H.reshape(H.shape[0] // 2, 2, -1, 2, 4).mean((1, 3))
        np.save(CACHE + "/h.npy", np.concatenate(o).view("u4").ravel())
    if os.path.exists(CACHE + "/m.npy") and os.path.exists(CACHE + "/b.npy"): return
    K = np.load("/tmp/kit/kit.npy").astype("f4"); K[..., 0] = np.load(R or OUTD + "/連片層積雲/現用R_4096.npy"); K[..., 3] = np.load(os.environ.get("AZR_KIT_A", OUTD + "/散布積雲群與雲海/第四版_高雲堆/A_第四版_4096.npy")); q = np.asarray(Image.open(OUTD + "/高空雲一組/T_AzrHigh.png"), "f4").reshape(2048, 2, 2048, 2, 4).mean((1, 3)) / 255.
    K[..., 2] = np.block([[q[..., 0], q[..., 1]], [q[..., 2], q[..., 3]]])      # 四格：羽毛、薄幕／鉤卷雲、濃片。鉤卷雲的新圖只在 ROG，這裡用舊的細波紋代替
    o = []
    while True:
        o.append(np.round(np.clip(K, 0, 1) * 65535).astype("u2").reshape(-1, 4))
        if K.shape[0] == 1: break
        K = K.reshape(K.shape[0] // 2, 2, -1, 2, 4).mean((1, 3))
    np.save(CACHE + "/m.npy", np.concatenate(o).view("u4").ravel())
    B = np.load(os.environ.get("AZR_KIT_B", OUTD + "/連片層積雲/T_AzrSkyKitB.npy")).astype("f4") / 65535.; G = np.load(os.environ.get("AZR_KIT_BU", OUTD + "/散布積雲群與雲海/第七版_圓拱雲堆/G_第七版_4096.npy")).astype("f4") / 65535.; D = os.environ.get("AZR_KIT_BS", OUTD + "/散布積雲群與雲海/第八版_小積雲加碎片/B_小積雲_4096.npy"); D = np.load(D).astype("f4") / 65535.; V = np.load(os.environ.get("AZR_KIT_BA", OUTD + "/散布積雲群與雲海/第七版_圓拱雲堆/A_遮蔽_4096.npy")).astype("f4") / 65535.; B = np.stack([B, G, D, V], -1); o = []      # 第二張分布圖
    while True:
        o.append(np.round(B * 65535).astype("u2").reshape(-1, 4))
        if B.shape[0] == 1: break
        B = B.reshape(B.shape[0] // 2, 2, -1, 2, 4).mean((1, 3))
    np.save(CACHE + "/b.npy", np.ascontiguousarray(np.concatenate(o)).view("u4").ravel())
    for n, f, t in (("s", "T_AzrRealShape", 128), ("d", "T_AzrRealDetail", 64)):
        a = np.asarray(Image.open(f"/tmp/realtex/{f}_Atlas.png").convert("RGBA"), "f4"); c = a.shape[1] // t; V = np.stack([a[z // c * t:z // c * t + t, z % c * t:z % c * t + t] for z in range(t)]); o = []
        while True:
            o.append(np.round(V).astype("u1").reshape(-1, 4))
            if V.shape[0] == 1: break
            k = V.shape[0] // 2; V = V.reshape(k, 2, k, 2, k, 2, 4).mean((1, 3, 5))
        np.save(f"{CACHE}/{n}.npy", np.concatenate(o).view("u4").ravel())


_KC = {}      # 同一支程式連算很多張時沿用：工作程序、編好的著色器、貼圖


def _shader():
    src = tuple(open(f, encoding="utf-8").read() for f in [f"{ROOT}/ue/Shaders/{n}.ush" for n in ("AzrSkyKit", "AzrCloud", "AzrValleyFog", "AzrFarPano", "AzrThin")] + [HERE + "/kit_render.slang"])
    if _KC.get("src") != src: _KC["sh"] = _shader_new(); _KC["src"] = src
    return _KC["sh"]


def _shader_new():
    d = tempfile.mkdtemp()
    for f in ("AzrSkyKit.ush", "AzrCloud.ush", "AzrValleyFog.ush", "AzrFarPano.ush", "AzrThin.ush"):
        s = open(f"{ROOT}/ue/Shaders/{f}", encoding="utf-8").read().replace("/Project/AzrWeather/", "")
        open(f"{d}/{f}", "w", encoding="utf-8").write(s.replace("Texture2D ", "FT2 ").replace("Texture3D ", "FT3 ") if "Kit" in f or "Fog" in f or "Far" in f or "Thin" in f else s)
    s = open(HERE + "/kit_render.slang", encoding="utf-8").read(); u = open(f"{d}/AzrSkyKit.ush", encoding="utf-8").read()
    names = [n.strip() for l in re.search(r"struct AzrKit\s*\{(.*?)\};", re.sub(r"//.*", "", u), re.S)[1].split(";") if "2D" not in l and "FT2" not in l for n in l.replace("float", "").split(",") if n.strip()]
    s = s.replace("//KITSET", "".join(f"K.{n} = E[{140 + i}];" for i, n in enumerate(names)))
    open(d + "/r.slang", "w", encoding="utf-8").write(s); return d, names


def _work(a):
    d, E, sun, px, far = a; import slangpy as sp
    U = sp.BufferUsage
    if "dev" not in _KC: _KC["dev"] = sp.create_device(type=sp.DeviceType.cpu)
    dev = _KC["dev"]; b = lambda v: dev.create_buffer(element_count=v.size // (2 if v is px else 1), struct_size=8 if v is px else 4, usage=U.shader_resource, data=np.ascontiguousarray(v))
    if _KC.get("d") != d:
        s = dev.create_slang_session(sp.SlangCompilerOptions({"include_paths": [d], "defines": {"EXTK": "1.0"}})); m = s.load_module(d + "/r.slang")
        _KC["k"] = dev.create_compute_kernel(s.link_program([m], [m.entry_point("render")])); _KC["d"] = d
    k_ = os.path.getmtime(f"{CACHE}/b.npy")
    if _KC.get("tk") != k_: _KC["tk"] = k_; _KC["t"] = dict(TexG=b(_gnd()), **{t: b(np.load(f"{CACHE}/{x}.npy")) for t, x in dict(TexM="m", TexB="b", TexH="h", TexS="s", TexD="d").items()})
    n = len(px); o = dev.create_buffer(element_count=2 * n, struct_size=16, usage=U.unordered_access | U.copy_source)
    _KC["k"].dispatch([n, 1, 1], vars=dict(E=b(E), Sun=b(sun), Px=b(px), Far=b(far), Out=o, **_KC["t"])); return o.to_numpy().view("f4").reshape(n, 2, 4)


def _pool():
    if "p" not in _KC: _KC["p"] = get_context("spawn").Pool(4)
    return _KC["p"]


def _gnd():
    p = os.environ.get("AZR_FOG_GND", OUTD + "/島嶼/地面高度圖/T_AzrFogGround.png"); return np.array(Image.open(p).convert("RGBA")).view("u4").ravel() if os.path.exists(p) else np.zeros(1024 * 1024, "u4")


def _tool():
    """太陽位置、網頁天光表（和導演程式同一份 C++）"""
    o = "/tmp/kit_render_sun"
    if not os.path.exists(o):
        S = ROOT + "/ue/Source/AzrWeather"; subprocess.check_call(["g++", "-std=c++20", "-O1", "-I" + S + "/Public", HERE + "/kit_render_sun.cpp", S + "/Private/Core/AzrWebSky.cpp", S + "/Private/Core/AzrSunMoon.cpp", "-o", o])
    return o


def sun_of(shot):
    v = subprocess.check_output([_tool(), "sun", str(shot["time"]), *map(str, shot.get("date", [2026, 3, 20]))], text=True).split(); return [float(x) for x in v]      # 太陽方位、仰角、月亮方位、仰角


AIR_GAIN = np.exp2([1.35, 1.30, 1.29])      # 日落天空的亮度倍率（ue_air 用）：18:00、18:12、18:19 三張實拍對出來的，三色幾乎一樣，表示顏色本身沒有再偏（2026-12-25）
NIGHT_GAIN = 2.05      # 夜裡雲的亮度，對 r25 月亮破雲實拍出來的（2026-12-25）
NIGHT_LUM = 6855.      # 夜裡畫面值 1 對應的亮度；預覽最後會除回來，數字多少不影響結果


def _night_inputs(sel, maz, mel, p):
    """導演程式的 CloudNightAmbient、MoonCloudLight（AzrWebSky：WebNightAmount、WebMoonWeight）"""
    t = np.clip((np.sin(np.radians(sel)) + .15) / .49, 0, 1); n = 1 - t * t * (3 - 2 * t); w = _ss(-6, -12, sel) * _ss(0, 1, (np.sin(np.radians(mel)) - .01) / .2)
    a, e = np.radians(maz), np.radians(mel); return dict(amb=np.array([.012, .021, .034]) * n * NIGHT_LUM, moon=np.array([.70, .84, 1.15]) * p.get("MoonWebCloud", .1) * w * 120000 / 1.7505, dir=[np.cos(e) * np.sin(a), np.cos(e) * np.cos(a), np.sin(e)], n=float(n))


def _ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def _night_amount(sel, late=0.): t = np.clip((np.sin(np.radians(sel)) + .15) / .49, 0, 1); return float((1 - t * t * (3 - 2 * t)) * (1 - late * (1 - _ss(-5, -11, sel))))      # AzrWebSky NightDomeAmount


def _night_sea(F, sky_, el, az, dep, maz, mel, x, h, moon=1.):
    """AzrOceanV2.ush 夜海：映同方位的夜空、最遠處接海平線的天、月光一段段橫向亮片。浪的明暗、水色、島的倒影沒算；沒化開的浪面起伏用 0.012（粗估）"""
    tc = np.tan(np.radians(dep)); col = np.where(sky_[..., None], F, np.nan); hz = int(np.nonzero(sky_[:, 0])[0].max()); w = F.shape[1]
    col = np.stack([nd.gaussian_filter1d(np.nan_to_num(col[..., j]), w / 45, axis=1) for j in range(3)], -1)
    yy = np.interp(np.degrees(np.arctan(np.clip(.05 + 1.15 * tc, .04, .8))).ravel(), el[::-1, w // 2], np.arange(h)[::-1]).reshape(tc.shape)
    s24 = np.stack([nd.map_coordinates(col[..., j], [np.minimum(yy, hz), x - .5], order=1, mode="nearest") for j in range(3)], -1)
    h24 = np.broadcast_to(col[max(hz - max(int(h * .034), 1), 0)][None], F.shape); c = np.sin(np.radians(dep)) + .9 * .012 ** .5
    f, far = (.02 + .98 * (1 - np.clip(c, 0, 1)) ** 5)[..., None], np.exp(-tc / .025)[..., None]; out = s24 * f + (h24 * .8 - s24 * f) * .75 * far
    out = out + np.nanmean(np.where(sky_[..., None], F, np.nan), (0, 1)) * [.70, .95, 1.10] * .08 * (1 - .75 * far)      # AZR_SEA24_BODY；頭頂的天用整張平均代替
    d = np.radians(np.abs((az - maz + 180) % 360 - 180)); wm = .016 + .24 * tc + .03 * np.radians(max(mel, 0))
    g = (np.exp(-.5 * (d / wm) ** 2) + .16 * np.exp(-d / (2.2 * wm))) * _ss(.02, .10, np.sin(np.radians(mel))) * (.35 + .65 * np.exp(-tc / .12)) * (.25 + .75 * _ss(0, .02, tc))
    return out + np.array([.88, .96, 1.12]) * (g * moon * .4 * 7 * np.nanmean(np.where(sky_, F.mean(-1), np.nan)))[..., None]      # 月亮那一帶的天用整張平均代替；亮片取平均 0.4


def _afterglow(ra, el, sel):
    """AzrNight.ush AzrNight_Afterglow：畫面值與要蓋掉多少"""
    k = (1 - _ss(-3, 1, sel)) * _ss(-11, -4, sel); c = .5 + .5 * np.cos(np.radians(ra)); e = np.maximum(np.sin(np.radians(el)), 0); w = c ** 3; lo, hi = np.exp(-e / .05), np.exp(-e / .17)
    return k * np.concatenate([np.array([1., .36, .07]) * (.42 * w * w * lo)[..., None] + np.array([.8, .3, .26]) * (.2 * w * hi)[..., None] + np.array([.3, .17, .26]) * (.1 * hi)[..., None], np.clip(.8 * w * lo + .45 * w * hi + .2 * hi, 0, 1)[..., None]], -1)


def night_sky(az, el, maz, mel, sel, hour, pix, stars=1., fine=0.):
    """AzrNight.ush 的夜空（漸層、亮星、月盤、月暈；不含銀河照片）。回傳畫面值"""
    az, el = np.radians(az), np.radians(el); d = np.stack([np.cos(el) * np.sin(az), np.sin(el), -np.cos(el) * np.cos(az)], -1); a, e = np.radians(maz), np.radians(mel); m = np.array([np.cos(e) * np.sin(a), np.sin(e), -np.cos(e) * np.cos(a)])
    ab = _ss(-.055, .11, d[..., 1])[..., None]; k = np.sqrt(np.maximum(d[..., 1], 0))[..., None]; sky = np.array([.045, .07, .115]) * (1 - k) + np.array([.021, .043, .079]) * k
    def hsh(x, y):
        h = np.stack([x * .1031, y * .1030, x * .0973], -1) % 1; h = h + (h * (h[..., [1, 2, 0]] + 33.33)).sum(-1, keepdims=True); return ((h[..., 0] + h[..., 1]) * h[..., 2]) % 1, ((h[..., 0] + h[..., 2]) * h[..., 1]) % 1
    pole = np.array([0, .407, -.914]); sp = hour * np.pi / 12; st = d * np.cos(sp) + np.cross(pole, d) * np.sin(sp) + pole * (d @ pole)[..., None] * (1 - np.cos(sp))
    c = np.stack([np.arctan2(st[..., 2], st[..., 0]) / 6.2831853 + .5, np.arccos(np.clip(st[..., 1], -1, 1)) / np.pi], -1) * 164; i = np.floor(c); hx, hy = hsh(i[..., 0], i[..., 1]); ox, oy = hsh(i[..., 0] + 13, i[..., 1] + 13)
    l = np.hypot(c[..., 0] - i[..., 0] - .22 - .56 * ox, c[..., 1] - i[..., 1] - .22 - .56 * oy); r = .025 + .063 * hy * hy; aa = np.clip(pix * 164 * .16, .004, .2); sd = np.maximum(r, aa * .65)
    s = (1 - _ss(sd * .22, sd + aa, l)) * (r * r / sd ** 2) * (.19 + .76 * hy ** 3) + .085 * (1 - _ss(sd, sd * 3.8 + aa, l)) * hy; sky = sky + (1 - fine) * stars * ab * (np.where(hx < .99, 0, s) * _ss(-3, -8, sel))[..., None] * np.array([.8, .87, 1])
    if fine > 0:      # 細星星（AzrNight_StarsFine）
        A = np.abs(st); f = np.argmax(A, -1); q = np.where((f == 0)[..., None], st[..., [1, 2]], np.where((f == 1)[..., None], st[..., [0, 2]], st[..., [0, 1]])) / np.max(A, -1)[..., None]; f = 2 * f + (np.take_along_axis(st, f[..., None], -1)[..., 0] <= 0)
        def lay(f, g, ch):
            c = (q * .5 + .5) * g; i = np.floor(c); X, Y = i[..., 0] + f * 61, i[..., 1] + f * 113; hx, hy = hsh(X + 7, Y + 7); ox, oy = hsh(X + 29, Y + 29); U = lambda a, b: np.stack([a, b, np.ones_like(a)], -1) / np.sqrt(a * a + b * b + 1)[..., None]; l = np.linalg.norm(U(q[..., 0], q[..., 1]) - U((i[..., 0] + .2 + .6 * ox) / g * 2 - 1, (i[..., 1] + .2 + .6 * oy) / g * 2 - 1), axis=-1)
            return np.where(hx < ch, 0, np.exp(-l * l / (2 * max(pix * .62, .00035) ** 2)) * (.1 + .9 * hy ** 7))[..., None], _ss(0, .6, hx * 131 % 1)[..., None]
        (b0, h0), (b1, _) = lay(f, 40., .93), lay(f + 6, 90., .95); sky = sky + fine * stars * ab * _ss(-3, -8, sel) * _ss(0, .1, 1 - d @ m)[..., None] * ((np.array([1, .8, .62]) * (1 - h0) + np.array([.74, .86, 1]) * h0) * b0 + np.array([.86, .92, 1]) * b1 * .3)
    r = np.degrees(np.arccos(np.clip(d @ m, -1, 1))) / np.degrees(.0094); ma = _ss(-.018, .12, m[1]); aa = np.clip(pix / .0094, .015, .65)
    return sky + ma * (np.array([.8, .83, .9]) * ((1 - _ss(1 - aa, 1 + aa, r)) * .82 * 1.45)[..., None] + ab * np.array([.12, .19, .34]) * (np.exp(-r * .34) * .35)[..., None] * (r < 26)[..., None])


def _bloom(F, amt):
    """引擎的泛光：六層大小不同的模糊疊加（畫面寬的 0.3～64%）。寬的幾層會把上方的藍天帶一點到貼海的橘色裡"""
    w = F.shape[1]; G = np.minimum(F, np.percentile(F, 99.7)); o = F.copy()
    for t, z in ((.3465, .3), (.138, 1), (.1176, 2), (.066, 10), (.066, 30), (.061, 64)): o = o + amt * t * np.stack([nd.gaussian_filter(G[..., j], z / 600 * w, mode="nearest") for j in range(3)], -1)
    return o


def clamp(p):
    """引擎的參數表會把超出範圍的值夾回上下限；這裡照做並印出來，不然小樣會比 Unreal 亮"""
    t = {m[1]: (float(m[2]), float(m[3])) for m in re.finditer(r"X\((\w+),\s*\w+,\s*\w+,\s*[^,]+,\s*(-?[\d.]+),\s*(-?[\d.]+),", open(ROOT + "/ue/Source/AzrWeather/Public/Core/AzrWeatherParamTable.h", encoding="utf8").read())}; o = dict(p)
    for k, v in p.items():
        if k in t and not t[k][0] <= v <= t[k][1]: o[k] = min(max(v, t[k][0]), t[k][1]); print(f"超出引擎範圍：{k} {v} → {o[k]}")
    return o


def sheet_top(K):
    """鏡頭低於這個高度（m）時兩層薄雲都整份畫在天空球上（AzrKit_SheetK＝1）。高度表讀著色器原文"""
    u = open(f"{ROOT}/ue/Shaders/AzrSkyKit.ush", encoding="utf-8").read(); t = [[float(x) for x in r.split(",")] for r in re.findall(r"\{([-\d., ]+)\}", u[u.index("AZR_KIT_HI[50][11] = {"):u.index("AzrKitHi AzrKit_Hi(")])]; n = int(np.floor((K["CDir"] % 1) * 100 + .5)) - 1
    return (K["CBaseM"] if n < 0 or n > 24 else min(r[3] for r in t[2 * n:2 * n + 2] if r[1] > 0)) + 250 - 2000


_PANO = {}


def _pano(march, E, px, far, pn, yaw):
    """遠景圖小樣（ue/Shaders/AzrFarPano.ush）。pn：back_m、back_yaw＝圖是在幾公尺前、往哪個方向拍的；w、h＝圖多大（預設同引擎；低解析度那一圈是 1536×96）；seed＝第幾輪；step＝步長倍率。
    看連續畫面：rounds＝[新的一輪, 前一輪]，各一個 dict（back_m、w、h…，加 key 就記住那張圖，下一格同一個 key 不重算）、fade＝新的佔幾成；margin＝圖比畫面多算幾度。只算畫面用得到的那一塊"""
    fr = (25, 10); N = march(E, px, far, 1, fr); Tn = N[:, 0, 3:4]; d = np.stack([np.cos(px[:, 1]) * np.sin(px[:, 0]), np.cos(px[:, 1]) * np.cos(px[:, 0]), np.sin(px[:, 1])], -1)

    def one(r):
        W, H = r.get("w", 6144), r.get("h", 384); y = np.radians(r.get("yaw", yaw) + r.get("back_yaw", 0)); mv = np.array([np.sin(y), np.cos(y), 0]) * r.get("back_m", 0)
        vf = lambda e: (np.sqrt(196 + 88 * np.maximum(np.degrees(e) + 2, 0)) - 14) / 44 * H - .5; uf = lambda a: a / (2 * np.pi) * W - .5
        if r.get("key") in _PANO: G, r0, c0 = _PANO[r["key"]]
        else:
            m = np.radians(r.get("margin", 2.9)); c0, c1 = int(np.floor(uf(px[:, 0].min() - m))), int(uf(px[:, 0].max() + m)) + 2; r0, r1 = max(int(vf(px[:, 1].min() - m)), 0), min(int(vf(px[:, 1].max() + m)) + 2, H)
            rr, cc = np.mgrid[r0:r1, c0:c1]; v = (rr + .5) / H; E2 = E.copy(); E2[0:3] -= mv.astype("f4")      # E[:3]＝東、北、高
            G = march(E2, np.stack([(cc + .5) / W * 2 * np.pi, np.radians(-2 + 14 * v + 22 * v * v)], -1).reshape(-1, 2).astype("f4"), np.full(rr.size, 1e9, "f4"), 3, (r.get("seed", 0), r.get("step", 1))).reshape(*rr.shape, 8); G[..., 7] *= 1 - G[..., 3]
            if r.get("key") is not None: _PANO[r["key"]] = G, r0, c0
        smp = lambda a, e: np.stack([nd.map_coordinates(G[..., k], [vf(e) - r0, uf(a) - c0], order=1, mode="nearest") for k in range(8)], -1); k = lambda n: E[140 + _shader()[1].index(n)]; lay = k("ABaseM") + .4 * k("AThickM") if k("ACov") > 0 else k("UBaseM") + .4 * k("UThickM") if k("UCov") > 0 else k("BBaseM")
        def move(D):
            w = d * D + mv; e = np.arcsin(w[:, 2] / np.linalg.norm(w, axis=1)); a = np.arctan2(w[:, 0], w[:, 1]); return a + 2 * np.pi * np.round((px[:, 0] - a) / (2 * np.pi)), e
        up = np.maximum(d[:, 2], -.02); Dl = np.clip((np.sqrt(up * up + max(lay - E[2], 100.) / 3180000.) - up) * 6360000., 10000., 90000.); a, e = move(Dl[:, None]) if r.get("back_m") else (px[:, 0], px[:, 1])
        for _ in range(3 if r.get("back_m") else 0):      # AzrFar_Find
            q = smp(a, e); D = np.where(q[:, 3] < .997, q[:, 7] / np.maximum(1 - q[:, 3], .003), Dl)[:, None]; a, e = move(D)
        return smp(a, e)
    R = pn.get("rounds", [pn]); f = pn.get("fade", 1.); q = one(R[0]) if len(R) < 2 or f >= 1 else one(R[0]) * f + one(R[1]) * (1 - f); Tf = q[:, 3:4]; O = np.zeros_like(N)
    O[:, 0, :3] = N[:, 0, :3] + Tn * q[:, :3]; O[:, 1, :3] = N[:, 1, :3] + Tn * q[:, 4:7]; O[:, 0, 3:] = Tn * Tf; an, af = 1 - Tn[:, 0], Tn[:, 0] * (1 - Tf[:, 0])
    O[:, 1, 3] = np.where(an + af > 1e-4, (N[:, 1, 3] * an + q[:, 7] / np.maximum(1 - Tf[:, 0], 1e-4) * af) / np.maximum(an + af, 1e-4), 0); return O


def render(shot, w=640, sky=None, q=1., ev=None, parts=False):
    """shot＝拍圖清單的一張。sky＝(ue_sky 參數) 可指定大氣元件的值，不給就照導演程式換算"""
    from base_ue import component
    from ue_sky import Sky, merged
    textures(); p = clamp(shot["params"]); A = {n: p.get(n, DEF.get(n, 0.)) for n in ("SkyRayleighScale", "SkyDuskRayleigh", "SkyOzone", "SkyDuskOzone", "SkyRealMie", "SkyMieAnisotropy", "SkyMieHeight", "SkyRealAerial", "PostRealDuskEV", "PostExposureBias", "PostContrast", "PostSaturation",
                                                                                       "PostWhiteTemp", "OceanReflection", "CloudRealSky", "SunCloudLight", "PostManualEV", "SkyDuskMieMin")}
    A["DuskHiSat"] = .5; saz, sel, maz, mel = sun_of(shot); saz, sel = shot.get("sun", (saz, sel)); c = merged(component(A, sel)); c["PostProcess"]["FixedEV100"] = ev or float(np.interp(sel, [7, 18], [14.5, A["PostManualEV"]]))      # 日落照認可的 08、09 對出來（relight.EV）；白天用引擎的值（和 r22 20,000 ft 實拍的天空差不到 0.3 級）
    ft = shot["pos_ft"][2]; ss = lambda a, b: (lambda t: t * t * (3 - 2 * t))(float(np.clip((ft - a) / (b - a), 0, 1)))      # 導演程式：爬高收曝光（8,000～28,000 呎收 0.6 級）、PostHighDim（5,000～14,000 呎），只在白天
    c["PostProcess"]["AutoExposureBias"] -= (.6 * ss(8000, 28000) * (p.get("CloudRealSky", 1) > .5) + p.get("PostHighDim", 0) * ss(5000, 14000)) * float(np.clip((sel - 2) / 15, 0, 1))
    c["SkyAtmosphere"]["MultiScatteringFactor"] = p.get("SkyMultiScatter", DEF["SkyMultiScatter"])
    # 白天（元件值是照日落寫的）：空氣遠近跟太陽高度 RealAerialK、地平線淡藍 SkyHorizonK，和導演程式相同；太陽 4° 以下沒有差別
    a_ = c["SkyAtmosphere"]; t = np.clip((sel - 4) / 31, 0, 1); a_["AerialPespectiveViewDistanceScale"] = A["SkyRealAerial"] * (.15 + .85 * t * t * (3 - 2 * t))
    t = np.clip((sel - 15) / 17, 0, 1); hk_ = np.array([1.36, 1.08, .90]) ** (p.get("SkyRealHorizon", DEF["SkyRealHorizon"]) * t * t * (3 - 2 * t))
    a_["RayleighScattering"] = (np.array(a_["RayleighScattering"]) * hk_).tolist(); a_["SkyAndAerialPerspectiveLuminanceFactor"] = (np.array(a_["SkyAndAerialPerspectiveLuminanceFactor"]) / hk_).tolist()
    g = p.get("SkyDuskGlow", 0) * (1 - np.interp(sel, [2, 6], [0, 1]))      # 導演程式 SkyDuskGlow 那段
    if g > 0:
        a_ = c["SkyAtmosphere"]; mix = lambda x, y: (np.asarray(x, float) + (np.asarray(y, float) - x) * g).tolist(); M = A["SkyRealMie"] / 9
        a_.update(RayleighScatteringScale=mix(a_["RayleighScatteringScale"], .0408), MieScatteringScale=mix(a_["MieScatteringScale"], .0515), MieScattering=mix([1., 1., 1.], [1, 1.753, 3.037]), MieAbsorptionScale=1., MieAbsorption=mix([M] * 3, [.00023, .0008, .1145]),
                  MieAnisotropy=mix(a_["MieAnisotropy"], .758), MieExponentialDistribution=mix(a_["MieExponentialDistribution"], .97), OtherAbsorptionScale=mix(a_["OtherAbsorptionScale"], .00294), OtherAbsorption=mix([.345561, 1, .045189], [.087, 1, .073]),
                  MultiScatteringFactor=mix(a_["MultiScatteringFactor"], 2.), OtherTentTipAltitude=mix(25., 2.), OtherTentWidth=mix(15., 17.7))
    for k, v in (sky or {}).items(): c[k].update(v)
    if p.get("SkyRealAerialHigh", 0) > 0:      # 導演程式 AerialHighK：高空的空氣遠近
        t = np.clip((shot["pos_ft"][2] * .3048 - 2500) / 4500, 0, 1); a_ = c["SkyAtmosphere"]; a_["AerialPespectiveViewDistanceScale"] += (p["SkyRealAerialHigh"] - a_["AerialPespectiveViewDistanceScale"]) * t * t * (3 - 2 * t)
    g0, g1 = [np.array(g) * 2. ** (c["PostProcess"]["FixedEV100"] - A["PostManualEV"]) for g in GAIN]      # 倍率是在引擎的曝光下對的；日落的天空另外用 14.5 級，雲要一起換
    ue = bool(shot.get("ue_air")) and p.get("SkyNightLate", 0) > .5 and sel < 6      # 日落的空氣照引擎算（粗的多重散射表＋泛光），見 README「貼海那一條」
    s = Sky(c, fast=True, ue=ue); h = shot.get("h") or w * 9 // 16; cam = [shot["pos_ft"][0] * .3048, shot["pos_ft"][1] * .3048, shot["pos_ft"][2] * .3048]; hk = cam[2] / 1000
    f = h / 2 / np.tan(np.radians(shot["vfov"] / 2)); y, x = np.mgrid[0:h, 0:w] + .5; P = np.radians(shot["pitch"]); cx, cy = (x - w / 2) / f, (h / 2 - y) / f
    fw, up = np.cos(P) - cy * np.sin(P), np.sin(P) + cy * np.cos(P); az = shot["yaw"] + np.degrees(np.arctan2(cx, fw)); el = np.degrees(np.arctan2(up, np.hypot(cx, fw)))
    if shot.get("ring"): az, el = shot["yaw"] + (x / w - .5) * 360, shot["ring"][1] + (shot["ring"][0] - shot["ring"][1]) * y / h      # ring＝[最低, 最高仰角]：轉一圈的長條圖，左右 360 度
    irr = np.array(subprocess.check_output([_tool(), "irr", "120000", str(sel)], text=True).split(), "f4"); d, names = _shader(); K = {n: p.get("CloudRealKit" + n, KIT.get(n, 0.)) for n in names}
    # 高空薄雲畫在天空球上（CloudRealKitCSheet，預設 1，AzrThin.ush）：照導演程式 KitSheetAll，離兩層都夠遠時體積雲的薄雲量給 0
    sheet = K["CAmt"] if p.get("CloudRealKitCSheet", 1) > .5 and p.get("CloudRealKit", 1) > .5 else 0.; K["CSheet"] = sheet
    if sheet > 0 and cam[2] <= sheet_top(K): K["CAmt"] = 0.
    a, e = np.radians(saz), np.radians(sel); E = np.zeros(260, "f4"); E[121:128] = shot.get("ue_march", [0] * 7); E[120] = p.get("CloudRealMsOcclusion", CLEAR["CloudRealMsOcclusion"]); E[:3] = [cam[1], cam[0], cam[2]]; E[3:6] = [np.cos(e) * np.cos(a), np.cos(e) * np.sin(a), np.sin(e)]; E[6] = p.get("CloudTracingMaxKm", 100 if cam[2] < 3000 else 300); E[7] = q; E[8:32] = irr; E[140:140 + len(names)] = [K[n] for n in names]
    if shot.get("ue_shadow"): E[110:112] = shot["ue_shadow"]      # （公里、取樣數）＝CloudShadowTracingKm、實際取樣數，Unreal 是 CloudShadowSamples×10，白天通常 [3, 20]
    # ue_march＝[步數, 滿步數距離 km, 空白處一次跳幾步, 雲層下界 m, 上界 m, 第幾格, 畫面寬]：照 Unreal 平分步長走，看顆粒和閃動用；不給就用細步
    # 有高空雲的畫面，空白處只能跳 1～2 步：跳 4（一次 250～330 m）會跨過薄雲層，出現一圈圈同心紋，8 格平均也去不掉。同機位實拍（r43 n3_14k）沒有這種紋，不是貼圖的問題
    if shot.get("wind_m"): E[117:119] = shot["wind_m"]      # 風把雲吹走的累積距離（東、北，m）
    E[119] = shot.get("evo_m", 0)      # 雲形演變的位移（m），Unreal 是時間×0.4
    night = shot.get("night")      # 夜裡：dict(amb=環境光, moon=月光, dir=指向月亮（東、北、上）)
    if night is None and sel < (-11 if p.get("SkyNightLate", 0) > .5 else -8): night = _night_inputs(sel, maz, mel, p); E[109] = 1 / 45000      # NightHazeK
    if night: E[100:103] = night["amb"]; E[103:106] = night["moon"]; E[106:109] = night["dir"]
    sun = np.concatenate([s.sun_trans(z) * s.E * np.array(c["DirectionalLight"]["CloudScatteredLuminanceScale"]) for z in range(16)]).astype("f4")
    px = np.stack([np.radians(az), np.radians(el)], -1).reshape(-1, 2).astype("f4"); n = 4; order = np.arange(len(px)); far = np.full(len(px), 1e9, "f4") if shot.get("far_m") is None else np.asarray(shot["far_m"], "f4").ravel()      # far_m：地形擋住的距離（m），一個像素一個
    def march(E, px, far, side=0, fr=(0, 0)):
        o_ = np.arange(len(px)); R = _pool().map(_work, [(d, np.r_[E[:128], np.float32([i, shot.get("stop_t", .0002 if p.get("CloudRealKitThin", 0) > 0 else .005), *(fr if side < 3 else (0, 0)), side, *(fr if side == 3 else (0, 0))]), E[135:]].astype("f4"), sun, px[o_ % n == i], far[o_ % n == i]) for i in range(n)], chunksize=1); O = np.zeros((len(px), 2, 4), "f4")
        for i in range(n): O[o_ % n == i] = R[i]
        return O
    pn = shot.get("pano")      # 遠景圖小樣：見 _pano，{} 就是預設）
    O = march(E, px, far) if pn is None else _pano(march, E, px, far, pn, shot["yaw"])
    TH = march(E, px, far, 4).reshape(h, w, 2, 4) if sheet > 0 else None
    O = O.reshape(h, w, 2, 4); L, T, dist = O[..., 0, :3] * g0 + O[..., 1, :3] * g1, O[..., 0, 3:], O[..., 1, 3]; ra = (az - saz + 180) % 360 - 180; dip = np.degrees(np.sqrt(2 * hk / 6360)); sky_ = el > -dip      # 海照地球彎（和 AzrOceanV2_WPO 同一個半徑），海平線在水平線下面
    k = 4; se = np.where(sky_, el, .05); lo = s.sky(ra[::k, ::k], np.maximum(se[::k, ::k], .05), hk, 40); B = np.stack([nd.map_coordinates(lo[..., j], np.mgrid[0:h, 0:w] / k, order=1, mode="nearest") for j in range(3)], -1)
    late = p.get("SkyNightLate", 0); N = _night_amount(sel, late) if p.get("SkyNightDome", 1) > .5 else 0.
    if _night_amount(sel) > 1e-4 and not (night and "n" in night):      # 引擎的夜空球：太陽低於約 20 度就開始蓋，天空＝混合(物理天空, 夜空, N)，再加餘暉（AzrNight.ush）。之前沒算這層，用曝光 14.5 和 FIX 補（2026-12-25 查出）。物理天空的三色倍率是對四張實拍（08、09、清澈日落、清晨粉彩）取的平均
        pp = s.p["PostProcess"]; expo = 2. ** (pp["AutoExposureBias"] - pp["FixedEV100"]); nv = night_sky(az, np.where(sky_, el, .05), maz, mel, sel, shot["time"], np.radians(shot["vfov"] / h), p.get("SkyNightStars", 1), p.get("SkyNightFine", 0)); ag = _afterglow(ra, el, sel) * (1 - late)
        ag_ = AIR_GAIN * 2. ** (14.5 - pp["FixedEV100"]) if ue else np.array([.86, .73, .60]) * 2. ** (pp["FixedEV100"] - A["PostManualEV"])
        B = (B * ag_ * (1 - N) + nv * (N / expo)) * (1 - ag[..., 3:]) + ag[..., :3] / expo
        L = L + np.array([.012, .021, .034]) * ((1 + (NIGHT_GAIN - 1) * _ss(-3, -8, sel)) * N / expo) * (1 - T)      # CloudNightAmbient；太陽 -3～-8 度慢慢換成夜裡那一段的倍率，-8 度前後才接得起來
    ang = np.hypot(ra * np.cos(np.radians(sel)), el - sel); B = B + (s.sun_trans(hk) * s.E)[None] * .35 / (1 + (ang / .5) ** 2)[..., None] ** 1.5      # 太陽旁的泛光（粗估）
    R_ = p.get("SunDiskAngle", 1.6071) / 2; edge = np.clip(2 * (1 - (ang / R_) ** 2), 0, 1)      # 太陽盤：亮度＝照度 ÷ 圓盤的立體角（和引擎相同），所以雲要透不到千分之一才蓋得住；邊緣往外收
    B = B + (s.sun_trans(hk) * s.E)[None] * (p.get("SunDiskBrightness", 1.) * edge * (T[..., 0] >= shot.get("stop_t", .0002 if p.get("CloudRealKitThin", 0) > 0 else .005)) / (np.pi * np.radians(R_) ** 2))[..., None]      # 透光低於千分之五（KitThin 開著時萬分之二，導演程式 kThinStopT）當成全擋：r32 逆光實拍，厚雲後面看不到圓盤
    near_d = dist if (dist > 1).all() or not (dist > 1).any() else dist[tuple(nd.distance_transform_edt(dist <= 1, return_distances=False, return_indices=True))]      # 沒有雲的點借最近的雲的距離，不然縮放時雲邊會少算空氣、冒出藍邊
    al, at = s.aerial(ra[::k, ::k], el[::k, ::k], np.maximum(near_d[::k, ::k] / 1000, .05), hk, 12); up4 = lambda v: np.stack([nd.zoom(v[..., j], k, order=1)[:h, :w] for j in range(3)], -1); al, at = up4(al), up4(at)
    if ue: al = al * AIR_GAIN
    if night and "n" in night:      # 夜空蓋掉物理天空；雲只有自己的光（NightAmb、月光、城市），不乘白天對出來的倍率
        B = night_sky(az, np.where(sky_, el, .05), maz, mel, sel, shot["time"], np.radians(shot["vfov"] / h), p.get("SkyNightStars", 1), p.get("SkyNightFine", 0)) * NIGHT_LUM; L = O[..., 0, :3] * NIGHT_GAIN; al = 0. * al; at = 0. * at + 1
    if TH is not None:      # AzrThin_Over：在低雲後面、日盤前面，自己的距離算自己的空氣
        T2 = TH[..., 0, 3:]; L2 = TH[..., 0, :3] * (NIGHT_GAIN if night and "n" in night else g0) + TH[..., 1, :3] * g1; hl, ht = [up4(v) for v in s.aerial(ra[::k, ::k], el[::k, ::k], np.maximum(TH[::k, ::k, 1, 3] / 1000, .05), hk, 12)]
        if night and "n" in night: L2 = TH[..., 0, :3] * NIGHT_GAIN; hl = 0. * hl; ht = 0. * ht + 1
        B = B * T2 + L2 * ht + hl * (1 - T2)
    F = np.where(sky_[..., None], B * T + L * at + al * (1 - T), 0.)
    if cam[2] < 3000 or (~sky_).any():      # 海：把天空倒過來、加糊、乘反射率（粗估，只用來看整體顏色）
        dep = np.maximum(-el - dip, .05); yy = np.interp(np.clip(dep * 1.6 + .6, 0, el.max()).ravel(), el[::-1, w // 2], np.arange(h)[::-1]).reshape(h, w); G = np.stack([nd.gaussian_filter(np.where(sky_, F[..., j], F[..., j][sky_].mean()), (h / 40, w / 30)) for j in range(3)], -1)
        fr = (.04 + .75 * np.exp(-dep / 12.))[..., None]; seaL = np.stack([nd.map_coordinates(G[..., j], [yy, x - .5], order=1, mode="nearest") for j in range(3)], -1) * fr * .8 + s.irradiance(hk) * np.array([.004, .012, .02])
        if cam[2] > 3000:      # 從高處看海，中間隔著一整層空氣，會變藍變亮
            sa, st = s.aerial(ra[::k, ::k], el[::k, ::k], np.maximum(cam[2] / np.sin(np.radians(np.maximum(-el[::k, ::k], 2.))) / 1000, .05), hk, 12); seaL = seaL * up4(st) + up4(sa)
        n24 = p.get("OceanSea22Night", 0) * (1 - _ss(-9, -4, sel))
        if n24 > 0 and cam[2] < 3000: seaL = seaL + (_night_sea(F, sky_, el, az, dep, maz, mel, x, h, float(p.get("MoonWebGround", .24) > .05)) - seaL) * n24      # 夜海（AzrOceanV2.ush 的 n24 那一段）
        F = np.where(sky_[..., None], F, seaL * T + L * at + al * (1 - T))
    for r in np.nonzero(np.abs(el[:, w // 2]) < .0)[0]:      # 小樣一列有 0.1 度高，剛好取到海平線本身的那一列蓋不到貼海空氣層，會變成一條假的亮線
        if r > 0: F[r] = F[r - 1]
    if night and "n" in night:
        from ue_sky import post
        im = np.uint8(np.clip(post(np.maximum(F / NIGHT_LUM, 1e-5), s.p["PostProcess"]), 0, 1) * 255 + .5); return (im, dict(F=F, L=L, T=T, s=s, dist=dist, ra=ra, el=el)) if parts else im
    if ue: F = _bloom(F, p.get("PostBloom", 0))
    im = np.uint8(np.clip(s.display(np.maximum(F, 1e-4)), 0, 1) * 255 + .5); return (im, dict(F=F, TH=TH, Le=O[..., 0, :3], Ls=O[..., 1, :3], al=al, at=at, L=L, T=T, B=B, dist=dist, s=s, ra=ra, el=el)) if parts else im


if __name__ == "__main__":
    a = sys.argv[1:]; w = 640
    if "--w" in a: i = a.index("--w"); w = int(a[i + 1]); del a[i:i + 2]
    q = 1.
    if "--q" in a: i = a.index("--q"); q = float(a[i + 1]); del a[i:i + 2]
    os.makedirs(a[1], exist_ok=True)
    for sh in json.load(open(a[0], encoding="utf-8"))["shots"]:
        if len(a) == 2 or sh["name"] in a[2:]: Image.fromarray(render(sh, w, q=q)).save(f"{a[1]}/{sh['name']}.png"); print(sh["name"], sun_of(sh))
