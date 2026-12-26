import os,sys,json,base64,subprocess,threading,time,urllib.request as U,shutil
R='epicgames/unreal-engine'; D='/opt/ue5'
def tok():
    T=os.environ['GHCR_TOKEN'].strip()
    q=U.Request(f'https://ghcr.io/token?scope=repository:{R}:pull&service=ghcr.io',headers={'Authorization':'Basic '+base64.b64encode(('jamiace:'+T).encode()).decode()})
    return json.load(U.urlopen(q,timeout=30))['token']
class N(U.HTTPRedirectHandler):
    def redirect_request(s,r,f,c,m,h,u):
        q=U.Request(u); rg=r.get_header('Range')
        if rg: q.add_header('Range',rg)
        return q
op=U.build_opener(N)
A='application/vnd.oci.image.index.v1+json,application/vnd.docker.distribution.manifest.list.v2+json,application/vnd.docker.distribution.manifest.v2+json,application/vnd.oci.image.manifest.v1+json'
def opn(p,rng=None):
    h={'Authorization':'Bearer '+tok(),'Accept':A}
    if rng: h['Range']=f'bytes={rng}-'
    return op.open(U.Request(f'https://ghcr.io/v2/{R}/{p}',headers=h),timeout=60)
m=json.load(opn('manifests/dev-slim-5.9'))
if 'manifests' in m: m=json.load(opn('manifests/'+m['manifests'][0]['digest']))
json.dump([(i,l['size']) for i,l in enumerate(m['layers'])],open('sizes.json','w'))
stop=False
def guard():
    global stop
    while not stop:
        if shutil.disk_usage('/').free<9e9: print('DISK GUARD STOP',flush=True); os._exit(9)
        time.sleep(3)
threading.Thread(target=guard,daemon=True).start()
EX=open('exclude.txt').read().split('\n')
def run(i):
    l=m['layers'][i]; t0=time.time()
    cmd=['tar','-xf','-','-v','-C',D,'--strip-components=3','--no-same-owner','--wildcards','--exclude-from=exclude.txt','home/ue4/UnrealEngine/*']
    lst=open(f'x{i}.txt','w'); z=subprocess.Popen(['pigz','-dc'],stdin=subprocess.PIPE,stdout=subprocess.PIPE); p=subprocess.Popen(cmd,stdin=z.stdout,stdout=lst,stderr=open(f'e{i}.txt','w')); z.stdout.close()
    n=0;tries=0
    while n<l['size'] and tries<30:
        try:
            r=opn('blobs/'+l['digest'],n if n else None)
            if n and r.status!=206: raise Exception(f'no range {r.status}')
            while 1:
                b=r.read(1<<20)
                if not b: break
                z.stdin.write(b); n+=len(b)
        except BrokenPipeError: print(i,'pipe broke',flush=True); break
        except Exception as e: print(i,'retry',type(e).__name__,round(n/1e9,2),flush=True); time.sleep(3)
        tries+=1
    z.stdin.close(); z.wait(); rc=p.wait(); print(i,'rc',rc,'ok' if n==l['size'] else 'SHORT',round(time.time()-t0),'s',flush=True)
ids=[int(x) for x in sys.argv[1:]]
T=[threading.Thread(target=run,args=(i,)) for i in ids];[t.start() for t in T];[t.join() for t in T]; stop=True; print('ALL DONE',flush=True)
