#!/usr/bin/env python3
"""
第三關建築的通用外牆貼圖（第 45.28 版）：程式繪製（不取自任何照片或地圖影像），16 種台灣常見的外牆（第 45.28 版：導演要求由 8 種加倍），每種 128 × 128。
  每一張 = 橫向 2 個開間 × 縱向 2 層樓（店面那一張是 2 個開間 × 1 層）。輸出 assets/buildings/facades.png（顏色，sRGB）與 facades_mask.png（遮罩），都是 128 × 2048，由上往下第 0～15 層。
  遮罩：0 = 牆面（著色器乘上這棟建築的牆色）、0.5 = 固定顏色的細節（窗框、鐵窗、冷氣、招牌）、1 = 玻璃（受天空反射、夜裡亮燈）。
  屋頂另有 8 種素面水泥（roofs.png，128 × 1024；導演：屋頂素一點，只要幾種水泥質感）。
  先畫 4 倍大再縮小（邊緣平順）；遊戲裡用 mipmap ＋ 各向異性過濾，遠處自動淡成平均色，不閃爍、沒有摩爾紋。
"""
import os, random
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SS = 4; N = 128 * SS
WALL, FIX, GLASS = 0, 128, 255


def new():
    im = Image.new('RGBA', (N, N), (214, 212, 206, WALL)); return im, ImageDraw.Draw(im)


def R(d, x0, y0, x1, y1, col, a):          # 座標以 0～128 為單位（縮小後的像素）
    X0, Y0 = x0 * SS, y0 * SS; d.rectangle([X0, Y0, max(X0, x1 * SS - 1), max(Y0, y1 * SS - 1)], fill=col + (a,))


def glass(d, x0, y0, x1, y1, tint=(84, 98, 112)):
    R(d, x0, y0, x1, y1, tint, GLASS)
    R(d, x0, y0, x1, y0 + (y1 - y0) * 0.35, tuple(min(255, c + 34) for c in tint), GLASS)     # 上半部反光稍亮


def frame(d, x0, y0, x1, y1, col=(170, 172, 172), w=1.0):
    R(d, x0 - w, y0 - w, x1 + w, y0, col, FIX); R(d, x0 - w, y1, x1 + w, y1 + w, col, FIX)
    R(d, x0 - w, y0, x0, y1, col, FIX); R(d, x1, y0, x1 + w, y1, col, FIX)


def grille(d, x0, y0, x1, y1, col=(185, 188, 186)):
    frame(d, x0, y0, x1, y1, col, 1.2)
    x = x0 + 2.5
    while x < x1 - 1: R(d, x, y0, x + 0.6, y1, col, FIX); x += 3.0
    R(d, x0, (y0 + y1) / 2, x1, (y0 + y1) / 2 + 0.6, col, FIX)


def tiles(d, step=2.0, col=(196, 194, 189)):
    y = 0.0
    while y < 128: R(d, 0, y, 128, y + 0.25, col, WALL); y += step
    x = 0.0
    while x < 128: R(d, x, 0, x + 0.25, 128, col, WALL); x += step * 2


def ac(d, x, y, w=9, h=6):
    R(d, x, y, x + w, y + h, (222, 222, 216), FIX); R(d, x + 1, y + 1, x + w * 0.55, y + h - 1, (150, 152, 150), FIX)


def stain(d, rnd, n=10):
    for _ in range(n):
        x = rnd.uniform(0, 126); y = rnd.uniform(10, 120); L = rnd.uniform(6, 20)
        R(d, x, y, x + rnd.uniform(0.6, 1.6), min(128, y + L), (172, 170, 165), WALL)


def slab(d, y, col=(185, 183, 178), h=1.4):
    R(d, 0, y, 128, y + h, col, WALL)


def L0():          # 磁磚公寓（四、五樓）：鐵窗、冷氣、樓板線
    im, d = new(); rnd = random.Random(1); tiles(d)
    for fl in range(2):
        y0 = fl * 64; slab(d, y0 + 62.6)
        for b in range(2):
            x0 = b * 64
            glass(d, x0 + 12, y0 + 22, x0 + 50, y0 + 47); frame(d, x0 + 12, y0 + 22, x0 + 50, y0 + 47)
            R(d, x0 + 30.5, y0 + 22, x0 + 31.5, y0 + 47, (170, 172, 172), FIX)
            grille(d, x0 + 10, y0 + 19, x0 + 52, y0 + 49)
            ac(d, x0 + 53, y0 + 38)
    stain(d, rnd); return im


