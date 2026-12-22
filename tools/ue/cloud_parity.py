#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
體積雲密度比對：網頁版（雲型 v2 的 GLSL）vs UE 版（ue/Shaders/AzrCloud.ush 的 HLSL），兩邊都當 C++ 編譯、在同一組點上逐點比。

  用法（在 repo 根目錄；需要 g++（C++17）、numpy、Pillow）：
    python -I tools/ue/cloud_parity.py <暫存資料夾> [--images]
  結束碼 0＝全部通過。暫存資料夾用完自己刪（不要放在 repo 裡）。

  做法（不手抄網頁版）：
    1. 網頁版：從 src/render/VolumetricSky.ts 直接取出雲型 v2 的 GLSL 補丁（h2、lwB、DETAIL_HF、return weather 那一行、uniform 宣告），
       照網頁版同樣的字串替換套到 takram three-clouds 0.7.6 的 clouds.glsl（sampleWeather、sampleMedia），
       再套 flatWorld 的「上方向＝平面世界的上」與雲型 v2 的 textureLod 修正，最後機械式轉成 C++（GLSL 型別 → 這裡產生的向量程式庫）。
    2. UE 版：ue/Shaders/AzrCloud.ush 原檔 #include（定義 AZR_CLOUD_CPP_TEST；HLSL 型別、Texture2D.SampleLevel 由這裡的轉接層提供）。
    3. 貼圖：網頁版讀 takram 原始的 shape.bin／shape_detail.bin／PNG；UE 版讀 tools/ue/convert_cloud_textures.py 的輸出
       （灰階切片圖照 UE 的排法拼回 3D、TGA 讀回），所以轉檔工具也一起驗。2D 圖的 mip 兩邊都用 2×2 平均（WebGL generateMipmap 與 UE SimpleAverage）。
    4. tools/ue/cloud_parity_test.cpp：多種天氣、格點＋垂直剖面逐點比，寫出剖面資料；--images 時把剖面畫成 PNG（網頁｜UE｜差異）。
  限制：兩邊都在 CPU 上用單精度算；GPU 的貼圖濾波精度（硬體 8 位元內插權重）、pow／exp 的實作差異不在這個比對裡。
