// 雲的時間累積著色器（CloudsResolveMaterial）在 Windows Chrome（ANGLE→D3D）冷編譯要 100～300 秒、第一格又同步重編一次：
//   這支在 ?cloudview=1 的頁面（已經進入飛行之後）用 CDP evaluate 或主控台執行，回傳各版本的編譯秒數。
//   做法：從遊戲的 WebGL 取出 resolve 實際的頂點／像素著色器原始碼，在另一個 WebGL2 畫布上編譯幾個改過的版本（每版加獨一無二的註解，避開快取）：
//     link：連結到 KHR 回報完成的秒數（背景編譯）
//     draw1／draw2：連結完成後，第一次畫到「1 個輸出」／「2 個輸出（RGBA16F＋R16F）」畫面那一下同步卡住的秒數
//   版本：base＝原樣；noNaN＝nkSafe 改成直接回傳（不檢查 NaN）；noSmooth＝邊緣平滑升頻關掉（nkSmoothLow 回傳單格值）
//   回傳 JSON；整支跑完約 10～20 分鐘（每版要等 D3D 編完）。只是量測，不改遊戲。
(async () => {
  const R = window.__game.renderer, g0 = R.getContext();
  const pr = (R.info.programs || []).find((p) => p.name === 'CloudsResolveMaterial');
  if (!pr) return JSON.stringify({ err: 'no CloudsResolveMaterial program (先進入飛行)' });
  let vs = '', fs = '';
  for (const s of g0.getAttachedShaders(pr.program)) { if (g0.getShaderParameter(s, g0.SHADER_TYPE) === g0.VERTEX_SHADER) vs = g0.getShaderSource(s); else fs = g0.getShaderSource(s); }
  const variants = {
    base: fs,
    noNaN: fs.replace(/vec4 nkSafe\(vec4 v\) \{[^\n]*\}/, 'vec4 nkSafe(vec4 v) { return v; }'),
    noSmooth: fs.replace(/vec4 nkSmoothLow\(const ivec2 coord\) \{/, 'vec4 nkSmoothLow(const ivec2 coord) { if (true) return texelFetch(colorBuffer, coord / 4, 0);'),
  };
  const cv = document.createElement('canvas'); cv.width = cv.height = 8;
  const gl = cv.getContext('webgl2'); gl.getExtension('EXT_color_buffer_float');
  const khr = gl.getExtension('KHR_parallel_shader_compile');
  const tag = (src, k) => src.replace(/\n/, `\n// bench ${k} ${Date.now()} ${Math.random()}\n`);
  const fbo = (n) => {
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); const bufs = [];
    for (let i = 0; i < n; i++) { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, i ? gl.R16F : gl.RGBA16F, 8, 8); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0); bufs.push(gl.COLOR_ATTACHMENT0 + i); }
    gl.drawBuffers(bufs); return f;
  };
  const out = { sameSrcLen: fs.length, khr: !!khr };
  for (const [k, src] of Object.entries(variants)) {
    for (const n of [1, 2]) {
      const t0 = performance.now();
      const v = gl.createShader(gl.VERTEX_SHADER); gl.shaderSource(v, tag(vs, k + n)); gl.compileShader(v);
      const f = gl.createShader(gl.FRAGMENT_SHADER); gl.shaderSource(f, tag(src, k + n)); gl.compileShader(f);
      const p = gl.createProgram(); gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
      if (khr) while (!gl.getProgramParameter(p, 0x91B1)) await new Promise((r) => setTimeout(r, 50));
      const ok = gl.getProgramParameter(p, gl.LINK_STATUS); const tLink = performance.now();
      gl.useProgram(p); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo(n)); gl.viewport(0, 0, 8, 8);
      gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, new Float32Array(4));
      const tDraw = performance.now();
      out[k + '_out' + n] = { ok, link: +((tLink - t0) / 1000).toFixed(1), draw: +((tDraw - tLink) / 1000).toFixed(1), log: (gl.getProgramInfoLog(p) || '').slice(0, 200) };
      console.info('[resolve bench]', k, n, JSON.stringify(out[k + '_out' + n]));
    }
  }
  return JSON.stringify(out);
})();
