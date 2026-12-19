# 回歸對照比對（CLAUDE.md 發布流程 3.7，導演 2026-12-18：「我只解決新問題，不想看見舊的東西也冒出問題」）。
# 用法：python -I tools/regress-compare.py <舊版資料夾> <新版資料夾> <輸出資料夾> [--expected <預期變更.json>] [--noise <雜訊基準資料夾A> <雜訊基準資料夾B>]
#   舊版、新版：tools/regress-shoot.mjs 拍出來的資料夾（同一組機位）。
#   輸出：每個機位一張並排圖 <id>_cmp.png（左舊、中新、右差異熱圖），report.md（逐張檢查表）、report.json。
#   預期變更.json：這版刻意改的地方，上線前先寫好：
#     [{"id": "CV_mid_far", "region": "地平線上方 y 380–460", "expect": "空白帶消失，網格接到雲底"}, ...]
#     id 可用 * 結尾比對前綴（例如 "CV_*"）。
# --all：比舊版資料夾裡所有 png（不只 regress-cams.json 的機位）。
# 判定（每張）：
#   - 線：逐列／逐欄平均亮度差突出超過 max(2 級, 雜訊 ×3) 也算有差異（抓接縫、細線）。
#   - 兩邊都有圖、尺寸一樣，否則「不通過（缺圖）」。
#   - 差異：每個像素取 RGB 三色差的最大值；超過 PIX_T 的像素比例 = changed%。
#     沒給 --noise 時門檻 CHG_T = 0.5%；給了同一版拍兩次的兩個資料夾，就用那兩次每張的 changed% ×2 ＋0.2% 當該張門檻（海浪、雲的時間動畫會動）。
#   - 沒超過門檻 → 「通過（無差異）」。
#   - 超過門檻、而且在預期清單 → 「待檢查」：人要看並排圖，改成「通過」或「不通過」並寫說明。
#   - 超過門檻、不在預期清單 → 「不通過（清單外差異）」：先查清楚，不准上線。
# 上線前用 python -I tools/regress-check.py <輸出資料夾> 確認全部「通過」（tools/predeploy-gate.py 會呼叫）。
import json, os, sys, fnmatch, datetime
from PIL import Image, ImageChops, ImageDraw

PIX_T = 24
CHG_T = 0.5

def changed_pct(a, b):
    d = ImageChops.difference(a.convert('RGB'), b.convert('RGB'))
    r, g, bb = d.split()
    m = ImageChops.lighter(ImageChops.lighter(r, g), bb)
    hist = m.histogram()
    tot = sum(hist)
    over = sum(hist[PIX_T + 1:])
    mean = sum(i * c for i, c in enumerate(hist)) / max(1, tot)
    return 100.0 * over / max(1, tot), mean, m

def line_diff(a, b):
    # 逐列、逐欄平均亮度差的最大值（47.20，驗證者要求）：地平線接縫、整條細線只佔 0.1% 像素，changed% 抓不到；一整列平均差幾級就是一條看得見的線
    d = [ImageChops.difference(x.convert('L'), y.convert('L')) for x, y in ((a, b),)][0]
    w, h = d.size
    rows, cols = list(d.resize((1, h), Image.BOX).getdata()), list(d.resize((w, 1), Image.BOX).getdata())
    # 扣掉附近的平均：整片一起變（雲、海在動）不算線，突出的單列才算
    def peak(v):
        o = 0
        for i in range(len(v)):
            q = v[max(0, i - 12):max(0, i - 2)] + v[i + 3:i + 13]
            o = max(o, v[i] - sum(q) / max(1, len(q)))
        return o
    return round(max(peak(rows), peak(cols)), 2)

def heat(m):
    # 差異熱圖：0 黑 → 藍 → 黃 → 白，放大 4 倍
    lut_r = [min(255, max(0, (i * 4 - 128) * 2)) for i in range(256)]
    lut_g = [min(255, max(0, (i * 4 - 64) * 2)) for i in range(256)]
    lut_b = [min(255, i * 8) if i * 4 < 128 else max(0, 255 - (i * 4 - 128) * 2) for i in range(256)]
    return Image.merge('RGB', (m.point(lut_r), m.point(lut_g), m.point(lut_b)))

