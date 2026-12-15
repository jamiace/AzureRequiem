import sys, time, json
from playwright.sync_api import sync_playwright
url=sys.argv[1]; T=float(sys.argv[2])
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    pg=b.new_page(viewport={'width':960,'height':600})
    pg.goto(url, timeout=120000); t0=time.time()
    while time.time()-t0<T: time.sleep(1)
    js="""(()=>{const g=window.__game, r=g.renderer, w=g.world; const out={};
    out.bad=r.info.programs.filter(p=>p.diagnostics&&!p.diagnostics.runnable).map(p=>({name:p.name, key:(p.cacheKey||'').slice(0,200), log:p.diagnostics.programLog.slice(0,400), vs:p.diagnostics.vertexShader.log.slice(0,300), fs:p.diagnostics.fragmentShader.log.slice(0,300)}));
    const pt=[]; w.scene.traverse(o=>{ if(o.isMesh && o.material && o.material.defines && o.material.defines.D03_MAT) pt.push([o.visible, o.parent&&o.parent.visible, o.name]); }); out.terr=pt.slice(0,6); out.nterr=pt.length;
    return JSON.stringify(out)})()"""
    pg.screenshot(path='/tmp/p2a.png'); print(pg.evaluate(js))
    pg.evaluate('setInterval(()=>{window.__game.world.trees3.group.visible=false},5)'); time.sleep(15); pg.screenshot(path='/tmp/p2b.png')
    b.close()
