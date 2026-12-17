// 雲的時間累積（CloudsResolveMaterial）第一次畫要卡 150～187 秒：在遊戲本身的繪製器與實際的 resolve 畫面上重現並分項量測。
//   在 ?cloudview=1 已進入飛行的頁面用 CDP evaluate（await 回傳值）執行。每個版本 = resolve 材質的複本，main() 最後加一個會進輸出的隨機值（避開各層快取），
//   用遊戲的 renderer 畫一次到 resolveRenderTarget，量「這一次 render＋讀回一個像素」同步卡住的秒數。每版可能卡幾分鐘，依序跑。只是量測，不改遊戲。
//   版本：base 原樣／noVar9 不用 9 點變異裁切／noNaN 不檢查 NaN／noSmooth 不做邊緣平滑升頻
(async () => {
  const G = window.__game, R = G.renderer;
  const cp = G.vol && G.vol.clouds && G.vol.clouds.cloudsPass;
  if (!cp) return JSON.stringify({ err: 'no cloudsPass' });
  const base = cp.resolveMaterial, rt = cp.resolveRenderTarget;
  // 用 resolvePass 自己的全螢幕三角形與場景：換材質畫一次，畫完換回
  const pass = cp.resolvePass;
  const fs0 = base.fragmentShader;
  const salt = (src) => { const k = 0.5 + Math.random(); const at = src.lastIndexOf('}'); return src.slice(0, at) + `  outputColor.a *= ${k.toFixed(6)};\n` + src.slice(at); };
  const variants = {
    base: fs0,
    noVar9: fs0,      // define 另外處理
    noNaN: fs0.replace(/vec4 nkSafe\(vec4 v\) \{[^\n]*\}/, 'vec4 nkSafe(vec4 v) { return v; }'),
    noSmooth: fs0.replace(/vec4 nkSmoothLow\(const ivec2 coord\) \{/, 'vec4 nkSmoothLow(const ivec2 coord) { if (true) return texelFetch(colorBuffer, coord / 4, 0);'),
  };
  const out = { size: [rt.width, rt.height], hasFsMat: 'fullscreenMaterial' in pass };
  const gl = R.getContext();
  for (const [k, src] of Object.entries(variants)) {
    const m = base.clone(); m.uniforms = base.uniforms; m.fragmentShader = salt(src);
    m.defines = { ...(base.defines || {}) }; if (k === 'noVar9') delete m.defines.VARIANCE_9_SAMPLES;
    m.needsUpdate = true;
    const prev = pass.fullscreenMaterial;
    const t0 = performance.now();
    try {
      pass.fullscreenMaterial = m;
      pass.render(R, null, rt);
      gl.finish();
    } catch (e) { out[k + '_err'] = String(e); }
    finally { pass.fullscreenMaterial = prev; }
    out[k] = +((performance.now() - t0) / 1000).toFixed(1);
    console.info('[resolve bench game]', k, out[k]);
    m.dispose();
  }
  return JSON.stringify(out);
})();
