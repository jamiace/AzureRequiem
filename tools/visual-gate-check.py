# 畫面關卡（CLAUDE.md 發布流程 3.6）的放行檢查：D:\Azure_Unreal\_work\visual_gate\<版號>\checklist.md 每一列「結果」都是「通過」、說明不是空的，才放行。
# 用法：python -I tools/visual-gate-check.py <版號>　（結束碼 0＝通過，1＝擋下）
import os, sys

def rows(md):
    out = []
    for line in md.splitlines():
        if not line.startswith('|') or line.startswith('|---'): continue
        c = [x.strip() for x in line.strip().strip('|').split('|')]
        if c and c[0] in ('模式', '機位'): continue
        out.append(c)
    return out

def check(path, need_cols=5):
    if not os.path.isfile(path): return [f'沒有 {path}']
    bad = []
    rs = rows(open(path, encoding='utf-8').read())
    if not rs: bad.append('檢查表沒有任何一列')
    for c in rs:
        c = c + [''] * (need_cols - len(c))
        res, note = c[-2].replace('*', '').strip(), c[-1].strip()
        name = ' / '.join(c[:3 if need_cols == 5 else 1])
        if res != '通過': bad.append(f'{name}：結果是「{res or "（空的）"}」')
        elif not note: bad.append(f'{name}：說明是空的')
    return bad

if __name__ == '__main__':
    if len(sys.argv) != 2: print('用法：python -I tools/visual-gate-check.py <版號>'); sys.exit(2)
    p = os.path.join(r'D:\Azure_Unreal\_work\visual_gate', sys.argv[1], 'checklist.md')
    bad = check(p)
    for b in bad: print('  - ' + b)
    print('畫面關卡：' + ('不通過，不准上線' if bad else '全部通過') + f'（{p}）')
    sys.exit(1 if bad else 0)
