/**
 * UE5 移植：第三關的固定資料 → ue/Source/AzureRequiem/Sim/AzrD03Data.generated.h
 *   1. 隧道中心線（src/world/d03Tunnels.ts，含其他國道、快速道路的隧道）
 *   2. 地面與艦艇單位：直接跑網頁版的 d03Ground(0)（要真的地形、水面、建築資料，才會放在同樣的位置）
 * 用法：AZR_ASSETS=<素材包的 assets> node tools/ue/run-ts.mjs tools/ue/export-s3-data.ts
 *   素材包：共用資料夾 Azure_Requiem/雲端素材_一二三關/web_assets_1230.tar.gz（不進 repo；R2 只放遊戲安裝檔）
 */
import './stub-browser';
import * as fs from 'fs';
import { D03_TUNNELS } from '../../src/world/d03Tunnels';
import { PORTALS } from '../../src/world/guanyinPortals';
import { setTerrainMap, groundHeight, terrainHeight } from '../../src/world/terrain';
import '../../src/render/Buildings';
import { d03Ground } from '../../src/game/D03';
import { ISLANDS } from '../../src/world/terrain';

if (!process.env.AZR_ASSETS) { console.error('要設 AZR_ASSETS（真的地形和建築資料），不然單位會放錯位置'); process.exit(1); }
setTerrainMap('D03');
const s = JSON.stringify, L: string[] = ['// tools/ue/export-s3-data.ts 產生，不要手改：第三關的隧道中心線、地面與艦艇單位（網頁版 d03Tunnels.ts、D03.ts 的 d03Ground）', '#pragma once', '#include <vector>', '', 'namespace azr {', 'namespace sim {', '',
  '/** pts = [東 x, 南 z, 路面高] × n；w = 寬、h = 淨高；cut = 兩端挖開的長度 */', 'struct D03Tunnel { double w, h, cut0, cut1; std::vector<double> pts; };', '#ifdef _MSC_VER', '#pragma warning(push)', '#pragma warning(disable : 4883)      // 表太長，微軟編譯器不最佳化這個函式；只跑一次，沒關係', '#endif', 'inline const std::vector<D03Tunnel>& D03_TUNNELS() {', '  static const std::vector<D03Tunnel> v = {'];
for (const t of D03_TUNNELS) L.push(`    { ${t.w}, ${t.h}, ${t.cut?.[0] ?? 0}, ${t.cut?.[1] ?? 0}, {${t.pts.join(',')}} },`);
L.push('  };', '  return v;', '}', '#ifdef _MSC_VER', '#pragma warning(pop)', '#endif', '');
L.push('/** 觀音山隧道的四個洞口（src/world/guanyinPortals.ts 的 PORTALS） */', 'struct D03Portal { int bi, e; double F, s, top, s2, fill; bool north; };', 'inline const std::vector<D03Portal>& D03_PORTALS() {', '  static const std::vector<D03Portal> v = {');
for (const p of PORTALS) L.push(`    { ${p.bi}, ${p.e}, ${p.F}, ${p.s}, ${p.top}, ${p.s2}, ${p.fill}, ${p.north} },`);
L.push('  };', '  return v;', '}', '');
const g = d03Ground(0) as any[], count: Record<string, number> = {};
L.push('/** path：dir 0 = 不是艦艇；r 0 = 停泊（a = 船頭方向） */', 'struct D03Unit { const char* kind; const char* callsign; double x, y, z, yaw; bool city; double r, a; int dir; };', 'inline const std::vector<D03Unit>& D03_GROUND() {', '  static const std::vector<D03Unit> v = {');
for (const u of g) {
  const k = u.cityDef ? '城市防空' : u.kind; count[k] = (count[k] || 0) + 1;
  const p = u.path, x = p ? p.cx : u.pos.x, z = p ? p.cz : u.pos.z;
  L.push(`    { ${s(u.kind)}, ${s(u.callsign)}, ${x}, ${p ? 10 : u.pos.y}, ${z}, ${u.yaw}, ${!!u.cityDef}, ${p ? p.r : 0}, ${p ? p.a : 0}, ${p ? p.dir : 0} },`);
}
L.push('  };', '  return v;', '}', '', '} // namespace sim', '} // namespace azr', '');
fs.writeFileSync('ue/Source/AzureRequiem/Sim/AzrD03Data.generated.h', L.join('\n'));
console.log('單位', count);
const box = [-16128, -12096, 28224, 44352], out = (x: number, z: number) => x < box[0] || x > box[2] || z < box[1] || z > box[3];
for (const u of g) if (out(u.path?.cx ?? u.pos.x, u.path?.cz ?? u.pos.z)) console.log('範圍外', u.callsign, u.path);
for (const [n, x, z] of [['Hastur 起點', -30000, -26000], ['Hastur 第一個點', -2500, -1500], ['玩家起點', 11500, 8200], ['纏鬥中心', -1500, -2000], ['往南的中繼點', -600, 6500], ['會議中心', 16230, 26105]] as any) console.log(n, x, z, '地面', groundHeight(x, z).toFixed(1), '含建築', terrainHeight(x, z).toFixed(1), out(x, z) ? '範圍外' : '範圍內');
void ISLANDS;
