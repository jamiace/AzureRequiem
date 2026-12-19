// 診斷（第二關雲海遠邊亮帶，12-19）：在遊戲主控台貼上整段執行，讀「雲緩衝」逐列平均，回傳 CSV 文字。
//   列號換成畫面（canvas 繪圖緩衝）的列號，欄位取畫面 x 100～240（和 rows_280_400.csv 同一段）。
//   配 ?cldbg=6 時三欄是：雲距離／300 km、雲取樣高度／10 km、alpha；不帶 cldbg 時是雲緩衝的 r,g,b（線性亮度，已含雲前空氣），另附 alpha。
//   用法：先固定雲（vol.clouds.localWeatherVelocity.set(0,0); vol.clouds.localWeatherOffset.set(x,0)），等 3 秒，再執行。
(() => {
  const v = (window.__game && window.__game.vol) || window.__vol, r = v.renderer, c = v.clouds.cloudsPass;
  const rt = c.historyRenderTarget || c.resolveRenderTarget || c.currentRenderTarget;
  const w = rt.width, h = rt.height, buf = new Uint16Array(w * h * 4); r.readRenderTargetPixels(rt, 0, 0, w, h, buf);
  const f = (x) => { const s = (x & 0x8000) ? -1 : 1, e = (x >> 10) & 31, m = x & 1023; return e === 0 ? s * m * 2 ** -24 : e === 31 ? NaN : s * (1 + m / 1024) * 2 ** (e - 15); };
  const W = r.domElement.width, H = r.domElement.height;
  const x0 = Math.floor(w * 100 / W), x1 = Math.floor(w * 240 / W);
  const out = ['canvas ' + W + 'x' + H + ' cloudRT ' + w + 'x' + h, 'row,c0,c1,c2,alpha'];
  for (let Y = 280; Y <= 400; Y++) {
    const y = Math.min(h - 1, Math.floor(Y * h / H)), a = [0, 0, 0, 0];
    for (let x = x0; x < x1; x++) { const i = ((h - 1 - y) * w + x) * 4; for (let k = 0; k < 4; k++) a[k] += f(buf[i + k]); }
    out.push(Y + ',' + a.map((t) => (t / (x1 - x0)).toFixed(5)).join(','));
  }
  return out.join('\n');
})()
