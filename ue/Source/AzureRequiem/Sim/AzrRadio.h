// src/game/Radio.ts：無線電（只移植邏輯：依戰況事件挑台詞、排隊、冷卻、旗標、計時、字幕與頭像提示）
//   實作在 AzrRadio.cpp，和網頁版逐步比對（tools/ue/story_parity_test.cpp）。Sim 重開時 Radio 也要 reset（排隊的台詞記著 Sim 的東西）
//   省略：頭像圖片（PORTRAIT_SRC／FILE、emblem）、語音包下載與解碼（loadVoicePack、preload、ensureVoice、releaseLater、pumpRelease、
//         pinned、lazy、decoding）、瀏覽器 TTS（S2-CDN 倒數）、STALL 標記。
//   錄音的有無與長度會影響「這句什麼時候說完」→ 劇情 done 回呼的時間，所以留一個介面 RadioVoiceHost：
//   台詞表 LINES 和 MissionScript 共用同一份（網頁版兩邊 import 同一個 radio-lines.json 物件，腳本覆寫後無線電讀到的是覆寫後的內容）→ 用 AzrMissionScript.h 的 LINES()
//     UE 那邊實作它（有沒有錄音檔、長度、播放／停止）；沒有 host（nullptr）= 網頁版 audio 為 null、只顯示字幕（Node 模擬測試同樣是這個狀態）
#pragma once
#include "AzrMissionScript.h"
#include "AzrSimTypes.h"

