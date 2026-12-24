"""把拍圖清單裡的一張變成 AzrSkyTable.h 的一列。
用法：python tools/ue/sky_row.py <清單.py 或 清單.json> <那一張的名字> [編號] [名稱] [時段，例如 Dusk 或 "Morning | Day"]
清單.py 會被執行（它自己會寫出清單檔的 W() 換成不寫檔）。和總表預設相同的 CloudRealKit* 也照寫，表裡看得到全部有指定的值。"""
import json, os, re, runpy, sys

SKIP = {'OceanGrid', 'CloudWindKt', 'PostBloom', 'CloudRealKit'}      # 拍圖固定帶的；PostBloom 0.3 在 SkyCommon()


def shots(path):
    if path.endswith('.json'):
        return json.load(open(path, encoding='utf-8'))['shots']
    d = os.path.dirname(os.path.abspath(path))
    sys.path[:0] = [d, os.path.dirname(d), os.path.dirname(os.path.dirname(d))]      # team/<代號>/ 底下的清單也找得到 k1.py
    import g9
    g9.W = lambda *a: None
    for m in list(sys.modules.values()):
        if hasattr(m, 'W') and getattr(m, 'L', None) is not None: m.W = g9.W
    sys.argv = [path, 'x']
    return runpy.run_path(path, run_name='__main__')['L']


def row(s, num='99', label='名稱', slots='Day'):
    out = []
    for k, v in s['params'].items():
        if k == 'PostBloom' and v != 0.3: out.append(f'V(PostBloom, {v:g})')
        if k in SKIP: continue
        m = re.fullmatch(r'CloudRealKit(\w+)', k)
        out.append(f'K({m[1]}, {v:.10g})' if m else f'V({k}, {v:.10g})')
    return f'    // 拍圖時刻 {s["time"]:g}\n    {{{num}, "{s["name"]}", "{label}", {slots}, 10,\n      {{{", ".join(out)}}}}},'


if __name__ == '__main__':
    a = sys.argv[1:]
    s = [x for x in shots(a[0]) if x['name'] == a[1]]
    sys.stdout.reconfigure(encoding='utf-8')
    if not s: sys.exit('清單裡沒有 ' + a[1])
    print(row(s[-1], *a[2:]))
