#!/usr/bin/env python3
"""46.56：細部區航照（每塊 2,048 遊戲 m 一張 KTX2，Shimen03.ts 依距離逐塊讀）依分區規劃降級：
  基隆：全部 1.1 m 級 → 1024²（遊戲 2 m＝真實 1 m 一像素；原本的 0.5 m 核心塊丟掉 mip 0）
  石門、翡翠：照門檻，但不高於 2.2 m：塊內陸地最細 2.2 m → 512²，其餘 → 256²（4 m）
  新竹：塊內有 0.5 m（清大一帶、新竹基地）→ 2048² 重做：九處以內用 z18（_geo/hsinchu 的拼圖、同一套色彩校正），
        以外換成同一張照片的 1 m 版（縮小再放大），交界往內 40 m 漸變；其餘塊 → 1024²
  降級用 ktx2_strip.cjs（無損，只丟掉較細的 mip）。來源讀 D:/Azure_Requiem/source/assets/terrain/<區>/（不改），寫到本 worktree 的 assets。
用法：ENC=<ktx2-encoder 資料夾> python detail.py <工作資料夾>
輸出：<工作資料夾>/detail_tiles.json（每塊的解析度與 0.5 m 的 100 m 格，給檢查用）"""
import os, sys, json, math, subprocess
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates as mc, distance_transform_edt
import plan
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.normpath(os.path.join(HERE, '..', '..'))
ORIG = 'D:/Azure_Requiem/source/assets/terrain'
sys.path.insert(0, os.path.join(SRC, 'tools', 'd03_hsinchu'))
from ktx_util import width_of  # noqa: E402

def main():
    wk = sys.argv[1]; os.makedirs(os.path.join(wk, 'det'), exist_ok=True)
    g = plan.grid(); L = plan.land()
    strip = []; enc = []; rep = []; regen = []
    for reg, (x0, z0, t, nx, nz) in plan.DETAIL.items():
        for tz in range(nz):
            for tx in range(nx):
                f = f's_{tx:02d}_{tz:02d}.ktx2'; src = os.path.join(ORIG, reg, f); dst = os.path.join(SRC, 'assets/terrain', reg, f)
                if not os.path.exists(src): continue
                bx = [x0 + tx * t, z0 + tz * t, x0 + tx * t + t, z0 + tz * t + t]
                r, c = plan.idx(*bx); codes = g[r, c][L[r, c]]
                w0 = width_of(src)
                if reg == 'keelung': tw = 1024
                elif reg == 'hsinchu': tw = 2048 if (codes == 0).any() else 1024
                else: tw = 512 if (codes == 2).any() or (codes == 1).any() or (codes == 0).any() else 256
                ent = dict(region=reg, file=f, box=bx, w0=w0, w=tw)
                if reg == 'hsinchu' and tw == 2048: regen.append((tx, tz, dst, ent))
                else:
                    n = int(round(math.log2(w0 / tw)))
                    if n < 0: raise SystemExit(f'{reg} {f}: 原檔 {w0} 比目標 {tw} 小')
                    strip.append(f'{n}\t{src}\t{dst}')
                rep.append(ent)
    lf = os.path.join(wk, 'det_strip.txt'); open(lf, 'w', encoding='utf-8').write('\n'.join(strip) + '\n')
    subprocess.run(['node', os.path.join(HERE, 'ktx2_strip.cjs'), '--list', lf], check=True); os.remove(lf)
    print('stripped', len(strip), 'regen', len(regen), flush=True)
    if regen:
        import photo as HP      # tools/d03_hsinchu/photo.py（拼圖、色彩校正）
        CORR = np.load(os.path.join(HP.cfg.GEO, 'photo_corr.npy')); n16 = 16
        def grade(o, gx, gz):
            u = (gx - HP.X0) / n16 - 0.5; v = (gz - HP.Z0) / n16 - 0.5
            cf = np.stack([mc(CORR[..., c], [v, u], order=1, mode='nearest') for c in range(3)], -1)
            return HP.grade0(o) * cf
        for tx, tz, dst, ent in regen:
            x0, z0 = HP.X0 + tx * HP.TILE, HP.Z0 + tz * HP.TILE
            xs = x0 + np.arange(2048) + 0.5; zs = z0 + np.arange(2048) + 0.5; GX, GZ = np.meshgrid(xs, zs)
            o, have = HP.sample(GX, GZ)
            if not have.all():
                _, (iy, ix) = distance_transform_edt(~have, return_indices=True); o = o[iy, ix]
            lin = grade(o, GX, GZ)
            # 1 m 版：2×2 平均再放大
            sm = lin.reshape(1024, 2, 1024, 2, 3).mean((1, 3))
            yy, xx = np.meshgrid((np.arange(2048) + 0.5) / 2 - 0.5, (np.arange(2048) + 0.5) / 2 - 0.5, indexing='ij')
            low = np.stack([mc(sm[..., c], [yy, xx], order=1, mode='nearest') for c in range(3)], -1)
            P = 64; N = plan.N
            ex = x0 - P + np.arange(2048 + 2 * P) + 0.5; ez = z0 - P + np.arange(2048 + 2 * P) + 0.5
            ii = np.clip(((ex - plan.X0) // plan.G).astype(int), 0, N - 1); jj = np.clip(((ez - plan.Z0) // plan.G).astype(int), 0, N - 1)
            mk = g[np.ix_(jj, ii)] == 0
            w = np.clip((distance_transform_edt(mk)[P:-P, P:-P] - 0.5) / 40.0, 0, 1).astype(np.float32)
            out = HP.lin2srgb(lin * w[..., None] + low * (1 - w[..., None]))
            png = os.path.join(wk, 'det', f'hsinchu_{tx:02d}_{tz:02d}.png'); Image.fromarray(out).save(png, compress_level=1)
            enc.append(f'{png}\t{dst}\t180')
            r, c = plan.idx(*ent['box']); cells = []
            for rr in range(r.start, r.stop):
                for cc in range(c.start, c.stop):
                    if g[rr, cc] != 0: continue
                    py_ = int(plan.Z0 + (rr + 0.5) * plan.G - z0); px_ = int(plan.X0 + (cc + 0.5) * plan.G - x0)
                    if 0 <= py_ < 2048 and 0 <= px_ < 2048 and w[py_, px_] > 0.5: cells.append([rr, cc])
            ent['cells05'] = cells; ent['w0'] = ent['w0']
            print('regen', tx, tz, len(cells), flush=True)
        lf = os.path.join(wk, 'det_enc.txt'); open(lf, 'w', encoding='utf-8').write('\n'.join(enc) + '\n')
        subprocess.run(['node', os.path.join(HERE, 'enc.mjs'), lf], check=True, env=dict(os.environ))
    json.dump(rep, open(os.path.join(wk, 'detail_tiles.json'), 'w'), ensure_ascii=False)
    for reg in plan.DETAIL:
        a = [e for e in rep if e['region'] == reg]
        print(reg, {w: sum(1 for e in a if e['w'] == w) for w in (2048, 1024, 512, 256)})
if __name__ == '__main__':
    main()