namespace azr {
namespace sim {

/** 'J2' | 'J3' | 'J4' | 'AW' | 'TY' | 'CB' | 'RV' | 'LG' | 'FC' | 'WN'（第三關的 HS、DF、CT、NS 保留字串，C++ 不用） */
using Who = std::string;
struct RadioLine { std::string w; /* Who | 'J1' */ std::string en, zh; };
struct VoiceCast { std::string label; char gender; /* 'f' | 'm' */ };
const std::map<std::string, VoiceCast>& VOICE_CAST();
const std::map<std::string, std::string>& VOICE_PREFIX();
struct TextPiece { std::string en, zh; };
/** 把一句台詞切成數段（英文與中文句數相同才分段） */
std::vector<TextPiece> splitLine(const std::string& en, const std::string& zh);
/** 沒有錄音時的字幕分段（EN_MAX 64、ZH_MAX 26；字數權重 wEn／wZh） */
std::vector<TextPiece> splitSpeech(const std::string& en, const std::string& zh);
std::string voiceFile(const std::string& w, const std::string& id, int part, int parts);
/** 字串處理工具（網頁版的區域函式；JS 字串是 UTF-16，這裡以 UTF-8 存、計算長度時換算成 UTF-16 單位） */
namespace radio_detail {
constexpr int EN_MAX = 64, ZH_MAX = 26;
std::vector<std::string> piecesEn(const std::string& t);
std::vector<std::string> piecesZh(const std::string& t);
double wEn(const std::string& x);
double wZh(const std::string& x);
std::vector<std::string> groupTo(const std::vector<std::string>& list, const std::vector<double>& target, const std::string& join, double (*wf)(const std::string&));
size_t jsLength(const std::string& utf8);      // UTF-16 單位數（網頁版 .length）
constexpr double CHATTER = 0.25;
/** 任務腳本 chatter[key]（沒有 = null） */
const json::Value& chatter(const std::string& key);
struct CerbPlea { std::string en, zh, ren, rzh; bool missile = false; };
const std::vector<CerbPlea>& CERB_PLEAS();
}

/** UE 端的語音實作（網頁版 audio + recorded）；全部可選 */
class RadioVoiceHost {
public:
  virtual ~RadioVoiceHost() = default;
  /** 這個錄音檔有沒有（已解碼）；沒有就照字幕時間 */
  virtual bool hasRecording(const std::string& file) const = 0;
  /** 錄音長度（秒） */
  virtual double duration(const std::string& file) const = 0;
  /** 開始播放；播完呼叫 onEnd。回傳 false = 播不出來（網頁版 rec 為 null） */
  virtual bool play(const std::string& file, double volume, double glitchLv, std::function<void()> onEnd) = 0;
  /** 沒有錄音的遺言：一段雜訊 */
  virtual void radioStatic(double sec, double volume) = 0;
  virtual void stop() = 0;
  virtual void setPaused(bool paused) = 0;
};

/** 佇列裡的一句（網頁版 interface Item） */
struct RadioItem {
  std::string id;
  std::optional<std::array<int, 2>> range;
  bool jump = false;
  RadioLine line;
  double pr = 2;
  double t = 0;
  std::optional<std::string> name;
  std::shared_ptr<RadioItem> chain;
  bool story = false;
  bool force = false;
  std::function<bool()> ok;
  bool glitch = false;
  struct Grp { std::function<void()> fn; bool fired = false; };
  std::shared_ptr<Grp> grp;          // 同一組劇情台詞共用（整組結束時呼叫一次）
  std::function<void()> onStart;
  std::function<void()> onDone;
  bool keep = false;
};
using RadioItemPtr = std::shared_ptr<RadioItem>;

/** 網頁版 Settings 裡無線電用到的欄位 */
struct RadioSettings { bool voice = true; double volume = 1; double voiceVolume = 1; };

class Radio {
public:
  /** 目前顯示的字幕與頭像（portrait 省略：HUD 依 who 自己找圖） */
  struct Current { Who who; std::string name, en, zh; double until = 0; bool glitch = false; double glitchLv = 0; };
  std::optional<Current> current;
private:
  RadioItemPtr curItem;
public:
  /** 劇情台詞正在說（句子之間的停頓也算） */
  bool storySpeaking() const;
  /** 錄影用：正在說的那句含這段英文字的話，還剩幾秒；不是就 −1 */
  double lineLeft(const std::string& part) const { return current && current->en.find(part) != std::string::npos ? current->until - time : -1; }
  /** 劇情台詞：現在這句後面同一組還有幾句（0＝正在說最後一句）；沒在說劇情台詞＝−1。鏡頭要切走之前先準備畫面用 */
  int linesAfter() const { const RadioItem* it = pendItem ? pendItem.get() : curItem.get(); if (!it || !it->story) return -1; int n = 0; for (it = it->chain.get(); it; it = it->chain.get()) n++; return n; }
private:
  bool ended = false;
  std::vector<RadioItemPtr> queue;
  TimeMap cd;
  double time = 0;
  FlagMap flags;
  struct Prev { double missiles = 0, missileT = 0; bool stalled = false; double locked = 0; bool chased = false; } prev;
  double hitT = -99;
  std::vector<double> kills;
  double gap = 0;
  struct Timer { double at; std::function<void()> fn; bool story = false; };
  std::vector<Timer> timers;
public:
  /** 網頁版 audio（null = 只顯示字幕） */
  RadioVoiceHost* audio = nullptr;
  RadioSettings settings;
private:
  static bool oneShot(const std::string& id, const std::string& w);      // w !== 'WN' && /^(M1|M2|SCN)-/
  bool paused = false;
  bool rec = false;                  // 網頁版 rec !== null：正在放錄音或雜訊
  int speakSerial = 0;               // 認得「還是同一段」用（網頁版比 current 物件本身）
  void stopRec();
  void onScene(const SimEvent& e, Sim& sim);      // 網頁版 case 'scene' 裡的 go
  void later(double sec, std::function<void()> fn, bool story = false);
public:
  explicit Radio(const RadioSettings& settings);
  void reset();
  bool idle() const;
  void stop();
  void setPaused(bool paused);
private:
  std::vector<std::array<std::string, 3>> parts;      // { en, zh, file }
  bool speaking = false;
  double speakT = 0;
  double est = 2;
  bool started = false;
  bool alive(Sim& sim, const Who& w);
  std::string nameOf(Sim& sim, const Who& w);
public:
  struct SayOpt { std::optional<double> pr; std::optional<std::string> key; std::optional<double> cool, chance; std::function<bool()> ok; bool rollCool = false; std::function<bool(const std::string&)> only; };
  /** 從候選台詞中挑一句（發話者必須還活著）放進佇列；用 Math.random 挑（見 RANDOM_SITES.md） */
  bool say(Sim& sim, const std::vector<std::string>& ids, const SayOpt& opt);
  bool say(Sim& sim, const std::vector<std::string>& ids);
  void sayIds(const std::vector<std::string>& ids, double pr = 2, const std::optional<std::string>& name = std::nullopt);
  void sayText(const Who& w, const std::string& en, const std::string& zh, double pr = 2);
  bool chat(Sim& sim, const std::string& key, const std::vector<std::string>& ids, const SayOpt& opt);
  bool chat(Sim& sim, const std::string& key, const std::vector<std::string>& ids);
  void chatIds(const std::string& key, const std::vector<std::string>& ids, double pr = 2, const std::optional<std::string>& name = std::nullopt, const std::map<std::string, std::string>& sub = {});
private:
  void speak(Sim* sim, const RadioItemPtr& it);
  void speakPart(const Who& w, const std::string& name);
public:
  void onEvent(SimEvent e, Sim& sim);      // 傳複本：處理中可能又丟出新事件，sim.events 會搬家
  double timeScale = 1;
  void update(double dt, Sim& sim);
private:
  double pendT = 0;
  struct PendPart { std::string w, name; };
  std::optional<PendPart> pendPart;
  RadioItemPtr pendItem;
public:
  /** 電磁干擾的強度 0～1（核爆期間由主程式設定） */
  double emp = 0;
private:
  std::optional<Current> held;
public:
  /** 頭像的顯示（同一個人連續講時，句與句之間不收起頭像） */
  std::optional<Current> portraitCue();
private:
  static void fire(const std::shared_ptr<RadioItem::Grp>& g);
  void pump(double dt, Sim* sim);
  std::string missileSide(const Aircraft& pl);      // 'L' | 'R' | 'B' | ''
  bool isCerb(const Aircraft& a);
  bool tyrantAlive(Sim& sim);
  void plea(Sim& sim, Aircraft& member, bool missile = false);
};

} // namespace sim
} // namespace azr
