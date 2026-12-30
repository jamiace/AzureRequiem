// 一場打完後的戰鬥記錄（sim.rec）縮成幾個數字，和 C++ 的 Recorder 比（rec_digest.h）
const fin = (v: number) => (Number.isFinite(v) ? v : -1), sum = (a: number[]) => a.reduce((q, v) => q + v, 0);
export const recDigest = (r: any) => ({
  d: r.duration, r: r.result || '',
  u: [...r.units.values()].map((u: any) => [u.label, u.type, u.side, u.kind, !!u.ace, !!u.boss, !!u.tgt, u.killed, u.t.length, (u.cut || []).length, fin(u.end), ...['x', 'y', 'z', 'h', 'p', 'r', 'ux', 'uy', 'uz'].map((k) => sum(u[k]))]),
  k: r.kills.map((k: any) => [k.victimLabel, k.killerLabel, k.victimSide, k.killerSide || '', k.victimType, k.cause, k.byPlayer, k.ground, !!k.part, !!k.ace, !!k.boss, k.t, k.x, k.y, k.z, k.value, k.size || 0, k.hold || 60]),
  m: [...r.missiles.values()].map((m: any) => [m.side, m.hit, m.t.length, fin(m.end), sum(m.x)]),
  n: r.nukes.map((n: any) => [n.side, n.t, n.x, n.waveR]), b: r.beams.map((b: any) => [b.t.length, fin(b.end), b.fade, sum(b.e)]),
});
