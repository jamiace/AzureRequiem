# 上線前總關卡：上傳任何檔到 R2 之前跑這支，結束碼不是 0 就不准上傳（CLAUDE.md 發布流程 3、3.5、3.6、3.7）。
# 用法：python -I tools/predeploy-gate.py <版號> --cold <冷開紀錄資料夾> <冷開紀錄資料夾> [--regress <比對輸出資料夾>] [--no-visual-change]
#   1. store-check（GitHub 只放原始碼）
#   2. 冷快取首開關卡：tools/cold-gate-check.py（預覽器與一般遊戲各一份紀錄）
#   3. 畫面關卡：tools/visual-gate-check.py <版號>（D:\Azure_Unreal\_work\visual_gate\<版號>\checklist.md 全部通過）
#      這版完全沒改到畫面上看得到的東西時才可加 --no-visual-change 跳過，並在回報裡寫明。
#   4. 回歸對照：tools/regress-check.py（預設 D:\Azure_Unreal\_work\regress\<版號>\cmp）
import os, sys, subprocess

T = os.path.dirname(os.path.abspath(__file__))
args = sys.argv[1:]
if not args or args[0].startswith('--'): print('用法：python -I tools/predeploy-gate.py <版號> --cold A B [--regress 資料夾] [--no-visual-change]'); sys.exit(2)
ver = args.pop(0)
def take(flag, n):
    if flag not in args: return None
    i = args.index(flag); v = args[i + 1:i + 1 + n] if n else True; del args[i:i + 1 + (n or 0)]; return v
novis = take('--no-visual-change', 0)
reg = take('--regress', 1)
cold = []
if '--cold' in args:
    i = args.index('--cold'); cold = [a for a in args[i + 1:] if not a.startswith('--')]
reg = reg[0] if reg else os.path.join(r'D:\Azure_Unreal\_work\regress', ver, 'cmp')
steps = [('store-check', [sys.executable, '-I', os.path.join(T, 'store-check.py')]),
         ('冷開關卡 3.5', [sys.executable, '-I', os.path.join(T, 'cold-gate-check.py')] + cold),
         ('回歸對照 3.7', [sys.executable, '-I', os.path.join(T, 'regress-check.py'), reg])]
if not novis: steps.insert(2, ('畫面關卡 3.6', [sys.executable, '-I', os.path.join(T, 'visual-gate-check.py'), ver]))
fail = []
for name, cmd in steps:
    print(f'== {name}'); r = subprocess.run(cmd)
    if r.returncode != 0: fail.append(name)
if novis: print('== 畫面關卡 3.6：跳過（--no-visual-change，回報要寫明這版沒改畫面）')
print('上線前總關卡：' + ('不通過（' + '、'.join(fail) + '），不准上傳' if fail else '全部通過，可以上傳'))
sys.exit(1 if fail else 0)
