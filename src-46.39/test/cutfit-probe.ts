declare const process: any;
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }), width: 0, height: 0 }) };
import { U_D3TA, U_D3TB, U_D3TC, U_D3TD } from '../src/render/d03Tex';
import { D03_TUNNELS } from '../src/world/d03Tunnels';
// 用 JS 照著色器算：沿真正中心線取點，橫向偏移 o，檢查有沒有被挖
function cut(x: number, y: number, z: number) {
  for (let i = 0; i < 4; i++) { const A = U_D3TA.value[i], B = U_D3TB.value[i], C = U_D3TC.value[i], D = U_D3TD.value[i];
    const rx = x - A.x, rz = z - A.y, al = rx * B.x + rz * B.y; if (al < -1.5 || al > B.z) continue;
    const lt = Math.abs(rz * B.x - rx * B.y - (C.w + al * (C.x + al * (C.y + al * C.z)))); if (lt > A.w + 0.45) continue;
    const dk = A.z + al * (D.x + al * D.y), q = Math.min(1, lt / A.w); if (y > dk - 0.6 && y < dk + B.w - B.w / 6 * q * q + 0.4) return true; }
  return false;
}
let miss = 0, tot = 0, worst = 0;
D03_TUNNELS.forEach((T) => { const P = T.pts, n = P.length / 3; for (const e of [0, 1]) for (let j = 0; j < (T.cut![e] + 10) / 10; j++) { const k = e ? n - 1 - j : j; const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1); const dx = P[b*3]-P[a*3], dz = P[b*3+1]-P[a*3+1], L = Math.hypot(dx,dz); 
  for (const o of [-18.4, -12, 0, 12, 18.4]) for (const h of [0.3, 10, 24]) { tot++; if (!cut(P[k*3] - dz/L*o, P[k*3+2] + h, P[k*3+1] + dx/L*o)) { miss++; } } } });
console.log('miss', miss, '/', tot); process.exit(0);
