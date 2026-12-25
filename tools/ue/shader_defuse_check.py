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
print('先定義再用：' + ('全部通過' if not bad else f'{bad} 處不通過'))
sys.exit(1 if bad else 0)
