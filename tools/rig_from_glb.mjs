#!/usr/bin/env node
/**
 * 46.xx：從處理好的模型（tools/process_rigged_models.mjs 的輸出，已經是遊戲座標）量出可動零件的轉軸與行程，寫進 models.json。
 *
 * 用法：node tools/rig_from_glb.mjs [--dir assets/models] [--json assets/models/models.json] [--only f14]
 *
 * 每個可動零件記：name（節點名稱）、role（用途）、side（-1 左、1 右、0 中間）、axis（節點自己的座標中的轉軸，已經轉成「正角度 = 該用途的標準方向」）、
 *   min／max（模型所有動畫裡出現過的角度範圍，同樣換成標準方向）、poses（特定動畫的定格角度，例如 F-35 的減速板）。
 * 標準方向（正角度）：
 *   stab、flap、ail：後緣往下　　lef、slat：前緣往下　　rud：後緣往右（+X）　　nozzle：噴口往上
 *   spoiler、brake、bay：打開　　petal：收縮（照模型的 Nozzle_Constrict）　　fold：折起
 * 方向是用零件最後端（前緣類用最前端）的頂點轉 +10° 之後往哪裡移判斷的，不是猜的。
 * F-14 另外從 Display_Wing_Sweep_Flap_Lockout 量出三片後緣襟翼（內→外）在各後掠角的鎖定規則（lockout）。
 */
import fs from 'fs';
import path from 'path';

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const DIR = arg('dir', 'assets/models'), JSON_PATH = arg('json', path.join(DIR, 'models.json')), ONLY = arg('only', '');

// 名稱 → 用途。順序有關：先比對到的先用
const ROLES = {
  f14: [
    [/^Wing_Rear_Panel_([LR])_(\d)$/, 'flap'], [/^Wing_Front_Panel_([LR])$/, 'slat'], [/^Wing_Top_Panel_([LR])_(\d)$/, 'spoiler'],
    [/^Tail_Horizontal_([LR])$/, 'stab'], [/^Tail_Fin_Panel_([LR])$/, 'rud'], [/^Rear_Top_Panel$/, 'brake'], [/^Rear_Bottom_Panel_([LR])$/, 'brake'],
  ],
  f22: [
    [/^LeadingEdgeFlap_([LR])$/, 'lef'], [/^Flaperon_([LR])$/, 'flap'], [/^Aileron_([LR])$/, 'ail'], [/^Stabilator_([LR])$/, 'stab'], [/^Rudder_([LR])$/, 'rud'],
    [/^Nozzle_Upper_([LR])$/, 'nozzle'], [/^Nozzle_Lower_([LR])$/, 'nozzle'],
  ],
  f35: [
    [/^LEF_Outer_([LR])$/, 'lef'], [/^LEF_([LR])$/, 'lef'], [/^Flaperon_([LR])$/, 'flap'], [/^Aileron_([LR])$/, 'ail'], [/^Stabilator_([LR])$/, 'stab'], [/^Rudder_([LR])$/, 'rud'],
    [/^Nozzle_(Flap|Petal)_\d+$/, 'petal'], [/^BayDoor_(Inner|Outer)_([LR])$/, 'bay'], [/^Outer_Wing_([LR])$/, 'fold'],
  ],
};
// 形變（目前只有 F-14 的噴口）：weight 1 = 哪個狀態，由形變的位移方向量出（往噴口中心 = 收縮）
const MORPHS = { f14: [/^Exhaust_Rim_([LR])$/] };
// 減速板之類的定格姿勢：動畫名稱 → poses 的鍵
const POSES = { Speedbrake: 'brake' };
const OLD = { f14: { length: 19.1 }, f22: { length: 18.92 }, f35: { length: 15.7 } };

