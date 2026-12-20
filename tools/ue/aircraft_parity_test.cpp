// UE5 移植：Aircraft／WeaponSystem 建構的比對（網頁版 aircraft_golden.json vs C++）
//   每個案例用同一份 loadout 建立 Aircraft，逐欄比對；數值一律要完全相同
// 用法：見 ue/Source/AzureRequiem/Sim/PORTING.md
#include "../../ue/Source/AzureRequiem/Sim/AzrAircraft.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrWeaponSystem.h"
#include <cstdio>

using namespace azr;
using namespace azr::sim;
using json::Value;

static int g_fail = 0, g_checked = 0;
static void chk(bool ok, const std::string& what) { g_checked++; if (!ok) { if (g_fail < 40) std::printf("  不符 %s\n", what.c_str()); g_fail++; } }
static void num(const Value& g, double c, const std::string& what) { chk(g.asNumber() == c, what + "：網頁版 " + json::numberToString(g.asNumber()) + "，C++ " + json::numberToString(c)); }
static void str(const Value& g, const std::string& c, const std::string& what) { chk(g.asString() == c, what + "：網頁版 \"" + g.asString() + "\"，C++ \"" + c + "\""); }

int main(int argc, char** argv) {
  if (argc < 2) { std::printf("用法：aircraft_parity_test <參考值資料夾>\n"); return 2; }
  InitSimData();
  const Value cases = json::parseFile(std::string(argv[1]) + "/aircraft_golden.json");
  std::vector<std::unique_ptr<Aircraft>> keep;      // 同 Sim 的 pool：整場不釋放
  resetEntityIds();
  for (size_t i = 0; i < cases.size(); i++) {
    const Value& c = cases[i];
    const std::string id = c["def"].asString(), P = "案例 " + std::to_string(i) + "（" + id + "）";
    AircraftDefinition* def = id == "UAV" ? &UAV_DEF() : id == "RAVEN" ? &RAVEN_DEF() : AIRCRAFT(id);
    if (!def) { chk(false, P + "：C++ 沒有這個機種"); continue; }
    keep.push_back(std::make_unique<Aircraft>(def, c["faction"].asString(), loadoutFromJson(c["lo"])));
    Aircraft& a = *keep.back();
    WeaponSystem& w = *a.weapons;
    const Value& o = c["out"];
    num(o["id"], a.id, P + " id"); str(o["callsign"], a.callsign, P + " callsign"); str(o["pilot"], a.pilot, P + " pilot"); str(o["slot"], a.slot, P + " slot");
    num(o["hp"], a.hp, P + " hp"); num(o["maxHp"], a.maxHp, P + " maxHp"); num(o["flares"], a.flares, P + " flares"); num(o["gunAmmo"], w.gunAmmo, P + " gunAmmo");
    chk(o["ace"].asBool() == a.ace, P + " ace"); chk(o["tgt"].asBool() == a.tgt, P + " tgt"); chk(o["boss"].asBool() == a.boss(), P + " boss");
    str(o["label"], a.label(), P + " label"); str(o["name"], a.name(), P + " name");
    num(o["radius"], a.radius(), P + " radius"); num(o["bodyRadius"], a.bodyRadius(), P + " bodyRadius");
    const Value& sl = o["slots"];
    chk(sl.size() == w.slots.size(), P + " 兵裝槽數 " + std::to_string(sl.size()) + " vs " + std::to_string(w.slots.size()));
    for (size_t k = 0; k < std::min(sl.size(), w.slots.size()); k++) {
      const std::string Q = P + " slots[" + std::to_string(k) + "]";
      str(sl[k]["kind"], w.slots[k].kind, Q + ".kind"); str(sl[k]["def"], w.slots[k].def->id, Q + ".def");
      num(sl[k]["ammo"], w.slots[k].ammo, Q + ".ammo"); num(sl[k]["maxAmmo"], w.slots[k].maxAmmo, Q + ".maxAmmo"); num(sl[k]["rails"], double(w.slots[k].rails.size()), Q + ".rails");
    }
    if (!w.slots.empty()) {
      num(o["readyRails"], w.readyRails(), P + " readyRails"); num(o["lockRange"], w.lockRange(), P + " lockRange");
      std::fill(w.slots[0].rails.begin(), w.slots[0].rails.end(), 1.0); num(o["readyRails0"], w.readyRails(), P + " readyRails（裝填中）");
      w.cycle(); num(o["selAfterCycle"], w.selected, P + " cycle"); w.cycle(); num(o["selAfterCycle2"], w.selected, P + " cycle×2");
    }
    const double fs[] = {1, 0.999, 0.995, 0.5, 0.005, 0, -0.2};
    for (size_t k = 0; k < 7; k++) { a.hp = a.maxHp * fs[k]; num(o["damagePct"][k], a.damagePct(), P + " damagePct[" + std::to_string(k) + "]"); }
  }
  std::printf("Aircraft 建構：%zu 個案例，比對 %d 個值，不符 %d\n結果：%s\n", cases.size(), g_checked, g_fail, g_fail ? "失敗" : "全部通過");
  return g_fail ? 1 : 0;
}
