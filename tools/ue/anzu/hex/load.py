"""ANZU 六角格 讀 anzu.bin（make_anzu.py 的輸出）"""
import os,struct,numpy as np
def load(p=os.environ.get('AZR_ANZU_DIR','.')+'/anzu.bin'):
    b=open(p,'rb').read(); assert b[:4]==b'AZF1'; nm,nn=struct.unpack_from('<2i',b,4); o=12; mats=[]
    for i in range(nm): mats.append(b[o:o+64].split(b'\0')[0].decode()); o+=128+12
    out=[]
    for i in range(nn):
        name=b[o:o+64].split(b'\0')[0].decode(); o+=64; f=struct.unpack_from('<i3f4f3i3f2f3i',b,o); o+=struct.calcsize('<i3f4f3i3f2f3i'); nv,nt,ns=f[-3:]; sec=[struct.unpack_from('<3i',b,o+12*k) for k in range(ns)]; o+=12*ns
        v=np.frombuffer(b,'<f4',nv*12,o).reshape(-1,12); o+=nv*48; t=np.frombuffer(b,'<u4',nt*3,o).reshape(-1,3); o+=nt*12; out.append((name,v,t,sec))
    assert o==len(b); return mats,out
