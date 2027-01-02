// src/game/MissionScript.ts：任務腳本（劇情導演的時間軸、台詞、波次、Tyrant 的階段）
//   已實作。腳本與台詞表在執行時從檔案讀（data/mission-script.json、data/radio-lines.json），不內嵌：
//   這兩個檔是導演會改的內容（台詞、劇情時間），改了不用重新產生 C++；網頁版的「匯入腳本」對應 MissionStore::save。
//   腳本區塊是網頁版的 `any`（ScriptBlock 也有 [k: string]: any），C++ 一律用 json::Value 原樣操作。
//   瀏覽器的 localStorage（azr.mission.v1）→ C++ 用 MissionStore::setUserPath 指定的檔案（沒指定 = 只在記憶體）
#pragma once
#include "AzrJson.h"
#include <set>
#include <string>
#include <vector>

namespace azr {
namespace sim {

/** LineSpec = string | { id, w?, en?, zh?, need?, if?, else? }：一律用 json::Value */
using LineSpec = json::Value;
using ScriptBlock = json::Value;

/** 把 over 蓋到 base 上：物件逐欄合併（遞迴）、其餘整個取代。over == nullptr = 網頁版的 undefined */
json::Value mergeScript(const json::Value& base, const json::Value* over);
inline json::Value mergeScript(const json::Value& base, const json::Value& over) { return mergeScript(base, &over); }

/** 無線電台詞表（radio-lines.json，經過腳本覆寫）：物件，"編號" → { w, en, zh }；鍵的順序同網頁版 */
json::Object& LINES();
/** 腳本改過內容的台詞編號（網頁版 Set，依加入順序） */
const std::vector<std::string>& EDITED_LINES();
/** 一組台詞規格 → 台詞編號 */
std::vector<std::string> lineIds(const json::Value& list);

struct MissionStore {
  /** 讀預設腳本與台詞表（遊戲開始前呼叫一次；失敗丟 std::runtime_error） */
  static void load(const std::string& missionScriptPath, const std::string& radioLinesPath);
  /** 讀過了沒（自由飛行、打靶場可以沒有腳本） */
  static bool loaded();
  /** 從已經讀好的 JSON 設定（測試用） */
  static void loadFrom(const json::Value& defaultScript, const json::Value& radioLines);
  /** 玩家匯入的腳本存在哪個檔（空字串 = 不存檔） */
  static void setUserPath(const std::string& path);
  /** 預設腳本（未經合併，複本） */
  static json::Value defaults();
  /** 玩家匯入的腳本（沒有就是 null） */
  static json::Value user();
  /** 目前生效的腳本（預設 + 玩家匯入） */
  static const json::Value& get();
  /** 匯入：立刻生效。回傳警告訊息；不是物件丟 std::invalid_argument */
  static std::vector<std::string> save(const json::Value& obj);
  static void reset();
  /** 找出腳本裡引用、但台詞表裡沒有的台詞編號 */
  static std::vector<std::string> checkScript(const json::Value& script);
};
inline const json::Value& missionScript() { return MissionStore::get(); }

/** 內部：registerLines（回傳格式不對的台詞編號）；測試用公開 */
std::vector<std::string> registerLines(const json::Value& script);

} // namespace sim
} // namespace azr
