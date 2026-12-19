import * as THREE from 'three';

/**
 * 47.21：雲本體改成只輸出一張整數畫面（RGBA32UI，128 位元剛好放下 8 個半精度：顏色 4＋深度速度 4），再用一支很小的著色器原樣解回原本的兩張畫面。
 *   ROG 實測（47.19 冷開，每次 draw 前後強制同步）：雲的大著色器已經在背景編完，但第一次畫到「兩個輸出」的畫面時顯示卡那一側又整支同步重編 12.5 秒，畫面停住。
 *   只有一個輸出時，背景編好的那一份就是實際會用的，不會重編（工作少做一次，不是換地方做）。
 *   原本的畫面就是半精度（RGBA16F），打包前後數值相同；之後讀它的程式（時間累積、機身雲霧、特效遮擋）都不用改。
 *   只在走 Direct3D 的瀏覽器（Windows 上的 Chrome、Edge…，ANGLE→D3D）啟用，其他照原本寫法；`?cloudpack=0` 回原本寫法、`?cloudpack=1` 強制啟用。
 */
export function cloudPackWanted(r: THREE.WebGLRenderer): boolean {
  const q = /[?&]cloudpack=([01])(?:&|$)/.exec(location.search); if (q) return q[1] === '1';
  try {
    const gl = r.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
    return /direct3d/i.test(String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)));
  } catch { return false; }
}

/** 片段著色器改成單一整數輸出；結構不是預期的樣子就回傳 null（照原本寫法） */
export function packCloudShader(fs: string): string | null {
  const o0 = 'layout(location = 0) out vec4 outputColor;', o1 = 'layout(location = 1) out vec4 outputDepthVelocity;', mn = 'void main() {';
  const at = fs.lastIndexOf(mn);
  if (at < 0 || fs.split(o0).length !== 2 || fs.split(o1).length !== 2 || /\bdiscard\b/.test(fs)) return null;
  return (fs.slice(0, at) + 'void cloudMain() {' + fs.slice(at + mn.length) + `
void main() {
  outputColor = vec4(0.0); outputDepthVelocity = vec4(0.0);
  cloudMain();
  outputPacked = uvec4(packHalf2x16(outputColor.xy), packHalf2x16(outputColor.zw), packHalf2x16(outputDepthVelocity.xy), packHalf2x16(outputDepthVelocity.zw));
}
`).replace(o0, 'layout(location = 0) out highp uvec4 outputPacked;\nvec4 outputColor;').replace(o1, 'vec4 outputDepthVelocity;');
}

const UNPACK_VS = 'in vec3 position;\nvoid main() { gl_Position = vec4(position.xy, 1.0, 1.0); }';
const UNPACK_FS = `precision highp float;
precision highp int;
uniform highp usampler2D tPacked;
layout(location = 0) out vec4 outputColor;
layout(location = 1) out vec4 outputDepthVelocity;
void main() {
  uvec4 p = texelFetch(tPacked, ivec2(gl_FragCoord.xy), 0);
  outputColor = vec4(unpackHalf2x16(p.x), unpackHalf2x16(p.y));
  outputDepthVelocity = vec4(unpackHalf2x16(p.z), unpackHalf2x16(p.w));
}`;

function intTarget(name: string) { const t = new THREE.WebGLRenderTarget(1, 1, { format: THREE.RGBAIntegerFormat, type: THREE.UnsignedIntType, internalFormat: 'RGBA32UI', minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false }); t.texture.name = name; return t; }

