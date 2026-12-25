"""把拍照單的天空寫進 AzrSkyTable.h（兩個記號之間整段重寫）：python -I tools/ue/photo_skies.py
遊戲在那個時刻預設看到的、或選單指定的天空，就是拍給導演那張的設定。海（Ocean*）不寫：整個遊戲用同一版的海。"""
import json, os, re
R = os.path.dirname(os.path.abspath(__file__)); H = R + '/../../ue/Source/AzrWeather/Public/Core/AzrSkyTable.h'
# 直接照遊戲預設拍的（check 有 game）不在這裡
S = {s['name']: s for s in json.load(open(R + '/r44_shots.json', encoding='utf-8'))['shots']}
N = {'CloudRealKit', 'PostBloom', 'CloudWindKt'}
# 編號、拍照單的名字、選單名稱、時段、相對日落幾小時（從、到；None＝只能指定）
T = [(11, 'day_1612', '下午藍天', 'Day', -3.0, -1.1), (12, 'dusk_1736', '日落前，長條高空雲', 'Dusk', -1.1, -0.42), (13, 'dusk_1750', '紫橘日落', 'Dusk', -0.42, -0.2),
     (14, 'dusk_1758', '金色日落', 'Dusk', -0.2, -0.1), (21, 'dusk_1735', '日落前，厚雲開口', 'Dusk', None, None), (22, 'dusk_thin_a', '薄雲透出太陽', 'Dusk', None, None),
     (23, 'dusk_thick', '厚雲擋住太陽', 'Dusk', None, None), (24, 'broken_side_f', '碎雲側光', 'Dusk', None, None), (25, 'overcast_gaps_h', '滿天厚雲留縫', 'Dusk', None, None),
     (26, 'dusk_1758_purple', '淡紫日落', 'Dusk', None, None), (27, 'sea_14k', '白天雲海', 'Day', None, None), (28, 'sea_20k_a', '白天雲海，更高', 'Day', None, None),
     (29, 'sea_30k_1736', '日落前雲海', 'Dusk', None, None), (30, 'high_dusk_30k_1804', '日落雲海', 'Dusk', None, None), (31, 'high_dusk_30k', '日落後雲海', 'Dusk', None, None), (32, 'dusk_long', '厚雲開口', 'Dusk', None, None)]
o = []
for i, n, label, slot, a, b in T:
    p = dict(S[n]['params']); p.setdefault('CloudRealKitUpDet', 1.0)
    if n in ('day_1612', 'dusk_1736'): p['SunDiskBrightness'] = min(p.get('SunDiskBrightness', 1), 0.02 if n == 'day_1612' else 0.05)      # 照片裡沒有太陽；遊戲可以轉頭看，圓盤不收暗會像貼在雲前面
    v = [(re.sub('^CloudRealKit', '', k), k.startswith('CloudRealKit'), x) for k, x in p.items() if k not in N and not k.startswith(('Ocean', 'Weather', 'Time'))]
    if p.get('PostBloom', 0.3) != 0.3: v.append(('PostBloom', False, p['PostBloom']))
    w = f'{a:g}, {b:g}' if a is not None else '99, -99'
    o.append(f'    {{{i}, "{n}", "{label}", {slot}, 0,\n      {{' + ', '.join(f'{"K" if kit else "V"}({k}, {float(x):.10g})' for k, kit, x in v) + f'}},\n      {w}, {"false" if n == "dusk_1736" else "true"}}},')
b = open(H, 'rb').read(); crlf = b'\r\n' in b; s = b.decode('utf-8').replace('\r\n', '\n')
A, Z = '    // <<拍照單的天空：photo_skies.py 產生，不要手改\n', '    // 拍照單的天空>>\n'
s = s[:s.index(A) + len(A)] + '\n'.join(o) + '\n' + s[s.index(Z):]
open(H, 'wb').write((s.replace('\n', '\r\n') if crlf else s).encode('utf-8')); print(len(o), '套')
