import sys, time, json
from playwright.sync_api import sync_playwright
url=sys.argv[1]; T=float(sys.argv[2])
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    pg=b.new_page(viewport={'width':960,'height':600}); logs=[]
    pg.on('console', lambda m: logs.append(m.type+': '+m.text[:3000]))
    pg.on('response', lambda r: logs.append('404 '+r.url) if r.status==404 else None)
    pg.goto(url, timeout=120000); t0=time.time()
    while time.time()-t0<T: time.sleep(1)
    js="""(()=>{const w=window.__game.world, t=w.trees3, g=t.group; const m=g.children[0];
    const out={kids:g.children.length, gvis:g.visible, parent:!!g.parent, layers:g.layers.mask, m: m?{vis:m.visible,cnt:m.count,layers:m.layers.mask,bs:m.boundingSphere&&[m.boundingSphere.center.toArray().map(Math.round),m.boundingSphere.radius|0], mat:m.material.type, matvis:m.material.visible, side:m.material.side, tex:!!t.uTex.col.value, img:t.uTex.col.value&&[t.uTex.col.value.image.width,t.uTex.col.value.image.height,t.uTex.col.value.image.depth]}:null};
    const r=window.__game.renderer||window.__renderer; if(r){out.progs=r.info.programs.filter(p=>p.name&&1).length;}
    const e=m&&m.geometry.attributes; out.attrs=e&&Object.keys(e); const im=m&&m.instanceMatrix.array; out.first=im&&Array.from(im.slice(12,15)).map(Math.round); out.s=im&&im[0];
    out.cam=w.camera?w.camera.position.toArray().map(Math.round):null;
    return JSON.stringify(out)})()"""
    try: print(pg.evaluate(js))
    except Exception as e: print('ERR',e)
    pg.screenshot(path='/tmp/probe_a.png')
    pg.evaluate('window.__game.world.trees3.group.visible=true; window.__forceTrees=setInterval(()=>{window.__game.world.trees3.group.visible=true},5)')
    time.sleep(20); pg.screenshot(path='/tmp/probe_b.png'); print(pg.evaluate(js))
    b.close()
