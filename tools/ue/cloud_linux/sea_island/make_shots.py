import json,sys
# mk.py <輸出> <寬> <高> <settle> 名稱…（取 r44_shots.json；vol_* 另定）
out,w,h,st=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),int(sys.argv[4])
R='/opt/azr/proj/tools/ue/'
D={s['name']:s for s in json.load(open(R+'r44_shots.json'))['shots']}
D.update({s['name']:s for s in json.load(open(R+'cloud_linux/shots_1612.json'))['shots']})
L=[]
for n in sys.argv[5:]:
    s=json.loads(json.dumps(D[n])); s.setdefault('cvars',{})['azr.CloudVol']=1; L.append(s)
json.dump({"settle_frames":st,"settle_seconds":1,"max_wait_seconds":600,"res":[w,h],"exposure":"fixed","shots":L},open(out,'w'),ensure_ascii=False)
