/**
 * 診斷用 ?shadersalt=N（整合 thread 12-18 提議；只給量測用，不給導演、不影響一般遊戲）：量「真正的冷開」。
 *   全新 Chrome 設定檔只清掉 Chrome 自己的著色器快取，顯示卡驅動（例如 NVIDIA）在系統裡另有一份全域快取，
 *   所以同一版第二次量就不是真的冷。這裡在每個像素著色器的 main() 開頭加一行「永遠不會成立、但編譯器摺疊不掉」的判斷，
 *   裡面帶著 N：if (azrSaltU == -N.5) discard;（azrSaltU 是沒人設定的 uniform，值永遠是 0，所以永遠不成立）。
 *   12-18 修正：① 原本寫 N.5e30，rand 的 N 到 10 億會超過 float 上限（GPU log「Float overflow」），比較式可能被整個拿掉 → 改成 -N.5、rand 限 1～100 萬（float 精確表示）；
 *   ② 原本在 shaderSource 裡用 getShaderParameter 查著色器種類，那是同步查詢，會等顯示卡把之前排隊的編譯、繪製全做完（預覽器第一格 26 秒算在 getShaderParameter 上，很可能就是這個）→ 改成在 createShader 時記下種類，不再查 GL。
 *   N 不同 → 原始碼與 FXC 輸出的 DXBC 都不同 → Chrome 與驅動兩層快取都不會命中；畫面結果不變。
 *   N 寫 rand 則每次開頁面自動換一個值。只改像素著色器（耗時的都在這裡）；頂點著色器不動。
 *   注意：加了 discard 的著色器可能關掉 early-Z，這個模式下的 FPS 不能當效能數據。
 */
const raw = (() => { try { return new URLSearchParams(location.search).get('shadersalt'); } catch { return null; } })();
export const SHADER_SALT: number | null = raw === null || raw === '' ? null
  : raw === 'rand' ? 1 + Math.floor(Math.random() * 1e6) : (Number.isFinite(Number(raw)) ? Math.min(1e6, Math.abs(Math.floor(Number(raw)))) : null);

if (SHADER_SALT !== null && typeof WebGL2RenderingContext !== 'undefined') {
  const MAIN = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/;
  const salt = SHADER_SALT;
  const frag = new WeakSet<object>();
  const wrap = (proto: any) => {
    const origCreate = proto.createShader;
    proto.createShader = function (this: WebGLRenderingContext, type: number) {
      const sh = origCreate.call(this, type);
      if (sh && type === this.FRAGMENT_SHADER) frag.add(sh);
      return sh;
    };
    const orig = proto.shaderSource;
    proto.shaderSource = function (this: WebGLRenderingContext, sh: WebGLShader, src: string) {
      try {
        if (frag.has(sh) && MAIN.test(src) && !src.includes('azrSaltU')) {
          src = src.replace(MAIN, (m) => `uniform float azrSaltU;\n${m}\n  if (azrSaltU == -${salt}.5) discard;`);
        }
      } catch { /* 改不了就照原樣 */ }
      return orig.call(this, sh, src);
    };
  };
  wrap(WebGL2RenderingContext.prototype);
  if (typeof WebGLRenderingContext !== 'undefined') wrap(WebGLRenderingContext.prototype);
  console.info('[shadersalt] 每個像素著色器加入鹽值', salt);
  (globalThis as any).__shaderSalt = salt;
}
