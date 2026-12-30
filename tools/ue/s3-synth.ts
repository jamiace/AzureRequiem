/** 第三關規則比對共用：合成的地形、合成的城市（export-s3.ts、playthrough/hastur_duel.ts 用同一份）。C++ 的 s3_parity_test.cpp 是同一條算式 */
import { mulberry32 } from '../../src/core/math';
import { setTerrainMap, groundHeight } from '../../src/world/terrain';
import { s3Index } from '../../src/render/Buildings';
import { DESTRUCT } from '../../src/world/destruct';
import { M3_CENTER } from '../../src/game/m3Geo';

// ---- 合成的地形（s3_parity_test.cpp 的 s3Height 同一條算式，只用加減乘除）：西北是海，東南是平原；觀音山蓋住隧道，城市旁邊再一座山
const hill = (x: number, z: number, cx: number, cz: number, R: number, H: number) => { const u = 1 - ((x - cx) * (x - cx) + (z - cz) * (z - cz)) / (R * R); return u > 0 ? H * u * u : 0; };
(globalThis as any).__s3Height = (x: number, z: number) => Math.max(Math.min(37, Math.max(-60, (0.6 * x + 0.8 * z - 9000) / 60)), hill(x, z, 400, 13000, 3500, 1100), hill(x, z, 23000, 21000, 3000, 520));
// ---- 合成的城市：會議中心周圍和往會議中心的路上，一格 90 m 一棟（平行四邊形或 L 形，高 8～120 m）
(globalThis as any).__s3Struct = (() => { let S: any; return () => {
  if (S) return S;
  const rnd = mulberry32(77), pts: number[] = [], st: number[] = [], ct: number[] = [], base: number[] = [], h: number[] = [];
  const add = (x: number, z: number) => {
    const w = 12 + rnd() * 24, d = 12 + rnd() * 24, k = (rnd() - 0.5) * 14, tall = rnd(); st.push(pts.length / 2);
    const P = rnd() < 0.25 ? [[-w, -d], [w, -d], [w, 0], [0, 0], [0, d], [-w, d]] : [[-w - k, -d], [w - k, -d], [w + k, d], [-w + k, d]];
    for (const [a, b] of P) pts.push(x + a, z + b);
    ct.push(P.length); base.push(groundHeight(x, z) - 1); h.push((tall < 0.8 ? 8 + rnd() * 24 : 30 + rnd() * 90) * 2);
  };
  for (let i = -34; i <= 34; i++) for (let j = -34; j <= 34; j++) { const x = M3_CENTER.x + i * 90 + (rnd() - 0.5) * 20, z = M3_CENTER.z + j * 90 + (rnd() - 0.5) * 20; if (Math.max(Math.abs(x - M3_CENTER.x), Math.abs(z - M3_CENTER.z)) > 260 && rnd() < 0.85) add(x, z); }
  for (let i = 0; i < 1500; i++) { const t = rnd(); add(3500 + t * 10000 + (rnd() - 0.5) * 3000, 15500 + t * 8000 + (rnd() - 0.5) * 3000); }
  const n = st.length;
  return (S = { bStart: Int32Array.from(st), bCount: Int32Array.from(ct), bBase: Float32Array.from(base), bH: Float32Array.from(h), bKind: new Uint8Array(n), bSeed: new Float32Array(n), bPts: Float32Array.from(pts), lines: [] });
}; })();
setTerrainMap('D03');
export const IX = s3Index(), SLOT = () => DESTRUCT.bSlot!, keep: number[] = [];
for (let i = 0; i < IX.S.bCount.length; i++) if (!IX.skip[i]) keep.push(i);
export const at = new Map(keep.map((b, i) => [b, i]));
