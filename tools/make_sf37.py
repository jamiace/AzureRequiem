# JA37 (Sketchfab, manilov.ap, CC BY 4.0) -> SF 37 low-vis for RAVEN 1
import struct, json, io, sys, os, numpy as np, trimesh
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image
SRC=sys.argv[1]  # 原始 ja37.glb 的路徑
raw=open(SRC,'rb').read()
jl=struct.unpack('<I',raw[12:16])[0]; J=json.loads(raw[20:20+jl]); B0=20+jl+8
bl=struct.unpack('<I',raw[20+jl:24+jl])[0]; BIN=raw[B0:B0+bl]
def bv_bytes(i):
    bv=J['bufferViews'][i]; o=bv.get('byteOffset',0); return BIN[o:o+bv['byteLength']]

# ---- 1. low-vis recolor: saturated markings -> two-tone dark grey (keeps shapes)
def lowvis(im):
    a=np.asarray(im.convert('RGB')).astype(np.float32)/255
    mx=a.max(2); mn=a.min(2); sat=mx-mn
    w=np.clip((sat-0.05)/0.15,0,1)[...,None]
    lum=(a*[0.299,0.587,0.114]).sum(2)[...,None]
    tone=(0.56+0.14*lum)*np.array([0.97,1.0,1.04])
    # black stencil text (e.g. small "47"): soften to dark grey too
    dark=np.clip((0.25-mx)/0.15,0,1)[...,None]*(1-w)
    out=a*(1-w)+tone*w
    out=out*(1-dark)+np.array([0.55,0.57,0.59])*dark
    return Image.fromarray((np.clip(out,0,1)*255+0.5).astype(np.uint8))

# ---- 2. rebuild binary with new images (WebP) + window mesh
newviews=[]; chunks=[]; off=0
def add(data,target=None):
    global off
    pad=(-off)%4; chunks.append(b'\0'*pad); off+=pad
    bv={'buffer':0,'byteOffset':off,'byteLength':len(data)}
    if target: bv['target']=target
    chunks.append(data); off+=len(data); newviews.append(bv); return len(newviews)-1
remap={}
imgviews={im['bufferView'] for im in J['images']}
for i in range(len(J['bufferViews'])):
    if i in imgviews: continue
    nb=J['bufferViews'][i].copy(); data=bv_bytes(i)
    k=add(data,nb.get('target')); 
    if 'byteStride' in nb: newviews[k]['byteStride']=nb['byteStride']
    remap[i]=k
for a in J['accessors']:
    if 'bufferView' in a: a['bufferView']=remap[a['bufferView']]
for idx,im in enumerate(J['images']):
    pil=Image.open(io.BytesIO(bv_bytes(im['bufferView'])))
    pil=lowvis(pil)
    import sf37_decals; pil=sf37_decals.apply(idx,pil)
    b=io.BytesIO(); pil.save(b,'WEBP',quality=88,method=6)
    im['bufferView']=add(b.getvalue()); im['mimeType']='image/webp'
for t in J['textures']:
    src=t.pop('source'); t['extensions']={'EXT_texture_webp':{'source':src}}
J['extensionsUsed']=sorted(set(J.get('extensionsUsed',[])+['EXT_texture_webp']))
J['extensionsRequired']=sorted(set(J.get('extensionsRequired',[])+['EXT_texture_webp']))

# pilot figure: casual clothes -> olive flight suit
SKIN=('face','lips','iris','eyeball','pupil','brow','hair','hand','lhandnl','rhand','lhand','neck','torskin')
for m in J['materials']:
    n=m['name']
    if n.startswith('cmj') and not any(k in n for k in SKIN):
        m['pbrMetallicRoughness']['baseColorFactor']=[0.22,0.24,0.18,1.0]
clothes={i for i,m in enumerate(J['materials']) if m['name'] in ('cmjrcalf-FACES','cmjllaces-FACES','cmjlshold-FACES')}
for me in J['meshes']:
    for pr in me['primitives']:
        if pr.get('material') in clothes: pr['attributes'].pop('COLOR_0',None)
J['materials'][[m['name'] for m in J['materials']].index('cmjllaces-FACES')]['pbrMetallicRoughness']['baseColorFactor']=[0.08,0.08,0.08,1]
# ---- 3. orientation: nose -> -Z, centerline x=0, length-centre z=0
R=np.load(os.path.join(os.path.dirname(os.path.abspath(__file__)),'sf37_R.npy'))
s=trimesh.load(SRC); V=[];meshes={}
for name in s.graph.nodes_geometry:
    T,gn=s.graph[name]; v=trimesh.transform_points(s.geometry[gn].vertices,T)@R.T
    V.append(v); meshes[name]=(s.geometry[gn],T)
