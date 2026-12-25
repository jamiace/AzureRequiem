# -*- coding: utf-8 -*-
"""兩份 AzrSkyKit.ush 的同機位畫面差：雲照 Unreal 的走步方式走（步數、空的地方跳幾步，同 kit_cost.py），光和天空用 kit_render.py 的近似。不是 Unreal 實拍。
用法：python3 kit_diff.py <舊.ush> <新.ush> <輸出資料夾> <shots.json>[:名字+名字] [寬]
印出平均差、最差小塊差（畫面切成 40×22.5 格，每格的平均色差）；圖＝舊｜新｜差×20"""
import os, sys, json, numpy as np
from PIL import Image
import kit_render as R, kit_cost as C


def patch(shot, ush):
    p = shot["params"]; K = {n: p.get("CloudRealKit" + n, v) for n, v in R.KIT.items()}; hi = shot["pos_ft"][2] * .3048 > 3000; sel = shot.get("sun", R.sun_of(shot))[1]; lo, top = C.extent(K, hi); n, dist, skip = C.steps(hi, sel)
    s = open(R.HERE + "/kit_render.slang", encoding="utf-8").read(); a, b = s.index("		float z = cam.z * 0.01 + d.z * t; bool in0"), s.index("		float3 rel = d * ((t + jit * dt)")
    s = s[:a] + "		float z = cam.z * 0.01 + d.z * t, dt = ueDt; bool hiL = z > 10800.0;\n" + s[b:]
    f = "	for (int it = 0; it < 1600 && t < maxM && TT[0] > 0.01; it++)"; assert s.count(f) == 1
    s = s.replace(f, f"""	float z0 = cam.z * 0.01, ta = 0.0, tb = maxM; if (d.z != 0.0) {{ float a = ({lo:.1f} - z0) / d.z, b = ({top:.1f} - z0) / d.z; ta = max(min(a, b), 0.0); tb = min(max(a, b), tb); }} else if (z0 < {lo:.1f} || z0 > {top:.1f}) tb = -1.0;
	if (d.z < 0.0) tb = min(tb, -z0 / d.z); float UL = max(tb - ta, 0.0), ueDt = max(UL / max(floor({n:.1f} * saturate(UL / {dist * 1000:.1f})), 1.0), 0.01); t = ta; maxM = tb;
""" + f.replace("1600", "1100"))
    f = "t += dt * (hiL ? 1.0 : 1.7)"; assert s.count(f) == 1; s = s.replace(f, f"t += dt * {skip:.1f}")
    d, names = C.shader(ush); return d, names, s.replace("//KITSET", "".join(f"K.{m} = E[{140 + i}];" for i, m in enumerate(names)))


def img(shot, ush, w):
    d, names, s = patch(shot, ush); open(d + "/r.slang", "w", encoding="utf-8").write(s); R._shader = lambda: (d, names); return R.render(shot, w)


if __name__ == "__main__":
    a = sys.argv[1:]; f, _, nm = a[3].partition(":"); w = int(a[4]) if len(a) > 4 else 640; os.makedirs(a[2], exist_ok=True)
    for sh in json.load(open(f, encoding="utf-8"))["shots"]:
        if nm and sh["name"] not in nm.split("+"): continue
        o, n = [img(sh, u, w).astype(float) for u in a[:2]]; D = np.abs(o - n); k = w // 40; h = D.shape[0] // k * k; g = lambda x: x[:h, :w // k * k].reshape(h // k, k, w // k, k, 3).mean((1, 3)); B = np.abs(g(o) - g(n)).max(-1); y, x = np.unravel_index(B.argmax(), B.shape)
        print("%s 平均差 %.3f 單點最大 %.0f 最差小塊 %.2f（%d,%d）　（0～255）" % (sh["name"], D.mean(), D.max(), B.max(), x * k, y * k), flush=True)
        Image.fromarray(np.concatenate([o, n, np.clip(D * 20, 0, 255)], 1).astype(np.uint8)).save(f"{a[2]}/{sh['name']}_舊_新_差x20.png")
