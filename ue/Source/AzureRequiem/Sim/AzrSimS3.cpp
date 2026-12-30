// src/game/Sim.ts 的第三關部分（mission D03）：可破壞的建築、會議中心、地面與艦艇單位、隧道裡反彈、路上穿過的建築。
//   AzrSim.cpp 在網頁版同樣的位置各呼叫一行；不是第三關時全部什麼都不做。關卡導演在 AzrHastur
#include "AzrSim.h"
#include "AzrD03Data.generated.h"
#include "AzrDestruct.h"
#include "AzrM3Geo.h"
#include "AzrTerrain.h"

namespace azr {
namespace sim {

/** 地圖資料的地面與艦艇單位（D03.ts 的 d03Ground；位置由網頁版用真的地形、建築算好）。高度照目前的地形與完好的屋頂 */
void Sim::d03Ground() {
  int i = 0;
  for (const D03Unit& u : D03_GROUND()) {
    GroundUnit* g = make<GroundUnit>(u.kind, "ally", i++);
    g->callsign = u.callsign; g->cityDef = u.city;
    if (u.dir != 0) g->path = GroundUnit::Path{ u.x, u.z, u.r, u.a, double(u.dir) };
    else { g->state.pos.set(u.x, staticTopHeight(u.x, u.z) + (g->kind == "sam" ? 3 : 2.5), u.z); g->yaw = u.yaw; }
    ground.push_back(g);
  }
  for (Aircraft* a : ground) if (GroundUnit* g = a->asGround(); g && g->path) placeShip(*g, 0);
}

// ------------------------------------------------------------------ 可破壞的建築
/** 會議中心登記成可破壞的區域；每一局全部回到完好 */
void Sim::s3Structs() {
  destructOn = terrainMap() == "D03"; if (!destructOn) return;
  DestructState& D = DESTRUCT(); const double g = groundHeight(M3_CENTER_X, M3_CENTER_Z);
  structAdd(M3_CENTER_X - 200, M3_CENTER_Z - 200, M3_CENTER_X + 200, M3_CENTER_Z + 200, g + 90 * BLD_HK);
  centerGround = g; centerSlot = -1;
  for (const DesRegion& q : D.regions) if (q.name == "center") centerSlot = q.slot;
  if (centerSlot < 0) {
    DesRegion r; r.name = "center"; r.bb[0] = M3_CENTER_X - 200; r.bb[1] = M3_CENTER_Z - 200; r.bb[2] = M3_CENTER_X + 200; r.bb[3] = M3_CENTER_Z + 200;
    r.inside = [](double x, double z) { return m3CenterTop(x, z, 0) > -INF; };
    r.floor = r.top = g; r.cx = M3_CENTER_X; r.cz = M3_CENTER_Z; r.r = 130;
    for (int x = -200; x <= 200; x += 10) for (int z = -200; z <= 200; z += 10) r.top = std::max(r.top, m3CenterTop(M3_CENTER_X + x, M3_CENTER_Z + z, g));
    centerSlot = D.registerRegion(std::move(r), 10);
  }
  for (DesRegion& q : D.regions) if (q.slot == centerSlot) q.onCollapse = [this](int) { if (m3 && m3->center && m3->center->hp > 0.5) m3->center->hp = 0.5; };      // 任務中打塌 = 會議中心被摧毀
  D.reset(); D.owner = this;
  D.onCollapse = [this](int slot, const Vector3& at, double size) { SimEvent e = SimEvent::of("bldCollapse"); e.pos = at; e.size = size; e.slot = slot; emit(std::move(e)); };
}
/** 這一場結束：建築的回呼指著這個 Sim，要拿掉（下一場已經接手就不動） */
void Sim::s3Release() {
  DestructState& D = DESTRUCT(); if (D.owner != this) return;
  D.owner = nullptr; D.onCollapse = nullptr; for (DesRegion& q : D.regions) if (q.slot == centerSlot) q.onCollapse = nullptr;
}
/** 爆炸、機砲彈著打到建築 */
void Sim::s3Blast(const Vector3& p, bool explosion, double size, double mpbm, bool missile, const Aircraft* hitUnit) {
  if (!explosion) { DESTRUCT().blast(p.x, p.y, p.z, 4, 1.6); return; }
  // 直接命中會議中心的飛彈由任務耐久計算，不重複算
  DESTRUCT().blast(p.x, p.y, p.z, mpbm ? mpbm : 10 + 14 * size, mpbm ? 400 : 90 * size, missile && !mpbm ? 1 : 0, hitUnit && hitUnit->m3Center ? centerSlot : -1);
}
double Sim::centerTop(double x, double z) const {
  if (!destructOn) return -INF;
  const double t = m3CenterTop(x, z, centerGround);
  return t == -INF || centerSlot < 0 ? t : centerGround + (t - centerGround) * DESTRUCT().mul(centerSlot);
}
/** 線段 a → b 中間第一次撞到地面、建築、橋、地標的位置：回傳比例 0～1，沒碰到 -1 */
double Sim::sweepSolid(const Vector3& a, const Vector3& b, Vector3& out) {
  if (!destructOn) return -1;
  if (std::min(a.y, b.y) > structMaxAlong(a.x, a.z, b.x, b.z) + 1) return -1;
  const double n = std::ceil(a.distanceTo(b) / 2.5);
  for (double i = 1; i < n; i++) {
    const double t = i / n;
    out.lerpVectors(a, b, t);
    if (out.y <= solidTop(out.x, out.y, out.z)) return t;
  }
  return -1;
}
/** 倒塌動畫；屋頂上的城市防空跟著倒塌的建築落到瓦礫堆上 */
void Sim::s3Update(double dt) {
  if (!destructOn) return;
  DESTRUCT().update(dt);
  for (Aircraft* a : ground) {
    if (!a->cityDef || !a->alive) continue;
    const GroundUnit* g = a->asGround(); Vector3& p = a->state.pos;
    const double top = terrainHeight(p.x, p.z) + (g && g->kind == "sam" ? 3 : 2.5);
    if (p.y > top + 0.5) p.y = std::max(top, p.y - 40 * dt);
  }
}

// ------------------------------------------------------------------ 隧道
/** 記住玩家這一刻在哪一管隧道裡（撞擊時用來拉回隧道） */
void Sim::tunnelNote(Aircraft& ac) {
  if (terrainMap() != "D03") return;
  const Vector3& p = ac.pos(); const auto t = tunnelAt(p.x, p.z, true, 0, 0);
  if (t && !t->open && std::fabs(t->lat) < t->hw && p.y > t->deck - 1 && p.y < t->ceil) { ac.tunBore = t->bore; ac.tunT = time; }
}
/** 玩家在隧道裡撞到牆、拱頂或路面：推回斷面內，速度沿撞擊面反彈、再往隧道方向導正；第一次撞擊照「空中相撞」扣耐久，之後 3 秒無敵 */
bool Sim::tunnelBounce(Aircraft& ac) {
  if (terrainMap() != "D03") return false;
  Vector3& p = ac.pos();
  // 上一刻（0.5 秒內）還在隧道裡，就用那一管把機體拉回斷面內，不管這一步穿出去多遠
  std::optional<TunnelHit> t;
  if (ac.tunBore >= 0 && time - ac.tunT < 0.5) t = tunnelOnBore(p.x, p.z, ac.tunBore);
  const bool mem = t && t->out < 1 && std::fabs(t->lat) < t->hw + 60 && p.y > t->deck - 60 && p.y < t->ceil + 80;
  if (!mem) t = tunnelAt(p.x, p.z, true, 4.5, 0);
  if (!t || t->open) return false;      // 露天段沒有拱頂，照一般撞地處理
  if (!mem && (p.y < t->deck - 2 || p.y > t->ceil + 3.5 || groundHeight(p.x, p.z) <= 60)) return false;
  if (!mem && groundHeight(p.x, p.z) < p.y + 1 && (std::fabs(t->lat) > t->hw || p.y > tunnelCeil(*t) - 0.5)) return false;      // 從外面撞上露出來的外殼
  FlightState& st = ac.state; const double nx = -t->dz, nz = t->dx, LM = t->hw - 3;      // 斷面的橫向；機體中心離牆至少 3 m
  Vector3 c;
  if (std::fabs(t->lat) > LM) { const double sg = jsSign(t->lat), d = sg * LM - t->lat; p.x += nx * d; p.z += nz * d; c.x -= sg * nx; c.z -= sg * nz; }
  const double lat = std::max(-LM, std::min(LM, t->lat)), top = tunnelCeil(*t, lat) - 2.5, bot = t->deck + 2.5;
  if (p.y > top) { p.y = top; c.y -= 1; } else if (p.y < bot) { p.y = bot; c.y += 1; }
  if (c.lengthSq() < 1e-6) c.set(0, 1, 0); else c.normalize();
  const double vn = st.vel.dot(c); if (vn < 0) st.vel.addScaledVector(c, -1.4 * vn);      // 沿撞擊面反彈
  double ax = jsSign(st.vel.x * t->dx + st.vel.z * t->dz); if (ax == 0) ax = 1;           // 往原本前進的那一頭導正
  const double spd = std::max(ac.def->minControllableSpeed * 1.5, st.speed * 0.85);
  const double lat2 = (p.x - t->cx) * nx + (p.z - t->cz) * nz, inw = std::max(-0.03, std::min(0.03, -lat2 * 0.0025));      // 只留一點點往中線的橫向速度
  Vector3 d(t->dx * ax + nx * inw, 0, t->dz * ax + nz * inw); d.normalize();
  const double pitch = std::max(-2.0, std::min(2.0, ((t->deck + t->ceil) / 2 - p.y) * 0.3));
  st.setHeading(jsMod(jsm::atan2(d.x, -d.z) / DEG + 360, 360), pitch);
  st.vel.copy(st.fwd).multiplyScalar(spd); st.speed = spd;
  st.pitchRate = st.rollRate = st.yawRate = 0; st.stalled = false;
  if (time >= ac.invulUntil) {
    SimEvent e = SimEvent::of("explosion"); e.pos = p; e.size = 0.9; emit(std::move(e));
    hurtPlayer(diff.collideDamage, "墜毀");
    ac.invulUntil = time + 3;
  }
  ac.bumpCd = std::max(ac.bumpCd, 0.5);
  return true;
}

} // namespace sim
} // namespace azr
