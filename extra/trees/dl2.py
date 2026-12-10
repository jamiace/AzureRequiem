import json, os, urllib.request
H = {'User-Agent': 'Mozilla/5.0 (AzureRequiem asset bake)'}
for m in ['island_tree_03', 'fir_tree_01', 'searsia_lucida', 'pine_tree_01']:
    d = json.load(urllib.request.urlopen(urllib.request.Request(f'https://api.polyhaven.com/files/{m}', headers=H)))
    g = d['gltf']['1k']['gltf']; base = os.path.join('/home/claude/trees', m); os.makedirs(base, exist_ok=True)
    for rel, v in [(os.path.basename(g['url']), g)] + list(g.get('include', {}).items()):
        p = os.path.join(base, rel); os.makedirs(os.path.dirname(p), exist_ok=True)
        if not os.path.exists(p): open(p, 'wb').write(urllib.request.urlopen(urllib.request.Request(v['url'], headers=H)).read())
    print('done', m, sum(os.path.getsize(os.path.join(dp,f)) for dp,_,fs in os.walk(base) for f in fs)//1e6, 'MB', flush=True)
