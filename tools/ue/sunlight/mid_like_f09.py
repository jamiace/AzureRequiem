# 用 基準_日落09 的同一個機位離線看中層雲（azr.CloudHigh 的 1～3）
# python3 mid_like_f09.py <雲的資料夾，要有 Hi2.u8> <輸出.png> <分布 1～3> [時刻 17.84] [寬 640] [1＝拿掉低雲只看中層]
import sys; import light as Q
a = sys.argv + [None] * 4; W = int(a[5] or 640)
im = Q.frame(a[1], float(a[4] or 17.84), cam=(0, 0, 122.), yaw=281, pitch=14, fov=79.3, w=W, h=W * 9 // 16, P=dict(at=(3288.8, -12268.2), hi=float(a[3]), far=190., nolow=float(a[6] or 0)))
Q.save(im, a[2])
