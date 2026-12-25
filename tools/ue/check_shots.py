"""拍照單檢查：給導演看的機位，每一張都要是最新整合，不能有舊設定。
用法：python tools/ue/check_shots.py [拍照單.json]（預設 tools/ue/r44_shots.json）。有問題時結束碼 1；「待定」只列出，不算錯，但沒解決前不能放進給導演的資料夾。
每張的 "check" 欄寫它該有的項目：thin 薄雲透光、thick 厚雲對照、vary 17:54 厚雲第五版、long 17:58 長雲、sea 雲海、rags 18:00～18:19 碎雲併大片、weather 陰雨、soft 照認可的 08 雲、不加近雲細節、approved 導演認可的基準（要和 r18 一模一樣）。"""
import json, os, re, sys
R = os.path.dirname(os.path.abspath(__file__)); U = R + '/../../ue/Source/AzrWeather/Public/Core/'
TAB = open(U + 'AzrWeatherParamTable.h', encoding='utf-8').read(); SKY = open(U + 'AzrSkyTable.h', encoding='utf-8').read()
NAMES = set(re.findall(r'X\((\w+)\s*,', TAB))
UPDET = {k: float(re.search(r'make\(\d+, "%s".*?K\(UpDet, ([\d.]+)\)' % k, SKY, re.S).group(1)) for k in ('overcast', 'rain', 'thunder')}
UPDET['thunderstorm'] = UPDET.pop('thunder')
R18 = {x['name']: x for x in json.load(open(R + '/sky_maps/r18_shots.json', encoding='utf-8'))['shots']}
BAN = ('.05', '.09', '.11', '.13'); K = 'CloudRealKit'

def group(x): return (x['time'], tuple(x['pos_ft'])) if 'pos_ft' in x else re.sub(r'_[LR]90$', '', x['name'])      # 同一個天空轉頭看，算同一組
def cdir_dec(v): return ('%.2f' % abs(v))[-3:]

def check(shots):
    bad, todo, used = [], [], {}
    for x in shots:
        p, n, t, tag = x.get('params', {}), x['name'], x['time'], x.get('check', [])
        g = lambda k, d=0.0: p.get(K + k, d)
        def no(s): bad.append((n, s))
        if 'approved' in tag:      # 導演認可的基準：鏡頭和參數要和 r18 清單一樣，海用最新版（不准關）
            r = R18['f05']; q = {k: v for k, v in p.items() }; q.pop(K + 'UpDet', None)
            w = {k: v for k, v in r['params'].items() if k != K + 'UpDet'}
            FAR = {'CloudRealKitFar', 'CloudRealKitFarMid', 'CloudRealKitRound', 'CloudTracingMaxKm', 'CloudTracingHighKm', 'CloudRealKitTop'}      # 遠方的雲補到海平線（2026-12-25），其他仍要和 r18 一樣
            q, w = ({k: v for k, v in d.items() if k not in FAR} for d in (q, w))
            if q != w or g('UpDet') or any(x[k] != r[k] for k in ('time', 'pos_ft', 'yaw', 'pitch')): no('和認可的 r18 f05 不一樣')
            continue
        if 'game' in tag:      # 直接照遊戲預設拍
            if p != {'WeatherSkyAuto': 1} or x.get('cvars'): no('要照遊戲預設拍，卻另外寫了參數或 cvars')
            continue
        for k in p:
            if k not in NAMES: no('不認得的參數 ' + k)
            if k.startswith('OceanSea22') and p[k] < 1: no(f'{k}={p[k]:g}：舊海面設定')
        if g('Pano') or g('UBlk'): no('候選功能（遠景圖／立體雲塊）沒關')
        if p.get('SkyIslandBacklit', 0): no('SkyIslandBacklit 要是 0')
        if K + 'UpDet' not in p: no('UpDet 沒寫明（拍照程式會補 1，陰雨和遊戲不同）')
        elif 'weather' in tag:
            if abs(g('UpDet') - UPDET[x['preset']]) > 1e-6: no(f"UpDet {g('UpDet'):g}，遊戲是 {UPDET[x['preset']]:g}")
        elif g('UpDet') <= 0 and 'soft' not in tag: no('UpDet 0：近雲沒有細節')
        if 'weather' in tag: continue
        if x['pos_ft'][2] < 10000 and (g('Far') < 1 or p.get('CloudTracingMaxKm', 0) < 160): no('遠雲沒開滿：海平線會空一圈')
        if g('CAmt') > 0:
            d = cdir_dec(g('CDir')); noon58 = abs(t - 17.96) < 0.02
            if d == '.14' and not noon58: no('CDir 0.14 只能用在 17:58')
            if d in BAN: no('CDir ' + d + '：會出現平行刷痕')
            if not noon58: used.setdefault((round(g('CDir'), 2), round(g('COffE'), 2), round(g('COffN'), 2)), set()).add(group(x))
        if 'thin' in tag:
            if g('Thin') <= 0 and not 0 < g('Dens', 1) <= 0.006: no('要看薄雲透光，但 Thin 是 0、雲也不薄')
            if p.get('SunDiskBrightness', 1) > 0.2: no('太陽圓盤沒有收暗，會像貼在雲前面')
        if 'vary' in tag and g('AVary') < 1: no('17:54 厚雲第五版 AVary 沒開')
        if 'long' in tag and (g('BLong') < 1 or g('SunSoft') < 1): no('17:58 長雲 BLong／SunSoft 沒開')
        if 'sea' in tag and g('UNear') < 1: no('近處雲海 UNear 沒開')
        if 'rags' in tag and (abs(g('ARag') - 0.9) > 1e-6 or abs(g('ACov') - 0.88) > 1e-6): no('碎雲併大片的值不對（ARag 0.9、ACov 0.88）')
        if x.get('todo'): todo.append((n, x['todo']))
    for k, v in used.items():
        if len(v) > 1: bad.append(('、'.join(sorted(map(str, v))), 'CDir／COffE／COffN 完全一樣 %s：會是同一片高空雲' % (k,)))
    return bad, todo

if __name__ == '__main__':
    S = json.load(open(sys.argv[1] if len(sys.argv) > 1 else R + '/r44_shots.json', encoding='utf-8'))['shots']
    bad, todo = check(S)
    for n, s in bad: print('不過 ', n, '：', s)
    for n, s in todo: print('待定 ', n, '：', s)
    print(f'{len(S)} 張，{len(bad)} 處不過，{len(todo)} 處待定'); sys.exit(1 if bad else 0)