// ---------------------------------------------------------------- 讀檔
function readGlb(file) {
  const b = fs.readFileSync(file), jl = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + jl).toString('utf8'));
  return { j, bin: b.subarray(28 + jl) };
}
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
function acc(g, ai) {
  const a = g.j.accessors[ai], n = NC[a.type], bv = g.j.bufferViews[a.bufferView];
  const cs = a.componentType === 5126 || a.componentType === 5125 ? 4 : a.componentType === 5123 || a.componentType === 5122 ? 2 : 1;
  const st = bv.byteStride || cs * n, o = (bv.byteOffset || 0) + (a.byteOffset || 0), B = g.bin, r = new Float64Array(a.count * n);
  for (let i = 0; i < a.count; i++) for (let c = 0; c < n; c++) {
    const p = o + i * st + c * cs; let v;
    switch (a.componentType) {
      case 5126: v = B.readFloatLE(p); break; case 5125: v = B.readUInt32LE(p); break;
      case 5123: v = B.readUInt16LE(p); if (a.normalized) v /= 65535; break; case 5122: v = B.readInt16LE(p); if (a.normalized) v = Math.max(-1, v / 32767); break;
      default: v = B.readUInt8(p); if (a.normalized) v /= 255;
    }
    r[i * n + c] = v;
  }
  return r;
}
const qMul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qInv = (q) => [-q[0], -q[1], -q[2], q[3]];
const rotv = (q, v) => qMul(qMul(q, [...v, 0]), qInv(q)).slice(0, 3);
const qAxis = (ax, deg) => { const h = deg * Math.PI / 360, s = Math.sin(h); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(h)]; };
const r4 = (v) => Math.round(v * 1e4) / 1e4, r3 = (v) => Math.round(v * 1e3) / 1e3, r2 = (v) => Math.round(v * 100) / 100;

