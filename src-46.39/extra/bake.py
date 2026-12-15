import base64, json, sys, time
from playwright.sync_api import sync_playwright
models = sys.argv[1:]
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    pg = b.new_page(); pg.on('console', lambda m: print('console', m.text[:200]))
    pg.set_default_timeout(1800000); pg.goto('http://localhost:8010/index.html'); pg.wait_for_function('window.ready')
    meta = {}
    for m in models:
        t0 = time.time()
        r = pg.evaluate(f"bake('proc:{m}')" if m in ('betel_palm', 'bamboo') else f"bake('models/{m}/{m}_1k.gltf')")
        for k in ('col', 'nor'):
            open(f'out_{m}_{k}.png', 'wb').write(base64.b64decode(r[k].split(',')[1]))
        meta[m] = {k: r[k] for k in ('H', 'R', 'half', 'tris')}
        print(m, meta[m], round(time.time() - t0), 's', flush=True)
    old = json.load(open('meta_all.json')); old.update(meta); json.dump(old, open('meta_all.json', 'w'), indent=1)
    b.close()
