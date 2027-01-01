// 測試用的代飛（不是遊戲內容）：把內建自動飛行不會的補上，看第二、三關不改血量、不開不死打不打得贏。
//   只碰玩家自己的操縱桿、扳機、選兵裝、選目標，做的事都是人用手把做得到的；敵人、武器、規則一個都不改。
//   掛在 Sim::playerManual（自動飛行算完之後、飛行之前）。平常照內建自動飛行，下面這幾段才接手：
//   第三關 往隧道、隧道裡：照 Hastur 走的那條線飛，跟在 700～1,000 m 後面，順便打；城市段：咬後面、近距離才射、省彈
//   第二關 ANZU 段：機體剩不到一半、或飛彈快沒了就飛出戰場補給（內建自動飛行要等全部打光才走，常常拖到被打下來）
//   工具：tools/ue/playthrough（模式 human）；Unreal：-AzrBattleAI -AzrHuman
#pragma once
#include "../Sim/AzrAIController.h"
#include "../Sim/AzrFlightBridge.h"
#include "../Sim/AzrHastur.h"
#include "../Sim/AzrM3Geo.h"
#include "../Sim/AzrSim.h"
#include "../Sim/AzrStingray.h"
#include "../Sim/AzrTerrain.h"

namespace azr { namespace sim {

class TestPilot {
public:
  double LeaveHp = .5, LeaveAmmo = .12;      // 第二關什麼時候回去補給
  std::string note;                      // 現在在做什麼（紀錄用）
  void Step(Sim& s, Aircraft& a) {
    dt = clamp(s.time - was, 1e-3, 0.1); was = s.time; sim = &s; ac = &a; note.clear();
    if (!s.result.empty() || s.cine()) return;
    if (s.m3) Stage3(*s.m3); else if (s.s2) Stage2(*s.s2);
  }

  /** 拍第二關用（azr.AnzuFace）：跟在 ANZU 後面 Keep 公尺、低 Keep×.09 公尺，跟它平行飛（azr.AnzuFaceLow 改低幾成）：它就在畫面上半，不被自己的尾流擋住。負的＝高 .10 倍（近防雷射只掃比 ANZU 高的飛機，拍雷射用 -650） */
  // azr.AnzuShot：飛到旁邊以後一直對著這一點飛，不管 ANZU 去哪
  void See(const Vector3& P) { seePt.copy(P); bSee = true; }
  void Face(Sim& s, Aircraft& a, double Want, double Low = -1, double Beam = 0) {
    const double Keep = std::fabs(Want), Up = Want < 0 ? .10 : Low >= 0 ? -Low : -.09;
    dt = clamp(s.time - was, 1e-3, 0.1); was = s.time; sim = &s; ac = &a; if (!s.s2 || !s.s2->hull || s.cine() || s.s2->sinking) return;
    if (s.time < was) bSee = false; else if (bSee) { dt = clamp(s.time - was, 1e-3, 0.1); was = s.time; sim = &s; ac = &a; Vector3 aim; aim.subVectors(seePt, a.pos()); Steer(aim.normalize(), true); Speed(235); return; }
    const StingrayDirector& z = *s.s2; Vector3 to; to.subVectors(z.pos, a.pos()).addScaledVector(z.fwd, -Keep); to.y += Up * Keep; const double ahead = to.dot(z.fwd);
    Vector3 aim(to); aim.addScaledVector(z.vel, clamp(to.length() / 150, 5, 12));
    // azr.AnzuFaceBeam：充能到開火後 12 秒看光束。正的＝機頭慢慢轉去看光束上離 ANZU 幾公尺的地方；負的＝充能時就掉頭平飛離開 ANZU、偏開這麼多度，光束從背後過來、打進前面的雲
    if (Beam != 0) { if (z.beam.charge > .05 || z.beam.firing) seeUntil = s.time + 12;
      if (s.time < seeUntil && s.time > seeUntil - 13) {
        if (Beam > 0) { aim.subVectors(z.pos, a.pos()).addScaledVector(z.beam.dir, Beam); aim.y -= .06 * aim.length(); }
        else { if (s.time < firedAt) firedAt = -99; if (z.beam.firing && s.time > firedAt + 6) firedAt = s.time;
          // 開火前偏左 |Beam| 度，開火後機頭壓低 9 度，偏的角度慢慢轉到另一邊：飛近時洞一直留在畫面右半，不會被自己的飛機擋住
          const bool Shot = s.time - firedAt < 14; aim.subVectors(a.pos(), z.pos); if (Shot) aim.copy(z.beam.dir); aim.y = 0; aim.normalize(); const double q = (Shot ? -Beam * std::max(-.9, .8 - .17 * (s.time - firedAt)) : -Beam) * DEG, c = std::cos(q), d = std::sin(q), x = aim.x; aim.x = x * c + aim.z * d; aim.z = -x * d + aim.z * c; aim.y = Shot ? -.16 : -.05; }
        aim.normalize(); const double off = Off(aim), most = Beam < 0 ? (s.time - firedAt < 14 ? .07 : 9) : .05, k = off > most ? most / off : 1; Vector3 f(a.state.fwd); f.multiplyScalar(1 - k).addScaledVector(aim, k); aim.copy(f); } }      // 慢慢轉過去，不側翻
    Steer(aim.normalize(), true); Speed(Beam < 0 && s.time < seeUntil ? 235 : z.vel.length() + clamp(ahead / 8, -60, 200));      // 放慢：到音速時機身會包一團白霧，擋住要看的雲
  }

private:
  Sim* sim = nullptr; Aircraft* ac = nullptr; Vector3 seePt; bool bSee = false; double was = 0, dt = 1. / 60, sP = 0, sR = 0, sY = 0, thr = .5, shotAt = -9, seeUntil = -99, firedAt = -99; int leg = 0;

