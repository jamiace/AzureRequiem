/**
 * 46.48（記憶體）：建網格時用的浮點數累加器，取代 number[]。
 *   number[] 每個數字佔 8 bytes、長大時整份複製，建完變成大量等待回收的垃圾（進關時 JS heap 衝高的主因之一，回收時也會卡）。
 *   這裡直接存 Float32（最後本來就轉成 Float32BufferAttribute，數值完全相同），done() 交出剛好長度的陣列。
 */
export class F32 {
  private a: Float32Array;
  length = 0;
  constructor(cap = 4096) { this.a = new Float32Array(cap); }
  push(...v: number[]): number {
    const n = this.length + v.length;
    if (n > this.a.length) { let c = this.a.length * 2; while (c < n) c *= 2; const b = new Float32Array(c); b.set(this.a.subarray(0, this.length)); this.a = b; }
    const a = this.a; let k = this.length;
    for (let i = 0; i < v.length; i++) a[k++] = v[i];
    this.length = k; return k;
  }
  /** 交出剛好長度的 Float32Array（之後不要再 push）。用 subarray 不另外複製：這些網格上傳顯示卡後整份釋放，多出來的容量只留到那時 */
  done(): Float32Array { const r = this.a.subarray(0, this.length); this.a = new Float32Array(0); this.length = 0; return r; }
}
