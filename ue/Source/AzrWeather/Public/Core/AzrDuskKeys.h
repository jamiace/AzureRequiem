// 日落到入夜（清晨反過來）的光色連續變化：照太陽仰角在 ue/Config/AzrDuskKeys.json 的關鍵點之間內插（純 C++，不依賴 UE；測試 tools/ue/dusk_keys_test.cpp）。
//   遊戲由 azr.DuskKeys 打開（預設 1）；enabled＝false 時完全不碰參數。只改光色，不改雲形、時刻、天氣。
//   只在寫實外觀、晴天、元件天空（CloudRealKit）作用；太陽高於 startEl（8 度）也不作用，所以認可的平常白天不變。
//   用法：SkyVar.Tick 之後呼叫 Apply(AppliedParams, 太陽仰角, 鏡頭高度 ft)。每格都從原本的參數重算，不累積。
#pragma once
#include <string>
#include <utility>
#include <vector>

#include "Core/AzrWeatherParams.h"

namespace azrw {

/** 這一格太陽的視仰角（度）；和導演程式 UpdateSunMoon 相同 */
double DuskSunElevation(const Params& p);
/**
 * 把 CloudRealSky 1 在這個太陽高度自動加上的日落調整（導演程式 DuskLift、DuskSea、DuskAir）寫進參數，再把 CloudRealSky 設 0：畫面相同。
 *   關鍵點的值是照 CloudRealSky 0 配的，不先這樣換，開始淡入的那一刻會跳。導演程式那幾條曲線改了，這裡要跟著改。
 */
void BakeRealSkyDusk(Params& p, double sunElDeg, double camFt = 0.0);
/**
 * 雲蓋滿的天空（CloudRealKitFull：陰、雨、雷雨、霧）在日出、日落前後的光：太陽貼海時會從雲底下照進來，把灰雲底照得比白天還亮；真實的雲蓋到海平線外，照不到。
 *   所以太陽 10 度到 0 度把雲受的日光收掉。日落用的自動加亮（最多約 3.5 級）是給晴天的，灰天會變成越晚越亮，太陽 0 度附近收回 1.6 級，讓亮度一路往下。拍圖也套，畫面才和遊戲一樣。太陽 10 度以上、沒蓋滿的天空完全不改【提案】
 */
void GreyDusk(Params& p, double sunElDeg);
/** 夜晚看得見海和島：打開夜海、放低對比（暗部不被壓成黑）、月光照地面，六種天氣同一套；太陽 -5 度漸入、-11 度到滿（灰雲蓋滿時 -2～-8 度），-2 度以上逐位元不變。
    夜空、雲的環境光和曝光無關（NightDisplayToLum 會抵銷），PostExposureBias 只提亮月光照到的地方。weight：天空自己帶光色時 0【提案】 */
void NightLook(Params& p, double sunElDeg, double weight = 1.0);
/** 爬升穿出連片雲時的雲頂：白天打開 CloudRealKitTop（不然一片死白；它只在鏡頭高過雲底時有作用），夜裡在雲上收月光（NightLook 調亮後雲頂會白得像白天）。
    多雲的下午（太陽 15 度到貼海）順便把雲底的寶藍轉成灰。
    灰雲蓋滿、自己帶光色的天空不變；隨高度連續。放在 DuskKeys 之後【提案】 */
void CloudTopLight(Params& p, double sunElDeg, double camFt, double weight = 1.0);

class DuskKeys {
public:
  bool enabled = false;
  /** 讀 AzrDuskKeys.json；失敗回傳 false、err 寫原因，並保持沒有關鍵點（Apply 不作用） */
  bool Load(const std::string& jsonText, std::string& err);
  bool Loaded() const { return !keys_.empty(); }
  double StartEl() const { return startEl_; }
  /** 這組參數、這個太陽高度會不會被改 */
  bool Affects(const Params& p, double sunElDeg) const;
  void Apply(Params& p, double sunElDeg, double camFt = 0.0) const;

private:
  struct Key { double el = 0; std::vector<std::pair<P, double>> set; };      // set 依參數編號排好
  static double Value(const Key& k, P p, double base);
  std::vector<Key> keys_;      // 由高到低
  std::vector<P> used_;
  double startEl_ = 8.0;
};

}  // namespace azrw