/** 接到 three-clouds 的 CloudsPass 上。雲的原始碼都改完之後才呼叫；之後材質再重編也會自動套用 */
export function installCloudPack(cloudsPass: any, r: THREE.WebGLRenderer): boolean {
  const mat = cloudsPass?.currentMaterial, pass = cloudsPass?.currentPass;
  if (!mat || !pass || !cloudPackWanted(r)) return false;
  if (!packCloudShader(mat.fragmentShader)) { console.warn('[cloudPack] 雲的著色器或畫面不是預期的樣子，照原本寫法'); return false; }
  // 光束（SHADOW_LENGTH，第三個輸出）開著時不打包；建立當下還是開的，之後才關，所以每次編、每次畫都看當時的狀態
  const plain = () => mat.defines?.SHADOW_LENGTH !== undefined;
  let bad = false;      // 打包失敗：整套退回原本寫法（照原本的兩個輸出畫），不能把浮點輸出畫進整數畫面（雲會整片不見）
  const before0 = mat.onBeforeCompile;      // three-clouds 自己也用它展開迴圈：先跑原本的
  // 用 onBeforeCompile 改：材質上的原始碼不動（位置探針要從它產生）
  mat.onBeforeCompile = (sh: any, rr: any) => { before0.call(mat, sh, rr); if (plain()) return; const p = packCloudShader(sh.fragmentShader); if (p) sh.fragmentShader = p; else { bad = true; console.warn('[cloudPack] 打包失敗，照原本寫法'); } };
  mat.customProgramCacheKey = () => 'cloudPack1';
  mat.needsUpdate = true;
  const packed = intTarget('Clouds.packed');
  const um = new THREE.RawShaderMaterial({ name: 'CloudsUnpack', glslVersion: THREE.GLSL3, vertexShader: UNPACK_VS, fragmentShader: UNPACK_FS, uniforms: { tPacked: { value: packed.texture } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false });
  const scene = new THREE.Scene(), cam = new THREE.Camera(), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), um); quad.frustumCulled = false; scene.add(quad);
  const render0 = pass.render.bind(pass), dispose0 = cloudsPass.dispose?.bind(cloudsPass);
  pass.render = (rr: THREE.WebGLRenderer, input: any, output: any, ...rest: any[]) => {
    if (bad || !output || output !== cloudsPass.currentRenderTarget || plain() || output.textures?.length !== 2) return render0(rr, input, output, ...rest);
    if (packed.width !== output.width || packed.height !== output.height) packed.setSize(output.width, output.height);
    render0(rr, input, packed, ...rest);
    if (bad) return render0(rr, input, output, ...rest);
    rr.setRenderTarget(output); rr.render(scene, cam);
  };
  cloudsPass.dispose = () => { packed.dispose(); um.dispose(); quad.geometry.dispose(); dispose0?.(); };
  return true;
}

// ---------------------------------------------------------------- 雲影
/**
 * 雲影：原本一支著色器把三段（近、中、遠）各展開一份步進，一次寫六個輸出（三段 × 顏色、深度速度），第一次畫同樣整支重編（ROG 實測 2.8～3.0 秒）。
 *   改成只留一份步進、用 uCascade 選段，畫三次，各寫一張打包的整數畫面，再一次解回原本的分層畫面。步進次數、數值都不變，著色器剩三分之一
 */
export function packShadowShader(fs: string): string | null {
  const mn = 'void main() {', at = fs.lastIndexOf(mn), o0 = 'layout(location = 0) out vec4 outputColor[CASCADE_COUNT];';
  const tail = fs.slice(at);
  if (at < 0 || fs.split(o0).length !== 2 || !/cascade\((UNROLLED_LOOP_INDEX|0), mipLevels\[(i|0)\], outputColor\[(i|0)\], outputDepthVelocity\[(i|0)\]\);/.test(tail) || /\bdiscard\b/.test(fs)) return null;
  const head = fs.slice(0, at), dv = /layout\(location = \d\) out vec3 outputDepthVelocity\[CASCADE_COUNT\];/g;
  if ((head.match(dv) || []).length !== 4) return null;
  return head.replace(o0, 'layout(location = 0) out highp uvec4 outputPacked;\nuniform int uCascade;').replace(dv, '') + `void main() {
  vec4 c; vec3 d;
  cascade(uCascade, mipLevels[uCascade], c, d);
  outputPacked = uvec4(packHalf2x16(c.xy), packHalf2x16(c.zw), packHalf2x16(d.xy), packHalf2x16(vec2(d.z, 1.0)));
}
`;
}