def L1():          # 老公寓：每層前面一排陽台（實心女兒牆），後面落地門
    im, d = new(); rnd = random.Random(2)
    for fl in range(2):
        y0 = fl * 64
        R(d, 0, y0 + 14, 128, y0 + 44, (120, 120, 118), FIX)                 # 陽台內的陰影
        for b in range(2):
            x0 = b * 64
            glass(d, x0 + 10, y0 + 18, x0 + 54, y0 + 44, (66, 72, 78)); frame(d, x0 + 10, y0 + 18, x0 + 54, y0 + 44, (150, 150, 146))
            R(d, x0 + 31.5, y0 + 18, x0 + 32.5, y0 + 44, (150, 150, 146), FIX)
            R(d, x0 + 14, y0 + 20, x0 + 22, y0 + 30, (190, 70, 60), FIX) if rnd.random() < 0.4 else None      # 曬衣
        R(d, 0, y0 + 44, 128, y0 + 62, (196, 194, 188), WALL)                 # 女兒牆
        R(d, 0, y0 + 44, 128, y0 + 45.2, (220, 220, 214), WALL)
        slab(d, y0 + 62, (150, 148, 144), 2.0)
        R(d, 0, y0 + 10, 128, y0 + 14, (175, 173, 168), WALL)
    stain(d, rnd, 14); return im


def L2():          # 透天厝：每層一扇大窗，上面是鐵捲門的箱子
    im, d = new(); rnd = random.Random(3); tiles(d, 1.6, (200, 198, 194))
    for fl in range(2):
        y0 = fl * 64; slab(d, y0 + 62.5, (180, 178, 172), 1.5)
        for b in range(2):
            x0 = b * 64
            R(d, x0 + 8, y0 + 12, x0 + 56, y0 + 17, (176, 178, 178), FIX)
            glass(d, x0 + 10, y0 + 18, x0 + 54, y0 + 48, (62, 70, 76)); frame(d, x0 + 10, y0 + 18, x0 + 54, y0 + 48, (160, 162, 160))
            for k in range(1, 3): R(d, x0 + 10 + k * 14.7, y0 + 18, x0 + 11 + k * 14.7, y0 + 48, (160, 162, 160), FIX)
            if rnd.random() < 0.7: grille(d, x0 + 9, y0 + 17, x0 + 55, y0 + 50, (60, 62, 64))
            R(d, x0 + 0, y0, x0 + 1.4, y0 + 64, (175, 172, 166), WALL)        # 兩戶之間的分界
    stain(d, rnd); return im


def L3():          # 新式住宅大樓：寬陽台、玻璃欄杆、深的陰影
    im, d = new(); rnd = random.Random(4)
    for fl in range(2):
        y0 = fl * 64
        R(d, 0, y0 + 6, 128, y0 + 52, (96, 98, 100), FIX)
        for b in range(2):
            x0 = b * 64
            glass(d, x0 + 6, y0 + 9, x0 + 58, y0 + 52, (70, 82, 94)); frame(d, x0 + 6, y0 + 9, x0 + 58, y0 + 52, (120, 122, 124))
            for k in range(1, 4): R(d, x0 + 6 + k * 13, y0 + 9, x0 + 6.8 + k * 13, y0 + 52, (120, 122, 124), FIX)
        R(d, 0, y0 + 36, 128, y0 + 52, (140, 160, 170), GLASS)                 # 玻璃欄杆（淺）
        R(d, 0, y0 + 35, 128, y0 + 36.2, (215, 215, 212), FIX)
        R(d, 0, y0 + 52, 128, y0 + 64, (210, 208, 202), WALL)                 # 陽台樓板（牆色）
        R(d, 0, y0 + 0, 128, y0 + 6, (210, 208, 202), WALL)
        R(d, 62, y0, 66, y0 + 64, (205, 203, 198), WALL)                      # 隔間柱
    return im


