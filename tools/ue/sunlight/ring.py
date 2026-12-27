"""海平線那圈預先畫好的雲（azr.CloudRing）離線核對：同一格，全部畫真雲 對 真雲只畫到交接距離＋圈圖。地球是平的。
用法：python3 ring.py <雲> <輸出.png> "<東> <北> <高 m> <方位> <俯仰> <水平視角> <時刻>" <交接 km，0＝全部真雲> [鏡頭離圈的中心：往右 m, 往前 m, 往上 m] [寬]"""
import sys, numpy as np, light as L
from scipy.ndimage import map_coordinates as mc, gaussian_filter as gf
FAR, BAND, W8, DE = 300., .08, 8192, .03      # 真雲和圈都畫到 300 km；BAND 同 render.cpp；整圈 8192 格；DE＝一列幾度
KEEP = float(__import__('os').environ.get('KEEP', '.4')); SOFTD, SOFTK = (60, 90, 120, 140), (1, max(.5, KEEP), max(.15, KEEP), KEEP)      # 離中心多遠（km）、還留幾成自己的樣子【提案】
HZ_H, HZ_KM, HZ_P, HZ_N = 1200., 75., 1.65, 1.8      # 貼海的霧【提案】：霧往上每 1,200 m 剩 37%；低空看低雲 40 km 剩七成、60 km 五成、90 km 兩成五、120 km 一成（雲層專家的表）
HZ_MIN = float(__import__('os').environ.get('HZMIN', '.4'))
raw = L.cloud; ONLY = False      # ONLY：只看圈，不畫近處的真雲


def haze(t, dz, z):
    """遠雲還看得見幾成：t 公尺外、視線斜率 dz、鏡頭高 z。霧照高度變薄，所以低空看雲底化得多、看塔頂化得少，高空幾乎不化；同一條式子，爬升不會跳。25 km 內一律不動"""
    e = np.maximum(z + dz * t, 0) / HZ_H; a = z / HZ_H; q = e - a; m = np.where(np.abs(q) < 1e-3, np.exp(-a), (np.exp(-a) - np.exp(-e)) / np.where(np.abs(q) < 1e-3, 1, q))
    k = HZ_MIN + (1 - HZ_MIN) * np.exp(-(t / 1000 * m * HZ_N / HZ_KM) ** HZ_P); u = np.clip((t / 1000 - 25) / 15, 0, 1); return 1 + (k - 1) * u * u * (3 - 2 * u)


def seen(a, t, dz, z):
    """第 9 格＝這格的雲還看得見幾成（其餘換成同一個方向的天色）。透過率不動：雲照樣擋住太陽，不會變成太陽貼在雲前面（導演 12-25 否決過）"""
    return np.concatenate([a, haze(t, dz, z)[..., None]], -1)


def pano(args, D, P, cam, az0, az1, scale):
    """從圈的中心畫一段方位；仰角每列一樣高（DE 度、512 列），範圍照鏡頭高度擺：剛好蓋住 D 以外的低雲。傳回圖和取樣函式"""
    lim = max(cam[2] - 1500, 0) / 1.0e6      # 從雲上面看，海平線下最後這一點角度，雲在 1,000 km 外，畫不到：接著用最後一列，海平線才不會露出一條海
    hi = top(cam[2], D); da = 2 * np.pi / W8 * scale; de = np.radians(DE) * scale; w = int(np.ceil((az1 - az0) / da)); h = int(np.ceil(512 / scale))
    vol, _, B, _, _, *rest = args; a = raw(vol, cam, B, w, h, *rest[:6], {**P, "far": 1500. if cam[2] > 1500 else 400., "ring": (D, 2, az0, da, hi, de)}, *rest[7:]); al = 1 - a[..., 3]; z = np.where(al > 1e-3, a[..., 7], 0); g = gf(al, 2); a[..., 7] = np.where(g > 1e-3, gf(z * al, 2) / np.maximum(g, 1e-6), 0)
    # 越遠越只剩平均值：一整排擠成的線、一顆顆的小點都化開，但雲還在，海平線不會空一條（導演 12-25 否決過空帶）。平均＝左右約 12 度、上下約 .3 度，顏色全部來自雲自己
    if P.get("fog"):
        hv = np.clip((cam[2] - 3000) / 5000, 0, 1); s2 = (np.radians(.3 - .15 * hv) / de, np.radians(12 - 9 * hv) / da); m = np.stack([gf(a[..., i], s2, mode="nearest") for i in range(7)], -1); q = np.interp(a[..., 7] / 1000 / (1 + 1.5 * hv), SOFTD, SOFTK)[..., None]; hq = 1 - (1 - q) * hv; ta = a[..., 3:4] * hq + m[..., 3:4] * (1 - hq); o_, om = 1 - a[..., 3:4], np.maximum(1 - m[..., 3:4], 1e-3)      # 低空：雲的形狀和擋光照自己的，只有顏色換成平均的雲色；高空連縫一起平均（縫裡的海會變成一點點的藍）
        for S_ in (slice(0, 3), slice(4, 7)): a[..., S_] = (1 - ta) * ((a[..., S_] / np.maximum(o_, 1e-3)) * q + m[..., S_] / om * (1 - q))
        a[..., 3:4] = ta; el = hi - (np.arange(h) + .5) * de; a = seen(a, a[..., 7], np.sin(el)[:, None], cam[2])
    def uv(d): az = np.arctan2(d[..., 0], d[..., 1]); az = az0 + (az - az0 + np.pi) % (2 * np.pi) - np.pi; el = np.arcsin(np.clip(d[..., 2] / np.linalg.norm(d, axis=-1), -1, 1)); el = np.where((el < 0) & (el > -lim), -lim, el); return (hi - el) / de - .5, (az - az0) / da - .5
    return a, uv


