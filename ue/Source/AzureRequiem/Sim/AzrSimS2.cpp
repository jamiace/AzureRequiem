// src/game/Sim.ts 的第二關部分（this.s2 的分支）：建立關卡導演、哪些部件選得到打得到、部件的減傷與分攤、撞上機體、飛出戰場去補給。
//   AzrSim.cpp 在網頁版同樣的位置各呼叫一行；沒有第二關（s2 是空的）時全部什麼都不做。
#include "AzrSim.h"
#include "AzrTerrain.h"
#include <algorithm>

namespace azr {
namespace sim {

static BossPart* asPart(Aircraft& a) { return a.bossPart ? static_cast<BossPart*>(&a) : nullptr; }

/** 演出：ANZU 墜機動畫期間玩家與僚機停住 */
bool Sim::s2Frozen(const Aircraft& ac) const { return s2 && ac.faction == "ally" && s2->crashCameraActive(); }
/** 目標清單裡要拿掉的部件：AI 不打部件；階段恢復中選不到 */
bool Sim::s2PartOff(const Aircraft& ac, const Aircraft& g) const { return g.bossPart && (!ac.isPlayer || (s2 && s2->partsLocked())); }

/** 部件受傷前的規則。回傳 false = 這一下不算 */
bool Sim::s2PartHit(Aircraft& target, double& amount, const std::string& cause, const std::string& part) {
  BossPart* bp = asPart(target); if (!bp) return true;
  if (s2 && !s2->revealed) return false;      // 現形前打不到
  if (part == "burst") { if (bp->burstT == time) return false; bp->burstT = time; }      // 範圍傷害同時掃到本體和每一顆命中判定球：同一瞬間只算一次
  if (s2 && (bp->isHull() || bp->part == "core") && part != "share") { const auto& rs = s2->hullResist(); const auto it = rs.find(cause); if (it != rs.end()) amount *= 1 - it->second; }
  return true;
}
/** 打到部件時，本體也受到一樣的傷害 */
void Sim::s2Share(Aircraft& target, double amount, Aircraft* source, const std::string& cause, const std::string& part) {
  if (target.bossPart && !target.isHull() && part != "share" && amount > 0 && s2 && s2->hull && s2->hull->alive) damage(*s2->hull, amount, source, cause, "share");
}
/** 本體的命中判定球比實際機身鼓很多：沿彈道再往前看一個直徑，路上有打得壞的部件就算打中它（最先碰到的） */
Aircraft* Sim::partBehindProxy(const Vector3& p0, const Vector3& p1, Aircraft& proxy, const std::function<double(const Aircraft&)>& rOf) {
  _pbDir.subVectors(p1, p0); const double len = _pbDir.length(); if (len < 1e-6) return nullptr; _pbDir.divideScalar(len);
  _pbEnd.copy(p0).addScaledVector(_pbDir, len + proxy.radius() * 2);
  Aircraft* best = nullptr; double bestT = 1e9; Vector3 v;
  for (Aircraft* q : ground) {
    if (!q->bossPart || q->isHull() || !q->active() || (s2 && !s2->partAllowed(*asPart(*q)))) continue;
    if (!segmentSphere(p0, _pbEnd, q->pos(), rOf(*q))) continue;
    const double t = v.subVectors(q->pos(), p0).dot(_pbDir);
    if (t < bestT) { bestT = t; best = q; }
  }
  return best;
}
/** 撞上 Stingray：推回球面外、速度往外彈；玩家依難度扣耐久，本體也受撞擊傷害 */
void Sim::s2Collide() {
  if (!s2 || hitProxies.empty()) return;
  for (Aircraft* ac : aircraft) {
    if (!ac->active() || ac->faction == "enemy" || frozen(*ac)) continue;
    for (Aircraft* h : hitProxies) {
      if (!h->active()) continue;
      const double r = h->radius() + ac->bodyRadius(), d2 = ac->pos().distanceToSquared(h->pos());
      if (d2 >= r * r) continue;
      Vector3 n; n.subVectors(ac->pos(), h->pos()); const double dn = std::sqrt(d2);
      if (dn < 1e-3) n.set(0, 1, 0); else n.multiplyScalar(1 / dn);
      ac->pos().copy(h->pos()).addScaledVector(n, r + 0.5);
      const double vn = ac->state.vel.dot(n); if (vn < 0) ac->state.vel.addScaledVector(n, -1.6 * vn);
      if (ac->isPlayer) playerMoved = true;      // 外面飛的飛機跟著搬（只有 UE 版有）
      if (ac->bumpCd > 0) break;
      ac->bumpCd = 1.2;
      SimEvent x = SimEvent::of("explosion"); x.pos = ac->pos(); x.size = 1.4; emit(std::move(x));
      if (!ac->isPlayer) break;
      if (s2->stage != "end") hurtPlayer(diff.collideDamage, "撞上 Stingray", s2->hull);
      else if (player->alive && !godMode && !cheats.noDamage) {      // 擊落後的結尾：照樣受損，但不會因此墜毀
        Aircraft& pl = *player; const double dmg = pl.maxHp * diff.collideDamage;
        pl.hp = std::max(pl.maxHp * 0.05, pl.hp - dmg); pl.lastHitTime = time;
        SimEvent e = SimEvent::of("damage"); e.target = &pl; e.amount = dmg; e.source = s2->hull; e.cause = "IMPACT"; emit(std::move(e));
      }
      if (s2->stage != "end" && s2->hull->alive) damage(*s2->hull, s2->collideCfg().hullDamage, ac, "RAM");
      break;
    }
  }
}
/** 作戰區邊界與勝敗：飛出戰場去補給；勝利由關卡導演決定，結尾演出中玩家墜毀不算輸 */
void Sim::s2Rules() {
  const Aircraft& pl = *player;
  if (pl.alive) {
    if (arenaDist(pl.pos().x, pl.pos().z) > ARENA_HALF && !resupply && s2->stage != "end") { resupply = true; s2->onResupplyOut(); emit(SimEvent::of("resupply")); }
  } else if (s2->stage != "end") finish("defeat", pl.cause == "墜毀" ? "玩家墜毀" : "玩家遭 " + (pl.killedBy.empty() ? std::string("不明原因") : pl.killedBy) + " 擊墜");
}

} // namespace sim
} // namespace azr