"""
import itertools
import os
import re
import shutil
import subprocess
import sys

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TAKRAM = os.path.join(ROOT, "node_modules", "@takram", "three-clouds")
GEOSPATIAL = os.path.join(ROOT, "node_modules", "@takram", "three-geospatial")


# ---------------------------------------------------------------------------------------------
# 1. 向量程式庫（GLSL／HLSL 共用的 C++ 版：float 向量、swizzle 讀取 sw_xxx()、寫入 set_xxx()）
# ---------------------------------------------------------------------------------------------
def gen_vec_header():
    L = []
    w = L.append
    w("// 自動產生（tools/ue/cloud_parity.py）：GLSL／HLSL 子集的 C++ 版，只給雲密度比對用")
    w("#pragma once")
    w("#include <cmath>")
    w("#include <vector>")
    w("#include <cstdint>")
    w("namespace sl {")
    w("struct vec2; struct vec3; struct vec4;")
    comps = "xyzw"
    names = {2: "vec2", 3: "vec3", 4: "vec4"}
    for n in (2, 3, 4):
        T = names[n]
        c = comps[:n]
        rg = "rgba"[:n]
        w("struct %s {" % T)
        w("  union { struct { float %s; }; struct { float %s; }; float v[%d]; };" % (", ".join(c), ", ".join(rg), n))
        w("  %s() : v{} {}" % T)
        w("  explicit %s(float s) { for (int i = 0; i < %d; ++i) v[i] = s; }" % (T, n))
        w("  %s(%s) { %s }" % (T, ", ".join("float a%d" % i for i in range(n)), " ".join("v[%d] = a%d;" % (i, i) for i in range(n))))
        if n == 3:
            w("  %s(const vec2& a, float b);" % T)
            w("  %s(float a, const vec2& b);" % T)
        if n == 4:
            w("  %s(float a, const vec3& b);" % T)
            w("  %s(const vec3& a, float b);" % T)
            w("  %s(const vec2& a, const vec2& b);" % T)
        w("  float& operator[](int i) { return v[i]; }")
        w("  float operator[](int i) const { return v[i]; }")
        # swizzle 讀取
        for k in (2, 3, 4):
            for combo in itertools.product(range(n), repeat=k):
                for alpha in (comps, "rgba"):
                    nm = "".join(alpha[i] for i in combo)
                    w("  inline %s sw_%s() const;" % (names[k], nm))
        # swizzle 寫入（字母不重複）
        for k in (2, 3):
            for combo in itertools.permutations(range(n), k):
                for alpha in (comps, "rgba"):
                    nm = "".join(alpha[i] for i in combo)
                    w("  inline void set_%s(const %s& s);" % (nm, names[k]))
        w("};")
    for n in (2, 3, 4):
        T = names[n]
        for k in (2, 3, 4):
            for combo in itertools.product(range(n), repeat=k):
                for alpha in ("xyzw", "rgba"):
                    nm = "".join(alpha[i] for i in combo)
                    w("inline %s %s::sw_%s() const { return %s(%s); }" % (names[k], T, nm, names[k], ", ".join("v[%d]" % i for i in combo)))
        for k in (2, 3):
            for combo in itertools.permutations(range(n), k):
                for alpha in ("xyzw", "rgba"):
                    nm = "".join(alpha[i] for i in combo)
                    w("inline void %s::set_%s(const %s& s) { %s }" % (T, nm, names[k], " ".join("v[%d] = s.v[%d];" % (i, j) for j, i in enumerate(combo))))
    w("inline vec3::vec3(const vec2& a, float b) { v[0] = a.v[0]; v[1] = a.v[1]; v[2] = b; }")
    w("inline vec3::vec3(float a, const vec2& b) { v[0] = a; v[1] = b.v[0]; v[2] = b.v[1]; }")
    w("inline vec4::vec4(float a, const vec3& b) { v[0] = a; v[1] = b.v[0]; v[2] = b.v[1]; v[3] = b.v[2]; }")
    w("inline vec4::vec4(const vec3& a, float b) { v[0] = a.v[0]; v[1] = a.v[1]; v[2] = a.v[2]; v[3] = b; }")
    w("inline vec4::vec4(const vec2& a, const vec2& b) { v[0] = a.v[0]; v[1] = a.v[1]; v[2] = b.v[0]; v[3] = b.v[1]; }")
    for n in (2, 3, 4):
        T = names[n]
        rng = range(n)
        for op in "+-*/":
            w("inline %s operator%s(const %s& a, const %s& b) { %s r; %s return r; }" % (T, op, T, T, T, " ".join("r.v[%d] = a.v[%d] %s b.v[%d];" % (i, i, op, i) for i in rng)))
            w("inline %s operator%s(const %s& a, float b) { %s r; %s return r; }" % (T, op, T, T, " ".join("r.v[%d] = a.v[%d] %s b;" % (i, i, op) for i in rng)))
            w("inline %s operator%s(float a, const %s& b) { %s r; %s return r; }" % (T, op, T, T, " ".join("r.v[%d] = a %s b.v[%d];" % (i, op, i) for i in rng)))
            w("inline %s& operator%s=(%s& a, const %s& b) { a = a %s b; return a; }" % (T, op, T, T, op))
            w("inline %s& operator%s=(%s& a, float b) { a = a %s b; return a; }" % (T, op, T, op))
        w("inline %s operator-(const %s& a) { %s r; %s return r; }" % (T, T, T, " ".join("r.v[%d] = -a.v[%d];" % (i, i) for i in rng)))
    # 純量函式
    w("inline float abs(float x) { return std::fabs(x); }")
    w("inline float floor(float x) { return std::floor(x); }")
    w("inline float fract(float x) { return x - std::floor(x); }")
    w("inline float exp(float x) { return std::exp(x); }")
    w("inline float exp2(float x) { return std::exp2(x); }")
    w("inline float log2(float x) { return std::log2(x); }")
    w("inline float log(float x) { return std::log(x); }")
    w("inline float sqrt(float x) { return std::sqrt(x); }")
    w("inline float sign(float x) { return x > 0.0f ? 1.0f : (x < 0.0f ? -1.0f : 0.0f); }")
    w("inline float min(float a, float b) { return a < b ? a : b; }")
    w("inline float max(float a, float b) { return a > b ? a : b; }")
    w("inline float clamp(float x, float a, float b) { return min(max(x, a), b); }")
    w("inline float saturate(float x) { return clamp(x, 0.0f, 1.0f); }")
    w("inline float step(float e, float x) { return x < e ? 0.0f : 1.0f; }")
    w("inline float pow(float a, float b) { return std::pow(a, b); }")
    w("inline float mix(float a, float b, float t) { return a * (1.0f - t) + b * t; }")
    w("inline float smoothstep(float e0, float e1, float x) { float t = clamp((x - e0) / (e1 - e0), 0.0f, 1.0f); return t * t * (3.0f - 2.0f * t); }")
    w("inline float dot(float a, float b) { return a * b; }")
    # 第七輪（夜空）：三角函式
    w("inline float sin(float x) { return std::sin(x); }")
    w("inline float cos(float x) { return std::cos(x); }")
    w("inline float asin(float x) { return std::asin(x); }")
    w("inline float acos(float x) { return std::acos(x); }")
    w("inline float atan(float y, float x) { return std::atan2(y, x); }")
    w("inline float atan2(float y, float x) { return std::atan2(y, x); }")
    for n in (2, 3, 4):
        T = names[n]
        rng = range(n)

        def cw(expr):
            return "%s r; %s return r;" % (T, " ".join("r.v[%d] = %s;" % (i, expr.replace("$", str(i))) for i in rng))
        for f in ("abs", "floor", "fract", "exp", "log", "sqrt", "sign", "saturate"):
            w("inline %s %s(const %s& a) { %s }" % (T, f, T, cw("%s(a.v[$])" % f)))
        for f in ("min", "max", "step", "pow"):
            w("inline %s %s(const %s& a, const %s& b) { %s }" % (T, f, T, T, cw("%s(a.v[$], b.v[$])" % f)))
        w("inline %s min(const %s& a, float b) { %s }" % (T, T, cw("min(a.v[$], b)")))
        w("inline %s max(const %s& a, float b) { %s }" % (T, T, cw("max(a.v[$], b)")))
        w("inline %s step(float e, const %s& x) { %s }" % (T, T, cw("step(e, x.v[$])")))
        w("inline %s clamp(const %s& x, float a, float b) { %s }" % (T, T, cw("clamp(x.v[$], a, b)")))
        w("inline %s clamp(const %s& x, const %s& a, const %s& b) { %s }" % (T, T, T, T, cw("clamp(x.v[$], a.v[$], b.v[$])")))
        w("inline %s mix(const %s& a, const %s& b, float t) { %s }" % (T, T, T, cw("mix(a.v[$], b.v[$], t)")))
        w("inline %s mix(const %s& a, const %s& b, const %s& t) { %s }" % (T, T, T, T, cw("mix(a.v[$], b.v[$], t.v[$])")))
        w("inline %s smoothstep(float e0, float e1, const %s& x) { %s }" % (T, T, cw("smoothstep(e0, e1, x.v[$])")))
        w("inline %s smoothstep(const %s& e0, const %s& e1, const %s& x) { %s }" % (T, T, T, T, cw("smoothstep(e0.v[$], e1.v[$], x.v[$])")))
        w("inline float dot(const %s& a, const %s& b) { float s = 0.0f; %s return s; }" % (T, T, " ".join("s += a.v[%d] * b.v[%d];" % (i, i) for i in rng)))
        w("inline float length(const %s& a) { return std::sqrt(dot(a, a)); }" % T)
        w("inline %s normalize(const %s& a) { return a / length(a); }" % (T, T))
    w("inline vec3 cross(const vec3& a, const vec3& b) { return vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }")
    w("struct mat2 { float m[4]; mat2(float a, float b, float c, float d) { m[0] = a; m[1] = b; m[2] = c; m[3] = d; } };")
    w("inline vec2 operator*(const mat2& M, const vec2& v) { return vec2(M.m[0] * v.x + M.m[2] * v.y, M.m[1] * v.x + M.m[3] * v.y); }")
    w("inline mat2 transpose(const mat2& M) { return mat2(M.m[0], M.m[2], M.m[1], M.m[3]); }")
    w("struct ivec3 { int x, y, z; };")
    # 貼圖
    w("""// 2D 貼圖：RGBA float（0～1）＋完整 mip 鏈；GL_REPEAT＋雙線性＋mip 之間線性（LINEAR_MIPMAP_LINEAR）