def top(z, D):
    """圈最上面一列的仰角：D×(1−BAND) 處的雲頂，再多一點給鏡頭離開中心時用"""
    return np.arctan2(max(5308 - z, 0) + 600, D * 1000 * (1 - BAND))


def ring(D, off=(0, 0, 0), scale=1.):
    def cloud(vol, cam, B, w, h, *rest):
        P = {**rest[6], "far": FAR}; r = list(rest); r[6] = P
        if D <= 0: return raw(vol, cam, B, w, h, *r)
        n = raw(vol, cam, B, w, h, *r[:6], {**P, "ring": (D, 1, 0, 0, 0, 0)}, *r[7:]) if not ONLY else np.dstack([np.zeros((h, w, 3)), np.ones((h, w)), np.zeros((h, w, 4))]); y, x = np.mgrid[0:h, 0:w] + .5; d = B[2] + B[0] * ((x / w * 2 - 1)[..., None]) + B[1] * ((1 - y / h * 2)[..., None]); d = d / np.linalg.norm(d, axis=-1, keepdims=True); n = seen(n, n[..., 7], d[..., 2], cam[2]) if P.get('fog') else n
        fw = np.array([B[2][0], B[2][1], 0]); fw /= np.linalg.norm(fw); rt = B[0] / np.linalg.norm(B[0]); o = rt * off[0] + fw * off[1] + np.array([0, 0, off[2]]); C = np.array(cam) - o; at = P.get("at", (0, 0))      # 圈的中心
        az = np.arctan2(d[..., 0], d[..., 1]); m = np.arctan2(fw[0], fw[1]); az = (az - m + np.pi) % (2 * np.pi) - np.pi; k = .06; a, uv = pano((vol, None, B, w, h, *r), D, {**P, "at": (at[0] + C[0], at[1] + C[1])}, (0, 0, C[2]), m + az.min() - k, m + az.max() + k, scale)
        if P.get("fog"):      # 海最遠處要化進的東西：這個方向海平線上 .2～.6 度的平均雲（顏色 6 格、透過率），同 AzrP_SeaFar
            hi_, de = top(C[2], D), np.radians(DE) * scale; i0, i1 = (int((hi_ - np.radians(v)) / de) for v in (.6, .2)); L.FARC = np.tile([0., 0, 0, 1], (w, 1))
            if i1 >= 0: b = gf(a[max(i0, 0):i1 + 1].mean(0), (np.radians(12) / (2 * np.pi / W8 * scale), 0), mode="nearest"); u_ = np.clip(((az[h // 2] - (az.min() - k)) / (2 * np.pi / W8 * scale)).astype(int), 0, len(b) - 1); L.FARC = np.concatenate([b[u_, :3] + b[u_, 4:7], b[u_, 3:4]], -1)
        t = np.clip((1500 - cam[2]) / np.where(np.abs(d[..., 2]) < 1e-4, 1e-4, d[..., 2]), D * 1000, 120000); t = np.where(t <= D * 1000, D * 1200, t)
        for _ in range(3): q = uv(o + d * t[..., None]); z = mc(a[..., 7], q, order=1, mode="nearest"); t = np.where(z > 1, z, t)
        v, u = uv(o + d * t[..., None]); c = np.stack([mc(a[..., i], (v, u), order=1, mode="nearest") for i in range(n.shape[-1])], -1); out = (v < -1) | (v > a.shape[0]); c[out] = 0; c[out, 3] = 1; T = n[..., 3:4]
        R = n + c * T; R[..., 3] = n[..., 3] * c[..., 3]; w0, w1 = 1 - n[..., 3], n[..., 3] * (1 - c[..., 3])
        if R.shape[-1] > 8: R[..., 8] = (n[..., 8] * w0 + c[..., 8] * w1) / np.maximum(w0 + w1, 1e-6)
        al = 1 - R[..., 3]; R[..., 7] = np.where(al > 1e-4, (n[..., 7] * (1 - n[..., 3]) + c[..., 7] * n[..., 3] * (1 - c[..., 3])) / np.maximum(al, 1e-4), 0); return R
    return cloud


def shot(vol, view, D, off=(0, 0, 0), w=640, step=12., scale=None, h=None, **P):
    x, y, z, az, p, fv, hr = view; L.cloud = ring(D, off, scale or max(fv / w / (360 / W8 * .7), 1.)); return L.frame(vol, hr, cam=(0, 0, z), yaw=az, pitch=p, fov=fv, w=w, h=h or w * 9 // 16, P=dict(at=(x, y), step=step, **P))


if __name__ == "__main__":
    v, out, view, D = sys.argv[1], sys.argv[2], list(map(float, sys.argv[3].split())), float(sys.argv[4]); L.save(shot(v, view, D, tuple(map(float, sys.argv[5].split(","))) if len(sys.argv) > 5 else (0, 0, 0), int(sys.argv[6]) if len(sys.argv) > 6 else 640), out)
