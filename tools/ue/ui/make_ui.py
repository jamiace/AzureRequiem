#!/usr/bin/env python3
"""網頁版標題畫面的圖和配樂 → Unreal 版選單用的檔案（都不進 repo）。
用法：python3 -I make_ui.py <網頁版 assets/title 資料夾> <網頁版 music 資料夾> <輸出資料夾>；要有 Pillow、ffmpeg。
輸出 Ui/*.png、Music/*.ogg，放到 ue/Content/AzrWeather/ 底下。
圖只換格式（引擎讀不了 webp）。發亮、背景模糊是網頁用 CSS 即時算的，這裡照同樣的數值先算好：
  被選到的文字 drop-shadow(0 0 6px rgba(120,190,255,.9))、Press Any Key 最亮時 drop-shadow(0 0 10px rgba(140,200,255,.95))、選單底下 blur(5px)。
配樂轉成 ogg（引擎可以邊播邊解），48 kHz、品質 7；檔名用網頁版 Music.ts 的兩位數編號。"""
import glob, os, subprocess, sys
from PIL import Image, ImageFilter
title, music, out = sys.argv[1:4]; K = 1080 / 941      # 標題畫面以 1672×941 為準，1080 高的螢幕放大這麼多
os.makedirs(out + "/Ui", exist_ok=True); os.makedirs(out + "/Music", exist_ok=True)
def glow(im, px, rgb, a, scale):
    """im 每個點在螢幕上是 1/scale 個像素；光暈標準差＝px/2（CSS 的定義），四周多留 3 倍標準差"""
    s = px / 2 * scale; pad = round(s * 3 + 1); w = Image.new("RGBA", (im.width + 2 * pad, im.height + 2 * pad)); w.paste(im, (pad, pad))
    m = w.getchannel("A").filter(ImageFilter.GaussianBlur(s)).point(lambda v: round(v * a)); g = Image.new("RGBA", w.size, rgb + (0,)); g.putalpha(m)
    return g, pad
def save(im, name, scale=1):
    """縮小存檔：選單的字原圖是顯示大小的 2～5 倍，引擎讀散裝圖沒有逐級縮圖，直接畫會有鋸齒，所以先縮到 1080 高、2160 高的螢幕各一份"""
    if scale != 1: im = im.convert("RGBa").resize((round(im.width / scale), round(im.height / scale)), Image.LANCZOS).convert("RGBA")
    im.save(f"{out}/Ui/{name}.png")
bg = Image.open(title + "/background.webp").convert("RGB"); bg.save(out + "/Ui/background.png")
bg.filter(ImageFilter.GaussianBlur(5 / K)).save(out + "/Ui/background_blur.png")
for n in ("choice_start", "choice_option", "choice_credits", "choice_exit", "menu_panel", "press_any_key", "select_arrow", "select_bar"):
    im = Image.open(title + "/" + n + ".webp").convert("RGBA")
    if n.startswith("choice"):
        k = im.height / ((26 if n == "choice_exit" else 30) * K); g, p = glow(im, 6, (120, 190, 255), .9, k)
        for tail, scale in (("", k), ("_4k", max(1, k / 2))): save(im, n + tail, scale); save(g, n + "_glow" + tail, scale)
    elif n == "press_any_key": g, p = glow(im, 10, (140, 200, 255), .95, 1 / K); save(im, n); save(g, n + "_glow")
    else: save(im, n); continue
    print(n, im.size, "光暈多留", p)
for f in sorted(glob.glob(music + "/*.mp3")):
    n = os.path.basename(f)[:2]; subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", f, "-map", "0:a:0", "-map_metadata", "-1", "-ar", "48000", "-ac", "2", "-c:a", "libvorbis", "-q:a", "7", f"{out}/Music/{n}.ogg"], check=True); print(n, os.path.getsize(f"{out}/Music/{n}.ogg"))