def L4():          # 玻璃帷幕：豎框 1.5 m、每層一道深色的層間板
    im, d = new()
    glass(d, 0, 0, 128, 128, (64, 86, 104))
    for fl in range(2):
        y0 = fl * 64
        R(d, 0, y0 + 50, 128, y0 + 64, (52, 62, 74), FIX)
        R(d, 0, y0 + 49.5, 128, y0 + 50.5, (140, 146, 150), FIX)
    x = 0.0
    while x < 128: R(d, x, 0, x + 0.9, 128, (138, 144, 150), FIX); x += 128 / 5.33
    return im


def L5():          # 商辦：一層一道連續的帶狀窗
    im, d = new(); rnd = random.Random(6)
    for fl in range(2):
        y0 = fl * 64
        glass(d, 0, y0 + 16, 128, y0 + 46, (60, 74, 88))
        R(d, 0, y0 + 15, 128, y0 + 16.2, (160, 162, 162), FIX); R(d, 0, y0 + 46, 128, y0 + 47.2, (160, 162, 162), FIX)
        x = 0.0
        while x < 128: R(d, x, y0 + 16, x + 0.9, y0 + 46, (150, 152, 154), FIX); x += 128 / 6
        R(d, 0, y0 + 56, 128, y0 + 57, (190, 188, 182), WALL)
    stain(d, rnd, 6); return im


def L6():          # 一樓店面（2 個開間 × 1 層）：騎樓的陰影、招牌、鐵捲門或玻璃門
    im, d = new(); rnd = random.Random(7)
    R(d, 0, 0, 128, 30, (205, 203, 198), WALL)
    signs = [(196, 52, 44), (40, 90, 170), (230, 190, 40), (40, 140, 80), (220, 220, 215), (160, 40, 120)]
    for b in range(2):
        x0 = b * 64
        R(d, x0 + 3, 6, x0 + 61, 26, signs[rnd.randrange(len(signs))], FIX)
        R(d, x0 + 8, 11, x0 + 56, 21, (240, 238, 230), FIX) if rnd.random() < 0.6 else None
    R(d, 0, 30, 128, 128, (70, 68, 66), FIX)                                   # 騎樓裡的陰影
    for b in range(2):
        x0 = b * 64
        if b == 0: glass(d, x0 + 8, 46, x0 + 56, 120, (90, 92, 88))
        else:
            R(d, x0 + 8, 46, x0 + 56, 120, (150, 152, 150), FIX)
            y = 46.0
            while y < 120: R(d, x0 + 8, y, x0 + 56, y + 0.5, (120, 122, 120), FIX); y += 2.2
    for x in (0, 62, 126): R(d, x, 30, x + 4, 128, (190, 186, 178), WALL)     # 騎樓柱
    return im


def L7():          # 學校、機關：外走廊，寬窗、淡綠玻璃、白色欄杆
    im, d = new(); rnd = random.Random(8)
    for fl in range(2):
        y0 = fl * 64
        R(d, 0, y0 + 8, 128, y0 + 48, (108, 110, 106), FIX)
        for b in range(4):
            x0 = b * 32
            glass(d, x0 + 4, y0 + 14, x0 + 28, y0 + 38, (78, 98, 92)); frame(d, x0 + 4, y0 + 14, x0 + 28, y0 + 38, (200, 202, 198))
        R(d, 0, y0 + 40, 128, y0 + 48, (226, 226, 220), WALL)
        R(d, 0, y0 + 48, 128, y0 + 64, (214, 212, 206), WALL)
        for x in (0, 63, 126): R(d, x, y0, x + 2.5, y0 + 64, (220, 218, 212), WALL)
    stain(d, rnd, 8); return im


def roof_base(rnd, base=(128, 127, 123)):
    im = Image.new('RGB', (N, N), base); d = ImageDraw.Draw(im)
    for _ in range(45):                       # 水泥的深淺斑塊、積水的痕跡
        x, y, r = rnd.uniform(0, 128), rnd.uniform(0, 128), rnd.uniform(8, 26)
        o = rnd.randint(-8, 6); c = tuple(max(0, min(255, b + o)) for b in base)      # 三個通道同一個偏移（只有深淺，不帶色）
        d.ellipse([(x - r) * SS, (y - r) * SS, (x + r) * SS, (y + r) * SS], fill=c)
    return im, d


