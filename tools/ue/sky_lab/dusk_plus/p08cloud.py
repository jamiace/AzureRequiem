"""日落 08：雲改成暗色剪影＋薄金邊（Rim），太陽往上的扇形淡光（Fan）。apply(shot) 回傳 render() 的參數。
Rim、Fan 是強度，0＝和認可版相同。算式和 ue/Shaders/AzrSkyKit.ush 對應。"""
import numpy as np
from scipy import ndimage as nd
MAP = "/mnt/project-files/Azure_Requiem/ue_cloud_out/連片層積雲/分布圖_連片層積雲_4096.npy"
KIT = dict(ACov=.66, ABase=2300., AThick=650., AKm=54.2, ADir=295.4, AOffE=29.69, AOffN=10.86)
CAM = np.array([-40250., 10790.]) * .3048; YAW_SUN = 281.      # 08 的機位；太陽方位約 276（畫面偏左）
_mips = {}


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def mip(l):
    if not _mips:
        m = np.load(MAP); i = 0; _mips[0] = m
        while m.shape[0] > 8: m = m.reshape(m.shape[0] // 2, 2, -1, 2).mean((1, 3)); i += 1; _mips[i] = m
    return _mips[l]


def samp(u, v, l):
    def one(k):
        m = mip(k); n = m.shape[0]; return nd.map_coordinates(m, [v * n - .5, u * n - .5], order=1, mode="grid-wrap")
    lo = int(np.floor(l.min())); return sum(one(j) * np.clip(1 - abs(l - j), 0, 1) for j in range(lo, int(np.ceil(l.max())) + 1))


def fan(s, seed=0, soft=.25, angs=(4., 6.5, 9.5, 13.), wid=.30, K=KIT, dbg=False, sunaz=None):
    """太陽往上展開的淡光（0～1）。每個像素：沿「太陽→這個方向」取 4 點看低雲開不開"""
    az, el = np.radians(s.az), np.radians(np.maximum(s.el, 0.)); se = np.radians(max(s.sunel, 0.)); A0 = np.radians(YAW_SUN - 5. if sunaz is None else sunaz)
    d = np.stack([np.cos(el) * np.sin(A0 + az), np.cos(el) * np.cos(A0 + az), np.sin(el)], -1); sun = np.array([np.cos(se) * np.sin(A0), np.cos(se) * np.cos(A0), np.sin(se)])
    c = d @ sun; an = np.degrees(np.arccos(np.clip(c, -1, 1))); t = d - sun * c[..., None]; t /= np.maximum(np.linalg.norm(t, axis=-1, keepdims=True), 1e-5)
    up = K["ABase"] - .36 * K["AThick"] - 122.; th = 1.02 - K["ACov"]; v = 0.; w = 0.; r = np.radians(K["ADir"])
    for i, a in enumerate(angs):
        q = sun * np.cos(np.radians(a)) + t * np.sin(np.radians(a)); p = CAM + seed * 7000. + q[..., :2] * (up / np.maximum(q[..., 2:], .05))
        x, y = p[..., 0] - K["AOffE"] * 1e3, p[..., 1] - K["AOffN"] * 1e3; k = K["AKm"] * 1e3; dist = up / np.maximum(q[..., 2], .05); l = np.clip(np.log2(dist * np.sin(np.radians(a)) * wid * (1.7 if i & 1 else .75) / (k / 4096)), 3, 8)      # 取樣寬度＝固定的夾角，遠近、左右的光一樣柔
        o = 1 - ss(th - soft, th + soft, samp((x * np.sin(r) + y * np.cos(r)) / k + .5, (x * np.cos(r) - y * np.sin(r)) / k + .5, l))
        ww = (1., .8, .7, .6)[i % 4]; v = v + ww * o; w += ww
    v = v / w
    reach = 20. + 16. * v                                # 亮的地方伸得遠、被擋的地方收得早：外緣自然不齊
    return (.45 + .55 * v) * ss(7., 15., an) * (1 - ss(reach * .55, reach * 1.25, an)) * ss(.10, .24, d[..., 2]), v, an


def rim(s, Rim=1., thick=1., dark=(1.15, .98, .82), var="A"):
    """雲的亮面只留薄的地方（T 小），厚的地方改成暗面。離線沒有厚度 T，用「不透明度糊開」當近似"""
    f = s.f[..., 0]; op = 1 - s.t[..., 0]; g = lambda x: nd.gaussian_filter(x, x.shape[1] / 960 * 4.); core = .5 * g(op) + .5 * nd.gaussian_filter(op, op.shape[1] / 960 * 9.)
    thin = 1 - ss(.30 * thick, .72 * thick, core * ss(0, .5, op) + 0.)
    return f, op, core, thin


def apply(s, Rim=1., Fan=1., thick=1.2, dark=(.68, .69, 1.12), lift=.55, glow=.35, keep=.12, near=(29., 10., 1.6), far=(15.5, 4.9, 2.9), gain=.85, fan_k=.27, fancol=(1., .60, .34), fankw={}):
    """dark＝暗面顏色（取代 cool 的 .62,.66,1.35）；lift＝原本受光的地方暗面多亮；glow＝近太陽暗面透一點暖；keep＝厚的地方留多少亮面；near/far＝金邊顏色（取代 31,10.2,2.6／15,4.7,3.7）"""
    f, op, core, thin = rim(s, thick=thick); nr = np.exp(-np.hypot(s.az, s.el - s.sunel) / 18.)[..., None]; F = s.f; b = np.clip(s.b, 0, 1)
    k = (keep + (1 - keep) * thin)[..., None]; cool0 = np.array([.62, .66, 1.35]); D = np.asarray(dark) + glow * nr * np.array([1.0, .42, .06])
    e0 = np.array([15., 4.7, 3.7]) * (1 - F * F) + np.array([31., 10.2, 2.6]) * F * F; e1 = np.asarray(far) * (1 - F ** 4) + np.asarray(near) * F ** 4
    warm = k * gain * e1 / e0 + (1 - k) * (.6 + lift * b) * D * s.S["par"]["KitShade"] / (e0 * .9 * (.6 + .4 * F)); amb = D / cool0
    o = dict(cloud=dict(amb=1 + Rim * (amb - 1), warm=1 + Rim * (warm - 1))); fn = fan(s, **fankw)[0] if Fan > 0 else 0.
    def add(sh, n):      # rest＝拆色拆不乾淨的部分，雲變暗時跟著收（引擎裡沒有這一項）
        lum = float(n.irradiance(2.4) @ [.2126, .7152, .0722])
        return lum * np.asarray(fancol) * (Fan * fan_k * fn * sh.t[..., 0] * sh.isky)[..., None] - Rim * ss(0, .5, 1 - warm.mean(-1, keepdims=True)) * sh.rest * np.clip(core[..., None] * 1.8, 0, 1)
    o["add"] = add; return o
