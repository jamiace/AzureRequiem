"""立體雲塊的拍照單與計時單：每個機位 UBlk 0、1 各一張，其他完全相同。用法：python make_shots.py"""
import copy, json, os
H = os.path.dirname(os.path.abspath(__file__)); B = {s['name']: s for s in json.load(open(H + '/../../sky_lab/shots_sea_near3.json', encoding='utf-8'))['shots']}; day, dusk = B['near3_14k_逆光'], B['near3_30k_日落']
P = [('側面順光_14k', day, 16.5, -21, .6, 14000, 0, -6, {}), ('側面逆光_14k', day, 16.5, -15.5, 6, 14000, 270, -6, {}), ('交界10公里_14k', day, 16.5, -21, -4, 14000, 0, -4, {}), ('往下看_20k', day, 16.5, -21, 0, 20000, 0, -24, {}),
     ('日落_14k', dusk, 17.6, -21, .6, 14000, 0, -6, dict(CloudRealKitTeal=.18)), ('日落後_14k', dusk, 18.2, -21, .6, 14000, 290, -6, dict(CloudRealKitTeal=.35, CloudRealKitTwi=4))]
o = []
for n, b, t, e, nn, ft, y, p, x in P:
    for u in (0, 1):
        s = copy.deepcopy(b); s.update(name=f'blk{u}_{n}', pos_ft=[round(nn * 1000 / .3048), round(e * 1000 / .3048), ft], yaw=y, pitch=p, time=t, vfov=50); s['params'].update(x, CloudRealKitUBlk=u); o.append(s)
json.dump(dict(note='近處立體雲塊：blk0＝高度圖版、blk1＝立體雲塊，同機位並排。要第十二版的圖、UBlk.patch、T_AzrSeaBlocks_Atlas.png。【提案】', shots=o), open(H + '/shots_blocks.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
c = [s for s in o if s['name'].split('_', 1)[1] in ('側面順光_14k', '側面逆光_14k', '往下看_20k', '日落_14k')]
json.dump(dict(note='立體雲塊的計時：獨占顯示卡，每格記 GPU 毫秒（雲、雲影、整格），blk0、blk1 相減就是多花的。先量不壓縮的貼圖，再用 AZR_BLK_BC7=1 重匯入量一次。【提案】', shots=c), open(H + '/time_blocks.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
