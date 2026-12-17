// 雲的時間累積著色器（CloudsResolveMaterial）在 Windows Chrome（ANGLE→D3D）冷編譯要 100～300 秒、第一格又同步重編一次：
//   這支在 ?cloudview=1 的頁面（已經進入飛行之後）用 CDP evaluate 或主控台執行，回傳各版本的編譯秒數。
//   做法：從遊戲取出 resolve 實際的著色器原始碼，在另一個 WebGL2 畫布上同時連結幾個改過的版本（各加隨機常數避開 D3D 快取），量各自背景編完的秒數。
//   版本：base 原樣／noVar9 不用 9 點變異裁切／noNaN 不檢查 NaN／noSmooth 不做邊緣平滑升頻／unrollGCF 手動展開 getClosestFragment 的迴圈。
//   只是量測，不改遊戲；整支約等最慢那個版本編完（幾分鐘）。
(async () => {
  const R = window.__game.renderer, g0 = R.getContext();
  const pr = (R.info.programs || []).find((p) => p.name === 'CloudsResolveMaterial');
  if (!pr) return JSON.stringify({ err: 'no CloudsResolveMaterial program (先進入飛行)' });
  let vs = '', fs = '';
  for (const s of g0.getAttachedShaders(pr.program)) { if (g0.getShaderParameter(s, g0.SHADER_TYPE) === g0.VERTEX_SHADER) vs = g0.getShaderSource(s); else fs = g0.getShaderSource(s); }
  // 每個版本在 main() 最後加一個隨機常數（D3D 的快取以 HLSL 原文為鍵，只加註解會被丟掉、命中快取），全部同時連結（ANGLE 會平行編），量到各自完成的秒數
  const unrollGCF = (src) => src.replace(/#pragma unroll_loop_start\s*for \(int i = 0; i < 9; \+\+i\) \{([\s\S]*?)\}\s*#pragma unroll_loop_end/, (m, body) => [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => body.replace(/neighborOffsets\[i\]/g, 'neighborOffsets[' + i + ']')).join('\n'));
  const variants = {
    base: fs,
    noVar9: fs.replace(/#define VARIANCE_9_SAMPLES.*\n/, ''),
    noNaN: fs.replace(/vec4 nkSafe\(vec4 v\) \{[^\n]*\}/, 'vec4 nkSafe(vec4 v) { return v; }'),
    noSmooth: fs.replace(/vec4 nkSmoothLow\(const ivec2 coord\) \{/, 'vec4 nkSmoothLow(const ivec2 coord) { if (true) return texelFetch(colorBuffer, coord / 4, 0);'),
  };
  const cv = document.createElement('canvas'); cv.width = cv.height = 8;
  const gl = cv.getContext('webgl2'); const khr = gl.getExtension('KHR_parallel_shader_compile');
  const out = { srcLen: fs.length, khr: !!khr, unrollApplied: variants.unrollGCF !== fs };
  const salt = (src) => { const k = (Math.random() * 1e6).toFixed(0); const at = src.lastIndexOf('}'); return src.slice(0, at) + `  outputColor.a += 1e-30 * float(${k});\n` + src.slice(at); };
  const t0 = performance.now(), jobs = [];
  for (const [k, src] of Object.entries(variants)) {
    const v = gl.createShader(gl.VERTEX_SHADER); gl.shaderSource(v, vs); gl.compileShader(v);
    const f = gl.createShader(gl.FRAGMENT_SHADER); gl.shaderSource(f, salt(src)); gl.compileShader(f);
    const p = gl.createProgram(); gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
    jobs.push({ k, p, same: src === fs && k !== 'base' });
  }
  while (jobs.some((j) => !j.t)) {
    for (const j of jobs) if (!j.t && (!khr || gl.getProgramParameter(j.p, 0x91B1))) { j.t = +((performance.now() - t0) / 1000).toFixed(1); console.info('[resolve bench]', j.k, j.t); }
    await new Promise((r) => setTimeout(r, 200));
  }
  // 47.07 實測：連結只要約 1 秒，卡住的 150 秒在第一次畫（推測是顯示卡驅動把 D3D 位元碼編成 GPU 程式）。每個版本依序畫一次 8×8（RGBA16F），量同步卡住的秒數
  gl.getExtension('EXT_color_buffer_float');
  const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  const tx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tx); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, 8, 8);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tx, 0); gl.viewport(0, 0, 8, 8);
  for (const j of jobs) {
    const d0 = performance.now(); gl.useProgram(j.p); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, new Float32Array(4));
    j.draw = +((performance.now() - d0) / 1000).toFixed(1); console.info('[resolve bench] draw', j.k, j.draw);
  }
  for (const j of jobs) out[j.k] = { draw: j.draw, sec: j.t, ok: gl.getProgramParameter(j.p, gl.LINK_STATUS), unchanged: j.same, log: (gl.getProgramInfoLog(j.p) || '').slice(0, 160) };
  return JSON.stringify(out);
})();
