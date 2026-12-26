# -*- coding: utf-8 -*-
"""手機天空的預覽：在 CPU 上直接跑 ue/Shaders/AzrMobile.ush，參數由手機程式同一份 C++ 算。素材資料夾裡有 islands-*.bin 就連島一起畫（網格和遊戲同一份 C++）。看不到手機硬體的誤差。
用法：python preview.py <素材資料夾> <輸出.jpg> '<JSON：[{"w":"day","t":16.2,"pos_ft":[北,東,高],"yaw":335,"pitch":17,"vfov":50,"ref":"並排的圖"}]>' [寬]"""
import glob, json, os, shutil, subprocess, sys, tempfile
from multiprocessing import get_context
import numpy as np
from PIL import Image, ImageDraw, ImageFont
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.abspath(HERE + "/../../..")

def tool():
    o = tempfile.gettempdir() + "/azrm_tool"; W = ROOT + "/ue/Source/AzrWeather"
    subprocess.check_call(["g++", "-std=c++20", "-O1", "-I" + W, "-I" + W + "/Public", HERE + "/mobile_sky_tool.cpp", W + "/Mobile/AzrMobileCore.cpp", W + "/Private/Core/AzrJsonLite.cpp", W + "/Private/Core/AzrSunMoon.cpp", "-o", o]); return o

def island(assets):
    """島的高度、法線、頂點色和岸邊距離場（AzrGroundCore，和 AAzrIslandActor 同一份）"""
    b = glob.glob(assets + "/islands-*.bin")
    if not b: return np.zeros(8, "f4"), np.zeros(4, "f4"), [0, 0, 0, 0, 0, 0, 0]
    o = tempfile.gettempdir() + "/azrm_island"; W = ROOT + "/ue/Source/AzrWeather"; subprocess.check_call(["g++", "-std=c++20", "-O2", "-I" + W, HERE + "/island_dump.cpp", W + "/Ground/AzrGroundCore.cpp", "-o", o])
    v = np.frombuffer(subprocess.check_output([o, b[0]]), "f4"); n, m = int(v[3]), int(v[4]); I = v[8:8 + n * n * 7]; return I, v[8 + n * n * 7:], v[:8]

def work(a):
    d, assets, E, px, I, Sf = a; import slangpy as sp
    dev = sp.create_device(type=sp.DeviceType.cpu); s = dev.create_slang_session(sp.SlangCompilerOptions({"include_paths": [d]})); m = s.load_module(d + "/r.slang")
    k = dev.create_compute_kernel(s.link_program([m], [m.entry_point("render")])); U = sp.BufferUsage
    b = lambda v, n, z: dev.create_buffer(element_count=n, struct_size=z, usage=U.shader_resource, data=np.ascontiguousarray(v))
    f = lambda x: np.fromfile(glob.glob(f"{assets}/{x}-*.raw")[0], "u4"); M, N = f("azrm_map"), f("azrm_noise"); o = dev.create_buffer(element_count=len(px), struct_size=16, usage=U.unordered_access | U.copy_source)
    M, N, px, I, Sf = b(M, M.size, 4), b(N, N.size, 4), b(px, len(px), 8), b(I, I.size, 4), b(Sf, Sf.size, 4); R = 0.
    for j in range(4):      # 四格不同的抖動平均起來，當作手機上的時間抗鋸齒
        E[44] = j; k.dispatch([o.size // 16, 1, 1], vars=dict(TexMap=M, TexNoise=N, E=b(E, E.size, 4), Px=px, Out=o, Isl=I, ShoreTx=Sf)); R = R + np.nan_to_num(o.to_numpy().view("f4").reshape(-1, 4)[:, :3], nan=9.) / 4
    return R

def render(assets, shots, w=480):
    T = tool(); I, Sf, H = island(assets); d = tempfile.mkdtemp(); s = open(ROOT + "/ue/Shaders/AzrMobile.ush", encoding="utf-8").read()
    for a, b in (("Texture2D ", "FT2 "), ("Texture3D ", "FT3 "), ("SamplerState ", "int ")): s = s.replace(a, b)
    open(d + "/AzrMobile.ush", "w", encoding="utf-8").write(s.replace("/Project/AzrWeather/", "")); shutil.copy(ROOT + "/ue/Shaders/AzrFlatSky.ush", d); open(d + "/r.slang", "w", encoding="utf-8").write(open(HERE + "/preview.slang", encoding="utf-8").read()); jobs = []; h = w * 9 // 16
    y, x = np.mgrid[0:h, 0:w] + .5; px = np.stack([x, y], -1).reshape(-1, 2).astype("f4")
    for q in shots:
        P = np.array(subprocess.check_output([T, q["w"], str(q["t"]), str(q["pos_ft"][2] * .3048), *map(str, q.get("wind", [0, 0])), str(q.get("steps", 22)), *map(str, H[5:8] if H[3] else [])], text=True).split(), "f4")
        Y, p = np.radians(q["yaw"]), np.radians(q["pitch"]); fw = [np.cos(p) * np.cos(Y), np.cos(p) * np.sin(Y), np.sin(p)]; r = [-np.sin(Y), np.cos(Y), 0]; u = np.cross(fw, r); k = np.tan(np.radians(q.get("vfov", 50) / 2)) / (h / 2)
        P[46] = k; jobs.append((d, assets, np.concatenate([P, np.array(q["pos_ft"]) * .3048, [k], fw, [0], r, [w / 2], u, [h / 2], H[:5]]).astype("f4"), px, I, Sf))
    with get_context("spawn").Pool(min(4, os.cpu_count())) as po: R = po.map(work, jobs, chunksize=1)
    srgb = lambda c: np.where(c <= .0031308, c * 12.92, 1.055 * np.maximum(c, 1e-8) ** (1 / 2.4) - .055); return [np.uint8(np.clip(srgb(np.nan_to_num(c, nan=1.)), 0, 1) * 255 + .5).reshape(h, w, 3) for c in R]

if __name__ == "__main__":
    A, out, js = sys.argv[1:4]; w = int(sys.argv[4]) if len(sys.argv) > 4 else 480; S = json.loads(open(js).read() if os.path.exists(js) else js); ims = []
    for q, im in zip(S, render(A, S, w)):
        im = Image.fromarray(im); ImageDraw.Draw(im).text((6, 4), f'{q["w"]} {q["t"]} {q["pos_ft"][2]:.0f}ft', fill=(255, 255, 0)); ims.append(im)
        if q.get("ref"): ims.append(Image.open(q["ref"]).convert("RGB").resize(im.size))
    n = min(3, len(ims)) if not any(q.get("ref") for q in S) else 2; h = w * 9 // 16; g = Image.new("RGB", (w * n, h * -(-len(ims) // n)))
    for i, im in enumerate(ims): g.paste(im, (i % n * w, i // n * h))
    g.save(out, quality=90)
