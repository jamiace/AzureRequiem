"""46.55：讀分區規劃（D:/Azure_Requiem/_review/tiers/data：plan_grid、land_frac、zones.geojson），給各工具共用。"""
import os, json, math
import numpy as np
D = os.environ.get('AZR_PLAN', 'D:/Azure_Requiem/_review/tiers/data')
META = json.load(open(D + '/grid_meta.json', encoding='utf8'))
N = META['shape'][0]; G = META['cell_game_m']; X0, Z0 = META['origin_game']
_grid = None; _land = None
def grid():
    global _grid
    if _grid is None: _grid = np.load(D + '/plan_grid.npy')
    return _grid
def land():
    global _land
    if _land is None: _land = np.load(D + '/land_frac.npy') > 0.5
    return _land
def zones():
    return json.load(open(D + '/zones.geojson', encoding='utf8'))['features']
def idx(x0, z0, x1, z1):
    """遊戲座標範圍 → 網格列、欄切片（格中心落在範圍內）"""
    c0 = max(0, math.ceil((x0 - X0) / G - 0.5)); c1 = min(N, math.ceil((x1 - X0) / G - 0.5))
    r0 = max(0, math.ceil((z0 - Z0) / G - 0.5)); r1 = min(N, math.ceil((z1 - Z0) / G - 0.5))
    return slice(r0, r1), slice(c0, c1)
DETAIL = {  # 細部區：x0, z0, 每塊, 欄, 列（src/world/d03*.ts）
    'shimen': (-37376, 74752, 2048, 11, 6), 'keelung': (64800, 2048, 2048, 7, 9),
    'feitsui': (27136, 51200, 2048, 8, 6), 'hsinchu': (-91136, 76800, 2048, 9, 9)}
def in_detail(x, z):
    for k, (a, b, t, nx, nz) in DETAIL.items():
        if a <= x < a + t * nx and b <= z < b + t * nz: return k
    return None