struct Tex2D {
  std::vector<int> W, H; std::vector<std::vector<float>> mips;
  vec4 texel(int lv, int x, int y) const {
    int w = W[lv], h = H[lv]; x %= w; if (x < 0) x += w; y %= h; if (y < 0) y += h;
    const float* p = &mips[lv][(size_t(y) * w + x) * 4]; return vec4(p[0], p[1], p[2], p[3]);
  }
  vec4 bilinear(int lv, vec2 uv) const {
    float fx = uv.x * W[lv] - 0.5f, fy = uv.y * H[lv] - 0.5f;
    float x0 = std::floor(fx), y0 = std::floor(fy); float ax = fx - x0, ay = fy - y0; int ix = int(x0), iy = int(y0);
    return mix(mix(texel(lv, ix, iy), texel(lv, ix + 1, iy), ax), mix(texel(lv, ix, iy + 1), texel(lv, ix + 1, iy + 1), ax), ay);
  }
  vec4 sampleLod(vec2 uv, float lod) const {
    int maxLv = int(mips.size()) - 1;
    if (!(lod > 0.0f)) lod = 0.0f;
    if (lod > float(maxLv)) lod = float(maxLv);
    int l0 = int(std::floor(lod)); float t = lod - float(l0); int l1 = l0 + 1 > maxLv ? maxLv : l0 + 1;
    vec4 a = bilinear(l0, uv);
    if (t <= 0.0f || l1 == l0) return a;
    return mix(a, bilinear(l1, uv), t);
  }
};
struct Tex3D {
  int N = 0; std::vector<float> d;
  float texel(int x, int y, int z) const { x %= N; if (x < 0) x += N; y %= N; if (y < 0) y += N; z %= N; if (z < 0) z += N; return d[(size_t(z) * N + y) * N + x]; }
  vec4 sample(vec3 p) const {
    float fx = p.x * N - 0.5f, fy = p.y * N - 0.5f, fz = p.z * N - 0.5f;
    float x0 = std::floor(fx), y0 = std::floor(fy), z0 = std::floor(fz); float ax = fx - x0, ay = fy - y0, az = fz - z0;
    int ix = int(x0), iy = int(y0), iz = int(z0);
    float c00 = mix(texel(ix, iy, iz), texel(ix + 1, iy, iz), ax), c10 = mix(texel(ix, iy + 1, iz), texel(ix + 1, iy + 1, iz), ax);
    float c01 = mix(texel(ix, iy, iz + 1), texel(ix + 1, iy, iz + 1), ax), c11 = mix(texel(ix, iy + 1, iz + 1), texel(ix + 1, iy + 1, iz + 1), ax);
    float r = mix(mix(c00, c10, ay), mix(c01, c11, ay), az); return vec4(r, 0.0f, 0.0f, 1.0f);
  }
};
typedef const Tex2D* sampler2D; typedef const Tex3D* sampler3D;
inline vec4 textureLod(sampler2D t, vec2 uv, float lod) { return t->sampleLod(uv, lod); }
inline vec4 texture(sampler2D t, vec2 uv) { return t->sampleLod(uv, 0.0f); }
inline vec4 textureLod(sampler3D t, vec3 p, float) { return t->sample(p); }
inline vec4 texture(sampler3D t, vec3 p) { return t->sample(p); }
// HLSL 轉接
typedef vec2 float2; typedef vec3 float3; typedef vec4 float4;
inline float lerp(float a, float b, float t) { return mix(a, b, t); }
inline vec2 lerp(const vec2& a, const vec2& b, float t) { return mix(a, b, t); }
inline vec3 lerp(const vec3& a, const vec3& b, float t) { return mix(a, b, t); }
inline vec4 lerp(const vec4& a, const vec4& b, float t) { return mix(a, b, t); }
inline vec3 lerp(const vec3& a, const vec3& b, const vec3& t) { return mix(a, b, t); }
inline float frac(float x) { return fract(x); }
inline vec2 frac(const vec2& x) { return fract(x); }
inline vec3 frac(const vec3& x) { return fract(x); }
struct SamplerState {};
struct int3 { int x, y, z; int3(int a, int b, int c) : x(a), y(b), z(c) {} };
// HLSL Texture2D.Load(int3(x, y, mip))：不過濾、不重複（超出範圍回傳 0，和 D3D 一樣；用來抓重複算錯的地方）
struct Texture2D { sampler2D t = nullptr; vec4 SampleLevel(SamplerState, vec2 uv, float lod) const { return t->sampleLod(uv, lod); }
  vec4 Load(int3 c) const { if (c.z < 0 || c.z >= int(t->mips.size()) || c.x < 0 || c.y < 0 || c.x >= t->W[c.z] || c.y >= t->H[c.z]) return vec4(0.0f); return t->texel(c.z, c.x, c.y); } };
struct Texture3D { sampler3D t = nullptr; vec4 SampleLevel(SamplerState, vec3 p, float) const { return t->sample(p); } };
}  // namespace sl""")
    return "\n".join(L) + "\n"


# ---------------------------------------------------------------------------------------------
# 2. 網頁版 GLSL：從 VolumetricSky.ts 取補丁，套到 takram clouds.glsl
# ---------------------------------------------------------------------------------------------
def ts_string(s, pattern, what):
    m = re.search(pattern, s, re.S)
    if not m:
        raise SystemExit("找不到 %s（VolumetricSky.ts 改過了？請更新 cloud_parity.py）" % what)
    return m.group(1)


