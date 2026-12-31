// 第三關匯出：高架、橋、港口、地標的碰撞。畫出來的三角形落進 4 m 格子，記每格每一段的底和頂（橋下穿得過）；以及可以打倒的區（橋段、福容、龍騰）
import * as fs from 'fs';
import { DESTRUCT } from '../../../src/world/destruct';
const C = 4, GAP = 2.5;      // 上下離這麼近的面算同一段（公尺）
export const REGIONS = () => DESTRUCT.regions.filter((r) => !r.noClassify && r.name !== 'lovers');
/** 槽 + 2（網頁版 aDes.x）→ 區號 + 1（0＝不會倒） */
export function regionOf(aDes: number): number { if (aDes < 1.5) return 0; const s = Math.round(aDes) - 2, l = REGIONS(); for (let i = 0; i < l.length; i++) if (l[i].slot === s) return i + 1; return 0; }
export class Solid {
  m = new Map<number, number[]>();      // 格子 → [底, 頂, 區, …]
  constructor(public x0: number, public z0: number, public x1: number, public z1: number) {}
  /** 三角形（網頁座標） */
  tri(a: number[], b: number[], c: number[], reg: number) {
    const W = Math.floor((this.x1 - this.x0) / C), H = Math.floor((this.z1 - this.z0) / C);
    const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0], c[0]) - this.x0) / C)), i1 = Math.min(W - 1, Math.floor((Math.max(a[0], b[0], c[0]) - this.x0) / C)), j0 = Math.max(0, Math.floor((Math.min(a[2], b[2], c[2]) - this.z0) / C)), j1 = Math.min(H - 1, Math.floor((Math.max(a[2], b[2], c[2]) - this.z0) / C));
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      let P = [a, b, c]; const X = this.x0 + i * C, Z = this.z0 + j * C;
      for (const [k, v, s] of [[0, X, 1], [0, X + C, -1], [2, Z, 1], [2, Z + C, -1]]) {      // 裁到這一格
        const Q: number[][] = []; for (let e = 0; e < P.length; e++) { const p = P[e], q = P[(e + 1) % P.length], dp = (p[k] - v) * s, dq = (q[k] - v) * s; if (dp >= 0) Q.push(p); if ((dp >= 0) !== (dq >= 0)) { const f = dp / (dp - dq); Q.push([0, 1, 2].map((n) => p[n] + (q[n] - p[n]) * f)); } }
        P = Q; if (!P.length) break;
      }
      if (!P.length) continue;
      const lo = Math.min(...P.map((p) => p[1])), hi = Math.max(...P.map((p) => p[1])), key = j * W + i; let l = this.m.get(key); if (!l) this.m.set(key, (l = []));
      let nlo = lo, nhi = hi; for (let q = l.length - 3; q >= 0; q -= 3) if (l[q + 2] === reg && l[q] < nhi + GAP && l[q + 1] > nlo - GAP) { nlo = Math.min(nlo, l[q]); nhi = Math.max(nhi, l[q + 1]); l.splice(q, 3); }
      l.push(nlo, nhi, reg);
    }
  }
  /** 'S3C1'、起點 x、z、格距（double）、寬、高、段數、區數（int32）；每區 64 bytes（名稱 24、x0 z0 x1 z1 基準高 頂高 耐久 cx cz 半徑）；每列起點（int32，高 + 1）；每段 8 bytes：第幾行（uint16）、底、頂（int16，0.1 m）、區號 + 1（uint16） */
  save(file: string): string {
    const W = Math.floor((this.x1 - this.x0) / C), H = Math.floor((this.z1 - this.z0) / C), R = REGIONS(), keys = [...this.m.keys()].sort((a, b) => a - b); let n = 0; for (const k of keys) n += this.m.get(k)!.length / 3;
    const out = Buffer.alloc(44 + R.length * 64 + (H + 1) * 4 + n * 8); out.write('S3C1', 0, 'latin1'); [this.x0, this.z0, C].forEach((v, k) => out.writeDoubleLE(v, 4 + k * 8)); [W, H, n, R.length].forEach((v, k) => out.writeInt32LE(v, 28 + k * 4));
    R.forEach((r, i) => { const o = 44 + i * 64; out.write(r.name.slice(0, 23), o, 'latin1'); [...r.bb, r.floor, r.top, DESTRUCT.hp0[r.slot], r.cx, r.cz, r.r].forEach((v, k) => out.writeFloatLE(v, o + 24 + k * 4)); });
    const T = 44 + R.length * 64, S = T + (H + 1) * 4; let o = 0, row = 0;
    for (const k of keys) { const j = Math.floor(k / W), i = k - j * W; while (row <= j) out.writeInt32LE(o, T + row++ * 4); const l = this.m.get(k)!; for (let q = 0; q < l.length; q += 3, o++) { out.writeUInt16LE(i, S + o * 8); out.writeInt16LE(Math.floor(l[q] * 10), S + o * 8 + 2); out.writeInt16LE(Math.ceil(l[q + 1] * 10), S + o * 8 + 4); out.writeUInt16LE(l[q + 2], S + o * 8 + 6); } }
    while (row <= H) out.writeInt32LE(o, T + row++ * 4);
    fs.writeFileSync(file, out); return `碰撞 ${keys.length} 格、${n} 段、${R.length} 區（${[...new Set(R.map((r) => r.name.split(':')[0]))].join('、')}）、${(out.length / 1e6).toFixed(1)} MB`;
  }
}
