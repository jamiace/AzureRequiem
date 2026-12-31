// JavaScript 的 Array.sort（V8 的 TimSort，third_party/v8/builtins/array-sort.tq）：比較函式的呼叫次序也一樣
//   只給「比較函式會用到亂數」的地方用（網頁版的 .sort(() => Math.random() - 0.5)）；一般排序用 std::stable_sort 結果就相同
//   對過：長度 0～399、各 20 個種子，結果和呼叫次數與 node 22 完全相同（2026-12-30）
#pragma once
#include <algorithm>
#include <utility>
#include <vector>

namespace azr {
namespace sim {

template <class T, class F> class JsSorter {
public:
  JsSorter(std::vector<T>& v, F f) : w(v), cmp(f) {}
  void run() {
    const int n = int(w.size()); if (n < 2) return;
    int low = 0, rem = n; const int mr = minrun(n);
    while (rem) {
      int c = countRun(low, low + rem);
      if (c < mr) { const int k = std::min(mr, rem); binary(low, low + c, low + k); c = k; }
      runs.push_back({ low, c });
      while (runs.size() > 1) {
        int i = int(runs.size()) - 2;
        if (!inv(i + 1) || !inv(i)) { if (L(i - 1) < L(i + 1)) --i; mergeAt(i); }
        else if (L(i) <= L(i + 1)) mergeAt(i);
        else break;
      }
      low += c; rem -= c;
    }
    while (runs.size() > 1) { int i = int(runs.size()) - 2; if (i > 0 && L(i - 1) < L(i + 1)) --i; mergeAt(i); }
  }
private:
  std::vector<T>& w; F cmp; int minGallop = 7; std::vector<std::pair<int, int>> runs;
  int L(int i) const { return runs[size_t(i)].second; }
  bool inv(int n) const { return n < 2 || L(n - 2) > L(n - 1) + L(n); }
  T& at(int i) { return w[size_t(i)]; }
  static int minrun(int n) { int r = 0; while (n >= 64) { r |= n & 1; n >>= 1; } return n + r; }
  int countRun(int lo, int hi) {
    if (lo + 1 == hi) return 1;
    int len = 2; double ord = cmp(at(lo + 1), at(lo)); const bool desc = ord < 0; T prev = at(lo + 1);
    for (int i = lo + 2; i < hi; i++) { const T c = at(i); ord = cmp(c, prev); if (desc ? ord >= 0 : ord < 0) break; prev = c; len++; }
    if (desc) std::reverse(w.begin() + lo, w.begin() + lo + len);
    return len;
  }
  void binary(int low, int start, int high) {
    for (int s = low == start ? start + 1 : start; s < high; s++) {
      int l = low, r = s; const T p = at(s);
      while (l < r) { const int m = l + ((r - l) >> 1); if (cmp(p, at(m)) < 0) r = m; else l = m + 1; }
      for (int q = s; q > l; q--) at(q) = at(q - 1);
      at(l) = p;
    }
  }
  int gallopL(const std::vector<T>& A, const T key, int b, int len, int hint) {
    const auto lt = [&](int i) { return cmp(A[size_t(i)], key) < 0; }; int last = 0, off = 1;
    if (lt(b + hint)) { const int mx = len - hint; while (off < mx && lt(b + hint + off)) { last = off; off = off * 2 + 1; } off = std::min(off, mx); last += hint; off += hint; }
    else { const int mx = hint + 1; while (off < mx && !lt(b + hint - off)) { last = off; off = off * 2 + 1; } off = std::min(off, mx); const int t = last; last = hint - off; off = hint - t; }
    last++; while (last < off) { const int m = last + ((off - last) >> 1); if (lt(b + m)) last = m + 1; else off = m; }
    return off;
  }
  int gallopR(const std::vector<T>& A, const T key, int b, int len, int hint) {
    const auto lt = [&](int i) { return cmp(key, A[size_t(i)]) < 0; }; int last = 0, off = 1;
    if (lt(b + hint)) { const int mx = hint + 1; while (off < mx && lt(b + hint - off)) { last = off; off = off * 2 + 1; } off = std::min(off, mx); const int t = last; last = hint - off; off = hint - t; }
    else { const int mx = len - hint; while (off < mx && !lt(b + hint + off)) { last = off; off = off * 2 + 1; } off = std::min(off, mx); last += hint; off += hint; }
    last++; while (last < off) { const int m = last + ((off - last) >> 1); if (lt(b + m)) off = m; else last = m + 1; }
    return off;
  }
  void mergeAt(int i) {
    auto [bA, la] = runs[size_t(i)]; auto [bB, lb] = runs[size_t(i) + 1];
    runs[size_t(i)] = { bA, la + lb }; runs.erase(runs.begin() + i + 1);
    const int k = gallopR(w, at(bB), bA, la, 0); bA += k; la -= k; if (la == 0) return;
    lb = gallopL(w, at(bA + la - 1), bB, lb, lb - 1); if (lb == 0) return;
    if (la <= lb) mergeLow(bA, la, bB, lb); else mergeHigh(bA, la, bB, lb);
  }
  void mergeLow(int bA, int la, int bB, int lb) {
    const std::vector<T> t(w.begin() + bA, w.begin() + bA + la); int d = bA, ct = 0, cb = bB;
    const auto restA = [&] { for (int i = 0; i < la; i++) at(d + i) = t[size_t(ct + i)]; };
    const auto restB = [&] { for (int i = 0; i < lb; i++) at(d + i) = at(cb + i); at(d + lb) = t[size_t(ct)]; };
    at(d++) = at(cb++);
    if (--lb == 0) { restA(); return; }
    if (la == 1) { restB(); return; }
    int mg = minGallop;
    for (;;) {
      int na = 0, nb = 0;
      for (;;) {
        if (cmp(at(cb), t[size_t(ct)]) < 0) { at(d++) = at(cb++); nb++; na = 0; if (--lb == 0) { restA(); return; } if (nb >= mg) break; }
        else { at(d++) = t[size_t(ct++)]; na++; nb = 0; if (--la == 1) { restB(); return; } if (na >= mg) break; }
      }
      mg++;
      for (bool first = true; na >= 7 || nb >= 7 || first;) {
        first = false; mg = std::max(1, mg - 1); minGallop = mg;
        na = gallopR(t, at(cb), ct, la, 0);
        if (na > 0) { for (int i = 0; i < na; i++) at(d + i) = t[size_t(ct + i)]; d += na; ct += na; la -= na; if (la == 1) { restB(); return; } if (la == 0) return; }
        at(d++) = at(cb++); if (--lb == 0) { restA(); return; }
        nb = gallopL(w, t[size_t(ct)], cb, lb, 0);
        if (nb > 0) { for (int i = 0; i < nb; i++) at(d + i) = at(cb + i); d += nb; cb += nb; lb -= nb; if (lb == 0) { restA(); return; } }
        at(d++) = t[size_t(ct++)]; if (--la == 1) { restB(); return; }
      }
      mg++; minGallop = mg;
    }
  }
  void mergeHigh(int bA, int la, int bB, int lb) {
    const std::vector<T> t(w.begin() + bB, w.begin() + bB + lb); int d = bB + lb - 1, ct = lb - 1, ca = bA + la - 1;
    const auto restB = [&] { for (int i = 0; i < lb; i++) at(d - (lb - 1) + i) = t[size_t(i)]; };
    const auto restA = [&] { d -= la; ca -= la; for (int i = la - 1; i >= 0; i--) at(d + 1 + i) = at(ca + 1 + i); at(d) = t[size_t(ct)]; };
    at(d--) = at(ca--);
    if (--la == 0) { restB(); return; }
    if (lb == 1) { restA(); return; }
    int mg = minGallop;
    for (;;) {
      int na = 0, nb = 0;
      for (;;) {
        if (cmp(t[size_t(ct)], at(ca)) < 0) { at(d--) = at(ca--); na++; nb = 0; if (--la == 0) { restB(); return; } if (na >= mg) break; }
        else { at(d--) = t[size_t(ct--)]; nb++; na = 0; if (--lb == 1) { restA(); return; } if (nb >= mg) break; }
      }
      mg++;
      for (bool first = true; na >= 7 || nb >= 7 || first;) {
        first = false; mg = std::max(1, mg - 1); minGallop = mg;
        na = la - gallopR(w, t[size_t(ct)], bA, la, la - 1);
        if (na > 0) { d -= na; ca -= na; for (int i = na - 1; i >= 0; i--) at(d + 1 + i) = at(ca + 1 + i); la -= na; if (la == 0) { restB(); return; } }
        at(d--) = t[size_t(ct--)]; if (--lb == 1) { restA(); return; }
        nb = lb - gallopL(t, at(ca), 0, lb, lb - 1);
        if (nb > 0) { d -= nb; ct -= nb; for (int i = 0; i < nb; i++) at(d + 1 + i) = t[size_t(ct + 1 + i)]; lb -= nb; if (lb == 1) { restA(); return; } if (lb == 0) return; }
        at(d--) = at(ca--); if (--la == 0) { restB(); return; }
      }
      mg++; minGallop = mg;
    }
  }
};
/** cmp(a, b) 回傳數字（負 = a 在前），同 JS */
template <class T, class F> void jsSort(std::vector<T>& v, F cmp) { JsSorter<T, F>(v, cmp).run(); }

} // namespace sim
} // namespace azr
