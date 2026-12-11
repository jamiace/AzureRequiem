// 46.55（導演：七條主要道路要全程接好）：國道1、3、5號（含雪山隧道）、台9線北宜公路、台2甲陽金公路、台64線、台61線的「畫出來的路面」檢查。
//   參考中心線：OpenStreetMap 的 route relation（osm_main_roads.py → ref.json），只用來判斷遊戲裡哪幾段路屬於這條路、哪裡沒畫。
//   遊戲畫的東西（和遊戲用同一份資料、同一套高度算法）：
//     S 高架／橋（d03_struct.bin 的 lines，Viaducts.line）、G 地面立體路面（d03_broads 本體、d03_oroads 外圈，OuterRoads.build）、
//     T 隧道（D03_TUNNELS，含大條隧道）、A 隧道洞口引道（D03_TUNNELS_BIG 的 ap）、P 畫在地形上的路（roads.png 高精緻範圍）。
//   本體地形網格（d03GroundY）照 WorldView 建地形塊的算法重算（海岸修正、淺點壓深、翡翠細部區壓低、高架底下壓平）。
//   斷點：屬於這條路的每一段的端點 E：
//     - 頭尾相接（3 m 內有另一段的端點）：水平差 > 0.5 m 或路面高差 > 0.3 m
//     - 端點落在另一段路面上（重疊交棒）：最接近的那段高差 > 0.3 m 而且這一端凸出在上面（埋在下面看不到的不算）
//     - 接畫在地形上的路：這一端比地面高 0.3 m 以上
//     - 30 m 內只有另一段的端點（沒接上）：算斷點（水平差 = 兩端距離）
//     - 高架線內部「貼地段 ↔ 架高段」的交界高差 > 0.3 m
//   缺口：沿參考中心線每 4 m 一點，附近沒有任何畫出來的路面（含畫在地形上的路），連續 16 m 以上。外圈隧道（沒有隧道模型）另外標示。
//   蓋住：地面立體路面比畫出來的地形低 0.5 m 以上、連續 24 m 以上。
//   用法（esbuild 打包後 node 執行）：node audit.cjs REF_JSON OUT_DIR
//     環境變數 AZR_BASELINE=1：路面高改用修改前（46.54）的算法（量「修改前」的斷點數；資料檔要放原本的）。
declare const process: any;
import * as fs from 'fs';
import { setupModel } from './roadModel';
import { analyzeRoads } from './analyze';
const [refPath, outDir] = process.argv.slice(2);

// ------------------------------------------------------------ 主程式
async function main() {
  await setupModel();
  const { report, txt } = analyzeRoads(JSON.parse(fs.readFileSync(refPath, 'utf8')));
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outDir + '/main_roads_audit.json', JSON.stringify(report, null, 1));
  fs.writeFileSync(outDir + '/main_roads_audit.txt', txt.join('\n') + '\n');
  console.log('\n' + Object.entries(report.roads).map(([k, v]: any) => `${k}: 斷點 ${v.breakpoints}、缺口 ${v.gaps}、蓋住 ${v.buried}、沒接端點 ${v.danglingEnds}`).join('\n'));
}
main().catch((e) => { console.error(e); process.exit(1); });