export function installShadowPack(shadowPass: any, r: THREE.WebGLRenderer): boolean {
  const mat = shadowPass?.currentMaterial, pass = shadowPass?.currentPass;
  if (!mat || !pass || !cloudPackWanted(r)) return false;
  if (!packShadowShader(mat.fragmentShader)) { console.warn('[cloudPack] 雲影的著色器不是預期的樣子，照原本寫法'); return false; }
  let bad = false;
  const render0 = pass.render.bind(pass), before0 = mat.onBeforeCompile, uC = { value: 0 };
  mat.uniforms.uCascade = uC;
  mat.onBeforeCompile = (sh: any, rr: any) => { const p = packShadowShader(sh.fragmentShader); if (p) sh.fragmentShader = p; else { bad = true; console.warn('[cloudPack] 雲影打包失敗，照原本寫法'); } before0.call(mat, sh, rr); };
  mat.customProgramCacheKey = () => 'shadowPack1';
  mat.needsUpdate = true;
  const packed: THREE.WebGLRenderTarget[] = [], ums: THREE.RawShaderMaterial[] = [];
  const scene = new THREE.Scene(), cam = new THREE.Camera(), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); quad.frustumCulled = false; scene.add(quad);
  /** 解包用的著色器：層數 = 段數 ×（顏色＋深度速度，或只有顏色） */
  const unpack = (n: number, layers: number) => {
    const key = n * 10 + layers; if (ums[key]) return ums[key];
    const tex = Array.from({ length: n }, (_, i) => i), dv = layers > n;
    return (ums[key] = new THREE.RawShaderMaterial({ name: 'CloudShadowUnpack', glslVersion: THREE.GLSL3, vertexShader: UNPACK_VS, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
      uniforms: Object.fromEntries(tex.map((i) => ['tP' + i, { value: packed[i].texture }])),
      fragmentShader: 'precision highp float;\nprecision highp int;\n' + tex.map((i) => `uniform highp usampler2D tP${i};\nlayout(location = ${i}) out vec4 c${i};\n` + (dv ? `layout(location = ${i + n}) out vec4 d${i};\n` : '')).join('')
        + 'void main() {\n  ivec2 q = ivec2(gl_FragCoord.xy); uvec4 p;\n' + tex.map((i) => `  p = texelFetch(tP${i}, q, 0); c${i} = vec4(unpackHalf2x16(p.x), unpackHalf2x16(p.y));` + (dv ? ` d${i} = vec4(unpackHalf2x16(p.z), unpackHalf2x16(p.w));` : '') + '\n').join('') + '}' }));
  };
  pass.render = (rr: THREE.WebGLRenderer, input: any, output: any, ...rest: any[]) => {
    if (bad) return render0(rr, input, output, ...rest);
    const n = Number(mat.defines?.CASCADE_COUNT) || 1, layers: number = output.depth;
    for (let i = 0; i < n; i++) {
      const rt = packed[i] || (packed[i] = intTarget('CloudShadow.packed' + i));
      if (rt.width !== output.width || rt.height !== output.height) rt.setSize(output.width, output.height);
      uC.value = i; mat.uniformsNeedUpdate = true;
      rr.setRenderTarget(rt); rr.render(pass.scene, pass.camera);
      if (bad) return render0(rr, input, output, ...rest);
    }
    // 第 s 層接到第 s 個輸出（three-clouds 原本的接法）；先建好貼圖，不然第一格會接不到
    const any = rr as any; if (!any.properties.get(output.texture).__webglTexture) any.initRenderTarget(output);
    const gl = rr.getContext() as WebGL2RenderingContext, tex = any.properties.get(output.texture).__webglTexture, bufs: number[] = [];
    rr.setRenderTarget(output);
    for (let i = 0; i < layers; i++) { gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, tex, 0, i); bufs.push(gl.COLOR_ATTACHMENT0 + i); }
    gl.drawBuffers(bufs);
    quad.material = unpack(n, layers); rr.render(scene, cam);
  };
  const dispose0 = shadowPass.dispose?.bind(shadowPass);
  shadowPass.dispose = () => { for (const t of packed) t.dispose(); for (const m of ums) m?.dispose(); quad.geometry.dispose(); dispose0?.(); };
  return true;
}
