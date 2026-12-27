"""著色器「先定義再用」檢查：python3 -I tools/ue/shader_defuse_check.py ue/Shaders/AzrSkyKit.ush [其他 .ush ...]
Slang 容許往後參照，Unreal 用的 DXC 不行（2026-12-25 ROG 實測：AzrKit_BandK 先用後定義，Slang 過、DXC 編不過）。
只看本檔自己定義的 Azr 開頭函式；有問題時結束碼 1。"""
import glob, os, re, sys
TYPES = r'(?:float[234]?|float[234]x[234]|half[234]?|bool|int[234]?|uint[234]?|void|Azr\w+)'
bad = 0
for path in sys.argv[1:] or sorted(glob.glob(os.path.dirname(os.path.abspath(__file__)) + '/../../ue/Shaders/*.ush')):      # 不給檔名＝全部檢查（以前不給就什麼都沒查卻印通過，2026-12-25）
    t = re.sub(r'//[^\n]*', '', open(path, encoding='utf-8').read())
    defs = {}
    for m in re.finditer(r'^\s*(?:static\s+)?' + TYPES + r'\s+(Azr\w+)\s*\(', t, re.M):
        defs.setdefault(m.group(1), m.start())
    for name, pos in defs.items():
        for m in re.finditer(r'\b' + name + r'\s*\(', t):
            if m.start() < pos:
                print(f'{path}: {name} 在第 {t.count(chr(10), 0, m.start()) + 1} 行先用，第 {t.count(chr(10), 0, pos) + 1} 行才定義'); bad += 1
                break
# Unreal 編材質前會刪掉「沒用到」的全域變數，同一行宣告兩個以上時會連用到的一起刪（12-25 ROG 實測：AZR_KIT_SUNCUT、AZR_KIT_HISELF 編不過）
for path in sys.argv[1:] or sorted(glob.glob(os.path.dirname(os.path.abspath(__file__)) + '/../../ue/Shaders/*.ush')):
    for i, l in enumerate(open(path, encoding='utf-8').read().split('\n'), 1):
        code = re.sub(r'//.*', '', l)
        if not re.match(r'static\s', code) or code.count('{') != code.count('}'): continue
        flat = code
        while re.search(r'[({\[][^(){}\[\]]*[)}\]]', flat): flat = re.sub(r'[({\[][^(){}\[\]]*[)}\]]', '', flat)
        if ',' in flat or flat.count(';') > 1: print(f'{path}: 第 {i} 行宣告了兩個以上的全域變數，要一行一個'); bad += 1
# 呼叫了哪裡都沒定義的 Azr 函式：併舊分支時把刪掉的那一行帶回來就會這樣（12-27 AzrVol_InLight，C++ 編過也抓不到）
here = os.path.dirname(os.path.abspath(__file__)) + '/../../ue/Shaders/'
code = {p: re.sub(r'/\*.*?\*/|//[^\n]*', lambda m: '\n' * m.group(0).count('\n'), open(p, encoding='utf-8').read(), flags=re.S) for p in sorted(glob.glob(here + '*.ush') + glob.glob(here + '*.usf'))}
known = {n for t in code.values() for n in re.findall(r'\b' + TYPES + r'\s+(Azr\w+)\s*\(', t) + re.findall(r'#define\s+(Azr\w+)', t) + re.findall(r'\bstruct\s+(Azr\w+)', t)}
# 導演 12-27 05:01「不用變淡」刪掉的近處變淡，定義和呼叫都不准回來
GONE = re.compile(r'\bAzrVol_(?:InLight|In|Pocket)\s*\(')
for path, t in code.items():
    for i, l in enumerate(t.split('\n'), 1):
        for n in sorted(set(re.findall(r'\b(Azr\w+)\s*\(', l)) - known): print(f'{path}: 第 {i} 行呼叫 {n}，但哪裡都沒定義'); bad += 1
        if GONE.search(l): print(f'{path}: 第 {i} 行用到已經刪掉的 {GONE.search(l).group(0)}'); bad += 1
print('先定義再用：' + ('全部通過' if not bad else f'{bad} 處不通過'))
sys.exit(1 if bad else 0)
