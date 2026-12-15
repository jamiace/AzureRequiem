import sys, time, json
from playwright.sync_api import sync_playwright
url=sys.argv[1]; out=sys.argv[2]; times=[float(t) for t in sys.argv[3].split(',')]; W=int(sys.argv[4]); H=int(sys.argv[5])
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--autoplay-policy=no-user-gesture-required'])
    pg=b.new_page(viewport={'width':W,'height':H}); logs=[]
    pg.on('console', lambda m: logs.append(m.type+': '+m.text[:1500]))
    pg.goto(url, timeout=120000); t0=time.time()
    for i,t in enumerate(times):
        while time.time()-t0<t: time.sleep(0.5)
        pg.screenshot(path=f'{out}_{i}.png', timeout=150000)
        try: info=pg.evaluate("(()=>{const w=window.__game&&window.__game.world; if(!w) return 'noworld'; return JSON.stringify({trees:w.trees3?w.trees3.count():-1, ready:w.trees3?w.trees3.ready:null, city:w.city?w.city.count():-1, port:w.port3?w.port3.counts:null, d3:w.uD3.value.x})})()")
        except Exception as e: info=str(e)[:200]
        print('shot',i,round(time.time()-t0),info,flush=True)
    open(out+'_log.txt','w').write('\n'.join(logs))
    b.close()
