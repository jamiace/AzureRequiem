"""spv.py <repo> [定值 JSON] [ush]：編 SPIR-V（最高最佳化）並數"""
import sys,json,ctypes as C,struct,collections,glob,st
G=glob.glob('/home/user/slang/slangpy/libslang-compiler.so*')[0]
def comp(d,e):
    L=C.CDLL(G); V=C.c_void_p
    for n in ('spCreateSession','spCreateCompileRequest','spGetEntryPointCode','spGetDiagnosticOutput'): getattr(L,n).restype=V
    s=L.spCreateSession(None); r=L.spCreateCompileRequest(V(s)); a=[x.encode() for x in [d+'/r.slang','-entry',e,'-stage','compute','-target','spirv','-profile','glsl_450','-O3','-I',d,'-o',d+'/'+e+'.spv']]
    A=(C.c_char_p*len(a))(*a); L.spProcessCommandLineArguments(V(r),A,len(a)); rc=L.spCompile(V(r)); m=C.string_at(L.spGetDiagnosticOutput(V(r))).decode()
    if rc: raise SystemExit(m[:1500])
    try: return open(d+'/'+e+'.spv','rb').read()
    except OSError:
        n=C.c_size_t(); p=L.spGetEntryPointCode(V(r),0,C.byref(n)); return C.string_at(p,n.value)
def stat(b):
    w=struct.unpack('<%dI'%(len(b)//4),b); i=5; c=collections.Counter()
    while i<len(w): c[w[i]&65535]+=1; i+=w[i]>>16
    return dict(指令=sum(v for k,v in c.items() if k not in(5,6,71,72,43,44,19,20,21,22,23,32,33)),讀圖=sum(c[k] for k in (87,88)),分支=c[250],迴圈=c[246],合流值=c[245],函式=c[54],存取=c[61]+c[62],變數=c[59])
if __name__=='__main__':
    d=st.build(sys.argv[1],json.loads(sys.argv[2]) if len(sys.argv)>2 and sys.argv[2] else {},sys.argv[3] if len(sys.argv)>3 else None)
    for e in ('cd','md'): print(sys.argv[1],e,stat(comp(d,e)),flush=True)