def RR(d, x0, y0, x1, y1, col):
    X0, Y0 = x0 * SS, y0 * SS; d.rectangle([X0, Y0, max(X0, x1 * SS - 1), max(Y0, y1 * SS - 1)], fill=col)


def box(d, x0, y0, x1, y1, top=(176, 174, 168), shade=(70, 70, 68)):      # 樓梯間、機房：亮的頂面＋往東南的影子
    RR(d, x0 + 3, y0 + 3, x1 + 3, y1 + 3, shade); RR(d, x0, y0, x1, y1, top); RR(d, x0, y0, x1, y0 + 1.2, tuple(min(255, c + 25) for c in top))


def tank(d, x, y, r, col):
    d.ellipse([(x - r + 2) * SS, (y - r + 2) * SS, (x + r + 2) * SS, (y + r + 2) * SS], fill=(66, 66, 64))
    d.ellipse([(x - r) * SS, (y - r) * SS, (x + r) * SS, (y + r) * SS], fill=col)
    d.ellipse([(x - r * 0.45) * SS, (y - r * 0.6) * SS, (x + r * 0.1) * SS, (y - r * 0.1) * SS], fill=tuple(min(255, c + 30) for c in col))


def tin(d, x0, y0, x1, y1, col, horiz=False):
    RR(d, x0 + 3, y0 + 3, x1 + 3, y1 + 3, (60, 60, 58)); RR(d, x0, y0, x1, y1, col)
    if horiz:
        y = y0
        while y < y1: RR(d, x0, y, x1, y + 0.7, tuple(max(0, c - 28) for c in col)); y += 2.0
    else:
        x = x0
        while x < x1: RR(d, x, y0, x + 0.7, y1, tuple(max(0, c - 28) for c in col)); x += 2.0


def L8():          # 磁磚公寓（無鐵窗）：小窗、每層一道淺色的磁磚帶
    im, d = new(); rnd = random.Random(21); tiles(d, 1.8)
    for fl in range(2):
        y0 = fl * 64; R(d, 0, y0 + 50, 128, y0 + 56, (232, 230, 224), WALL); slab(d, y0 + 62.6)
        for b in range(2):
            x0 = b * 64
            for k in range(2):
                gx = x0 + 8 + k * 26
                glass(d, gx, y0 + 22, gx + 20, y0 + 44); frame(d, gx, y0 + 22, gx + 20, y0 + 44, (200, 200, 196))
                R(d, gx + 9.5, y0 + 22, gx + 10.5, y0 + 44, (200, 200, 196), FIX)
    stain(d, rnd, 8); return im


def L9():          # 老公寓：粉色磁磚、綠色鋁窗框
    im, d = new(); rnd = random.Random(22); tiles(d, 1.6, (198, 186, 180))
    for fl in range(2):
        y0 = fl * 64; slab(d, y0 + 62.4, (178, 168, 160), 1.6)
        for b in range(2):
            x0 = b * 64
            glass(d, x0 + 10, y0 + 20, x0 + 54, y0 + 46, (78, 92, 90)); frame(d, x0 + 10, y0 + 20, x0 + 54, y0 + 46, (70, 120, 90), 1.4)
            R(d, x0 + 31.5, y0 + 20, x0 + 32.8, y0 + 46, (70, 120, 90), FIX)
            if rnd.random() < 0.5: ac(d, x0 + 4, y0 + 48, 8, 6)
    stain(d, rnd, 12); return im


def L10():         # 住宅大樓：直向的水泥格柵、小陽台
    im, d = new(); rnd = random.Random(23)
    for fl in range(2):
        y0 = fl * 64
        for b in range(2):
            x0 = b * 64
            R(d, x0 + 6, y0 + 10, x0 + 46, y0 + 54, (100, 102, 104), FIX)
            glass(d, x0 + 8, y0 + 12, x0 + 44, y0 + 50); frame(d, x0 + 8, y0 + 12, x0 + 44, y0 + 50, (130, 132, 134))
            R(d, x0 + 6, y0 + 42, x0 + 46, y0 + 54, (196, 194, 188), WALL)
            for k in range(3): R(d, x0 + 49 + k * 4.5, y0, x0 + 51.5 + k * 4.5, y0 + 64, (226, 224, 218), WALL)
        slab(d, y0 + 62, (180, 178, 172), 2.0)
    return im


