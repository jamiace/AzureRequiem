import * as THREE from 'three';
import { terrainHeightSigned, visualHeight } from '../world/terrain';
import { MeshCollider, structAdd } from '../world/meshCollider';
import { SHIMEN_ST } from '../world/d03ShimenStructs';
import { EXTRA_TOP } from './Buildings';
import { U_D3LAMP } from './d03Tex';

/**
 * 46.22（導演：石門水庫太粗糙，要照實際做出壩頂、溢洪道、後池堰…）：石門的立體構造物。位置量自國土測繪中心正射影像（tools/d03_shimen/shape.py），
 *   地形已在 shape.py 造好壩體、洩槽底板、靜水池、後池堰斜面；這裡畫地形表達不出來的垂直面與細部：
 *   - 壩頂道路（桃 63）：路面、雙黃線、白邊線、兩側 1.1 m 護欄、每 36 m 一盞路燈（夜間路面有燈光）
 *   - 溢洪道：6 門弧形閘門、7 座閘墩、閘墩上的啟閉機房與壩頂橋、洩槽兩側導牆（高出底板 6 m）、靜水池尾檻
 *   - 後池堰：混凝土溢流面（斜面）、堰頂的後池大橋（橋墩每 30 m）與路燈
 *   - 排洪隧道出口：兩座混凝土洞口
 *   垂直比例：地形 ×2（壩高、洩槽落差照 ×2），人尺度的東西（護欄、路燈、橋面厚度）用真實大小。
 */
const V = (raw: number) => visualHeight(raw);
const gv = (x: number, z: number) => visualHeight(terrainHeightSigned(x, z));
type Col = [number, number, number];
const CON: Col = [0.66, 0.65, 0.61], CON_D: Col = [0.5, 0.49, 0.46], STEEL: Col = [0.62, 0.66, 0.68], ASPH: Col = [0.2, 0.2, 0.21], RAIL: Col = [0.82, 0.82, 0.8], HOUSE: Col = [0.86, 0.84, 0.78], ROOF: Col = [0.3, 0.42, 0.36];

class Builder {
  pos: number[] = []; col: number[] = []; idx: number[] = [];
  quad(a: number[], b: number[], c: number[], d: number[], k: Col) {      // a-b-c-d 逆時針（從外側看）
    const o = this.pos.length / 3; this.pos.push(...a, ...b, ...c, ...d);
    for (let i = 0; i < 4; i++) this.col.push(...k);
    this.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  /** 有方向的方塊：中心 (x, y0..y1, z)、沿 (ux, uz) 長 L、橫向寬 W */
  box(x: number, z: number, ux: number, uz: number, L: number, W: number, y0: number, y1: number, k: Col, top?: Col) {
    const vx = -uz, vz = ux, hl = L / 2, hw = W / 2;
    const P = (s: number, t: number, y: number) => [x + ux * s + vx * t, y, z + uz * s + vz * t];
    const c = [P(-hl, -hw, 0), P(hl, -hw, 0), P(hl, hw, 0), P(-hl, hw, 0)];
    const lo = c.map((p) => [p[0], y0, p[2]]), hi = c.map((p) => [p[0], y1, p[2]]);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; this.quad(lo[i], lo[j], hi[j], hi[i], k); }
    this.quad(hi[3], hi[2], hi[1], hi[0], top ?? k);
  }
  /** 沿折線的立牆（每 seg 一段）：底 yb(x, z, s)、頂 yt(x, z, s)，厚度 th、往 side 側（+1 左 / −1 右）長 */
  wall(P: number[][], yb: (x: number, z: number, s: number) => number, yt: (x: number, z: number, s: number) => number, th: number, k: Col, step = 6) {
    const pts: number[][] = []; let acc = 0;
    for (let i = 0; i + 1 < P.length; i++) { const [ax, az] = P[i], [bx, bz] = P[i + 1], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / step));
      for (let j = i ? 1 : 0; j <= n; j++) pts.push([ax + (bx - ax) * j / n, az + (bz - az) * j / n, acc + L * j / n]); acc += L; }
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az, as] = pts[i], [bx, bz, bs] = pts[i + 1], L = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / L * th / 2, nz = (bx - ax) / L * th / 2;
      const a0 = yb(ax, az, as), a1 = yt(ax, az, as), b0 = yb(bx, bz, bs), b1 = yt(bx, bz, bs);
      this.quad([ax + nx, a0, az + nz], [bx + nx, b0, bz + nz], [bx + nx, b1, bz + nz], [ax + nx, a1, az + nz], k);
      this.quad([bx - nx, b0, bz - nz], [ax - nx, a0, az - nz], [ax - nx, a1, az - nz], [bx - nx, b1, bz - nz], k);
      this.quad([ax + nx, a1, az + nz], [bx + nx, b1, bz + nz], [bx - nx, b1, bz - nz], [ax - nx, a1, az - nz], k);
    }
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3)); g.setIndex(this.idx);
    const n = g.toNonIndexed(); n.computeVertexNormals(); return n;
  }
}
/** 折線重新取樣：每 step 一點，附沿線距離 */
function resample(P: number[][], step: number) {
  const out: number[][] = []; let acc = 0;
  for (let i = 0; i + 1 < P.length; i++) { const [ax, az] = P[i], [bx, bz] = P[i + 1], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / step));
    for (let j = i ? 1 : 0; j <= n; j++) out.push([ax + (bx - ax) * j / n, az + (bz - az) * j / n, acc + L * j / n]); acc += L; }
  return out;
}

