"""照 Unreal 走步方式的離線小樣，數每個像素取樣幾次（不是毫秒）。
用法：AZR_WORK=<暫存資料夾> VOL=<vol.bin> python3 uerun.py <AzrCloudRealStorm.ush> <AzrStorm.ush> <標籤> <機位…>
暫存資料夾要先有：vol/s1.bin、vol/s2.bin（shader_view.py 產生）、lay/T_AzrSkyHigh.png。AZR_UE=步數上限,距離km,追蹤km,空步倍數"""
import sys,os,re,subprocess
HERE=os.path.dirname(os.path.abspath(__file__)); WORK=os.environ.get('AZR_WORK','/tmp/azr_uerun'); sys.path.insert(0,HERE)
import shader_view as V, numpy as np
from PIL import Image
real,storm,tag=sys.argv[1:4]; d=WORK+'/u_'+tag; os.makedirs(d,exist_ok=True); W=int(os.environ.get('W','480'))
s=open(real,encoding='utf-8').read(); a=s.index('	if (A.Storm > 0.5)\n	{'); b=s.index('		return R;\n	}\n	if (A.Sky > 0.5)',a); body=s[a:b].replace('	if (A.Storm > 0.5)\n	{','',1)
body=re.sub(r'float4 bt; float bh;','float4 bt; float bh;',body)
open(d+'/edge.inc','w').write('static float3 Edge_Storm(AzrCloudParams P, AzrRealArt A, float3 m, float3 camM, float2 windM, float baseM, float mip)\n{ float3 R = float3(-1e4, 0.0, 1.0);\n'+body+'\n return R; }\n')
open(d+'/shader.inc','w').write(open(storm,encoding='utf-8').read().replace('#pragma once',''))
if not os.path.exists(WORK+'/high.bin'): np.asarray(Image.open(WORK+'/lay/T_AzrSkyHigh.png').convert('RGBA')).tofile(WORK+'/high.bin')
os.environ['AZR_HIGH']=WORK+'/high.bin'
exe=d+'/view'; subprocess.check_call(['clang++','-std=c++17','-O3','-march=native','-ffast-math','-pthread','-w','-Xclang','-cl-single-precision-constant','-I',d,HERE+'/ue_view.cpp','-o',exe])
v=WORK+'/vol/'; vol=os.environ.get('VOL',v+'vol.bin')
V.V['30k']=((1500.,-30000.,9144.),6,-6,45,(60,32),(22.,20.,17.),(.45,.56,.76),((.03,.12,.36),(.42,.52,.62)))
V.V['30k旁']=((1500.,-30000.,9144.),75,-4,60,(60,32),(22.,20.,17.),(.45,.56,.76),((.03,.12,.36),(.42,.52,.62)))
V.V['20k旁']=((1500.,-24000.,6096.),75,0,60,(60,32),(22.,20.,17.),(.45,.56,.76),((.03,.12,.36),(.42,.52,.62)))
for L in sys.argv[4:]:
    Image.fromarray(V.view(exe,vol,v+'s1.bin',v+'s2.bin',d,L,W,W*9//16)).save(WORK+'/%s_%s.png'%(L,tag))
    a=np.fromfile(d+'/o.bin.cost',np.uint16).reshape(W*9//16,W).astype(float); Image.fromarray(np.clip(a/2000*255,0,255).astype(np.uint8)).save(WORK+'/%s_%s_cost.png'%(L,tag)); print('  p50 %d p90 %d p99 %d mean %d'%(*np.percentile(a,[50,90,99]),a.mean()),flush=True)