def main():
    args = sys.argv[1:]
    exp_path, noise = None, None
    args = [a for a in args if a != '--all']
    if '--expected' in args:
        i = args.index('--expected'); exp_path = args[i + 1]; del args[i:i + 2]
    if '--noise' in args:
        i = args.index('--noise'); noise = (args[i + 1], args[i + 2]); del args[i:i + 3]
    if len(args) != 3:
        print('用法：python -I tools/regress-compare.py <舊版> <新版> <輸出> [--expected 檔] [--noise A B]'); sys.exit(2)
    old, new, out = args
    os.makedirs(out, exist_ok=True)
    expected = json.load(open(exp_path, encoding='utf-8')) if exp_path else []
    cams = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'regress-cams.json'), encoding='utf-8'))
    ids = [s['id'] for g in cams['groups'] for s in g['shots']]
    if '--all' in sys.argv: ids = sorted(f[:-4] for f in os.listdir(old) if f.endswith('.png'))      # 資料夾裡有的全部比（固定機位工具另外加的機位）
    thr, lthr = {}, {}
    if noise:
        for k in ids:
            a, b = os.path.join(noise[0], k + '.png'), os.path.join(noise[1], k + '.png')
            if os.path.isfile(a) and os.path.isfile(b):
                ia, ib = Image.open(a), Image.open(b)
                if ia.size == ib.size: thr[k] = changed_pct(ia, ib)[0] * 2 + 0.2; lthr[k] = max(2.0, 3 * line_diff(ia, ib))
    rows, res = [], []
    for k in ids:
        exp = next((e for e in expected if fnmatch.fnmatch(k, e['id'])), None)
        a, b = os.path.join(old, k + '.png'), os.path.join(new, k + '.png')
        r = {'id': k, 'expected': exp}
        if not (os.path.isfile(a) and os.path.isfile(b)):
            r['result'] = '不通過（缺圖：' + ('舊' if not os.path.isfile(a) else '') + ('新' if not os.path.isfile(b) else '') + '）'
        else:
            ia, ib = Image.open(a).convert('RGB'), Image.open(b).convert('RGB')
            if ia.size != ib.size:
                r['result'] = f'不通過（尺寸不同 {ia.size} vs {ib.size}）'
            else:
                pct, mean, m = changed_pct(ia, ib)
                t = thr.get(k, CHG_T); ld, lt = line_diff(ia, ib), lthr.get(k, 2.0)
                r.update(changed=round(pct, 3), mean=round(mean, 2), thresh=round(t, 3), line=ld, line_thresh=round(lt, 2))
                w, h = ia.size
                cmp = Image.new('RGB', (w * 3, h + 28), (20, 20, 20))
                cmp.paste(ia, (0, 28)); cmp.paste(ib, (w, 28)); cmp.paste(heat(m), (w * 2, 28))
                ImageDraw.Draw(cmp).text((8, 6), f'{k}   old | new | diff x4   changed {pct:.2f}% (thresh {t:.2f}%)  mean {mean:.1f}', fill=(255, 255, 255))
                cmp.save(os.path.join(out, k + '_cmp.png'))
                r['cmp'] = k + '_cmp.png'
                if pct <= t and ld <= lt: r['result'] = '通過（無差異）'
                elif exp: r['result'] = '待檢查'
                else: r['result'] = '不通過（清單外差異）'
        res.append(r)
        e = r['expected']
        rows.append(f"| {k} | {r.get('changed', '-')}% | {r.get('thresh', '-')}%（線 {r.get('line', '-')}／{r.get('line_thresh', '-')}） | {(e['region'] + '：' + e['expect']) if e else '（不在清單）'} | {r['result']} |  |")
    unused = [e['id'] for e in expected if not any(fnmatch.fnmatch(k, e['id']) for k in ids)]
    md = f"""# 回歸對照 {os.path.basename(os.path.normpath(out))}（{datetime.datetime.now().isoformat(timespec='seconds')}）

舊版：{old}
新版：{new}
預期變更清單：{exp_path or '（沒有）'}{'　清單裡沒對到機位：' + ', '.join(unused) if unused else ''}
門檻：像素差 > {PIX_T} 的比例超過門檻＝有差異（{'用雜訊基準 ' + noise[0] + ' / ' + noise[1] if noise else f'固定 {CHG_T}%'}）。

「待檢查」的列：看 <id>_cmp.png，把結果改成 **通過** 或 **不通過**，說明欄寫看到什麼（不能空）。
「不通過（清單外差異）」：先查清楚，不准上線。全部「通過」才放行：`python -I tools/regress-check.py {out}`

| 機位 | 差異 | 門檻 | 預期變更 | 結果 | 說明 |
|---|---|---|---|---|---|
""" + '\n'.join(rows) + '\n'
    rp = os.path.join(out, 'report.md')
    if os.path.isfile(rp): os.replace(rp, os.path.join(out, f'report_old_{datetime.datetime.now():%Y%m%d_%H%M%S}.md'))
    open(rp, 'w', encoding='utf-8').write(md)
    json.dump(res, open(os.path.join(out, 'report.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    n = {}
    for r in res: n[r['result'].split('（')[0]] = n.get(r['result'].split('（')[0], 0) + 1
    print('共', len(res), '張：', '、'.join(f'{k} {v}' for k, v in n.items()))
    print('報告：', rp)

if __name__ == '__main__':
    main()
