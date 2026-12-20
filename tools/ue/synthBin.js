// 合成的地形資料檔（雲端沒有 assets/terrain/*.bin）：依檔名決定種子，用 mulberry32 產生 8 MiB 的 uint16（小端序）。
//   高度 = 值 × 0.1 + z0（z0 = -100）→ 約 -40 m～+340 m，海陸混雜，讓取樣、視線、海岸線等運算都會走到。
//   tools/ue/run-ts.mjs 把它當成 assets/**/*.bin 的替身；匯出程式另外把同一份位元組寫到檔案給 C++ 讀。
function synthBin(name) {
  let seed = 0; for (let i = 0; i < name.length; i++) seed = (Math.imul(seed, 31) + name.charCodeAt(i)) | 0;
  let a = seed >>> 0;
  const rnd = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const n = 4 << 20, u = new Uint8Array(n * 2);
  for (let i = 0; i < n; i++) { const v = 600 + ((rnd() * 4000) | 0); u[i * 2] = v & 255; u[i * 2 + 1] = v >> 8; }
  return u;
}