  double Off(const Vector3& dir) const { return jsm::acos(clamp(dir.dot(ac->state.fwd), -1, 1)); }
  static double Smooth(double x) { return smooth01(x); }
  /** 把機頭轉到 aim（單位向量）。跟內建自動飛行的 demoSteer 同一套：小角度直接推桿和側傾，大角度先滾到升力面再拉 */
  void Steer(const Vector3& aim, bool hard) {
    const FlightState& s = ac->state; const AircraftDefinition& def = *ac->def; Quaternion qi; qi.copy(s.quat).invert(); Vector3 l; l.copy(aim).applyQuaternion(qi);
    const double off = jsm::acos(clamp(-l.z, -1, 1)), pMax = std::max(1e-3, turnRef(def, s.speed)), rMax = std::max(1e-3, rollRef(def, s.speed)), yMax = std::max(1e-3, def.yawRate * DEG);
    const double aY = jsm::atan2(l.y, -l.z), aX = jsm::atan2(l.x, -l.z), fine = 1 - Smooth((off - .2) / .25), lvl = (1 - Smooth((off - .03) / .05)) * (1 - Smooth((std::fabs(s.pitchRate) - .04) / .06));
    const double pF = clamp((3 * aY - .55 * s.pitchRate) / pMax, -1, 1), yF = clamp((1.1 * aX - .6 * s.yawRate) / yMax, -1, 1), rF = clamp((3.2 * aX - 1.3 * lvl * s.bank() - .35 * s.rollRate) / rMax, -1, 1);
    const double re = jsm::atan2(l.x, l.y), rB = clamp((4 * re - .6 * s.rollRate) / rMax, -1, 1), in = jsm::cos(clamp(re, -kPi / 2, kPi / 2)), pB = std::max(0., in) * std::max(0., in) * clamp(off * (hard ? 4 : 2.6) / (pMax * .6), 0, 1);
    Put(pF * fine + pB * (1 - fine), rF * fine + rB * (1 - fine), yF * fine + clamp(l.x * 1.5, -1, 1) * .3 * (1 - fine));
  }
  /** 機砲瞄準：連目標的角速度一起跟（內建自動飛行的 trackSteer） */
  void Track(const Aircraft& t, const Vector3& dir, double range) { Vector3 rel, w; rel.subVectors(t.state.vel, ac->state.vel); w.copy(rel).addScaledVector(dir, -rel.dot(dir)).divideScalar(range); Rate(w, dir); }
  /** 機頭要對準 dir，而 dir 自己每秒轉 w */
  void Rate(const Vector3& w0, const Vector3& dir) {
    const FlightState& s = ac->state; const AircraftDefinition& def = *ac->def; Vector3 m(w0), l; m.addScaledVector(dir, 4).addScaledVector(s.fwd, -4); Quaternion qi; qi.copy(s.quat).invert(); l.copy(m).applyQuaternion(qi);
    const double up = l.y, rt = l.x, mag = std::hypot(up, rt), sg = up < 0 ? -1 : 1, w = Smooth((mag - .01) / .04), re = jsm::atan2(rt * sg, std::fabs(up));
    const double pMax = std::max(1e-3, turnRef(def, s.speed)), rMax = std::max(1e-3, rollRef(def, s.speed)), yMax = std::max(1e-3, def.yawRate * DEG);
    sP = clamp((up + .6 * (up - s.pitchRate)) / pMax, -1, 1); sR = clamp((4 * re * w - .45 * s.rollRate) / rMax, -1, 1); sY = clamp((rt + .6 * (rt - s.yawRate)) / yMax, -1, 1); Set();
  }
  void Put(double p, double r, double y) { const double k = std::min(1., dt / .03); sP += (p - sP) * k; sR += (r - sR) * k; sY += (y - sY) * k; Set(); }
  void Set() { ControlInput& i = ac->input; i.pitch = sP; i.roll = sR; i.yaw = sY; i.highG = i.psm = i.autoLevel = false; }
  void Speed(double want) {
    const double e = want - ac->state.speed; thr += clamp(clamp(.5 + e / 25, 0, 1) - thr, -1.5 * dt, 1.5 * dt); ac->input.throttle = e > 40 ? 1 : thr; ac->input.brake = e < -12 ? clamp(-e / 50, .2, 1) : 0; if (ac->input.brake > 0) ac->input.throttle = 0;
  }
  int Slot(const char* id) const { const auto& v = ac->weapons->slots; for (size_t i = 0; i < v.size(); i++) if (v[i].def->id == id && v[i].ammo > 0) return int(i); return -1; }
  /** 選目標和兵裝；內建自動飛行記得是「玩家自己選的」，不會每一步搶回去 */
  void Pick(Aircraft* t, int slot) { if (slot >= 0) { ac->ai->manualWeapon = slot; ac->weapons->select(slot); } ac->ai->manualTarget = t; ac->ai->manualAt = sim->time; ac->target = t; ac->cmdFire = ac->cmdGun = false; }
  bool Danger() const {      // 飛彈快到了：這時候讓內建自動飛行閃
    for (const Missile* m : ac->incoming) { if (!m->alive) continue; const double d = m->pos.distanceTo(ac->pos()); if (d / std::max(150., m->speed) < 3) return true; } return false;
  }
  int Flying(const Aircraft& t) const { int n = 0; for (const Missile* m : sim->missiles) if (m->alive && m->owner == ac && m->target == &t) n++; return n; }
  void Gun(const Aircraft& t, double R) {
    if (R > 1300) return; Vector3 lead; gunSolution(*ac, t, lead); lead.sub(ac->pos()); const double d = std::max(1., lead.length()); lead.divideScalar(d);
    if (Off(lead) < std::max(.008, (t.radius() * .7) / d)) ac->cmdGun = true;
  }

