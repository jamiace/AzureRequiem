#!/usr/bin/env python3
"""46.74：七條主要道路縱斷面的數據（main_profile.ts 的 JSON）。
每條鏈（一個行車方向）：
  最大坡度（20 m 弦）、坡度超過上限的長度、20 m 內最大坡度變化（相鄰兩個 20 m 弦坡度差）、
  台階（相鄰 4 m 兩點高差 > 1 m）、重疊（同一點另一段同方向路面高差 0.3～8 m，連續的算一處）、
  路面寬內畫出來的地形最高點與路面的最小間距（隧道、引道、洞口 40 m 內不量）、地形冒出路面（> 0.1 m）的點數、
  隧道洞口高差（隧道／引道 ↔ 其他路面交界兩點的高差）。
用法：python -I main_profile_stats.py PROFILE_JSON OUT_JSON [CAPS_JSON]
"""
import sys, json, math
import numpy as np

KIND = ['S', 'G', 'T', 'A', 'P', 'none']


def runs(S):
    """連續（每 4 m 一點、沒有缺點）的段落"""
    out, cur = [], []
    for p in S:
        if cur and (p[0] - cur[-1][0] > 4.5 or math.isnan(p[3]) or math.isnan(cur[-1][3])):
            out.append(cur); cur = []
        cur.append(p)
    if cur: out.append(cur)
    return [r for r in out if len(r) > 1 and not math.isnan(r[0][3])]


def chain_stats(C, cap):
    S = C['S']
    R = runs(S)
    g20max = 0.0; g20at = None; over = 0.0; dgmax = 0.0; dgat = None; steps = []; port = []
    for r in R:
        s = np.array([p[0] for p in r]); y = np.array([p[3] for p in r]); k = np.array([p[4] for p in r])
        if len(r) > 5:
            g = (y[5:] - y[:-5]) / (s[5:] - s[:-5])
            i = int(np.abs(g).argmax())
            if abs(g[i]) > g20max: g20max = float(abs(g[i])); g20at = [r[i][1], r[i][2], r[i][0]]
            over += float((np.abs(g) > cap + 1e-4).sum()) * 4
            if len(g) > 5:
                dg = np.abs(g[5:] - g[:-5]); j = int(dg.argmax())
                if dg[j] > dgmax: dgmax = float(dg[j]); dgat = [r[j][1], r[j][2], r[j][0]]
        d = np.abs(np.diff(y))
        for i in np.nonzero(d > 1.0)[0]: steps.append([r[i][1], r[i][2], round(float(d[i]), 2), KIND[r[i][4]] + '→' + KIND[r[i + 1][4]]])
        for i in range(len(r) - 1):
            a, b = r[i][4], r[i + 1][4]
            if (a in (2, 3)) != (b in (2, 3)): port.append([r[i][1], r[i][2], round(abs(r[i + 1][3] - r[i][3]), 3)])
    # 重疊
    dbl = 0; prev = False
    for p in S:
        on = p[10] > 0
        if on and not prev: dbl += 1
        prev = on
    cl = [(p[3] - p[7], p) for p in S if not math.isnan(p[7]) and not math.isnan(p[3]) and p[4] in (0, 1)]
    mc = min(cl, key=lambda q: q[0]) if cl else None
    poke = sum(1 for c, p in cl if c < -0.1)
    kinds = {}
    for p in S: kinds[KIND[p[4]]] = kinds.get(KIND[p[4]], 0) + 4
    return {'lenKm': round(len(S) * 4 / 1000, 2), 'maxGrade': round(g20max, 4), 'maxGradeAt': g20at, 'overCapM': over, 'maxGradeChange20': round(dgmax, 4), 'maxGradeChangeAt': dgat,
            'steps': len(steps), 'stepList': steps[:20], 'overlaps': dbl, 'minClear': round(mc[0], 3) if mc else None, 'minClearAt': [mc[1][1], mc[1][2]] if mc else None,
            'pokeSamples': poke, 'portals': port, 'portalMaxDy': max((q[2] for q in port), default=None), 'kindsM': kinds}


def main():
    D = json.load(open(sys.argv[1], encoding='utf8'))
    caps = json.load(open(sys.argv[3], encoding='utf8')) if len(sys.argv) > 3 else {}
    out = {}
    for CH in D['roads'].values():
        for C in CH:
            for p in C['S']:
                for i in (3, 6, 7):
                    if p[i] is None: p[i] = float('nan')
    for name, CH in D['roads'].items():
        cap = caps.get(name, 0.06)
        out[name] = []
        for ci, C in enumerate(CH):
            st = chain_stats(C, cap); st['chain'] = ci; st['start'] = C['start']; st['end'] = C['end']
            out[name].append(st)
            if st['lenKm'] > 1:
                print(f"{name} #{ci} {st['lenKm']}km  坡度 {st['maxGrade']*100:.1f}%（超過 {cap*100:.0f}%：{st['overCapM']/1000:.2f} km）  20m坡度變化 {st['maxGradeChange20']*100:.1f}%  台階 {st['steps']}  重疊 {st['overlaps']}  最小間距 {st['minClear']}  冒出 {st['pokeSamples']}  洞口高差 {st['portalMaxDy']}")
    json.dump(out, open(sys.argv[2], 'w', encoding='utf8'), ensure_ascii=False, indent=0)


if __name__ == '__main__':
    main()
