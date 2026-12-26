// azr::json：極小的 JSON 讀取器（不依賴 UE、不用第三方程式庫），給任務腳本、台詞表、特殊兵裝參數用
//   - 網頁版的 `any`（腳本區塊、params）在 C++ 這邊一律用 json::Value 表示，欄位存取照 JS 的寬鬆語意（沒有就回傳 null）
//   - 物件的 keys() 照 JS 的 Object.keys 順序：整數索引鍵（"0"、"12"…）由小到大排在前面，其餘依插入順序
//     （逐格比對時，迭代順序不同就會改變 Math.random 的呼叫順序與結果）
#pragma once
#include <cstdint>
#include <map>
#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace azr {
namespace json {

class Value;
using Array = std::vector<Value>;
/** 保留插入順序的物件（JS 物件） */
class Object {
public:
  // 特殊成員等 Value 定義完才展開（Linux 版 clang／libc++ 需要）
  Object(); ~Object(); Object(const Object&); Object(Object&&) noexcept; Object& operator=(const Object&); Object& operator=(Object&&) noexcept;
  std::vector<std::pair<std::string, Value>> items;
  const Value* find(const std::string& k) const;
  Value* find(const std::string& k);
  Value& operator[](const std::string& k);        // 沒有就新增（加在最後）
  bool has(const std::string& k) const { return find(k) != nullptr; }
  bool erase(const std::string& k);
  /** JS Object.keys 的順序 */
  std::vector<std::string> keys() const;
  size_t size() const;
};

enum class Type { Null, Bool, Number, String, ArrayT, ObjectT };      // ArrayT／ObjectT：避免和型別別名 Array／Object 同名

class Value {
public:
  Value() = default;
  Value(std::nullptr_t) {}
  Value(bool b) : t(Type::Bool), b_(b) {}
  Value(double d) : t(Type::Number), d_(d) {}
  Value(int d) : t(Type::Number), d_(d) {}
  Value(const char* s) : t(Type::String), s_(std::make_shared<std::string>(s)) {}
  Value(std::string s) : t(Type::String), s_(std::make_shared<std::string>(std::move(s))) {}
  Value(Array a) : t(Type::ArrayT), a_(std::make_shared<Array>(std::move(a))) {}
  Value(Object o) : t(Type::ObjectT), o_(std::make_shared<Object>(std::move(o))) {}
  Value(const Value& v) { *this = v; }
  Value& operator=(const Value& v);                 // 深拷貝（JS 的 clone = JSON.parse(JSON.stringify)）
  Value(Value&&) = default;
  Value& operator=(Value&&) = default;

  Type type() const { return t; }
  bool isNull() const { return t == Type::Null; }
  bool isBool() const { return t == Type::Bool; }
  bool isNumber() const { return t == Type::Number; }
  bool isString() const { return t == Type::String; }
  bool isArray() const { return t == Type::ArrayT; }
  bool isObject() const { return t == Type::ObjectT; }   // 網頁版的 isObj（不含陣列）

  bool asBool() const { return b_; }
  double asNumber() const { return d_; }
  const std::string& asString() const;
  const Array& asArray() const;
  Array& asArray();
  const Object& asObject() const;
  Object& asObject();

  /** JS 的 v[k]：不是物件或沒有這個鍵 → null */
  const Value& operator[](const std::string& k) const;
  const Value& operator[](const char* k) const { return (*this)[std::string(k)]; }
  /** JS 的 v[i]：不是陣列或超出範圍 → null */
  const Value& operator[](size_t i) const;
  const Value& operator[](int i) const { return (*this)[size_t(i < 0 ? -1 : i)]; }
  /** 可寫的存取（不是物件時先變成空物件） */
  Value& at(const std::string& k);
  size_t size() const;   // 陣列長度／物件鍵數，其他 0

  /** JS 的真值（!!v） */
  bool truthy() const;
  /** JS 的 Number(v)（null → 0、true → 1、字串照 JS 規則、其餘 NaN） */
  double toNumber() const;
  /** JS 的 String(v)（數字照 JS 的 Number.prototype.toString） */
  std::string toString() const;
  /** JSON.stringify（不縮排） */
  std::string dump() const;

  static const Value& null();

private:
  Type t = Type::Null;
  bool b_ = false;
  double d_ = 0;
  std::shared_ptr<std::string> s_;
  std::shared_ptr<Array> a_;
  std::shared_ptr<Object> o_;
};
inline size_t Object::size() const { return items.size(); }
inline Object::Object() = default;
inline Object::~Object() = default;
inline Object::Object(const Object&) = default;
inline Object::Object(Object&&) noexcept = default;
inline Object& Object::operator=(const Object&) = default;
inline Object& Object::operator=(Object&&) noexcept = default;

/** 解析 JSON 文字；格式錯誤時丟出 std::runtime_error（訊息含位置） */
Value parse(const std::string& text);
/** 讀檔並解析（檔案開不了丟出 std::runtime_error） */
Value parseFile(const std::string& path);
/** JS 的 Number.prototype.toString（最短可還原的十進位） */
std::string numberToString(double d);

} // namespace json
} // namespace azr
