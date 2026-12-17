/**
 * 診斷用 ?shadersalt=N（整合 thread 12-18 提議；只給量測用，不給導演、不影響一般遊戲）：量「真正的冷開」。
 *   全新 Chrome 設定檔只清掉 Chrome 自己的著色器快取，顯示卡驅動（例如 NVIDIA）在系統裡另有一份全域快取，
 *   所以同一版第二次量就不是真的冷。這裡在每個像素著色器的 main() 開頭加一行「永遠不會成立、但編譯器摺疊不掉」的判斷，
 *   裡面帶著 N：if (azrSaltU > N.5e30) discard;（azrSaltU 是沒人設定的 uniform，值永遠是 0）。
 *   N 不同 → 原始碼與 FXC 輸出的 DXBC 都不同 → Chrome 與驅動兩層快取都不會命中；畫面結果不變。
 *   N 寫 rand 則每次開頁面自動換一個值。只改像素著色器（耗時的都在這裡）；頂點著色器不動。
 *   注意：加了 discard 的著色器可能關掉 early-Z，這個模式下的 FPS 不能當效能數據。
 */
const raw = (() => { try { return new URLSearchParams(location.search).get('shadersalt'); } catch { return null; } })();
export const SHADER_SALT: number | null = raw === null || raw === '' ? null
  : raw === 'rand' ? Math.floor(Math.random() * 1e9) : (Number.isFinite(Number(raw)) ? Math.abs(Math.floor(Number(raw))) : null);

if (SHADER_SALT !== null && typeof WebGL2RenderingContext !== 'undefined') {
  const MAIN = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/;
  const salt = SHADER_SALT;
  const wrap = (proto: any) => {
    const orig = proto.shaderSource;
    proto.shaderSource = function (this: WebGLRenderingContext, sh: WebGLShader, src: string) {
      try {
        if (this.getShaderParameter(sh, this.SHADER_TYPE) === this.FRAGMENT_SHADER && MAIN.test(src) && !src.includes('azrSaltU')) {
          src = src.replace(MAIN, (m) => `uniform float azrSaltU;\n${m}\n  if (azrSaltU > ${salt}.5e30) discard;`);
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
