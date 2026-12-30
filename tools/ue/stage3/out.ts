// 第三關匯出：網格檔（.s3m）的寫法。座標換成 UE（X＝北＝−z、Y＝東＝x、Z＝高，公分，相對於塊的中心），三角形順序照法線對齊
//   檔案：'S3M1'、頂點數、三角形數（int32）；位置 f32×3、法線 f32×3、UV0、UV1、UV2 各 f32×2、顏色 u8×4；索引 u32×3
//   顏色存成 sRGB 編碼（材質裡再解回線性），a 直接存
import * as fs from 'fs';
const enc = (v: number) => { v = Math.min(1, Math.max(0, v)); return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)); };
export class Buf {
  a: Float32Array; n = 0;
  constructor(cap = 4096) { this.a = new Float32Array(cap); }
  put(v: number[]) { if (this.n + v.length > this.a.length) { const b = new Float32Array(this.a.length * 2); b.set(this.a); this.a = b; } for (const x of v) this.a[this.n++] = x; }
}
export class Mesh {
  v = new Buf(); tri: number[] = []; nv = 0;      // v：每頂點 16 個數：pos3 nor3 uv6 rgba4
  /** 地面用：網頁座標 (x, z) → UV0（航照位置）；vert 的 uv 給空的才會用 */
  uvOf?: (x: number, z: number) => number[];
  constructor(public cx: number, public cz: number) {}
  /** 網頁座標的一個頂點 */
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, uv: number[], r = 1, g = 1, b = 1, a = 0): number {
    if (!uv.length && this.uvOf) uv = this.uvOf(x, z);
    this.v.put([x, y, z, nx, ny, nz, uv[0] || 0, uv[1] || 0, uv[2] || 0, uv[3] || 0, uv[4] || 0, uv[5] || 0, r, g, b, a]); return this.nv++;
  }
  face(a: number, b: number, c: number) {
    const V = this.v.a, A = a * 16, B = b * 16, C = c * 16;
    const ux = V[B] - V[A], uy = V[B + 1] - V[A + 1], uz = V[B + 2] - V[A + 2], wx = V[C] - V[A], wy = V[C + 1] - V[A + 1], wz = V[C + 2] - V[A + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    if (nx * nx + ny * ny + nz * nz < 1e-12) return;      // 沒有面積
    const d = nx * (V[A + 3] + V[B + 3] + V[C + 3]) + ny * (V[A + 4] + V[B + 4] + V[C + 4]) + nz * (V[A + 5] + V[B + 5] + V[C + 5]);
    if (d >= 0) this.tri.push(a, b, c); else this.tri.push(a, c, b);
  }
  save(file: string) {
    const n = this.nv, m = this.tri.length / 3, b = Buffer.alloc(12 + n * (24 + 24 + 4) + m * 12), V = this.v.a;
    b.write('S3M1', 0, 'latin1'); b.writeInt32LE(n, 4); b.writeInt32LE(m, 8);
    const f = new Float32Array(n * 12), c = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      const o = i * 16;
      f[i * 3] = -(V[o + 2] - this.cz) * 100; f[i * 3 + 1] = (V[o] - this.cx) * 100; f[i * 3 + 2] = V[o + 1] * 100;
      f[n * 3 + i * 3] = -V[o + 5]; f[n * 3 + i * 3 + 1] = V[o + 3]; f[n * 3 + i * 3 + 2] = V[o + 4];
      for (let k = 0; k < 3; k++) { f[n * (6 + k * 2) + i * 2] = V[o + 6 + k * 2]; f[n * (6 + k * 2) + i * 2 + 1] = V[o + 7 + k * 2]; }
      c[i * 4] = enc(V[o + 12]); c[i * 4 + 1] = enc(V[o + 13]); c[i * 4 + 2] = enc(V[o + 14]); c[i * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0, V[o + 15])));
    }
    Buffer.from(f.buffer).copy(b, 12); Buffer.from(c.buffer).copy(b, 12 + n * 48); Buffer.from(new Uint32Array(this.tri).buffer).copy(b, 12 + n * 52);
    fs.writeFileSync(file, b); return { nv: n, nt: m };
  }
}
