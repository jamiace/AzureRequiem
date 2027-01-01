"""export-replay.ts 輸出的 _web.csv：每一段拉桿轉過幾度、最高轉速、G、畫面每秒掃過幾成，網頁版和 Unreal 並列。用法：python3 -I feel_pitch_table.py <…_web.csv>"""
import csv,sys
for f in sys.argv[1:]:
    R=[{k:float(v) for k,v in r.items()} for r in csv.DictReader(open(f))]; print(f)
    # bursts: |inPitch|>=.15
    segs=[];cur=[]
    for r in R:
        if abs(r['inPitch'])>=.15 and (not cur or (r['t']-cur[-1]['t']<.2 and (r['inPitch']>0)==(cur[-1]['inPitch']>0) and r['highG']==cur[-1]['highG'] and r['age']>cur[-1]['age'])): cur.append(r)
        else:
            if cur: segs.append(cur)
            cur=[r] if abs(r['inPitch'])>=.15 else []
    if cur: segs.append(cur)
    print(' 秒    長  張  急轉 桿 節 | 轉過度數 網/UE | 最高轉速 網/UE | 最高G 網/UE | 畫面每秒掃 平均 網/UE | 視角')
    tot=[0]*4
    for q in segs:
        T=sum(r['real'] for r in q)
        if T<.5: continue
        S=lambda k:sum(r[k]*r['real'] for r in q); M=lambda k:max((r[k] for r in q),key=abs)
        print('%5.1f %4.1f %3.0f %d %5.2f %4.0f | %6.1f %6.1f | %6.1f %6.1f | %5.1f %5.1f | %5.2f %5.2f x%.2f | %.0f %.0f'%(q[0]['t'],T,len(q)/T,q[0]['highG'],M('inPitch'),q[0]['ueKt'],S('webRate'),S('ueRate'),M('webRate'),M('ueRate'),M('webG'),M('ueG'),S('webSweep')/T,S('ueSweep')/T,S('ueSweep')/(S('webSweep') or 1),q[-1]['webFov'],q[-1]['ueFov']))
        for i,k in enumerate(('webRate','ueRate','webSweep','ueSweep')): tot[i]+=abs(S(k))
    print(' 合計 %.1f %.1f 比 %.3f；掃 %.2f %.2f 比 %.3f'%(tot[0],tot[1],tot[1]/tot[0],tot[2],tot[3],tot[3]/tot[2]))
