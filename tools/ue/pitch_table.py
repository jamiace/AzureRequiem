"""俯仰逐段表：網頁版對 Unreal。模式 0＝60 張、1＝20～50 張、2＝10～16 張。數字是拉桿 3 秒（第 1～4 秒）內的。"""
import csv, sys
D = sys.argv[1]
def load(n):
    o = {}
    for r in csv.DictReader(open(f'{D}/{n}.csv')): o.setdefault((r['case'], int(r['kt']), int(r['mode'])), []).append({k: float(v) for k, v in r.items() if k != 'case'})
    return o
W, U = load('pitch_web'), load('pitch_ue')
def m(R):
    a = [r for r in R if 1 < r['t'] <= 4.0001]; sg = 1 if max(abs(r['rate']) for r in a) == max(r['rate'] for r in a) else -1; pk = max(sg * r['rate'] for r in a)
    t90 = next(r['t'] - 1 for r in a if sg * r['rate'] >= .9 * pk); at = lambda s: min(R, key=lambda r: abs(r['t'] - 1 - s))
    return [sg * a[-1]['stick'], pk, t90, at(1)['nose'], at(3)['nose'], max(r['g'] for r in a), max(sg * r['shown'] for r in a), max(sg * r['scr'] for r in a)]
print('操作 節 張數 | 桿量 | 最大俯仰率 度/秒 | 到九成 秒 | 1秒轉 度 | 3秒轉 度 | 最大G | 機身在畫面上抬 度 | 機鼻高過機尾 畫面高% （網頁/Unreal）')
for k in W: print(k[0], k[1], ['60', '20-50', '10-16'][k[2]], '|', ' | '.join(f'{a:.2f}/{b:.2f}' for a, b in zip(m(W[k]), m(U[k]))))
