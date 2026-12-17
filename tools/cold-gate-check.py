# 冷快取首開關卡（CLAUDE.md 發布流程 3.5，導演 2026-12-17，47.11 起每一版）的自動判定：沒通過就擋下上線。
# 用法：python -I tools/cold-gate-check.py <紀錄資料夾> [<紀錄資料夾> ...]
#   每個資料夾是一次冷開的紀錄（tools/cold-gate-record.mjs 寫出）：
#     result.json   頁面裡 requestAnimationFrame 量到的最長一幀（gap.max，毫秒）、[trace] 長幀紀錄、[ctx] webglcontextlost、是否跑到雲畫出來（readyAt）
#     gpulog.txt    chrome://gpu 的 Log Messages（找 RESULT_CODE_HUNG、GPU process crashed）
#     gpupids.txt   （可選）兩行：開頁時與結束時的 GPU 程序 id；不一樣＝GPU 程序被重啟
#   預覽器（?cloudview=1）與一般遊戲（不帶參數，進到出擊後雲畫出來）都要各給一個資料夾。
# 判定（任何一項不過就整體不過，結束碼 1）：
#   - 最長一幀 15 秒以下（[trace] 長幀紀錄也一起看，取兩者最大）
#   - 沒有 webglcontextlost、context 最後不是 lost
#   - gpulog 沒有 RESULT_CODE_HUNG／GPU process crashed／exited unexpectedly／lost context
#   - GPU 程序 id 前後一樣（有給 gpupids.txt 時）
#   - 有跑到雲畫出來（readyAt 有值）
import json, os, re, sys

LIMIT_MS = 15000

def check(d):
    bad, info = [], {}
    rp = os.path.join(d, 'result.json')
    if not os.path.isfile(rp):
        return ['沒有 result.json'], info
    r = json.load(open(rp, encoding='utf-8'))
    info['mode'] = r.get('mode')
    gap = r.get('gap')
    if isinstance(gap, str):
        try: gap = json.loads(gap)
        except Exception: gap = None
    gmax = float(gap.get('max', 0)) if isinstance(gap, dict) else None
    tmax, twhere = 0.0, ''
    for line in r.get('trace', []):
        m = re.search(r'到下一幀 (\d+) ms', line)
        if m and float(m.group(1)) > tmax:
            tmax = float(m.group(1))
            w = re.search(r'最慢：(.{0,120})', line)
            twhere = w.group(1).strip() if w else ''
    worst = max(gmax or 0.0, tmax)
    info['maxFrameMs'] = round(worst)
    info['where'] = twhere
    if gmax is None:
        bad.append('頁面沒回報最長一幀（gap）；可能卡死或 context 掛了')
    if worst > LIMIT_MS:
        bad.append(f'最長一幀 {worst/1000:.1f} 秒，超過 {LIMIT_MS/1000:.0f} 秒' + (f'（{twhere}）' if twhere else ''))
    if r.get('ctx'):
        bad.append('webglcontextlost：' + '；'.join(r['ctx'])[:200])
    if r.get('lost') is True:
        bad.append('結束時 WebGL context 是 lost')
    if not r.get('readyAt'):
        bad.append('沒跑到雲畫出來（readyAt 空的）' + (f'：{r.get("fail")}' if r.get('fail') else ''))
    gp = os.path.join(d, 'gpulog.txt')
    if os.path.isfile(gp):
        t = open(gp, encoding='utf-8', errors='replace').read()
        # 「info collection GPU process exited normally」是 Chrome 正常收集顯示卡資訊，不算
        for pat in (r'RESULT_CODE_HUNG', r'GPU process crashed', r'GPU process exited unexpectedly', r'GPU process (?:was )?killed', r'lost context|context lost'):
            n = len(re.findall(pat, t, re.I))
            if n: bad.append(f'chrome://gpu 有 {pat} ×{n}')
    else:
        bad.append('沒有 gpulog.txt（chrome://gpu 的 log）')
    pp = os.path.join(d, 'gpupids.txt')
    if os.path.isfile(pp):
        ls = [x.strip() for x in open(pp, encoding='utf-8').read().splitlines() if x.strip()]
        if len(ls) >= 2 and ls[0] != ls[-1]:
            bad.append(f'GPU 程序被重啟（{ls[0]} → {ls[-1]}）')
    return bad, info

def main():
    dirs = sys.argv[1:]
    if not dirs:
        print(__doc__ or '用法：python -I tools/cold-gate-check.py <紀錄資料夾> ...'); sys.exit(2)
    modes, fail = set(), False
    for d in dirs:
        bad, info = check(d)
        modes.add(info.get('mode'))
        head = f'{d}：{info.get("mode")} 最長一幀 {info.get("maxFrameMs", "?")} ms' + (f'（{info["where"]}）' if info.get('where') else '')
        if bad:
            fail = True
            print('不通過 ' + head)
            for b in bad: print('  - ' + b)
        else:
            print('通過 ' + head)
    for need in ('cloud', 'game'):
        if need not in modes:
            fail = True
            print(f'不通過：缺 {need} 的紀錄（預覽器與一般遊戲都要跑）')
    print('結果：' + ('不通過，不准上線' if fail else '全部通過'))
    sys.exit(1 if fail else 0)

if __name__ == '__main__':
    main()