  // ------------------------------------------------------------ 第二關
  bool leaving = false;
  void Stage2(StingrayDirector& b) {
    if (b.stage != "boss" || !ac->active()) { leaving = false; return; }
    double left = 0, full = 0; for (const auto& w : ac->weapons->slots) { left += w.ammo * w.def->damage; full += w.maxAmmo * w.def->damage; }
    const double hp = ac->hp / ac->maxHp, k = full > 0 ? left / full : 0;
    if (!leaving && (hp < LeaveHp || k < LeaveAmmo)) leaving = true; else if (leaving && hp > .95 && k > .95) leaving = false;
    if (!leaving) return;
    note = "回去補給"; if (Danger() || ac->ai->note.rfind("BEAM", 0) == 0 || ac->ai->note == "PULL UP" || ac->ai->note == "HULL AVOID") return;
    const Vector3& p = ac->pos(); Vector3 d; if (std::fabs(p.x) > std::fabs(p.z)) d.set(p.x > 0 ? 1 : -1, 0, 0); else d.set(0, 0, p.z > 0 ? 1 : -1);      // 最近的邊
    if (b.hull) { Vector3 r; r.subVectors(b.hull->pos(), p); r.y = 0; if (r.length() < 6000 && r.normalize().dot(d) > .3) { Vector3 e(-d.z, 0, d.x); if (e.dot(r) > 0) e.multiplyScalar(-1); d.copy(e); } }      // ANZU 擋在那個方向就先繞開
    d.y = clamp((9000 - p.y) / 9000, -.25, .25); d.normalize(); Steer(d, true); Speed(900); ac->cmdFire = ac->cmdGun = false;
  }

