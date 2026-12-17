# 回歸對照（CLAUDE.md 發布流程 3.7）的放行檢查：<比對輸出資料夾>\report.md 每一列「結果」都是「通過」（自動判的「通過（無差異）」也算），
# 人工改成「通過」的列說明不能空。用法：python -I tools/regress-check.py <比對輸出資料夾>（結束碼 0＝通過，1＝擋下）
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from importlib import import_module
vg = import_module('visual-gate-check')

def check(d):
    p = os.path.join(d, 'report.md')
    if not os.path.isfile(p): return [f'沒有 {p}']
    bad = []
    rs = vg.rows(open(p, encoding='utf-8').read())
    if not rs: bad.append('報告沒有任何一列')
    for c in rs:
        c = c + [''] * (6 - len(c))
        res, note = c[4].replace('*', '').strip(), c[5].strip()
        if res == '通過（無差異）': continue
        if res != '通過': bad.append(f'{c[0]}：結果是「{res or "（空的）"}」')
        elif not note: bad.append(f'{c[0]}：人工判「通過」但說明是空的')
    return bad

if __name__ == '__main__':
    if len(sys.argv) != 2: print('用法：python -I tools/regress-check.py <比對輸出資料夾>'); sys.exit(2)
    bad = check(sys.argv[1])
    for b in bad: print('  - ' + b)
    print('回歸對照：' + ('不通過，不准上線' if bad else '全部通過') + f'（{sys.argv[1]}）')
    sys.exit(1 if bad else 0)
