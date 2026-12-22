// azrw::json 實作（純 C++）
#include "Core/AzrJsonLite.h"

#include <charconv>
#include <cmath>
#include <cstdio>
#include <cstdlib>

namespace azrw {
namespace json {
namespace {

struct Reader {
  const std::string& s;
  size_t i = 0;
  std::string err;
  explicit Reader(const std::string& text) : s(text) {}

  bool Fail(const char* what) {
    if (err.empty()) err = std::string(what) + "（第 " + std::to_string(i) + " 個位元組）";
    return false;
  }
  void Ws() { while (i < s.size() && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) i++; }
  bool Lit(const char* w) {
    size_t n = 0;
    while (w[n]) n++;
    if (s.compare(i, n, w) != 0) return false;
    i += n;
    return true;
  }
  static void PutUtf8(std::string& o, unsigned cp) {
    if (cp < 0x80) o += static_cast<char>(cp);
    else if (cp < 0x800) { o += static_cast<char>(0xC0 | (cp >> 6)); o += static_cast<char>(0x80 | (cp & 0x3F)); }
    else if (cp < 0x10000) { o += static_cast<char>(0xE0 | (cp >> 12)); o += static_cast<char>(0x80 | ((cp >> 6) & 0x3F)); o += static_cast<char>(0x80 | (cp & 0x3F)); }
    else { o += static_cast<char>(0xF0 | (cp >> 18)); o += static_cast<char>(0x80 | ((cp >> 12) & 0x3F)); o += static_cast<char>(0x80 | ((cp >> 6) & 0x3F)); o += static_cast<char>(0x80 | (cp & 0x3F)); }
  }
  bool Hex4(unsigned& v) {
    if (i + 4 > s.size()) return Fail("\\u 後面不足 4 位");
    v = 0;
    for (int k = 0; k < 4; k++) {
      const char c = s[i++];
      v <<= 4;
      if (c >= '0' && c <= '9') v |= static_cast<unsigned>(c - '0');
      else if (c >= 'a' && c <= 'f') v |= static_cast<unsigned>(c - 'a' + 10);
      else if (c >= 'A' && c <= 'F') v |= static_cast<unsigned>(c - 'A' + 10);
      else return Fail("\\u 不是 16 進位");
    }
    return true;
  }
  bool Str(std::string& o) {
    if (i >= s.size() || s[i] != '"') return Fail("應該是字串");
    i++;
    while (i < s.size()) {
      const char c = s[i++];
      if (c == '"') return true;
      if (static_cast<unsigned char>(c) < 0x20) return Fail("字串裡有控制字元");
      if (c != '\\') { o += c; continue; }
      if (i >= s.size()) break;
      const char e = s[i++];
      switch (e) {
        case '"': o += '"'; break;
        case '\\': o += '\\'; break;
        case '/': o += '/'; break;
        case 'b': o += '\b'; break;
        case 'f': o += '\f'; break;
        case 'n': o += '\n'; break;
        case 'r': o += '\r'; break;
        case 't': o += '\t'; break;
        case 'u': {
          unsigned cp = 0;
          if (!Hex4(cp)) return false;
          if (cp >= 0xD800 && cp < 0xDC00) {
            unsigned lo = 0;
            if (!(i + 1 < s.size() && s[i] == '\\' && s[i + 1] == 'u')) return Fail("代理對缺下半");
            i += 2;
            if (!Hex4(lo) || lo < 0xDC00 || lo >= 0xE000) return Fail("代理對下半不正確");
            cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
          }
          PutUtf8(o, cp);
          break;
        }
        default: return Fail("不認得的跳脫字元");
      }
    }
    return Fail("字串沒有結尾");
  }
  bool Num(double& v) {
    const size_t st = i;
    if (i < s.size() && s[i] == '-') i++;
    if (i >= s.size() || !(s[i] >= '0' && s[i] <= '9')) return Fail("數字格式錯誤");
    if (s[i] == '0') i++; else while (i < s.size() && s[i] >= '0' && s[i] <= '9') i++;
    if (i < s.size() && s[i] == '.') { i++; if (i >= s.size() || !(s[i] >= '0' && s[i] <= '9')) return Fail("小數點後沒有數字"); while (i < s.size() && s[i] >= '0' && s[i] <= '9') i++; }
    if (i < s.size() && (s[i] == 'e' || s[i] == 'E')) {
      i++;
      if (i < s.size() && (s[i] == '+' || s[i] == '-')) i++;
      if (i >= s.size() || !(s[i] >= '0' && s[i] <= '9')) return Fail("指數沒有數字");
      while (i < s.size() && s[i] >= '0' && s[i] <= '9') i++;
    }
    const std::string part = s.substr(st, i - st);
    v = std::strtod(part.c_str(), nullptr);      // strtod 依 C 語系（UE 不改 C 語系；小數點是 '.'）
    return true;
  }
  bool Val(Value& v, int depth) {
    if (depth > 64) return Fail("巢狀太深");
    Ws();
    if (i >= s.size()) return Fail("內容提早結束");
    const char c = s[i];
    if (c == '{') {
      v.type = Type::Object; i++; Ws();
      if (i < s.size() && s[i] == '}') { i++; return true; }
      for (;;) {
        Ws();
        std::string k;
        if (!Str(k)) return false;
        Ws();
        if (i >= s.size() || s[i] != ':') return Fail("缺冒號");
        i++;
        Value child;
        if (!Val(child, depth + 1)) return false;
        v.obj.emplace_back(std::move(k), std::move(child));
        Ws();
        if (i < s.size() && s[i] == ',') { i++; continue; }
        if (i < s.size() && s[i] == '}') { i++; return true; }
        return Fail("物件缺逗號或右大括號");
      }
    }
    if (c == '[') {
      v.type = Type::Array; i++; Ws();
      if (i < s.size() && s[i] == ']') { i++; return true; }
      for (;;) {
        Value child;
        if (!Val(child, depth + 1)) return false;
        v.arr.push_back(std::move(child));
        Ws();
        if (i < s.size() && s[i] == ',') { i++; continue; }
        if (i < s.size() && s[i] == ']') { i++; return true; }
        return Fail("陣列缺逗號或右中括號");
      }
    }
    if (c == '"') { v.type = Type::String; return Str(v.str); }
    if (Lit("true")) { v.type = Type::Bool; v.b = true; return true; }
    if (Lit("false")) { v.type = Type::Bool; v.b = false; return true; }
    if (Lit("null")) { v.type = Type::Null; return true; }
    v.type = Type::Number;
    return Num(v.num);
  }
};

}  // namespace

const Value* Value::Find(const std::string& key) const {
  if (type != Type::Object) return nullptr;
  for (const auto& kv : obj) if (kv.first == key) return &kv.second;
  return nullptr;
}

bool Parse(const std::string& text, Value& out, std::string& err) {
  Reader r(text);
  // 容許 UTF-8 BOM（Windows 記事本存的檔）
  if (text.size() >= 3 && static_cast<unsigned char>(text[0]) == 0xEF && static_cast<unsigned char>(text[1]) == 0xBB && static_cast<unsigned char>(text[2]) == 0xBF) r.i = 3;
  out = Value();
  if (!r.Val(out, 0)) { err = r.err; return false; }
  r.Ws();
  if (r.i != text.size()) { r.Fail("結尾後面還有多餘的內容"); err = r.err; return false; }
  return true;
}

std::string Escape(const std::string& s) {
  std::string o;
  for (const char c : s) {
    switch (c) {
      case '"': o += "\\\""; break;
      case '\\': o += "\\\\"; break;
      case '\n': o += "\\n"; break;
      case '\r': o += "\\r"; break;
      case '\t': o += "\\t"; break;
      default:
        if (static_cast<unsigned char>(c) < 0x20) { char b[8]; std::snprintf(b, sizeof b, "\\u%04x", static_cast<unsigned>(static_cast<unsigned char>(c))); o += b; }
        else o += c;
    }
  }
  return o;
}

std::string NumberToString(double v) {
  if (!std::isfinite(v)) return "0";
  if (v == 0) return "0";      // 不寫 -0
  char buf[64];
  const auto res = std::to_chars(buf, buf + sizeof buf, v);
  return std::string(buf, res.ptr);
}

}  // namespace json
}  // namespace azrw