  // ------------------------------------------------------------ 第三關
  void Stage3(HasturDirector& m) {
    if (!m.hastur || !m.hastur->active()) return;
    { const double v = m.hastur->pos().distanceTo(seen) / dt; if (v > 100 && v < 900) real += (v - real) * std::min(1., dt); seen = m.hastur->pos(); }      // 眼睛看到的實際速度，不是他機體上寫的
    // Hastur 往隧道飛得比 F-14 快（實際每秒約 510 m），等他出發才追一定跟丟：玩過一次的人會先到隧道口外等，讓他從旁邊過去再跟進去
    if (m.phase == "ys1" && m.ys && !Danger()) { const double his = m.ys->left + 7100 / real, mine = ac->pos().distanceTo(M3_TUNNEL()[0]) / 380; if (mine > his - 10 || going) { going = true; Tunnel(m, his); return; } }
    if ((m.phase == "chase" || m.phase == "tunnel") && m.marker) { Tunnel(m, m.phase == "chase" ? m.hastur->pos().distanceTo(M3_TUNNEL()[0]) / real : 0); return; }
    if (m.phase == "city") Hunt(*m.hastur, m);
  }
  std::vector<Vector3> line; bool going = false; Vector3 seen; double real = 510;
  /** 照 Hastur 走的線：洞口外兩個點、隧道中心線、出洞後再直飛 1.5 km */
  void Tunnel(HasturDirector& m, double his) {
    Aircraft& h = *m.hastur; const auto& T = M3_TUNNEL(); Vector3& p = ac->pos();
    if (line.empty()) {
      Vector3 v; v.subVectors(T[0], T[1]).setY(0).normalize(); static constexpr double In[4][2] = {{7000, 420}, {4500, 220}, {2200, 60}, {700, 9}}; for (const auto& q : In) { Vector3 w(T[0]); w.addScaledVector(v, q[0]); w.y = T[0].y + q[1]; line.push_back(w); }
      for (const Vector3& q : T) { Vector3 w(q); w.y += 7; line.push_back(w); }
      Vector3 e; e.subVectors(T[T.size() - 1], T[T.size() - 2]).setY(0).normalize(); Vector3 w(T[T.size() - 1]); w.addScaledVector(e, 500); w.y += 25; line.push_back(w); w.addScaledVector(e, 1500); w.y += 500; line.push_back(w); leg = -1;
    }
    if (leg < 0) {      // 從哪裡接上去：已經在洞口前面、方向差不多就直接接，不然先飛到遠一點的點
      Vector3 v; v.subVectors(line[0], line[3]).setY(0).normalize(); Vector3 r; r.subVectors(p, T[0]); const double out = r.dot(v); Vector3 q(r); q.addScaledVector(v, -out); q.y = 0; const double lat = q.length();
      leg = 0; while (leg < 2 && out < Out(leg) + lat * .5) leg++;
    }
    const int last = int(line.size()) - 1; const auto at = [&](int i) -> const Vector3& { return line[size_t(i)]; };
    const auto past = [&](int i) { if (i >= last) return false; Vector3 d, r; return r.subVectors(p, at(i)).dot(d.subVectors(at(i + 1), at(i))) > 0; };
    while (leg < last && ((past(leg) && p.distanceTo(at(leg)) < 1500) || p.distanceTo(at(leg)) < (leg < 3 ? 250 : 30))) leg++;
    // 前面 look 公尺的點
    const auto ahead = [&](double look) { Vector3 aim(at(leg)); if (leg > 0) {
      Vector3 ab, ap; ab.subVectors(at(leg), at(leg - 1)); const double L = std::max(1., ab.length()); double u = clamp(ap.subVectors(p, at(leg - 1)).dot(ab) / (L * L), 0, 1); double left = L * (1 - u); int k = leg;
      if (leg <= 3 || true) { if (look <= left) { aim.copy(at(k - 1)).addScaledVector(ab, u + look / L); } else { look -= left; while (k < last) { const double l2 = at(k).distanceTo(at(k + 1)); if (look <= l2) { Vector3 d; d.subVectors(at(k + 1), at(k)); aim.copy(at(k)).addScaledVector(d, look / l2); break; } look -= l2; k++; } if (k >= last) aim.copy(at(last)); } }
    } return aim; };
    const double v = ac->state.speed; Vector3 aim = ahead(v * (leg < 3 ? 1.6 : .8));
    const double R = h.pos().distanceTo(p); Vector3 dir; dir.subVectors(aim, p).normalize();
    // 外面有山：前面 3 秒的地面比自己高就先拉高
    if (leg < 3) { for (double t = .5; t < (azr::RealTurn() ? 9 : 5); t += .5) { Vector3 q(p); q.addScaledVector(ac->state.vel, t); const double need = terrainHeight(q.x, q.z) + 60 - q.y; if (need > 0) dir.y = std::max(dir.y, clamp(need / (ac->state.speed * t) + .05, 0, .7)); } dir.normalize(); }
    // 用速度方向修，不用機頭：攻角會讓路線偏
    Vector3 slip(ac->state.vel); slip.normalize().sub(ac->state.fwd); dir.addScaledVector(slip, leg < 4 ? -.8 : -1).normalize();
    if (leg >= 4) { Vector3 a = ahead(v * .1), b = ahead(v * .6), c = ahead(v * 1.1), w, x; w.subVectors(c, b).normalize(); x.subVectors(b, a).normalize(); w.sub(x).multiplyScalar(2); Rate(w, dir); }      // 隧道裡：連彎道的轉彎率一起帶
    else Steer(dir, true);
    const double far = p.distanceTo(T[0]);      // 算好時間：他到洞口時自己在洞口外 600 m；他進去之後 345（彎道半徑 1,800 m，再快 F-14 轉不過）
    const double in = clamp(real + (R - 800) / 8, 170, 345);      // 隧道裡離他約 800 m：貼到一百多公尺，王牌難度會被他打下來；1,200 m 會被彎道擋住視線超過 15 秒，算跟丟
    Speed(leg >= 4 || far < 900 ? in : his < 1 ? std::sqrt(345. * 345 + 2 * 12 * (far - 900)) : clamp((far - 600) / his, 190, 500)); ac->cmdFlare = false;
    note = "線 " + std::to_string(leg) + "/" + std::to_string(last) + " 離洞 " + std::to_string(int(far)) + " 目標高 " + std::to_string(int(aim.y)) + " 他還有 " + std::to_string(int(his)) + " 偏 " + std::to_string(int(100 * Off(dir)));
    Shoot(h, R, leg < 4);
  }
  static double Out(int i) { return i == 0 ? 7000 : i == 1 ? 4500 : 2200; }
  /** 射不射：鎖定了、夠近、不在電漿裡、天上最多兩枚 */
  void Shoot(Aircraft& h, double R, bool missiles) {
    Vector3 d; d.subVectors(h.pos(), ac->pos()).normalize(); const double off = Off(d); const int q = Slot("QAAM"), a4 = Slot("4AAM"), ms = Slot("MSL");
    const bool cap = sim->m3 && sim->m3->phase != "city" && h.hp <= h.maxHp * (1 - M3().preCityCap) + .01;
    Pick(&h, q >= 0 && off > .3 ? q : ms >= 0 ? ms : q >= 0 ? q : a4); if (cap || h.plasmaOn()) return;
    WeaponSystem& w = *ac->weapons;
    if (missiles && w.current()->def->kind != "laser" && w.hasLock(&h) && w.readyRails() > 0 && R < 1700 && R > 180 && Flying(h) < 2 && sim->time - shotAt > .6) { ac->cmdFire = true; shotAt = sim->time; }
    Gun(h, R);
  }
  /** 他比自己快很多、追不到時：待在他繞的圈子裡面，不追，只轉機頭，用雷射（不用算前置量）打；帶飛彈的迎面近了才射 */
  void Inside(Aircraft& h, HasturDirector& m) {
    const Vector3& p = ac->pos(); Vector3 r; r.subVectors(h.pos(), p); const double R = r.length(); r.normalize(); Vector3 c(m.center->pos()); c.y += 900; const double out = std::hypot(p.x - c.x, p.z - c.z);
    WeaponSystem& w = *ac->weapons; const int L = Slot("TLS"), Q = Slot("QAAM"), S = Slot("MSL"), A4 = Slot("4AAM"); const bool beam = L >= 0; const bool on = w.laser.on; ac->cmdFlare = !ac->incoming.empty() && Danger();
    Pick(&h, beam ? L : Q >= 0 ? Q : S >= 0 ? S : A4);
    bool low = false; Vector3 dir(r); const bool shoot = R < (beam ? 4600 : 5500) && !h.plasmaOn() && out < 6000;
    if (!shoot && !on) { Vector3 v(h.pos()); v.addScaledVector(h.state.vel, 2).sub(c); v.y = 0; v.normalize().multiplyScalar(-800); dir.copy(c).add(v).sub(p).normalize(); if (out < 1800) dir.lerp(r, .7).normalize(); }
    for (double t = .5; t < (azr::RealTurn() ? 8 : 4); t += .5) { Vector3 q(p); q.addScaledVector(ac->state.vel, t); const double need = std::max(0., groundHeight(q.x, q.z)) + 150 - q.y; if (need > 0) { dir.y = std::max(dir.y, clamp(need / (ac->state.speed * t) + .1, .1, .8)); low = true; } } dir.normalize();
    Vector3 los; { Vector3 rel(h.state.vel); rel.multiplyScalar(real / std::max(100., h.state.vel.length())).sub(ac->state.vel); los.copy(rel).addScaledVector(r, -rel.dot(r)).divideScalar(std::max(200., R)); }
    if (!low && (shoot || on) && Off(r) < .35) Rate(los, dir); else Steer(dir, true);
    Speed(out > 4000 ? 400 : fightSpeed(*ac->def)); if (shoot && Off(r) > .5) { ac->input.highG = true; ac->input.throttle = ac->input.brake = 1; }
    if (beam) { if (shoot && !on && Off(r) < .05) ac->cmdFire = true; }
    else if (shoot && w.hasLock(&h) && w.readyRails() > 0 && Flying(h) < 4 && sim->time - shotAt > .4) {      // 飛彈：他往自己這邊來、或從前面橫過才射；飛開的追不上
      const double away = h.state.fwd.dot(r); if (R < (away < -.3 ? 3200 : away < .35 ? 2200 : 900)) { ac->cmdFire = true; shotAt = sim->time; }
    }
    if (R < 1300) Gun(h, R); note = "圈內 " + std::to_string(int(R)) + " 偏 " + std::to_string(int(Off(r) * 57)) + (on ? " 照射" : "");
  }
  void Hunt(Aircraft& h, HasturDirector& m) {
    if (real > 500) { Inside(h, m); return; }
    if (Danger() || ac->ai->note == "PULL UP") { note = "閃飛彈或拉起"; return; }
    Vector3 r; r.subVectors(h.pos(), ac->pos()); const double R = r.length(); r.normalize(); const Vector3& p = ac->pos();
    Vector3 lead; gunSolution(*ac, h, lead); lead.sub(p).normalize(); const double off = Off(lead), hisSpeed = h.state.speed;
    Vector3 dir;
    if (R > 1300) { const double t = clamp(R / 400, 0, 6) * .6; dir.copy(h.pos()).addScaledVector(h.state.vel, t).sub(p).normalize(); } else dir.copy(lead);
    bool low = false; for (double t = .5; t < (azr::RealTurn() ? 8 : 4); t += .5) { Vector3 q(p); q.addScaledVector(ac->state.vel, t); const double need = std::max(0., groundHeight(q.x, q.z)) + 120 - q.y; if (need > 0) { dir.y = std::max(dir.y, clamp(need / (ac->state.speed * t) + .1, .1, .8)); low = true; } } dir.normalize();
    const double turn = Off(dir); ac->cmdFlare = false;
    if (!low && R < 1300 && off < .12) Track(h, lead, R); else Steer(dir, true);
    if (turn > .6) Speed(fightSpeed(*ac->def) * 1.05); else Speed(R > 1500 ? 420 : hisSpeed + (R - 500) * .12);
    if (turn > .5 && ac->state.speed > 170) { ac->input.highG = true; ac->input.throttle = 1; ac->input.brake = 1; }
    note = "獵 " + std::to_string(int(R)); (void)m; Shoot(h, R, true);
  }
};

} }