function analyse(key) {
  const g = readGlb(path.join(DIR, key + '.glb')), J = g.j, N = J.nodes;
  const parent = {}; N.forEach((n, i) => (n.children || []).forEach((c) => (parent[c] = i)));
  const byName = new Map(N.map((n, i) => [n.name, i]));
  // 世界變換（可選擇覆寫某些節點的旋轉）
  const world = (i, over) => {
    const chain = []; for (let k = i; k !== undefined; k = parent[k]) chain.unshift(k);
    let q = [0, 0, 0, 1], t = [0, 0, 0], s = 1;
    for (const k of chain) {
      const n = N[k], nq = (over && over.get(k)) || n.rotation || [0, 0, 0, 1];
      const tt = rotv(q, (n.translation || [0, 0, 0]).map((v) => v * s)); t = t.map((v, c) => v + tt[c]); q = qMul(q, nq); s *= (n.scale || [1, 1, 1])[0];
    }
    return { q, t, s };
  };
  const posCache = new Map();
  const meshPts = (mi) => {
    if (!posCache.has(mi)) posCache.set(mi, J.meshes[mi].primitives.map((p) => acc(g, p.attributes.POSITION)));
    return posCache.get(mi);
  };
  // 子樹所有頂點（世界座標），over = 覆寫的旋轉
  const pts = (i, over, sub = 1) => {
    const out = [];
    const walk = (k) => {
      const n = N[k];
      if (n.mesh !== undefined) { const W = world(k, over); for (const P of meshPts(n.mesh)) for (let v = 0; v < P.length; v += 3 * sub) { const w = rotv(W.q, [P[v] * W.s, P[v + 1] * W.s, P[v + 2] * W.s]); out.push([w[0] + W.t[0], w[1] + W.t[1], w[2] + W.t[2]]); } }
      (n.children || []).forEach(walk);
    };
    walk(i); return out;
  };
  // 動畫：每個節點每個動畫的相對旋轉（axis-angle，對 rest）
  const chans = new Map();      // node → [{clip, T, Q}]
  const wts = new Map();
  for (const an of J.animations || []) for (const ch of an.channels) {
    const s = an.samplers[ch.sampler], T = acc(g, s.input), O = acc(g, s.output);
    if (ch.target.path === 'rotation') (chans.get(ch.target.node) || chans.set(ch.target.node, []).get(ch.target.node)).push({ clip: an.name, T, O, interp: s.interpolation });
    if (ch.target.path === 'weights') (wts.get(ch.target.node) || wts.set(ch.target.node, []).get(ch.target.node)).push({ clip: an.name, T, O });
  }
  const relAA = (k, q) => {
    let r = qMul(qInv(N[k].rotation || [0, 0, 0, 1]), q); if (r[3] < 0) r = r.map((v) => -v);
    const sn = Math.hypot(r[0], r[1], r[2]); if (sn < 1e-7) return null;
    return { axis: [r[0] / sn, r[1] / sn, r[2] / sn], deg: 2 * Math.atan2(sn, r[3]) * 180 / Math.PI };
  };
  const meta = {};
  const parts = [];
  for (const [re, role] of ROLES[key] || []) {
    for (const [name, k] of byName) {
      const m = re.exec(name); if (!m || parts.some((p) => p.name === name)) continue;
      const list = chans.get(k) || [];
      // 轉軸：取第一個有轉動的關鍵格；所有動畫的角度都換成沿這個軸（同軸反向的取負）
      let axis = null; let mn = 0, mx = 0, dev = 0; const clipR = {};
      for (const c of list) {
        let cmn = Infinity, cmx = -Infinity;
        for (let f = 0; f < c.T.length; f++) {
          const aa = relAA(k, c.O.slice(f * 4, f * 4 + 4)); let d = 0;
          if (aa) { if (!axis) axis = aa.axis; const dot = aa.axis[0] * axis[0] + aa.axis[1] * axis[1] + aa.axis[2] * axis[2]; dev = Math.max(dev, Math.acos(Math.min(1, Math.abs(dot))) * 180 / Math.PI); d = aa.deg * Math.sign(dot); }
          cmn = Math.min(cmn, d); cmx = Math.max(cmx, d);
        }
        clipR[c.clip] = [cmn, cmx];
        mn = Math.min(mn, cmn); mx = Math.max(mx, cmx);
      }
      if (!axis) { console.warn(`  ${key} ${name}：沒有轉動的動畫，略過`); continue; }
      if (dev > 0.5) console.warn(`  ${key} ${name}：不同動畫的轉軸差 ${dev.toFixed(2)}°`);
      // 方向：轉 +10° 後，最後端（前緣類：最前端）的頂點往哪裡移
      const W = world(k), P0 = pts(k);
      const ext = role === 'lef' || role === 'slat' ? P0.reduce((a, b) => (b[2] < a[2] ? b : a)) : P0.reduce((a, b) => (b[2] > a[2] ? b : a));
      const wAxis = rotv(W.q, axis), rel = ext.map((v, c) => v - W.t[c]), moved = rotv(qAxis(wAxis, 10), rel), dsp = moved.map((v, c) => v - rel[c]);
      let flip = false;
      if (['stab', 'flap', 'ail', 'lef', 'slat'].includes(role)) flip = dsp[1] > 0;      // 正角度要往下
      else if (role === 'rud') flip = dsp[0] < 0;      // 正角度 = 後緣往右
      else if (role === 'nozzle') flip = dsp[1] < 0;      // 正角度 = 噴口往上
      else { const one = Object.values(clipR).find(([a, b]) => Math.abs(a) < 1e-3 || Math.abs(b) < 1e-3); flip = one ? one[0] < -1e-3 : false; }      // 單邊的動畫（0 → 打開）
      const sg = flip ? -1 : 1, ax = axis.map((v) => r4(v * sg));
      const lo = flip ? -mx : mn, hi = flip ? -mn : mx;
      const side = /_L(_|$)/.test(name) ? -1 : /_R(_|$)/.test(name) ? 1 : 0;
      const part = { name, role, side, axis: ax, min: r2(lo), max: r2(hi) };
      if (role === 'flap' && key === 'f14') part.idx = +m[2];
      if (role === 'spoiler') part.idx = +m[2];
      if (role === 'nozzle') part.pos = /Upper/.test(name) ? 'upper' : 'lower';
      const poses = {};
      for (const [clip, pk] of Object.entries(POSES)) { const r = clipR[clip]; if (r) { const v = Math.abs(r[0]) > Math.abs(r[1]) ? r[0] : r[1]; poses[pk] = r2(v * sg); } }
      if (Object.keys(poses).length) part.poses = poses;
      part.clips = Object.fromEntries(Object.entries(clipR).map(([c, [a, b]]) => [c, flip ? [r2(-b), r2(-a)] : [r2(a), r2(b)]]));
      parts.push(part);
    }
  }
  // 形變
  const morphs = [];
  for (const re of MORPHS[key] || []) for (const [name, k] of byName) {
    if (!re.test(name)) continue;
    const n = N[k]; if (n.mesh === undefined) continue;
    const W = world(k); const prim = J.meshes[n.mesh].primitives.find((p) => p.targets && p.targets.length); if (!prim) continue;
    const P = acc(g, prim.attributes.POSITION), D = acc(g, prim.targets[0].POSITION);
    let cx = 0, cy = 0; const nv = P.length / 3; for (let v = 0; v < nv; v++) { cx += P[v * 3]; cy += P[v * 3 + 1]; } cx /= nv; cy /= nv;
    let radial = 0, mag = 0;
    for (let v = 0; v < nv; v++) { const rx = P[v * 3] - cx, ry = P[v * 3 + 1] - cy, l = Math.hypot(rx, ry) || 1; radial += (D[v * 3] * rx + D[v * 3 + 1] * ry) / l; mag += Math.hypot(D[v * 3], D[v * 3 + 1], D[v * 3 + 2]); }
    const w = wts.get(k) || [];
    morphs.push({ name, role: 'nozzleMorph', side: /_L$/.test(name) ? -1 : 1, one: radial < 0 ? 'closed' : 'open', meanRadial: r4(radial / nv), meanMove: r4(mag / nv), clips: Object.fromEntries(w.map((c) => [c.clip, [r2(Math.min(...c.O)), r2(Math.max(...c.O))]])) });
  }
  // 尺寸
  const all = pts(byName.get(N[J.scenes[0].nodes[0]].name) ?? J.scenes[0].nodes[0], null, 1);
  const allPts = [];
  for (const r of J.scenes[0].nodes) for (const p of pts(r, null, 1)) allPts.push(p);
  const bb = (P) => { const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; for (const p of P) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], p[c]); mx[c] = Math.max(mx[c], p[c]); } return { mn, mx }; };
  void all;
  const B = bb(allPts);
  meta.length = r2(B.mx[2] - B.mn[2]); meta.span = r2(B.mx[0] - B.mn[0]); meta.height = r2(B.mx[1] - B.mn[1]);
  // 噴口：尾焰的位置（噴口中心、最後端）
  const nozzleGroups = key === 'f14' ? [['Exhaust_Rim_L'], ['Exhaust_Rim_R']] : key === 'f22' ? [['Nozzle_Upper_L', 'Nozzle_Lower_L'], ['Nozzle_Upper_R', 'Nozzle_Lower_R']] : [[...byName.keys()].filter((n) => /^Nozzle_Petal_\d+$/.test(n))];
  meta.engines = nozzleGroups.map((gr) => { const P = gr.flatMap((n) => pts(byName.get(n))); const b = bb(P); return [r3((b.mn[0] + b.mx[0]) / 2), r3((b.mn[1] + b.mx[1]) / 2), r3(b.mx[2])]; });
  // 翼尖：最外側的頂點（F-14：全後掠時；舊的 F-14 模型靜止姿勢就是全後掠，HUD、凝結雲寬度沿用這個意思）
  let tipPts = allPts;
  if (key === 'f14') {
    meta.sweepDeg = parts.length ? null : null;
    const wl = byName.get('wing_L'), wr = byName.get('wing_R');
    // 47.02（導演：「完全後掠角度還不夠後掠，要跟尾翼閉合」）：模型的 Display_Wing_L 只擺到 48°，Display_Wing_Parking_Pose 擺到 55°（主翼與水平尾翼閉合）；
    //   完全後掠取模型裡所有主翼動畫的最大角度（= 模型自己的關節上限）
    let full = 0, wax = null;
    for (const wclip of (chans.get(wl) || []).filter((c) => c.clip === 'Display_Wing_L' || c.clip === 'Display_Wing_Parking_Pose'))
      for (let f = 0; f < wclip.T.length; f++) { const aa = relAA(wl, wclip.O.slice(f * 4, f * 4 + 4)); if (aa && aa.deg > full) { full = aa.deg; wax = aa.axis; } }
    meta.sweepDeg = r2(full); meta.spreadDeg = 0;
    const over = new Map([[wl, qMul(N[wl].rotation || [0, 0, 0, 1], qAxis(wax, full))], [wr, qMul(N[wr].rotation || [0, 0, 0, 1], qAxis([wax[0], -wax[1], wax[2]], full))]]);
    tipPts = []; for (const r of J.scenes[0].nodes) for (const p of pts(r, over, 1)) tipPts.push(p);
    const Bs = bb(tipPts); meta.spanSwept = r2(Bs.mx[0] - Bs.mn[0]);
    meta.wingAxis = wax.map(r4);
    meta.lockout = lockout(J, g, N, byName, chans, relAA);
  }
  const tip = tipPts.reduce((a, b) => (b[0] > a[0] ? b : a));
  meta.wingtip = tip.map(r2);
  meta.rig = { parts, morphs };
  return meta;
}