def unescape_ts_single(t):
    return t.replace("\\n", "\n").replace("\\'", "'")


def build_web_glsl():
    vs = open(os.path.join(ROOT, "src", "render", "VolumetricSky.ts"), encoding="utf-8").read()
    h = ts_string(vs, r"const h = '([^']*)';", "h")
    h2 = ts_string(vs, r"const h2 = `(.*?)`;", "h2")
    lwA = ts_string(vs, r"const lwA = `(.*?)`;", "lwA")
    lwB = ts_string(vs, r"const lwB = `(.*?)`;", "lwB")
    detailHF = ts_string(vs, r"const DETAIL_HF = '([^']*)';", "DETAIL_HF")
    detailRep = unescape_ts_single(ts_string(vs, r"replace\(DETAIL_HF, '([^']*)'\)", "DETAIL_HF 的替換"))
    retRep = unescape_ts_single(ts_string(vs, r"\.replace\('return weather;', '([^']*)'\)", "return weather 的替換"))
    hdr = unescape_ts_single(ts_string(vs, r"\.replace\('WeatherSample sampleWeather\(', V2_DEFS \+ '([^']*)'\)", "uniform 宣告"))
    dbg = unescape_ts_single(ts_string(vs, r"\.replace\('WeatherSample sampleWeather\(', '(uniform float uDbg;[^']*)'\)", "uDbg 宣告"))
    for t, nm in ((h2, "h2"), (lwB, "lwB")):
        if "${" in t or "\\" in t:
            raise SystemExit("%s 含有樣板插值或跳脫字元，cloud_parity.py 需要更新" % nm)
    v2defs = "#define AZR_V2 1\n#define V2SEL(a, b) (b)\n"      # CLOUD_V2 = true（?cloudview=1）時的 V2_DEFS
    g = open(os.path.join(TAKRAM, "src", "shaders", "clouds.glsl"), encoding="utf-8").read()
    a = g.index("struct WeatherSample {")
    g = g[a:]
    # 照 VolumetricSky.ts 的順序套
    for old, new, nm in ((lwA, lwB, "lwA"),):
        if old not in g:
            raise SystemExit("takram clouds.glsl 裡找不到 %s" % nm)
        g = g.replace(old, new, 1)
    g = g.replace("WeatherSample sampleWeather(", dbg, 1)
    for old, nm in ((h, "h"), ("return weather;", "return weather"), ("WeatherSample sampleWeather(", "sampleWeather")):
        if old not in g:
            raise SystemExit("takram clouds.glsl 裡找不到 %s" % nm)
    g = g.replace(h, h2, 1).replace("return weather;", retRep, 1).replace("WeatherSample sampleWeather(", v2defs + hdr, 1)
    if detailHF not in g:
        raise SystemExit("takram clouds.glsl 裡找不到 DETAIL_HF")
    g = g.replace(detailHF, detailRep, 1)
    # flatWorld flattenCommon：上方向＝平面世界的上
    g = g.replace("vec3 surfaceNormal = normalize(position);", "vec3 surfaceNormal = flatUpDir();")
    # 雲型 v2 的 lodify：形狀／細節第 0 層，亂流用 mipLevel
    g = re.sub(r"texture\(shapeTexture, ([^)]*)\)", r"textureLod(shapeTexture, \1, 0.0)", g)
    g = re.sub(r"texture\(shapeDetailTexture, ([^)]*)\)", r"textureLod(shapeDetailTexture, \1, 0.0)", g)
    g = re.sub(r"texture\(turbulenceTexture, ([^)]*)\)", r"textureLod(turbulenceTexture, \1, mipLevel)", g)
    params = open(os.path.join(TAKRAM, "src", "shaders", "parameters.glsl"), encoding="utf-8").read()
    types = open(os.path.join(TAKRAM, "src", "shaders", "types.glsl"), encoding="utf-8").read()
    math_ = open(os.path.join(GEOSPATIAL, "src", "shaders", "math.glsl"), encoding="utf-8").read()
    pre = "#define SHAPE_DETAIL\n#define TURBULENCE\n#define LOCAL_WEATHER_CHANNELS rgba\n"
    return pre + math_ + "\n" + types + "\n" + params + "\nvec3 flatUpDir() { return vec3(0.0, 0.0, 1.0); }\n" + g


def c_function(src, head, what):
    """從 src 取出以 head 開頭的整個函式（大括號配對）"""
    a = src.find(head)
    if a < 0:
        raise SystemExit("找不到 %s（takram／flatWorld 改過了？請更新 cloud_parity.py）" % what)
    i = src.index("{", a)
    depth = 0
    for j in range(i, len(src)):
        if src[j] == "{":
            depth += 1
        elif src[j] == "}":
            depth -= 1
            if depth == 0:
                return src[a:j + 1]
    raise SystemExit("%s 的大括號不成對" % what)


def replace_call(src, head, to):
    """flatWorld.ts replaceCall 的 Python 版：把 head(...) 整個呼叫換成 to"""
    a = src.index(head)
    i = src.index("(", a)
    depth = 0
    for j in range(i, len(src)):
        if src[j] == "(":
            depth += 1
        elif src[j] == ")":
            depth -= 1
            if depth == 0:
                return src[:a] + to + src[j + 1:]
    raise SystemExit("replace_call：括號不成對")