def L11():         # 藍色反光帷幕：橫向的鋁框比較明顯
    im, d = new()
    glass(d, 0, 0, 128, 128, (70, 104, 136))
    for fl in range(4):
        y0 = fl * 32; R(d, 0, y0 + 30, 128, y0 + 32, (150, 160, 170), FIX)
    x = 0.0
    while x < 128: R(d, x, 0, x + 0.7, 128, (120, 132, 144), FIX); x += 128 / 4
    return im


def L12():         # 商辦：石材外牆、方形的窗格
    im, d = new(); rnd = random.Random(25)
    for fl in range(2):
        y0 = fl * 64
        for k in range(4):
            gx = k * 32 + 7
            R(d, gx - 2, y0 + 16, gx + 20, y0 + 46, (150, 148, 142), FIX)
            glass(d, gx, y0 + 18, gx + 18, y0 + 44, (66, 80, 94))
        R(d, 0, y0 + 58, 128, y0 + 59, (186, 184, 178), WALL)
    stain(d, rnd, 4); return im


def L13():         # 透天厝：陽台、鐵欄杆、花台
    im, d = new(); rnd = random.Random(26); tiles(d, 1.6, (204, 200, 192))
    for fl in range(2):
        y0 = fl * 64
        for b in range(2):
            x0 = b * 64
            R(d, x0 + 4, y0 + 10, x0 + 60, y0 + 50, (110, 108, 104), FIX)
            glass(d, x0 + 14, y0 + 14, x0 + 50, y0 + 46, (70, 78, 84)); frame(d, x0 + 14, y0 + 14, x0 + 50, y0 + 46, (150, 150, 146))
            R(d, x0 + 4, y0 + 36, x0 + 60, y0 + 37, (60, 60, 60), FIX)
            x = x0 + 5.0
            while x < x0 + 59: R(d, x, y0 + 37, x + 0.6, y0 + 50, (60, 60, 60), FIX); x += 2.5
            R(d, x0 + 6, y0 + 46, x0 + 22, y0 + 50, (70, 120, 60), FIX)
            R(d, x0 + 0, y0, x0 + 1.4, y0 + 64, (175, 172, 166), WALL)
        slab(d, y0 + 50, (190, 188, 182), 3.0)
    return im


def L14():         # 一樓店面（第二種）：開著的店面（亮）、直立招牌
    im, d = new(); rnd = random.Random(27)
    R(d, 0, 0, 128, 30, (205, 203, 198), WALL)
    signs = [(210, 60, 40), (30, 70, 160), (240, 200, 60), (230, 230, 225), (40, 130, 120)]
    R(d, 4, 4, 124, 26, signs[rnd.randrange(len(signs))], FIX); R(d, 20, 9, 100, 21, (245, 240, 230), FIX)
    R(d, 0, 30, 128, 128, (64, 62, 60), FIX)
    for b in range(2):
        x0 = b * 64
        R(d, x0 + 8, 44, x0 + 56, 120, (196, 186, 160), GLASS)          # 店裡的燈光與貨架
        for k in range(4): R(d, x0 + 10, 54 + k * 16, x0 + 54, 56 + k * 16, (120, 100, 80), FIX)
    for x in (0, 62, 126): R(d, x, 30, x + 4, 128, (196, 190, 182), WALL)
    return im


def L15():         # 醫院、機關：白牆、長條窗、直向的分隔線
    im, d = new(); rnd = random.Random(28)
    for fl in range(2):
        y0 = fl * 64
        glass(d, 4, y0 + 22, 124, y0 + 44, (80, 96, 110))
        x = 4.0
        while x < 124: R(d, x, y0 + 22, x + 1.0, y0 + 44, (225, 225, 222), FIX); x += 12
        R(d, 0, y0 + 50, 128, y0 + 52, (236, 236, 232), WALL)
    for x in (0, 64): R(d, x, 0, x + 3, 128, (230, 230, 226), WALL)
    stain(d, rnd, 5); return im


