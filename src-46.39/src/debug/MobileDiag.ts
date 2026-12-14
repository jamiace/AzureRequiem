/**
 * 第 45.35 版：手機診斷（網址加 ?diag=1）。使用者回報手機上第三關地面全黑，雲端的軟體顯示卡重現不了，
 *   所以讓手機直接把顯示卡的上限、著色器錯誤列在畫面上，並能逐項切換地面的輸出（見 WorldView 的 U_DIAG），截圖就知道是哪一步出問題。
 *   沒有 ?diag=1 時完全不執行。
 */
import * as THREE from 'three';
import { U_DIAG } from '../render/WorldView';
import { VERSION } from '../version';

const MODES = ['正常', '底色', '衛星底色', '法線', '直射光', '環境光', '數值檢查'];
const LOGS: string[] = [];
export const DIAG_ON = typeof location !== 'undefined' && /[?&]diag=1\b/.test(location.search);
if (DIAG_ON) {
  for (const k of ['error', 'warn'] as const) {
    const o = console[k].bind(console);
    console[k] = (...a: any[]) => { try { if (typeof a[0] === 'string' && a[0].startsWith('[stall]')) return o(...a); const t = a.map((x) => (typeof x === 'string' ? x : x && x.message ? x.message : (() => { try { return JSON.stringify(x); } catch { return String(x); } })())).join(' '); LOGS.push((k === 'error' ? '✖ ' : '⚠ ') + t.replace(/\s+/g, ' ').slice(0, 220)); if (LOGS.length > 12) LOGS.shift(); } catch { /* 略過 */ } o(...a); };
  }
  window.addEventListener('error', (e) => { LOGS.push('✖ ' + String(e.message).slice(0, 200)); });
}
export function startMobileDiag(renderer: THREE.WebGLRenderer | undefined) {
  if (!DIAG_ON || !renderer) return;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  let gpu = '';
  try { const ext = gl.getExtension('WEBGL_debug_renderer_info'); gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER)); } catch { /* 查不到 */ }
  const hp = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT), vp = gl.getShaderPrecisionFormat(gl.VERTEX_SHADER, gl.HIGH_FLOAT);
  const caps = [
    'tex ' + gl.getParameter(gl.MAX_TEXTURE_SIZE), 'units ' + gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) + '/' + gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) + '/' + gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS),
    'vary ' + gl.getParameter(gl.MAX_VARYING_VECTORS), 'fu ' + gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS), 'vu ' + gl.getParameter(gl.MAX_VERTEX_UNIFORM_VECTORS),
    'layers ' + gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS), 'highp ' + (hp ? hp.precision + '/' + hp.rangeMax : '-') + ' v' + (vp ? vp.precision : '-'),
    'cbf ' + (gl.getExtension('EXT_color_buffer_float') ? 1 : 0) + ' cbhf ' + (gl.getExtension('EXT_color_buffer_half_float') ? 1 : 0) + ' fl ' + (gl.getExtension('OES_texture_float_linear') ? 1 : 0),
  ].join(' ｜ ');
  // 45.39：資訊框預設收起，只在畫面上緣正中留兩顆小按鈕（「資訊」展開/收起、「地面 N」切換輸出），不擋操作與畫面。
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:4px;right:4px;top:40px;z-index:2147483646;background:rgba(0,0,0,.78);color:#ffe9a8;font:600 11px/1.35 monospace;padding:6px 8px;border:1px solid #ffe9a8;white-space:pre-wrap;word-break:break-all;pointer-events:none;max-height:45vh;overflow:hidden;display:none';
  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;left:50%;top:4px;transform:translateX(-50%);z-index:2147483647;display:flex;gap:6px';
  const mk = () => { const b = document.createElement('button'); b.style.cssText = 'font:700 12px sans-serif;padding:4px 8px;border-radius:6px;border:1px solid #ffe9a8;background:rgba(0,0,0,.55);color:#ffe9a8'; b.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true }); bar.appendChild(b); return b; };
  const info = mk(), btn = mk();
  info.textContent = '資訊';
  info.addEventListener('click', (e) => { e.stopPropagation(); box.style.display = box.style.display === 'none' ? 'block' : 'none'; });
  const upd = () => { btn.textContent = '地面 ' + U_DIAG.value + ' ' + MODES[U_DIAG.value]; };
  btn.addEventListener('click', (e) => { e.stopPropagation(); U_DIAG.value = (U_DIAG.value + 1) % MODES.length; upd(); });
  upd();
  document.body.appendChild(box); document.body.appendChild(bar);
  setInterval(() => {
    const bad: string[] = [];
    let n = 0;
    for (const p of (renderer.info as any).programs || []) {
      n++;
      const d = p.diagnostics;
      if (d && d.runnable === false) bad.push((p.name || String(p.cacheKey).slice(0, 24)) + '：' + String(d.programLog || d.fragmentShader?.log || d.vertexShader?.log || '').replace(/\s+/g, ' ').slice(0, 200));
    }
    box.textContent = `診斷 ${VERSION}｜${gpu}\n${caps}\n著色器 ${n} 個，失敗 ${bad.length} 個\n` + bad.slice(0, 3).join('\n') + (LOGS.length ? '\n— 主控台 —\n' + LOGS.slice(-8).join('\n') : '');
  }, 1000);
}
