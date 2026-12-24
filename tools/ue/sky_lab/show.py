"""把一組參數畫成預測圖：天空＋海（沒有雲），右側是雲的四種色塊。給人看的檢查圖，不是渲染品質"""
import numpy as np
from ue_sky import Sky, sea_radiance, cloud_swatches


def panel(s, w=640, hh=360, vfov=50.0, horizon=0.24, sun_x=0.5, h=0.3, k=4, disk=True):
    """k＝先用 1/k 解析度算再放大"""
    W, H = w // k, hh // k
    f = 0.5 * H / np.tan(np.radians(vfov / 2))
    pitch = np.degrees(np.arctan((0.5 - horizon) * H / f)) - np.degrees(np.arccos(6360.0 / (6360.0 + h)))
    y, x = np.mgrid[0:H, 0:W] + 0.5
    cx, cy = (x - W / 2) / f, (H / 2 - y) / f
    p = np.radians(pitch)
    fwd, up = np.cos(p) - cy * np.sin(p), np.sin(p) + cy * np.cos(p)
    # 太陽在畫面橫向 sun_x 的位置（sun_x 可以在 0～1 以外）
    az = np.degrees(np.arctan2(cx, fwd)) - np.degrees(np.arctan((sun_x - 0.5) * W / f))
    el = np.degrees(np.arctan2(up, np.hypot(cx, fwd)))
    dip = np.degrees(np.arccos(6360.0 / (6360.0 + h)))
    L = np.zeros((H, W, 3)); sky = el > -dip
    L[sky] = s.sky(az[sky], el[sky], h, 40)
    if disk:
        se = np.degrees(np.arcsin(s.sun[2])); a = np.hypot((az - 0) * np.cos(np.radians(se)), el - se)
        L[sky] += (s.sun_trans(h) * s.E)[None] * (900 * np.exp(-(a[sky] / 0.45) ** 4) + 2.2 / (1 + (a[sky] / 0.5) ** 2) ** 1.5)[:, None] * 0.35
    if (~sky).any():
        L[~sky] = sea_radiance(s, az[~sky], -el[~sky], h)
    from PIL import Image
    im = Image.fromarray((s.display(L) * 255 + 0.5).astype(np.uint8))
    return im.resize((w, hh), Image.BICUBIC)


def swatches(s, h=0.3):
    return (s.display(cloud_swatches(s, h_cloud=2.0 if h < 3 else 2.5, h_cam=h, el=12 if h < 3 else -6)) * 255).astype(int)
