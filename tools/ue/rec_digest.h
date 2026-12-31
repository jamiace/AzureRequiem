// 一場打完後的戰鬥記錄和網頁版比（rec-digest.ts）。用到 chk、near、str（各比對程式自己的）
#pragma once
static double recFin(double v) { return std::isinf(v) ? -1 : v; }
static double recSum(const std::vector<float>& v) { double s = 0; for (float q : v) s += q; return s; }
static void recDigest(const Value& g, const Recorder& r, const std::string& P) {
  near(g["d"], r.duration, 1e-6, P + "記錄長度"); str(g["r"], r.result, P + "結果");
  chk(g["u"].size() == r.units.size(), P + "航跡數"); chk(g["k"].size() == r.kills.size(), P + "擊墜數"); chk(g["m"].size() == r.missiles.size(), P + "飛彈數"); chk(g["n"].size() == r.nukes.size(), P + "核爆數"); chk(g["b"].size() == r.beams.size(), P + "震盪束數");
  for (size_t i = 0; i < std::min(g["u"].size(), r.units.size()); i++) {
    const Value& q = g["u"][i]; const RecUnit& u = r.units[i]; const std::string W = P + "航跡 " + u.label + " ";
    str(q[0], u.label, W + "名字"); str(q[1], u.type, W + "機型"); str(q[2], u.side, W + "哪一邊"); str(q[3], u.kind, W + "種類");
    const bool b[] = { u.ace, u.boss, u.tgt, u.killed }; for (size_t k = 0; k < 4; k++) chk(q[4 + k].asBool() == b[k], W + "旗標 " + std::to_string(k));
    near(q[8], double(u.t.size()), 0, W + "筆數"); near(q[9], double(u.cut.size()), 0, W + "斷點"); near(q[10], recFin(u.end), 1e-3, W + "結束");
    const std::vector<float>* v[] = { &u.x, &u.y, &u.z, &u.h, &u.p, &u.r, &u.ux, &u.uy, &u.uz }; for (size_t k = 0; k < 9; k++) near(q[11 + k], recSum(*v[k]), k < 3 ? 1.01 : 0.0025, W + "總和 " + std::to_string(k));
  }
  for (size_t i = 0; i < std::min(g["k"].size(), r.kills.size()); i++) {
    const Value& q = g["k"][i]; const RecKill& k = r.kills[i]; const std::string W = P + "擊墜 " + std::to_string(i) + " ";
    const std::string* s[] = { &k.victimLabel, &k.killerLabel, &k.victimSide, &k.killerSide, &k.victimType, &k.cause }; for (size_t j = 0; j < 6; j++) str(q[j], *s[j], W + "文字 " + std::to_string(j));
    const bool b[] = { k.byPlayer, k.ground, k.part, k.ace, k.boss }; for (size_t j = 0; j < 5; j++) chk(q[6 + j].asBool() == b[j], W + "旗標 " + std::to_string(j));
    const double v[] = { k.t, k.x, k.y, k.z, k.value, k.size, k.hold }; for (size_t j = 0; j < 7; j++) near(q[11 + j], v[j], 1e-5, W + "數字 " + std::to_string(j));
  }
  size_t i = 0; for (auto& it : r.missiles) { if (i >= g["m"].size()) break; const Value& q = g["m"][i++]; const RecMissile& m = it.second; const std::string W = P + "飛彈 " + std::to_string(i) + " "; str(q[0], m.side, W + "哪一邊"); chk(q[1].asBool() == m.hit, W + "命中"); near(q[2], double(m.t.size()), 0, W + "筆數"); near(q[3], recFin(m.end), 1e-3, W + "結束"); near(q[4], recSum(m.x), 1.01, W + "位置"); }
  for (size_t k = 0; k < std::min(g["n"].size(), r.nukes.size()); k++) { const Value& q = g["n"][k]; const RecNuke& n = r.nukes[k]; str(q[0], n.side, P + "核爆哪一邊"); near(q[1], n.t, 1e-6, P + "核爆時間"); near(q[2], n.x, 1e-5, P + "核爆位置"); near(q[3], n.waveR, 1e-6, P + "核爆半徑"); }
  for (size_t k = 0; k < std::min(g["b"].size(), r.beams.size()); k++) { const Value& q = g["b"][k]; const RecBeam& n = r.beams[k]; near(q[0], double(n.t.size()), 0, P + "震盪束筆數"); near(q[1], recFin(n.end), 1e-3, P + "震盪束結束"); near(q[2], n.fade, 1e-6, P + "震盪束淡出"); near(q[3], recSum(n.e), 1.01, P + "震盪束位置"); }
}
