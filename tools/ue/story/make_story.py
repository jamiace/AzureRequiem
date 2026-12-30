#!/usr/bin/env python3
"""網頁版的無線電語音、頭像、演出的隊徽和隊名 → Unreal 版用的檔案（都不進 repo）。
用法：python3 -I make_story.py <voice_pack.bin> <頭像 head 資料夾> <網頁版 assets 資料夾> <輸出資料夾>；要有 Pillow、ffmpeg。
輸出放到 ue/Content/AzrWeather/Story/：
  voice.bin：開頭 ARVOGG01，uint32 索引長度，索引 JSON {"files":[[檔名（沒有副檔名）, 起點, 長度, 秒數], …]}，接著全部的 ogg（單聲道、原本的取樣率、品質 5）。
             引擎讀不了 mp3，所以轉檔；遊戲裡整包放記憶體，說到哪句才解哪句
  J2.png…RV.png：無線電頭像，原本的大小（500 點見方）
  <lumen|cerberus|anzu>_logo.png、_title.png：演出左下角的隊徽和隊名，只換格式"""
import concurrent.futures, glob, io, json, os, struct, subprocess, sys
from PIL import Image
pack, head, assets, out = sys.argv[1:5]; os.makedirs(out, exist_ok=True)
d = open(pack, "rb").read(); assert d[:8] == b"ARVOICE1", "不是語音包"
n = struct.unpack("<I", d[8:12])[0]; files = json.loads(d[12:12 + n])["files"]; base = 12 + n
def ogg(f):
    name, start, size = f
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", "pipe:0", "-map", "0:a:0", "-map_metadata", "-1", "-fflags", "+bitexact", "-ac", "1", "-c:a", "libvorbis", "-q:a", "5", "-f", "ogg", "pipe:1"], input=d[base + start:base + start + size], stdout=subprocess.PIPE, check=True).stdout
    rate = struct.unpack("<I", r[40:44])[0]; at = r.rfind(b"OggS"); return name.rsplit(".", 1)[0], r, struct.unpack("<q", r[at + 6:at + 14])[0] / rate      # 最後一頁的取樣位置＝長度
with concurrent.futures.ThreadPoolExecutor(os.cpu_count()) as ex: done = list(ex.map(ogg, files))
ix, at = [], 0
for name, r, sec in done: ix.append([name, at, len(r), round(sec, 4)]); at += len(r)
j = json.dumps({"files": ix}, separators=(",", ":")).encode()
with open(out + "/voice.bin", "wb") as f:
    f.write(b"ARVOGG01" + struct.pack("<I", len(j)) + j)
    for _, r, _ in done: f.write(r)
print("語音", len(ix), "段", round(sum(s for *_, s in ix)), "秒", at, "bytes")
for who, name in {"J2": "Joker_2", "J3": "Joker_3", "J4": "Joker_4", "TY": "Tyrant", "CB": "Cerberus_Pilot", "LG": "LUGAL", "RV": "RAVEN_1"}.items():
    im = Image.open(f"{head}/{name}.png").convert("RGB"); print(who, im.size); im.save(f"{out}/{who}.png")
for who in ("lumen", "cerberus", "anzu"):
    for src, dst in ((f"{who}_logo", "logo"), (f"title_{who}", "title")):
        im = Image.open(glob.glob(f"{assets}/{src}-*.webp")[0]).convert("RGBA"); print(who, dst, im.size); im.save(f"{out}/{who}_{dst}.png")