def build_web_haze_glsl():
    """takram clouds.frag 的薄霧（approximateHaze、getHazeRayNearFar、相位函式）＋ flatWorld.ts 的平面世界替換（機械式取出，不手抄）"""
    fr = open(os.path.join(TAKRAM, "src", "shaders", "clouds.frag"), encoding="utf-8").read()
    fw = open(os.path.join(ROOT, "src", "render", "flatWorld.ts"), encoding="utf-8").read()
    hg = c_function(fr, "vec2 henyeyGreenstein(", "henyeyGreenstein")
    a = fr.index("#else // ACCURATE_PHASE_FUNCTION")
    ph = c_function(fr[a:], "float phaseFunction(const float cosTheta, const float attenuation)", "phaseFunction（非精確版）")
    ph1 = c_function(fr, "float phaseFunction(const float cosTheta) {", "phaseFunction(cosTheta)")
    ig = c_function(fr, "bool rayIntersectsGround(", "rayIntersectsGround")
    b = fr.index("struct IntersectionResult {")
    st = fr[b:fr.index("};", b) + 2]
    gi = c_function(fr, "IntersectionResult getIntersections(", "getIntersections")
    hn = c_function(fr, "vec2 getHazeRayNearFar(", "getHazeRayNearFar")
    ah = c_function(fr, "vec4 approximateHaze(", "approximateHaze")
    # flatWorld.ts 的替換字串（從 TS 原始碼取，flatWorld 改了這裡就會失敗）
    m = re.search(r"replaceFunctionBody\(s, 'bool rayIntersectsGround\(const vec3 cameraPosition, const vec3 rayDirection\)',\s*'([^']*)'\)", fw)
    if not m:
        raise SystemExit("flatWorld.ts 裡找不到 rayIntersectsGround 的替換")
    ig = ig[:ig.index("{") + 1] + "\n" + unescape_ts_single(m.group(1)) + "\n}"
    m = re.search(r"replaceCall\(s, 'raySphereIntersections\(', '([^']*)', a\)", fw)
    if not m:
        raise SystemExit("flatWorld.ts 裡找不到 getIntersections 的 flatPlanes 替換")
    gi = replace_call(gi, "raySphereIntersections(", m.group(1))
    for need in ("'vec3 normal = flatUpDir();'", "'float angle = max(dot(normal, rayDirection), 1e-5);'",
                 "'float angle = dot(normal, rayDirection); angle = abs(angle) < 1e-5 ? 1e-5 : angle;'"):
        if need not in fw:
            raise SystemExit("flatWorld.ts 的薄霧替換改過了（找不到 %s），請更新 cloud_parity.py" % need)
    b0, b1 = "vec3 normalAtOrigin = normalize(rayOrigin);", "vec3 normal = mix(normalAtOrigin, normalAtHorizon, alpha);"
    if b0 not in ah or b1 not in ah:
        raise SystemExit("takram approximateHaze 的法線段改過了")
    ah = ah[:ah.index(b0)] + "vec3 normal = flatUpDir();" + ah[ah.index(b1) + len(b1):]
    ah = ah.replace("float angle = max(dot(normal, rayDirection), 1e-5);", "float angle = dot(normal, rayDirection); angle = abs(angle) < 1e-5 ? 1e-5 : angle;")
    fp = c_function(fw, "void flatPlanes(", "flatWorld flatPlanes")
    math_ = open(os.path.join(GEOSPATIAL, "src", "shaders", "math.glsl"), encoding="utf-8").read()
    types = open(os.path.join(TAKRAM, "src", "shaders", "types.glsl"), encoding="utf-8").read()
    # 平面世界的小工具（比對座標：x 東、y 北、z 上；flatWorld 的 flatW(o).y＝高度）與 uniform（cloud_parity_test.cpp 設值）
    pre = """#define RECIPROCAL_PI4 0.07957747154594767
vec3 flatUpDir() { return vec3(0.0, 0.0, 1.0); }
vec3 flatW(const vec3 o) { return vec3(o.x, o.z, o.y); }
float flatH(const vec3 o) { return o.z; }
vec4 greaterThan(const vec4 a, const vec4 b) { return vec4(a.x > b.x ? 1.0 : 0.0, a.y > b.y ? 1.0 : 0.0, a.z > b.z ? 1.0 : 0.0, a.w > b.w ? 1.0 : 0.0); }
uniform float gCamH; uniform float coverage; uniform float hazeDensityScale; uniform float hazeExponent;
uniform float hazeScatteringCoefficient; uniform float hazeAbsorptionCoefficient; uniform float skyLightScale; uniform float bottomRadius;
uniform float minHeight; uniform float maxHeight; uniform float shadowTopHeight; uniform float cameraNear;
uniform vec2 scatterAnisotropy; uniform float scatterAnisotropyMix;
"""
    g = "\n\n".join([math_, types, "GroundIrradiance vGroundIrradiance;", pre, hg, ph, ph1, ig, st, fp, gi, hn, ah])
    g = re.sub(r"\bcameraHeight\b", "gCamH", g)      # flatWorld：鏡頭高度改用平面高度
    g = re.sub(r"\bout (vec[234]|float) ", r"\1& ", g)
    return g


def build_web_night_glsl():
    """第七輪：網頁夜空 src/render/NightSky.ts NIGHT_SKY_GLSL（機械式取出）。銀河照片的 textureGrad 換成比對用的函式 webGalaxy(uv)
    （C++ 測試兩邊用同一個函式，比的是 uv 的算法與後面的合成；mip 的經度接縫修正是 GPU 導數，不在比對裡）"""
    ns = open(os.path.join(ROOT, "src", "render", "NightSky.ts"), encoding="utf-8").read()
    m = re.search(r"export const NIGHT_SKY_GLSL = `(.*?)`;", ns, re.S)
    if not m:
        raise SystemExit("NightSky.ts 裡找不到 NIGHT_SKY_GLSL（改過了？請更新 cloud_parity.py）")
    g = m.group(1)
    if "${" in g:
        raise SystemExit("NIGHT_SKY_GLSL 含有樣板插值，cloud_parity.py 需要更新")
    fetch = "vec3 photo = textureGrad(tNightGalaxy, galUV, dx, dy).rgb;"
    a = g.find("vec2 dx = dFdx(galUV)")
    b = g.find(fetch)
    if a < 0 or b < 0:
        raise SystemExit("NIGHT_SKY_GLSL 的銀河取樣改過了，cloud_parity.py 需要更新")
    g = g[:a] + "vec3 photo = webGalaxy(galUV);" + g[b + len(fetch):]
    g = g.replace("uniform sampler2D tNightGalaxy;", "")
    return "vec3 webGalaxy(vec2 uv);\n" + g


