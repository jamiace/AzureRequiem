#!/usr/bin/env python3
"""網頁版正在用的音效包 → f14_snd.bin（飛行聲音，不進 repo）。
用法：python3 -I make_sound.py <sound_pack.bin> <default-sfx-*.bin> <輸出 f14_snd.bin>；要有 ffmpeg。
兩個包在 R2：sound/sound_pack.bin、assets/default-sfx-<雜湊>.bin。輸出放 ue/Content/AzrWeather/Sound/f14_snd.bin。
哪個音效用哪個檔照 sound_pack.bin 裡的 manifest.json（和網頁版一樣，包裡沒有的才用預設包）。循環檔照網頁 trimPad 去掉頭尾空白。
最後一段是選單的介面音，音效包對照表寫的音量倍率直接乘進去。"""
import array, json, struct, subprocess, sys

def pack(p):
    b = open(p, "rb").read(); assert b[:8] == b"ARVOICE1"; n = struct.unpack_from("<I", b, 8)[0]
    return {f: b[12 + n + o:12 + n + o + l] for f, o, l in json.loads(b[12:12 + n])["files"]}
S, D = pack(sys.argv[1]), pack(sys.argv[2]); M = json.loads(S["manifest.json"])
def get(slot, fallback): v = M.get(slot); v = v["file"] if isinstance(v, dict) else v; return S[v] if v in S else D[fallback]
def vol(slot): v = M.get(slot); return float(v.get("volume", 1)) if isinstance(v, dict) else 1.0
def pcm(mp3, ch):
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", "pipe:0", "-f", "s16le", "-ar", "44100", "-ac", str(ch), "pipe:1"], input=mp3, capture_output=True, check=True); a = array.array("h"); a.frombytes(r.stdout); return a
def trim(a):
    m, i, e = int(44100 * .08), 0, len(a)
    while i < m and abs(a[i]) < 4: i += 1
    while len(a) - e < m and abs(a[e - 1]) < 4: e -= 1
    return a[i:e]
out = [("engine_f14a", "loop_engine.mp3", 1, 1), ("wind", "loop_wind.mp3", 1, 1), ("ab", "loop_ab.mp3", 1, 1), ("abKick", "ab_kick.mp3", 1, 0), ("sonicBoom", "sonic_boom.mp3", 2, 0), ("pullUp", "v_pullup.mp3", 2, 0), ("stall", "radio.mp3", 1, 0), ("crash", "expl_big.mp3", 1, 0),
       ("explSmall", "expl_small.mp3", 1, 0), ("hitMissile", "hit.mp3", 2, 0),      # 撞地彈回用的兩聲
       ("uiDecide", "ui_click.mp3", 2, 0)]      # 選單
with open(sys.argv[3], "wb") as f:
    f.write(b"AZS1" + struct.pack("<i", len(out)))
    for slot, fb, ch, loop in out:
        a = pcm(get(slot, fb), ch); a = trim(a) if loop else a; a = array.array("h", (round(x * vol(slot)) for x in a)) if slot == "uiDecide" else a; f.write(struct.pack("<3i", 44100, ch, len(a))); f.write(a.tobytes()); print(slot, round(len(a) / ch / 44100, 2), "秒")
