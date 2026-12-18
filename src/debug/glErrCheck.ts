/**
 * 12-18 診斷 ?glerr=1：ROG 的 GPU log 每次都被 glCopyTexSubImage2D 錯誤灌滿（offset overflow，到 Too many GL errors）。
 *   遊戲裡呼叫它的只有三處（PostFX 後製複製畫面、VolumetricSky 機身雲霧取色 8×8、雲後清晰機體底圖），從程式看不出是哪一處。
 *   開這個開關時，每次 copyTexSubImage2D 之後同步讀一次 getError（會等顯示卡，只供診斷；FPS 不能當數據），
 *   出錯就印出參數、畫面緩衝大小、目前綁的貼圖大小與呼叫來源（前 8 次）。沒加開關時完全不包裝。
 */
const ON = typeof location !== 'undefined' && /[?&]glerr=1(?:&|$)/.test(location.search);
if (ON && typeof window !== 'undefined') {
  let n = 0;
  const sizes = new WeakMap<object, string>();
  for (const C of [(window as any).WebGL2RenderingContext, (window as any).WebGLRenderingContext]) {
    const P = C && C.prototype; if (!P || P.__azrGlErr) continue; P.__azrGlErr = true;
    // 記下每張貼圖配置的大小（texStorage2D／texImage2D 第 0 層），出錯時才知道目的貼圖實際多大
    const bound = new WeakMap<object, object | null>();
    const oBind = P.bindTexture; P.bindTexture = function (this: any, t: number, tex: any) { if (t === 0x0DE1) bound.set(this, tex); return oBind.call(this, t, tex); };
    const oSt = P.texStorage2D; if (oSt) P.texStorage2D = function (this: any, ...a: any[]) { const tx = bound.get(this); if (tx && a[0] === 0x0DE1) sizes.set(tx, `storage ${a[3]}x${a[4]} lv${a[1]} fmt0x${(+a[2]).toString(16)}`); return oSt.apply(this, a); };
    const oTi = P.texImage2D; P.texImage2D = function (this: any, ...a: any[]) { const tx = bound.get(this); if (tx && a[0] === 0x0DE1 && a[1] === 0 && typeof a[3] === 'number' && typeof a[4] === 'number' && a.length >= 8) sizes.set(tx, `image ${a[3]}x${a[4]} fmt0x${(+a[2]).toString(16)}`); return oTi.apply(this, a); };
    const oCp = P.copyTexSubImage2D;
    P.copyTexSubImage2D = function (this: any, ...a: any[]) {
      // 12-18 第二版：先把之前別的呼叫留下的錯誤清掉並分開印（getError 會回報「上次查詢以後」任何呼叫的錯誤，第一版分不出來）；
      //   目的貼圖改用 getParameter(TEXTURE_BINDING_2D) 問顯示卡「現在這個貼圖單元真正綁的是哪張」（three 有綁定快取，第一版記的最後一次 bindTexture 可能不是它）
      const e0 = this.getError();
      if (e0 && n < 8) { n++; console.warn(`[glerr] copyTexSubImage2D 之前就有錯誤 0x${e0.toString(16)}（不是這次複製造成的）`, new Error().stack); }
      const r = oCp.apply(this, a);
      const e = this.getError();
      if (e && n < 8) {
        n++;
        const tx = this.getParameter(0x8069), unit = this.getParameter(0x84E0) - 0x84C0;
        console.warn(`[glerr] copyTexSubImage2D 錯誤 0x${e.toString(16)}：level ${a[1]} 目的偏移 ${a[2]},${a[3]} 來源 ${a[4]},${a[5]} 大小 ${a[6]}x${a[7]}；畫面緩衝 ${this.drawingBufferWidth}x${this.drawingBufferHeight}；貼圖單元 ${unit} 真正綁的貼圖 ${tx ? sizes.get(tx) || '沒看到配置' : '沒綁'}；讀取畫面 ${this.getParameter(0x8CAA) ? '暫存畫面' : '螢幕'}`, new Error().stack);
      }
      return r;
    };
  }
  console.info('[glerr] 啟用：每次 copyTexSubImage2D 後檢查 GL 錯誤');
}
export {};
