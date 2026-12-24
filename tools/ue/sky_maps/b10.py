# 日落 10 這類天空（ARag<1.3 而且 AThickM 880 以上）：天上小白點、遠處雲帶的白亮邊、中段雲帶的明暗。底稿：r21（7f348e3 之後，含第四版雲頂起伏 tn）
#   python b10.py final|off [檔案] [小塊門檻，預設 0.26,0.41]；先刪掉自己 //b10 的行再貼，可重複執行；對不上會直接停、檔案不動
#   小塊門檻：越高，天上孤立的小塊收掉越多（舊值 0.11,0.24；備案 0.22,0.38）；太高會連左邊那片雲一起收掉
import sys,re
mode=sys.argv[1]; assert mode in ('final','off'); LO,HI=(float(x) for x in (sys.argv[3] if len(sys.argv)>3 else '0.26,0.41').split(','))
p=sys.argv[2] if len(sys.argv)>2 else 'D:/Azure_Unreal/AzureRequiem/ue/Shaders/AzrSkyKit.ush'
s=open(p,encoding='utf-8',newline='').read(); nl='\r\n' if '\r\n' in s else '\n'; s=s.replace('\r\n','\n')
s=re.sub(r"[^\n]*//b10\b[^\n]*\n","",s)
def after(a,new):
    global s; assert s.count(a)==1,(s.count(a),a[:70]); i=s.index("\n",s.index(a))+1; s=s[:i]+new+s[i:]
def before(a,new):
    global s; assert s.count(a)==1,(s.count(a),a[:70]); i=s.rindex("\n",0,s.index(a))+1; s=s[:i]+new+s[i:]
if mode!='off':
    after("float AzrKit_Sheet(AzrKit K);","float AzrKit_B10(AzrKit K) { return smoothstep(700.0, 880.0, K.AThickM) * (1.0 - smoothstep(0.9, 1.3, K.ARag)); }      //b10 日落 10 這類天空（厚的連片雲、邊緣不碎）；認可的 05、08、09 都是 0【提案】\n")
    before("float3 e = t > 0.0 ? AzrKit_Slab(t, rl, m.z, K.BBaseM","\t\tif (t > 0.0 && AzrKit_B10(K) > 0.0) t *= lerp(1.0, smoothstep("+'%.2f, %.2f'%(LO,HI)+", AzrKit_Mass(Map, S, uv, l, Map.SampleLevel(S, uv, max(l, 6.2)).r) - 1.0 + K.BCov), AzrKit_B10(K));      //b10 周圍幾百公尺都沒有雲的孤立小塊收掉，天上才不會一顆顆小白點【提案】\n")
    after("float d0 = saturate(s / (","\t\tif (id == 1 && !bShadow) d0 = lerp(d0, saturate(s / (90.0 + min(distM, 40000.0) * 0.004)), 0.5 * AzrKit_B10(K)"+(" * (1.0 - tn)" if "tnW = 0.0" in s else "")+");      //b10 雲邊慢慢變薄，兩片雲疊在一起才不是一道硬摺線【提案】\n")
    before("float3 rimFar = " if "float3 rimFar = " in s else "amb = lerp(amb, lum * lerp(float3(15.0, 4.7, 3.7)","""\t\tif (id == 1 && AzrKit_B10(K) > 0.0)      //b10
\t\t{      //b10 雲腹的軟紋理：約 700、300、130 公尺，先扭過再取，向光側亮、背光側暗。只改明暗，不挖形狀【提案】
\t\t\tfloat ta = radians(K.ADir), wt = AzrKit_B10(K) * low; float2 tl = float2(sin(ta), cos(ta)); float3 qt = float3(qb.xy - tl * (dot(qb.xy, tl) * 0.0), qb.z), ts = float3(normalize(SunDir.yx + 1e-5) * 180.0, 0.0);      //b10
\t\t\tqt += (Shape.SampleLevel(SS, qt / 5200.0, 1.0).gba - 0.5) * 160.0; float tm = max(0.0, log2(distM / 12000.0 + 1e-3)), dv0 = RelCm.z / max(length(RelCm), 1.0);      //b10
\t\t\tfloat4 t1 = Shape.SampleLevel(SS, qt / 3000.0, tm), t2 = Shape.SampleLevel(SS, (qt + ts) / 3000.0, tm);      //b10
\t\t\tfloat tn = dot(t1.gba, float3(0.70, 0.22, 0.08)), tg = dot(t2.gba, float3(0.70, 0.22, 0.08)) - tn, tf = wt * lerp(0.15, 1.15, smoothstep(0.07, 0.24, dv0)) * (1.0 - 0.7 * smoothstep(9000.0, 24000.0, distM));      //b10
\t\t\tnearSky += tf * (0.34 * (0.47 - tn) + 0.25 * tg); bl = saturate(bl * (1.0 + tf * clamp(1.8 * tg + 1.2 * (0.47 - tn), -0.5, 0.35)));      //b10
\t\t\tbl *= 1.0 - 0.55 * low * AzrKit_B10(K) * smoothstep(12000.0, 26000.0, distM) * (1.0 - smoothstep(120.0, 500.0, T));      //b10
\t\t}      //b10
""")
    before("if (id == 4) O.AlbedoRGB *= lerp(1.06, 0.60, cav)","""\tif (id == 1) O.AlbedoRGB *= lerp(float3(1.0, 1.0, 1.0), float3(0.16, 0.10, 0.055), low * AzrKit_B10(K) * smoothstep(7000.0, 22000.0, distM) * (1.0 - 0.7 * smoothstep(250.0, 900.0, T)));      //b10 遠處雲帶的薄邊：淡淡的金，不是一圈死白【提案】
\tif (id == 2) O.AlbedoRGB *= lerp(float3(1.0, 1.0, 1.0), float3(0.42, 0.25, 0.19), low * AzrKit_B10(K) * (1.0 - 0.8 * smoothstep(160.0, 420.0, T)));      //b10 中層雲的薄邊：玫瑰金，不是白【提案】
""")
open(p,'w',encoding='utf-8',newline='').write(s.replace('\n',nl)); print('b10',mode,s.count('//b10'))
