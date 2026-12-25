# -*- coding: utf-8 -*-
"""飛行路線：產生 -AzrFly=@檔案 讀的 csv（秒、北 m、東 m、高 m、方位、俯仰、傾斜、時刻），每秒 60 列。
飛機照機頭方向走，轉彎會壓坡度；look 段鏡頭改成一直看著世界上某一點（看同一朵雲用）。

  python3 flight_path.py <路線名> <輸出.csv>      路線名見 ROUTES
  python3 flight_path.py --list
"""
import sys
import numpy as np

FT, HZ = 0.3048, 60
# 每段：秒、俯仰（度）、轉彎速率（度/秒）、[選填] "look"＝這段鏡頭看著路線的 look 點（北 m, 東 m, 高 m）、"orbit"＝整條盤旋看圓心。start＝(北 ft, 東 ft, 高 ft, 方位)；ms＝速度；hour＝[(秒, 時刻), …]
ROUTES = {
    # 第一個要過的：海面爬到約 29,000 ft，途中穿過一朵雲，鏡頭一路看著同一群雲（飛高雲會不會換掉）；最高點看雲海，再從雲縫俯衝回海面。照第十三份雲（5bb390a）挑的
    "climb": dict(start=(-98425, 32808, 400, 392), ms=290, hour=[(0, 16.2)], look=(-30932, 19542, 1500),
                  legs=[(6, 3, 0, "look"), (16.9, 22.4, 1.9, "look"), (60.8, 22.4, 1.7, "look"), (9, 0, 1.7, "look"), (8.9, 0, 1.7), (24, -36.2, 0.4), (20, -36.2, 1.8), (8, -12, 1.8), (12, -9, 1.8), (10.3, 2, 1.8)]),
    # 繞著同一塊雲盤旋爬升，鏡頭一直看著它
    "watch": dict(start=(-98425, 32808, 400, 335), ms=230, hour=[(0, 16.2)],
                  legs=[(90, 8.2, 3.0, "orbit")]),
    # 自在飛行（照雲塔群第十五份的 S.u8 排的，已算進雲每秒被風往東吹 7.2 m；雲換位置或風改了就要重排）：海面起飛、貼著雲塔飛、俯衝到雲底下、穿雲衝上來、掠過雲頂、最後看著大雲塔拉高。bank＝傾斜打折，最多約 20 度
    "free": dict(start=(60090, -55445, 400, 303.4), ms=230, hour=[(0, 16.2)], look=(30418, -43735, 1100), bank=.27,
                 legs=[(10, 5.7, 0), (24, 13.1, 1.0), (5, 1.1, 4.7), (11, -4.0, -4.3), (15, -10.2, -0.4), (8, -1.6, 3.8), (11, -1.4, 1.0), (10, 11.7, 1.4), (7, 19.6, -5.7),
                       (11, -4.5, -8.0), (10, 2.4, -0.8), (10, -2.9, 2.3), (7, -0.2, 0.5), (7, -2.7, 5.6), (28, 14.0, -0.4, "look"), (28, -0.8, 8.0, "look")]),
    # 時刻從下午走到入夜：從大雲塔旁邊擦過、貼著雲頂穿梭，日落前後朝西看雲的亮邊。照第十三份雲（5bb390a）挑的，雲或風大改要重挑
    "dusk": dict(start=(-98425, 32808, 5200, 335), ms=150, hour=[(0, 16.2), (20, 16.7), (110, 18.6), (150, 19.6)],
                 legs=[(15, 2, -3), (10, 2, 0), (10, -2, 1.5), (5, -2, -1.5), (5, -2, 1.5), (5, -2, 0), (5, 0, 3), (5, 2, 3), (5, 2, 0), (10, 2, -1.5), (10, 2, -3), (5, 2, 0), (5, -2, 0), (20, 0, 0), (10, 2, 0), (15, 2, -1.5), (10, -2, 0)]),
    # 日落前金光：海面朝西看太陽倒影，拉起貼著雲塔側面轉、鑽過塔間，從雲底下穿出再回雲頂，朝西停在日落。照第十三份雲（5bb390a）挑的
    "gold": dict(start=(-119541, -95009, 450, 268), ms=200, hour=[(0, 17.333), (120, 18.1)],
                 legs=[(10, 0, 0), (5, 8, -2), (10, 14, -2), (10, 14, -4), (5, 14, 0), (5, 4, 0), (5, -4, 2), (10, 8, 2), (5, -4, 2), (5, -8, 2), (10, -14, 4), (5, -14, 2), (5, -4, 2), (5, 8, -2), (5, 8, -4), (5, 20, -2), (5, 8, 2), (5, 8, 0), (5, 4, 0)]),
    # 正午：從雲頂上方往下降，貼著雲頂飛進雲塔之間；曬得到太陽的雲頂要是白的。同樣照第十三份雲挑的
    "noon": dict(start=(-98425, 32808, 9500, 335), ms=200, hour=[(0, 12.0)],
                 legs=[(5, -3, 0), (10, -10, 3), (10, -10, 6), (5, -6, 3), (5, -6, 6), (10, 0, 6), (5, 0, 3), (5, 3, 3), (5, 3, 0), (10, 3, -3)]),
    # 短的試飛：海面爬到約 11,000 ft，鏡頭看機頭前方
    "climb_only": dict(start=(-98425, 32808, 400, 335), ms=230, hour=[(0, 16.2)], legs=[(6, 3, 0), (52, 15.6, 0), (12, -3, 0)]),
}