def build_web_moon_glsl():
    """第七輪：網頁月光照雲（VolumetricSky.ts 第 45.20 版補丁的兩行）＋ takram clouds.frag 的 henyeyGreenstein、phaseFunction（非精確版）、
    approximateMultipleScattering（MULTI_SCATTERING_OCTAVES＝網頁 8，VolumetricSky.ts multiScatteringOctaves）"""
    fr = open(os.path.join(TAKRAM, "src", "shaders", "clouds.frag"), encoding="utf-8").read()
    vs = open(os.path.join(ROOT, "src", "render", "VolumetricSky.ts"), encoding="utf-8").read()
    if "'clouds.multiScatteringOctaves': 8" not in vs:
        raise SystemExit("VolumetricSky.ts 的 multiScatteringOctaves 不是 8 了，cloud_parity.py 與 AzrCloud.ush 要一起改")
    hg = c_function(fr, "vec2 henyeyGreenstein(", "henyeyGreenstein")
    a = fr.index("#else // ACCURATE_PHASE_FUNCTION")
    ph = c_function(fr[a:], "float phaseFunction(const float cosTheta, const float attenuation)", "phaseFunction（非精確版）")
    ms = c_function(fr, "float approximateMultipleScattering(", "approximateMultipleScattering")
    ms = re.sub(r"[ \t]*#pragma unroll_loop_(start|end)[^\n]*\n", "", ms)
    if "#if UNROLLED_LOOP_INDEX < MULTI_SCATTERING_OCTAVES" not in ms:
        raise SystemExit("takram approximateMultipleScattering 的展開寫法改過了")
    ms = ms.replace("#if UNROLLED_LOOP_INDEX < MULTI_SCATTERING_OCTAVES", "if (i < MULTI_SCATTERING_OCTAVES) {")
    ms = re.sub(r"#endif // UNROLLED_LOOP_INDEX < MULTI_SCATTERING_OCTAVES[^\n]*", "}", ms)
    m1 = re.search(r"(float moonDirect = [^;]*;)", vs)
    m2 = re.search(r"(radiance \+= uMoonCol \* [^;]*;)", vs)
    if not m1 or not m2:
        raise SystemExit("VolumetricSky.ts 的月光照雲補丁改過了，cloud_parity.py 需要更新")
    pre = ("#define RECIPROCAL_PI4 0.07957747154594767\n#define MULTI_SCATTERING_OCTAVES 8\n"
           "uniform vec2 scatterAnisotropy; uniform float scatterAnisotropyMix; uniform vec3 uMoonCol;\n")
    fn = ("vec3 webMoon(float moonDepth, float moonPhase, vec2 rayNearFar, float rayDistance) {\n  vec3 radiance = vec3(0.0);\n  "
          + m1.group(1) + "\n  " + m2.group(1) + "\n  return radiance;\n}\n")
    return "\n\n".join([pre, hg, ph, ms, fn])


SWZ = re.compile(r"\.([xyzw]{2,4}|[rgba]{2,4})\b")
WSWZ = re.compile(r"\b([A-Za-z_]\w*)\.([xyzw]{2,4})\s*=(?!=)([^;]*);")
FLT = re.compile(r"(?<![\w.])(\d+\.\d*|\.\d+|\d+)([eE][-+]?\d+)?(?![\w.])")


def lit_f(m):
    num, ex = m.group(1), m.group(2) or ""
    if "." in num or ex:
        return num + ex + "f"
    return m.group(0)


def common_cpp(src):
    # 先換掉不能用正規式處理的 #define 內容（LOCAL_WEATHER_CHANNELS）
    out = []
    for line in src.split("\n"):
        if line.lstrip().startswith("#"):
            out.append(line)
            continue
        line = re.sub(r"//.*$", "", line)
        line = WSWZ.sub(lambda m: "%s.set_%s(%s);" % (m.group(1), m.group(2), m.group(3).strip()), line)
        line = SWZ.sub(lambda m: ".sw_%s()" % m.group(1), line)
        line = FLT.sub(lit_f, line)
        out.append(line)
    return "\n".join(out)


def glsl_to_cpp(src):
    src = src.replace(".LOCAL_WEATHER_CHANNELS", ".rgba").replace("#define LOCAL_WEATHER_CHANNELS rgba", "")
    src = re.sub(r"#if !defined\(saturate\)\n#define saturate.*?\n#endif[^\n]*\n", "", src)      # 用向量程式庫的 saturate
    src = re.sub(r"\buniform\s+", "", src)
    src = src.replace("out ivec3 sampleCount", "ivec3& sampleCount")
    src = re.sub(r"\bconst (vec[234]|float|mat2|WeatherSample)\b", r"\1", src)
    return common_cpp(src)


def hlsl_to_cpp(src):
    return common_cpp(src)