# ---- 第 45.28 版（導演：不要有全白的建築，畫了模型就要上貼圖）：工業建築與儲槽 3 種（第 16～18 層）
#   圖的最下面一列 = 地面；一張 32 m × 26.4 m，廠房牆高多半 8～14 m，所以重點畫在下半張
def L16():         # 浪板廠房：直條浪板（0.9 m 一條）、離地約 6～7.5 m 一排高窗、一個開間有鐵捲門
    im, d = new()
    x = 0.0
    while x < 128:
        R(d, x, 0, x + 1.2, 128, (176, 176, 172), WALL); R(d, x + 1.2, 0, x + 1.9, 128, (232, 232, 228), WALL); x += 3.6
    R(d, 0, 92, 128, 93, (120, 120, 116), FIX)
    for bx in (4, 36, 68, 100): glass(d, bx, 94, bx + 24, 100, (70, 84, 96)); frame(d, bx, 94, bx + 24, 100, (150, 152, 150), 0.6)
    R(d, 74, 108, 118, 128, (150, 150, 146), FIX)
    y = 108.0
    while y < 128: R(d, 74, y, 118, y + 0.5, (110, 110, 106), FIX); y += 1.6
    R(d, 74, 107, 118, 108.5, (90, 90, 88), FIX)
    R(d, 0, 124, 128, 128, (150, 146, 138), WALL)          # 牆腳的水泥基座
    rnd = random.Random(161); stain(d, rnd, 14)
    return im


def L17():         # 鋼板廠房：橫向的鋼板（每 1.2 m 一道接縫）、離地 3～4.5 m 一排帶狀窗、小門
    im, d = new()
    y = 0.0
    while y < 128: R(d, 0, y, 128, y + 0.45, (150, 150, 146), WALL); y += 4.85
    x = 0.0
    while x < 128: R(d, x, 0, x + 0.6, 128, (140, 140, 136), FIX); x += 16
    glass(d, 2, 106, 126, 112, (72, 88, 100))
    x = 2.0
    while x < 126: R(d, x, 106, x + 0.5, 112, (160, 162, 160), FIX); x += 8
    R(d, 18, 116, 26, 128, (96, 104, 112), FIX); R(d, 82, 116, 90, 128, (96, 104, 112), FIX)
    R(d, 0, 125, 128, 128, (140, 136, 128), WALL)
    rnd = random.Random(171); stain(d, rnd, 10)
    return im


def L18():         # 儲槽：鋼板的橫向焊縫（每 2.4 m）、錯開的直向焊縫、樓梯、鏽水痕
    im, d = new()
    y = 0.0; row = 0
    while y < 128:
        R(d, 0, y, 128, y + 0.5, (168, 168, 164), WALL)
        x = (row % 2) * 12.0
        while x < 128: R(d, x, y, x + 0.4, y + 11.6, (176, 176, 172), WALL); x += 24
        y += 11.6; row += 1
    xs = 50.0; yy = 128.0
    while yy > 0: R(d, xs + (128 - yy) * 0.12 % 20, yy - 1.0, xs + (128 - yy) * 0.12 % 20 + 4, yy, (110, 112, 112), FIX); yy -= 3.0
    rnd = random.Random(181)
    for _ in range(18):
        x = rnd.uniform(0, 126); y0 = rnd.uniform(0, 40); L = rnd.uniform(20, 80)
        R(d, x, y0, x + rnd.uniform(0.5, 1.4), min(128, y0 + L), (150, 128, 110), FIX)
    return im


