// azr::json 的實作（見 AzrJson.h）
#include "AzrJson.h"
#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <limits>
#include <sstream>
#include <stdexcept>

namespace azr {
namespace json {

namespace {
const Value kNull;
const std::string kEmpty;
const Array kEmptyArr;
const Object kEmptyObj;

/** JS 的「陣列索引鍵」：0 或不以 0 開頭的十進位整數字串，且 < 2^32-1 */
bool isIndexKey(const std::string& k, uint64_t& out) {
  if (k.empty() || k.size() > 10) return false;
  if (k.size() > 1 && k[0] == '0') return false;
  uint64_t v = 0;
  for (char c : k) { if (c < '0' || c > '9') return false; v = v * 10 + uint64_t(c - '0'); }
  if (v >= 4294967295ull) return false;
  out = v; return true;
}

struct Parser {
  const std::string& s; size_t i = 0;
  explicit Parser(const std::string& t) : s(t) {}
  [[noreturn]] void fail(const char* why) { throw std::runtime_error(std::string("JSON 格式錯誤（") + why + "）位置 " + std::to_string(i)); }
  void ws() { while (i < s.size() && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) i++; }
  bool lit(const char* w) { const size_t n = std::strlen(w); if (s.compare(i, n, w) == 0) { i += n; return true; } return false; }
  static void utf8(std::string& o, uint32_t cp) {
    if (cp < 0x80) o += char(cp);
    else if (cp < 0x800) { o += char(0xC0 | (cp >> 6)); o += char(0x80 | (cp & 63)); }
    else if (cp < 0x10000) { o += char(0xE0 | (cp >> 12)); o += char(0x80 | ((cp >> 6) & 63)); o += char(0x80 | (cp & 63)); }
    else { o += char(0xF0 | (cp >> 18)); o += char(0x80 | ((cp >> 12) & 63)); o += char(0x80 | ((cp >> 6) & 63)); o += char(0x80 | (cp & 63)); }
  }
  uint32_t hex4() {
    if (i + 4 > s.size()) fail("\\u 不完整");
    uint32_t v = 0;
    for (int k = 0; k < 4; k++) { const char c = s[i++]; v <<= 4;
      if (c >= '0' && c <= '9') v |= uint32_t(c - '0'); else if (c >= 'a' && c <= 'f') v |= uint32_t(c - 'a' + 10); else if (c >= 'A' && c <= 'F') v |= uint32_t(c - 'A' + 10); else fail("\\u 不是十六進位"); }
    return v;
  }
  std::string str() {
    if (s[i] != '"') fail("應為字串");
    i++;
    std::string o;
    while (true) {
      if (i >= s.size()) fail("字串沒有結尾");
      const char c = s[i++];
      if (c == '"') break;
      if (c != '\\') { o += c; continue; }
      if (i >= s.size()) fail("跳脫字元不完整");
      const char e = s[i++];
      switch (e) {
        case '"': o += '"'; break; case '\\': o += '\\'; break; case '/': o += '/'; break;
        case 'b': o += '\b'; break; case 'f': o += '\f'; break; case 'n': o += '\n'; break; case 'r': o += '\r'; break; case 't': o += '\t'; break;
        case 'u': { uint32_t cp = hex4();
          if (cp >= 0xD800 && cp < 0xDC00 && i + 1 < s.size() && s[i] == '\\' && s[i + 1] == 'u') { const size_t save = i; i += 2; const uint32_t lo = hex4();
            if (lo >= 0xDC00 && lo < 0xE000) cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00); else i = save; }
          utf8(o, cp); break; }
        default: fail("未知的跳脫字元");
      }
    }
    return o;
  }
  Value val() {
    ws(); if (i >= s.size()) fail("內容提早結束");
    const char c = s[i];
    if (c == '{') {
      i++; Object o; ws();
      if (s[i] == '}') { i++; return Value(std::move(o)); }
      while (true) {
        ws(); std::string k = str(); ws(); if (s[i] != ':') fail("應為 :"); i++;
        Value v = val();
        Value* ex = o.find(k); if (ex) *ex = std::move(v); else o.items.emplace_back(std::move(k), std::move(v));      // 重複的鍵：後面的蓋過前面（JSON.parse 相同）
        ws(); if (s[i] == ',') { i++; continue; } if (s[i] == '}') { i++; break; } fail("應為 , 或 }");
      }
      return Value(std::move(o));
    }
    if (c == '[') {
      i++; Array a; ws();
      if (s[i] == ']') { i++; return Value(std::move(a)); }
      while (true) { a.push_back(val()); ws(); if (s[i] == ',') { i++; continue; } if (s[i] == ']') { i++; break; } fail("應為 , 或 ]"); }
      return Value(std::move(a));
    }
    if (c == '"') return Value(str());
    if (lit("true")) return Value(true);
    if (lit("false")) return Value(false);
    if (lit("null")) return Value();
    // 數字：strtod 與 JS 的 JSON.parse 同樣是正確捨入
    const size_t st = i;
    if (s[i] == '-') i++;
    while (i < s.size() && ((s[i] >= '0' && s[i] <= '9') || s[i] == '.' || s[i] == 'e' || s[i] == 'E' || s[i] == '+' || s[i] == '-')) i++;
    if (st == i) fail("無法辨識的值");
    const std::string num = s.substr(st, i - st);
    char* end = nullptr; const double d = std::strtod(num.c_str(), &end);
    if (!end || *end) fail("數字格式錯誤");
    return Value(d);
  }
};

void dumpStr(std::string& o, const std::string& s) {
  o += '"';
  for (unsigned char c : s) {
    switch (c) {
      case '"': o += "\\\""; break; case '\\': o += "\\\\"; break; case '\n': o += "\\n"; break; case '\r': o += "\\r"; break;
      case '\t': o += "\\t"; break; case '\b': o += "\\b"; break; case '\f': o += "\\f"; break;
      default: if (c < 0x20) { char b[8]; std::snprintf(b, sizeof b, "\\u%04x", c); o += b; } else o += char(c);
    }
  }
  o += '"';
}
void dumpVal(std::string& o, const Value& v) {
  switch (v.type()) {
    case Type::Null: o += "null"; break;
    case Type::Bool: o += v.asBool() ? "true" : "false"; break;
    case Type::Number: o += std::isfinite(v.asNumber()) ? numberToString(v.asNumber()) : "null"; break;
    case Type::String: dumpStr(o, v.asString()); break;
    case Type::ArrayT: { o += '['; bool first = true; for (const auto& x : v.asArray()) { if (!first) o += ','; first = false; dumpVal(o, x); } o += ']'; break; }
    case Type::ObjectT: { o += '{'; bool first = true; const Object& ob = v.asObject();
      for (const auto& k : ob.keys()) { if (!first) o += ','; first = false; dumpStr(o, k); o += ':'; dumpVal(o, *ob.find(k)); } o += '}'; break; }
  }
}
} // namespace

const Value* Object::find(const std::string& k) const { for (const auto& it : items) if (it.first == k) return &it.second; return nullptr; }
Value* Object::find(const std::string& k) { for (auto& it : items) if (it.first == k) return &it.second; return nullptr; }
Value& Object::operator[](const std::string& k) { if (Value* v = find(k)) return *v; items.emplace_back(k, Value()); return items.back().second; }
bool Object::erase(const std::string& k) { for (auto it = items.begin(); it != items.end(); ++it) if (it->first == k) { items.erase(it); return true; } return false; }
std::vector<std::string> Object::keys() const {
  std::vector<std::pair<uint64_t, std::string>> idx; std::vector<std::string> rest;
  for (const auto& it : items) { uint64_t n; if (isIndexKey(it.first, n)) idx.emplace_back(n, it.first); else rest.push_back(it.first); }
  std::sort(idx.begin(), idx.end());
  std::vector<std::string> out; out.reserve(items.size());
  for (auto& p : idx) out.push_back(p.second);
  for (auto& k : rest) out.push_back(k);
  return out;
}

Value& Value::operator=(const Value& v) {
  if (this == &v) return *this;
  t = v.t; b_ = v.b_; d_ = v.d_;
  s_ = v.s_ ? std::make_shared<std::string>(*v.s_) : nullptr;
  a_ = v.a_ ? std::make_shared<Array>(*v.a_) : nullptr;
  o_ = v.o_ ? std::make_shared<Object>(*v.o_) : nullptr;
  return *this;
}
const std::string& Value::asString() const { return t == Type::String ? *s_ : kEmpty; }
const Array& Value::asArray() const { return t == Type::ArrayT ? *a_ : kEmptyArr; }
Array& Value::asArray() { if (t != Type::ArrayT) { *this = Value(Array{}); } return *a_; }
const Object& Value::asObject() const { return t == Type::ObjectT ? *o_ : kEmptyObj; }
Object& Value::asObject() { if (t != Type::ObjectT) { *this = Value(Object{}); } return *o_; }
const Value& Value::operator[](const std::string& k) const { if (t != Type::ObjectT) return kNull; const Value* v = o_->find(k); return v ? *v : kNull; }
const Value& Value::operator[](size_t i) const { if (t != Type::ArrayT || i >= a_->size()) return kNull; return (*a_)[i]; }
Value& Value::at(const std::string& k) { return asObject()[k]; }
size_t Value::size() const { return t == Type::ArrayT ? a_->size() : t == Type::ObjectT ? o_->size() : 0; }
bool Value::truthy() const {
  switch (t) { case Type::Null: return false; case Type::Bool: return b_; case Type::Number: return d_ != 0 && d_ == d_; case Type::String: return !s_->empty(); default: return true; }
}
double Value::toNumber() const {
  switch (t) {
    case Type::Null: return 0;
    case Type::Bool: return b_ ? 1 : 0;
    case Type::Number: return d_;
    case Type::String: {
      const std::string& s = *s_; size_t a = 0, b = s.size();
      while (a < b && std::isspace((unsigned char)s[a])) a++;
      while (b > a && std::isspace((unsigned char)s[b - 1])) b--;
      if (a == b) return 0;
      const std::string x = s.substr(a, b - a);
      if (x == "Infinity" || x == "+Infinity") return std::numeric_limits<double>::infinity();
      if (x == "-Infinity") return -std::numeric_limits<double>::infinity();
      if (x.size() > 2 && x[0] == '0' && (x[1] == 'x' || x[1] == 'X')) { char* e = nullptr; const double v = double(std::strtoull(x.c_str() + 2, &e, 16)); return *e ? NAN : v; }
      for (char c : x) if (!(std::isdigit((unsigned char)c) || c == '.' || c == 'e' || c == 'E' || c == '+' || c == '-')) return NAN;
      char* e = nullptr; const double v = std::strtod(x.c_str(), &e); return *e ? NAN : v;
    }
    case Type::ArrayT: { if (a_->empty()) return 0; if (a_->size() == 1) return (*a_)[0].toNumber(); return NAN; }
    default: return NAN;
  }
}
std::string Value::toString() const {
  switch (t) {
    case Type::Null: return "null";
    case Type::Bool: return b_ ? "true" : "false";
    case Type::Number: return numberToString(d_);
    case Type::String: return *s_;
    case Type::ArrayT: { std::string o; bool first = true; for (const auto& x : *a_) { if (!first) o += ','; first = false; if (!x.isNull()) o += x.toString(); } return o; }
    default: return "[object Object]";
  }
}
std::string Value::dump() const { std::string o; dumpVal(o, *this); return o; }
const Value& Value::null() { return kNull; }

Value parse(const std::string& text) {
  Parser p(text);
  if (text.size() >= 3 && (unsigned char)text[0] == 0xEF && (unsigned char)text[1] == 0xBB && (unsigned char)text[2] == 0xBF) p.i = 3;      // UTF-8 BOM
  Value v = p.val(); p.ws();
  if (p.i != text.size()) p.fail("結尾有多餘的內容");
  return v;
}
Value parseFile(const std::string& path) {
  std::ifstream f(path, std::ios::binary);
  if (!f) throw std::runtime_error("讀不到 " + path);
  std::stringstream ss; ss << f.rdbuf();
  return parse(ss.str());
}

std::string numberToString(double d) {
  if (d != d) return "NaN";
  if (std::isinf(d)) return d > 0 ? "Infinity" : "-Infinity";
  if (d == 0) return "0";
  // 最短可還原的有效位數（同 JS）
  char buf[40]; int prec = 1;
  for (; prec <= 17; prec++) { std::snprintf(buf, sizeof buf, "%.*e", prec - 1, d); if (std::strtod(buf, nullptr) == d) break; }
  // buf = [-]D.DDDe±XX → 數字串與指數
  std::string s(buf); bool neg = false; if (s[0] == '-') { neg = true; s.erase(0, 1); }
  const size_t ep = s.find('e'); std::string mant = s.substr(0, ep); const int ex = std::atoi(s.c_str() + ep + 1);
  std::string digits; for (char c : mant) if (c != '.') digits += c;
  while (digits.size() > 1 && digits.back() == '0') digits.pop_back();
  const int k = int(digits.size()), n = ex + 1;      // ECMAScript Number::toString 的 k、n
  std::string o;
  if (k <= n && n <= 21) { o = digits + std::string(size_t(n - k), '0'); }
  else if (0 < n && n <= 21) { o = digits.substr(0, size_t(n)) + "." + digits.substr(size_t(n)); }
  else if (-6 < n && n <= 0) { o = "0." + std::string(size_t(-n), '0') + digits; }
  else { const int e = n - 1; o = digits.substr(0, 1); if (k > 1) o += "." + digits.substr(1); o += e >= 0 ? "e+" : "e-"; o += std::to_string(std::abs(e)); }
  return neg ? "-" + o : o;
}

} // namespace json
} // namespace azr