# ---------------------------------------------------------------------------------------------
# 3. 貼圖
# ---------------------------------------------------------------------------------------------
def mip_chain(rgba):
    """2×2 平均（WebGL generateMipmap／UE SimpleAverage）。回傳 [float32 HxWx4] …"""
    lv = [rgba.astype(np.float32) / 255.0]
    while lv[-1].shape[0] > 1 or lv[-1].shape[1] > 1:
        a = lv[-1]
        h, w = max(1, a.shape[0] // 2), max(1, a.shape[1] // 2)
        a = a[:h * 2, :w * 2]
        lv.append(a.reshape(h, 2, w, 2, 4).mean(axis=(1, 3)).astype(np.float32))
    return lv


def write_tex2d(path, rgba):
    lv = mip_chain(rgba)
    with open(path, "wb") as f:
        np.array([len(lv)], np.int32).tofile(f)
        for a in lv:
            np.array([a.shape[1], a.shape[0]], np.int32).tofile(f)
            a.astype(np.float32).tofile(f)


def write_tex3d(path, vol_u8):
    with open(path, "wb") as f:
        np.array([vol_u8.shape[0]], np.int32).tofile(f)
        (vol_u8.astype(np.float32) / 255.0).tofile(f)


def prepare_textures(out):
    assets = os.path.join(TAKRAM, "assets")
    web = os.path.join(out, "tex_web")
    ue = os.path.join(out, "tex_ue")
    os.makedirs(web, exist_ok=True)
    os.makedirs(ue, exist_ok=True)
    write_tex3d(os.path.join(web, "shape.f32"), np.fromfile(os.path.join(assets, "shape.bin"), np.uint8).reshape(128, 128, 128))
    write_tex3d(os.path.join(web, "detail.f32"), np.fromfile(os.path.join(assets, "shape_detail.bin"), np.uint8).reshape(32, 32, 32))
    write_tex2d(os.path.join(web, "weather.f32"), np.asarray(Image.open(os.path.join(assets, "local_weather.png")).convert("RGBA")))
    write_tex2d(os.path.join(web, "turb.f32"), np.asarray(Image.open(os.path.join(assets, "turbulence.png")).convert("RGBA")))
    conv = os.path.join(out, "conv")
    r = subprocess.run([sys.executable, "-I", os.path.join(ROOT, "tools", "ue", "convert_cloud_textures.py"), conv, assets])
    if r.returncode:
        raise SystemExit("轉檔工具失敗")
    sys.path.insert(0, os.path.join(ROOT, "tools", "ue"))
    import convert_cloud_textures as cct      # noqa: E402
    for fn, n, cols, nm in (("T_AzrCloudShape_Atlas.png", 128, 16, "shape.f32"), ("T_AzrCloudShapeDetail_Atlas.png", 32, 8, "detail.f32")):
        atlas = np.asarray(Image.open(os.path.join(conv, fn)))
        write_tex3d(os.path.join(ue, nm), cct.atlas_to_volume(atlas, n, cols))
    write_tex2d(os.path.join(ue, "weather.f32"), np.asarray(Image.open(os.path.join(conv, "T_AzrCloudWeather.tga")).convert("RGBA")))
    write_tex2d(os.path.join(ue, "turb.f32"), np.asarray(Image.open(os.path.join(conv, "T_AzrCloudTurbulence.tga")).convert("RGBA")))


# ---------------------------------------------------------------------------------------------
# 4. 剖面圖（只在 --images 時；圖放暫存資料夾，不給導演）
# ---------------------------------------------------------------------------------------------
def make_images(out):
    import glob
    for p in sorted(glob.glob(os.path.join(out, "slice_*.f32"))):
        with open(p, "rb") as f:
            w, h = np.fromfile(f, np.int32, 2)
            web = np.fromfile(f, np.float32, w * h).reshape(h, w)
            uev = np.fromfile(f, np.float32, w * h).reshape(h, w)
        kind = "od" if "_od_" in os.path.basename(p) else "ext"
        if kind == "od":       # 側面光學厚度：1 − exp(−τ)
            A, B = 1.0 - np.exp(-web), 1.0 - np.exp(-uev)
        else:                  # 切面消光：對數色階
            sc = max(float(np.percentile(web[web > 0], 99)) if (web > 0).any() else 1.0, 1e-9)
            A, B = np.clip(web / sc, 0, 1) ** 0.5, np.clip(uev / sc, 0, 1) ** 0.5
        D = np.abs(web - uev)
        dn = D / max(float(np.abs(web).max()), 1e-12) * 1000.0      # 差異 × 1000 才看得到
        def g(a):
            return (np.clip(a, 0, 1)[::-1] * 255).astype(np.uint8)      # 高度往上
        sep = np.full((h, 4), 128, np.uint8)
        img = np.concatenate([g(A), sep, g(B), sep, g(dn)], axis=1)
        Image.fromarray(img, "L").save(p[:-4] + ".png")
        print("圖：%s" % (p[:-4] + ".png"))


def cube_sphere_uv(n):
    """src/render/flatWorld.ts cubeSphereUv（takram getCubeSphereUv 的 JS 版）"""
    import math
    f = [abs(x) for x in n]
    mx = max(f)
    c = [x / mx for x in n]
    if f[1] > f[0] and f[1] > f[2]:
        m = (-n[0], n[2]) if c[1] > 0 else (n[0], n[2])
    elif f[0] > f[1] and f[0] > f[2]:
        m = (n[1], n[2]) if c[0] > 0 else (-n[1], n[2])
    else:
        m = (n[0], n[1]) if c[2] > 0 else (n[0], -n[1])
    m2 = (m[0] * m[0], m[1] * m[1])
    q = -2 * m2[0] + 2 * m2[1] - 3
    ux = math.sqrt(max(0, 1.5 + m2[0] - m2[1] - 0.5 * math.sqrt(max(0, -24 * m2[0] + q * q)))) * (1 if m[0] > 0 else -1)
    uy = math.sqrt(6 / (3 - ux * ux)) * m[1]
    return (ux * 0.5 + 0.5, uy * 0.5 + 0.5)


def flat_uv_map(lat_deg=0.0, lon_deg=25.0):
    """網頁版 setFlatUv（toECEF＝makeGameWorldToECEF(0, 25)）：回傳 (uv0, 每 km 往東, 每 km 往北)"""
    import math
    lat, lon = math.radians(lat_deg), math.radians(lon_deg)
    a, e2 = 6378137.0, 6.69437999014e-3
    N = a / math.sqrt(1 - e2 * math.sin(lat) ** 2)
    o = (N * math.cos(lat) * math.cos(lon), N * math.cos(lat) * math.sin(lon), N * (1 - e2) * math.sin(lat))
    east = (-math.sin(lon), math.cos(lon), 0.0)
    north = (-math.sin(lat) * math.cos(lon), -math.sin(lat) * math.sin(lon), math.cos(lat))

    def at(de, dn):
        p = [o[i] + east[i] * de + north[i] * dn for i in range(3)]
        L = math.sqrt(sum(x * x for x in p))
        return cube_sphere_uv([x / L for x in p])
    u0, ue, un = at(0, 0), at(1000, 0), at(0, 1000)
    return u0, (ue[0] - u0[0], ue[1] - u0[1]), (un[0] - u0[0], un[1] - u0[1])


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    out = os.path.abspath(argv[1])
    images = "--images" in argv
    os.makedirs(out, exist_ok=True)
    open(os.path.join(out, "cloud_vec.gen.h"), "w").write(gen_vec_header())
    web = build_web_glsl()
    open(os.path.join(out, "web_assembled.glsl"), "w", encoding="utf-8").write(web)
    open(os.path.join(out, "web_density.gen.h"), "w", encoding="utf-8").write(
        "// 自動產生：網頁版雲型 v2 GLSL → C++（tools/ue/cloud_parity.py）\n" + glsl_to_cpp(web) + "\n")
    ush = open(os.path.join(ROOT, "ue", "Shaders", "AzrCloud.ush"), encoding="utf-8").read()
    open(os.path.join(out, "ue_density.gen.h"), "w", encoding="utf-8").write(
        "// 自動產生：ue/Shaders/AzrCloud.ush → C++（tools/ue/cloud_parity.py）\n#define AZR_CLOUD_CPP_TEST 1\n" + hlsl_to_cpp(ush) + "\n")
    # 色調映射：網頁 ExposeToneEffect 的 neutralTone（從 VolumetricSky.ts 機械式取出）vs ue/Shaders/AzrPost.ush
    vs = open(os.path.join(ROOT, "src", "render", "VolumetricSky.ts"), encoding="utf-8").read()
    mt = re.search(r"(vec3 neutralTone\(vec3 color\) \{.*?\n\s*\})\n\s*void mainImage", vs, re.S)
    if not mt:
        print("找不到網頁 neutralTone（VolumetricSky.ts ExposeToneEffect）")
        return 1
    open(os.path.join(out, "web_tone.gen.h"), "w", encoding="utf-8").write(
        "// 自動產生：網頁 ExposeToneEffect neutralTone → C++（tools/ue/cloud_parity.py）\n" + glsl_to_cpp(mt.group(1)) + "\n")
    post = open(os.path.join(ROOT, "ue", "Shaders", "AzrPost.ush"), encoding="utf-8").read()
    open(os.path.join(out, "ue_post.gen.h"), "w", encoding="utf-8").write(
        "// 自動產生：ue/Shaders/AzrPost.ush → C++（tools/ue/cloud_parity.py）\n" + hlsl_to_cpp(post) + "\n")
    # 薄霧（第五輪 SkyHazeMode 1）：takram approximateHaze 平面版 vs ue/Shaders/AzrHaze.ush AzrHaze_UE_TakramPost
    open(os.path.join(out, "web_haze.gen.h"), "w", encoding="utf-8").write(
        "// 自動產生：takram clouds.frag 薄霧＋flatWorld.ts 平面替換 → C++（tools/ue/cloud_parity.py）\n" + glsl_to_cpp(build_web_haze_glsl()) + "\n")
    hz = open(os.path.join(ROOT, "ue", "Shaders", "AzrHaze.ush"), encoding="utf-8").read()
    open(os.path.join(out, "ue_haze.gen.h"), "w", encoding="utf-8").write(
        "// 自動產生：ue/Shaders/AzrHaze.ush → C++（tools/ue/cloud_parity.py）\n" + hlsl_to_cpp(hz) + "\n")
    # 第七輪：網頁夜空（NightSky.ts）vs ue/Shaders/AzrNight.ush；網頁月光照雲 vs AzrCloud.ush AzrCloud_WebMoonRadiance
    open(os.path.join(out, "web_night.gen.h"), "w", encoding="utf-8").write(
        "// 自動產生：src/render/NightSky.ts NIGHT_SKY_GLSL → C++（tools/ue/cloud_parity.py）\n" + glsl_to_cpp(build_web_night_glsl()) + "\n")
    nt = open(os.path.join(ROOT, "ue", "Shaders", "AzrNight.ush"), encoding="utf-8").read()
    open(os.path.join(out, "ue_night.gen.h"), "w", encoding="utf-8").write(
        "// 自動產生：ue/Shaders/AzrNight.ush → C++（tools/ue/cloud_parity.py）\n#define AZR_NIGHT_CPP_TEST 1\n" + hlsl_to_cpp(nt) + "\n")
    open(os.path.join(out, "web_moon.gen.h"), "w", encoding="utf-8").write(
        "// 自動產生：VolumetricSky.ts 月光照雲＋takram 多重散射 → C++（tools/ue/cloud_parity.py）\n" + glsl_to_cpp(build_web_moon_glsl()) + "\n")
    u0, ue_, un = flat_uv_map()
    open(os.path.join(out, "uvmap.txt"), "w").write("%.12g %.12g %.12g %.12g %.12g %.12g\n" % (u0[0], u0[1], ue_[0], ue_[1], un[0], un[1]))
    prepare_textures(out)
    exe = os.path.join(out, "cloudparity")
    cmd = [os.environ.get("CXX", "g++"), "-std=c++17", "-O2", "-Wall", "-Wno-unused-variable", "-Wno-unused-but-set-variable",
           "-Wno-unused-function", "-I", out, os.path.join(ROOT, "tools", "ue", "cloud_parity_test.cpp"), "-o", exe]
    print("== 編譯：" + " ".join(cmd))
    r = subprocess.run(cmd)
    if r.returncode:
        return 1
    print("== 比對")
    r = subprocess.run([exe, out])
    if images:
        make_images(out)
    # 網頁天光表（雲的天光，azrw::WebSkyIrradianceRel）：C++ 表格要和 three-atmosphere 的 irradiance.bin 一致
    print("\n== 網頁天光表 AzrWebSkyIrradianceTable.inc vs irradiance.bin")
    rt = subprocess.run([sys.executable, "-I", os.path.join(ROOT, "tools", "ue", "export_sky_irradiance.py"), "--check", ROOT])
    return r.returncode or rt.returncode


if __name__ == "__main__":
    sys.exit(main(sys.argv))
