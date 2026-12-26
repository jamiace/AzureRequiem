#!/usr/bin/env python3
"""導演提過、修過的畫面問題：同一組固定機位重拍（導演 12-26 22:25：「為啥講過了，又改過了的問題，可以再度出現?」）。
用法：python3 -I tools/ue/recheck/make_shots.py <輸出.json> [--only 名稱,名稱]   再用 -AzrShots=<輸出.json> 拍；影格都在同一個資料夾
什麼時候拍：換雲形、打光、雲的繪製、海或飛機，合併前拍一次，用 compare.py 跟修好那版並排。機位只准加，不准為了過關搬走。"""
import copy, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
FT = 3.28084
# 名稱、北 m、東 m、高 ft、方位、俯仰、時刻、視角、導演原話、不該出現什麼
CAMS = [
    # 導演 12-26 22:30 看 5428418＋試作6 那張：「遠處很好」。基準圖：共用資料夾 ue_基準圖_導演認可/基準_遠處雲海_平視_1548_5428418_試作6.jpg；程式留標籤 look-far-1226，雲資料位元組和 S 11099900093、V 15066024073、G0 6828126711、G1 7749699525、K 360867850
    ("ok_far", 52493, 33117, 4037 * FT, 199.3, -8, 15.8, 39.4, "12-26 22:30 遠處很好（5428418，試作6，平視那張的遠處）", "遠方雲海比認可那張稀、斷掉、變糊、變藍灰，或海平線多出白帶（只比畫面上半部的遠處）"),
    ("horizon_e", -4064, 5298, 4921, 90, 0, 15.8, 45, "12-26 22:16 地平線的問題也沒處理好；12-25 09:55 不會剛好太陽那個高度完全沒有雲", "海平線上一條淡白帶；任何方向一段沒有雲；遠處雲突然斷掉"),
    ("horizon_s", -4064, 5298, 4921, 180, 0, 15.8, 45, "同 horizon_e", "同 horizon_e"),
    ("horizon_w", -4064, 5298, 4921, 270, 0, 15.8, 45, "同 horizon_e", "同 horizon_e"),
    ("horizon_n", -4064, 5298, 4921, 0, 0, 15.8, 45, "同 horizon_e", "同 horizon_e"),
    ("horizon_w_dusk", -4064, 5298, 4921, 270, 0, 17.6, 45, "12-25 09:55 你還是沒有把雲畫到地平線遠處", "為了露出太陽，西邊空出一段沒有雲"),
    ("shape_low", -4064, 5298, 3000, 90, 6, 15.8, 45, "12-26 22:15 雲的形狀很差，像一堆竹筍", "又窄又直又尖、大小相近的柱子"),
    ("shape_level", 52493, 33117, 4037 * FT, 199.3, -8, 15.8, 39.4, "12-26 19:28 你的雲海跟我的飛機影片對照，落差實在太大了；21:12 滿滿的都是小小細節去拼湊起來", "小圓球拼成的大雲；也不能糊成一片（21:40 減過頭了）"),
    ("noon_sea", 32808 / FT, -98425 / FT, 10000, 335, -12, 12.0, 50, "12-26 02:21 1200 雲海上空 雲居然有一堆灰色；13:16 有一堆雲都黑黑的", "雲頂、側面、雲縫成片灰黑"),
    ("base_day", 32808 / FT, -98425 / FT, 400, 335, 17, 16.2, 50, "12-26 13:37 云的底部为什么是平平的一片；19:32 然後雲的底部為啥還是一片平", "雲底像刀切的一整片平；也不能故意弄得很亂"),
    ("base_noon", 32808 / FT, -98425 / FT, 400, 335, 17, 12.0, 50, "12-26 13:37 云层只要稍微厚一点，你就会把它画成黑黑的", "雲底發黑、看不到薄處透亮"),
    ("sky_above", 32808 / FT, -98425 / FT, 9500, 335, 14, 15.8, 50, "12-26 13:21 云海在上面都没有云了；13:22 高空的薄云呢", "雲海上面沒有中層雲、沒有高空薄雲"),
    ("ok_day_1612", 32808 / FT, -98425 / FT, 400, 335, 17, 16.2, 50, "12-25 00:11 這三張很棒，非常棒（平常白天）", "跟認可那張比，天空變灰、雲變髒、島不見"),
    ("ok_dusk_1750", 10790 / FT, -40250 / FT, 400, 281, 14, 17.84, 50, "12-25 00:11 這三張很棒，非常棒（乾淨的日落）", "天空藍綠到橘的漸變斷掉；太陽倒影變直條或梯形"),
    ("ok_dusk_1758", 10790 / FT, -40250 / FT, 400, 281, 14, 17.96, 50, "12-25 00:11 這三張很棒，非常棒（紫橘日落）", "同上；太陽看起來在雲前面"),
]
ISLAND = ("island_shadow", 9000 / FT, 9000 / FT, 3500, 235, -20, 14.0, 60, "12-26 19:27 島上的陰影還是貼圖，會不自然的一塊一塊出現一下有一下消失", "連續格裡影子一整塊忽然出現或消失（要逐格連著看）")
# 單張看不出來、要錄影的：機位、原話、不該出現、怎麼量
CLIPS = [
    ("f14_hero", "12-26 21:59 F14那個穿雲可以了", "穿雲段比 522f314 那支短、整片平灰、機身忽隱忽現；機身下方出現藍洞（20:14 為啥會有這樣的bug）", "照 f14-cloud-baseline.md 的路線、時刻錄 38～53 秒，並排 69 秒那支；先跑 cloud_entry_check.py"),
    ("climb", "12-26 13:37 一整片云都在闪烁的状态，不是快速的闪烁，是慢慢的一闪一闪；「等到一個飛上去會不一樣的天空」", "鑽出雲頂時整片雲明暗慢慢跳；飛高後雲換成另一片", "從 1,500 ft 直爬到 20,000 ft 連續錄，看逐格亮度；爬升前後同一朵雲還在"),
]
SEQ = 16      # 島影連拍幾格，每格過 2 秒【提案】


def main():
    if len(sys.argv) < 2: sys.exit(__doc__)
    only = set(sys.argv[3].split(",")) if len(sys.argv) > 3 and sys.argv[2] == "--only" else None
    src = json.load(open(os.path.join(HERE, "../cloud_pass/shots_rog.json"), encoding="utf-8")); base = next(s for s in src["shots"] if s["name"] == "10k_new_stride2")
    rows = [(c, 0) for c in CAMS] + [((ISLAND[0] + "_%02d" % i,) + ISLAND[1:], i * 2.0) for i in range(SEQ)]; shots, seen = [], set()
    for (name, n, e, ft, yaw, pitch, hour, vfov, said, bad), sec in rows:
        if only and name not in only and name.rsplit("_", 1)[0] not in only: continue
        s = copy.deepcopy(base); s.update(name=name, label=name, pos_ft=[round(e * FT, 1), round(n * FT, 1), round(ft, 1)], yaw=yaw, pitch=pitch, time=round(hour + sec / 3600, 6), vfov=vfov, cloud_time=sec, ocean_time=sec); assert name not in seen; seen.add(name); shots.append(s)
    out = {k: v for k, v in src.items() if k != "shots"}; out["shots"] = shots
    json.dump(out, open(sys.argv[1], "w", encoding="utf-8"), ensure_ascii=False, indent=1); print("%d 張" % len(shots))


if __name__ == "__main__": main()
