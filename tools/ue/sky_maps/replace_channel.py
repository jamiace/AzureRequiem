# kitch.py <R|G|B|A> <4096x4096 float npy 0~1>：只換 T_AzrSkyKit 的一個色版（在 q.sh 的 PRE 裡用，再加 kittex）
import sys,numpy as np; sys.path.insert(0,'D:/Azure_Unreal/AzureRequiem/tools/ue')
P='D:/Azure_Unreal/ue_import/skykit/'; K=np.load(P+'kit.npy'); a=np.load(sys.argv[2]).astype(np.float32); assert a.shape==K.shape[:2],(a.shape,K.shape); i='RGBA'.index(sys.argv[1])
K[...,i]=np.clip(a,0,1); np.save(P+'kit.npy',K)
from make_sky_kit import png16
png16(K.astype(np.float32),P+'T_AzrSkyKit.png')