/**
 * F-14 襟翼鎖定：Display_Wing_Sweep_Flap_Lockout 裡，三片後緣襟翼做 ±20° 的展示擺動（20·sin(πt + φ)，三片相位不同），
 *   擺動幅度乘上一個包絡（1 = 可動、0 = 鎖住）。主翼後掠時，包絡由內到外依序降到 0，主翼回來時依序恢復。
 *   這裡把包絡對應到主翼的後掠角：free = 包絡還是 1 的最大後掠角、lock = 包絡已經是 0 的最小後掠角（兩趟都算，取保守的：越早鎖越好）。
 *   主翼完全不動（後掠 0°、動畫開頭）時襟翼是自由的；後掠 0° 的那幾格（去程主翼起動前的預先收起）不算進 lock。
 */
function lockout(J, g, N, byName, chans, relAA) {
  const clip = 'Display_Wing_Sweep_Flap_Lockout';
  const wl = byName.get('wing_L');
  const wc = (chans.get(wl) || []).find((c) => c.clip === clip);
  const sweepAt = (t) => { const T = wc.T; let f = 0; while (f < T.length - 2 && T[f + 1] < t) f++; const u = Math.max(0, Math.min(1, (t - T[f]) / (T[f + 1] - T[f]))); const a = relAA(wl, wc.O.slice(f * 4, f * 4 + 4)), b = relAA(wl, wc.O.slice(f * 4 + 4, f * 4 + 8)); return (a ? a.deg : 0) * (1 - u) + (b ? b.deg : 0) * u; };
  const out = [];
  for (const idx of [1, 2, 3]) {
    const res = {};
    for (const side of ['L', 'R']) {
      const k = byName.get(`Wing_Rear_Panel_${side}_${idx}`);
      const c = (chans.get(k) || []).find((x) => x.clip === clip);
      const ang = []; let axis = null;
      for (let f = 0; f < c.T.length; f++) { const aa = relAA(k, c.O.slice(f * 4, f * 4 + 4)); let d = 0; if (aa) { if (!axis) axis = aa.axis; d = aa.deg * Math.sign(aa.axis[0] * axis[0] + aa.axis[1] * axis[1] + aa.axis[2] * axis[2]); } ang.push(d); }
      // 擺動的相位：動畫開頭（主翼還沒動、包絡 = 1）用最小平方法配 a·sin(πt) + b·cos(πt)
      let ss = 0, sc = 0, cc = 0, ys = 0, yc = 0;
      for (let f = 0; f < c.T.length; f++) { const t = c.T[f]; if (t > 2.4) break; if (t < 0.5) continue; const s = Math.sin(Math.PI * t), co = Math.cos(Math.PI * t); ss += s * s; sc += s * co; cc += co * co; ys += ang[f] * s; yc += ang[f] * co; }
      const det = ss * cc - sc * sc, a = (ys * cc - yc * sc) / det, b = (yc * ss - ys * sc) / det, A = Math.hypot(a, b), ph = Math.atan2(b, a);
      let resid = 0, nres = 0;
      const samples = [];
      for (let f = 0; f < c.T.length; f++) {
        const t = c.T[f], w = A * Math.sin(Math.PI * t + ph);
        if (t <= 2.4 && t >= 0.5) { resid = Math.max(resid, Math.abs(ang[f] - w)); nres++; }
        if (Math.abs(w) < A * 0.2) continue;      // 擺動接近 0 的時候除不準
        const env = Math.max(0, Math.min(1.2, ang[f] / w));
        samples.push({ t, sweep: sweepAt(t), env });
      }
      // 保守：去程、回程都算，只要在某個後掠角看過「開始收」（包絡 < 0.98）就從那裡開始收、看過「鎖住」（< 0.02）就從那裡鎖住。
      //   主翼完全沒動（< 0.05°）的格子不算（去程起動前的預先收起是照時間做的，不是照角度）
      // 分成去程（後掠角增加）與回程（減少）兩趟；每一趟裡包絡對後掠角是單調的。
      //   取樣在擺動接近 0 的地方會跳過，真正的轉折點在兩個取樣之間：一律取「更早收、更早鎖」的那一邊（比模型保守）。
      //   主翼完全沒動（< 0.05°）的格子不算（去程起動前的預先收起是照時間做的，不是照角度）
      const tPeak = samples.reduce((a, b) => (b.sweep > a.sweep ? b : a)).t;
      const passes = [samples.filter((s) => s.t <= tPeak && s.sweep > 0.05), samples.filter((s) => s.t > tPeak && s.sweep > 0.05)];
      let free = Infinity, lock = Infinity;
      for (const P of passes) {
        if (!P.length) continue;
        const sw = P.map((s) => s.sweep);
        const pLock = Math.max(...P.filter((s) => s.env >= 0.02).map((s) => s.sweep), -1);      // 還沒鎖住的最大後掠角
        lock = Math.min(lock, pLock >= 0 ? pLock : Math.min(...sw));      // 這一趟一動就是鎖住的：取這一趟最小的後掠角
        const drop = Math.min(...P.filter((s) => s.env < 0.98).map((s) => s.sweep));      // 開始收的後掠角
        const pFree = Math.max(...P.filter((s) => s.env >= 0.98 && s.sweep < drop).map((s) => s.sweep), 0);
        free = Math.min(free, pFree);
      }
      if (!(free < lock)) free = 0;
      res[side] = { amp: r2(A), phaseDeg: r2(ph * 180 / Math.PI), fitErrDeg: r2(resid), free: r2(free), lock: r2(lock) };
    }
    // 左右取保守值
    out.push({ idx, free: Math.min(res.L.free, res.R.free), lock: Math.min(res.L.lock, res.R.lock), L: res.L, R: res.R });
  }
  return out;
}