export class ShimenStructs03 {
  readonly group = new THREE.Group();
  private cols: MeshCollider[] = [];
  private tops: ((x: number, z: number, y?: number) => number)[] = [];
  constructor(prep: (m: THREE.Material) => void) {
    this.group.name = 'shimenStructs';
    const S = SHIMEN_ST, sp = S.spill;
    const conc = new THREE.MeshLambertMaterial({ vertexColors: true });
    conc.onBeforeCompile = (sh) => {
      sh.vertexShader = 'varying vec3 vSW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vSW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'varying vec3 vSW;\nfloat cNz(vec3 p) { return fract(sin(dot(floor(p), vec3(12.99, 78.23, 37.72))) * 43758.5); }\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        { float fp = length(fwidth(vSW)); float k = 1.0 - smoothstep(0.4, 2.0, fp);
          diffuseColor.rgb *= 1.0 + (cNz(vSW * 1.3) - 0.5) * 0.12 * k + (cNz(vSW * 0.31 + 5.0) - 0.5) * 0.1;
          diffuseColor.rgb *= mix(0.82, 1.0, smoothstep(-2.0, 6.0, vSW.y - ${V(sp.sill).toFixed(1)} + 60.0)); }`);      // 細部雜訊、低處水漬略暗
    };
    prep(conc);
    const B = new Builder();
    // ---------------- 壩頂道路與護欄、路燈（夜間燈光在路面著色器）
    const crestV = V(S.crestEl), road = resample(S.crest, 6), RW = 10;      // 路面半寬（遊戲 m）
    const lamps: number[][] = [];
    for (let i = 0; i + 1 < road.length; i++) {
      const [ax, az, as] = road[i], [bx, bz] = road[i + 1], L = Math.hypot(bx - ax, bz - az) || 1, ux = (bx - ax) / L, uz = (bz - az) / L;
      for (const side of [-1, 1]) {
        const ox = -uz * side * (RW + 0.6), oz = ux * side * (RW + 0.6);
        B.box(ax + ux * L / 2 + ox, az + uz * L / 2 + oz, ux, uz, L + 0.05, 0.35, crestV, crestV + 1.1, RAIL);
      }
      if (Math.floor(as / 36) !== Math.floor((as + L) / 36)) for (const side of [-1, 1]) lamps.push([ax - uz * side * (RW + 1.4), az + ux * side * (RW + 1.4), crestV, side]);
    }
    // ---------------- 溢洪道：閘墩、弧形閘門、啟閉機房、壩頂橋、導牆、尾檻
    const [g0x, g0z] = sp.axis0, [g1x, g1z] = sp.axis1, AL = Math.hypot(g1x - g0x, g1z - g0z), fx = (g1x - g0x) / AL, fz = (g1z - g0z) / AL;      // 水流方向（往北）
    const floorAt = (x: number, z: number) => { const t = Math.max(0, Math.min(AL, (x - g0x) * fx + (z - g0z) * fz)), k = t / sp.profStep, i = Math.min(sp.prof.length - 2, Math.floor(k)); return V(sp.prof[i] + (sp.prof[i + 1] - sp.prof[i]) * (k - i)); };
    const sillV = V(sp.sill), gateV = V(sp.gateTop), pierV = V(sp.pierTop), deckV = V(sp.deck);
    for (const [px, pz] of sp.piers) B.box(px + fx * 6, pz + fz * 6, fx, fz, 30, 5, sillV - 4, pierV, CON);
    { const pA = sp.piers[0], pZ = sp.piers[sp.piers.length - 1], w = Math.hypot(pZ[0] - pA[0], pZ[1] - pA[1]);      // 堰頂（溢流檻）：閘門底下的混凝土塊，補到兩側底板
      B.box((pA[0] + pZ[0]) / 2 + fx * 4, (pA[1] + pZ[1]) / 2 + fz * 4, fx, fz, 22, w, sillV - 16, sillV, CON_D, CON); }
    for (let i = 0; i + 1 < sp.piers.length; i++) {
      const [ax, az] = sp.piers[i], [bx, bz] = sp.piers[i + 1], wx = bx - ax, wz = bz - az, W = Math.hypot(wx, wz) - 5, mx = (ax + bx) / 2, mz = (az + bz) / 2, vx = wx / Math.hypot(wx, wz), vz = wz / Math.hypot(wx, wz);
      // 弧形閘門：面板往上游凸（半徑 R、轉軸在下游），8 段
      const R = 24, H = gateV - sillV, seg = 8;
      for (let k = 0; k < seg; k++) {
        const t0 = k / seg, t1 = (k + 1) / seg, a0 = (t0 - 0.5) * H / R, a1 = (t1 - 0.5) * H / R;
        const y0 = sillV + H * t0, y1 = sillV + H * t1, d0 = -(R - R * Math.cos(a0)) + 2, d1 = -(R - R * Math.cos(a1)) + 2;
        const p = (d: number, s: number, y: number) => [mx + fx * d + vx * s, y, mz + fz * d + vz * s];
        B.quad(p(d0, -W / 2, y0), p(d0, W / 2, y0), p(d1, W / 2, y1), p(d1, -W / 2, y1), STEEL);
        B.quad(p(d0, W / 2, y0), p(d0, -W / 2, y0), p(d1, -W / 2, y1), p(d1, W / 2, y1), STEEL);
      }
      // 閘門上方的啟閉機房（白牆綠頂）
      B.box(mx + fx * 2, mz + fz * 2, fx, fz, 10, W * 0.7, pierV, pierV + 7, HOUSE, ROOF);
    }
    // 閘墩頂的工作橋（啟閉機房底板）＋ 上游側的壩頂道路橋（接桃 63）
    const pL = sp.piers[0], pR = sp.piers[sp.piers.length - 1], bw = Math.hypot(pR[0] - pL[0], pR[1] - pL[1]), bvx = (pR[0] - pL[0]) / bw, bvz = (pR[1] - pL[1]) / bw;
    B.box((pL[0] + pR[0]) / 2 + fx * 2, (pL[1] + pR[1]) / 2 + fz * 2, bvx, bvz, bw + 6, 12, pierV - 1.2, pierV, CON);
    B.box((pL[0] + pR[0]) / 2 - fx * 12, (pL[1] + pR[1]) / 2 - fz * 12, bvx, bvz, bw + 10, 22, deckV - 1.6, deckV, CON_D, ASPH);
    for (const s of [-1, 1]) B.box((pL[0] + pR[0]) / 2 - fx * (12 + s * 11.3), (pL[1] + pR[1]) / 2 - fz * (12 + s * 11.3), bvx, bvz, bw + 10, 0.35, deckV, deckV + 1.1, RAIL);
    // 導牆：底板上 6 m（遊戲 12）或兩側地面（取高者，最多 +40）
    const wallTop = (x: number, z: number) => { const f = floorAt(x, z); return Math.min(f + 40, Math.max(f + 12, f + 12)); };
    B.wall(sp.wallL, (x, z) => floorAt(x, z) - 3, wallTop, 2.4, CON);
    B.wall(sp.wallR, (x, z) => floorAt(x, z) - 3, wallTop, 2.4, CON);
    // 洩槽北端的尾檻（消能）＋ 分流牆（照片上 3 道）
    { const [ax, az] = sp.wallL[0], [bx, bz] = sp.wallR[0], L = Math.hypot(bx - ax, bz - az), f = floorAt((ax + bx) / 2, (az + bz) / 2);
      B.box((ax + bx) / 2 + fx * 3, (az + bz) / 2 + fz * 3, (bx - ax) / L, (bz - az) / L, L, 3, f - 6, f + 3, CON_D); }
    for (const t of [0.25, 0.5, 0.75]) {
      const a = [sp.wallL[1][0] + (sp.wallR[sp.wallR.length - 1][0] - sp.wallL[1][0]) * t, sp.wallL[1][1] + (sp.wallR[sp.wallR.length - 1][1] - sp.wallL[1][1]) * t];
      const b = [sp.wallL[0][0] + (sp.wallR[0][0] - sp.wallL[0][0]) * t, sp.wallL[0][1] + (sp.wallR[0][1] - sp.wallL[0][1]) * t];
      B.wall([a, b], (x, z) => floorAt(x, z) - 1, (x, z) => floorAt(x, z) + 1.2, 1.2, CON_D, 10);
    }
    // ---------------- 後池堰：溢流斜面＋後池大橋
    const BW = new Builder();      // 堰面（另一個材質：混凝土橫紋、水痕、薄薄一層流水）
    const W8 = S.weir, [wax, waz] = W8.a, [wbx, wbz] = W8.b, WL = Math.hypot(wbx - wax, wbz - waz), wux = (wbx - wax) / WL, wuz = (wbz - waz) / WL, [nx, nz] = W8.n;
    const wcV = V(W8.crest), wtV = V(W8.toe), N = Math.ceil(WL / 12);
    for (let i = 0; i < N; i++) {
      const s0 = WL * i / N, s1 = WL * (i + 1) / N;
      const P = (s: number, d: number, y: number) => [wax + wux * s + nx * d, y, waz + wuz * s + nz * d];
      // 堰頂平段 8 m → 弧面 → 斜面 → 護坦
      const prof = [[0, wcV], [8, wcV], [16, wcV - 2.5], [W8.w * 0.75, wtV + 1], [W8.w, wtV]];
      for (let k = 0; k + 1 < prof.length; k++) BW.quad(P(s0, prof[k][0], prof[k][1]), P(s1, prof[k][0], prof[k][1]), P(s1, prof[k + 1][0], prof[k + 1][1]), P(s0, prof[k + 1][0], prof[k + 1][1]), k === 3 ? CON_D : CON);
      B.quad(P(s1, 0, wcV), P(s0, 0, wcV), P(s0, 0, wcV - 14), P(s1, 0, wcV - 14), CON_D);      // 上游面（水面下）
    }
    // 後池大橋：橋面在堰頂上 8 m（真實 4 m），橋墩每 30 m
    const brV = wcV + 8, br = resample([W8.a, W8.b], 30);
    B.box((wax + wbx) / 2 + nx * 4, (waz + wbz) / 2 + nz * 4, wux, wuz, WL + 20, 18, brV - 1.8, brV, CON_D, ASPH);
    for (const s of [-1, 1]) B.box((wax + wbx) / 2 + nx * (4 + s * 8.8), (waz + wbz) / 2 + nz * (4 + s * 8.8), wux, wuz, WL + 20, 0.35, brV, brV + 1.1, RAIL);
    for (const [x, z] of br) B.box(x + nx * 4, z + nz * 4, nx, nz, 16, 2.5, wcV - 2, brV - 1.8, CON);
    for (const [x, z, s] of resample([W8.a, W8.b], 40)) if (s > 1) lamps.push([x + nx * (4 - 9.6), z + nz * (4 - 9.6), brV, -1]);
    // ---------------- 排洪隧道出口：兩座洞口（面向後池）
    for (const [tx, tz] of S.tunnels) {
      const g = gv(tx, tz), dx = W8.a[0] - tx, dz = W8.a[1] - tz, L = Math.hypot(dx, dz) || 1;
      B.box(tx, tz, dx / L, dz / L, 3, 30, g - 4, g + 22, CON);
    }
    // ---------------- 路燈：燈桿（真實 9 m）＋燈頭（夜間發光）
    const lampHeads: number[] = [];
    for (const [x, z, y] of lamps) { B.box(x, z, 1, 0, 0.3, 0.3, y, y + 9, [0.35, 0.36, 0.37]); lampHeads.push(x, y + 9, z); }
    const g = B.geo();
    const mesh = new THREE.Mesh(g, conc); mesh.name = 'shimenStructs'; mesh.layers.enable(2); this.group.add(mesh);
    const gw = BW.geo();
    const wm = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 28, specular: 0x262c2c }), uWT = { value: 0 };
    wm.onBeforeCompile = (sh) => {
      sh.uniforms.uWT = uWT;
      sh.vertexShader = 'varying vec3 vWW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vWW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = `uniform float uWT; varying vec3 vWW; float wFoam;
        float wN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5), b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5), c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5), d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5); return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
` + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        { vec2 r = vWW.xz - vec2(${wax.toFixed(1)}, ${waz.toFixed(1)});
          float s = dot(r, vec2(${wux.toFixed(4)}, ${wuz.toFixed(4)})), d = dot(r, vec2(${nx.toFixed(4)}, ${nz.toFixed(4)}));
          float fp = length(fwidth(vWW.xz)), kf = 1.0 - smoothstep(0.8, 3.0, fp), kc = 1.0 - smoothstep(3.0, 9.0, fp);
          float t = uWT;
          // 混凝土底：施工縫每 3 m、水痕；整面被溢流水蓋住（濕、偏暗、帶水色）
          float joint = smoothstep(0.0, 0.18, abs(fract(d / 3.0) - 0.5) * 2.0 - 0.82);
          float stain = wN(vec2(s / 2.5, d / 40.0)) * 0.6 + wN(vec2(s / 0.9, d / 12.0)) * 0.4;
          vec3 c = diffuseColor.rgb * mix(1.0, 0.88, joint * kf) * (0.85 + 0.25 * stain) * 0.72;
          c = mix(c, vec3(0.36, 0.44, 0.43), 0.35);
          // 堰頂下來的水舌：平滑、透綠，往下拉出白色條紋（沿流向拉長、往下游流動），越往下越多
          float down = smoothstep(8.0, ${(W8.w * 0.85).toFixed(1)}, d);
          float st1 = wN(vec2(s / 1.1, (d - t * 9.0) / 10.0)), st2 = wN(vec2(s / 3.7 + 3.0, (d - t * 6.0) / 24.0));
          float streak = smoothstep(0.42 - 0.25 * down, 0.78, st1 * 0.6 + st2 * 0.55) * mix(1.0, 0.65, 1.0 - kf);
          float nappe = 1.0 - smoothstep(0.0, 14.0, d);
          c = mix(c, vec3(0.3, 0.4, 0.39), nappe * 0.6);
          c = mix(c, vec3(0.85, 0.9, 0.9), streak * (0.2 + 0.6 * down) * (1.0 - nappe) * kc);
          // 堰腳水躍：翻滾白水帶，往下游漸散
          float toeD = (d - ${(W8.w * 0.8).toFixed(1)}) / ${(W8.w * 0.2).toFixed(1)};
          float churn = mix(0.5, wN(vec2(s / 2.0, d / 2.0 - t * 1.7)), kf) * 0.5 + wN(vec2(s / 6.0 + 9.0, d / 6.0 + t * 0.9)) * 0.5;
          float toe = smoothstep(-1.0, 0.4, toeD + (churn - 0.5) * 0.35) * (0.7 + 0.3 * churn);
          c = mix(c, vec3(0.93, 0.96, 0.96), toe * 0.85);
          wFoam = clamp(toe + streak * down * 0.6, 0.0, 1.0);
          diffuseColor.rgb = c; }`).replace('#include <specularmap_fragment>', '#include <specularmap_fragment>\n specularStrength = 0.6 * (1.0 - wFoam);');
    };
    prep(wm);
    const wmesh = new THREE.Mesh(gw, wm); wmesh.name = 'shimenWeir'; wmesh.layers.enable(2);
    wmesh.onBeforeRender = () => { uWT.value = (performance.now() / 1000) % 3600; };
    this.group.add(wmesh);
    // 燈頭：小方塊，夜間發光（U_D3LAMP）
    const hm = new THREE.MeshBasicMaterial({ color: 0xffd9a0 }); hm.toneMapped = false;
    hm.onBeforeCompile = (sh) => { sh.uniforms.uD3Lamp = U_D3LAMP; sh.fragmentShader = 'uniform float uD3Lamp;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight = mix(vec3(0.55, 0.55, 0.52), vec3(1.0, 0.85, 0.62) * 3.0, uD3Lamp);\n#include <opaque_fragment>'); };
    const hg = new THREE.BoxGeometry(1.4, 0.4, 0.6), heads = new THREE.InstancedMesh(hg, hm, lampHeads.length / 3), m4 = new THREE.Matrix4();
    for (let i = 0; i < lampHeads.length / 3; i++) heads.setMatrixAt(i, m4.makeTranslation(lampHeads[i * 3], lampHeads[i * 3 + 1], lampHeads[i * 3 + 2]));
    heads.name = 'shimenLamps'; this.group.add(heads);
    // 路面（壩頂、橋）上的燈光：以燈的位置做光圈（夜間），貼在路面上方 0.15 m 的薄片
    const pools = new THREE.Group(); pools.name = 'shimenLampPools';
    const pm = new THREE.MeshBasicMaterial({ color: 0xffc27a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    pm.onBeforeCompile = (sh) => { sh.uniforms.uD3Lamp = U_D3LAMP; sh.vertexShader = 'varying vec2 vPU;\n' + sh.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n vPU = uv;'); sh.fragmentShader = 'uniform float uD3Lamp; varying vec2 vPU;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', 'float r = length(vPU - 0.5) * 2.0; outgoingLight = vec3(1.0, 0.76, 0.48) * 0.55 * uD3Lamp * (1.0 - smoothstep(0.0, 1.0, r)) * (1.0 - smoothstep(0.0, 1.0, r));\n#include <opaque_fragment>'); };
    pm.toneMapped = false;
    const pg = new THREE.PlaneGeometry(26, 26).rotateX(-Math.PI / 2);
    const pi = new THREE.InstancedMesh(pg, pm, lamps.length);
    lamps.forEach(([x, z, y, side], i) => { const q = side as number; void q; pi.setMatrixAt(i, m4.makeTranslation(x, y + 0.2, z)); });
    pi.renderOrder = 2; pools.add(pi); this.group.add(pools);
    // ---------------- 碰撞
    this.group.updateMatrixWorld(true);
    const col = new MeshCollider([{ g }, { g: gw }], 3);
    structAdd(col.bb[0], col.bb[1], col.bb[2], col.bb[3], col.maxY);
    const top = (x: number, z: number, y?: number) => (x < col.bb[0] || x >= col.bb[2] || z < col.bb[1] || z >= col.bb[3]) ? 0 : Math.max(0, col.at(x, z, y ?? Infinity));
    EXTRA_TOP.push(top); this.cols.push(col); this.tops.push(top);
    void ASPH;
  }
  dispose() { for (const t of this.tops) { const i = EXTRA_TOP.indexOf(t); if (i >= 0) EXTRA_TOP.splice(i, 1); } this.group.traverse((o) => { if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose(); }); }
}
