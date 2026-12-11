/**
 * 46.51（導演：記憶體優先；heap snapshot：街道遮罩的 Set 一個就 160 MB）：8 m 格子的遮罩改成分塊位元圖。
 *   256 × 256 格一塊（8 KB），只建有標記的塊；查詢一次 Map 取塊＋一個位元。
 */
export class CellMask {
  private t = new Map<number, Uint8Array>();
  constructor(readonly G: number) {}
  add(a: number, b: number) {
    const k = ((a >> 8) + 32768) * 65536 + ((b >> 8) + 32768); let m = this.t.get(k);
    if (!m) this.t.set(k, (m = new Uint8Array(8192)));
    const i = ((b & 255) << 8) | (a & 255); m[i >> 3] |= 1 << (i & 7);
  }
  hasCell(a: number, b: number): boolean {
    const m = this.t.get(((a >> 8) + 32768) * 65536 + ((b >> 8) + 32768)); if (!m) return false;
    const i = ((b & 255) << 8) | (a & 255); return (m[i >> 3] & (1 << (i & 7))) !== 0;
  }
  has(x: number, z: number): boolean { return this.hasCell(Math.floor(x / this.G), Math.floor(z / this.G)); }
  get bytes() { return this.t.size * 8192; }
}