def concrete(seed, base, stains=40, dark=0, patches=0, joints=0):
    rnd = random.Random(seed)
    im = Image.new('RGB', (N, N), base); d = ImageDraw.Draw(im)
    for _ in range(stains):                   # 大片的深淺（日曬、積水）
        x, y, r = rnd.uniform(0, 128), rnd.uniform(0, 128), rnd.uniform(8, 26); o = rnd.randint(-9 - dark, 6)
        d.ellipse([(x - r) * SS, (y - r) * SS, (x + r) * SS, (y + r) * SS], fill=tuple(max(0, min(255, b + o)) for b in base))
    for _ in range(patches):                  # 補過的水泥（方形、顏色略不同）
        x, y = rnd.uniform(0, 110), rnd.uniform(0, 110); w, h = rnd.uniform(10, 34), rnd.uniform(8, 26); o = rnd.randint(-12, 10)
        d.rectangle([x * SS, y * SS, (x + w) * SS, (y + h) * SS], fill=tuple(max(0, min(255, b + o)) for b in base))
    im = im.filter(ImageFilter.GaussianBlur(4 * SS))
    d = ImageDraw.Draw(im)
    if joints:
        k = 0.0
        while k < 128: d.rectangle([0, k * SS, N, k * SS + SS * 0.5], fill=tuple(b - 10 for b in base)); d.rectangle([k * SS, 0, k * SS + SS * 0.5, N], fill=tuple(b - 10 for b in base)); k += 128 / joints
    px = im.load()                            # 細的顆粒（縮小後是每格 ±3 左右的起伏）
    for yy in range(0, N, 2):
        for xx in range(0, N, 2):
            o = rnd.randint(-10, 10); c = px[xx, yy]; c = tuple(max(0, min(255, v + o)) for v in c)
            for a in (0, 1):
                for b in (0, 1): px[xx + a, yy + b] = c
    return im


def Q0(): return concrete(11, (112, 112, 110))                              # 較新的淺灰水泥
def Q1(): return concrete(12, (88, 88, 86), stains=60, dark=8)            # 老舊、偏深的水泥，雨水污漬
def Q2(): return concrete(13, (102, 102, 100), stains=30, patches=10)        # 補過好幾塊的水泥
def Q3(): return concrete(14, (110, 108, 104), stains=30, joints=4)          # 灰水泥，淡淡的伸縮縫（45.28 導演：屋頂較灰暗）


def Q4(): return concrete(15, (120, 120, 118), stains=18)                  # 很新、平整的淺色水泥
def Q5(): return concrete(16, (80, 80, 78), stains=80, dark=14)           # 發霉發黑的老屋頂
def Q6(): return concrete(17, (106, 105, 102), stains=35, patches=4, joints=2)   # 大塊的水泥板
def Q7(): return concrete(18, (96, 96, 95), stains=45, patches=16)        # 補丁很多的灰水泥


def main():
    layers = [L0(), L1(), L2(), L3(), L4(), L5(), L6(), L7(), L8(), L9(), L10(), L11(), L12(), L13(), L14(), L15(), L16(), L17(), L18()]
    out = Image.new('RGB', (128, 128 * len(layers))); msk = Image.new('L', (128, 128 * len(layers)))
    for i, im in enumerate(layers):
        # RGB 與 A 分開縮小（RGBA 一起縮會先乘上透明度：牆面 A = 0 的顏色會變黑）
        rgb = im.convert('RGB').resize((128, 128), Image.LANCZOS); a = im.getchannel('A').resize((128, 128), Image.LANCZOS)
        out.paste(rgb, (0, i * 128)); msk.paste(a, (0, i * 128))
    # 瀏覽器解碼含透明度的 PNG 時會先乘上透明度（牆面的顏色會不見）：顏色、遮罩分成兩張不透明的圖
    p = os.path.join(ROOT, 'assets', 'buildings', 'facades.png'); os.makedirs(os.path.dirname(p), exist_ok=True)
    out.save(p, optimize=True); print('facades.png', os.path.getsize(p))
    p = os.path.join(ROOT, 'assets', 'buildings', 'facades_mask.png'); msk.save(p, optimize=True); print('facades_mask.png', os.path.getsize(p))
    # 屋頂（第 45.28 版）：8 種，每張 24 m 見方（不乘牆色）
    roofs = [Q0(), Q1(), Q2(), Q3(), Q4(), Q5(), Q6(), Q7()]
    rf = Image.new('RGB', (128, 128 * len(roofs)))
    for i, im in enumerate(roofs): rf.paste(im.resize((128, 128), Image.LANCZOS), (0, i * 128))
    p = os.path.join(ROOT, 'assets', 'buildings', 'roofs.png'); rf.save(p, optimize=True); print('roofs.png', os.path.getsize(p))


if __name__ == '__main__':
    main()