const json = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
for (const key of ['f14', 'f22', 'f35']) {
  if (ONLY && key !== ONLY) continue;
  const m = analyse(key);
  const old = json[key] || {};
  const e = { length: m.length, span: m.span, height: m.height, sweepDeg: m.sweepDeg ?? 0 };
  if (key === 'f14') { e.spreadDeg = 0; e.spanSwept = m.spanSwept; e.wingAxis = m.wingAxis; }
  e.wingtip = m.wingtip; e.engines = m.engines;
  e.rig = m.rig;
  if (m.lockout) e.rig.lockout = m.lockout;
  e.source = '46.xx 導演提供的可動模型（tools/process_rigged_models.mjs、tools/rig_from_glb.mjs）';
  json[key] = e;
  console.log(`== ${key}  長 ${m.length}（舊 ${old.length}）寬 ${m.span}（舊 ${old.span}）${m.spanSwept ? `全後掠寬 ${m.spanSwept}` : ''} 高 ${m.height}（舊 ${old.height}）`);
  console.log(`   引擎 ${JSON.stringify(m.engines)}（舊 ${JSON.stringify(old.engines)}）翼尖 ${JSON.stringify(m.wingtip)}（舊 ${JSON.stringify(old.wingtip)}）`);
  for (const p of m.rig.parts) console.log(`   ${p.name.padEnd(22)} ${p.role.padEnd(7)} 側 ${String(p.side).padStart(2)} 軸 ${p.axis.map((v) => v.toFixed(3)).join(',').padEnd(22)} ${p.min}～${p.max}°${p.poses ? ' 定格 ' + JSON.stringify(p.poses) : ''}`);
  for (const p of m.rig.morphs) console.log(`   ${p.name.padEnd(22)} 形變 weight 1 = ${p.one}（平均徑向位移 ${p.meanRadial}）`);
  if (m.lockout) for (const l of m.lockout) console.log(`   襟翼 ${l.idx}：後掠 ≤ ${l.free}° 可動，≥ ${l.lock}° 鎖住（左 ${JSON.stringify(l.L)} 右 ${JSON.stringify(l.R)}）`);
}
// 格式：每個機種一段，可動零件一行一個（數字陣列不拆行）
const fmt = (v, ind) => {
  if (Array.isArray(v) && v.every((x) => typeof x !== 'object' || x === null)) return JSON.stringify(v);
  if (Array.isArray(v)) return '[\n' + v.map((x) => ind + ' ' + (x && typeof x === 'object' && !Array.isArray(x) && ind.length >= 2 ? JSON.stringify(x) : fmt(x, ind + ' '))).join(',\n') + '\n' + ind + ']';
  if (v && typeof v === 'object') { const ks = Object.keys(v); if (ind.length >= 3) return JSON.stringify(v); return '{\n' + ks.map((k) => ind + ' ' + JSON.stringify(k) + ': ' + fmt(v[k], ind + ' ')).join(',\n') + '\n' + ind + '}'; }
  return JSON.stringify(v);
};
fs.writeFileSync(JSON_PATH, fmt(json, '') + '\n');
console.log('寫入', JSON_PATH);
