// MPC 名稱清單實作（純 C++）
#include "Core/AzrWeatherMpc.h"

#include "Core/AzrJsonLite.h"
#include "Core/AzrWeatherParams.h"

namespace azrw {

std::vector<MpcEntry> MpcScalars() {
  std::vector<MpcEntry> r;
  for (int i = 0; i < kParamCount; i++) {
    const ParamDesc& d = DescAt(i);
    if (d.flags & FM) r.push_back({d.key, std::string(d.label) + (d.unit[0] ? std::string("（") + d.unit + "）" : std::string()), d.def});
  }
#define AZRW_X_MPC(Name, Def, Note) r.push_back({#Name, Note, double(Def)});
  AZR_MPC_DERIVED_SCALARS(AZRW_X_MPC)
#undef AZRW_X_MPC
  return r;
}

std::vector<MpcEntry> MpcVectors() {
  std::vector<MpcEntry> r;
#define AZRW_X_MPC(Name, Note) r.push_back({#Name, Note});
  AZR_MPC_VECTORS(AZRW_X_MPC)
#undef AZRW_X_MPC
  return r;
}

std::string MpcManifestJson() {
  std::string o = "{\n  \"_說明\": \"MPC_AzrWeather 的參數清單（由 ue/Source/AzrWeather/Public/Core/AzrWeatherMpc.h 與 AzrWeatherParamTable.h 產生，不要手改；"
                  "重新產生：tools/ue/run-weather-tests.sh 會檢查，不一致時用 weather_params_test --dump-mpc 輸出）\",\n"
                  "  \"asset\": \"/Game/AzrWeather/MPC_AzrWeather\",\n  \"scalars\": [\n";
  const std::vector<MpcEntry> s = MpcScalars();
  for (size_t i = 0; i < s.size(); i++) {
    o += "    { \"name\": \"" + s[i].name + "\", \"default\": " + json::NumberToString(s[i].def) + ", \"note\": \"" + json::Escape(s[i].note) + "\" }";
    o += i + 1 < s.size() ? ",\n" : "\n";
  }
  o += "  ],\n  \"vectors\": [\n";
  const std::vector<MpcEntry> v = MpcVectors();
  for (size_t i = 0; i < v.size(); i++) {
    o += "    { \"name\": \"" + v[i].name + "\", \"note\": \"" + json::Escape(v[i].note) + "\" }";
    o += i + 1 < v.size() ? ",\n" : "\n";
  }
  o += "  ]\n}\n";
  return o;
}

}  // namespace azrw