def smooth(v, sec):
    """指令變化太硬會像機器：前後各補邊，做兩次移動平均"""
    n = max(int(sec * HZ) | 1, 3); k = np.ones(n) / n
    for _ in range(2): v = np.convolve(np.pad(v, n // 2, mode="edge"), k, "valid")
    return v


def build(r):
    pitch = np.concatenate([np.full(int(l[0] * HZ), float(l[1])) for l in r["legs"]]); rate = np.concatenate([np.full(int(l[0] * HZ), float(l[2])) for l in r["legs"]])
    pitch, rate = smooth(pitch, 3.0), smooth(rate, 2.5); n = len(pitch); t = np.arange(n) / HZ
    n0, e0, z0, y0 = r["start"]; yaw = y0 + np.cumsum(rate) / HZ; p, y = np.radians(pitch), np.radians(yaw); ds = r["ms"] / HZ
    P = np.stack([n0 * FT + np.cumsum(np.cos(p) * np.cos(y)) * ds, e0 * FT + np.cumsum(np.cos(p) * np.sin(y)) * ds, z0 * FT + np.cumsum(np.sin(p)) * ds], 1)
    roll = np.degrees(np.arctan(np.radians(rate) * r["ms"] / 9.81)) * r.get("bank", .55)      # 真機 9 度/秒要壓 75 度；鏡頭只傾一半多，看得舒服【提案】
    if r["legs"][0][3:4] == ("orbit",):      # 盤旋：中心在轉彎半徑的圓心，鏡頭看著雲層中間
        w = np.radians(r["legs"][0][2]); R = r["ms"] * np.cos(p.mean()) / w; c = np.array([P[0, 0] - np.sin(y[0]) * R, P[0, 1] + np.cos(y[0]) * R, 1500.])
        d = c - P; yaw = np.degrees(np.unwrap(np.arctan2(d[:, 1], d[:, 0]))); pitch = np.degrees(np.arctan2(d[:, 2], np.hypot(d[:, 0], d[:, 1]))); roll = roll * 0
    elif "look" in r:      # 有標 look 的段鏡頭看著同一群雲，其他段看機頭前方，中間約 10 秒慢慢轉過去
        w = smooth(np.concatenate([np.full(int(l[0] * HZ), float(l[3:4] == ("look",))) for l in r["legs"]]), 6.0); d = np.array(r["look"], float) - P
        a = np.degrees(np.unwrap(np.arctan2(d[:, 1], d[:, 0]))); a += 360 * np.round((yaw[0] - a[0]) / 360)
        yaw = yaw + (a - yaw) * w; pitch = pitch + (np.degrees(np.arctan2(d[:, 2], np.hypot(d[:, 0], d[:, 1]))) - pitch) * w; roll = roll * (1 - w)
    h = r["hour"]; hour = np.interp(t, [a for a, _ in h], [b for _, b in h])
    if P[:, 2].min() < 60: raise SystemExit("路線低於 200 ft，會撞海：最低 %.0f m" % P[:, 2].min())
    return np.column_stack([t, P, yaw, pitch, roll, hour])


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["--list"] or len(a) != 2:
        for k, r in ROUTES.items(): q = build(r); print("%-12s %4.0f 秒，高度 %5.0f～%5.0f ft，終點 %5.0f ft" % (k, q[-1, 0], q[:, 3].min() / FT, q[:, 3].max() / FT, q[-1, 3] / FT))
        sys.exit(0 if a[:1] == ["--list"] else 2)
    q = build(ROUTES[a[0]]); np.savetxt(a[1], q, "%.5f", ",", header="t,x_m,y_m,z_m,yaw,pitch,roll,hour", comments=""); print(a[1], len(q), "列")
