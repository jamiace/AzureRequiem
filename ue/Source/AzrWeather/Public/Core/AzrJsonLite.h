// azrw::json：給天氣預設檔、自動截圖清單用的極小 JSON 讀取器（純 C++，不依賴 UE、不用第三方程式庫）。
//   UE 那邊把 FString 轉成 UTF-8 再交給這裡解析，所以存檔、讀檔、測試都是同一份程式（tools/ue/weather_params_test.cpp 有測）。
//   只支援標準 JSON（RFC 8259）；字串的 \uXXXX（含代理對）會轉成 UTF-8。
#pragma once
#include <string>
#include <utility>
#include <vector>

namespace azrw {
namespace json {

enum class Type { Null, Bool, Number, String, Array, Object };

class Value {
public:
  // 特殊成員寫在類別外面：Linux 版 clang／libc++ 不接受在 Value 還沒定義完時展開 vector<pair<…, Value>>
  Value(); ~Value(); Value(const Value&); Value(Value&&) noexcept; Value& operator=(const Value&); Value& operator=(Value&&) noexcept;
  Type type = Type::Null;
  bool b = false;
  double num = 0;
  std::string str;
  std::vector<Value> arr;
  std::vector<std::pair<std::string, Value>> obj;      // 保留原本的順序

  bool IsNull() const { return type == Type::Null; }
  bool IsNumber() const { return type == Type::Number; }
  bool IsString() const { return type == Type::String; }
  bool IsArray() const { return type == Type::Array; }
  bool IsObject() const { return type == Type::Object; }
  bool IsBool() const { return type == Type::Bool; }
  /** 物件的欄位；沒有回傳 nullptr */
  const Value* Find(const std::string& key) const;
  double NumberOr(double fallback) const { return type == Type::Number ? num : fallback; }
};
inline Value::Value() = default;
inline Value::~Value() = default;
inline Value::Value(const Value&) = default;
inline Value::Value(Value&&) noexcept = default;
inline Value& Value::operator=(const Value&) = default;
inline Value& Value::operator=(Value&&) noexcept = default;

/** 解析；失敗回傳 false，err 寫出原因與位置（第幾個位元組） */
bool Parse(const std::string& text, Value& out, std::string& err);
/** 字串加上 JSON 跳脫（不含前後引號） */
std::string Escape(const std::string& s);
/** 數字轉成最短、可完整還原的十進位字串（std::to_chars）；非有限值寫成 0 */
std::string NumberToString(double v);

}  // namespace json
}  // namespace azrw