V=np.concatenate(V); lo,hi=V.min(0),V.max(0)
fus=[n for n in meshes if n=='Line___01-FACES_1'][0]
cx=-0.89; cz=(lo[2]+hi[2])/2; cy=0.0
shift=np.array([-cx,-cy,-cz])
q=trimesh.transformations.quaternion_from_matrix(np.vstack([np.hstack([R,[[0],[0],[0]]]),[0,0,0,1]]))  # wxyz
root={'name':'SF37_root','rotation':[q[1],q[2],q[3],q[0]],'translation':shift.tolist(),'children':list(J['scenes'][J.get('scene',0)]['nodes'])}
J['nodes'].append(root); J['scenes'][J.get('scene',0)]['nodes']=[len(J['nodes'])-1]

# ---- 4. SF 37 camera windows: raycast onto nose skin (in final space), small dark glass patches
nose_m,nose_T=meshes['Circle__06-FACES_1']
nv=trimesh.transform_points(nose_m.vertices,nose_T)@R.T+shift
nose=trimesh.Trimesh(nv,nose_m.faces,process=False)
def patch(center_fn, u_axis, v_axis, w, h, n=5):
    P=[];ok=True
    for j in range(n):
        for i in range(n):
            o,d=center_fn((i/(n-1)-0.5)*w*u_axis+(j/(n-1)-0.5)*h*v_axis)
            loc,_,tri=nose.ray.intersects_location([o],[d],multiple_hits=False)
            if len(loc)==0: return None
            P.append(loc[0]-d*0.006)
    P=np.array(P); F=[]
    for j in range(n-1):
        for i in range(n-1):
            a=j*n+i; F+= [[a,a+1,a+n+1],[a,a+n+1,a+n]]
    return P,np.array(F)
win=[]
X,Y,Z=np.eye(3)
# side windows (forward-oblique cameras): rays from outside toward centre line
for side in (-1,1):
    for zc,yc,wd in ((-6.15,-0.46,0.30),(-5.55,-0.38,0.30)):
        def cf(off,side=side,zc=zc,yc=yc): 
            p=np.array([side*3.0,yc,zc])+off; return p,np.array([-side,0,0.])
        r=patch(cf,Z,Y,wd,0.17)
        if r: win.append(r)
# belly windows (vertical cameras)
for zc in (-6.05,-5.40):
    def cf(off,zc=zc):
        p=np.array([0,-3.0,zc])+off; return p,np.array([0,1.,0])
    r=patch(cf,X,Z,0.24,0.30)
    if r: win.append(r)
# fix winding so normals face outward
Pv=[];Fv=[];base=0
for P,F in win:
    m=trimesh.Trimesh(P,F,process=False); c=P.mean(0)
    nrm=m.face_normals.mean(0); out=c-np.array([0,c[1]*0+(-0.3),c[2]]); out[2]=0
    if np.dot(nrm,out)<0: F=F[:,::-1]
    Pv.append(P);Fv.append(F+base); base+=len(P)
print('windows',len(win))
Pv=np.concatenate(Pv).astype(np.float32); Fv=np.concatenate(Fv).astype(np.uint16)
# windows are in final space; store under scene root (not under rotated root)
Nn=trimesh.Trimesh(Pv,Fv,process=False).vertex_normals.astype(np.float32)
pa=len(J['accessors'])
J['accessors']+= [
 {'bufferView':add(Pv.tobytes(),34962),'componentType':5126,'count':len(Pv),'type':'VEC3','min':Pv.min(0).tolist(),'max':Pv.max(0).tolist()},
 {'bufferView':add(Nn.tobytes(),34962),'componentType':5126,'count':len(Nn),'type':'VEC3'},
 {'bufferView':add(Fv.flatten().tobytes(),34963),'componentType':5123,'count':Fv.size,'type':'SCALAR'}]
J['materials'].append({'name':'SF37_camera_glass','doubleSided':True,'pbrMetallicRoughness':{'baseColorFactor':[0.05,0.07,0.09,1],'metallicFactor':0.6,'roughnessFactor':0.08}})
J['meshes'].append({'name':'SF37_camera_windows','primitives':[{'attributes':{'POSITION':pa,'NORMAL':pa+1},'indices':pa+2,'material':len(J['materials'])-1}]})
J['nodes'].append({'name':'SF37_camera_windows','mesh':len(J['meshes'])-1})
J['scenes'][J.get('scene',0)]['nodes'].append(len(J['nodes'])-1)

J['bufferViews']=newviews
binb=b''.join(chunks); binb+=b'\0'*((-len(binb))%4)
J['buffers']=[{'byteLength':len(binb)}]
J['asset']['extras']['title']='SF 37 (RAVEN 1, low-vis) — modified from Ja37'
J['asset']['extras']['modified']='Azure Requiem: SF 37 camera windows, low-visibility markings, re-oriented (nose -Z)'
js=json.dumps(J,separators=(',',':')).encode(); js+=b' '*((-len(js))%4)
out=struct.pack('<III',0x46546C67,2,12+8+len(js)+8+len(binb))+struct.pack('<II',len(js),0x4E4F534A)+js+struct.pack('<II',len(binb),0x004E4942)+binb
open(os.environ.get('OUT',os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','assets','models','sf37.glb')),'wb').write(out); print('bytes',len(out))
